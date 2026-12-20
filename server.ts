import express from 'express';
import type { Request, Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authManager, requireAuth } from './server/auth.ts';
import { keyManager } from './server/keyManager.ts';
import { sandboxManager } from './server/sandboxManager.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;
const HOST = '0.0.0.0';

app.use(express.json({ limit: '2mb' }));

function sendError(res: Response, err: unknown, status = 400): void {
  const message = err instanceof Error ? err.message : String(err);
  res.status(status).json({ error: message });
}

// Public health probe (no sensitive data)
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    runtime: 'nodejs-isolated-process',
    kvmAvailable: false,
  });
});

// Authentication endpoints
app.get('/api/auth/status', async (req: Request, res: Response) => {
  try {
    const status = await authManager.getStatus(req);
    res.json(status);
  } catch (err) {
    sendError(res, err, 500);
  }
});

app.post('/api/auth/setup', async (req: Request, res: Response) => {
  try {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const session = await authManager.setupFirstRunPasscode(passcode);
    res.status(201).json(session);
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.post('/api/auth/login', async (req: Request, res: Response) => {
  try {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const session = await authManager.login(req, passcode);
    res.json(session);
  } catch (err) {
    sendError(res, err, 401);
  }
});

app.post('/api/auth/logout', (req: Request, res: Response) => {
  authManager.logout(req);
  res.json({ loggedOut: true });
});

// Protect every subsequent /api/* route with server-verified bearer session auth
app.use('/api', requireAuth);

// Multi-provider Keys & Encrypted HF Vault
app.get('/api/keys', async (_req: Request, res: Response) => {
  try {
    const payload = await keyManager.listKeysPayload();
    res.json(payload);
  } catch (err) {
    sendError(res, err, 500);
  }
});

app.post('/api/keys', async (req: Request, res: Response) => {
  try {
    const result = await keyManager.addKey(req.body ?? {});
    res.status(201).json(result);
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.patch('/api/keys/:id', async (req: Request, res: Response) => {
  try {
    const result = await keyManager.updateKey(String(req.params.id), req.body ?? {});
    res.json(result);
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.post('/api/keys/:id/toggle', async (req: Request, res: Response) => {
  try {
    const result = await keyManager.toggleKey(String(req.params.id));
    res.json(result);
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.post('/api/keys/:id/move', async (req: Request, res: Response) => {
  try {
    const dir = req.body?.direction === 'down' ? 'down' : 'up';
    const result = await keyManager.moveKey(String(req.params.id), dir);
    res.json(result);
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.post('/api/keys/:id/test', async (req: Request, res: Response) => {
  try {
    const result = await keyManager.testKey(String(req.params.id));
    res.json(result);
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.delete('/api/keys/:id', async (req: Request, res: Response) => {
  try {
    const result = await keyManager.deleteKey(String(req.params.id));
    res.json(result);
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.post('/api/keys/sync', async (_req: Request, res: Response) => {
  try {
    const result = await keyManager.syncFromVault();
    res.json(result);
  } catch (err) {
    sendError(res, err, 400);
  }
});

// Sandboxes
app.get('/api/sandboxes', async (_req: Request, res: Response) => {
  try {
    const sandboxes = await sandboxManager.listSandboxes();
    res.json({ sandboxes });
  } catch (err) {
    sendError(res, err, 500);
  }
});

app.post('/api/sandboxes', async (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const keyId = typeof body.routingKeyId === 'string' && body.routingKeyId ? body.routingKeyId : undefined;
    const selectedRouting = await keyManager.selectRoutingKey({ keyId });
    const sandbox = await sandboxManager.createSandbox({
      ...(body as Parameters<typeof sandboxManager.createSandbox>[0]),
      routing: selectedRouting ?? undefined,
    });
    res.status(201).json({ sandbox });
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.get('/api/sandboxes/:name', async (req: Request, res: Response) => {
  try {
    const sandbox = await sandboxManager.getSandbox(String(req.params.name));
    res.json({ sandbox });
  } catch (err) {
    sendError(res, err, 404);
  }
});

app.post('/api/sandboxes/:name/start', async (req: Request, res: Response) => {
  try {
    const sandbox = await sandboxManager.setSandboxStatus(String(req.params.name), 'running');
    res.json({ sandbox });
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.post('/api/sandboxes/:name/stop', async (req: Request, res: Response) => {
  try {
    const sandbox = await sandboxManager.setSandboxStatus(String(req.params.name), 'stopped');
    res.json({ sandbox });
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.post('/api/sandboxes/:name/fork', async (req: Request, res: Response) => {
  try {
    const targetName = String(req.body?.name ?? '');
    const sandbox = await sandboxManager.forkSandbox(String(req.params.name), targetName);
    res.status(201).json({ sandbox });
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.patch('/api/sandboxes/:name/config', async (req: Request, res: Response) => {
  try {
    const sandbox = await sandboxManager.updateSandboxConfig(
      String(req.params.name),
      req.body ?? {}
    );
    res.json({ sandbox });
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.delete('/api/sandboxes/:name', async (req: Request, res: Response) => {
  try {
    await sandboxManager.deleteSandbox(String(req.params.name));
    res.json({ deleted: true });
  } catch (err) {
    sendError(res, err, 400);
  }
});

// Command Execution
app.post('/api/sandboxes/:name/exec', async (req: Request, res: Response) => {
  try {
    const command = String(req.body?.command ?? '');
    const timeoutMs = req.body?.timeoutMs ? Number(req.body.timeoutMs) : 10000;
    const result = await sandboxManager.execInSandbox(String(req.params.name), command, timeoutMs);
    res.json({ result });
  } catch (err) {
    sendError(res, err, 400);
  }
});

// Filesystem
app.get('/api/sandboxes/:name/fs', async (req: Request, res: Response) => {
  try {
    const dir = typeof req.query.dir === 'string' ? req.query.dir : '';
    const entries = await sandboxManager.listFiles(String(req.params.name), dir);
    res.json({ entries });
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.get('/api/sandboxes/:name/fs/file', async (req: Request, res: Response) => {
  try {
    const filePath = typeof req.query.path === 'string' ? req.query.path : '';
    const file = await sandboxManager.readFile(String(req.params.name), filePath);
    res.json({ file });
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.put('/api/sandboxes/:name/fs/file', async (req: Request, res: Response) => {
  try {
    const filePath = String(req.body?.path ?? '');
    const content = String(req.body?.content ?? '');
    await sandboxManager.writeFile(String(req.params.name), filePath, content);
    res.json({ saved: true, path: filePath });
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.post('/api/sandboxes/:name/fs/mkdir', async (req: Request, res: Response) => {
  try {
    const dirPath = String(req.body?.path ?? '');
    await sandboxManager.createDirectory(String(req.params.name), dirPath);
    res.status(201).json({ created: true, path: dirPath });
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.delete('/api/sandboxes/:name/fs/file', async (req: Request, res: Response) => {
  try {
    const filePath = typeof req.query.path === 'string' ? req.query.path : '';
    await sandboxManager.deleteFile(String(req.params.name), filePath);
    res.json({ deleted: true });
  } catch (err) {
    sendError(res, err, 400);
  }
});

// Snapshots
app.get('/api/snapshots', async (req: Request, res: Response) => {
  try {
    const sandbox = typeof req.query.sandbox === 'string' ? req.query.sandbox : undefined;
    const snapshots = await sandboxManager.listSnapshots(sandbox);
    res.json({ snapshots });
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.post('/api/sandboxes/:name/snapshots', async (req: Request, res: Response) => {
  try {
    const label = typeof req.body?.label === 'string' ? req.body.label : undefined;
    const snapshot = await sandboxManager.createSnapshot(String(req.params.name), label);
    res.status(201).json({ snapshot });
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.post('/api/sandboxes/:name/snapshots/:id/restore', async (req: Request, res: Response) => {
  try {
    const sandbox = await sandboxManager.restoreSnapshot(
      String(req.params.name),
      String(req.params.id)
    );
    res.json({ sandbox });
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.delete('/api/snapshots/:id', async (req: Request, res: Response) => {
  try {
    await sandboxManager.deleteSnapshot(String(req.params.id));
    res.json({ deleted: true });
  } catch (err) {
    sendError(res, err, 400);
  }
});

// Volumes
app.get('/api/volumes', async (_req: Request, res: Response) => {
  try {
    const volumes = await sandboxManager.listVolumes();
    res.json({ volumes });
  } catch (err) {
    sendError(res, err, 500);
  }
});

app.post('/api/volumes', async (req: Request, res: Response) => {
  try {
    const name = String(req.body?.name ?? '');
    const sizeLimitMib = req.body?.sizeLimitMib ? Number(req.body.sizeLimitMib) : 512;
    const volume = await sandboxManager.createVolume(name, sizeLimitMib);
    res.status(201).json({ volume });
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.delete('/api/volumes/:name', async (req: Request, res: Response) => {
  try {
    await sandboxManager.deleteVolume(String(req.params.name));
    res.json({ deleted: true });
  } catch (err) {
    sendError(res, err, 400);
  }
});

// MCP JSON-RPC Endpoint
app.post('/api/mcp', async (req: Request, res: Response) => {
  const { id = null, method, params = {} } = req.body ?? {};
  try {
    if (method === 'initialize') {
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          serverInfo: { name: 'lilyaisandbox-mcp', version: '0.8.6' },
          capabilities: { tools: {} },
        },
      });
      return;
    }

    if (method === 'tools/list') {
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          tools: [
            {
              name: 'sandbox_list',
              description: 'List active and stopped sandboxes',
              inputSchema: { type: 'object', properties: {} },
            },
            {
              name: 'sandbox_create',
              description: 'Create a new sandbox workspace',
              inputSchema: {
                type: 'object',
                required: ['name'],
                properties: {
                  name: { type: 'string' },
                  image: { type: 'string' },
                },
              },
            },
            {
              name: 'sandbox_exec',
              description: 'Execute a shell command inside a running sandbox',
              inputSchema: {
                type: 'object',
                required: ['name', 'command'],
                properties: {
                  name: { type: 'string' },
                  command: { type: 'string' },
                },
              },
            },
            {
              name: 'sandbox_read_file',
              description: 'Read a file from a sandbox workspace',
              inputSchema: {
                type: 'object',
                required: ['name', 'path'],
                properties: {
                  name: { type: 'string' },
                  path: { type: 'string' },
                },
              },
            },
            {
              name: 'sandbox_write_file',
              description: 'Write a file inside a sandbox workspace',
              inputSchema: {
                type: 'object',
                required: ['name', 'path', 'content'],
                properties: {
                  name: { type: 'string' },
                  path: { type: 'string' },
                  content: { type: 'string' },
                },
              },
            },
            {
              name: 'sandbox_snapshot',
              description: 'Capture a filesystem snapshot of a sandbox workspace',
              inputSchema: {
                type: 'object',
                required: ['name'],
                properties: {
                  name: { type: 'string' },
                  label: { type: 'string' },
                },
              },
            },
          ],
        },
      });
      return;
    }

    if (method === 'tools/call') {
      const toolName = String(params.name ?? '');
      const args = (params.arguments ?? {}) as Record<string, unknown>;
      let payload: unknown;

      if (toolName === 'sandbox_list') {
        payload = await sandboxManager.listSandboxes();
      } else if (toolName === 'sandbox_create') {
        const selectedRouting = await keyManager.selectRoutingKey();
        payload = await sandboxManager.createSandbox({
          name: String(args.name ?? ''),
          image: args.image ? String(args.image) : undefined,
          routing: selectedRouting ?? undefined,
        });
      } else if (toolName === 'sandbox_exec') {
        payload = await sandboxManager.execInSandbox(
          String(args.name ?? ''),
          String(args.command ?? '')
        );
      } else if (toolName === 'sandbox_read_file') {
        payload = await sandboxManager.readFile(
          String(args.name ?? ''),
          String(args.path ?? '')
        );
      } else if (toolName === 'sandbox_write_file') {
        await sandboxManager.writeFile(
          String(args.name ?? ''),
          String(args.path ?? ''),
          String(args.content ?? '')
        );
        payload = { saved: true };
      } else if (toolName === 'sandbox_snapshot') {
        payload = await sandboxManager.createSnapshot(
          String(args.name ?? ''),
          args.label ? String(args.label) : undefined
        );
      } else {
        res.status(400).json({
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Unknown tool: ${toolName}` },
        });
        return;
      }

      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
        },
      });
      return;
    }

    res.status(400).json({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${String(method)}` },
    });
  } catch (err) {
    res.status(400).json({
      jsonrpc: '2.0',
      id,
      error: {
        code: -32000,
        message: err instanceof Error ? err.message : String(err),
      },
    });
  }
});

// Mount Vite in development, or serve dist in production
if (process.env.NODE_ENV === 'production') {
  const distDir = path.join(__dirname, 'dist');
  app.use(express.static(distDir));
  app.get('/{*splat}', (_req: Request, res: Response) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'spa',
  });
  app.use(vite.middlewares);
}

app.listen(PORT, HOST, () => {
  console.log(`Microsandbox workbench listening on http://${HOST}:${PORT}`);
});
