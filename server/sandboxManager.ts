import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';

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
  routing?: {
    mode: 'auto' | 'pinned';
    provider: string;
    keyId: string;
    keyLabel: string;
  };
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
}

export interface FileEntry {
  name: string;
  path: string;
  type: 'file' | 'directory';
  sizeBytes: number;
  updatedAt: string;
}

interface PersistedState {
  sandboxes: SandboxRecord[];
  snapshots: SnapshotRecord[];
  volumes: VolumeRecord[];
}

const RUNTIME_ROOT = '/tmp/microsandbox-runtime';
const SANDBOXES_DIR = path.join(RUNTIME_ROOT, 'sandboxes');
const SNAPSHOTS_DIR = path.join(RUNTIME_ROOT, 'snapshots');
const VOLUMES_DIR = path.join(RUNTIME_ROOT, 'volumes');
const STATE_FILE = path.join(RUNTIME_ROOT, 'state.json');

const SAFE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

export function assertValidName(name: string, kind: string): string {
  const trimmed = name.trim();
  if (!SAFE_NAME_RE.test(trimmed)) {
    throw new Error(
      `Invalid ${kind} name "${name}". Use 1-64 alphanumeric characters, hyphens, or underscores, starting with an alphanumeric character.`
    );
  }
  return trimmed;
}

function getSandboxWorkspaceDir(name: string): string {
  return path.join(SANDBOXES_DIR, name, 'workspace');
}

function getSnapshotDir(id: string): string {
  return path.join(SNAPSHOTS_DIR, id);
}

function getVolumeDir(name: string): string {
  return path.join(VOLUMES_DIR, name);
}

function resolveContainedPath(rootDir: string, relativePath: string): string {
  const cleaned = relativePath.replace(/^\/+/, '');
  const resolved = path.resolve(rootDir, cleaned || '.');
  if (resolved !== rootDir && !resolved.startsWith(rootDir + path.sep)) {
    throw new Error(`Path escapes sandbox root: ${relativePath}`);
  }
  return resolved;
}

async function dirStats(dir: string): Promise<{ fileCount: number; sizeBytes: number }> {
  let fileCount = 0;
  let sizeBytes = 0;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = await dirStats(full);
      fileCount += sub.fileCount;
      sizeBytes += sub.sizeBytes;
    } else if (entry.isFile()) {
      fileCount += 1;
      const st = await fs.stat(full);
      sizeBytes += st.size;
    }
  }
  return { fileCount, sizeBytes };
}

function redactSecrets(text: string, secrets: SandboxSecret[]): string {
  let output = text;
  for (const secret of secrets) {
    if (secret.value && secret.value.length > 0) {
      output = output.split(secret.value).join(`[REDACTED:${secret.key}]`);
    }
  }
  return output;
}

function sanitizeSandboxForResponse(sb: SandboxRecord): SandboxRecord {
  return {
    ...sb,
    secrets: sb.secrets.map((s) => ({
      ...s,
      value: s.value ? '••••••••' : '',
    })),
  };
}

class SandboxManager {
  private state: PersistedState = {
    sandboxes: [],
    snapshots: [],
    volumes: [],
  };
  private initialized = false;

  async init(): Promise<void> {
    if (this.initialized) return;
    await fs.mkdir(SANDBOXES_DIR, { recursive: true });
    await fs.mkdir(SNAPSHOTS_DIR, { recursive: true });
    await fs.mkdir(VOLUMES_DIR, { recursive: true });

    try {
      const raw = await fs.readFile(STATE_FILE, 'utf-8');
      this.state = JSON.parse(raw) as PersistedState;
      for (const sb of this.state.sandboxes) {
        await fs.mkdir(getSandboxWorkspaceDir(sb.name), { recursive: true });
      }
      for (const vol of this.state.volumes) {
        await fs.mkdir(getVolumeDir(vol.name), { recursive: true });
      }
    } catch {
      await this.seedInitialWorkspace();
    }

    this.initialized = true;
  }

  private async save(): Promise<void> {
    await fs.writeFile(STATE_FILE, JSON.stringify(this.state, null, 2), 'utf-8');
  }

