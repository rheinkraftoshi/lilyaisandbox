import React, { useEffect, useState } from 'react';
import { FolderOpen, Play } from 'lucide-react';
import { api } from '../api';
import type { SandboxRecord } from '../types';

interface SandboxRunnerProps {
  sandbox: SandboxRecord;
  onRefreshSandbox: () => Promise<void>;
  onOpenFiles: () => void;
  onNotify: (tone: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}

const QUICK_COMMANDS = [
  'node hello.mjs',
  'ls -la',
  'env | sort',
  'echo $DEMO_TOKEN',
];

export function SandboxRunner({
  sandbox,
  onRefreshSandbox,
  onOpenFiles,
  onNotify,
}: SandboxRunnerProps) {
  const [commandInput, setCommandInput] = useState('node hello.mjs');
  const [executing, setExecuting] = useState(false);
  const [historyIdx, setHistoryIdx] = useState(-1);

  useEffect(() => {
    setHistoryIdx(-1);
    setCommandInput(sandbox.execHistory[0]?.command || 'ls -la');
  }, [sandbox.name]);

  const runCommand = async (override?: string) => {
    const cmd = (override ?? commandInput).trim();
    if (!cmd) return;
    if (sandbox.status !== 'running') {
      onNotify('error', 'Sandbox is stopped', 'Start the sandbox from the top bar before running commands.');
      return;
    }
    setExecuting(true);
    try {
      const res = await api.execCommand(sandbox.name, cmd);
      setHistoryIdx(-1);
      await onRefreshSandbox();
      if (res.result.exitCode !== 0) {
        onNotify('error', `Exited with code ${res.result.exitCode}`, cmd);
      }
    } catch (err) {
      onNotify(
        'error',
        'Execution failed',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setExecuting(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      void runCommand();
      return;
    }
    const history = sandbox.execHistory;
    if (e.key === 'ArrowUp' && history.length > 0) {
      e.preventDefault();
      const next = Math.min(history.length - 1, historyIdx + 1);
      setHistoryIdx(next);
      setCommandInput(history[next].command);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setCommandInput('');
      } else {
        const next = historyIdx - 1;
        setHistoryIdx(next);
        setCommandInput(history[next].command);
      }
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-5 px-4 py-6 sm:gap-6 sm:px-6 sm:py-8">
      {/* Sandbox Summary + Single Files Drawer Trigger */}
      <div className="flex flex-col gap-4 border-b border-[#1e293b] pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold tracking-tight text-[#f1f5f9]">
            {sandbox.name}
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs text-[#94a3b8] tabular-nums">
            <span>{sandbox.image}</span>
            <span aria-hidden="true">·</span>
            <span>
              {sandbox.cpus} vCPU · {sandbox.memoryMib} MiB
            </span>
            <span aria-hidden="true">·</span>
            <span
              className={
                sandbox.status === 'running'
                  ? 'font-medium text-emerald-400'
                  : 'font-medium text-amber-400'
              }
            >
              {sandbox.status === 'running' ? 'Running' : 'Stopped'}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {sandbox.execCount} {sandbox.execCount === 1 ? 'run' : 'runs'}
            </span>
            {sandbox.parentSandbox && (
              <>
                <span aria-hidden="true">·</span>
                <span>forked from {sandbox.parentSandbox}</span>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenFiles}
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-[#293548] bg-[#0f172a] px-4 text-xs font-medium text-[#f1f5f9] hover:bg-[#1e293b] whitespace-nowrap shrink-0 sm:h-9 sm:w-auto"
        >
          <FolderOpen className="h-3.5 w-3.5 text-[#8b5cf6]" />
          Files
        </button>
      </div>

      {/* Command Prompt Bar */}
      <div className="rounded-xl border border-[#1e293b] bg-[#0f172a] p-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runCommand();
          }}
          className="flex flex-col gap-2.5 sm:flex-row sm:items-center"
        >
          <div className="flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-lg border border-[#293548] bg-[#090d16] px-3.5 focus-within:border-[#8b5cf6]">
            <span className="font-mono text-xs font-semibold text-[#8b5cf6]">$</span>
            <input
              type="text"
              value={commandInput}
              onChange={(e) => setCommandInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                sandbox.status === 'running'
                  ? 'Enter command to run in /workspace...'
                  : 'Sandbox stopped — click Start in top bar to run commands'
              }
              className="h-full w-full min-w-0 bg-transparent font-mono text-sm text-[#f1f5f9] placeholder-[#64748b] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={executing || sandbox.status !== 'running'}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#8b5cf6] px-5 text-xs font-semibold text-white hover:bg-[#7c3aed] whitespace-nowrap shrink-0 disabled:opacity-40 sm:w-auto"
          >
            <Play className="h-3.5 w-3.5" />
            {executing ? 'Running...' : 'Run'}
          </button>
        </form>

        <div className="mt-3.5 border-t border-[#1e293b] pt-3">
          <div className="mb-2 text-xs text-[#64748b]">Quick commands</div>
          <div className="flex flex-wrap gap-2">
            {QUICK_COMMANDS.map((cmd) => (
              <button
                key={cmd}
                type="button"
                onClick={() => {
                  setCommandInput(cmd);
                  void runCommand(cmd);
                }}
                disabled={executing || sandbox.status !== 'running'}
                className="inline-flex h-8 items-center rounded-md border border-[#1e293b] bg-[#090d16] px-3 font-mono text-xs text-[#cbd5e1] hover:border-[#293548] hover:text-white whitespace-nowrap shrink-0 disabled:opacity-40"
              >
                {cmd}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Terminal Execution Output Stream */}
      <div className="space-y-3">
        {sandbox.execHistory.length === 0 ? (
          <div className="rounded-xl border border-[#1e293b] bg-[#0f172a] px-6 py-12 text-center">
            <div className="text-sm font-medium text-[#cbd5e1]">
              Ready to run commands in {sandbox.name}
            </div>
            <p className="mt-1.5 text-xs text-[#64748b]">
              Run a shell command above or open <span className="text-[#cbd5e1]">Files</span> to edit workspace scripts.
            </p>
          </div>
        ) : (
          sandbox.execHistory.map((item) => (
            <div
              key={item.id}
              className="min-w-0 rounded-xl border border-[#1e293b] bg-[#0f172a] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#1e293b] pb-2.5">
                <code className="min-w-0 break-all text-xs font-medium text-[#f1f5f9]">
                  $ {item.command}
                </code>
                <div className="flex items-center gap-2 font-mono text-xs text-[#94a3b8] tabular-nums">
                  <span
                    className={
                      item.exitCode === 0 ? 'text-emerald-400' : 'text-red-400'
                    }
                  >
                    exit {item.exitCode}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{item.durationMs} ms</span>
                  <span aria-hidden="true">·</span>
                  <span>{new Date(item.timestamp).toLocaleTimeString()}</span>
                </div>
              </div>

              {item.stdout && (
                <pre className="mt-3 overflow-x-auto whitespace-pre-wrap font-mono text-xs leading-relaxed text-[#e2e8f0]">
                  {item.stdout}
                </pre>
              )}
              {item.stderr && (
                <pre className="mt-2.5 overflow-x-auto whitespace-pre-wrap font-mono text-xs leading-relaxed text-red-300">
                  {item.stderr}
                </pre>
              )}
              {!item.stdout && !item.stderr && (
                <div className="mt-2.5 font-mono text-xs text-[#64748b]">
                  (completed with no output)
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
