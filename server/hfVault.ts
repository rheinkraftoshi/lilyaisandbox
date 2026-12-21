import crypto from 'node:crypto';

export const VAULT_FILE_PATH = 'keys-vault.enc.json';
const VAULT_VERSION = 4;
const SAFE_REPO_RE = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/;
const SAFE_BRANCH_RE = /^[a-zA-Z0-9._/-]{1,64}$/;
const REQUEST_TIMEOUT_MS = 10_000;

export interface EncryptedVaultEnvelope {
  version: number;
  algorithm: 'aes-256-gcm';
  iv: string;
  authTag: string;
  ciphertext: string;
  updatedAt: string;
}

export interface VaultDocument<K = unknown, B = unknown, V = unknown, S = unknown, T = unknown> {
  keys: K[];
  bindings: B[];
  volumes: V[];
  snapshotLabels: Record<string, string>;
  sandboxSecrets: Record<string, S[]>;
  mcpTokens: T[];
}

export interface VaultConfigStatus {
  configured: boolean;
  missingEnvVars: string[];
  repo: string;
  branch: string;
  filePath: string;
}

export class PublicRepoError extends Error {
  constructor(repo: string) {
    super(
      `Refused to sync: Hugging Face dataset "${repo}" is not private. Set repository visibility to Private in Hugging Face settings before storing encrypted keys.`
    );
    this.name = 'PublicRepoError';
  }
}

const ALLOWED_HF_HOSTS = new Set(['huggingface.co', 'www.huggingface.co', 'hf.co']);

export function parseDatasetRepoInput(
  rawRepo: string,
  explicitBranch?: string
): { repo: string; branch: string; valid: boolean; error?: string } {
  const input = rawRepo.trim();
  const fallbackBranch = (explicitBranch || '').trim() || 'main';
  if (!input) {
    return { repo: '', branch: fallbackBranch, valid: false };
  }

  let repo = input.replace(/\/+$/, '').replace(/\.git$/i, '');
  let branch = fallbackBranch;

  const looksLikeUrl =
    /^https?:\/\//i.test(input) ||
    /^(www\.)?huggingface\.co\//i.test(input) ||
    /^hf\.co\//i.test(input);

  if (looksLikeUrl) {
    let parsed: URL;
    try {
      const normalized = /^https?:\/\//i.test(input) ? input : `https://${input}`;
      parsed = new URL(normalized);
    } catch {
      return {
        repo: input,
        branch: fallbackBranch,
        valid: false,
        error:
          'HF_DATASET_REPO must be "username/dataset-name" or a valid https://huggingface.co/datasets/username/dataset-name URL.',
      };
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return {
        repo: input,
        branch: fallbackBranch,
        valid: false,
        error: 'HF_DATASET_REPO URL must use https://huggingface.co/datasets/username/dataset-name.',
      };
    }

    if (!ALLOWED_HF_HOSTS.has(parsed.hostname.toLowerCase())) {
      return {
        repo: input,
        branch: fallbackBranch,
        valid: false,
        error: 'HF_DATASET_REPO URL must point to huggingface.co or hf.co.',
      };
    }

    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts[0] !== 'datasets' || parts.length < 3) {
      return {
        repo: input,
        branch: fallbackBranch,
        valid: false,
        error:
          'HF_DATASET_REPO URL must include /datasets/username/dataset-name (e.g. https://huggingface.co/datasets/user/my-vault).',
      };
    }

    const owner = parts[1];
    const name = parts[2].replace(/\.git$/i, '');
    repo = `${owner}/${name}`;

    const urlRefKind = parts[3];
    if (
      !explicitBranch?.trim() &&
      parts.length >= 5 &&
      (urlRefKind === 'tree' ||
        urlRefKind === 'blob' ||
        urlRefKind === 'raw' ||
        urlRefKind === 'resolve')
    ) {
      branch = decodeURIComponent(parts[4]);
    }
  }

  if (!SAFE_REPO_RE.test(repo)) {
    return {
      repo,
      branch,
      valid: false,
      error:
        'HF_DATASET_REPO must be "username/dataset-name" or a valid https://huggingface.co/datasets/username/dataset-name URL.',
    };
  }

  if (!SAFE_BRANCH_RE.test(branch) || branch.includes('..')) {
    return {
      repo,
      branch,
      valid: false,
      error: 'HF_DATASET_BRANCH contains invalid characters.',
    };
  }

  return { repo, branch, valid: true };
}

