import type {
  ExecRecord,
  FileEntry,
  SandboxRecord,
  SandboxSecret,
  SnapshotRecord,
  VolumeRecord,
} from './types';

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  listSandboxes: () => request<{ sandboxes: SandboxRecord[] }>('/api/sandboxes'),

  createSandbox: (payload: {
    name: string;
    image: string;
    cpus: number;
    memoryMib: number;
    env: Record<string, string>;
    secrets: SandboxSecret[];
    volumes: string[];
    files?: Array<{ path: string; content: string }>;
  }) =>
    request<{ sandbox: SandboxRecord }>('/api/sandboxes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSandboxConfig: (
    name: string,
    payload: {
      cpus?: number;
      memoryMib?: number;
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
      body: JSON.stringify({ command, timeoutMs }),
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
        body: JSON.stringify({ path: filePath, content }),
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

  deleteSnapshot: (snapshotId: string) =>
    request<{ deleted: boolean }>(`/api/snapshots/${encodeURIComponent(snapshotId)}`, {
      method: 'DELETE',
    }),

  listVolumes: () => request<{ volumes: VolumeRecord[] }>('/api/volumes'),

  createVolume: (name: string, sizeLimitMib: number) =>
    request<{ volume: VolumeRecord }>('/api/volumes', {
      method: 'POST',
      body: JSON.stringify({ name, sizeLimitMib }),
    }),

  deleteVolume: (name: string) =>
    request<{ deleted: boolean }>(`/api/volumes/${encodeURIComponent(name)}`, {
      method: 'DELETE',
    }),

  callMcp: (method: string, params: Record<string, unknown> = {}) =>
    request<{ jsonrpc: string; id: string; result?: unknown; error?: { message: string } }>(
      '/api/mcp',
      {
        method: 'POST',
        body: JSON.stringify({ jsonrpc: '2.0', id: String(Date.now()), method, params }),
      }
    ),
};
