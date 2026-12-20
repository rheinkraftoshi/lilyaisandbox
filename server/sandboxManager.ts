import crypto from 'node:crypto';
import { keyManager } from './keyManager.ts';
import {
  createSandboxRemote,
  createSnapshotRemote,
  createVolumeRemote,
  deleteFileRemote,
  deleteSandboxRemote,
  deleteSnapshotRemote,
  deleteVolumeRemote,
  execRemote,
  forkSandboxRemote,
  getSandboxStatusRemote,
  listFilesRemote,
  listSnapshotsRemote,
  mkdirRemote,
  ProviderRequestError,
  readFileRemote,
  restoreSnapshotRemote,
  startSandboxRemote,
  stopSandboxRemote,
  updateConfigRemote,
  writeFileRemote,
  type RemoteFileEntry,
  type RemoteSandboxStatus,
} from './providerAdapters.ts';
import {
  getProviderCapabilities,
  getProviderSchema,
  isValidProviderId,
  scrubSecretsFromText,
  type ProviderCapabilities,
  type ProviderId,
} from './providers.ts';

export type SandboxStatus = RemoteSandboxStatus;

export interface SandboxSecret {
  key: string;
  value: string;
  allowHosts: string[];
}

export interface ExecRecord {
  id: string;
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  timestamp: string;
  timedOut: boolean;
}

export interface SandboxRouting {
  mode: 'auto' | 'pinned';
  provider: ProviderId;
  providerName: string;
  isolation: string;
  keyId: string;
  keyLabel: string;
}

// Non-secret binding pointer persisted inside the encrypted HF vault alongside keys.
// NEVER store plaintext API tokens or sandbox secrets here.
export interface SandboxBinding {
  id: string;
  name: string;
  remoteId: string;
  image: string;
  cpus: number;
  memoryMib: number;
  workdir: string;
  env: Record<string, string>;
  volumes: string[];
  parentSandbox?: string;
  routing: SandboxRouting;
  createdAt: string;
  updatedAt: string;
}

export interface SandboxRecord extends SandboxBinding {
  status: SandboxStatus;
  statusMessage?: string;
  capabilities: ProviderCapabilities;
  secrets: SandboxSecret[];
  execCount: number;
  execHistory: ExecRecord[];
}

export interface SnapshotRecord {
  id: string;
  sandboxName: string;
  label: string;
  image: string;
  fileCount: number;
  sizeBytes: number;
  createdAt: string;
}

export interface VolumeRecord {
  name: string;
  provider: ProviderId;
  keyId: string;
  keyLabel: string;
  sizeLimitMib: number;
  createdAt: string;
  fileCount: number;
  sizeBytes: number;
}

export interface FileEntry extends RemoteFileEntry {}

export interface FailoverAttempt {
  keyId: string;
  keyLabel: string;
  provider: ProviderId;
  error: string;
}

const SAFE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

export function assertValidName(name: string, kind: string): string {
  const trimmed = name.trim();
  if (!SAFE_NAME_RE.test(trimmed)) {
    throw new Error(
      `Invalid ${kind} name "${name}". Use 1-64 alphanumeric characters, hyphens, or underscores, starting with an alphanumeric character.`
    );
  }
  return trimmed;
}

function redactAllSecrets(
  text: string,
  sandboxSecrets: SandboxSecret[],
  providerCreds?: Record<string, string>
): string {
  let output = text;
  for (const secret of sandboxSecrets) {
    if (secret.value && secret.value.length > 0) {
      output = output.split(secret.value).join(`[REDACTED:${secret.key}]`);
    }
  }
  if (providerCreds) {
    output = scrubSecretsFromText(output, providerCreds);
  }
  return output;
}

class SandboxManager {
  // Non-secret bindings live in memory and optionally sync to the encrypted private HF vault.
  private bindings: SandboxBinding[] = [];
  // Sandbox secrets & recent exec logs stay strictly in server memory (never written to disk).
  private runtimeSecrets = new Map<string, SandboxSecret[]>();
  private runtimeExecHistory = new Map<string, ExecRecord[]>();
  private runtimeExecCounts = new Map<string, number>();
  private runtimeVolumes: VolumeRecord[] = [];
  private statusCache = new Map<string, { status: SandboxStatus; workdir: string; statusMessage?: string; at: number }>();

