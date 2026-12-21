import React, { useEffect, useState } from 'react';
import { CornerDownLeft, Play, Square } from 'lucide-react';
import { api } from '../api';
import { WorkspaceFilesPanel } from './WorkspaceFilesPanel';
import type { ConfirmState, SandboxRecord } from '../types';

interface PlaygroundViewProps {
  sandbox: SandboxRecord;
  onRefreshSandbox: () => Promise<void>;
  onToggleStatus: () => Promise<void>;
  onNotify: (tone: 'success' | 'error' | 'info', title: string, detail?: string) => void;
  onConfirm: (state: ConfirmState) => void;
}

const BASE_QUICK_COMMANDS = ['ls -la', 'env | sort', 'uname -a'];

export function PlaygroundView({
  sandbox,
  onRefreshSandbox,
  onToggleStatus,
  onNotify,
  onConfirm,
}: PlaygroundViewProps) {
  const defaultCommand = sandbox.defaultCommand || 'ls -la';
  const quickCommands = Array.from(
    new Set([defaultCommand, ...BASE_QUICK_COMMANDS])
  );
  const [commandInput, setCommandInput] = useState(
    sandbox.execHistory[0]?.command || defaultCommand
  );
  const [executing, setExecuting] = useState(false);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [mobilePane, setMobilePane] = useState<'terminal' | 'files'>('terminal');

  useEffect(() => {
    setHistoryIdx(-1);
    setCommandInput(sandbox.execHistory[0]?.command || sandbox.defaultCommand || 'ls -la');
  }, [sandbox.name, sandbox.defaultCommand]);

  const runCommand = async (override?: string) => {
    const cmd = (override ?? commandInput).trim();
    if (!cmd) return;
    if (sandbox.status !== 'running') {
      onNotify(
        'error',
        sandbox.status === 'error' ? 'Sandbox is in error state' : 'Sandbox is stopped',
        sandbox.statusMessage || 'Ensure the sandbox is running before executing commands.'
      );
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
    <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 pt-6 pb-8 sm:px-6 sm:pt-7 lg:h-[calc(100dvh-3.5rem)] lg:overflow-hidden lg:pb-0">
      {/* Open Hero Header */}
      <header className="shrink-0">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-[#71717a]">
              <span>Playground</span>
              <span aria-hidden="true">/</span>
              <span
                className={
                  sandbox.status === 'running'
                    ? 'font-medium text-emerald-400'
                    : sandbox.status === 'error'
                      ? 'font-medium text-red-400'
                      : 'font-medium text-amber-400'
                }
              >
                {sandbox.status === 'running'
                  ? 'Running'
                  : sandbox.status === 'error'
                    ? 'Error'
                    : 'Stopped'}
              </span>
            </div>
            <h1 className="mt-1 truncate font-mono text-2xl font-bold tracking-tight text-[#f4f4f5] sm:text-3xl">
              {sandbox.name}
            </h1>
            <p className="mt-1 font-mono text-xs text-[#a1a1aa] tabular-nums">
              {sandbox.image}
              <span className="mx-2 text-[#52525b]" aria-hidden="true">
                ·
              </span>
              {sandbox.workdir}
              <span className="mx-2 text-[#52525b]" aria-hidden="true">
                ·
              </span>
              {sandbox.execCount} {sandbox.execCount === 1 ? 'run' : 'runs'}
            </p>
            {sandbox.statusMessage && (
              <p className="mt-1.5 text-xs text-red-400">{sandbox.statusMessage}</p>
            )}
          </div>

          {sandbox.capabilities.startStop && (
            <button
              type="button"
              onClick={() => void onToggleStatus()}
              className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-white/[0.12] bg-transparent px-4 text-xs font-medium text-[#f4f4f5] transition-colors hover:bg-[#181b23] whitespace-nowrap sm:h-9"
            >
              {sandbox.status === 'running' ? (
                <>
                  <Square className="h-3.5 w-3.5 text-amber-400" />
                  Stop Sandbox
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 text-emerald-400" />
                  Start Sandbox
                </>
              )}
            </button>
          )}
        </div>

        {/* Mobile Underline Tab Bar (< lg) */}
        <div
          role="tablist"
          aria-label="Playground panes"
          className="mt-6 flex items-center gap-6 border-b border-white/[0.08] lg:hidden"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobilePane === 'terminal'}
            onClick={() => setMobilePane('terminal')}
            className={`relative inline-flex h-10 items-center text-sm font-medium transition-colors whitespace-nowrap ${
              mobilePane === 'terminal'
                ? 'text-[#f4f4f5]'
                : 'text-[#71717a] hover:text-[#f4f4f5]'
            }`}
          >
            Terminal
            {mobilePane === 'terminal' && (
              <span className="absolute right-0 -bottom-px left-0 h-[2px] bg-[#f4f4f5]" />
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobilePane === 'files'}
            onClick={() => setMobilePane('files')}
            className={`relative inline-flex h-10 items-center text-sm font-medium transition-colors whitespace-nowrap ${
              mobilePane === 'files'
                ? 'text-[#f4f4f5]'
                : 'text-[#71717a] hover:text-[#f4f4f5]'
            }`}
          >
            Files
            {mobilePane === 'files' && (
              <span className="absolute right-0 -bottom-px left-0 h-[2px] bg-[#f4f4f5]" />
            )}
          </button>
        </div>

        {/* Desktop top hairline rule */}
        <div className="mt-6 hidden border-b border-white/[0.08] lg:block" />
      </header>

      {/* Open Split Workspace (hairline divider on desktop, zero card soup) */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-12">
        {/* Left: Command Terminal & Output Log */}
        <section
          className={`flex min-h-0 flex-col pt-6 lg:col-span-7 lg:border-r lg:border-white/[0.08] lg:pr-7 lg:pb-6 ${
            mobilePane === 'terminal' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {/* Command Prompt Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runCommand();
            }}
            className="flex shrink-0 flex-col gap-2.5 sm:flex-row sm:items-center"
          >
            <div className="flex h-11 w-full min-w-0 items-center gap-2.5 rounded-lg border border-white/[0.12] bg-[#12141a] px-3.5 focus-within:border-[#f4f4f5] sm:h-10 sm:flex-1">
              <span className="font-mono text-xs font-semibold text-[#71717a]">$</span>
              <input
                type="text"
                value={commandInput}
                onChange={(e) => setCommandInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={
                  sandbox.status === 'running'
                    ? 'Enter shell command...'
                    : sandbox.status === 'error'
                      ? 'Sandbox is in error state'
                      : 'Start sandbox to run commands'
                }
                className="h-full w-full min-w-0 bg-transparent font-mono text-sm text-[#f4f4f5] placeholder-[#71717a] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={executing || sandbox.status !== 'running'}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#f4f4f5] px-5 text-xs font-semibold text-[#0a0b0e] transition-colors hover:bg-white whitespace-nowrap shrink-0 disabled:opacity-40 sm:h-10 sm:w-auto"
            >
              <CornerDownLeft className="h-3.5 w-3.5" />
              {executing ? 'Running...' : 'Run'}
            </button>
          </form>

          {/* Quiet Quick Commands Row */}
          <div className="mt-3 flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-white/[0.08] pb-4">
            <span className="text-xs text-[#71717a]">Quick run</span>
            {quickCommands.map((cmd) => (
              <button
                key={cmd}
                type="button"
                onClick={() => {
                  setCommandInput(cmd);
                  void runCommand(cmd);
                }}
                disabled={executing || sandbox.status !== 'running'}
                className="font-mono text-xs text-[#a1a1aa] transition-colors hover:text-[#f4f4f5] hover:underline whitespace-nowrap shrink-0 disabled:opacity-40"
              >
                {cmd}
              </button>
            ))}
          </div>

          {/* Open Hairline-Divided Output Stream */}
          <div className="min-h-0 flex-1 overflow-y-auto">
            {sandbox.execHistory.length === 0 ? (
              <div className="py-14 text-center">
                <div className="text-sm font-medium text-[#f4f4f5]">
                  No command output yet
                </div>
                <p className="mt-1 text-xs text-[#71717a]">
                  Run a command above to see stdout, stderr, and execution timing here.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-white/[0.08]">
                {sandbox.execHistory.map((item) => (
                  <article key={item.id} className="min-w-0 py-5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <code className="min-w-0 break-all text-xs font-semibold text-[#f4f4f5]">
                        $ {item.command}
                      </code>
                      <div className="flex items-center gap-2 font-mono text-xs text-[#71717a] tabular-nums">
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
                      <pre className="mt-3 overflow-x-auto rounded-lg border border-white/[0.06] bg-[#12141a] p-3.5 font-mono text-xs leading-relaxed text-[#e4e4e7] whitespace-pre-wrap">
                        {item.stdout}
                      </pre>
                    )}
                    {item.stderr && (
                      <pre className="mt-2.5 overflow-x-auto rounded-lg border border-red-500/20 bg-red-950/20 p-3.5 font-mono text-xs leading-relaxed text-red-300 whitespace-pre-wrap">
                        {item.stderr}
                      </pre>
                    )}
                    {!item.stdout && !item.stderr && (
                      <div className="mt-2 font-mono text-xs text-[#71717a]">
                        (completed with no output)
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Right: Workspace Files & Inline Editor */}
        <section
          className={`min-h-[400px] flex-col pt-6 lg:col-span-5 lg:min-h-0 lg:pl-7 lg:pb-6 ${
            mobilePane === 'files' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <WorkspaceFilesPanel
            sandboxName={sandbox.name}
            onNotify={onNotify}
            onConfirm={onConfirm}
          />
        </section>
      </div>
    </div>
  );
}
