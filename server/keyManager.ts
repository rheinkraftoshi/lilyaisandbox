import crypto from 'node:crypto';
import {
  getVaultConfig,
  PublicRepoError,
  pullEncryptedVaultDocument,
  pushEncryptedVaultDocument,
} from './hfVault.ts';
import { verifyProviderKeyRemote } from './providerAdapters.ts';
import {
  getPrimaryMaskedHint,
  getProviderSchema,
  isValidProviderId,
  maskCredentialFields,
  PROVIDERS,
  resolveUniqueLabel,
  scrubSecretsFromText,
  validateCredentials,
  type ProviderId,
} from './providers.ts';

export type KeyTestStatus = 'ok' | 'error' | 'untested';
export type VaultSyncState =
  | 'not_configured'
  | 'synced'
  | 'local_memory'
  | 'sync_error'
  | 'public_repo_blocked';

export interface StoredKeyEntry {
  id: string;
  provider: ProviderId;
  label: string;
  enabled: boolean;
  priority: number;
  credentials: Record<string, string>;
  createdAt: string;
  updatedAt: string;
  lastTestedAt: string | null;
  lastTestStatus: KeyTestStatus;
  lastTestMessage: string | null;
  cooldownUntil: string | null;
}

export interface MaskedKeyEntry {
  id: string;
  provider: ProviderId;
  providerName: string;
  isolation: string;
  label: string;
  enabled: boolean;
  priority: number;
  maskedHint: string;
  maskedFields: Record<string, string>;
  createdAt: string;
  updatedAt: string;
  lastTestedAt: string | null;
  lastTestStatus: KeyTestStatus;
  lastTestMessage: string | null;
  cooldownUntil: string | null;
  inCooldown: boolean;
}

export interface VaultStatus {
  state: VaultSyncState;
  configured: boolean;
  missingEnvVars: string[];
  repo: string;
  branch: string;
  filePath: string;
  lastSyncedAt: string | null;
  message: string;
}

export interface DecryptedRoutingCandidate {
  mode: 'auto' | 'pinned';
  provider: ProviderId;
  keyId: string;
  keyLabel: string;
  credentials: Record<string, string>;
}

const COOLDOWN_MS = 5 * 60 * 1000;

function toMasked(entry: StoredKeyEntry): MaskedKeyEntry {
  const schema = getProviderSchema(entry.provider);
  const cooldownMs = entry.cooldownUntil ? Date.parse(entry.cooldownUntil) : 0;
  return {
    id: entry.id,
    provider: entry.provider,
    providerName: schema.name,
    isolation: schema.isolation,
    label: entry.label,
    enabled: entry.enabled,
    priority: entry.priority,
    maskedHint: getPrimaryMaskedHint(entry.provider, entry.credentials),
    maskedFields: maskCredentialFields(entry.provider, entry.credentials),
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    lastTestedAt: entry.lastTestedAt,
    lastTestStatus: entry.lastTestStatus,
    lastTestMessage: entry.lastTestMessage,
    cooldownUntil: entry.cooldownUntil,
    inCooldown: cooldownMs > Date.now(),
  };
}

function normalizePriorities(entries: StoredKeyEntry[]): void {
  entries.sort((a, b) => a.priority - b.priority || a.createdAt.localeCompare(b.createdAt));
  entries.forEach((entry, idx) => {
    entry.priority = idx + 1;
  });
}

class KeyManager {
  // Decrypted keys live ONLY in server memory; persisted encrypted inside the private HF dataset repo.
  private entries: StoredKeyEntry[] = [];
  private bindingsGetter: () => unknown[] = () => [];
  private bindingsSetter: (bindings: unknown[]) => void = () => undefined;
  private volumesGetter: () => unknown[] = () => [];
  private volumesSetter: (volumes: unknown[]) => void = () => undefined;
  private snapshotLabelsGetter: () => Record<string, string> = () => ({});
  private snapshotLabelsSetter: (labels: Record<string, string>) => void = () => undefined;
  private sandboxSecretsGetter: () => Record<string, unknown[]> = () => ({});
  private sandboxSecretsSetter: (secrets: Record<string, unknown[]>) => void = () => undefined;
  private mcpTokensGetter: () => unknown[] = () => [];
  private mcpTokensSetter: (tokens: unknown[]) => void = () => undefined;
  private bootSynced = false;
  private vaultState: VaultSyncState = 'not_configured';
  private lastSyncedAt: string | null = null;
  private vaultMessage =
    'Set HF_TOKEN, HF_DATASET_REPO, and APP_PASSCODE (or VAULT_MASTER_KEY) to persist encrypted keys and sandbox bindings.';

