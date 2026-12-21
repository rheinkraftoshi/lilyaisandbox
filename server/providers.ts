import net from 'node:net';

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

export const PROVIDERS: ProviderSchema[] = [
  {
    id: 'vercel-sandbox',
    name: 'Vercel Sandbox',
    isolation: 'Firecracker microVM',
    authSummary: 'Token + Team ID + Project ID',
    capabilities: {
      startStop: true,
      exec: true,
      files: true,
      snapshots: true,
      restore: true,
      fork: true,
      volumes: false,
      updateConfig: true,
      networkPolicy: true,
    },
    capabilityNotes:
      'Supports full microVM lifecycle, native filesystem API, snapshots, forks, vCPU updates (2048 MiB RAM per vCPU), and domain-level outbound networkPolicy (allowHosts). Shared volumes are not exposed.',
    fields: [
      {
        key: 'token',
        label: 'Vercel Access Token',
        placeholder: 'VERCEL_TOKEN',
        required: true,
        secret: true,
        inputType: 'password',
        helper: 'Created in Vercel Account Settings -> Tokens.',
      },
      {
        key: 'teamId',
        label: 'Team ID',
        placeholder: 'team_...',
        required: true,
        secret: false,
        inputType: 'text',
      },
      {
        key: 'projectId',
        label: 'Project ID',
        placeholder: 'prj_...',
        required: true,
        secret: false,
        inputType: 'text',
      },
    ],
  },
  {
    id: 'upstash-box',
    name: 'Upstash Box',
    isolation: 'Docker container',
    authSummary: 'Box API Key',
    capabilities: {
      startStop: true,
      exec: true,
      files: true,
      snapshots: true,
      restore: true,
      fork: true,
      volumes: false,
      updateConfig: false,
      networkPolicy: false,
    },
    capabilityNotes:
      'Supports pause/resume, exec, native files API, snapshots, and snapshot-based restore/fork. Compute maps to small (<4 vCPU), medium (>=4 vCPU), or large (>=6 vCPU) tiers. Shared volumes, live resize, and outbound allowHosts policies are not supported.',
    fields: [
      {
        key: 'apiKey',
        label: 'Box API Key',
        placeholder: 'box_...',
        required: true,
        secret: true,
        inputType: 'password',
        helper: 'Found in Upstash Console -> Box -> Settings -> Box API Keys.',
      },
      {
        key: 'baseUrl',
        label: 'Custom HTTPS Base URL (optional)',
        placeholder: 'https://us-east-1.box.upstash.com',
        required: false,
        secret: false,
        inputType: 'url',
        helper: 'Leave blank for default Upstash Box region endpoint.',
      },
    ],
  },
  {
    id: 'modal',
    name: 'Modal',
    isolation: 'gVisor sandbox',
    authSummary: 'Token ID + Token Secret',
    capabilities: {
      startStop: false,
      exec: true,
      files: true,
      snapshots: false,
      restore: false,
      fork: false,
      volumes: true,
      updateConfig: false,
      networkPolicy: false,
    },
    capabilityNotes:
      'Supports gVisor sandbox creation with custom CPU/memory, remote exec, remote workspace files, and shared named volumes mounted at /workspace/volumes/<name>. Ephemeral sandboxes cannot pause/resume, snapshot, fork, resize live, or enforce allowHosts policies.',
    fields: [
      {
        key: 'tokenId',
        label: 'Token ID',
        placeholder: 'ak-...',
        required: true,
        secret: false,
        inputType: 'text',
        helper: 'From Modal Workspace Settings -> API Tokens.',
      },
      {
        key: 'tokenSecret',
        label: 'Token Secret',
        placeholder: 'as-...',
        required: true,
        secret: true,
        inputType: 'password',
      },
    ],
  },
  {
    id: 'pandastack',
    name: 'PandaStack',
    isolation: 'Firecracker microVM',
    authSummary: 'Bearer API key',
    defaultBaseUrl: 'https://api.pandastack.ai',
    capabilities: {
      startStop: false,
      exec: true,
      files: true,
      snapshots: false,
      restore: false,
      fork: false,
      volumes: false,
      updateConfig: false,
      networkPolicy: false,
    },
    capabilityNotes:
      'Uses confirmed PandaStack REST endpoints (/v1/sandboxes create, list, exec, delete) and remote file operations over exec. Compute is template-managed; pause/resume, snapshots, forks, volumes, live resize, and allowHosts policies are not supported.',
    fields: [
      {
        key: 'apiKey',
        label: 'API Key',
        placeholder: 'pds_...',
        required: true,
        secret: true,
        inputType: 'password',
        helper: 'Sent as Authorization: Bearer <key>.',
      },
      {
        key: 'baseUrl',
        label: 'Custom HTTPS Base URL (optional)',
        placeholder: 'https://api.pandastack.ai',
        required: false,
        secret: false,
        inputType: 'url',
        helper: 'Leave blank for default cloud API, or provide a public HTTPS self-hosted URL.',
      },
    ],
  },
];

