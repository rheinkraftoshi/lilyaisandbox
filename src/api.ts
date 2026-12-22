import type {
  AuthMode,
  AuthStatus,
  ExecRecord,
  FailoverAttempt,
  FileEntry,
  MaskedKeyEntry,
  McpTokenRecord,
  ProviderId,
  ProviderSchema,
  ReconcileReport,
  SandboxRecord,
  SandboxSecret,
  SnapshotRecord,
  VaultStatus,
  VolumeRecord,
} from './types';

// Bearer session token stays strictly in JS memory (never localStorage or sessionStorage).
let authToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function request<T>(
  url: string,
  options?: RequestInit,
  skipUnauthorizedCallback = false
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options?.headers as Record<string, string>) ?? {}),
  };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  const res = await fetch(url, {
    ...options,
    headers,
  });

  if (res.status === 401 && !skipUnauthorizedCallback) {
    authToken = null;
    unauthorizedHandler?.();
  }

  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  // Auth
  getAuthStatus: () => request<AuthStatus>('/api/auth/status', undefined, true),

  setupPasscode: (passcode: string) =>
    request<{ token: string; expiresAt: string; mode: AuthMode }>(
      '/api/auth/setup',
      {
        method: 'POST',
        body: JSON.stringify({ passcode }),
      },
      true
    ),

  login: (passcode: string) =>
    request<{ token: string; expiresAt: string; mode: AuthMode }>(
      '/api/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ passcode }),
      },
      true
    ),

  logout: () =>
    request<{ loggedOut: boolean }>(
      '/api/auth/logout',
      {
        method: 'POST',
      },
      true
    ),

  // Multi-provider Keys & Vault
  listKeys: () =>
    request<{ providers: ProviderSchema[]; keys: MaskedKeyEntry[]; vault: VaultStatus }>(
      '/api/keys'
    ),

  addKey: (payload: {
    provider: ProviderId;
    label?: string;
    credentials: Record<string, string>;
    enabled?: boolean;
  }) =>
    request<{ key: MaskedKeyEntry; vault: VaultStatus }>('/api/keys', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateKey: (
    id: string,
    payload: {
      label?: string;
      credentials?: Record<string, string>;
      enabled?: boolean;
    }
  ) =>
    request<{ key: MaskedKeyEntry; vault: VaultStatus }>(
      `/api/keys/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  toggleKey: (id: string) =>
    request<{ key: MaskedKeyEntry; vault: VaultStatus }>(
      `/api/keys/${encodeURIComponent(id)}/toggle`,
      {
        method: 'POST',
      }
    ),

  moveKey: (id: string, direction: 'up' | 'down') =>
    request<{ keys: MaskedKeyEntry[]; vault: VaultStatus }>(
      `/api/keys/${encodeURIComponent(id)}/move`,
      {
        method: 'POST',
        body: JSON.stringify({ direction }),
      }
    ),

  testKey: (id: string) =>
    request<{ key: MaskedKeyEntry; vault: VaultStatus }>(
      `/api/keys/${encodeURIComponent(id)}/test`,
      {
        method: 'POST',
      }
    ),

  deleteKey: (id: string) =>
    request<{ deleted: boolean; vault: VaultStatus }>(
      `/api/keys/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      }
    ),

  syncVault: () =>
    request<{ providers: ProviderSchema[]; keys: MaskedKeyEntry[]; vault: VaultStatus }>(
      '/api/keys/sync',
      {
        method: 'POST',
      }
    ),

  pushVault: () =>
    request<{ providers: ProviderSchema[]; keys: MaskedKeyEntry[]; vault: VaultStatus }>(
      '/api/keys/push',
      {
        method: 'POST',
      }
    ),

  // Sandboxes
  listSandboxes: () => request<{ sandboxes: SandboxRecord[] }>('/api/sandboxes'),

  createSandbox: (payload: {
    name: string;
    image: string;
    cpus: number;
    memoryMib: number;
    defaultCommand?: string;
    allowedHosts?: string[];
    env: Record<string, string>;
    secrets: SandboxSecret[];
    volumes: string[];
    routingKeyId?: string;
    files?: Array<{ path: string; content: string }>;
  }) =>
    request<{ sandbox: SandboxRecord; failoverAttempts?: FailoverAttempt[] }>('/api/sandboxes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSandboxConfig: (
    name: string,
    payload: {
      cpus?: number;
      memoryMib?: number;
      allowedHosts?: string[];
      env?: Record<string, string>;
      secrets?: SandboxSecret[];
    }
  ) =>
    request<{ sandbox: SandboxRecord }>(
      `/api/sandboxes/${encodeURIComponent(name)}/config`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  startSandbox: (name: string) =>
    request<{ sandbox: SandboxRecord }>(`/api/sandboxes/${encodeURIComponent(name)}/start`, {
      method: 'POST',
    }),

  stopSandbox: (name: string) =>
    request<{ sandbox: SandboxRecord }>(`/api/sandboxes/${encodeURIComponent(name)}/stop`, {
      method: 'POST',
    }),

  forkSandbox: (sourceName: string, targetName: string) =>
    request<{ sandbox: SandboxRecord }>(`/api/sandboxes/${encodeURIComponent(sourceName)}/fork`, {
      method: 'POST',
      body: JSON.stringify({ name: targetName }),
    }),

  deleteSandbox: (name: string) =>
    request<{ deleted: boolean }>(`/api/sandboxes/${encodeURIComponent(name)}`, {
      method: 'DELETE',
    }),

  execCommand: (name: string, command: string, timeoutMs = 10000) =>
    request<{ result: ExecRecord }>(`/api/sandboxes/${encodeURIComponent(name)}/exec`, {
      method: 'POST',
      body: JSON.stringify({ commandBase64: encodeBase64Utf8(command), timeoutMs }),
    }),

  listFiles: (name: string, dir = '') =>
    request<{ entries: FileEntry[] }>(
      `/api/sandboxes/${encodeURIComponent(name)}/fs?dir=${encodeURIComponent(dir)}`
    ),

  readFile: (name: string, filePath: string) =>
    request<{ file: { path: string; content: string; sizeBytes: number } }>(
      `/api/sandboxes/${encodeURIComponent(name)}/fs/file?path=${encodeURIComponent(filePath)}`
    ),

  writeFile: (name: string, filePath: string, content: string) =>
    request<{ saved: boolean; path: string }>(
      `/api/sandboxes/${encodeURIComponent(name)}/fs/file`,
      {
        method: 'PUT',
        body: JSON.stringify({ path: filePath, contentBase64: encodeBase64Utf8(content) }),
      }
    ),

  createDirectory: (name: string, dirPath: string) =>
    request<{ created: boolean; path: string }>(
      `/api/sandboxes/${encodeURIComponent(name)}/fs/mkdir`,
      {
        method: 'POST',
        body: JSON.stringify({ path: dirPath }),
      }
    ),

  deleteFile: (name: string, filePath: string) =>
    request<{ deleted: boolean }>(
      `/api/sandboxes/${encodeURIComponent(name)}/fs/file?path=${encodeURIComponent(filePath)}`,
      {
        method: 'DELETE',
      }
    ),

  listSnapshots: (sandboxName?: string) =>
    request<{ snapshots: SnapshotRecord[] }>(
      sandboxName ? `/api/snapshots?sandbox=${encodeURIComponent(sandboxName)}` : '/api/snapshots'
    ),

  createSnapshot: (sandboxName: string, label?: string) =>
    request<{ snapshot: SnapshotRecord }>(
      `/api/sandboxes/${encodeURIComponent(sandboxName)}/snapshots`,
      {
        method: 'POST',
        body: JSON.stringify({ label }),
      }
    ),

  restoreSnapshot: (sandboxName: string, snapshotId: string) =>
    request<{ sandbox: SandboxRecord }>(
      `/api/sandboxes/${encodeURIComponent(sandboxName)}/snapshots/${encodeURIComponent(snapshotId)}/restore`,
      {
        method: 'POST',
      }
    ),

  deleteSnapshot: (snapshotId: string, sandboxName?: string) =>
    request<{ deleted: boolean }>(
      sandboxName
        ? `/api/snapshots/${encodeURIComponent(snapshotId)}?sandbox=${encodeURIComponent(sandboxName)}`
        : `/api/snapshots/${encodeURIComponent(snapshotId)}`,
      {
        method: 'DELETE',
      }
    ),

  listVolumes: () => request<{ volumes: VolumeRecord[] }>('/api/volumes'),

  createVolume: (name: string, routingKeyId?: string) =>
    request<{ volume: VolumeRecord }>('/api/volumes', {
      method: 'POST',
      body: JSON.stringify({ name, routingKeyId }),
    }),

  deleteVolume: (name: string) =>
    request<{ deleted: boolean }>(`/api/volumes/${encodeURIComponent(name)}`, {
      method: 'DELETE',
    }),

  reconcileResources: (prune = false) =>
    request<ReconcileReport>('/api/sandboxes/reconcile', {
      method: 'POST',
      body: JSON.stringify({ prune }),
    }),

  listMcpTokens: () =>
    request<{ tokens: McpTokenRecord[]; envKeyConfigured: boolean }>('/api/mcp/tokens'),

  createMcpToken: (label: string) =>
    request<{ token: McpTokenRecord; secret: string }>('/api/mcp/tokens', {
      method: 'POST',
      body: JSON.stringify({ label }),
    }),

  revokeMcpToken: (id: string) =>
    request<{ deleted: boolean }>(`/api/mcp/tokens/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  callMcp: (method: string, params: Record<string, unknown> = {}) =>
    request<{ jsonrpc: string; id: string; result?: unknown; error?: { message: string } }>(
      '/api/mcp',
      {
        method: 'POST',
        body: JSON.stringify({
          payloadBase64: encodeBase64Utf8(
            JSON.stringify({ jsonrpc: '2.0', id: String(Date.now()), method, params })
          ),
        }),
      }
    ),
};
