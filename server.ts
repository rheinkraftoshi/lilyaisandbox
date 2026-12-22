import express from 'express';
import type { Request, Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authManager, requireAuth, requireMcpAuth } from './server/auth.ts';
import { decodeBase64Utf8 } from './server/encoding.ts';
import { keyManager } from './server/keyManager.ts';
import { invokeMcpTool, listMcpTools } from './server/mcp.ts';
import { mcpTokenManager } from './server/mcpTokens.ts';
import { sandboxManager } from './server/sandboxManager.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;
const HOST = '0.0.0.0';
const MAX_COMMAND_BYTES = 256 * 1024;
const MAX_FILE_BYTES = 1536 * 1024;
const MAX_MCP_ENVELOPE_BYTES = 2 * 1024 * 1024;

// Secret-free request logging for /api/* (never logs request bodies, query strings, cookies, or auth headers).
app.use('/api', (req: Request, res: Response, next) => {
  const startedAt = Date.now();
  const safePath = (req.originalUrl || req.url).split('?')[0];
  res.on('finish', () => {
    const durationMs = Date.now() - startedAt;
    console.log(`[api] ${req.method} ${safePath} ${res.statusCode} ${durationMs}ms`);
  });
  next();
});

app.use(express.json({ limit: '3mb' }));

function sendError(res: Response, err: unknown, status = 400): void {
  const message = err instanceof Error ? err.message : String(err);
  res.status(status).json({ error: message });
}

// Public health probe (no sensitive data)
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    runtime: 'multi-provider-remote',
    localHostShell: false,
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

// MCP JSON-RPC 2.0 Endpoint — accepts either a 12h workspace session token OR a scoped revocable MCP token.
// Registered BEFORE app.use('/api', requireAuth) so MCP tokens NEVER grant access to admin/key/vault routes.
app.post('/api/mcp', requireMcpAuth, async (req: Request, res: Response) => {
  let rawBody: unknown = req.body ?? {};
  if (
    rawBody &&
    typeof rawBody === 'object' &&
    !Array.isArray(rawBody) &&
    typeof (rawBody as { payloadBase64?: unknown }).payloadBase64 === 'string'
  ) {
    try {
      const decoded = decodeBase64Utf8(
        (rawBody as { payloadBase64: string }).payloadBase64,
        'payloadBase64',
        MAX_MCP_ENVELOPE_BYTES
      );
      const parsed: unknown = JSON.parse(decoded);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Decoded payloadBase64 must be a JSON object.');
      }
      rawBody = parsed;
    } catch (err) {
      res.status(400).json({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32700,
          message: err instanceof Error ? err.message : 'Invalid payloadBase64 envelope.',
        },
      });
      return;
    }
  }

  const body = rawBody as {
    jsonrpc?: string;
    id?: string | number | null;
    method?: unknown;
    params?: Record<string, unknown>;
  };
  const hasId = Object.prototype.hasOwnProperty.call(body, 'id') && body.id !== undefined;
  const id = body.id ?? null;
  const method = typeof body.method === 'string' ? body.method : '';
  const params =
    body.params && typeof body.params === 'object' && !Array.isArray(body.params)
      ? body.params
      : {};

  // Handle JSON-RPC notifications (no id, no response body)
  if (!hasId && method.startsWith('notifications/')) {
    res.status(204).end();
    return;
  }

  if (!method) {
    res.status(400).json({
      jsonrpc: '2.0',
      id,
      error: { code: -32600, message: 'Invalid Request: missing method.' },
    });
    return;
  }

  try {
    if (method === 'initialize') {
      const requestedVersion =
        typeof params.protocolVersion === 'string' && params.protocolVersion.trim()
          ? params.protocolVersion.trim()
          : '2024-11-05';
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: requestedVersion,
          serverInfo: { name: 'lilyaisandbox-mcp', version: '1.0.0' },
          capabilities: {
            tools: { listChanged: false },
          },
        },
      });
      return;
    }

    if (method === 'ping') {
      res.json({ jsonrpc: '2.0', id, result: {} });
      return;
    }

    if (method === 'tools/list') {
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          tools: listMcpTools(),
        },
      });
      return;
    }

    if (method === 'tools/call') {
      const toolName = typeof params.name === 'string' ? params.name.trim() : '';
      if (!toolName) {
        res.status(400).json({
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Invalid params: tool "name" is required.' },
        });
        return;
      }

      const rawArgs = params.arguments;
      const args =
        rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)
          ? (rawArgs as Record<string, unknown>)
          : {};

      const outcome = await invokeMcpTool(toolName, args);
      if (!outcome.found) {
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
          content: [{ type: 'text', text: JSON.stringify(outcome.payload, null, 2) }],
          structuredContent: outcome.payload,
          isError: outcome.isError,
        },
      });
      return;
    }

    res.status(400).json({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  } catch (err) {
    res.status(500).json({
      jsonrpc: '2.0',
      id,
      error: {
        code: -32603,
        message: err instanceof Error ? err.message : String(err),
      },
    });
  }
});

// Protect every subsequent /api/* route with full workspace bearer session auth
app.use('/api', requireAuth);

// Scoped revocable MCP API token management (session-only)
app.get('/api/mcp/tokens', async (_req: Request, res: Response) => {
  try {
    const payload = await mcpTokenManager.listTokens();
    res.json(payload);
  } catch (err) {
    sendError(res, err, 500);
  }
});

app.post('/api/mcp/tokens', async (req: Request, res: Response) => {
  try {
    const label = typeof req.body?.label === 'string' ? req.body.label : 'MCP Client';
    const created = await mcpTokenManager.createToken(label);
    res.status(201).json(created);
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.delete('/api/mcp/tokens/:id', async (req: Request, res: Response) => {
  try {
    await mcpTokenManager.revokeToken(String(req.params.id));
    res.json({ deleted: true });
  } catch (err) {
    sendError(res, err, 404);
  }
});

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

app.post('/api/keys/push', async (_req: Request, res: Response) => {
  try {
    const result = await keyManager.pushToVault();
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
    const created = await sandboxManager.createSandbox(
      body as Parameters<typeof sandboxManager.createSandbox>[0]
    );
    res.status(201).json(created);
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.post('/api/sandboxes/reconcile', async (req: Request, res: Response) => {
  try {
    const prune = req.body?.prune === true;
    const report = await sandboxManager.reconcileResources({ prune });
    res.json(report);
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

// Command Execution (accepts commandBase64 to avoid upstream WAF false positives on shell syntax)
app.post('/api/sandboxes/:name/exec', async (req: Request, res: Response) => {
  try {
    const command =
      typeof req.body?.commandBase64 === 'string' && req.body.commandBase64.trim()
        ? decodeBase64Utf8(req.body.commandBase64, 'commandBase64', MAX_COMMAND_BYTES)
        : String(req.body?.command ?? '');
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
    const content =
      typeof req.body?.contentBase64 === 'string'
        ? decodeBase64Utf8(req.body.contentBase64, 'contentBase64', MAX_FILE_BYTES)
        : String(req.body?.content ?? '');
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
    const sandboxName = typeof req.query.sandbox === 'string' ? req.query.sandbox : undefined;
    await sandboxManager.deleteSnapshot(String(req.params.id), sandboxName);
    res.json({ deleted: true });
  } catch (err) {
    sendError(res, err, 400);
  }
});

// Volumes (Modal persistent shared volumes)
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
    const routingKeyId =
      typeof req.body?.routingKeyId === 'string' && req.body.routingKeyId
        ? req.body.routingKeyId
        : undefined;
    const volume = await sandboxManager.createVolume(name, routingKeyId);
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
