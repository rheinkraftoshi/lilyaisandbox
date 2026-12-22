import { decodeBase64Utf8 } from './encoding.ts';
import { keyManager } from './keyManager.ts';
import { sandboxManager } from './sandboxManager.ts';

const MAX_COMMAND_BYTES = 256 * 1024;
const MAX_FILE_BYTES = 1536 * 1024;

export interface McpToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
  annotations?: McpToolAnnotations;
}

interface McpToolEntry extends McpToolDefinition {
  handler: (args: Record<string, unknown>) => Promise<unknown>;
}

function reqStr(args: Record<string, unknown>, key: string): string {
  const val = args[key];
  if (typeof val !== 'string' || !val.trim()) {
    throw new Error(`Missing required string argument "${key}".`);
  }
  return val;
}

function optStr(args: Record<string, unknown>, key: string): string | undefined {
  const val = args[key];
  return typeof val === 'string' && val.trim() ? val.trim() : undefined;
}

function optNum(args: Record<string, unknown>, key: string): number | undefined {
  const val = args[key];
  if (val === undefined || val === null || val === '') return undefined;
  const num = Number(val);
  if (!Number.isFinite(num)) {
    throw new Error(`Argument "${key}" must be a finite number.`);
  }
  return num;
}

function optStringRecord(args: Record<string, unknown>, key: string): Record<string, string> | undefined {
  const val = args[key];
  if (val === undefined || val === null) return undefined;
  if (typeof val !== 'object' || Array.isArray(val)) {
    throw new Error(`Argument "${key}" must be an object mapping string keys to string values.`);
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    const trimmedKey = k.trim();
    if (trimmedKey) out[trimmedKey] = String(v);
  }
  return out;
}

function optStringArray(args: Record<string, unknown>, key: string): string[] | undefined {
  const val = args[key];
  if (val === undefined || val === null) return undefined;
  if (!Array.isArray(val)) {
    throw new Error(`Argument "${key}" must be an array of strings.`);
  }
  return val.map((item) => String(item).trim()).filter(Boolean);
}

