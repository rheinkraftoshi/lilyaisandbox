import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Copy, KeyRound, Play, RefreshCw, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { McpTokenRecord, McpTraceEntry, SandboxRecord } from '../types';

interface McpDebuggerPanelProps {
  activeSandbox: SandboxRecord | null;
  traces: McpTraceEntry[];
  onAddTrace: (trace: McpTraceEntry) => void;
  onClearTraces: () => void;
  onWorkspaceMutated: () => Promise<void>;
  onNotify: (tone: 'success' | 'error' | 'info', title: string, detail?: string) => void;
  compact?: boolean;
}

interface McpToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

interface McpToolSchema {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties?: Record<string, { type?: string; description?: string; enum?: unknown[] }>;
    required?: string[];
  };
  annotations?: McpToolAnnotations;
}

type ExportTab = 'claude' | 'cursor' | 'curl' | 'ts';
type MobileTab = 'request' | 'trace' | 'config';

const EXPORT_SHORT_LABELS: Record<ExportTab, string> = {
  claude: 'Claude',
  cursor: 'Cursor',
  curl: 'cURL',
  ts: 'TS',
};

function buildExampleArgs(tool: McpToolSchema | undefined, sandbox: SandboxRecord | null): Record<string, unknown> {
  if (!tool?.inputSchema?.properties) return {};
  const sbName = sandbox?.name || 'my-sandbox';
  const defaultCmd = sandbox?.defaultCommand || 'ls -la';
  const required = new Set(tool.inputSchema.required ?? []);
  const out: Record<string, unknown> = {};

  for (const [key, prop] of Object.entries(tool.inputSchema.properties)) {
    // Always populate required fields plus a few helpful common fields.
    const include =
      required.has(key) ||
      (tool.name === 'sandbox_create' && (key === 'image' || key === 'cpus')) ||
      (tool.name === 'sandbox_update_config' && (key === 'cpus' || key === 'allowedHosts')) ||
      (tool.name === 'sandbox_exec' && key === 'timeoutMs') ||
      (tool.name === 'sandbox_list_files' && key === 'dir') ||
      (tool.name === 'sandbox_snapshot' && key === 'label') ||
      (tool.name === 'sandbox_snapshot_list' && key === 'sandbox');

    if (!include) continue;

    if (key === 'name') {
      out[key] = tool.name === 'sandbox_create'
        ? `mcp-sb-${Math.random().toString(36).slice(2, 5)}`
        : tool.name === 'volume_create' || tool.name === 'volume_delete'
          ? 'mcp-data'
          : sbName;
    } else if (key === 'sourceName' || key === 'sandbox') {
      out[key] = sbName;
    } else if (key === 'targetName') {
      out[key] = `${sbName}-fork`;
    } else if (key === 'command') {
      out[key] = defaultCmd;
    } else if (key === 'image') {
      out[key] = 'node:22';
    } else if (key === 'cpus') {
      out[key] = sandbox?.cpus ?? 2;
    } else if (key === 'timeoutMs') {
      out[key] = 10000;
    } else if (key === 'dir') {
      out[key] = '';
    } else if (key === 'path') {
      out[key] = tool.name === 'sandbox_mkdir' ? 'src' : 'README.md';
    } else if (key === 'content') {
      out[key] = 'Written via MCP tools/call\n';
    } else if (key === 'label') {
      out[key] = 'mcp-checkpoint';
    } else if (key === 'snapshotId') {
      out[key] = 'snap-id';
    } else if (key === 'allowedHosts') {
      out[key] = sandbox?.allowedHosts ?? [];
    } else if (prop?.type === 'number') {
      out[key] = 1;
    } else if (prop?.type === 'array') {
      out[key] = [];
    } else if (prop?.type === 'object') {
      out[key] = {};
    } else if (prop?.type === 'boolean') {
      out[key] = false;
    } else if (Array.isArray(prop?.enum) && prop.enum.length > 0) {
      out[key] = prop.enum[0];
    } else {
      out[key] = '';
    }
  }
  return out;
}