  registerBindingsStore(getter: () => unknown[], setter: (bindings: unknown[]) => void): void {
    this.bindingsGetter = getter;
    this.bindingsSetter = setter;
  }

  registerVolumesStore(getter: () => unknown[], setter: (volumes: unknown[]) => void): void {
    this.volumesGetter = getter;
    this.volumesSetter = setter;
  }

  registerSnapshotLabelsStore(
    getter: () => Record<string, string>,
    setter: (labels: Record<string, string>) => void
  ): void {
    this.snapshotLabelsGetter = getter;
    this.snapshotLabelsSetter = setter;
  }

  registerSandboxSecretsStore(
    getter: () => Record<string, unknown[]>,
    setter: (secrets: Record<string, unknown[]>) => void
  ): void {
    this.sandboxSecretsGetter = getter;
    this.sandboxSecretsSetter = setter;
  }

  registerMcpTokensStore(getter: () => unknown[], setter: (tokens: unknown[]) => void): void {
    this.mcpTokensGetter = getter;
    this.mcpTokensSetter = setter;
  }

  private refreshUnconfiguredState(): void {
    const cfg = getVaultConfig();
    if (!cfg.status.configured) {
      this.vaultState = this.entries.length > 0 ? 'local_memory' : 'not_configured';
      this.vaultMessage =
        this.entries.length > 0
          ? `Held in server memory only. Set ${cfg.status.missingEnvVars.join(', ')} to save encrypted backups to Hugging Face.`
          : `Vault not connected. Set ${cfg.status.missingEnvVars.join(', ')} to persist encrypted keys in your private Hugging Face dataset.`;
    }
  }

  async ensureBootSynced(): Promise<void> {
    if (this.bootSynced) return;
    this.bootSynced = true;
    const cfg = getVaultConfig();
    if (!cfg.status.configured) {
      this.refreshUnconfiguredState();
      return;
    }
    try {
      await this.syncFromVault();
    } catch {
      // Captured into vaultState / vaultMessage inside syncFromVault
    }
  }

  getVaultStatus(): VaultStatus {
    const cfg = getVaultConfig();
    if (!cfg.status.configured) {
      this.refreshUnconfiguredState();
    }
    return {
      state: this.vaultState,
      configured: cfg.status.configured,
      missingEnvVars: cfg.status.missingEnvVars,
      repo: cfg.status.repo,
      branch: cfg.status.branch,
      filePath: cfg.status.filePath,
      lastSyncedAt: this.lastSyncedAt,
      message: this.vaultMessage,
    };
  }

  async listKeysPayload(): Promise<{
    providers: typeof PROVIDERS;
    keys: MaskedKeyEntry[];
    vault: VaultStatus;
  }> {
    await this.ensureBootSynced();
    normalizePriorities(this.entries);
    return {
      providers: PROVIDERS,
      keys: this.entries.map(toMasked),
      vault: this.getVaultStatus(),
    };
  }

  private persistQueue: Promise<void> = Promise.resolve();

