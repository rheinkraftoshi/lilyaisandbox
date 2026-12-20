import crypto from 'node:crypto';
import {
  getVaultConfig,
  PublicRepoError,
  pullEncryptedVault,
  pushEncryptedVault,
} from './hfVault.ts';
import {
  getPrimaryMaskedHint,
  getProviderSchema,
  isValidProviderId,
  maskCredentialFields,
  PROVIDERS,
  resolveUniqueLabel,
  scrubSecretsFromText,
  validateCredentials,
  validatePublicHttpsUrl,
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

export interface SelectedRoutingKey {
  mode: 'auto' | 'pinned';
  provider: ProviderId;
  keyId: string;
  keyLabel: string;
}

const COOLDOWN_MS = 5 * 60 * 1000;
const TEST_TIMEOUT_MS = 7_000;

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

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

class KeyManager {
  // Decrypted keys live ONLY in server memory; persisted encrypted inside the private HF dataset repo.
  private entries: StoredKeyEntry[] = [];
  private bootSynced = false;
  private vaultState: VaultSyncState = 'not_configured';
  private lastSyncedAt: string | null = null;
  private vaultMessage = 'Set HF_TOKEN, HF_DATASET_REPO, and VAULT_MASTER_KEY to persist encrypted keys.';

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

  private async ensureBootSynced(): Promise<void> {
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
      // Errors are captured into vaultState / vaultMessage inside syncFromVault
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

  private async persistToVaultIfConfigured(): Promise<void> {
    const cfg = getVaultConfig();
    if (!cfg.status.configured) {
      this.refreshUnconfiguredState();
      return;
    }

    try {
      const { updatedAt } = await pushEncryptedVault(this.entries);
      this.vaultState = 'synced';
      this.lastSyncedAt = updatedAt;
      this.vaultMessage = `Encrypted vault synced to ${cfg.status.repo}.`;
    } catch (err) {
      if (err instanceof PublicRepoError) {
        this.vaultState = 'public_repo_blocked';
        this.vaultMessage = err.message;
        throw err;
      }
      this.vaultState = 'sync_error';
      this.vaultMessage = err instanceof Error ? err.message : String(err);
      throw err;
    }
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
      const pulled = await pullEncryptedVault<StoredKeyEntry>();
      this.entries = pulled.entries.filter(
        (e) => e && typeof e.id === 'string' && isValidProviderId(e.provider) && e.credentials
      );
      normalizePriorities(this.entries);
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
      await this.persistToVaultIfConfigured();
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
    if (!target) {
      throw new Error('Key not found.');
    }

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
      await this.persistToVaultIfConfigured();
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
      await this.persistToVaultIfConfigured();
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
      await this.persistToVaultIfConfigured();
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
      if (target.provider === 'pandastack') {
        const schema = getProviderSchema('pandastack');
        const base = target.credentials.baseUrl
          ? validatePublicHttpsUrl(target.credentials.baseUrl)
          : schema.defaultBaseUrl!;
        const res = await fetchWithTimeout(`${base}/v1/sandboxes`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${target.credentials.apiKey}` },
        });
        if (res.ok) {
          status = 'ok';
          message = `Connected to PandaStack (${res.status}).`;
        } else if (res.status === 401 || res.status === 403) {
          message = `PandaStack rejected the API key (${res.status}).`;
        } else if (res.status === 402 || res.status === 429 || res.status >= 500) {
          setCooldown = true;
          message = `PandaStack returned ${res.status}. Key placed on temporary cooldown.`;
        } else {
          message = `PandaStack check returned HTTP ${res.status}.`;
        }
      } else if (target.provider === 'vercel-sandbox') {
        const projectId = encodeURIComponent(target.credentials.projectId);
        const teamId = encodeURIComponent(target.credentials.teamId);
        const res = await fetchWithTimeout(
          `https://api.vercel.com/v9/projects/${projectId}?teamId=${teamId}`,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${target.credentials.token}` },
          }
        );
        if (res.ok) {
          status = 'ok';
          message = 'Vercel token, team ID, and project ID verified.';
        } else if (res.status === 401 || res.status === 403) {
          message = `Vercel rejected token or team/project access (${res.status}).`;
        } else if (res.status === 404) {
          message = 'Vercel project or team ID not found (404).';
        } else if (res.status === 402 || res.status === 429 || res.status >= 500) {
          setCooldown = true;
          message = `Vercel returned ${res.status}. Key placed on temporary cooldown.`;
        } else {
          message = `Vercel check returned HTTP ${res.status}.`;
        }
      } else if (target.provider === 'upstash-box') {
        const res = await fetchWithTimeout('https://api.box.upstash.io/v2/box', {
          method: 'GET',
          headers: { 'X-Box-Api-Key': target.credentials.apiKey },
        });
        if (res.ok) {
          status = 'ok';
          message = 'Upstash Box API key verified.';
        } else if (res.status === 401 || res.status === 403) {
          message = `Upstash Box rejected the API key (${res.status}).`;
        } else if (res.status === 402 || res.status === 429 || res.status >= 500) {
          setCooldown = true;
          message = `Upstash Box returned ${res.status}. Key placed on temporary cooldown.`;
        } else {
          message = `Upstash Box check returned HTTP ${res.status}.`;
        }
      } else if (target.provider === 'modal') {
        const idOk = /^(ak|wk)-[A-Za-z0-9_-]{6,}$/.test(target.credentials.tokenId);
        const secretOk = /^(as|ws)-[A-Za-z0-9_-]{6,}$/.test(target.credentials.tokenSecret);
        if (idOk && secretOk) {
          status = 'ok';
          message = 'Token ID & Secret format valid (Modal sandboxes authenticate via SDK, not a generic ping).';
        } else {
          status = 'error';
          message = 'Expected Modal Token ID starting with ak-/wk- and Secret starting with as-/ws-.';
        }
      }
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
      await this.persistToVaultIfConfigured();
    } catch {
      // Keep test outcome visible even if remote sync fails
    }

    return { key: toMasked(target), vault: this.getVaultStatus() };
  }

  async selectRoutingKey(options?: {
    keyId?: string;
    provider?: ProviderId;
  }): Promise<SelectedRoutingKey | null> {
    await this.ensureBootSynced();
    normalizePriorities(this.entries);
    const now = Date.now();

    if (options?.keyId) {
      const pinned = this.entries.find((e) => e.id === options.keyId && e.enabled);
      if (pinned) {
        return {
          mode: 'pinned',
          provider: pinned.provider,
          keyId: pinned.id,
          keyLabel: pinned.label,
        };
      }
    }

    const candidates = this.entries.filter((e) => {
      if (!e.enabled) return false;
      if (options?.provider && e.provider !== options.provider) return false;
      const cd = e.cooldownUntil ? Date.parse(e.cooldownUntil) : 0;
      return cd <= now;
    });

    const chosen = candidates[0];
    if (!chosen) return null;

    return {
      mode: options?.provider ? 'pinned' : 'auto',
      provider: chosen.provider,
      keyId: chosen.id,
      keyLabel: chosen.label,
    };
  }
}

export const keyManager = new KeyManager();