  constructor() {
    keyManager.registerBindingsStore(
      () => this.bindings,
      (loaded) => {
        if (!Array.isArray(loaded)) return;
        this.bindings = loaded.filter((b): b is SandboxBinding => {
          if (!b || typeof b !== 'object') return false;
          const item = b as Partial<SandboxBinding>;
          return (
            typeof item.name === 'string' &&
            typeof item.remoteId === 'string' &&
            Boolean(item.routing && isValidProviderId(item.routing.provider) && item.routing.keyId)
          );
        });
      }
    );
  }

  private async ensureReady(): Promise<void> {
    await keyManager.ensureBootSynced();
  }

  private findBinding(name: string): SandboxBinding {
    const valid = assertValidName(name, 'sandbox');
    const binding = this.bindings.find((b) => b.name === valid);
    if (!binding) {
      throw new Error(`Sandbox "${valid}" not found.`);
    }
    return binding;
  }

  private maskSecrets(name: string): SandboxSecret[] {
    const list = this.runtimeSecrets.get(name) ?? [];
    return list.map((s) => ({
      ...s,
      value: s.value ? '••••••••' : '',
    }));
  }

  private toRecord(
    binding: SandboxBinding,
    status: SandboxStatus,
    statusMessage?: string
  ): SandboxRecord {
    return {
      ...binding,
      status,
      statusMessage,
      capabilities: getProviderCapabilities(binding.routing.provider),
      secrets: this.maskSecrets(binding.name),
      execCount: this.runtimeExecCounts.get(binding.name) ?? 0,
      execHistory: this.runtimeExecHistory.get(binding.name) ?? [],
    };
  }

  private async persistBindingsSafely(): Promise<void> {
    try {
      await keyManager.persistVaultIfConfigured();
    } catch {
      // Keep active remote binding usable even if HF vault sync fails transiently
    }
  }

  private async resolveLiveStatus(binding: SandboxBinding, forceRefresh = false): Promise<{
    status: SandboxStatus;
    workdir: string;
    statusMessage?: string;
  }> {
    const cached = this.statusCache.get(binding.name);
    if (!forceRefresh && cached && Date.now() - cached.at < 8_000) {
      return cached;
    }

    try {
      const candidate = await keyManager.getDecryptedKeyById(binding.routing.keyId);
      const live = await getSandboxStatusRemote(
        candidate.provider,
        candidate.credentials,
        binding.remoteId,
        binding.workdir
      );
      binding.workdir = live.workdir;
      const next = { ...live, at: Date.now() };
      this.statusCache.set(binding.name, next);
      return live;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const fallback = { status: 'error' as const, workdir: binding.workdir, statusMessage: msg };
      this.statusCache.set(binding.name, { ...fallback, at: Date.now() });
      return fallback;
    }
  }

  async listSandboxes(): Promise<SandboxRecord[]> {
    await this.ensureReady();
    const results = await Promise.all(
      this.bindings.map(async (binding) => {
        const live = await this.resolveLiveStatus(binding, false);
        return this.toRecord(binding, live.status, live.statusMessage);
      })
    );
    return results;
  }

  async getSandbox(name: string): Promise<SandboxRecord> {
    await this.ensureReady();
    const binding = this.findBinding(name);
    const live = await this.resolveLiveStatus(binding, true);
    return this.toRecord(binding, live.status, live.statusMessage);
  }