  private async writeVaultSnapshotNow(): Promise<void> {
    const cfg = getVaultConfig();
    if (!cfg.status.configured) {
      this.refreshUnconfiguredState();
      return;
    }

    try {
      const { updatedAt } = await pushEncryptedVaultDocument({
        keys: this.entries,
        bindings: this.bindingsGetter(),
        volumes: this.volumesGetter(),
        snapshotLabels: this.snapshotLabelsGetter(),
        sandboxSecrets: this.sandboxSecretsGetter(),
        mcpTokens: this.mcpTokensGetter(),
      });
      this.vaultState = 'synced';
      this.lastSyncedAt = updatedAt;
      this.vaultMessage = `Encrypted vault synced to ${cfg.status.repo}.`;
    } catch (err) {
      if (err instanceof PublicRepoError) {
        this.vaultState = 'public_repo_blocked';
        this.vaultMessage = err.message;
        console.error('[vault] blocked public repo:', cfg.status.repo);
        throw err;
      }
      const message = err instanceof Error ? err.message : String(err);
      this.vaultState = 'sync_error';
      this.vaultMessage = message;
      console.error('[vault] push failed:', scrubSecretsFromText(message, { token: cfg.token, masterKey: cfg.masterKey }));
      throw err;
    }
  }

  async persistVaultIfConfigured(): Promise<void> {
    const cfg = getVaultConfig();
    if (!cfg.status.configured) {
      this.refreshUnconfiguredState();
      return;
    }

    // Serialize concurrent commits so rapid edits never collide on HF Hub.
    const run = this.persistQueue.then(
      () => this.writeVaultSnapshotNow(),
      () => this.writeVaultSnapshotNow()
    );
    this.persistQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  async pushToVault(): Promise<{
    providers: typeof PROVIDERS;
    keys: MaskedKeyEntry[];
    vault: VaultStatus;
  }> {
    const cfg = getVaultConfig();
    if (!cfg.status.configured) {
      this.refreshUnconfiguredState();
      throw new Error(`Vault not configured. Missing: ${cfg.status.missingEnvVars.join(', ')}`);
    }
    await this.persistVaultIfConfigured();
    normalizePriorities(this.entries);
    return {
      providers: PROVIDERS,
      keys: this.entries.map(toMasked),
      vault: this.getVaultStatus(),
    };
  }

  async syncFromVault(): Promise<{
    providers: typeof PROVIDERS;
    keys: MaskedKeyEntry[];
    vault: VaultStatus;
  }> {
    const cfg = getVaultConfig();
    if (!cfg.status.configured) {
      this.refreshUnconfiguredState();
      throw new Error(`Vault not configured. Missing: ${cfg.status.missingEnvVars.join(', ')}`);
    }

    try {
      const pulled = await pullEncryptedVaultDocument<
        StoredKeyEntry,
        unknown,
        unknown,
        unknown,
        unknown
      >();
      this.entries = pulled.document.keys.filter(
        (e) => e && typeof e.id === 'string' && isValidProviderId(e.provider) && e.credentials
      );
      normalizePriorities(this.entries);
      this.bindingsSetter(pulled.document.bindings);
      this.volumesSetter(pulled.document.volumes);
      this.snapshotLabelsSetter(pulled.document.snapshotLabels);
      this.sandboxSecretsSetter(pulled.document.sandboxSecrets);
      this.mcpTokensSetter(pulled.document.mcpTokens);
      this.vaultState = 'synced';
      this.lastSyncedAt = pulled.updatedAt;
      this.vaultMessage = pulled.exists
        ? `Encrypted vault synced from ${cfg.status.repo}.`
        : `Connected to private dataset ${cfg.status.repo}. First saved key will initialize ${cfg.status.filePath}.`;
      return {
        providers: PROVIDERS,
        keys: this.entries.map(toMasked),
        vault: this.getVaultStatus(),
      };
    } catch (err) {
      if (err instanceof PublicRepoError) {
        this.vaultState = 'public_repo_blocked';
        this.vaultMessage = err.message;
      } else {
        this.vaultState = 'sync_error';
        this.vaultMessage = err instanceof Error ? err.message : String(err);
      }
      throw err;
    }
  }

  async addKey(input: {
    provider?: unknown;
    label?: unknown;
    credentials?: unknown;
    enabled?: unknown;
  }): Promise<{ key: MaskedKeyEntry; vault: VaultStatus }> {
    await this.ensureBootSynced();
    if (!isValidProviderId(input.provider)) {
      throw new Error('Select a valid provider.');
    }
    const rawCreds =
      input.credentials && typeof input.credentials === 'object'
        ? (input.credentials as Record<string, unknown>)
        : {};
    const validatedCreds = validateCredentials(input.provider, rawCreds);
    const label = resolveUniqueLabel(
      input.provider,
      typeof input.label === 'string' ? input.label : undefined,
      this.entries
    );

    const now = new Date().toISOString();
    const entry: StoredKeyEntry = {
      id: `key_${crypto.randomUUID().slice(0, 12)}`,
      provider: input.provider,
      label,
      enabled: input.enabled === undefined ? true : Boolean(input.enabled),
      priority: this.entries.length + 1,
      credentials: validatedCreds,
      createdAt: now,
      updatedAt: now,
      lastTestedAt: null,
      lastTestStatus: 'untested',
      lastTestMessage: null,
      cooldownUntil: null,
    };

    const prevSnapshot = [...this.entries];
    this.entries.push(entry);
    normalizePriorities(this.entries);

    try {
      await this.persistVaultIfConfigured();
    } catch (err) {
      this.entries = prevSnapshot;
      throw err;
    }

    return { key: toMasked(entry), vault: this.getVaultStatus() };
  }

  async updateKey(
    id: string,
    input: {
      label?: unknown;
      credentials?: unknown;
      enabled?: unknown;
    }
  ): Promise<{ key: MaskedKeyEntry; vault: VaultStatus }> {
    await this.ensureBootSynced();
    const target = this.entries.find((e) => e.id === id);
    if (!target) throw new Error('Key not found.');

    const backup: StoredKeyEntry = {
      ...target,
      credentials: { ...target.credentials },
    };

    if (typeof input.label === 'string') {
      target.label = resolveUniqueLabel(target.provider, input.label, this.entries, target.id);
    }

    if (input.credentials && typeof input.credentials === 'object') {
      target.credentials = validateCredentials(
        target.provider,
        input.credentials as Record<string, unknown>,
        target.credentials
      );
      target.lastTestStatus = 'untested';
      target.lastTestMessage = null;
      target.cooldownUntil = null;
    }

    if (input.enabled !== undefined) {
      target.enabled = Boolean(input.enabled);
    }

    target.updatedAt = new Date().toISOString();

    try {
      await this.persistVaultIfConfigured();
    } catch (err) {
      Object.assign(target, backup);
      throw err;
    }

    return { key: toMasked(target), vault: this.getVaultStatus() };
  }

  async toggleKey(id: string): Promise<{ key: MaskedKeyEntry; vault: VaultStatus }> {
    await this.ensureBootSynced();
    const target = this.entries.find((e) => e.id === id);
    if (!target) throw new Error('Key not found.');
    return this.updateKey(id, { enabled: !target.enabled });
  }

  async moveKey(
    id: string,
    direction: 'up' | 'down'
  ): Promise<{ keys: MaskedKeyEntry[]; vault: VaultStatus }> {
    await this.ensureBootSynced();
    normalizePriorities(this.entries);
    const idx = this.entries.findIndex((e) => e.id === id);
    if (idx === -1) throw new Error('Key not found.');

    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= this.entries.length) {
      return { keys: this.entries.map(toMasked), vault: this.getVaultStatus() };
    }

    const prevSnapshot = this.entries.map((e) => ({ ...e }));
    const tmp = this.entries[idx];
    this.entries[idx] = this.entries[swapIdx];
    this.entries[swapIdx] = tmp;
    this.entries.forEach((entry, i) => {
      entry.priority = i + 1;
      entry.updatedAt = new Date().toISOString();
    });

    try {
      await this.persistVaultIfConfigured();
    } catch (err) {
      this.entries = prevSnapshot;
      throw err;
    }

    return { keys: this.entries.map(toMasked), vault: this.getVaultStatus() };
  }