  private async seedInitialWorkspace(): Promise<void> {
    const now = new Date().toISOString();
    const volName = 'shared-cache';
    await fs.mkdir(getVolumeDir(volName), { recursive: true });
    await fs.writeFile(
      path.join(getVolumeDir(volName), 'dataset.json'),
      JSON.stringify({ source: 'microsandbox-volume', items: ['alpha', 'beta', 'gamma'] }, null, 2),
      'utf-8'
    );
    this.state.volumes.push({
      name: volName,
      sizeLimitMib: 512,
      createdAt: now,
    });

    const sbName = 'lily-sandbox';
    const wsDir = getSandboxWorkspaceDir(sbName);
    await fs.mkdir(wsDir, { recursive: true });
    await fs.writeFile(
      path.join(wsDir, 'README.md'),
      '# lily-sandbox\n\nIsolated Node.js workspace adapted from superradcompany/microsandbox.\n',
      'utf-8'
    );
    await fs.writeFile(
      path.join(wsDir, 'hello.mjs'),
      "console.log('Hello from microsandbox!', { node: process.version, cwd: process.cwd() });\n",
      'utf-8'
    );

    this.state.sandboxes.push({
      id: crypto.randomUUID(),
      name: sbName,
      image: 'node:22',
      cpus: 2,
      memoryMib: 512,
      status: 'running',
      workdir: '/workspace',
      env: { NODE_ENV: 'sandbox', SANDBOX_MODE: 'isolated-process' },
      secrets: [
        {
          key: 'DEMO_TOKEN',
          value: 'msb_demo_secret_9f3a',
          allowHosts: ['api.example.com'],
        },
      ],
      volumes: [volName],
      createdAt: now,
      updatedAt: now,
      execCount: 0,
      execHistory: [],
    });

    await this.syncVolumeMount(sbName, volName);
    await this.save();
  }

  private async syncVolumeMount(sandboxName: string, volumeName: string): Promise<void> {
    const mountDir = path.join(getSandboxWorkspaceDir(sandboxName), 'volumes');
    await fs.mkdir(mountDir, { recursive: true });
    const linkPath = path.join(mountDir, volumeName);
    const targetPath = getVolumeDir(volumeName);
    try {
      await fs.lstat(linkPath);
    } catch {
      await fs.symlink(targetPath, linkPath);
    }
  }

  private findSandbox(name: string): SandboxRecord {
    const valid = assertValidName(name, 'sandbox');
    const sb = this.state.sandboxes.find((item) => item.name === valid);
    if (!sb) {
      throw new Error(`Sandbox "${valid}" not found`);
    }
    return sb;
  }

  async listSandboxes(): Promise<SandboxRecord[]> {
    await this.init();
    return this.state.sandboxes.map(sanitizeSandboxForResponse);
  }

  async getSandbox(name: string): Promise<SandboxRecord> {
    await this.init();
    return sanitizeSandboxForResponse(this.findSandbox(name));
  }

  async createSandbox(input: {
    name: string;
    image?: string;
    cpus?: number;
    memoryMib?: number;
    env?: Record<string, string>;
    secrets?: SandboxSecret[];
    volumes?: string[];
    routing?: SandboxRecord['routing'];
    files?: Array<{ path: string; content: string }>;
  }): Promise<SandboxRecord> {
    await this.init();
    const name = assertValidName(input.name, 'sandbox');
    if (this.state.sandboxes.some((s) => s.name === name)) {
      throw new Error(`Sandbox "${name}" already exists`);
    }

    const cpus = Math.min(8, Math.max(1, Number(input.cpus ?? 2)));
    const memoryMib = Math.min(4096, Math.max(128, Number(input.memoryMib ?? 512)));
    const image = (input.image || 'node:22').trim();
    const volumeNames = (input.volumes || []).map((v) => assertValidName(v, 'volume'));

    for (const volName of volumeNames) {
      if (!this.state.volumes.some((v) => v.name === volName)) {
        throw new Error(`Volume "${volName}" does not exist`);
      }
    }

    const wsDir = getSandboxWorkspaceDir(name);
    await fs.mkdir(wsDir, { recursive: true });
    if (input.files && input.files.length > 0) {
      for (const file of input.files) {
        const target = resolveContainedPath(wsDir, file.path);
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, file.content, 'utf-8');
      }
    } else {
      await fs.writeFile(
        path.join(wsDir, 'README.md'),
        `# ${name}\n\nImage: ${image}\nCreated inside Microsandbox local runner.\n`,
        'utf-8'
      );
    }

    for (const volName of volumeNames) {
      await this.syncVolumeMount(name, volName);
    }

