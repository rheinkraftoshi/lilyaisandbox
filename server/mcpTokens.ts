import crypto from 'node:crypto';
import { keyManager } from './keyManager.ts';

export interface StoredMcpToken {
  id: string;
  label: string;
  prefix: string;
  tokenHash: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface McpTokenRecord {
  id: string;
  label: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
}

const TOKEN_PREFIX = 'lily_mcp_';

function hashToken(plaintext: string): string {
  return crypto.createHash('sha256').update(plaintext, 'utf-8').digest('hex');
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  if (aHex.length !== bHex.length) return false;
  const a = Buffer.from(aHex, 'hex');
  const b = Buffer.from(bHex, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function timingSafeStringEqual(candidate: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(candidate, 'utf-8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf-8').digest();
  return crypto.timingSafeEqual(a, b);
}

function toPublic(entry: StoredMcpToken): McpTokenRecord {
  return {
    id: entry.id,
    label: entry.label,
    prefix: entry.prefix,
    createdAt: entry.createdAt,
    lastUsedAt: entry.lastUsedAt,
  };
}

class McpTokenManager {
  // Only SHA-256 digests are persisted (inside the encrypted private HF vault).
  // Plaintext tokens are generated once, returned to the caller, and never stored.
  private tokens: StoredMcpToken[] = [];

  constructor() {
    keyManager.registerMcpTokensStore(
      () => this.tokens,
      (loaded) => {
        if (!Array.isArray(loaded)) return;
        this.tokens = loaded.filter((item): item is StoredMcpToken => {
          if (!item || typeof item !== 'object') return false;
          const t = item as Partial<StoredMcpToken>;
          return (
            typeof t.id === 'string' &&
            typeof t.label === 'string' &&
            typeof t.prefix === 'string' &&
            typeof t.tokenHash === 'string' &&
            t.tokenHash.length === 64
          );
        });
      }
    );
  }

  private getEnvMcpKey(): string {
    return (process.env.MCP_API_KEY || '').trim();
  }

  isEnvKeyConfigured(): boolean {
    return this.getEnvMcpKey().length > 0;
  }

  async listTokens(): Promise<{ tokens: McpTokenRecord[]; envKeyConfigured: boolean }> {
    await keyManager.ensureBootSynced();
    return {
      tokens: this.tokens.map(toPublic),
      envKeyConfigured: this.isEnvKeyConfigured(),
    };
  }

  async createToken(label: string): Promise<{ token: McpTokenRecord; secret: string }> {
    await keyManager.ensureBootSynced();
    const cleanedLabel = label.trim().slice(0, 64) || 'MCP Client';
    const raw = crypto.randomBytes(32).toString('base64url');
    const secret = `${TOKEN_PREFIX}${raw}`;
    const prefix = `${secret.slice(0, 14)}····${secret.slice(-4)}`;
    const now = new Date().toISOString();

    const entry: StoredMcpToken = {
      id: `mcpt_${crypto.randomUUID().slice(0, 12)}`,
      label: cleanedLabel,
      prefix,
      tokenHash: hashToken(secret),
      createdAt: now,
      lastUsedAt: null,
    };

    const prev = [...this.tokens];
    this.tokens.unshift(entry);
    try {
      await keyManager.persistVaultIfConfigured();
    } catch (err) {
      this.tokens = prev;
      throw err;
    }

    return { token: toPublic(entry), secret };
  }

  async revokeToken(id: string): Promise<void> {
    await keyManager.ensureBootSynced();
    const exists = this.tokens.some((t) => t.id === id);
    if (!exists) {
      throw new Error('MCP token not found.');
    }
    const prev = [...this.tokens];
    this.tokens = this.tokens.filter((t) => t.id !== id);
    try {
      await keyManager.persistVaultIfConfigured();
    } catch (err) {
      this.tokens = prev;
      throw err;
    }
  }

  // Strictly for POST /api/mcp — never grants access to keys, vault, or workspace admin routes.
  async verifyBearerToken(candidate: string | null): Promise<boolean> {
    if (!candidate) return false;
    const trimmed = candidate.trim();
    if (!trimmed) return false;

    const envKey = this.getEnvMcpKey();
    if (envKey && timingSafeStringEqual(trimmed, envKey)) {
      return true;
    }

    await keyManager.ensureBootSynced();
    if (this.tokens.length === 0) return false;
    const candidateHash = hashToken(trimmed);
    for (const entry of this.tokens) {
      if (timingSafeHexEqual(candidateHash, entry.tokenHash)) {
        entry.lastUsedAt = new Date().toISOString();
        return true;
      }
    }
    return false;
  }
}

export const mcpTokenManager = new McpTokenManager();