  async deleteKey(id: string): Promise<{ deleted: boolean; vault: VaultStatus }> {
    await this.ensureBootSynced();
    const exists = this.entries.some((e) => e.id === id);
    if (!exists) throw new Error('Key not found.');

    const prevSnapshot = [...this.entries];
    this.entries = this.entries.filter((e) => e.id !== id);
    normalizePriorities(this.entries);

    try {
      await this.persistVaultIfConfigured();
    } catch (err) {
      this.entries = prevSnapshot;
      throw err;
    }

    return { deleted: true, vault: this.getVaultStatus() };
  }

  async testKey(id: string): Promise<{ key: MaskedKeyEntry; vault: VaultStatus }> {
    await this.ensureBootSynced();
    const target = this.entries.find((e) => e.id === id);
    if (!target) throw new Error('Key not found.');

    let status: KeyTestStatus = 'error';
    let message = 'Connection check failed.';
    let setCooldown = false;

    try {
      const check = await verifyProviderKeyRemote(target.provider, target.credentials);
      status = check.ok ? 'ok' : 'error';
      message = check.message;
      setCooldown = check.cooldown;
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      message = scrubSecretsFromText(raw, target.credentials);
      setCooldown = true;
    }

    target.lastTestedAt = new Date().toISOString();
    target.lastTestStatus = status;
    target.lastTestMessage = scrubSecretsFromText(message, target.credentials);
    target.cooldownUntil = setCooldown ? new Date(Date.now() + COOLDOWN_MS).toISOString() : null;
    target.updatedAt = target.lastTestedAt;

    try {
      await this.persistVaultIfConfigured();
    } catch {
      // Keep test outcome visible even if remote sync fails
    }

    return { key: toMasked(target), vault: this.getVaultStatus() };
  }