    const now = new Date().toISOString();
    const record: SandboxRecord = {
      id: crypto.randomUUID(),
      name,
      image,
      cpus,
      memoryMib,
      status: 'running',
      workdir: '/workspace',
      env: input.env ?? {},
      secrets: input.secrets ?? [],
      volumes: volumeNames,
      routing: input.routing,
      createdAt: now,
      updatedAt: now,
      execCount: 0,
      execHistory: [],
    };

    this.state.sandboxes.unshift(record);
    await this.save();
    return sanitizeSandboxForResponse(record);
  }

  async updateSandboxConfig(
    name: string,
    input: {
      cpus?: number;
      memoryMib?: number;
      env?: Record<string, string>;
      secrets?: SandboxSecret[];
    }
  ): Promise<SandboxRecord> {
    await this.init();
    const sb = this.findSandbox(name);
    if (input.cpus !== undefined) {
      sb.cpus = Math.min(8, Math.max(1, Number(input.cpus)));
    }
    if (input.memoryMib !== undefined) {
      sb.memoryMib = Math.min(4096, Math.max(128, Number(input.memoryMib)));
    }
    if (input.env !== undefined) {
      const nextEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(input.env)) {
        const key = k.trim();
        if (key) nextEnv[key] = String(v);
      }
      sb.env = nextEnv;
    }
    if (input.secrets !== undefined) {
      const existingByKey = new Map(sb.secrets.map((s) => [s.key, s.value]));
      const nextSecrets: SandboxSecret[] = [];
      for (const sec of input.secrets) {
        const key = sec.key.trim();
        if (!key) continue;
        const resolvedValue =
          sec.value === '••••••••' ? (existingByKey.get(key) ?? '') : sec.value;
        nextSecrets.push({
          key,
          value: resolvedValue,
          allowHosts: Array.isArray(sec.allowHosts)
            ? sec.allowHosts.map((h) => h.trim()).filter(Boolean)
            : [],
        });
      }
      sb.secrets = nextSecrets;
    }
    sb.updatedAt = new Date().toISOString();
    await this.save();
    return sanitizeSandboxForResponse(sb);
  }

  async setSandboxStatus(name: string, status: SandboxStatus): Promise<SandboxRecord> {
    await this.init();
    const sb = this.findSandbox(name);
    sb.status = status;
    sb.updatedAt = new Date().toISOString();
    await this.save();
    return sanitizeSandboxForResponse(sb);
  }

  async forkSandbox(sourceName: string, targetName: string): Promise<SandboxRecord> {
    await this.init();
    const source = this.findSandbox(sourceName);
    const target = assertValidName(targetName, 'sandbox');
    if (this.state.sandboxes.some((s) => s.name === target)) {
      throw new Error(`Sandbox "${target}" already exists`);
    }

    const srcWs = getSandboxWorkspaceDir(source.name);
    const dstWs = getSandboxWorkspaceDir(target);
    await fs.mkdir(dstWs, { recursive: true });
    await fs.cp(srcWs, dstWs, { recursive: true, verbatimSymlinks: true });

    const now = new Date().toISOString();
    const forked: SandboxRecord = {
      id: crypto.randomUUID(),
      name: target,
      image: source.image,
      cpus: source.cpus,
      memoryMib: source.memoryMib,
      status: 'running',
      workdir: source.workdir,
      env: { ...source.env },
      secrets: source.secrets.map((s) => ({ ...s, allowHosts: [...s.allowHosts] })),
      volumes: [...source.volumes],
      parentSandbox: source.name,
      createdAt: now,
      updatedAt: now,
      execCount: 0,
      execHistory: [],
    };

    this.state.sandboxes.unshift(forked);
    await this.save();
    return sanitizeSandboxForResponse(forked);
  }

  async deleteSandbox(name: string): Promise<void> {
    await this.init();
    const sb = this.findSandbox(name);
    this.state.sandboxes = this.state.sandboxes.filter((s) => s.name !== sb.name);
    await fs.rm(path.join(SANDBOXES_DIR, sb.name), { recursive: true, force: true });
    await this.save();
  }

  async execInSandbox(
    name: string,
    command: string,
    timeoutMs = 10000
  ): Promise<ExecRecord> {
    await this.init();
    const sb = this.findSandbox(name);
    if (sb.status !== 'running') {
      throw new Error(`Sandbox "${sb.name}" is stopped. Start it before executing commands.`);
    }
    const trimmed = command.trim();
    if (!trimmed) {
      throw new Error('Command cannot be empty');
    }

    const wsDir = getSandboxWorkspaceDir(sb.name);
    await fs.mkdir(wsDir, { recursive: true });

    const sandboxEnv: Record<string, string> = {
      PATH: process.env.PATH || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
      LANG: 'C.UTF-8',
      TERM: 'xterm-256color',
      HOME: wsDir,
      SANDBOX_NAME: sb.name,
      SANDBOX_IMAGE: sb.image,
      ...sb.env,
    };

    for (const secret of sb.secrets) {
      sandboxEnv[secret.key] = secret.value;
    }

    const effectiveTimeout = Math.min(30000, Math.max(500, timeoutMs));
    const started = Date.now();

    const result = await new Promise<{
      exitCode: number;
      stdout: string;
      stderr: string;
      timedOut: boolean;
    }>((resolve) => {
      const child = spawn('/bin/sh', ['-c', trimmed], {
        cwd: wsDir,
        env: sandboxEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let stdout = '';
      let stderr = '';
      let timedOut = false;
      const maxOutput = 64 * 1024;

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, effectiveTimeout);

      child.stdout.on('data', (chunk: Buffer) => {
        if (stdout.length < maxOutput) {
          stdout += chunk.toString('utf-8');
        }
      });

      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < maxOutput) {
          stderr += chunk.toString('utf-8');
        }
      });

      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({
          exitCode: code ?? (timedOut ? 137 : 1),
          stdout,
          stderr,
          timedOut,
        });
      });

      child.on('error', (err) => {
        clearTimeout(timer);
        resolve({
          exitCode: 1,
          stdout,
          stderr: err.message,
          timedOut: false,
        });
      });
    });

    const record: ExecRecord = {
      id: crypto.randomUUID(),
      command: trimmed,
      exitCode: result.exitCode,
      stdout: redactSecrets(result.stdout, sb.secrets),
      stderr: redactSecrets(result.stderr, sb.secrets),
      durationMs: Date.now() - started,
      timestamp: new Date().toISOString(),
      timedOut: result.timedOut,
    };

    sb.execCount += 1;
    sb.updatedAt = record.timestamp;
    sb.execHistory.unshift(record);
    sb.execHistory = sb.execHistory.slice(0, 50);
    await this.save();

    return record;
  }

  async listFiles(name: string, relDir = ''): Promise<FileEntry[]> {
    await this.init();
    const sb = this.findSandbox(name);
    const root = getSandboxWorkspaceDir(sb.name);
    const targetDir = resolveContainedPath(root, relDir);
    const entries = await fs.readdir(targetDir, { withFileTypes: true });
    const results: FileEntry[] = [];

    for (const entry of entries) {
      const fullPath = path.join(targetDir, entry.name);
      const st = await fs.stat(fullPath).catch(() => null);
      if (!st) continue;
      const entryRel = path.relative(root, fullPath).replace(/\\/g, '/');
      results.push({
        name: entry.name,
        path: entryRel,
        type: st.isDirectory() ? 'directory' : 'file',
        sizeBytes: st.isDirectory() ? 0 : st.size,
        updatedAt: st.mtime.toISOString(),
      });
    }

    return results.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  async readFile(name: string, relPath: string): Promise<{ path: string; content: string; sizeBytes: number }> {
    await this.init();
    const sb = this.findSandbox(name);
    const root = getSandboxWorkspaceDir(sb.name);
    const target = resolveContainedPath(root, relPath);
    const st = await fs.stat(target);
    if (st.isDirectory()) {
      throw new Error(`"${relPath}" is a directory`);
    }
    const content = await fs.readFile(target, 'utf-8');
    return {
      path: path.relative(root, target).replace(/\\/g, '/'),
      content,
      sizeBytes: st.size,
    };
  }

  async writeFile(name: string, relPath: string, content: string): Promise<void> {
    await this.init();
    const sb = this.findSandbox(name);
    const root = getSandboxWorkspaceDir(sb.name);
    const target = resolveContainedPath(root, relPath);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content, 'utf-8');
    sb.updatedAt = new Date().toISOString();
    await this.save();
  }

  async createDirectory(name: string, relPath: string): Promise<void> {
    await this.init();
    const sb = this.findSandbox(name);
    const root = getSandboxWorkspaceDir(sb.name);
    const target = resolveContainedPath(root, relPath);
    if (target === root) {
      throw new Error('Directory name is required');
    }
    await fs.mkdir(target, { recursive: true });
    sb.updatedAt = new Date().toISOString();
    await this.save();
  }

  async deleteFile(name: string, relPath: string): Promise<void> {
    await this.init();
    const sb = this.findSandbox(name);
    const root = getSandboxWorkspaceDir(sb.name);
    const target = resolveContainedPath(root, relPath);
    if (target === root) {
      throw new Error('Cannot delete sandbox workspace root');
    }
    await fs.rm(target, { recursive: true, force: true });
    sb.updatedAt = new Date().toISOString();
    await this.save();
  }

  async listSnapshots(sandboxName?: string): Promise<SnapshotRecord[]> {
    await this.init();
    if (!sandboxName) return this.state.snapshots;
    const valid = assertValidName(sandboxName, 'sandbox');
    return this.state.snapshots.filter((s) => s.sandboxName === valid);
  }

  async createSnapshot(sandboxName: string, label?: string): Promise<SnapshotRecord> {
    await this.init();
    const sb = this.findSandbox(sandboxName);
    const id = `snap-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
    const snapDir = getSnapshotDir(id);
    const wsDir = getSandboxWorkspaceDir(sb.name);
    await fs.mkdir(snapDir, { recursive: true });
    await fs.cp(wsDir, snapDir, { recursive: true, verbatimSymlinks: true });

    const stats = await dirStats(snapDir);
    const snap: SnapshotRecord = {
      id,
      sandboxName: sb.name,
      label: (label || `snapshot-${this.state.snapshots.length + 1}`).trim(),
      image: sb.image,
      fileCount: stats.fileCount,
      sizeBytes: stats.sizeBytes,
      createdAt: new Date().toISOString(),
    };
    this.state.snapshots.unshift(snap);
    await this.save();
    return snap;
  }

  async restoreSnapshot(sandboxName: string, snapshotId: string): Promise<SandboxRecord> {
    await this.init();
    const sb = this.findSandbox(sandboxName);
    const snap = this.state.snapshots.find((s) => s.id === snapshotId);
    if (!snap) {
      throw new Error(`Snapshot "${snapshotId}" not found`);
    }
    const snapDir = getSnapshotDir(snap.id);
    const wsDir = getSandboxWorkspaceDir(sb.name);
    await fs.rm(wsDir, { recursive: true, force: true });
    await fs.mkdir(wsDir, { recursive: true });
    await fs.cp(snapDir, wsDir, { recursive: true, verbatimSymlinks: true });
    sb.updatedAt = new Date().toISOString();
    await this.save();
    return sanitizeSandboxForResponse(sb);
  }

  async deleteSnapshot(snapshotId: string): Promise<void> {
    await this.init();
    const snap = this.state.snapshots.find((s) => s.id === snapshotId);
    if (!snap) {
      throw new Error(`Snapshot "${snapshotId}" not found`);
    }
    this.state.snapshots = this.state.snapshots.filter((s) => s.id !== snapshotId);
    await fs.rm(getSnapshotDir(snapshotId), { recursive: true, force: true });
    await this.save();
  }

  async listVolumes(): Promise<Array<VolumeRecord & { fileCount: number; sizeBytes: number }>> {
    await this.init();
    const result: Array<VolumeRecord & { fileCount: number; sizeBytes: number }> = [];
    for (const vol of this.state.volumes) {
      const dir = getVolumeDir(vol.name);
      await fs.mkdir(dir, { recursive: true });
      const stats = await dirStats(dir);
      result.push({ ...vol, ...stats });
    }
    return result;
  }

  async createVolume(name: string, sizeLimitMib = 512): Promise<VolumeRecord> {
    await this.init();
    const valid = assertValidName(name, 'volume');
    if (this.state.volumes.some((v) => v.name === valid)) {
      throw new Error(`Volume "${valid}" already exists`);
    }
    await fs.mkdir(getVolumeDir(valid), { recursive: true });
    const record: VolumeRecord = {
      name: valid,
      sizeLimitMib: Math.min(8192, Math.max(64, Number(sizeLimitMib))),
      createdAt: new Date().toISOString(),
    };
    this.state.volumes.unshift(record);
    await this.save();
    return record;
  }

  async deleteVolume(name: string): Promise<void> {
    await this.init();
    const valid = assertValidName(name, 'volume');
    this.state.volumes = this.state.volumes.filter((v) => v.name !== valid);
    await fs.rm(getVolumeDir(valid), { recursive: true, force: true });
    await this.save();
  }
}

export const sandboxManager = new SandboxManager();
