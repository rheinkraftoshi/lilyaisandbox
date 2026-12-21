import { Sandbox as VercelSandbox, Snapshot as VercelSnapshot, type NetworkPolicy } from '@vercel/sandbox';
import { Box as UpstashBox, type Runtime as UpstashRuntime } from '@upstash/box';
import { ModalClient } from 'modal';
import {
  getProviderCapabilities,
  getProviderSchema,
  scrubSecretsFromText,
  validatePublicHttpsUrl,
  type ProviderCapabilities,
  type ProviderId,
} from './providers.ts';

export type RemoteSandboxStatus = 'running' | 'stopped' | 'error';

export interface RemoteExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
}

export interface RemoteFileEntry {
  name: string;
  path: string;
  type: 'file' | 'directory';
  sizeBytes: number;
  updatedAt: string;
}

export interface RemoteSnapshotRecord {
  id: string;
  label: string;
  image: string;
  sizeBytes?: number;
  fileCount?: number;
  createdAt: string;
}

export interface RemoteVolumeRecord {
  name: string;
  createdAt: string;
  fileCount?: number;
  sizeBytes?: number;
}

export interface RemoteCreateInput {
  name: string;
  image: string;
  cpus: number;
  memoryMib: number;
  env: Record<string, string>;
  volumes: string[];
  allowedHosts?: string[];
}

export interface RemoteCreateResult {
  remoteId: string;
  status: RemoteSandboxStatus;
  workdir: string;
  image: string;
  cpus: number;
  memoryMib: number;
  capabilities: ProviderCapabilities;
  networkPolicyApplied: boolean;
}

export class ProviderRequestError extends Error {
  readonly status?: number;
  readonly retryableForFailover: boolean;

  constructor(message: string, options?: { status?: number; retryableForFailover?: boolean }) {
    super(message);
    this.name = 'ProviderRequestError';
    this.status = options?.status;
    this.retryableForFailover = Boolean(options?.retryableForFailover);
  }
}

const HTTP_TIMEOUT_MS = 15_000;
const MAX_OUTPUT_BYTES = 64 * 1024;
const DEFAULT_MODAL_APP = 'lilyaisandbox-runtime';

function clampOutput(text: string): string {
  if (text.length <= MAX_OUTPUT_BYTES) return text;
  return `${text.slice(0, MAX_OUTPUT_BYTES)}\n... [truncated]`;
}

export function isFailoverStatus(status?: number): boolean {
  if (!status) return false;
  return status === 402 || status === 429 || status >= 500;
}

export function classifyProviderError(err: unknown, credentials: Record<string, string>): ProviderRequestError {
  if (err instanceof ProviderRequestError) return err;
  const raw = err instanceof Error ? err.message : String(err);
  const msg = scrubSecretsFromText(raw, credentials);

  const maybeStatus =
    (err && typeof err === 'object' && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : undefined) ??
    (err && typeof err === 'object' && 'statusCode' in err && typeof (err as { statusCode?: unknown }).statusCode === 'number'
      ? (err as { statusCode: number }).statusCode
      : undefined);

  const lower = msg.toLowerCase();
  const isRateOrQuota =
    isFailoverStatus(maybeStatus) ||
    /\b(402|429|500|502|503|504)\b/.test(lower) ||
    lower.includes('rate limit') ||
    lower.includes('quota') ||
    lower.includes('insufficient') ||
    lower.includes('timeout') ||
    lower.includes('econnreset') ||
    lower.includes('fetch failed') ||
    lower.includes('unavailable') ||
    lower.includes('resource_exhausted');

  return new ProviderRequestError(msg, {
    status: maybeStatus,
    retryableForFailover: isRateOrQuota,
  });
}

function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function normalizeRelativePath(raw: string): string {
  const cleaned = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  if (cleaned.includes('\0')) {
    throw new Error('Path contains invalid null byte.');
  }
  const parts = cleaned.split('/').filter((p) => p && p !== '.');
  for (const part of parts) {
    if (part === '..') {
      throw new Error(`Path escapes workspace root: ${raw}`);
    }
  }
  return parts.join('/');
}

function joinRemotePath(workdir: string, rawRel: string): { abs: string; rel: string } {
  const base = workdir.replace(/\/+$/, '') || '/';
  const rel = normalizeRelativePath(rawRel);
  if (!rel) return { abs: base, rel: '' };
  return { abs: `${base}/${rel}`, rel };
}

function mapVercelImage(image: string): string {
  const lower = image.toLowerCase();
  if (lower.includes('python')) return 'vercel/sandbox/python:3.14';
  if (lower.includes('node') && lower.includes('24')) return 'vercel/sandbox/node:24';
  if (lower.includes('node') && lower.includes('26')) return 'vercel/sandbox/node:26';
  if (lower.includes('node')) return 'vercel/sandbox/node:22';
  if (lower.includes('ubuntu')) return 'vercel/sandbox/ubuntu';
  if (lower.includes('arch')) return 'vercel/sandbox/arch';
  return 'vercel/sandbox/universal';
}

function mapUpstashRuntime(image: string): UpstashRuntime {
  const lower = image.toLowerCase();
  if (lower.includes('python') && lower.includes('alpine')) return 'python-alpine';
  if (lower.includes('python')) return 'python';
  if (lower.includes('rust') && lower.includes('alpine')) return 'rust-alpine';
  if (lower.includes('rust')) return 'rust';
  if (lower.includes('go') && lower.includes('alpine')) return 'golang-alpine';
  if (lower.includes('go')) return 'golang';
  if (lower.includes('ruby') && lower.includes('alpine')) return 'ruby-alpine';
  if (lower.includes('ruby')) return 'ruby';
  if (lower.includes('alpine')) return 'node-alpine';
  return 'node';
}

function mapUpstashSize(cpus: number, memoryMib: number): 'small' | 'medium' | 'large' {
  if (cpus >= 6 || memoryMib >= 12288) return 'large';
  if (cpus >= 4 || memoryMib >= 6144) return 'medium';
  return 'small';
}

export function buildVercelNetworkPolicy(allowedHosts?: string[]): NetworkPolicy {
  const cleaned = (allowedHosts ?? []).map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (cleaned.length === 0 || cleaned.includes('*')) {
    return 'allow-all';
  }
  const unique = Array.from(new Set(cleaned));
  return { allow: unique };
}