export const PROVIDER_MAP = new Map<ProviderId, ProviderSchema>(
  PROVIDERS.map((p) => [p.id, p])
);

export function isValidProviderId(value: unknown): value is ProviderId {
  return typeof value === 'string' && PROVIDER_MAP.has(value as ProviderId);
}

export function getProviderSchema(provider: ProviderId): ProviderSchema {
  const found = PROVIDER_MAP.get(provider);
  if (!found) {
    throw new Error(`Unsupported provider: ${String(provider)}`);
  }
  return found;
}

export function getProviderCapabilities(provider: ProviderId): ProviderCapabilities {
  return { ...getProviderSchema(provider).capabilities };
}

function isPrivateOrBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrBlockedIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::' || lower === '::1') return true;
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
  if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
    return true;
  }
  if (lower.startsWith('::ffff:')) {
    const mapped = lower.slice(7);
    if (net.isIPv4(mapped)) return isPrivateOrBlockedIpv4(mapped);
  }
  return false;
}

export function validatePublicHttpsUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Base URL must be a valid HTTPS URL (e.g. https://api.pandastack.ai).');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Base URL must use https://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Base URL must not embed credentials.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname) {
    throw new Error('Base URL hostname is missing.');
  }
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Base URL must point to a public host, not a local or internal address.');
  }

  const ipVersion = net.isIP(hostname);
  if (ipVersion === 4 && isPrivateOrBlockedIpv4(hostname)) {
    throw new Error('Base URL must not target private, loopback, or link-local IP addresses.');
  }
  if (ipVersion === 6 && isPrivateOrBlockedIpv6(hostname)) {
    throw new Error('Base URL must not target private, loopback, or link-local IPv6 addresses.');
  }

  return `${parsed.origin}${parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '')}`;
}

export function validateCredentials(
  provider: ProviderId,
  input: Record<string, unknown>,
  existing?: Record<string, string>
): Record<string, string> {
  const schema = getProviderSchema(provider);
  const result: Record<string, string> = {};

  for (const field of schema.fields) {
    const rawVal = input[field.key];
    const submitted = typeof rawVal === 'string' ? rawVal.trim() : '';

    if (!submitted && existing && existing[field.key] && field.secret) {
      result[field.key] = existing[field.key];
      continue;
    }

    if (!submitted) {
      if (field.required) {
        throw new Error(`${schema.name}: ${field.label} is required.`);
      }
      continue;
    }

    if (submitted.length > 1024) {
      throw new Error(`${schema.name}: ${field.label} exceeds maximum length.`);
    }

    if (field.inputType === 'url') {
      result[field.key] = validatePublicHttpsUrl(submitted);
    } else {
      result[field.key] = submitted;
    }
  }

  return result;
}

export function maskCredentialFields(
  provider: ProviderId,
  credentials: Record<string, string>
): Record<string, string> {
  const schema = getProviderSchema(provider);
  const masked: Record<string, string> = {};

  for (const field of schema.fields) {
    const val = credentials[field.key] || '';
    if (!val) {
      masked[field.key] = '';
      continue;
    }
    if (field.secret) {
      if (val.length <= 6) {
        masked[field.key] = '••••••';
      } else {
        masked[field.key] = `····${val.slice(-4)}`;
      }
    } else {
      masked[field.key] = val;
    }
  }

  return masked;
}

export function getPrimaryMaskedHint(
  provider: ProviderId,
  credentials: Record<string, string>
): string {
  const schema = getProviderSchema(provider);
  const firstSecret = schema.fields.find((f) => f.secret);
  if (!firstSecret) return 'Configured';
  const val = credentials[firstSecret.key] || '';
  if (!val) return 'Missing';
  if (val.length <= 6) return '••••••';
  return `····${val.slice(-4)}`;
}

export function scrubSecretsFromText(text: string, credentials: Record<string, string>): string {
  let out = text;
  for (const value of Object.values(credentials)) {
    if (value && value.length >= 6) {
      out = out.split(value).join('[REDACTED]');
    }
  }
  return out;
}

export function resolveUniqueLabel(
  provider: ProviderId,
  rawLabel: string | undefined,
  existingEntries: Array<{ id: string; provider: ProviderId; label: string }>,
  excludeId?: string
): string {
  const schema = getProviderSchema(provider);
  const base = (rawLabel || '').trim() || schema.name;
  const taken = new Set(
    existingEntries
      .filter((e) => e.provider === provider && e.id !== excludeId)
      .map((e) => e.label.trim().toLowerCase())
  );

  if (!taken.has(base.toLowerCase())) {
    return base;
  }

  let counter = 2;
  while (taken.has(`${base} ${counter}`.toLowerCase())) {
    counter += 1;
  }
  return `${base} ${counter}`;
}