  async createSandbox(input: {
    name: string;
    image?: string;
    cpus?: number;
    memoryMib?: number;
    env?: Record<string, string>;
    secrets?: SandboxSecret[];
    volumes?: string[];
    routingKeyId?: string;
    files?: Array<{ path: string; content: string }>;
  }): Promise<{ sandbox: SandboxRecord; failoverAttempts: FailoverAttempt[] }> {
    await this.ensureReady();
    const name = assertValidName(input.name, 'sandbox');
    if (this.bindings.some((b) => b.name === name)) {
      throw new Error(`Sandbox "${name}" already exists.`);
    }

    const cpus = Math.min(8, Math.max(1, Number(input.cpus ?? 2)));
    const memoryMib = Math.min(4096, Math.max(128, Number(input.memoryMib ?? 512)));
    const image = (input.image || 'node:22').trim();
    const volumeNames = (input.volumes || []).map((v) => assertValidName(v, 'volume'));
    const env = input.env ?? {};
    const secrets: SandboxSecret[] = Array.isArray(input.secrets)
      ? input.secrets
          .filter((s) => s && typeof s.key === 'string' && s.key.trim() && s.value)
          .map((s) => ({
            key: s.key.trim(),
            value: String(s.value),
            allowHosts: Array.isArray(s.allowHosts) ? s.allowHosts.map(String).filter(Boolean) : [],
          }))
      : [];

    const candidates = await keyManager.getDecryptedCandidates({
      keyId: input.routingKeyId,
    });

    if (candidates.length === 0) {
      throw new Error(
        'No enabled provider key is ready. Add a Vercel Sandbox, Upstash Box, Modal, or PandaStack key in Keys first.'
      );
    }

    const attempts: FailoverAttempt[] = [];
    let lastError: unknown = null;

    for (const candidate of candidates) {
      try {
        const schema = getProviderSchema(candidate.provider);
        const created = await createSandboxRemote(candidate.provider, candidate.credentials, {
          name,
          image,
          cpus,
          memoryMib,
          env,
          volumes: schema.capabilities.volumes ? volumeNames : [],
        });

        keyManager.markKeyHealthy(candidate.keyId);

        if (input.files && input.files.length > 0) {
          for (const file of input.files) {
            await writeFileRemote(
              candidate.provider,
              candidate.credentials,
              created.remoteId,
              file.path,
              file.content,
              created.workdir
            );
          }
        }

        const now = new Date().toISOString();
        const binding: SandboxBinding = {
          id: crypto.randomUUID(),
          name,
          remoteId: created.remoteId,
          image: created.image,
          cpus,
          memoryMib,
          workdir: created.workdir,
          env,
          volumes: schema.capabilities.volumes ? volumeNames : [],
          routing: {
            mode: candidate.mode,
            provider: candidate.provider,
            providerName: schema.name,
            isolation: schema.isolation,
            keyId: candidate.keyId,
            keyLabel: candidate.keyLabel,
          },
          createdAt: now,
          updatedAt: now,
        };

        this.bindings.unshift(binding);
        if (secrets.length > 0) {
          this.runtimeSecrets.set(name, secrets);
        }
        this.statusCache.set(name, { status: created.status, workdir: created.workdir, at: Date.now() });
        await this.persistBindingsSafely();

        return {
          sandbox: this.toRecord(binding, created.status),
          failoverAttempts: attempts,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        lastError = err;
        attempts.push({
          keyId: candidate.keyId,
          keyLabel: candidate.keyLabel,
          provider: candidate.provider,
          error: scrubSecretsFromText(msg, candidate.credentials),
        });

        const retryable = err instanceof ProviderRequestError ? err.retryableForFailover : false;
        if (retryable) {
          keyManager.markKeyCooldown(candidate.keyId, msg);
        }
        // Only fail over when in auto mode and error is retryable
        if (candidate.mode === 'pinned' || !retryable) {
          break;
        }
      }
    }

    const summary = attempts.map((a) => `${a.keyLabel}: ${a.error}`).join(' | ');
    throw new Error(
      summary || (lastError instanceof Error ? lastError.message : 'Failed to create remote sandbox.')
    );
  }

  async updateSandboxConfig(
    name: string,
    input: {
      cpus?: number;
      memoryMib?: number;
      env?: Record<string, string>;
      secrets?: SandboxSecret[];
    }
  ): Promise<SandboxRecord> {
    await this.ensureReady();
    const binding = this.findBinding(name);
    const caps = getProviderCapabilities(binding.routing.provider);

    if (input.cpus !== undefined && input.cpus !== binding.cpus) {
      if (!caps.updateConfig) {
        throw new Error(
          `${binding.routing.providerName} does not support live CPU resizing after sandbox creation.`
        );
      }
      const candidate = await keyManager.getDecryptedKeyById(binding.routing.keyId);
      const nextCpus = Math.min(8, Math.max(1, Number(input.cpus)));
      await updateConfigRemote(candidate.provider, candidate.credentials, binding.remoteId, {
        cpus: nextCpus,
      });
      binding.cpus = nextCpus;
    }

    if (input.memoryMib !== undefined && input.memoryMib !== binding.memoryMib) {
      throw new Error(
        `${binding.routing.providerName} does not support live memory resizing after sandbox creation.`
      );
    }

    if (input.env !== undefined) {
      const nextEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(input.env)) {
        const key = k.trim();
        if (key) nextEnv[key] = String(v);
      }
      binding.env = nextEnv;
    }

    if (input.secrets !== undefined) {
      const existing = this.runtimeSecrets.get(binding.name) ?? [];
      const existingByKey = new Map(existing.map((s) => [s.key, s.value]));
      const nextSecrets: SandboxSecret[] = [];
      for (const sec of input.secrets) {
        const key = sec.key.trim();
        if (!key) continue;
        const resolvedValue =
          sec.value === '••••••••' ? (existingByKey.get(key) ?? '') : sec.value;
        nextSecrets.push({
          key,
          value: resolvedValue,
          allowHosts: Array.isArray(sec.allowHosts)
            ? sec.allowHosts.map((h) => h.trim()).filter(Boolean)
            : [],
        });
      }
      this.runtimeSecrets.set(binding.name, nextSecrets);
    }

    binding.updatedAt = new Date().toISOString();
    await this.persistBindingsSafely();
    const live = await this.resolveLiveStatus(binding, false);
    return this.toRecord(binding, live.status, live.statusMessage);
  }