function mapModalRegistryImage(image: string): string {
  const trimmed = image.trim();
  if (!trimmed) return 'node:22-slim';
  if (trimmed === 'node:22') return 'node:22-slim';
  if (trimmed === 'python:3.12') return 'python:3.12-slim';
  if (trimmed === 'alpine') return 'alpine:latest';
  if (trimmed === 'ubuntu') return 'ubuntu:24.04';
  return trimmed;
}

function getPandaStackBaseUrl(credentials: Record<string, string>): string {
  const schema = getProviderSchema('pandastack');
  return credentials.baseUrl
    ? validatePublicHttpsUrl(credentials.baseUrl)
    : schema.defaultBaseUrl!;
}

async function pandaFetch(
  credentials: Record<string, string>,
  endpoint: string,
  init?: RequestInit,
  timeoutMs = HTTP_TIMEOUT_MS
): Promise<Response> {
  const base = getPandaStackBaseUrl(credentials);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(`${base}${endpoint}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${credentials.apiKey}`,
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function assertPandaOk(
  res: Response,
  credentials: Record<string, string>,
  action: string
): Promise<unknown> {
  const text = await res.text().catch(() => '');
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  if (!res.ok) {
    const detail =
      parsed && typeof parsed === 'object' && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : parsed && typeof parsed === 'object' && 'message' in parsed
          ? String((parsed as { message: unknown }).message)
          : text.slice(0, 240);
    throw new ProviderRequestError(
      scrubSecretsFromText(
        `PandaStack ${action} failed (${res.status})${detail ? `: ${detail}` : '.'}`,
        credentials
      ),
      {
        status: res.status,
        retryableForFailover: isFailoverStatus(res.status),
      }
    );
  }
  return parsed;
}

function vercelCreds(credentials: Record<string, string>) {
  return {
    token: credentials.token,
    teamId: credentials.teamId,
    projectId: credentials.projectId,
  };
}

function upstashOpts(credentials: Record<string, string>) {
  return {
    apiKey: credentials.apiKey,
    ...(credentials.baseUrl ? { baseUrl: validatePublicHttpsUrl(credentials.baseUrl) } : {}),
  };
}

function createModalClient(credentials: Record<string, string>): ModalClient {
  return new ModalClient({
    tokenId: credentials.tokenId,
    tokenSecret: credentials.tokenSecret,
  });
}

function normalizeVercelStatus(raw?: string): RemoteSandboxStatus {
  if (raw === 'running' || raw === 'pending' || raw === 'snapshotting') return 'running';
  if (raw === 'failed' || raw === 'aborted') return 'error';
  return 'stopped';
}

function formatEnvExports(env?: Record<string, string>): string {
  if (!env) return '';
  const exports: string[] = [];
  for (const [k, v] of Object.entries(env)) {
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) {
      exports.push(`export ${k}=${shQuote(String(v))}`);
    }
  }
  return exports.length > 0 ? `${exports.join('; ')}; ` : '';
}

function unsupportedError(provider: ProviderId, action: string): ProviderRequestError {
  const schema = getProviderSchema(provider);
  return new ProviderRequestError(
    `${schema.name} does not support ${action}. ${schema.capabilityNotes}`,
    { retryableForFailover: false }
  );
}

// Remote POSIX filesystem helpers executed strictly INSIDE the remote cloud container/VM
async function remoteFsListViaExec(
  execFn: (cmd: string) => Promise<RemoteExecResult>,
  workdir: string,
  relDir: string
): Promise<RemoteFileEntry[]> {
  const { abs, rel } = joinRemotePath(workdir, relDir);
  const script = [
    `DIR=${shQuote(abs)}`,
    'if [ ! -d "$DIR" ]; then echo "NOT_DIR" >&2; exit 2; fi',
    'for entry in "$DIR"/* "$DIR"/.[!.]* "$DIR"/..?*; do',
    '  [ -e "$entry" ] || continue',
    '  name=$(basename "$entry")',
    '  if [ -d "$entry" ]; then typ="d"; sz=0; else typ="f"; sz=$(wc -c < "$entry" 2>/dev/null || echo 0); fi',
    '  mtime=$(date -u -r "$entry" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u +%Y-%m-%dT%H:%M:%SZ)',
    '  printf "%s\\t%s\\t%s\\t%s\\n" "$typ" "$sz" "$mtime" "$name"',
    'done',
  ].join('\n');

  const res = await execFn(script);
  if (res.exitCode !== 0) {
    throw new Error(res.stderr.trim() || `Unable to list directory "${rel || '/'}"`);
  }

  const entries: RemoteFileEntry[] = [];
  for (const line of res.stdout.split('\n')) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    if (parts.length < 4) continue;
    const [typ, szRaw, mtime, ...nameParts] = parts;
    const name = nameParts.join('\t');
    const entryRel = rel ? `${rel}/${name}` : name;
    entries.push({
      name,
      path: entryRel,
      type: typ === 'd' ? 'directory' : 'file',
      sizeBytes: Number(szRaw) || 0,
      updatedAt: mtime || new Date().toISOString(),
    });
  }

  return entries.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

async function remoteFsReadViaExec(
  execFn: (cmd: string) => Promise<RemoteExecResult>,
  workdir: string,
  relPath: string
): Promise<{ path: string; content: string; sizeBytes: number }> {
  const { abs, rel } = joinRemotePath(workdir, relPath);
  if (!rel) throw new Error('File path is required.');
  const script = [
    `FILE=${shQuote(abs)}`,
    'if [ -d "$FILE" ]; then echo "IS_DIR" >&2; exit 2; fi',
    'if [ ! -f "$FILE" ]; then echo "NOT_FOUND" >&2; exit 3; fi',
    'base64 "$FILE" | tr -d "\\n"',
  ].join('\n');

  const res = await execFn(script);
  if (res.exitCode !== 0) {
    const err = res.stderr.trim();
    if (err.includes('IS_DIR')) throw new Error(`"${rel}" is a directory.`);
    if (err.includes('NOT_FOUND')) throw new Error(`File "${rel}" not found.`);
    throw new Error(err || `Failed to read "${rel}".`);
  }

  const buf = Buffer.from(res.stdout.trim(), 'base64');
  return {
    path: rel,
    content: buf.toString('utf-8'),
    sizeBytes: buf.byteLength,
  };
}

async function remoteFsWriteViaExec(
  execFn: (cmd: string) => Promise<RemoteExecResult>,
  workdir: string,
  relPath: string,
  content: string
): Promise<void> {
  const { abs, rel } = joinRemotePath(workdir, relPath);
  if (!rel) throw new Error('File path is required.');
  const b64 = Buffer.from(content, 'utf-8').toString('base64');
  const script = [
    `FILE=${shQuote(abs)}`,
    'mkdir -p "$(dirname "$FILE")"',
    `printf %s ${shQuote(b64)} | base64 -d > "$FILE"`,
  ].join('\n');
  const res = await execFn(script);
  if (res.exitCode !== 0) {
    throw new Error(res.stderr.trim() || `Failed to write "${rel}".`);
  }
}

async function remoteFsMkdirViaExec(
  execFn: (cmd: string) => Promise<RemoteExecResult>,
  workdir: string,
  relPath: string
): Promise<void> {
  const { abs, rel } = joinRemotePath(workdir, relPath);
  if (!rel) throw new Error('Directory path is required.');
  const res = await execFn(`mkdir -p ${shQuote(abs)}`);
  if (res.exitCode !== 0) {
    throw new Error(res.stderr.trim() || `Failed to create directory "${rel}".`);
  }
}

async function remoteFsDeleteViaExec(
  execFn: (cmd: string) => Promise<RemoteExecResult>,
  workdir: string,
  relPath: string
): Promise<void> {
  const { abs, rel } = joinRemotePath(workdir, relPath);
  if (!rel) throw new Error('Cannot delete workspace root.');
  const res = await execFn(`rm -rf -- ${shQuote(abs)}`);
  if (res.exitCode !== 0) {
    throw new Error(res.stderr.trim() || `Failed to delete "${rel}".`);
  }
}

// ---------- Provider Operations ----------

export async function verifyProviderKeyRemote(
  provider: ProviderId,
  credentials: Record<string, string>
): Promise<{ ok: boolean; message: string; cooldown: boolean }> {
  if (provider === 'pandastack') {
    const res = await pandaFetch(credentials, '/v1/sandboxes', { method: 'GET' }, 7_000);
    if (res.ok) return { ok: true, message: `Connected to PandaStack (${res.status}).`, cooldown: false };
    if (res.status === 401 || res.status === 403) {
      return { ok: false, message: `PandaStack rejected the API key (${res.status}).`, cooldown: false };
    }
    return {
      ok: false,
      message: `PandaStack returned HTTP ${res.status}.`,
      cooldown: isFailoverStatus(res.status),
    };
  }

  if (provider === 'vercel-sandbox') {
    const projectId = encodeURIComponent(credentials.projectId);
    const teamId = encodeURIComponent(credentials.teamId);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7_000);
    try {
      const res = await fetch(`https://api.vercel.com/v9/projects/${projectId}?teamId=${teamId}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${credentials.token}` },
        signal: controller.signal,
      });
      if (res.ok) {
        return { ok: true, message: 'Vercel token, team ID, and project ID verified.', cooldown: false };
      }
      if (res.status === 401 || res.status === 403) {
        return { ok: false, message: `Vercel rejected token or access (${res.status}).`, cooldown: false };
      }
      if (res.status === 404) {
        return { ok: false, message: 'Vercel project or team ID not found (404).', cooldown: false };
      }
      return {
        ok: false,
        message: `Vercel returned HTTP ${res.status}.`,
        cooldown: isFailoverStatus(res.status),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  if (provider === 'upstash-box') {
    try {
      await UpstashBox.list(upstashOpts(credentials));
      return { ok: true, message: 'Upstash Box API key verified via live box list.', cooldown: false };
    } catch (err) {
      const classified = classifyProviderError(err, credentials);
      return {
        ok: false,
        message: classified.message,
        cooldown: classified.retryableForFailover,
      };
    }
  }

  // Modal: perform a real control-plane authentication call via ModalClient
  const client = createModalClient(credentials);
  try {
    await client.apps.fromName('lilyaisandbox-auth-probe', { createIfMissing: false });
    return { ok: true, message: 'Modal credentials verified via live control plane.', cooldown: false };
  } catch (err) {
    const raw = scrubSecretsFromText(err instanceof Error ? err.message : String(err), credentials);
    const lower = raw.toLowerCase();
    // A NotFound response proves auth succeeded — only the probe app name doesn't exist
    if (lower.includes('not found') || lower.includes('not_found') || lower.includes('notfound')) {
      return { ok: true, message: 'Modal credentials verified via live control plane.', cooldown: false };
    }
    const authRejected =
      lower.includes('unauthenticated') ||
      lower.includes('permission') ||
      lower.includes('invalid token') ||
      lower.includes('unauthorized');
    return {
      ok: false,
      message: authRejected ? 'Modal rejected Token ID or Token Secret.' : raw,
      cooldown: !authRejected,
    };
  } finally {
    client.close();
  }
}

export async function createSandboxRemote(
  provider: ProviderId,
  credentials: Record<string, string>,
  input: RemoteCreateInput
): Promise<RemoteCreateResult> {
  try {
    if (provider === 'vercel-sandbox') {
      const vcpus = Math.min(8, Math.max(1, input.cpus));
      const networkPolicy = buildVercelNetworkPolicy(input.allowedHosts);
      const sb = await VercelSandbox.create({
        ...vercelCreds(credentials),
        name: input.name,
        image: mapVercelImage(input.image),
        resources: { vcpus },
        persistent: true,
        env: input.env,
        networkPolicy,
      });
      return {
        remoteId: sb.name || input.name,
        status: normalizeVercelStatus(sb.status),
        workdir: sb.cwd || '/vercel/sandbox',
        image: input.image,
        cpus: vcpus,
        // Vercel Sandbox always allocates 2048 MiB RAM per vCPU.
        memoryMib: vcpus * 2048,
        capabilities: getProviderCapabilities(provider),
        networkPolicyApplied: networkPolicy !== 'allow-all',
      };
    }

    if (provider === 'upstash-box') {
      const size = mapUpstashSize(input.cpus, input.memoryMib);
      const box = await UpstashBox.create({
        ...upstashOpts(credentials),
        name: input.name,
        runtime: mapUpstashRuntime(input.image),
        size,
        keepAlive: true,
        env: input.env,
      });
      return {
        remoteId: box.id,
        status: 'running',
        workdir: '/workspace',
        image: input.image,
        cpus: input.cpus,
        memoryMib: input.memoryMib,
        capabilities: getProviderCapabilities(provider),
        networkPolicyApplied: false,
      };
    }

    if (provider === 'modal') {
      const client = createModalClient(credentials);
      try {
        const app = await client.apps.fromName(DEFAULT_MODAL_APP, { createIfMissing: true });
        const img = client.images.fromRegistry(mapModalRegistryImage(input.image));
        const volumeMap: Record<string, Awaited<ReturnType<typeof client.volumes.fromName>>> = {};
        for (const volName of input.volumes) {
          volumeMap[`/workspace/volumes/${volName}`] = await client.volumes.fromName(volName, {
            createIfMissing: true,
          });
        }
        const sb = await client.sandboxes.create(app, img, {
          cpu: input.cpus,
          memoryMiB: input.memoryMib,
          env: input.env,
          ...(Object.keys(volumeMap).length > 0 ? { volumes: volumeMap } : {}),
          workdir: '/workspace',
          command: ['sleep', 'infinity'],
          timeoutMs: 30 * 60 * 1000,
        });
        return {
          remoteId: sb.sandboxId,
          status: 'running',
          workdir: '/workspace',
          image: input.image,
          cpus: input.cpus,
          memoryMib: input.memoryMib,
          capabilities: getProviderCapabilities(provider),
          networkPolicyApplied: false,
        };
      } finally {
        client.close();
      }
    }

    // PandaStack REST API (template-managed compute; confirmed REST contract)
    const template = input.image.toLowerCase().includes('python') ? 'code-interpreter' : 'base';
    const res = await pandaFetch(credentials, '/v1/sandboxes', {
      method: 'POST',
      body: JSON.stringify({
        template,
        name: input.name,
        env: input.env,
        ttl_seconds: 3600,
      }),
    });
    const data = (await assertPandaOk(res, credentials, 'create sandbox')) as {
      id?: string;
      sandbox_id?: string;
      workdir?: string;
    };
    const remoteId = data?.id || data?.sandbox_id;
    if (!remoteId) {
      throw new ProviderRequestError('PandaStack did not return a sandbox ID.', {
        retryableForFailover: false,
      });
    }
    return {
      remoteId: String(remoteId),
      status: 'running',
      workdir: data.workdir || '/workspace',
      image: input.image,
      cpus: input.cpus,
      memoryMib: input.memoryMib,
      capabilities: getProviderCapabilities(provider),
      networkPolicyApplied: false,
    };
  } catch (err) {
    throw classifyProviderError(err, credentials);
  }
}

export async function getSandboxStatusRemote(
  provider: ProviderId,
  credentials: Record<string, string>,
  remoteId: string,
  fallbackWorkdir: string
): Promise<{ status: RemoteSandboxStatus; workdir: string; statusMessage?: string }> {
  try {
    if (provider === 'vercel-sandbox') {
      const sb = await VercelSandbox.get({ ...vercelCreds(credentials), name: remoteId, resume: false });
      return {
        status: normalizeVercelStatus(sb.status),
        workdir: sb.cwd || fallbackWorkdir,
      };
    }

    if (provider === 'upstash-box') {
      const boxes = await UpstashBox.list(upstashOpts(credentials));
      const found = boxes.find((b) => b.id === remoteId);
      if (!found) {
        return { status: 'error', workdir: fallbackWorkdir, statusMessage: 'Box no longer exists on Upstash.' };
      }
      const st = String((found as { status?: string }).status || '').toLowerCase();
      if (st.includes('pause') || st.includes('stop')) return { status: 'stopped', workdir: fallbackWorkdir };
      if (st.includes('error') || st.includes('fail')) return { status: 'error', workdir: fallbackWorkdir };
      return { status: 'running', workdir: fallbackWorkdir };
    }

    if (provider === 'modal') {
      const client = createModalClient(credentials);
      try {
        const sb = await client.sandboxes.fromId(remoteId);
        const exitCode = await sb.poll();
        return {
          status: exitCode === null ? 'running' : 'stopped',
          workdir: fallbackWorkdir,
        };
      } finally {
        client.close();
      }
    }

    const res = await pandaFetch(credentials, `/v1/sandboxes/${encodeURIComponent(remoteId)}`, {
      method: 'GET',
    });
    if (res.status === 404) {
      return { status: 'error', workdir: fallbackWorkdir, statusMessage: 'Sandbox not found on PandaStack.' };
    }
    const data = (await assertPandaOk(res, credentials, 'get sandbox')) as { status?: string };
    const st = String(data?.status || 'running').toLowerCase();
    return {
      status: st.includes('stop') || st.includes('pause') ? 'stopped' : st.includes('err') ? 'error' : 'running',
      workdir: fallbackWorkdir,
    };
  } catch (err) {
    const classified = classifyProviderError(err, credentials);
    return { status: 'error', workdir: fallbackWorkdir, statusMessage: classified.message };
  }
}

export async function startSandboxRemote(
  provider: ProviderId,
  credentials: Record<string, string>,
  remoteId: string
): Promise<void> {
  try {
    if (provider === 'vercel-sandbox') {
      await VercelSandbox.get({ ...vercelCreds(credentials), name: remoteId, resume: true });
      return;
    }
    if (provider === 'upstash-box') {
      const box = await UpstashBox.get(remoteId, upstashOpts(credentials));
      await box.resume();
      return;
    }
    throw unsupportedError(provider, 'starting/resuming a stopped sandbox');
  } catch (err) {
    throw classifyProviderError(err, credentials);
  }
}

export async function stopSandboxRemote(
  provider: ProviderId,
  credentials: Record<string, string>,
  remoteId: string
): Promise<void> {
  try {
    if (provider === 'vercel-sandbox') {
      const sb = await VercelSandbox.get({ ...vercelCreds(credentials), name: remoteId, resume: false });
      await sb.stop();
      return;
    }
    if (provider === 'upstash-box') {
      const box = await UpstashBox.get(remoteId, upstashOpts(credentials));
      await box.pause();
      return;
    }
    throw unsupportedError(provider, 'pausing/stopping without deleting');
  } catch (err) {
    throw classifyProviderError(err, credentials);
  }
}

export async function deleteSandboxRemote(
  provider: ProviderId,
  credentials: Record<string, string>,
  remoteId: string
): Promise<void> {
  try {
    if (provider === 'vercel-sandbox') {
      const sb = await VercelSandbox.get({ ...vercelCreds(credentials), name: remoteId, resume: false });
      await sb.delete();
      return;
    }
    if (provider === 'upstash-box') {
      await UpstashBox.delete({ ...upstashOpts(credentials), boxIds: remoteId });
      return;
    }
    if (provider === 'modal') {
      const client = createModalClient(credentials);
      try {
        const sb = await client.sandboxes.fromId(remoteId);
        await sb.terminate();
      } finally {
        client.close();
      }
      return;
    }
    const res = await pandaFetch(credentials, `/v1/sandboxes/${encodeURIComponent(remoteId)}`, {
      method: 'DELETE',
    });
    if (res.status !== 404) {
      await assertPandaOk(res, credentials, 'delete sandbox');
    }
  } catch (err) {
    throw classifyProviderError(err, credentials);
  }
}

export async function execRemote(
  provider: ProviderId,
  credentials: Record<string, string>,
  remoteId: string,
  options: {
    command: string;
    timeoutMs: number;
    env: Record<string, string>;
    workdir: string;
  }
): Promise<RemoteExecResult> {
  const started = Date.now();
  const effectiveTimeout = Math.min(30_000, Math.max(500, options.timeoutMs));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), effectiveTimeout);

  try {
    if (provider === 'vercel-sandbox') {
      const sb = await VercelSandbox.get({ ...vercelCreds(credentials), name: remoteId, resume: true });
      const cmd = await sb.runCommand({
        cmd: '/bin/sh',
        args: ['-c', options.command],
        cwd: options.workdir,
        env: options.env,
        signal: controller.signal,
        timeoutMs: effectiveTimeout,
      });
      const [stdout, stderr] = await Promise.all([cmd.stdout(), cmd.stderr()]);
      return {
        exitCode: cmd.exitCode ?? 0,
        stdout: clampOutput(stdout || ''),
        stderr: clampOutput(stderr || ''),
        durationMs: Date.now() - started,
        timedOut: false,
      };
    }

    if (provider === 'upstash-box') {
      const box = await UpstashBox.get(remoteId, {
        ...upstashOpts(credentials),
        timeout: effectiveTimeout,
      });
      const wrapped = `${formatEnvExports(options.env)}cd ${shQuote(options.workdir)} 2>/dev/null || true; ${options.command}`;
      const run = await box.exec.command(wrapped);
      return {
        exitCode: run.exitCode ?? 0,
        stdout: clampOutput(run.stdout || ''),
        stderr: clampOutput(run.stderr || ''),
        durationMs: Date.now() - started,
        timedOut: false,
      };
    }

    if (provider === 'modal') {
      const client = createModalClient(credentials);
      try {
        const sb = await client.sandboxes.fromId(remoteId);
        const proc = await sb.exec(['/bin/sh', '-c', options.command], {
          workdir: options.workdir,
          env: options.env,
          timeoutMs: effectiveTimeout,
        });
        const [stdout, stderr, exitCode] = await Promise.all([
          proc.stdout.readText(),
          proc.stderr.readText(),
          proc.wait(),
        ]);
        return {
          exitCode: exitCode ?? 0,
          stdout: clampOutput(stdout || ''),
          stderr: clampOutput(stderr || ''),
          durationMs: Date.now() - started,
          timedOut: false,
        };
      } finally {
        client.close();
      }
    }

    // PandaStack REST /exec
    const wrapped = `${formatEnvExports(options.env)}cd ${shQuote(options.workdir)} 2>/dev/null || true; ${options.command}`;
    const res = await pandaFetch(
      credentials,
      `/v1/sandboxes/${encodeURIComponent(remoteId)}/exec`,
      {
        method: 'POST',
        body: JSON.stringify({
          cmd: '/bin/sh',
          args: ['-c', wrapped],
        }),
      },
      effectiveTimeout
    );
    const data = (await assertPandaOk(res, credentials, 'exec')) as {
      exit_code?: number;
      exitCode?: number;
      stdout?: string;
      stderr?: string;
    };
    return {
      exitCode: Number(data?.exitCode ?? data?.exit_code ?? 0),
      stdout: clampOutput(String(data?.stdout ?? '')),
      stderr: clampOutput(String(data?.stderr ?? '')),
      durationMs: Date.now() - started,
      timedOut: false,
    };
  } catch (err) {
    if (controller.signal.aborted) {
      return {
        exitCode: 137,
        stdout: '',
        stderr: `Command timed out after ${effectiveTimeout}ms.`,
        durationMs: Date.now() - started,
        timedOut: true,
      };
    }
    throw classifyProviderError(err, credentials);
  } finally {
    clearTimeout(timer);
  }
}

