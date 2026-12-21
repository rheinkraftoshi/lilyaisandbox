export type SandboxStatus = 'running' | 'stopped' | 'error';

export type ProviderId = 'pandastack' | 'vercel-sandbox' | 'upstash-box' | 'modal';

export interface ProviderCapabilities {
  startStop: boolean;
  exec: boolean;
  files: boolean;
  snapshots: boolean;
  restore: boolean;
  fork: boolean;
  volumes: boolean;
  updateConfig: boolean;
  networkPolicy: boolean;
}

export interface ProviderFieldSchema {
  key: string;
  label: string;
  placeholder: string;
  required: boolean;
  secret: boolean;
  inputType: 'password' | 'text' | 'url';
  helper?: string;
}

export interface ProviderSchema {
  id: ProviderId;
  name: string;
  isolation: string;
  authSummary: string;
  defaultBaseUrl?: string;
  capabilities: ProviderCapabilities;
  capabilityNotes: string;
  fields: ProviderFieldSchema[];
}

export type KeyTestStatus = 'ok' | 'error' | 'untested';
export type VaultSyncState =
  | 'not_configured'
  | 'synced'
  | 'local_memory'
  | 'sync_error'
  | 'public_repo_blocked';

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

export type AuthMode = 'env' | 'claimed' | 'setup-required';

export interface AuthStatus {
  mode: AuthMode;
  authenticated: boolean;
  setupRequired: boolean;
}

export interface SandboxRouting {
  mode: 'auto' | 'pinned';
  provider: ProviderId;
  providerName: string;
  isolation: string;
  keyId: string;
  keyLabel: string;
}

export interface FailoverAttempt {
  keyId: string;
  keyLabel: string;
  provider: ProviderId;
  error: string;
}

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
  remoteId: string;
  image: string;
  cpus: number;
  memoryMib: number;
  status: SandboxStatus;
  statusMessage?: string;
  capabilities: ProviderCapabilities;
  workdir: string;
  defaultCommand?: string;
  allowedHosts: string[];
  env: Record<string, string>;
  secrets: SandboxSecret[];
  volumes: string[];
  parentSandbox?: string;
  routing: SandboxRouting;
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
  sizeBytes?: number;
  fileCount?: number;
  createdAt: string;
}

export interface VolumeRecord {
  name: string;
  provider: ProviderId;
  keyId: string;
  keyLabel: string;
  createdAt: string;
  fileCount?: number;
  sizeBytes?: number;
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

export interface McpTokenRecord {
  id: string;
  label: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface ReconcileSandboxEntry {
  name: string;
  remoteId: string;
  provider: ProviderId;
  state: 'active' | 'stopped' | 'missing' | 'unreachable';
  pruned: boolean;
  message?: string;
}

export interface ReconcileVolumeEntry {
  name: string;
  provider: ProviderId;
  state: 'exists' | 'missing' | 'unreachable';
  pruned: boolean;
  message?: string;
}

export interface ReconcileReport {
  checkedAt: string;
  sandboxes: ReconcileSandboxEntry[];
  volumes: ReconcileVolumeEntry[];
  prunedSandboxes: string[];
  prunedVolumes: string[];
}