  async setSandboxStatus(name: string, status: 'running' | 'stopped'): Promise<SandboxRecord> {
    await this.ensureReady();
    const binding = this.findBinding(name);
    const candidate = await keyManager.getDecryptedKeyById(binding.routing.keyId);

    if (status === 'running') {
      await startSandboxRemote(candidate.provider, candidate.credentials, binding.remoteId);
    } else {
      await stopSandboxRemote(candidate.provider, candidate.credentials, binding.remoteId);
    }

    binding.updatedAt = new Date().toISOString();
    this.statusCache.set(binding.name, { status, workdir: binding.workdir, at: Date.now() });
    await this.persistBindingsSafely();
    return this.toRecord(binding, status);
  }

  async forkSandbox(sourceName: string, targetName: string): Promise<SandboxRecord> {
    await this.ensureReady();
    const source = this.findBinding(sourceName);
    const target = assertValidName(targetName, 'sandbox');
    if (this.bindings.some((b) => b.name === target)) {
      throw new Error(`Sandbox "${target}" already exists.`);
    }

    const candidate = await keyManager.getDecryptedKeyById(source.routing.keyId);
    const forked = await forkSandboxRemote(
      candidate.provider,
      candidate.credentials,
      source.remoteId,
      target,
      {
        image: source.image,
        cpus: source.cpus,
        memoryMib: source.memoryMib,
        env: source.env,
      }
    );

    const now = new Date().toISOString();
    const binding: SandboxBinding = {
      id: crypto.randomUUID(),
      name: target,
      remoteId: forked.remoteId,
      image: source.image,
      cpus: source.cpus,
      memoryMib: source.memoryMib,
      workdir: forked.workdir,
      env: { ...source.env },
      volumes: [],
      parentSandbox: source.name,
      routing: { ...source.routing },
      createdAt: now,
      updatedAt: now,
    };

    const sourceSecrets = this.runtimeSecrets.get(source.name);
    if (sourceSecrets?.length) {
      this.runtimeSecrets.set(
        target,
        sourceSecrets.map((s) => ({ ...s, allowHosts: [...s.allowHosts] }))
      );
    }

    this.bindings.unshift(binding);
    this.statusCache.set(target, { status: forked.status, workdir: forked.workdir, at: Date.now() });
    await this.persistBindingsSafely();
    return this.toRecord(binding, forked.status);
  }

  async deleteSandbox(name: string): Promise<void> {
    await this.ensureReady();
    const binding = this.findBinding(name);
    const candidate = await keyManager.getDecryptedKeyById(binding.routing.keyId);
    await deleteSandboxRemote(candidate.provider, candidate.credentials, binding.remoteId);

    this.bindings = this.bindings.filter((b) => b.name !== binding.name);
    this.runtimeSecrets.delete(binding.name);
    this.runtimeExecHistory.delete(binding.name);
    this.runtimeExecCounts.delete(binding.name);
    this.statusCache.delete(binding.name);
    await this.persistBindingsSafely();
  }

