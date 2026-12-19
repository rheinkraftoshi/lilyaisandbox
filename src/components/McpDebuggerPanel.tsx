import React, { useMemo, useState } from 'react';
import { Check, Copy, Play, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { McpTraceEntry, SandboxRecord } from '../types';

interface McpDebuggerPanelProps {
  activeSandbox: SandboxRecord | null;
  traces: McpTraceEntry[];
  onAddTrace: (trace: McpTraceEntry) => void;
  onClearTraces: () => void;
  onWorkspaceMutated: () => Promise<void>;
  onNotify: (tone: 'success' | 'error' | 'info', title: string, detail?: string) => void;
  compact?: boolean;
}

type ExportTab = 'claude' | 'cursor' | 'curl' | 'sdk' | 'cli';

const TOOL_PRESETS: Record<string, (sbName: string) => Record<string, unknown>> = {
  sandbox_list: () => ({}),
  sandbox_create: () => ({ name: `mcp-sb-${Math.random().toString(36).slice(2, 5)}`, image: 'node:22' }),
  sandbox_exec: (sbName) => ({ name: sbName, command: 'node hello.mjs || ls -la' }),
  sandbox_read_file: (sbName) => ({ name: sbName, path: 'README.md' }),
  sandbox_write_file: (sbName) => ({
    name: sbName,
    path: 'mcp-note.txt',
    content: 'Written via MCP tools/call\n',
  }),
  sandbox_snapshot: (sbName) => ({ name: sbName, label: 'mcp-checkpoint' }),
};

export function McpDebuggerPanel({
  activeSandbox,
  traces,
  onAddTrace,
  onClearTraces,
  onWorkspaceMutated,
  onNotify,
  compact = false,
}: McpDebuggerPanelProps) {
  const defaultSandboxName = activeSandbox?.name || 'lily-sandbox';
  const [method, setMethod] = useState<'initialize' | 'tools/list' | 'tools/call'>('tools/call');
  const [toolName, setToolName] = useState('sandbox_exec');
  const [argsJson, setArgsJson] = useState(
    JSON.stringify(TOOL_PRESETS.sandbox_exec(defaultSandboxName), null, 2)
  );
  const [sending, setSending] = useState(false);
  const [exportTab, setExportTab] = useState<ExportTab>('claude');
  const [copied, setCopied] = useState<string | null>(null);

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const mcpEndpoint = `${origin}/api/mcp`;

  const handleSelectTool = (nextTool: string) => {
    setToolName(nextTool);
    const factory = TOOL_PRESETS[nextTool];
    if (factory) {
      setArgsJson(JSON.stringify(factory(defaultSandboxName), null, 2));
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    const started = performance.now();
    let params: Record<string, unknown> = {};
    try {
      if (method === 'tools/call') {
        params = { name: toolName, arguments: JSON.parse(argsJson) };
      }
      const res = await api.callMcp(method, params);
      const durationMs = Math.round(performance.now() - started);
      onAddTrace({
        id: `trace-${Date.now()}`,
        method,
        toolName: method === 'tools/call' ? toolName : undefined,
        request: { jsonrpc: '2.0', method, params },
        response: res,
        status: res.error ? 'error' : 'ok',
        durationMs,
        timestamp: new Date().toISOString(),
      });
      await onWorkspaceMutated();
      onNotify('success', `MCP ${method} succeeded`, `${durationMs} ms`);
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
      onNotify('error', `MCP ${method} failed`, msg);
    } finally {
      setSending(false);
    }
  };

  const exportSnippets = useMemo<Record<ExportTab, { label: string; code: string }>>(() => {
    const sbName = activeSandbox?.name || 'lily-sandbox';
    const sbImage = activeSandbox?.image || 'node:22';
    const cpus = activeSandbox?.cpus || 2;
    const mem = activeSandbox?.memoryMib || 512;

    return {
      claude: {
        label: 'Claude Desktop',
        code: JSON.stringify(
          {
            mcpServers: {
              lilyaisandbox: {
                url: mcpEndpoint,
                transport: 'http',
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
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/call",
    "params": {
      "name": "sandbox_exec",
      "arguments": {
        "name": "${sbName}",
        "command": "node hello.mjs"
      }
    }
  }'`,
      },
      sdk: {
        label: 'TypeScript SDK',
        code: `import { Sandbox } from "microsandbox";

const sandbox = await Sandbox.builder("${sbName}")
  .image("${sbImage}")
  .cpus(${cpus})
  .memory(${mem})
  .create();

const output = await sandbox.exec("node", ["hello.mjs"]);
console.log(output.stdoutText());`,
      },
      cli: {
        label: 'CLI',
        code: `msb run ${sbImage} --name ${sbName} --cpus ${cpus} --memory ${mem}`,
      },
    };
  }, [activeSandbox, mcpEndpoint]);

  const handleCopy = (key: string, value: string) => {
    navigator.clipboard.writeText(value);
    setCopied(key);
    onNotify('info', 'Copied to clipboard');
    setTimeout(() => setCopied(null), 1500);
  };

  return (
    <div className={compact ? 'space-y-5 p-4' : 'space-y-6'}>
      {!compact && (
        <div className="border-b border-[#1e293b] pb-4">
          <h2 className="text-lg font-semibold text-[#f1f5f9]">
            MCP Debugger &amp; Client Configuration
          </h2>
          <p className="mt-1 text-xs text-[#94a3b8]">
            Dispatch live JSON-RPC calls to <code className="text-[#cbd5e1]">{mcpEndpoint}</code> and inspect round-trip payloads alongside sandbox mutations.
          </p>
        </div>
      )}

      <div className={compact ? 'space-y-5' : 'grid grid-cols-1 gap-6 xl:grid-cols-12'}>
        {/* Request Builder + Trace Log */}
        <div className={compact ? 'space-y-4' : 'space-y-5 xl:col-span-7'}>
          <form
            onSubmit={handleSend}
            className="space-y-4 rounded-lg border border-[#1e293b] bg-[#0f172a] p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#f1f5f9]">
                JSON-RPC Request Builder
              </span>
              <div className="flex items-center gap-1 rounded-md border border-[#1e293b] bg-[#090d16] p-0.5">
                {(['initialize', 'tools/list', 'tools/call'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMethod(m)}
                    className={`rounded px-2.5 py-1 font-mono text-xs transition-colors whitespace-nowrap shrink-0 ${
                      method === m
                        ? 'bg-[#1e293b] text-[#f1f5f9]'
                        : 'text-[#94a3b8] hover:text-[#f1f5f9]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            {method === 'tools/call' && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div className="sm:col-span-5">
                  <label className="mb-1 block text-xs font-medium text-[#94a3b8]">
                    Tool Name
                  </label>
                  <select
                    value={toolName}
                    onChange={(e) => handleSelectTool(e.target.value)}
                    className="w-full rounded-md border border-[#293548] bg-[#090d16] px-2.5 py-2 font-mono text-xs text-[#f1f5f9] focus:border-[#8b5cf6] focus:outline-none"
                  >
                    {Object.keys(TOOL_PRESETS).map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-7">
                  <label className="mb-1 block text-xs font-medium text-[#94a3b8]">
                    Arguments (JSON)
                  </label>
                  <textarea
                    rows={4}
                    value={argsJson}
                    onChange={(e) => setArgsJson(e.target.value)}
                    className="w-full rounded-md border border-[#293548] bg-[#090d16] p-2.5 font-mono text-xs text-[#f1f5f9] focus:border-[#8b5cf6] focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              <span className="font-mono text-xs text-[#64748b]">
                Target: POST /api/mcp
              </span>
              <button
                type="submit"
                disabled={sending}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#8b5cf6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7c3aed] whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {sending ? 'Sending...' : 'Execute RPC'}
              </button>
            </div>
          </form>

          {/* Trace Log */}
          <div className="rounded-lg border border-[#1e293b] bg-[#0f172a] p-4">
            <div className="mb-3 flex items-center justify-between border-b border-[#1e293b] pb-2.5">
              <span className="text-xs font-semibold text-[#f1f5f9]">
                Invocation Trace ({traces.length})
              </span>
              {traces.length > 0 && (
                <button
                  type="button"
                  onClick={onClearTraces}
                  className="inline-flex items-center gap-1 text-xs text-[#94a3b8] hover:text-[#f1f5f9]"
                >
                  <Trash2 className="h-3 w-3" />
                  Clear
                </button>
              )}
            </div>

            {traces.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#64748b]">
                No MCP calls traced in this session yet. Execute an RPC request above to inspect payloads.
              </div>
            ) : (
              <div className="max-h-96 space-y-3 overflow-y-auto">
                {traces.map((trace) => (
                  <div
                    key={trace.id}
                    className="rounded-md border border-[#1e293b] bg-[#090d16] p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1e293b] pb-2">
                      <div className="flex items-center gap-2 font-mono text-xs">
                        <span className="font-semibold text-[#f1f5f9]">
                          {trace.method}
                        </span>
                        {trace.toolName && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[#8b5cf6]">{trace.toolName}</span>
                          </>
                        )}
                      </div>
                      <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
                        <span
                          className={
                            trace.status === 'ok' ? 'text-emerald-400' : 'text-red-400'
                          }
                        >
                          {trace.status === 'ok' ? 'OK' : 'ERROR'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#94a3b8]">{trace.durationMs} ms</span>
                      </div>
                    </div>
                    <pre className="mt-2 max-h-48 overflow-auto font-mono text-xs leading-relaxed text-[#cbd5e1]">
                      {JSON.stringify(trace.response, null, 2)}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Client Config Export */}
        <div className={compact ? '' : 'xl:col-span-5'}>
          <div className="rounded-lg border border-[#1e293b] bg-[#0f172a] p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-xs font-semibold text-[#f1f5f9]">
                Client Config &amp; SDK Export
              </h3>
              <button
                type="button"
                onClick={() => handleCopy(exportTab, exportSnippets[exportTab].code)}
                className="inline-flex items-center gap-1.5 rounded border border-[#293548] bg-[#131b2e] px-2.5 py-1 text-xs font-medium text-[#f1f5f9] hover:bg-[#1e293b]"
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

            <div className="mb-3 flex flex-wrap gap-1 rounded-md border border-[#1e293b] bg-[#090d16] p-1">
              {(Object.keys(exportSnippets) as ExportTab[]).map((tabKey) => (
                <button
                  key={tabKey}
                  type="button"
                  onClick={() => setExportTab(tabKey)}
                  className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    exportTab === tabKey
                      ? 'bg-[#1e293b] text-[#f1f5f9]'
                      : 'text-[#94a3b8] hover:text-[#f1f5f9]'
                  }`}
                >
                  {exportSnippets[tabKey].label}
                </button>
              ))}
            </div>

            <pre className="overflow-x-auto rounded-md border border-[#1e293b] bg-[#090d16] p-3.5 font-mono text-xs leading-relaxed text-[#e2e8f0]">
              {exportSnippets[exportTab].code}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
