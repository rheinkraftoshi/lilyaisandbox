import React, { useState } from 'react';
import {
  ArrowLeft,
  Camera,
  GitFork,
  HardDrive,
  Settings2,
  ShieldCheck,
  Trash2,
  Wrench,
} from 'lucide-react';
import { api } from '../api';
import { ConfigSecretsPanel } from './ConfigSecretsPanel';
import { McpDebuggerPanel } from './McpDebuggerPanel';
import { SnapshotsPanel } from './SnapshotsPanel';
import { VolumesPanel } from './VolumesPanel';
import type {
  ConfirmState,
  McpTraceEntry,
  SandboxRecord,
  SnapshotRecord,
  VolumeRecord,
} from '../types';

export type SettingsSection = 'general' | 'env' | 'snapshots' | 'volumes' | 'mcp';

interface SettingsPageProps {
  section: SettingsSection;
  onSelectSection: (section: SettingsSection) => void;
  sandbox: SandboxRecord | null;
  snapshots: SnapshotRecord[];
  volumes: VolumeRecord[];
  mcpTraces: McpTraceEntry[];
  onAddTrace: (trace: McpTraceEntry) => void;
  onClearTraces: () => void;
  onBackToRunner: () => void;
  onRefresh: () => Promise<void>;
  onSelectSandbox: (name: string) => void;
  onNotify: (tone: 'success' | 'error' | 'info', title: string, detail?: string) => void;
  onConfirm: (state: ConfirmState) => void;
}

