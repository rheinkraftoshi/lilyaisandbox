export type SandboxStatus = 'running' | 'stopped';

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

export interface SandboxRecord {
  id: string;
  name: string;
  image: string;
  cpus: number;
  memoryMib: number;
  status: SandboxStatus;
  workdir: string;
  env: Record<string, string>;
  secrets: SandboxSecret[];
  volumes: string[];
  parentSandbox?: string;
  createdAt: string;
  updatedAt: string;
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
  sizeLimitMib: number;
  createdAt: string;
  fileCount: number;
  sizeBytes: number;
}

export interface FileEntry {
  name: string;
  path: string;
  type: 'file' | 'directory';
  sizeBytes: number;
  updatedAt: string;
}

export interface McpTraceEntry {
  id: string;
  method: string;
  toolName?: string;
  request: Record<string, unknown>;
  response: unknown;
  status: 'ok' | 'error';
  durationMs: number;
  timestamp: string;
}

export interface StarterTemplate {
  id: string;
  name: string;
  description: string;
  image: string;
  cpus: number;
  memoryMib: number;
  suggestedName: string;
  defaultCommand: string;
  env: Record<string, string>;
  secrets: SandboxSecret[];
  files: Array<{ path: string; content: string }>;
}

export interface ToastItem {
  id: string;
  tone: 'success' | 'error' | 'info';
  title: string;
  detail?: string;
}

export interface ConfirmState {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => Promise<void> | void;
}