  // Server-internal only — never return decrypted credentials in any API or MCP response.
  async getDecryptedCandidates(options?: {
    keyId?: string;
    provider?: ProviderId;
    includeCooldown?: boolean;
  }): Promise<DecryptedRoutingCandidate[]> {
    await this.ensureBootSynced();
    normalizePriorities(this.entries);
    const now = Date.now();

    if (options?.keyId) {
      const pinned = this.entries.find((e) => e.id === options.keyId && e.enabled);
      if (!pinned) {
        throw new Error('Selected routing key was not found or is disabled.');
      }
      return [
        {
          mode: 'pinned',
          provider: pinned.provider,
          keyId: pinned.id,
          keyLabel: pinned.label,
          credentials: { ...pinned.credentials },
        },
      ];
    }

    const filtered = this.entries.filter((e) => {
      if (!e.enabled) return false;
      if (options?.provider && e.provider !== options.provider) return false;
      if (options?.includeCooldown) return true;
      const cd = e.cooldownUntil ? Date.parse(e.cooldownUntil) : 0;
      return cd <= now;
    });

    return filtered.map((e) => ({
      mode: options?.provider ? 'pinned' : 'auto',
      provider: e.provider,
      keyId: e.id,
      keyLabel: e.label,
      credentials: { ...e.credentials },
    }));
  }

  async getDecryptedKeyById(keyId: string): Promise<DecryptedRoutingCandidate> {
    await this.ensureBootSynced();
    const entry = this.entries.find((e) => e.id === keyId);
    if (!entry) {
      throw new Error(
        `Bound provider key "${keyId}" is no longer present in the workspace. Re-add it in Keys.`
      );
    }
    return {
      mode: 'pinned',
      provider: entry.provider,
      keyId: entry.id,
      keyLabel: entry.label,
      credentials: { ...entry.credentials },
    };
  }

  markKeyCooldown(keyId: string, reason: string): void {
    const entry = this.entries.find((e) => e.id === keyId);
    if (!entry) return;
    entry.cooldownUntil = new Date(Date.now() + COOLDOWN_MS).toISOString();
    entry.lastTestStatus = 'error';
    entry.lastTestMessage = scrubSecretsFromText(reason, entry.credentials);
    entry.updatedAt = new Date().toISOString();
  }

  markKeyHealthy(keyId: string): void {
    const entry = this.entries.find((e) => e.id === keyId);
    if (!entry) return;
    entry.cooldownUntil = null;
    if (entry.lastTestStatus === 'untested') {
      entry.lastTestStatus = 'ok';
      entry.lastTestedAt = new Date().toISOString();
    }
  }
}

export const keyManager = new KeyManager();