const MCP_TOOLS: McpToolEntry[] = [
  // Sandbox lifecycle & configuration
  {
    name: 'sandbox_list',
    description:
      'List all bound cloud sandboxes with live provider status, remote sandbox IDs, routing key metadata, and per-provider capabilities.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    handler: async () => ({
      sandboxes: await sandboxManager.listSandboxes(),
    }),
  },
  {
    name: 'sandbox_get',
    description:
      'Inspect a single remote sandbox by name, refreshing live status from its bound provider (secrets remain masked).',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: 'Sandbox name.' },
      },
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    handler: async (args) => ({
      sandbox: await sandboxManager.getSandbox(reqStr(args, 'name')),
    }),
  },
  {
    name: 'sandbox_create',
    description:
      'Provision a real isolated cloud sandbox on the highest-priority enabled provider key (with automatic failover on quota/rate/5xx errors unless routingKeyId is pinned).',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: 'Unique sandbox name (alphanumeric, hyphen, underscore).' },
        image: { type: 'string', description: 'Base runtime/image (default: node:22).' },
        cpus: { type: 'number', description: 'Requested vCPUs (1-8, default: 2). Note: PandaStack compute is template-managed.' },
        memoryMib: { type: 'number', description: 'Requested memory in MiB (128-4096, default: 512). Applied on Modal; Vercel allocates 2048 MiB per vCPU; Upstash maps to size tiers.' },
        defaultCommand: { type: 'string', description: 'Optional default command shown in the Playground.' },
        allowedHosts: { type: 'array', items: { type: 'string' }, description: 'Optional outbound domain allowlist enforced via Vercel Sandbox networkPolicy (empty or "*" allows all).' },
        env: { type: 'object', description: 'Environment variables as key/value strings.' },
        volumes: { type: 'array', items: { type: 'string' }, description: 'Volume names to mount at /workspace/volumes/<name> (supported on Modal).' },
        routingKeyId: { type: 'string', description: 'Optional saved key ID to pin instead of automatic failover order.' },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    handler: async (args) =>
      sandboxManager.createSandbox({
        name: reqStr(args, 'name'),
        image: optStr(args, 'image'),
        cpus: optNum(args, 'cpus'),
        memoryMib: optNum(args, 'memoryMib'),
        defaultCommand: optStr(args, 'defaultCommand'),
        allowedHosts: optStringArray(args, 'allowedHosts'),
        env: optStringRecord(args, 'env'),
        volumes: optStringArray(args, 'volumes'),
        routingKeyId: optStr(args, 'routingKeyId'),
      }),
  },
  {
    name: 'sandbox_start',
    description: 'Resume or start a stopped remote sandbox (supported on Vercel Sandbox and Upstash Box).',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: 'Sandbox name.' },
      },
    },
    annotations: { idempotentHint: true, openWorldHint: true },
    handler: async (args) => ({
      sandbox: await sandboxManager.setSandboxStatus(reqStr(args, 'name'), 'running'),
    }),
  },
  {
    name: 'sandbox_stop',
    description: 'Pause or stop a running remote sandbox without deleting it (supported on Vercel Sandbox and Upstash Box).',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: 'Sandbox name.' },
      },
    },
    annotations: { idempotentHint: true, openWorldHint: true },
    handler: async (args) => ({
      sandbox: await sandboxManager.setSandboxStatus(reqStr(args, 'name'), 'stopped'),
    }),
  },
  {
    name: 'sandbox_fork',
    description: 'Clone an existing remote sandbox into a new instance on the same provider (supported on Vercel Sandbox and Upstash Box).',
    inputSchema: {
      type: 'object',
      required: ['sourceName', 'targetName'],
      properties: {
        sourceName: { type: 'string', description: 'Existing sandbox to clone.' },
        targetName: { type: 'string', description: 'Name for the new forked sandbox.' },
      },
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async (args) => ({
      sandbox: await sandboxManager.forkSandbox(
        reqStr(args, 'sourceName'),
        reqStr(args, 'targetName')
      ),
    }),
  },
  {
    name: 'sandbox_update_config',
    description:
      'Update non-secret environment variables, and on Vercel Sandbox also update vCPUs (2048 MiB RAM per vCPU) or outbound domain allowedHosts networkPolicy.',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: 'Sandbox name.' },
        cpus: { type: 'number', description: 'vCPUs (1-8, Vercel Sandbox only).' },
        allowedHosts: { type: 'array', items: { type: 'string' }, description: 'Outbound domain allowlist (Vercel Sandbox only; empty or "*" allows all).' },
        env: { type: 'object', description: 'Replacement environment variable map for subsequent commands.' },
      },
    },
    annotations: { idempotentHint: true, openWorldHint: true },
    handler: async (args) => ({
      sandbox: await sandboxManager.updateSandboxConfig(reqStr(args, 'name'), {
        cpus: optNum(args, 'cpus'),
        allowedHosts: optStringArray(args, 'allowedHosts'),
        env: optStringRecord(args, 'env'),
      }),
    }),
  },
  {
    name: 'sandbox_delete',
    description: 'Permanently terminate and delete a remote sandbox from its cloud provider.',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: 'Sandbox name to delete.' },
      },
    },
    annotations: { destructiveHint: true, openWorldHint: true },
    handler: async (args) => {
      const name = reqStr(args, 'name');
      await sandboxManager.deleteSandbox(name);
      return { deleted: true, name };
    },
  },

  // Command execution
  {
    name: 'sandbox_exec',
    description:
      'Execute a shell command inside the remote cloud sandbox (never on the host server). Secrets are automatically redacted from stdout and stderr. Pass commandBase64 (UTF-8 base64) instead of command if an upstream proxy firewall blocks shell syntax.',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: 'Target sandbox name.' },
        command: { type: 'string', description: 'Shell command to execute inside the remote microVM/container.' },
        commandBase64: { type: 'string', description: 'Optional UTF-8 base64-encoded shell command (preferred when passing curl or chained shell commands through a WAF).' },
        timeoutMs: { type: 'number', description: 'Execution timeout in milliseconds (500-30000, default: 10000).' },
      },
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async (args) => {
      const command =
        typeof args.commandBase64 === 'string' && args.commandBase64.trim()
          ? decodeBase64Utf8(args.commandBase64, 'commandBase64', MAX_COMMAND_BYTES)
          : reqStr(args, 'command');
      return sandboxManager.execInSandbox(
        reqStr(args, 'name'),
        command,
        optNum(args, 'timeoutMs') ?? 10_000
      );
    },
  },

  // Remote workspace filesystem
  {
    name: 'sandbox_list_files',
    description: 'List files and directories inside a remote sandbox workspace path.',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: 'Sandbox name.' },
        dir: { type: 'string', description: 'Relative directory path inside workspace (default: root).' },
      },
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    handler: async (args) => ({
      entries: await sandboxManager.listFiles(reqStr(args, 'name'), optStr(args, 'dir') ?? ''),
    }),
  },
  {
    name: 'sandbox_read_file',
    description: 'Read the UTF-8 contents of a file inside a remote sandbox workspace.',
    inputSchema: {
      type: 'object',
      required: ['name', 'path'],
      properties: {
        name: { type: 'string', description: 'Sandbox name.' },
        path: { type: 'string', description: 'Relative file path inside workspace.' },
      },
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    handler: async (args) => sandboxManager.readFile(reqStr(args, 'name'), reqStr(args, 'path')),
  },
  {
    name: 'sandbox_write_file',
    description:
      'Create or overwrite a UTF-8 file inside a remote sandbox workspace. Pass contentBase64 (UTF-8 base64) instead of content if an upstream proxy firewall blocks script or shell content.',
    inputSchema: {
      type: 'object',
      required: ['name', 'path'],
      properties: {
        name: { type: 'string', description: 'Sandbox name.' },
        path: { type: 'string', description: 'Relative file path inside workspace.' },
        content: { type: 'string', description: 'File text content.' },
        contentBase64: { type: 'string', description: 'Optional UTF-8 base64-encoded file content.' },
      },
    },
    annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: true },
    handler: async (args) => {
      const name = reqStr(args, 'name');
      const filePath = reqStr(args, 'path');
      let content: string;
      if (typeof args.contentBase64 === 'string') {
        content = decodeBase64Utf8(args.contentBase64, 'contentBase64', MAX_FILE_BYTES);
      } else if (typeof args.content === 'string') {
        content = args.content;
      } else {
        throw new Error('Provide either "content" or "contentBase64".');
      }
      await sandboxManager.writeFile(name, filePath, content);
      return { saved: true, name, path: filePath };
    },
  },
  {
    name: 'sandbox_mkdir',
    description: 'Create a directory (and missing parents) inside a remote sandbox workspace.',
    inputSchema: {
      type: 'object',
      required: ['name', 'path'],
      properties: {
        name: { type: 'string', description: 'Sandbox name.' },
        path: { type: 'string', description: 'Relative directory path inside workspace.' },
      },
    },
    annotations: { idempotentHint: true, openWorldHint: true },
    handler: async (args) => {
      const name = reqStr(args, 'name');
      const dirPath = reqStr(args, 'path');
      await sandboxManager.createDirectory(name, dirPath);
      return { created: true, name, path: dirPath };
    },
  },
  {
    name: 'sandbox_delete_file',
    description: 'Delete a file or directory inside a remote sandbox workspace.',
    inputSchema: {
      type: 'object',
      required: ['name', 'path'],
      properties: {
        name: { type: 'string', description: 'Sandbox name.' },
        path: { type: 'string', description: 'Relative path inside workspace to delete.' },
      },
    },
    annotations: { destructiveHint: true, openWorldHint: true },
    handler: async (args) => {
      const name = reqStr(args, 'name');
      const filePath = reqStr(args, 'path');
      await sandboxManager.deleteFile(name, filePath);
      return { deleted: true, name, path: filePath };
    },
  },

  // Snapshots
  {
    name: 'sandbox_snapshot_list',
    description: 'List remote snapshots captured on snapshot-capable providers (Vercel Sandbox, Upstash Box).',
    inputSchema: {
      type: 'object',
      properties: {
        sandbox: { type: 'string', description: 'Optional sandbox name filter.' },
      },
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    handler: async (args) => ({
      snapshots: await sandboxManager.listSnapshots(optStr(args, 'sandbox')),
    }),
  },
  {
    name: 'sandbox_snapshot',
    description: 'Capture a remote snapshot checkpoint (supported on Vercel Sandbox and Upstash Box).',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: 'Sandbox name.' },
        label: { type: 'string', description: 'Optional human-readable snapshot label.' },
      },
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async (args) => ({
      snapshot: await sandboxManager.createSnapshot(reqStr(args, 'name'), optStr(args, 'label')),
    }),
  },
  {
    name: 'sandbox_snapshot_restore',
    description: 'Restore a remote sandbox from a previously captured snapshot ID.',
    inputSchema: {
      type: 'object',
      required: ['name', 'snapshotId'],
      properties: {
        name: { type: 'string', description: 'Target sandbox name.' },
        snapshotId: { type: 'string', description: 'Snapshot ID to restore.' },
      },
    },
    annotations: { destructiveHint: true, openWorldHint: true },
    handler: async (args) => ({
      sandbox: await sandboxManager.restoreSnapshot(
        reqStr(args, 'name'),
        reqStr(args, 'snapshotId')
      ),
    }),
  },
  {
    name: 'sandbox_snapshot_delete',
    description: 'Delete a saved remote snapshot by ID.',
    inputSchema: {
      type: 'object',
      required: ['snapshotId'],
      properties: {
        snapshotId: { type: 'string', description: 'Snapshot ID to delete.' },
        sandbox: { type: 'string', description: 'Optional sandbox name owning the snapshot.' },
      },
    },
    annotations: { destructiveHint: true, openWorldHint: true },
    handler: async (args) => {
      const snapshotId = reqStr(args, 'snapshotId');
      await sandboxManager.deleteSnapshot(snapshotId, optStr(args, 'sandbox'));
      return { deleted: true, snapshotId };
    },
  },

  // Persistent volumes (Modal)
  {
    name: 'volume_list',
    description: 'List named persistent remote volumes tracked by this workspace (created via Modal).',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, idempotentHint: true },
    handler: async () => ({
      volumes: await sandboxManager.listVolumes(),
    }),
  },
  {
    name: 'volume_create',
    description: 'Create a persistent shared volume on Modal (mounted at /workspace/volumes/<name>).',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: 'Unique volume name.' },
        routingKeyId: { type: 'string', description: 'Optional Modal key ID.' },
      },
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async (args) => ({
      volume: await sandboxManager.createVolume(
        reqStr(args, 'name'),
        optStr(args, 'routingKeyId')
      ),
    }),
  },
  {
    name: 'volume_delete',
    description: 'Permanently delete a Modal persistent volume.',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: 'Volume name to delete.' },
      },
    },
    annotations: { destructiveHint: true, openWorldHint: true },
    handler: async (args) => {
      const name = reqStr(args, 'name');
      await sandboxManager.deleteVolume(name);
      return { deleted: true, name };
    },
  },

  {
    name: 'sandbox_reconcile',
    description:
      'Probe all bound remote sandboxes and Modal volumes to detect externally deleted resources. Pass prune: true to remove confirmed missing bindings (unreachable/auth errors are never pruned).',
    inputSchema: {
      type: 'object',
      properties: {
        prune: {
          type: 'boolean',
          description: 'When true, remove confirmed missing bindings and volumes from the vault.',
        },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    handler: async (args) =>
      sandboxManager.reconcileResources({ prune: args.prune === true }),
  },

  // Safe read-only router inspection (zero plaintext credentials)
  {
    name: 'router_status',
    description:
      'Inspect configured sandbox router providers, exact capability matrices, failover priority order, masked key previews, and encrypted HF vault sync state (never exposes secret values).',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, idempotentHint: true },
    handler: async () => keyManager.listKeysPayload(),
  },
];

const TOOL_MAP = new Map<string, McpToolEntry>(MCP_TOOLS.map((t) => [t.name, t]));

export function listMcpTools(): McpToolDefinition[] {
  return MCP_TOOLS.map(({ name, description, inputSchema, annotations }) => ({
    name,
    description,
    inputSchema,
    annotations,
  }));
}

export async function invokeMcpTool(
  toolName: string,
  args: Record<string, unknown>
): Promise<{
  found: boolean;
  isError: boolean;
  payload: unknown;
}> {
  const tool = TOOL_MAP.get(toolName);
  if (!tool) {
    return {
      found: false,
      isError: true,
      payload: { error: `Unknown tool: ${toolName}` },
    };
  }
  try {
    const payload = await tool.handler(args);
    return { found: true, isError: false, payload };
  } catch (err) {
    return {
      found: true,
      isError: true,
      payload: { error: err instanceof Error ? err.message : String(err) },
    };
  }
}