export function SettingsPage({
  section,
  onSelectSection,
  sandbox,
  snapshots,
  volumes,
  mcpTraces,
  onAddTrace,
  onClearTraces,
  onBackToRunner,
  onRefresh,
  onSelectSandbox,
  onNotify,
  onConfirm,
}: SettingsPageProps) {
  const [forkName, setForkName] = useState('');
  const [forking, setForking] = useState(false);

  const handleFork = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sandbox || !forkName.trim()) return;
    setForking(true);
    try {
      const res = await api.forkSandbox(sandbox.name, forkName.trim());
      setForkName('');
      await onRefresh();
      onSelectSandbox(res.sandbox.name);
      onBackToRunner();
      onNotify('success', 'Sandbox forked', res.sandbox.name);
    } catch (err) {
      onNotify(
        'error',
        'Fork failed',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setForking(false);
    }
  };

  const requestDestroy = () => {
    if (!sandbox) return;
    onConfirm({
      title: `Destroy sandbox "${sandbox.name}"?`,
      description: `All workspace files, command history, and runtime config inside ${sandbox.name} will be permanently deleted.`,
      confirmLabel: 'Destroy Sandbox',
      destructive: true,
      onConfirm: async () => {
        const target = sandbox.name;
        await api.deleteSandbox(target);
        await onRefresh();
        onBackToRunner();
        onNotify('info', 'Sandbox destroyed', target);
      },
    });
  };

  const navItems: Array<{ id: SettingsSection; label: string; Icon: typeof Settings2 }> = [
    { id: 'general', label: 'General', Icon: Settings2 },
    { id: 'env', label: 'Env & Secrets', Icon: ShieldCheck },
    { id: 'snapshots', label: 'Snapshots', Icon: Camera },
    { id: 'volumes', label: 'Volumes', Icon: HardDrive },
    { id: 'mcp', label: 'MCP & SDK', Icon: Wrench },
  ];

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-8">
      {/* Settings Header */}
      <div className="flex flex-col gap-4 border-b border-[#1e293b] pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#f1f5f9]">Settings</h1>
          <p className="mt-1 text-xs text-[#94a3b8]">
            {sandbox
              ? `Configuration, secrets, snapshots, volumes, and MCP integration for ${sandbox.name}.`
              : 'Manage volumes and MCP integration.'}
          </p>
        </div>
        <button
          type="button"
          onClick={onBackToRunner}
          className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-[#293548] bg-[#0f172a] px-3.5 text-xs font-medium text-[#f1f5f9] hover:bg-[#1e293b] whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Runner
        </button>
      </div>

      {/* Settings Navigation + Content */}
      <div className="mt-6 grid grid-cols-1 gap-8 md:grid-cols-12">
        <aside className="md:col-span-3">
          <nav className="flex flex-row gap-1 overflow-x-auto md:flex-col">
            {navItems.map(({ id, label, Icon }) => {
              const active = section === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onSelectSection(id)}
                  className={`inline-flex h-9 items-center gap-2.5 rounded-lg px-3 text-left text-xs font-medium transition-colors whitespace-nowrap shrink-0 md:w-full ${
                    active
                      ? 'bg-[#1e293b] text-[#f1f5f9]'
                      : 'text-[#94a3b8] hover:bg-[#0f172a] hover:text-[#f1f5f9]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        <section className="min-w-0 md:col-span-9">
          {section === 'general' && (
            <>
              {!sandbox ? (
                <div className="rounded-xl border border-[#1e293b] bg-[#0f172a] p-6 text-sm text-[#94a3b8]">
                  Select or create a sandbox to inspect general lifecycle settings.
                </div>
              ) : (
                <div className="space-y-6">
                  {/* Sandbox Metadata */}
                  <div className="rounded-xl border border-[#1e293b] bg-[#0f172a] p-5">
                    <h2 className="text-sm font-semibold text-[#f1f5f9]">
                      Sandbox Overview
                    </h2>
                    <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="border-t border-[#1e293b] pt-3">
                        <dt className="text-xs text-[#64748b]">Name</dt>
                        <dd className="mt-1 font-mono text-xs text-[#f1f5f9]">
                          {sandbox.name}
                        </dd>
                      </div>
                      <div className="border-t border-[#1e293b] pt-3">
                        <dt className="text-xs text-[#64748b]">Base Image</dt>
                        <dd className="mt-1 font-mono text-xs text-[#f1f5f9]">
                          {sandbox.image}
                        </dd>
                      </div>
                      <div className="border-t border-[#1e293b] pt-3">
                        <dt className="text-xs text-[#64748b]">Resources</dt>
                        <dd className="mt-1 font-mono text-xs text-[#f1f5f9] tabular-nums">
                          {sandbox.cpus} vCPU · {sandbox.memoryMib} MiB
                        </dd>
                      </div>
                      <div className="border-t border-[#1e293b] pt-3">
                        <dt className="text-xs text-[#64748b]">Created</dt>
                        <dd className="mt-1 font-mono text-xs text-[#f1f5f9] tabular-nums">
                          {new Date(sandbox.createdAt).toLocaleString()}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  {/* Fork Sandbox */}
                  <div className="rounded-xl border border-[#1e293b] bg-[#0f172a] p-5">
                    <h2 className="text-sm font-semibold text-[#f1f5f9]">Fork Sandbox</h2>
                    <p className="mt-1 text-xs text-[#94a3b8]">
                      Clone {sandbox.name}&apos;s workspace files, environment, and secrets into an independent sandbox.
                    </p>
                    <form
                      onSubmit={handleFork}
                      className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center"
                    >
                      <input
                        type="text"
                        required
                        value={forkName}
                        onChange={(e) => setForkName(e.target.value)}
                        placeholder="New sandbox name (e.g. experiment-fork)"
                        className="h-9 min-w-0 flex-1 rounded-lg border border-[#293548] bg-[#090d16] px-3 font-mono text-xs text-[#f1f5f9] placeholder-[#64748b] focus:border-[#8b5cf6] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={forking}
                        className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-[#8b5cf6] px-4 text-xs font-semibold text-white hover:bg-[#7c3aed] whitespace-nowrap shrink-0 disabled:opacity-50"
                      >
                        <GitFork className="h-3.5 w-3.5" />
                        {forking ? 'Forking...' : 'Create Fork'}
                      </button>
                    </form>
                  </div>

                  {/* Danger Zone */}
                  <div className="rounded-xl border border-red-500/25 bg-[#0f172a] p-5">
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <h2 className="text-sm font-semibold text-red-400">
                          Destroy Sandbox
                        </h2>
                        <p className="mt-1 text-xs text-[#94a3b8]">
                          Permanently delete {sandbox.name} and all files inside its workspace.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={requestDestroy}
                        className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-red-500/40 bg-red-950/30 px-4 text-xs font-semibold text-red-300 hover:bg-red-950/50 whitespace-nowrap shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Destroy Sandbox
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          {section === 'env' && (
            <>
              {!sandbox ? (
                <div className="rounded-xl border border-[#1e293b] bg-[#0f172a] p-6 text-sm text-[#94a3b8]">
                  Select or create a sandbox to edit environment variables and secrets.
                </div>
              ) : (
                <ConfigSecretsPanel
                  sandbox={sandbox}
                  onUpdated={onRefresh}
                  onNotify={onNotify}
                />
              )}
            </>
          )}

          {section === 'snapshots' && (
            <>
              {!sandbox ? (
                <div className="rounded-xl border border-[#1e293b] bg-[#0f172a] p-6 text-sm text-[#94a3b8]">
                  Select or create a sandbox to manage snapshots.
                </div>
              ) : (
                <SnapshotsPanel
                  sandbox={sandbox}
                  snapshots={snapshots}
                  onRefresh={onRefresh}
                  onNotify={onNotify}
                  onConfirm={onConfirm}
                />
              )}
            </>
          )}

          {section === 'volumes' && (
            <VolumesPanel
              volumes={volumes}
              onRefresh={onRefresh}
              onNotify={onNotify}
              onConfirm={onConfirm}
            />
          )}

          {section === 'mcp' && (
            <McpDebuggerPanel
              activeSandbox={sandbox}
              traces={mcpTraces}
              onAddTrace={onAddTrace}
              onClearTraces={onClearTraces}
              onWorkspaceMutated={onRefresh}
              onNotify={onNotify}
            />
          )}
        </section>
      </div>
    </div>
  );
}