export async function listFilesRemote(
  provider: ProviderId,
  credentials: Record<string, string>,
  remoteId: string,
  relDir: string,
  workdir: string
): Promise<RemoteFileEntry[]> {
  try {
    if (provider === 'vercel-sandbox') {
      const sb = await VercelSandbox.get({ ...vercelCreds(credentials), name: remoteId, resume: true });
      const { abs, rel } = joinRemotePath(workdir, relDir);
      const dirents = await sb.fs.readdir(abs, { withFileTypes: true });
      const results: RemoteFileEntry[] = [];
      for (const entry of dirents) {
        const entryAbs = `${abs.replace(/\/+$/, '')}/${entry.name}`;
        const entryRel = rel ? `${rel}/${entry.name}` : entry.name;
        const st = await sb.fs.stat(entryAbs).catch(() => null);
        results.push({
          name: entry.name,
          path: entryRel,
          type: entry.isDirectory() ? 'directory' : 'file',
          sizeBytes: entry.isDirectory() ? 0 : st?.size ?? 0,
          updatedAt: st?.mtime ? new Date(st.mtime).toISOString() : new Date().toISOString(),
        });
      }
      return results.sort((a, b) => {
        if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
    }

    if (provider === 'upstash-box') {
      const box = await UpstashBox.get(remoteId, upstashOpts(credentials));
      const { abs, rel } = joinRemotePath(workdir, relDir);
      const raw = await box.files.list(abs);
      return raw
        .map((f) => ({
          name: f.name,
          path: rel ? `${rel}/${f.name}` : f.name,
          type: (f.is_dir ? 'directory' : 'file') as 'file' | 'directory',
          sizeBytes: f.is_dir ? 0 : f.size ?? 0,
          updatedAt: f.mod_time || new Date().toISOString(),
        }))
        .sort((a, b) => {
          if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
    }

    return await remoteFsListViaExec(
      (cmd) => execRemote(provider, credentials, remoteId, { command: cmd, timeoutMs: 10_000, env: {}, workdir }),
      workdir,
      relDir
    );
  } catch (err) {
    throw classifyProviderError(err, credentials);
  }
}

export async function readFileRemote(
  provider: ProviderId,
  credentials: Record<string, string>,
  remoteId: string,
  relPath: string,
  workdir: string
): Promise<{ path: string; content: string; sizeBytes: number }> {
  try {
    if (provider === 'vercel-sandbox') {
      const sb = await VercelSandbox.get({ ...vercelCreds(credentials), name: remoteId, resume: true });
      const { abs, rel } = joinRemotePath(workdir, relPath);
      if (!rel) throw new Error('File path is required.');
      const content = await sb.fs.readFile(abs, 'utf8');
      return {
        path: rel,
        content,
        sizeBytes: Buffer.byteLength(content, 'utf-8'),
      };
    }

    if (provider === 'upstash-box') {
      const box = await UpstashBox.get(remoteId, upstashOpts(credentials));
      const { abs, rel } = joinRemotePath(workdir, relPath);
      if (!rel) throw new Error('File path is required.');
      const content = await box.files.read(abs);
      return {
        path: rel,
        content,
        sizeBytes: Buffer.byteLength(content, 'utf-8'),
      };
    }

    return await remoteFsReadViaExec(
      (cmd) => execRemote(provider, credentials, remoteId, { command: cmd, timeoutMs: 10_000, env: {}, workdir }),
      workdir,
      relPath
    );
  } catch (err) {
    throw classifyProviderError(err, credentials);
  }
}

export async function writeFileRemote(
  provider: ProviderId,
  credentials: Record<string, string>,
  remoteId: string,
  relPath: string,
  content: string,
  workdir: string
): Promise<void> {
  try {
    if (provider === 'vercel-sandbox') {
      const sb = await VercelSandbox.get({ ...vercelCreds(credentials), name: remoteId, resume: true });
      const { abs, rel } = joinRemotePath(workdir, relPath);
      if (!rel) throw new Error('File path is required.');
      const lastSlash = abs.lastIndexOf('/');
      if (lastSlash > 0) {
        await sb.fs.mkdir(abs.slice(0, lastSlash), { recursive: true }).catch(() => undefined);
      }
      await sb.fs.writeFile(abs, content, 'utf8');
      return;
    }

    if (provider === 'upstash-box') {
      const box = await UpstashBox.get(remoteId, upstashOpts(credentials));
      const { abs, rel } = joinRemotePath(workdir, relPath);
      if (!rel) throw new Error('File path is required.');
      const lastSlash = abs.lastIndexOf('/');
      if (lastSlash > 0) {
        await box.files.mkdir(abs.slice(0, lastSlash), { parents: true }).catch(() => undefined);
      }
      await box.files.write({ path: abs, content });
      return;
    }

    await remoteFsWriteViaExec(
      (cmd) => execRemote(provider, credentials, remoteId, { command: cmd, timeoutMs: 10_000, env: {}, workdir }),
      workdir,
      relPath,
      content
    );
  } catch (err) {
    throw classifyProviderError(err, credentials);
  }
}

export async function mkdirRemote(
  provider: ProviderId,
  credentials: Record<string, string>,
  remoteId: string,
  relPath: string,
  workdir: string
): Promise<void> {
  try {
    if (provider === 'vercel-sandbox') {
      const sb = await VercelSandbox.get({ ...vercelCreds(credentials), name: remoteId, resume: true });
      const { abs, rel } = joinRemotePath(workdir, relPath);
      if (!rel) throw new Error('Directory path is required.');
      await sb.fs.mkdir(abs, { recursive: true });
      return;
    }

    if (provider === 'upstash-box') {
      const box = await UpstashBox.get(remoteId, upstashOpts(credentials));
      const { abs, rel } = joinRemotePath(workdir, relPath);
      if (!rel) throw new Error('Directory path is required.');
      await box.files.mkdir(abs, { parents: true });
      return;
    }

    await remoteFsMkdirViaExec(
      (cmd) => execRemote(provider, credentials, remoteId, { command: cmd, timeoutMs: 10_000, env: {}, workdir }),
      workdir,
      relPath
    );
  } catch (err) {
    throw classifyProviderError(err, credentials);
  }
}

export async function deleteFileRemote(
  provider: ProviderId,
  credentials: Record<string, string>,
  remoteId: string,
  relPath: string,
  workdir: string
): Promise<void> {
  try {
    if (provider === 'vercel-sandbox') {
      const sb = await VercelSandbox.get({ ...vercelCreds(credentials), name: remoteId, resume: true });
      const { abs, rel } = joinRemotePath(workdir, relPath);
      if (!rel) throw new Error('Cannot delete workspace root.');
      await sb.fs.rm(abs, { recursive: true, force: true });
      return;
    }

    if (provider === 'upstash-box') {
      const box = await UpstashBox.get(remoteId, upstashOpts(credentials));
      const { abs, rel } = joinRemotePath(workdir, relPath);
      if (!rel) throw new Error('Cannot delete workspace root.');
      await box.files.remove(abs, { recursive: true });
      return;
    }

    await remoteFsDeleteViaExec(
      (cmd) => execRemote(provider, credentials, remoteId, { command: cmd, timeoutMs: 10_000, env: {}, workdir }),
      workdir,
      relPath
    );
  } catch (err) {
    throw classifyProviderError(err, credentials);
  }
}

export async function listSnapshotsRemote(
  provider: ProviderId,
  credentials: Record<string, string>,
  remoteId: string,
  image: string
): Promise<RemoteSnapshotRecord[]> {
  try {
    if (provider === 'vercel-sandbox') {
      const sb = await VercelSandbox.get({ ...vercelCreds(credentials), name: remoteId, resume: false });
      const page = await sb.listSnapshots({ limit: 50 });
      return page.snapshots
        .filter((s) => s.status !== 'deleted')
        .map((s) => ({
          id: s.id,
          label: s.id,
          image,
          sizeBytes: s.sizeBytes ?? undefined,
          createdAt: new Date(s.createdAt).toISOString(),
        }));
    }

    if (provider === 'upstash-box') {
      const box = await UpstashBox.get(remoteId, upstashOpts(credentials));
      const list = await box.listSnapshots();
      return list
        .filter((s) => s.status !== 'deleted')
        .map((s) => ({
          id: s.id,
          label: s.name || s.id,
          image,
          sizeBytes: s.size_bytes ?? undefined,
          createdAt: new Date(s.created_at).toISOString(),
        }));
    }

    return [];
  } catch (err) {
    throw classifyProviderError(err, credentials);
  }
}

export async function createSnapshotRemote(
  provider: ProviderId,
  credentials: Record<string, string>,
  remoteId: string,
  image: string,
  label?: string
): Promise<RemoteSnapshotRecord> {
  try {
    if (provider === 'vercel-sandbox') {
      const sb = await VercelSandbox.get({ ...vercelCreds(credentials), name: remoteId, resume: true });
      const snap = await sb.snapshot();
      return {
        id: snap.snapshotId,
        label: label || snap.snapshotId,
        image,
        sizeBytes: snap.sizeBytes ?? undefined,
        createdAt: new Date(snap.createdAt).toISOString(),
      };
    }

    if (provider === 'upstash-box') {
      const box = await UpstashBox.get(remoteId, upstashOpts(credentials));
      const snap = await box.snapshot({
        name: (label || `snapshot-${Date.now()}`).trim().slice(0, 60),
      });
      return {
        id: snap.id,
        label: snap.name || label || snap.id,
        image,
        sizeBytes: snap.size_bytes ?? undefined,
        createdAt: new Date(snap.created_at).toISOString(),
      };
    }

    throw unsupportedError(provider, 'snapshots');
  } catch (err) {
    throw classifyProviderError(err, credentials);
  }
}

export async function restoreSnapshotRemote(
  provider: ProviderId,
  credentials: Record<string, string>,
  remoteId: string,
  snapshotId: string,
  opts: { name: string; image: string; cpus: number; memoryMib: number; env: Record<string, string> }
): Promise<{ remoteId: string; status: RemoteSandboxStatus; workdir: string }> {
  try {
    if (provider === 'vercel-sandbox') {
      const sb = await VercelSandbox.get({ ...vercelCreds(credentials), name: remoteId, resume: false });
      await sb.update({ currentSnapshotId: snapshotId });
      return {
        remoteId: sb.name || remoteId,
        status: normalizeVercelStatus(sb.status),
        workdir: sb.cwd || '/vercel/sandbox',
      };
    }

    if (provider === 'upstash-box') {
      const restored = await UpstashBox.fromSnapshot(snapshotId, {
        ...upstashOpts(credentials),
        name: opts.name,
        runtime: mapUpstashRuntime(opts.image),
        size: mapUpstashSize(opts.cpus, opts.memoryMib),
        keepAlive: true,
        env: opts.env,
      });
      return {
        remoteId: restored.id,
        status: 'running',
        workdir: '/workspace',
      };
    }

    throw unsupportedError(provider, 'snapshot restore');
  } catch (err) {
    throw classifyProviderError(err, credentials);
  }
}

export async function deleteSnapshotRemote(
  provider: ProviderId,
  credentials: Record<string, string>,
  remoteId: string,
  snapshotId: string
): Promise<void> {
  try {
    if (provider === 'vercel-sandbox') {
      const snap = await VercelSnapshot.get({ ...vercelCreds(credentials), snapshotId });
      await snap.delete();
      return;
    }

    if (provider === 'upstash-box') {
      const box = await UpstashBox.get(remoteId, upstashOpts(credentials));
      await box.deleteSnapshot(snapshotId);
      return;
    }

    throw unsupportedError(provider, 'snapshot deletion');
  } catch (err) {
    throw classifyProviderError(err, credentials);
  }
}

export async function forkSandboxRemote(
  provider: ProviderId,
  credentials: Record<string, string>,
  sourceRemoteId: string,
  targetName: string,
  opts: { image: string; cpus: number; memoryMib: number; env: Record<string, string> }
): Promise<RemoteCreateResult> {
  try {
    if (provider === 'vercel-sandbox') {
      const vcpus = Math.min(8, Math.max(1, opts.cpus));
      const forked = await VercelSandbox.fork({
        ...vercelCreds(credentials),
        sourceSandbox: sourceRemoteId,
        name: targetName,
        resources: { vcpus },
        persistent: true,
        env: opts.env,
      });
      return {
        remoteId: forked.name || targetName,
        status: normalizeVercelStatus(forked.status),
        workdir: forked.cwd || '/vercel/sandbox',
        image: opts.image,
        cpus: vcpus,
        memoryMib: vcpus * 2048,
        capabilities: getProviderCapabilities(provider),
        networkPolicyApplied: false,
      };
    }

    if (provider === 'upstash-box') {
      const sourceBox = await UpstashBox.get(sourceRemoteId, upstashOpts(credentials));
      const snap = await sourceBox.snapshot({ name: `fork-${targetName}-${Date.now()}`.slice(0, 60) });
      const forked = await UpstashBox.fromSnapshot(snap.id, {
        ...upstashOpts(credentials),
        name: targetName,
        runtime: mapUpstashRuntime(opts.image),
        size: mapUpstashSize(opts.cpus, opts.memoryMib),
        keepAlive: true,
        env: opts.env,
      });
      return {
        remoteId: forked.id,
        status: 'running',
        workdir: '/workspace',
        image: opts.image,
        cpus: opts.cpus,
        memoryMib: opts.memoryMib,
        capabilities: getProviderCapabilities(provider),
        networkPolicyApplied: false,
      };
    }

    throw unsupportedError(provider, 'forking/cloning a sandbox');
  } catch (err) {
    throw classifyProviderError(err, credentials);
  }
}

export async function updateConfigRemote(
  provider: ProviderId,
  credentials: Record<string, string>,
  remoteId: string,
  input: { cpus?: number; allowedHosts?: string[] }
): Promise<void> {
  try {
    if (provider === 'vercel-sandbox') {
      const sb = await VercelSandbox.get({ ...vercelCreds(credentials), name: remoteId, resume: false });
      if (input.cpus !== undefined) {
        const vcpus = Math.min(8, Math.max(1, input.cpus));
        await sb.update({ resources: { vcpus } });
      }
      if (input.allowedHosts !== undefined) {
        await sb.updateNetworkPolicy(buildVercelNetworkPolicy(input.allowedHosts));
      }
      return;
    }
    if (input.cpus !== undefined) {
      throw unsupportedError(provider, 'live compute resizing');
    }
    if (input.allowedHosts !== undefined) {
      throw unsupportedError(provider, 'outbound domain allowHosts network policies');
    }
  } catch (err) {
    throw classifyProviderError(err, credentials);
  }
}

export async function createVolumeRemote(
  provider: ProviderId,
  credentials: Record<string, string>,
  name: string
): Promise<RemoteVolumeRecord> {
  if (provider !== 'modal') {
    throw unsupportedError(provider, 'shared persistent volumes');
  }
  const client = createModalClient(credentials);
  try {
    await client.volumes.fromName(name, { createIfMissing: true });
    return {
      name,
      createdAt: new Date().toISOString(),
    };
  } catch (err) {
    throw classifyProviderError(err, credentials);
  } finally {
    client.close();
  }
}

export async function deleteVolumeRemote(
  provider: ProviderId,
  credentials: Record<string, string>,
  name: string
): Promise<void> {
  if (provider !== 'modal') {
    throw unsupportedError(provider, 'shared persistent volumes');
  }
  const client = createModalClient(credentials);
  try {
    await client.volumes.delete(name);
  } catch (err) {
    throw classifyProviderError(err, credentials);
  } finally {
    client.close();
  }
}

function isNotFoundProviderError(err: unknown, classified: ProviderRequestError): boolean {
  if (classified.status === 404) return true;
  const lower = classified.message.toLowerCase();
  if (
    lower.includes('not found') ||
    lower.includes('not_found') ||
    lower.includes('notfound') ||
    lower.includes('does not exist') ||
    lower.includes('no longer exists') ||
    /\b404\b/.test(lower)
  ) {
    return true;
  }
  if (err && typeof err === 'object' && 'code' in err) {
    const code = String((err as { code?: unknown }).code || '').toLowerCase();
    if (code === 'not_found' || code === 'notfound') return true;
  }
  return false;
}

export type RemotePresenceState = 'active' | 'stopped' | 'missing' | 'unreachable';

export async function checkRemoteSandboxExists(
  provider: ProviderId,
  credentials: Record<string, string>,
  remoteId: string,
  fallbackWorkdir: string
): Promise<{ state: RemotePresenceState; workdir: string; message?: string }> {
  try {
    if (provider === 'vercel-sandbox') {
      const sb = await VercelSandbox.get({ ...vercelCreds(credentials), name: remoteId, resume: false });
      const status = normalizeVercelStatus(sb.status);
      return {
        state: status === 'running' ? 'active' : status === 'stopped' ? 'stopped' : 'unreachable',
        workdir: sb.cwd || fallbackWorkdir,
      };
    }

    if (provider === 'upstash-box') {
      const boxes = await UpstashBox.list(upstashOpts(credentials));
      const found = boxes.find((b) => b.id === remoteId);
      if (!found) {
        return { state: 'missing', workdir: fallbackWorkdir, message: 'Box not found on Upstash.' };
      }
      const st = String((found as { status?: string }).status || '').toLowerCase();
      if (st.includes('pause') || st.includes('stop')) {
        return { state: 'stopped', workdir: fallbackWorkdir };
      }
      return { state: 'active', workdir: fallbackWorkdir };
    }

    if (provider === 'modal') {
      const client = createModalClient(credentials);
      try {
        const sb = await client.sandboxes.fromId(remoteId);
        const exitCode = await sb.poll();
        return {
          state: exitCode === null ? 'active' : 'stopped',
          workdir: fallbackWorkdir,
        };
      } finally {
        client.close();
      }
    }

    const res = await pandaFetch(credentials, `/v1/sandboxes/${encodeURIComponent(remoteId)}`, {
      method: 'GET',
    });
    if (res.status === 404) {
      return { state: 'missing', workdir: fallbackWorkdir, message: 'Sandbox not found on PandaStack.' };
    }
    const data = (await assertPandaOk(res, credentials, 'check sandbox')) as { status?: string };
    const st = String(data?.status || 'running').toLowerCase();
    return {
      state: st.includes('stop') || st.includes('pause') ? 'stopped' : 'active',
      workdir: fallbackWorkdir,
    };
  } catch (err) {
    const classified = classifyProviderError(err, credentials);
    if (isNotFoundProviderError(err, classified)) {
      return { state: 'missing', workdir: fallbackWorkdir, message: classified.message };
    }
    return { state: 'unreachable', workdir: fallbackWorkdir, message: classified.message };
  }
}

export async function checkModalVolumeExists(
  credentials: Record<string, string>,
  name: string
): Promise<{ state: 'exists' | 'missing' | 'unreachable'; message?: string }> {
  const client = createModalClient(credentials);
  try {
    await client.volumes.fromName(name, { createIfMissing: false });
    return { state: 'exists' };
  } catch (err) {
    const classified = classifyProviderError(err, credentials);
    if (isNotFoundProviderError(err, classified)) {
      return { state: 'missing', message: classified.message };
    }
    return { state: 'unreachable', message: classified.message };
  } finally {
    client.close();
  }
}