export function getVaultConfig(): {
  token: string;
  repo: string;
  branch: string;
  masterKey: string;
  status: VaultConfigStatus;
} {
  const token = (process.env.HF_TOKEN || '').trim();
  const rawRepo = (process.env.HF_DATASET_REPO || '').trim();
  const rawBranch = (process.env.HF_DATASET_BRANCH || '').trim();
  const parsed = parseDatasetRepoInput(rawRepo, rawBranch);
  const masterKey = (process.env.VAULT_MASTER_KEY || process.env.APP_PASSCODE || '').trim();

  const missingEnvVars: string[] = [];
  if (!token) missingEnvVars.push('HF_TOKEN');
  if (!rawRepo) missingEnvVars.push('HF_DATASET_REPO');
  if (!masterKey) missingEnvVars.push('APP_PASSCODE (or VAULT_MASTER_KEY)');

  return {
    token,
    repo: parsed.repo,
    branch: parsed.branch,
    masterKey,
    status: {
      configured: missingEnvVars.length === 0,
      missingEnvVars,
      repo: parsed.repo,
      branch: parsed.branch,
      filePath: VAULT_FILE_PATH,
    },
  };
}

function assertValidRepoAndBranch(repo: string, branch: string): void {
  const parsed = parseDatasetRepoInput(repo, branch);
  if (!parsed.valid) {
    throw new Error(
      parsed.error ||
        'HF_DATASET_REPO must be "username/dataset-name" or a valid https://huggingface.co/datasets/username/dataset-name URL.'
    );
  }
}

function deriveAesKey(masterKey: string): Buffer {
  try {
    const asBytes = Buffer.from(masterKey, 'base64');
    if (asBytes.length === 32 && asBytes.toString('base64') === masterKey) {
      return asBytes;
    }
  } catch {
    // Fall through to scrypt derivation
  }
  return crypto.scryptSync(masterKey, 'lilyaisandbox-hf-vault-v1', 32);
}

export function encryptVaultPayload(plaintextJson: string, masterKey: string): EncryptedVaultEnvelope {
  const key = deriveAesKey(masterKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintextJson, 'utf-8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    version: VAULT_VERSION,
    algorithm: 'aes-256-gcm',
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    updatedAt: new Date().toISOString(),
  };
}

