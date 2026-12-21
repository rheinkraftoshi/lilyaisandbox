import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { mcpTokenManager } from './mcpTokens.ts';

const AUTH_DIR = '/tmp/microsandbox-runtime';
const AUTH_FILE = path.join(AUTH_DIR, 'auth.json');
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 8;
const LOCKOUT_MS = 60 * 1000;

interface StoredAuthHash {
  salt: string;
  hash: string;
  claimedAt: string;
}

interface SessionEntry {
  createdAt: number;
  expiresAt: number;
}

interface AttemptRecord {
  count: number;
  resetAt: number;
}

export type AuthMode = 'env' | 'claimed' | 'setup-required';

class AuthManager {
  private sessions = new Map<string, SessionEntry>();
  private attempts = new Map<string, AttemptRecord>();
  private storedHash: StoredAuthHash | null = null;
  private loaded = false;

  private getEnvPasscode(): string {
    return (process.env.APP_PASSCODE || process.env.VAULT_MASTER_KEY || '').trim();
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    try {
      const raw = await fs.readFile(AUTH_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<StoredAuthHash>;
      if (
        typeof parsed.salt === 'string' &&
        typeof parsed.hash === 'string' &&
        parsed.salt.length > 0 &&
        parsed.hash.length > 0
      ) {
        this.storedHash = {
          salt: parsed.salt,
          hash: parsed.hash,
          claimedAt: typeof parsed.claimedAt === 'string' ? parsed.claimedAt : new Date().toISOString(),
        };
      }
    } catch {
      this.storedHash = null;
    }
    this.loaded = true;
  }

  private pruneExpiredSessions(): void {
    const now = Date.now();
    for (const [token, entry] of this.sessions.entries()) {
      if (entry.expiresAt <= now) {
        this.sessions.delete(token);
      }
    }
  }

  private getClientKey(req: Request): string {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.trim()) {
      return fwd.split(',')[0].trim();
    }
    return req.socket.remoteAddress || 'unknown';
  }

  private checkRateLimit(clientKey: string): void {
    const now = Date.now();
    const rec = this.attempts.get(clientKey);
    if (!rec) return;
    if (rec.resetAt <= now) {
      this.attempts.delete(clientKey);
      return;
    }
    if (rec.count >= MAX_FAILED_ATTEMPTS) {
      const waitSec = Math.ceil((rec.resetAt - now) / 1000);
      throw new Error(`Too many failed attempts. Try again in ${waitSec}s.`);
    }
  }

  private recordFailure(clientKey: string): void {
    const now = Date.now();
    const rec = this.attempts.get(clientKey);
    if (!rec || rec.resetAt <= now) {
      this.attempts.set(clientKey, { count: 1, resetAt: now + LOCKOUT_MS });
      return;
    }
    rec.count += 1;
  }

  private clearFailures(clientKey: string): void {
    this.attempts.delete(clientKey);
  }

  private verifyConstantTimeString(candidate: string, expected: string): boolean {
    const a = crypto.createHash('sha256').update(candidate).digest();
    const b = crypto.createHash('sha256').update(expected).digest();
    return crypto.timingSafeEqual(a, b);
  }

  private hashPasscode(passcode: string): StoredAuthHash {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
    return {
      salt,
      hash: derived,
      claimedAt: new Date().toISOString(),
    };
  }

  private verifyScryptHash(passcode: string, stored: StoredAuthHash): boolean {
    const expected = Buffer.from(stored.hash, 'hex');
    const candidate = crypto.scryptSync(passcode, stored.salt, expected.length);
    return crypto.timingSafeEqual(candidate, expected);
  }

  private issueSession(): { token: string; expiresAt: string } {
    this.pruneExpiredSessions();
    const token = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    const expiresAt = now + SESSION_TTL_MS;
    this.sessions.set(token, { createdAt: now, expiresAt });
    return { token, expiresAt: new Date(expiresAt).toISOString() };
  }

  extractBearerToken(req: Request): string | null {
    const header = req.headers.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
      return null;
    }
    const token = header.slice(7).trim();
    return token.length > 0 ? token : null;
  }

  isTokenValid(token: string | null): boolean {
    if (!token) return false;
    this.pruneExpiredSessions();
    const entry = this.sessions.get(token);
    if (!entry) return false;
    return entry.expiresAt > Date.now();
  }

  async getMode(): Promise<AuthMode> {
    if (this.getEnvPasscode()) return 'env';
    await this.ensureLoaded();
    return this.storedHash ? 'claimed' : 'setup-required';
  }

  async getStatus(req: Request): Promise<{
    mode: AuthMode;
    authenticated: boolean;
    setupRequired: boolean;
  }> {
    const mode = await this.getMode();
    const token = this.extractBearerToken(req);
    const authenticated = this.isTokenValid(token);
    return {
      mode,
      authenticated,
      setupRequired: mode === 'setup-required',
    };
  }

  async setupFirstRunPasscode(passcode: string): Promise<{ token: string; expiresAt: string; mode: AuthMode }> {
    const mode = await this.getMode();
    if (mode !== 'setup-required') {
      throw new Error('Passcode is already configured on this server.');
    }
    const trimmed = passcode.trim();
    if (trimmed.length < 6) {
      throw new Error('Passcode must be at least 6 characters.');
    }
    if (trimmed.length > 128) {
      throw new Error('Passcode must be 128 characters or fewer.');
    }

    const hashed = this.hashPasscode(trimmed);
    await fs.mkdir(AUTH_DIR, { recursive: true });
    await fs.writeFile(AUTH_FILE, JSON.stringify(hashed, null, 2), { mode: 0o600 });
    this.storedHash = hashed;
    this.loaded = true;
    const session = this.issueSession();
    return { ...session, mode: 'claimed' };
  }

  async login(req: Request, passcode: string): Promise<{ token: string; expiresAt: string; mode: AuthMode }> {
    const clientKey = this.getClientKey(req);
    this.checkRateLimit(clientKey);

    const mode = await this.getMode();
    if (mode === 'setup-required') {
      throw new Error('Set up a passcode first before unlocking.');
    }

    const envPass = this.getEnvPasscode();
    let valid = false;
    if (envPass) {
      valid = this.verifyConstantTimeString(passcode.trim(), envPass);
    } else if (this.storedHash) {
      valid = this.verifyScryptHash(passcode.trim(), this.storedHash);
    }

    if (!valid) {
      this.recordFailure(clientKey);
      throw new Error('Invalid passcode.');
    }

    this.clearFailures(clientKey);
    const session = this.issueSession();
    return { ...session, mode };
  }

  logout(req: Request): void {
    const token = this.extractBearerToken(req);
    if (token) {
      this.sessions.delete(token);
    }
  }
}

export const authManager = new AuthManager();

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = authManager.extractBearerToken(req);
  if (!authManager.isTokenValid(token)) {
    res.status(401).json({ error: 'Authentication required. Unlock the workspace to continue.' });
    return;
  }
  next();
}

export async function requireMcpAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const token = authManager.extractBearerToken(req);
  if (authManager.isTokenValid(token)) {
    next();
    return;
  }
  try {
    const validMcp = await mcpTokenManager.verifyBearerToken(token);
    if (validMcp) {
      next();
      return;
    }
  } catch {
    // Fall through to 401
  }
  res.status(401).json({
    error: 'Authentication required. Provide a valid MCP API token or session Bearer token.',
  });
}