  async execInSandbox(name: string, command: string, timeoutMs = 10_000): Promise<ExecRecord> {
    await this.ensureReady();
    const binding = this.findBinding(name);
    const trimmed = command.trim();
    if (!trimmed) throw new Error('Command cannot be empty.');

    const candidate = await keyManager.getDecryptedKeyById(binding.routing.keyId);
    const secrets = this.runtimeSecrets.get(binding.name) ?? [];
    const env: Record<string, string> = {
      SANDBOX_NAME: binding.name,
      SANDBOX_IMAGE: binding.image,
      ...binding.env,
    };
    for (const secret of secrets) {
      env[secret.key] = secret.value;
    }

    const res = await execRemote(candidate.provider, candidate.credentials, binding.remoteId, {
      command: trimmed,
      timeoutMs,
      env,
      workdir: binding.workdir,
    });

    const record: ExecRecord = {
      id: crypto.randomUUID(),
      command: trimmed,
      exitCode: res.exitCode,
      stdout: redactAllSecrets(res.stdout, secrets, candidate.credentials),
      stderr: redactAllSecrets(res.stderr, secrets, candidate.credentials),
      durationMs: res.durationMs,
      timestamp: new Date().toISOString(),
      timedOut: res.timedOut,
    };

    const prevCount = this.runtimeExecCounts.get(binding.name) ?? 0;
    this.runtimeExecCounts.set(binding.name, prevCount + 1);
    const prevHistory = this.runtimeExecHistory.get(binding.name) ?? [];
    this.runtimeExecHistory.set(binding.name, [record, ...prevHistory].slice(0, 50));
    binding.updatedAt = record.timestamp;

    return record;
  }

  async listFiles(name: string, relDir = ''): Promise<FileEntry[]> {
    await this.ensureReady();
    const binding = this.findBinding(name);
    const candidate = await keyManager.getDecryptedKeyById(binding.routing.keyId);
    return listFilesRemote(
      candidate.provider,
      candidate.credentials,
      binding.remoteId,
      relDir,
      binding.workdir
    );
  }

  async readFile(
    name: string,
    relPath: string
  ): Promise<{ path: string; content: string; sizeBytes: number }> {
    await this.ensureReady();
    const binding = this.findBinding(name);
    const candidate = await keyManager.getDecryptedKeyById(binding.routing.keyId);
    return readFileRemote(
      candidate.provider,
      candidate.credentials,
      binding.remoteId,
      relPath,
      binding.workdir
    );
  }

  async writeFile(name: string, relPath: string, content: string): Promise<void> {
    await this.ensureReady();
    const binding = this.findBinding(name);
    const candidate = await keyManager.getDecryptedKeyById(binding.routing.keyId);
    await writeFileRemote(
      candidate.provider,
      candidate.credentials,
      binding.remoteId,
      relPath,
      content,
      binding.workdir
    );
    binding.updatedAt = new Date().toISOString();
  }

  async createDirectory(name: string, relPath: string): Promise<void> {
    await this.ensureReady();
    const binding = this.findBinding(name);
    const candidate = await keyManager.getDecryptedKeyById(binding.routing.keyId);
    await mkdirRemote(
      candidate.provider,
      candidate.credentials,
      binding.remoteId,
      relPath,
      binding.workdir
    );
    binding.updatedAt = new Date().toISOString();
  }

  async deleteFile(name: string, relPath: string): Promise<void> {
    await this.ensureReady();
    const binding = this.findBinding(name);
    const candidate = await keyManager.getDecryptedKeyById(binding.routing.keyId);
    await deleteFileRemote(
      candidate.provider,
      candidate.credentials,
      binding.remoteId,
      relPath,
      binding.workdir
    );
    binding.updatedAt = new Date().toISOString();
  }