export function McpDebuggerPanel({
  activeSandbox,
  traces,
  onAddTrace,
  onClearTraces,
  onWorkspaceMutated,
  onNotify,
  compact = false,
}: McpDebuggerPanelProps) {
  const [tools, setTools] = useState<McpToolSchema[]>([]);
  const [toolsLoading, setToolsLoading] = useState(true);
  const [toolsError, setToolsError] = useState<string | null>(null);
  const [method, setMethod] = useState<'initialize' | 'tools/list' | 'tools/call'>('tools/call');
  const [toolName, setToolName] = useState('');
  const [argsJson, setArgsJson] = useState('{}');
  const [sending, setSending] = useState(false);
  const [exportTab, setExportTab] = useState<ExportTab>('claude');
  const [mobileTab, setMobileTab] = useState<MobileTab>('request');
  const [copied, setCopied] = useState<string | null>(null);
  const [mcpTokens, setMcpTokens] = useState<McpTokenRecord[]>([]);
  const [envKeyConfigured, setEnvKeyConfigured] = useState(false);
  const [newTokenLabel, setNewTokenLabel] = useState('');
  const [creatingToken, setCreatingToken] = useState(false);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);

  const loadTokens = useCallback(async () => {
    try {
      const res = await api.listMcpTokens();
      setMcpTokens(res.tokens);
      setEnvKeyConfigured(res.envKeyConfigured);
    } catch {
      // Ignore quietly if locked/transient
    }
  }, []);

  useEffect(() => {
    void loadTokens();
  }, [loadTokens]);

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingToken(true);
    try {
      const res = await api.createMcpToken(newTokenLabel.trim() || 'MCP Client');
      setNewTokenLabel('');
      setRevealedSecret(res.secret);
      await loadTokens();
      onNotify('success', 'MCP token created', 'Copy it now — it will not be shown again.');
    } catch (err) {
      onNotify('error', 'Failed to create token', err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingToken(false);
    }
  };

  const handleRevokeToken = async (token: McpTokenRecord) => {
    try {
      await api.revokeMcpToken(token.id);
      await loadTokens();
      onNotify('info', 'MCP token revoked', token.label);
    } catch (err) {
      onNotify('error', 'Failed to revoke token', err instanceof Error ? err.message : String(err));
    }
  };

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const mcpEndpoint = `${origin}/api/mcp`;

  const selectedTool = useMemo(
    () => tools.find((t) => t.name === toolName),
    [tools, toolName]
  );

  const loadTools = useCallback(async () => {
    setToolsLoading(true);
    setToolsError(null);
    try {
      const res = await api.callMcp('tools/list');
      const result = res.result as { tools?: McpToolSchema[] } | undefined;
      const list = Array.isArray(result?.tools) ? result.tools : [];
      setTools(list);
      setToolName((prev) => {
        const chosenName =
          prev && list.some((t) => t.name === prev)
            ? prev
            : list.some((t) => t.name === 'sandbox_exec')
              ? 'sandbox_exec'
              : list[0]?.name ?? '';
        const chosen = list.find((t) => t.name === chosenName);
        if (chosen && !prev) {
          setArgsJson(JSON.stringify(buildExampleArgs(chosen, activeSandbox), null, 2));
        }
        return chosenName;
      });
    } catch (err) {
      setToolsError(err instanceof Error ? err.message : String(err));
    } finally {
      setToolsLoading(false);
    }
  }, [activeSandbox]);

  useEffect(() => {
    void loadTools();
    // Fetch live registry from /api/mcp once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSelectTool = (nextTool: string) => {
    setToolName(nextTool);
    const schema = tools.find((t) => t.name === nextTool);
    setArgsJson(JSON.stringify(buildExampleArgs(schema, activeSandbox), null, 2));
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    const started = performance.now();
    let params: Record<string, unknown> = {};
    try {
      if (method === 'tools/call') {
        if (!toolName) {
          throw new Error('Select a tool from the live MCP registry first.');
        }
        params = { name: toolName, arguments: JSON.parse(argsJson) };
      }
      const res = await api.callMcp(method, params);
      const durationMs = Math.round(performance.now() - started);
      const isToolError = Boolean(
        res.error ||
          (res.result &&
            typeof res.result === 'object' &&
            (res.result as { isError?: boolean }).isError)
      );
      if (method === 'tools/list' && !isToolError) {
        const result = res.result as { tools?: McpToolSchema[] } | undefined;
        if (Array.isArray(result?.tools)) {
          setTools(result.tools);
        }
      }
      onAddTrace({
        id: `trace-${Date.now()}`,
        method,
        toolName: method === 'tools/call' ? toolName : undefined,
        request: { jsonrpc: '2.0', method, params },
        response: res,
        status: isToolError ? 'error' : 'ok',
        durationMs,
        timestamp: new Date().toISOString(),
      });
      await onWorkspaceMutated();
      setMobileTab('trace');
      onNotify(
        isToolError ? 'error' : 'success',
        isToolError ? `MCP ${method} returned error` : `MCP ${method} succeeded`,
        `${durationMs} ms`
      );
    } catch (err) {
      const durationMs = Math.round(performance.now() - started);
      const msg = err instanceof Error ? err.message : String(err);
      onAddTrace({
        id: `trace-${Date.now()}`,
        method,
        toolName: method === 'tools/call' ? toolName : undefined,
        request: { jsonrpc: '2.0', method, params },
        response: { error: msg },
        status: 'error',
        durationMs,
        timestamp: new Date().toISOString(),
      });
      setMobileTab('trace');
      onNotify('error', `MCP ${method} failed`, msg);
    } finally {
      setSending(false);
    }
  };

  const exportSnippets = useMemo<Record<ExportTab, { label: string; code: string }>>(() => {
    const sbName = activeSandbox?.name || 'my-sandbox';
    const sbCmd = activeSandbox?.defaultCommand || 'ls -la';
    const tokenHint = revealedSecret || '<mcp-api-token>';

    return {
      claude: {
        label: 'Claude Desktop',
        code: JSON.stringify(
          {
            mcpServers: {
              lilyaisandbox: {
                url: mcpEndpoint,
                transport: 'http',
                headers: {
                  Authorization: `Bearer ${tokenHint}`,
                },
              },
            },
          },
          null,
          2
        ),
      },
      cursor: {
        label: 'Cursor (.cursor/mcp.json)',
        code: JSON.stringify(
          {
            mcpServers: {
              lilyaisandbox: {
                type: 'http',
                url: mcpEndpoint,
                headers: {
                  Authorization: `Bearer ${tokenHint}`,
                },
              },
            },
          },
          null,
          2
        ),
      },
      curl: {
        label: 'HTTP JSON-RPC',
        code: `curl -X POST ${mcpEndpoint} \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${tokenHint}" \\
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/call",
    "params": {
      "name": "sandbox_exec",
      "arguments": {
        "name": "${sbName}",
        "command": ${JSON.stringify(sbCmd)}
      }
    }
  }'`,
      },
      ts: {
        label: 'TypeScript (fetch JSON-RPC)',
        code: `const res = await fetch("${mcpEndpoint}", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: \`Bearer \${process.env.MCP_API_KEY}\`,
  },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: {
      name: "sandbox_exec",
      arguments: { name: "${sbName}", command: ${JSON.stringify(sbCmd)} },
    },
  }),
});
console.log(await res.json());`,
      },
    };
  }, [activeSandbox, mcpEndpoint, revealedSecret]);

  const handleCopy = (key: string, value: string) => {
    navigator.clipboard.writeText(value);
    setCopied(key);
    onNotify('info', 'Copied to clipboard');
    setTimeout(() => setCopied(null), 1500);
  };

  return (
    <div
      className={
        compact
          ? 'space-y-6 p-4'
          : 'mx-auto w-full max-w-6xl px-4 pt-6 pb-12 sm:px-6 sm:pt-8'
      }
    >
      {!compact && (
        <header>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-[#71717a]">
                <span>MCP</span>
                <span aria-hidden="true">/</span>
                <span className="font-mono text-[#a1a1aa]">
                  JSON-RPC 2.0{tools.length > 0 ? ` · ${tools.length} tools` : ''}
                </span>
              </div>
              <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#f4f4f5] sm:text-3xl">
                MCP Server
              </h1>
              <p className="mt-1.5 break-all font-mono text-xs text-[#a1a1aa]">
                {mcpEndpoint}
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleCopy('endpoint', mcpEndpoint)}
              className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-white/[0.12] bg-transparent px-4 text-xs font-medium text-[#f4f4f5] transition-colors hover:bg-[#181b23] whitespace-nowrap sm:h-9"
            >
              {copied === 'endpoint' ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  Endpoint Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy Endpoint
                </>
              )}
            </button>
          </div>

          {/* Mobile Underline Tabs (< xl) */}
          <div
            role="tablist"
            aria-label="MCP sections"
            className="mt-7 flex items-center gap-6 border-b border-white/[0.08] xl:hidden"
          >
            {(
              [
                { id: 'request', label: 'Request' },
                { id: 'trace', label: traces.length > 0 ? `Trace (${traces.length})` : 'Trace' },
                { id: 'config', label: 'Config' },
              ] as const
            ).map((tab) => {
              const active = mobileTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setMobileTab(tab.id)}
                  className={`relative inline-flex h-10 items-center text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'text-[#f4f4f5]'
                      : 'text-[#71717a] hover:text-[#f4f4f5]'
                  }`}
                >
                  {tab.label}
                  {active && (
                    <span className="absolute right-0 -bottom-px left-0 h-[2px] bg-[#f4f4f5]" />
                  )}
                </button>
              );
            })}
          </div>

          {/* Desktop top hairline rule */}
          <div className="mt-7 hidden border-b border-white/[0.08] xl:block" />
        </header>
      )}

      {/* Open 2-Column Split on Desktop, Tabbed on Mobile */}
      <div
        className={
          compact
            ? 'space-y-6'
            : 'mt-7 grid grid-cols-1 gap-8 xl:mt-0 xl:grid-cols-12 xl:gap-0'
        }
      >
        {/* Left Column: Request Builder + Trace Log */}
        <div
          className={
            compact
              ? 'space-y-6'
              : 'min-w-0 xl:col-span-7 xl:border-r xl:border-white/[0.08] xl:pt-7 xl:pr-8'
          }
        >
          {/* Request Builder */}
          <section
            className={
              !compact && mobileTab !== 'request' ? 'hidden xl:block' : 'block'
            }
          >
            <form onSubmit={handleSend} className="space-y-5">
              <div className="flex flex-col gap-3 border-b border-white/[0.08] pb-4 sm:flex-row sm:items-center sm:justify-between">
                <h2 className="text-sm font-semibold text-[#f4f4f5]">
                  JSON-RPC Request
                </h2>
                <div className="flex items-center gap-4">
                  {(['initialize', 'tools/list', 'tools/call'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMethod(m)}
                      className={`relative pb-1 font-mono text-xs transition-colors whitespace-nowrap shrink-0 ${
                        method === m
                          ? 'font-semibold text-[#f4f4f5]'
                          : 'text-[#71717a] hover:text-[#f4f4f5]'
                      }`}
                    >
                      {m}
                      {method === m && (
                        <span className="absolute right-0 -bottom-[17px] left-0 hidden h-[2px] bg-[#f4f4f5] sm:block" />
                      )}
                    </button>
                  ))}
                </div>
              </div>

              {method === 'tools/call' ? (
                <div className="space-y-4">
                  <div>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <label className="block text-xs text-[#a1a1aa]">
                        Tool (live from /api/mcp)
                      </label>
                      <button
                        type="button"
                        onClick={() => void loadTools()}
                        disabled={toolsLoading}
                        className="inline-flex items-center gap-1 text-[11px] text-[#71717a] hover:text-[#f4f4f5] disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3 w-3 ${toolsLoading ? 'animate-spin' : ''}`} />
                        Refresh
                      </button>
                    </div>
                    {toolsError ? (
                      <div className="rounded-lg border border-red-500/30 bg-red-950/20 px-3 py-2 text-xs text-red-300">
                        Failed to load tools from /api/mcp: {toolsError}
                      </div>
                    ) : (
                      <select
                        value={toolName}
                        disabled={toolsLoading || tools.length === 0}
                        onChange={(e) => handleSelectTool(e.target.value)}
                        className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#12141a] px-3 font-mono text-xs text-[#f4f4f5] focus:border-[#f4f4f5] focus:outline-none disabled:opacity-50 sm:h-9"
                      >
                        {tools.length === 0 ? (
                          <option value="">
                            {toolsLoading ? 'Loading tools...' : 'No tools returned'}
                          </option>
                        ) : (
                          tools.map((t) => (
                            <option key={t.name} value={t.name}>
                              {t.name}
                            </option>
                          ))
                        )}
                      </select>
                    )}
                    {selectedTool && (
                      <p className="mt-1.5 text-[11px] leading-relaxed text-[#71717a]">
                        {selectedTool.description}
                        {selectedTool.annotations?.destructiveHint
                          ? ' · destructive'
                          : selectedTool.annotations?.readOnlyHint
                            ? ' · read-only'
                            : ''}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs text-[#a1a1aa]">
                      Arguments (JSON)
                    </label>
                    <textarea
                      rows={6}
                      value={argsJson}
                      onChange={(e) => setArgsJson(e.target.value)}
                      spellCheck={false}
                      className="w-full rounded-lg border border-white/[0.12] bg-[#12141a] p-3.5 font-mono text-xs leading-relaxed text-[#f4f4f5] focus:border-[#f4f4f5] focus:outline-none"
                    />
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[#a1a1aa]">
                  Send a <code className="text-[#f4f4f5]">{method}</code> request with no parameters to inspect server capabilities and available tools.
                </p>
              )}

              <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
                <span className="font-mono text-xs text-[#71717a]">
                  POST /api/mcp
                </span>
                <button
                  type="submit"
                  disabled={sending || (method === 'tools/call' && !toolName)}
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#f4f4f5] px-5 text-xs font-semibold text-[#0a0b0e] transition-colors hover:bg-white whitespace-nowrap shrink-0 disabled:opacity-50 sm:h-9 sm:w-auto"
                >
                  <Play className="h-3.5 w-3.5" />
                  {sending ? 'Sending...' : 'Execute RPC'}
                </button>
              </div>
            </form>
          </section>

          {/* Invocation Trace Log */}
          <section
            className={
              compact
                ? 'border-t border-white/[0.08] pt-6'
                : mobileTab === 'trace'
                  ? 'block xl:mt-10 xl:border-t xl:border-white/[0.08] xl:pt-7'
                  : 'hidden xl:mt-10 xl:block xl:border-t xl:border-white/[0.08] xl:pt-7'
            }
          >
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
              <h2 className="text-sm font-semibold text-[#f4f4f5]">
                Invocation Trace ({traces.length})
              </h2>
              {traces.length > 0 && (
                <button
                  type="button"
                  onClick={onClearTraces}
                  className="inline-flex items-center gap-1.5 text-xs text-[#71717a] transition-colors hover:text-[#f4f4f5]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear
                </button>
              )}
            </div>

            {traces.length === 0 ? (
              <div className="py-12 text-center text-xs text-[#71717a]">
                No MCP calls traced in this session yet. Execute an RPC request to inspect responses.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.08]">
                {traces.map((trace) => (
                  <article key={trace.id} className="py-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="flex items-center gap-2 font-mono text-xs">
                        <span className="font-semibold text-[#f4f4f5]">
                          {trace.method}
                        </span>
                        {trace.toolName && (
                          <>
                            <span aria-hidden="true" className="text-[#52525b]">
                              ·
                            </span>
                            <span className="text-[#a1a1aa]">{trace.toolName}</span>
                          </>
                        )}
                      </div>
                      <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
                        <span
                          className={
                            trace.status === 'ok'
                              ? 'text-emerald-400'
                              : 'text-red-400'
                          }
                        >
                          {trace.status === 'ok' ? 'OK' : 'ERROR'}
                        </span>
                        <span aria-hidden="true" className="text-[#52525b]">
                          ·
                        </span>
                        <span className="text-[#71717a]">{trace.durationMs} ms</span>
                      </div>
                    </div>
                    <pre className="mt-3 max-h-56 overflow-auto rounded-lg border border-white/[0.06] bg-[#12141a] p-3.5 font-mono text-xs leading-relaxed text-[#e4e4e7]">
                      {JSON.stringify(trace.response, null, 2)}
                    </pre>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Client Config */}
        <section
          className={
            compact
              ? 'border-t border-white/[0.08] pt-6'
              : mobileTab === 'config'
                ? 'min-w-0 xl:col-span-5 xl:pt-7 xl:pl-8'
                : 'hidden min-w-0 xl:col-span-5 xl:block xl:pt-7 xl:pl-8'
          }
        >
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-[#f4f4f5]">
              Client Config
            </h2>
            <button
              type="button"
              onClick={() => handleCopy(exportTab, exportSnippets[exportTab].code)}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-white/[0.12] bg-transparent px-3 text-xs font-medium text-[#f4f4f5] transition-colors hover:bg-[#181b23] whitespace-nowrap"
            >
              {copied === exportTab ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy
                </>
              )}
            </button>
          </div>

          <div
            role="tablist"
            aria-label="Export formats"
            className="mt-3 flex items-center gap-5 border-b border-white/[0.08]"
          >
            {(Object.keys(exportSnippets) as ExportTab[]).map((tabKey) => {
              const active = exportTab === tabKey;
              return (
                <button
                  key={tabKey}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setExportTab(tabKey)}
                  className={`relative inline-flex h-9 items-center text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'text-[#f4f4f5]'
                      : 'text-[#71717a] hover:text-[#f4f4f5]'
                  }`}
                >
                  {EXPORT_SHORT_LABELS[tabKey]}
                  {active && (
                    <span className="absolute right-0 -bottom-px left-0 h-[2px] bg-[#f4f4f5]" />
                  )}
                </button>
              );
            })}
          </div>

          <p className="mt-4 text-xs text-[#71717a]">
            {exportSnippets[exportTab].label}
          </p>
          <pre className="mt-2 overflow-x-auto rounded-lg border border-white/[0.08] bg-[#12141a] p-4 font-mono text-xs leading-relaxed text-[#e4e4e7]">
            {exportSnippets[exportTab].code}
          </pre>

          {/* Scoped Revocable MCP API Tokens */}
          <div className="mt-8 border-t border-white/[0.08] pt-6">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="h-3.5 w-3.5 text-[#a1a1aa]" />
                <h3 className="text-sm font-semibold text-[#f4f4f5]">MCP API Tokens</h3>
              </div>
              {envKeyConfigured && (
                <span className="font-mono text-[11px] text-emerald-400">MCP_API_KEY active</span>
              )}
            </div>
            <p className="mt-1 text-xs text-[#71717a]">
              Scoped to <code className="text-[#a1a1aa]">POST /api/mcp</code> only (cannot read keys or manage the vault). Only SHA-256 digests are persisted.
            </p>

            <form onSubmit={handleCreateToken} className="mt-3 flex items-center gap-2">
              <input
                type="text"
                value={newTokenLabel}
                onChange={(e) => setNewTokenLabel(e.target.value)}
                placeholder="Label (e.g. Claude Desktop)"
                className="h-9 min-w-0 flex-1 rounded-lg border border-white/[0.12] bg-[#12141a] px-3 text-xs text-[#f4f4f5] placeholder-[#71717a] focus:border-[#f4f4f5] focus:outline-none"
              />
              <button
                type="submit"
                disabled={creatingToken}
                className="h-9 shrink-0 rounded-lg bg-[#f4f4f5] px-3.5 text-xs font-semibold text-[#0a0b0e] hover:bg-white whitespace-nowrap disabled:opacity-50"
              >
                {creatingToken ? 'Creating...' : 'Create'}
              </button>
            </form>

            {revealedSecret && (
              <div className="mt-3 rounded-lg border border-emerald-500/30 bg-emerald-950/20 p-3">
                <div className="flex items-center justify-between gap-2 text-xs text-emerald-300">
                  <span className="font-medium">Copy your new token now (shown once)</span>
                  <button
                    type="button"
                    onClick={() => setRevealedSecret(null)}
                    className="text-[11px] text-emerald-200/80 hover:text-white"
                  >
                    Dismiss
                  </button>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <code className="min-w-0 flex-1 break-all rounded bg-black/40 px-2.5 py-1.5 font-mono text-[11px] text-[#f4f4f5]">
                    {revealedSecret}
                  </code>
                  <button
                    type="button"
                    onClick={() => handleCopy('new-token', revealedSecret)}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded border border-white/[0.12] px-2.5 text-xs text-[#f4f4f5] hover:bg-[#181b23]"
                  >
                    {copied === 'new-token' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    Copy
                  </button>
                </div>
              </div>
            )}

            {mcpTokens.length === 0 ? (
              <p className="mt-4 text-xs text-[#71717a]">
                No custom MCP tokens created yet.
              </p>
            ) : (
              <div className="mt-4 divide-y divide-white/[0.08] border-t border-b border-white/[0.08]">
                {mcpTokens.map((tok) => (
                  <div key={tok.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-[#f4f4f5]">
                        {tok.label}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 font-mono text-[11px] text-[#71717a] tabular-nums">
                        <span>{tok.prefix}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {tok.lastUsedAt
                            ? `Used ${new Date(tok.lastUsedAt).toLocaleDateString()}`
                            : 'Unused'}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRevokeToken(tok)}
                      aria-label={`Revoke token ${tok.label}`}
                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-white/[0.08] px-2.5 text-[11px] text-[#a1a1aa] hover:border-red-500/30 hover:bg-red-950/30 hover:text-red-400"
                    >
                      <Trash2 className="h-3 w-3" />
                      Revoke
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