export function decryptVaultPayload(envelope: EncryptedVaultEnvelope, masterKey: string): string {
  if (
    !envelope ||
    envelope.algorithm !== 'aes-256-gcm' ||
    typeof envelope.iv !== 'string' ||
    typeof envelope.authTag !== 'string' ||
    typeof envelope.ciphertext !== 'string'
  ) {
    throw new Error('Invalid encrypted vault envelope format.');
  }
  const key = deriveAesKey(masterKey);
  const iv = Buffer.from(envelope.iv, 'base64');
  const authTag = Buffer.from(envelope.authTag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  try {
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf-8');
  } catch {
    throw new Error(
      'Could not decrypt Hugging Face vault. Verify VAULT_MASTER_KEY matches the key used to encrypt it.'
    );
  }
}

async function hfFetch(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function assertDatasetRepoIsPrivate(repo: string, token: string): Promise<void> {
  const res = await hfFetch(`https://huggingface.co/api/datasets/${repo}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401 || res.status === 403) {
    throw new Error('Hugging Face token was rejected or lacks access to this dataset repository.');
  }
  if (res.status === 404) {
    throw new Error(`Hugging Face dataset "${repo}" was not found. Create it as a Private dataset first.`);
  }
  if (!res.ok) {
    throw new Error(`Hugging Face repo check failed (${res.status}).`);
  }

  const info = (await res.json()) as { private?: boolean };
  if (info.private !== true) {
    throw new PublicRepoError(repo);
  }
}

export async function pullEncryptedVaultDocument<
  K,
  B,
  V = unknown,
  S = unknown,
  T = unknown,
>(): Promise<{
  document: VaultDocument<K, B, V, S, T>;
  updatedAt: string | null;
  exists: boolean;
}> {
  const cfg = getVaultConfig();
  if (!cfg.status.configured) {
    throw new Error(`Vault not configured. Missing: ${cfg.status.missingEnvVars.join(', ')}`);
  }
  assertValidRepoAndBranch(cfg.repo, cfg.branch);
  await assertDatasetRepoIsPrivate(cfg.repo, cfg.token);

  const rawUrl = `https://huggingface.co/datasets/${cfg.repo}/raw/${encodeURIComponent(cfg.branch)}/${VAULT_FILE_PATH}`;
  const res = await hfFetch(rawUrl, {
    method: 'GET',
    headers: { Authorization: `Bearer ${cfg.token}` },
  });

  if (res.status === 404) {
    return {
      document: {
        keys: [],
        bindings: [],
        volumes: [],
        snapshotLabels: {},
        sandboxSecrets: {},
        mcpTokens: [],
      },
      updatedAt: null,
      exists: false,
    };
  }
  if (!res.ok) {
    throw new Error(`Failed to read vault from Hugging Face (${res.status}).`);
  }

  const envelope = (await res.json()) as EncryptedVaultEnvelope;
  const plaintext = decryptVaultPayload(envelope, cfg.masterKey);
  const parsed = JSON.parse(plaintext) as unknown;

  // Backward-compatible with v1 array payload (keys only)
  if (Array.isArray(parsed)) {
    return {
      document: {
        keys: parsed as K[],
        bindings: [],
        volumes: [],
        snapshotLabels: {},
        sandboxSecrets: {},
        mcpTokens: [],
      },
      updatedAt: envelope.updatedAt || null,
      exists: true,
    };
  }

  if (parsed && typeof parsed === 'object') {
    const obj = parsed as {
      keys?: unknown;
      bindings?: unknown;
      volumes?: unknown;
      snapshotLabels?: unknown;
      sandboxSecrets?: unknown;
      mcpTokens?: unknown;
    };
    const snapshotLabels: Record<string, string> = {};
    if (obj.snapshotLabels && typeof obj.snapshotLabels === 'object' && !Array.isArray(obj.snapshotLabels)) {
      for (const [k, v] of Object.entries(obj.snapshotLabels as Record<string, unknown>)) {
        if (typeof v === 'string' && v.trim()) {
          snapshotLabels[k] = v.trim();
        }
      }
    }
    const sandboxSecrets: Record<string, S[]> = {};
    if (obj.sandboxSecrets && typeof obj.sandboxSecrets === 'object' && !Array.isArray(obj.sandboxSecrets)) {
      for (const [k, v] of Object.entries(obj.sandboxSecrets as Record<string, unknown>)) {
        if (Array.isArray(v)) {
          sandboxSecrets[k] = v as S[];
        }
      }
    }
    return {
      document: {
        keys: Array.isArray(obj.keys) ? (obj.keys as K[]) : [],
        bindings: Array.isArray(obj.bindings) ? (obj.bindings as B[]) : [],
        volumes: Array.isArray(obj.volumes) ? (obj.volumes as V[]) : [],
        snapshotLabels,
        sandboxSecrets,
        mcpTokens: Array.isArray(obj.mcpTokens) ? (obj.mcpTokens as T[]) : [],
      },
      updatedAt: envelope.updatedAt || null,
      exists: true,
    };
  }

  throw new Error('Decrypted vault payload is corrupted.');
}

export async function pushEncryptedVaultDocument<
  K,
  B,
  V = unknown,
  S = unknown,
  T = unknown,
>(
  document: VaultDocument<K, B, V, S, T>
): Promise<{ updatedAt: string }> {
  const cfg = getVaultConfig();
  if (!cfg.status.configured) {
    throw new Error(`Vault not configured. Missing: ${cfg.status.missingEnvVars.join(', ')}`);
  }
  assertValidRepoAndBranch(cfg.repo, cfg.branch);
  await assertDatasetRepoIsPrivate(cfg.repo, cfg.token);

  const envelope = encryptVaultPayload(JSON.stringify(document), cfg.masterKey);
  const base64Content = Buffer.from(JSON.stringify(envelope, null, 2), 'utf-8').toString('base64');

  const ndjsonBody =
    [
      JSON.stringify({
        key: 'header',
        value: {
          summary: `Update encrypted vault (${document.keys.length} ${document.keys.length === 1 ? 'key' : 'keys'}, ${document.bindings.length} ${document.bindings.length === 1 ? 'binding' : 'bindings'}, ${document.volumes.length} ${document.volumes.length === 1 ? 'volume' : 'volumes'})`,
        },
      }),
      JSON.stringify({
        key: 'file',
        value: {
          path: VAULT_FILE_PATH,
          content: base64Content,
          encoding: 'base64',
        },
      }),
    ].join('\n') + '\n';

  const commitUrl = `https://huggingface.co/api/datasets/${cfg.repo}/commit/${encodeURIComponent(cfg.branch)}`;
  const res = await hfFetch(commitUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/x-ndjson',
    },
    body: ndjsonBody,
  });

  if (res.status === 401 || res.status === 403) {
    throw new Error('Hugging Face token lacks Write permission for this dataset repository.');
  }
  if (!res.ok) {
    throw new Error(`Failed to commit encrypted vault to Hugging Face (${res.status}).`);
  }

  return { updatedAt: envelope.updatedAt };
}