  async listSnapshots(sandboxName?: string): Promise<SnapshotRecord[]> {
    await this.ensureReady();
    const targets = sandboxName
      ? [this.findBinding(sandboxName)]
      : this.bindings.filter((b) => getProviderCapabilities(b.routing.provider).snapshots);

    const all: SnapshotRecord[] = [];
    for (const binding of targets) {
      if (!getProviderCapabilities(binding.routing.provider).snapshots) continue;
      try {
        const candidate = await keyManager.getDecryptedKeyById(binding.routing.keyId);
        const snaps = await listSnapshotsRemote(
          candidate.provider,
          candidate.credentials,
          binding.remoteId,
          binding.image
        );
        for (const s of snaps) {
          all.push({ ...s, sandboxName: binding.name });
        }
      } catch {
        // Skip unreachable sandbox during aggregate snapshot listing
      }
    }
    return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async createSnapshot(sandboxName: string, label?: string): Promise<SnapshotRecord> {
    await this.ensureReady();
    const binding = this.findBinding(sandboxName);
    const candidate = await keyManager.getDecryptedKeyById(binding.routing.keyId);
    const snap = await createSnapshotRemote(
      candidate.provider,
      candidate.credentials,
      binding.remoteId,
      binding.image,
      label
    );
    binding.updatedAt = new Date().toISOString();
    return { ...snap, sandboxName: binding.name };
  }

  async restoreSnapshot(sandboxName: string, snapshotId: string): Promise<SandboxRecord> {
    await this.ensureReady();
    const binding = this.findBinding(sandboxName);
    const candidate = await keyManager.getDecryptedKeyById(binding.routing.keyId);
    const restored = await restoreSnapshotRemote(
      candidate.provider,
      candidate.credentials,
      binding.remoteId,
      snapshotId,
      {
        name: binding.name,
        image: binding.image,
        cpus: binding.cpus,
        memoryMib: binding.memoryMib,
        env: binding.env,
      }
    );
    binding.remoteId = restored.remoteId;
    binding.workdir = restored.workdir;
    binding.updatedAt = new Date().toISOString();
    this.statusCache.set(binding.name, { status: restored.status, workdir: restored.workdir, at: Date.now() });
    await this.persistBindingsSafely();
    return this.toRecord(binding, restored.status);
  }

  async deleteSnapshot(snapshotId: string, sandboxName?: string): Promise<void> {
    await this.ensureReady();
    if (sandboxName) {
      const binding = this.findBinding(sandboxName);
      const candidate = await keyManager.getDecryptedKeyById(binding.routing.keyId);
      await deleteSnapshotRemote(
        candidate.provider,
        candidate.credentials,
        binding.remoteId,
        snapshotId
      );
      return;
    }

    for (const binding of this.bindings) {
      if (!getProviderCapabilities(binding.routing.provider).snapshots) continue;
      try {
        const candidate = await keyManager.getDecryptedKeyById(binding.routing.keyId);
        const list = await listSnapshotsRemote(
          candidate.provider,
          candidate.credentials,
          binding.remoteId,
          binding.image
        );
        if (list.some((s) => s.id === snapshotId)) {
          await deleteSnapshotRemote(
            candidate.provider,
            candidate.credentials,
            binding.remoteId,
            snapshotId
          );
          return;
        }
      } catch {
        // Continue searching remaining sandboxes
      }
    }
    throw new Error(`Snapshot "${snapshotId}" not found.`);
  }

  async listVolumes(): Promise<VolumeRecord[]> {
    await this.ensureReady();
    return this.runtimeVolumes;
  }

  async createVolume(
    name: string,
    sizeLimitMib = 512,
    routingKeyId?: string
  ): Promise<VolumeRecord> {
    await this.ensureReady();
    const valid = assertValidName(name, 'volume');
    if (this.runtimeVolumes.some((v) => v.name === valid)) {
      throw new Error(`Volume "${valid}" already exists.`);
    }

    const candidates = routingKeyId
      ? await keyManager.getDecryptedCandidates({ keyId: routingKeyId })
      : await keyManager.getDecryptedCandidates({ provider: 'modal' });

    const candidate = candidates[0];
    if (!candidate || !getProviderCapabilities(candidate.provider).volumes) {
      throw new Error(
        'Persistent shared volumes require an enabled Modal provider key. Add one in Keys first.'
      );
    }

    const created = await createVolumeRemote(
      candidate.provider,
      candidate.credentials,
      valid,
      Math.min(8192, Math.max(64, Number(sizeLimitMib)))
    );

    const record: VolumeRecord = {
      ...created,
      provider: candidate.provider,
      keyId: candidate.keyId,
      keyLabel: candidate.keyLabel,
    };
    this.runtimeVolumes.unshift(record);
    return record;
  }

  async deleteVolume(name: string): Promise<void> {
    await this.ensureReady();
    const valid = assertValidName(name, 'volume');
    const existing = this.runtimeVolumes.find((v) => v.name === valid);

    const candidates = existing
      ? [await keyManager.getDecryptedKeyById(existing.keyId)]
      : await keyManager.getDecryptedCandidates({ provider: 'modal' });

    const candidate = candidates[0];
    if (!candidate || !getProviderCapabilities(candidate.provider).volumes) {
      throw new Error('No Modal provider key available to delete this volume.');
    }

    await deleteVolumeRemote(candidate.provider, candidate.credentials, valid);
    this.runtimeVolumes = this.runtimeVolumes.filter((v) => v.name !== valid);
  }
}

export const sandboxManager = new SandboxManager();
