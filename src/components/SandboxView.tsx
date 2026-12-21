import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronRight,
  GitFork,
  HardDrive,
  MoreHorizontal,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import { ConfigSecretsPanel } from './ConfigSecretsPanel';
import { SnapshotsPanel } from './SnapshotsPanel';
import { VolumesPanel } from './VolumesPanel';
import type {
  ConfirmState,
  MaskedKeyEntry,
  SandboxRecord,
  SnapshotRecord,
  VolumeRecord,
} from '../types';

export type SandboxTab = 'overview' | 'config' | 'snapshots' | 'volumes';

interface SandboxViewProps {
  sandboxes: SandboxRecord[];
  selectedSandbox: SandboxRecord | null;
  snapshots: SnapshotRecord[];
  volumes: VolumeRecord[];
  keys: MaskedKeyEntry[];
  activeTab: SandboxTab;
  onSelectTab: (tab: SandboxTab) => void;
  onSelectSandbox: (name: string) => void;
  onOpenNewSandbox: (templateId?: string) => void;
  onOpenKeys: () => void;
  onOpenPlayground: () => void;
  onToggleStatus: (name: string, currentStatus: SandboxRecord['status']) => Promise<void>;
  onQuickSnapshot: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onNotify: (tone: 'success' | 'error' | 'info', title: string, detail?: string) => void;
  onConfirm: (state: ConfirmState) => void;
}

const TABS: Array<{ id: SandboxTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'config', label: 'Config' },
  { id: 'snapshots', label: 'Snapshots' },
  { id: 'volumes', label: 'Volumes' },
];

export function SandboxView({
  sandboxes,
  selectedSandbox,
  snapshots,
  volumes,
  keys,
  activeTab,
  onSelectTab,
  onSelectSandbox,
  onOpenNewSandbox,
  onOpenKeys,
  onOpenPlayground,
  onToggleStatus,
  onQuickSnapshot,
  onRefresh,
  onNotify,
  onConfirm,
}: SandboxViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
  const actionsMenuRef = useRef<HTMLDivElement>(null);

  const [forkOpen, setForkOpen] = useState(false);
  const [forkName, setForkName] = useState('');
  const [forking, setForking] = useState(false);
  const [snapshotting, setSnapshotting] = useState(false);
  const [reconciling, setReconciling] = useState(false);

  useEffect(() => {
    setForkOpen(false);
    setForkName('');
    setActionsMenuOpen(false);
  }, [selectedSandbox?.name]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (
        actionsMenuRef.current &&
        !actionsMenuRef.current.contains(e.target as Node)
      ) {
        setActionsMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, []);

  const filteredSandboxes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sandboxes;
    return sandboxes.filter(
      (sb) =>
        sb.name.toLowerCase().includes(q) ||
        sb.image.toLowerCase().includes(q)
    );
  }, [sandboxes, searchQuery]);

  const handleFork = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSandbox || !forkName.trim()) return;
    setForking(true);
    try {
      const res = await api.forkSandbox(selectedSandbox.name, forkName.trim());
      setForkName('');
      setForkOpen(false);
      await onRefresh();
      onSelectSandbox(res.sandbox.name);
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

  const handleCaptureSnapshot = async () => {
    setSnapshotting(true);
    try {
      await onQuickSnapshot();
    } finally {
      setSnapshotting(false);
    }
  };

  const handleReconcile = async () => {
    setReconciling(true);
    try {
      const report = await api.reconcileResources(false);
      await onRefresh();
      const missingSandboxes = report.sandboxes.filter((s) => s.state === 'missing').map((s) => s.name);
      const missingVolumes = report.volumes.filter((v) => v.state === 'missing').map((v) => v.name);
      const unreachableCount =
        report.sandboxes.filter((s) => s.state === 'unreachable').length +
        report.volumes.filter((v) => v.state === 'unreachable').length;

      if (missingSandboxes.length === 0 && missingVolumes.length === 0) {
        onNotify(
          unreachableCount > 0 ? 'info' : 'success',
          unreachableCount > 0 ? 'Reconciled with warnings' : 'All remote resources verified',
          unreachableCount > 0
            ? `${unreachableCount} unreachable ${unreachableCount === 1 ? 'resource was' : 'resources were'} kept untouched.`
            : `Checked ${report.sandboxes.length} ${report.sandboxes.length === 1 ? 'sandbox' : 'sandboxes'} and ${report.volumes.length} ${report.volumes.length === 1 ? 'volume' : 'volumes'}.`
        );
        return;
      }

      const parts: string[] = [];
      if (missingSandboxes.length > 0) parts.push(`sandboxes: ${missingSandboxes.join(', ')}`);
      if (missingVolumes.length > 0) parts.push(`volumes: ${missingVolumes.join(', ')}`);

      onConfirm({
        title: 'Prune stale bindings?',
        description: `Confirmed deleted on provider — ${parts.join(' | ')}.${unreachableCount > 0 ? ` ${unreachableCount} unreachable item(s) will be kept.` : ''}`,
        confirmLabel: 'Prune Stale',
        destructive: true,
        onConfirm: async () => {
          const pruned = await api.reconcileResources(true);
          await onRefresh();
          const total = pruned.prunedSandboxes.length + pruned.prunedVolumes.length;
          onNotify('info', `Pruned ${total} stale ${total === 1 ? 'binding' : 'bindings'}`);
        },
      });
    } catch (err) {
      onNotify('error', 'Reconcile failed', err instanceof Error ? err.message : String(err));
    } finally {
      setReconciling(false);
    }
  };

  const requestDestroy = () => {
    if (!selectedSandbox) return;
    setActionsMenuOpen(false);
    onConfirm({
      title: `Delete sandbox "${selectedSandbox.name}"?`,
      description: `All workspace files, command history, and runtime config inside ${selectedSandbox.name} will be permanently removed.`,
      confirmLabel: 'Delete Sandbox',
      destructive: true,
      onConfirm: async () => {
        const target = selectedSandbox.name;
        await api.deleteSandbox(target);
        await onRefresh();
        onNotify('info', 'Sandbox deleted', target);
      },
    });
  };

  if (sandboxes.length === 0) {
    const hasEnabledKey = keys.some((k) => k.enabled);
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center px-4 py-20 text-center sm:px-6">
        <Terminal className="h-8 w-8 text-[#71717a]" />
        <h1 className="mt-4 text-2xl font-bold tracking-tight text-[#f4f4f5]">
          {hasEnabledKey ? 'Create your first cloud sandbox' : 'Connect a provider key first'}
        </h1>
        <p className="mt-2 max-w-md text-sm text-[#a1a1aa]">
          {hasEnabledKey
            ? 'Provision a real isolated microVM or container using your enabled provider keys with automatic failover.'
            : 'No local host shell or mock sandboxes are seeded. Add a Vercel Sandbox, Upstash Box, Modal, or PandaStack key in Keys to run real isolated sandboxes.'}
        </p>
        <button
          type="button"
          onClick={() => (hasEnabledKey ? onOpenNewSandbox('mcp-tool-sandbox') : onOpenKeys())}
          className="mt-6 inline-flex h-11 items-center gap-2 rounded-lg bg-[#f4f4f5] px-5 text-sm font-semibold text-[#0a0b0e] transition-colors hover:bg-white sm:h-10"
        >
          <Plus className="h-4 w-4" />
          {hasEnabledKey ? 'New Sandbox' : 'Add Provider Key'}
        </button>
      </div>
    );
  }

  const envCount = selectedSandbox ? Object.keys(selectedSandbox.env).length : 0;
  const secretCount = selectedSandbox ? selectedSandbox.secrets.length : 0;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-1">
      {/* Desktop Fleet Rail — open hairline divider, zero floating card box */}
      <aside className="hidden w-72 shrink-0 flex-col border-r border-white/[0.08] py-6 pr-5 pl-6 lg:flex">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold text-[#a1a1aa]">
            Sandboxes ({sandboxes.length})
          </h2>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={reconciling}
              onClick={() => void handleReconcile()}
              aria-label="Reconcile remote state"
              title="Reconcile remote state"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#71717a] transition-colors hover:bg-[#181b23] hover:text-[#f4f4f5] disabled:opacity-40"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${reconciling ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => onOpenNewSandbox()}
              className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-[#f4f4f5] transition-colors hover:bg-[#181b23]"
            >
              <Plus className="h-3.5 w-3.5" />
              New
            </button>
          </div>
        </div>

        {sandboxes.length > 2 && (
          <div className="relative mt-3">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-[#71717a]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter instances..."
              className="h-8 w-full rounded-md border border-white/[0.08] bg-[#12141a] pr-2.5 pl-8 text-xs text-[#f4f4f5] placeholder-[#71717a] focus:border-white/[0.24] focus:outline-none"
            />
          </div>
        )}

        <div className="mt-4 flex-1 space-y-0.5 overflow-y-auto">
          {filteredSandboxes.map((sb) => {
            const active = selectedSandbox?.name === sb.name;
            return (
              <div
                key={sb.id}
                className={`group flex items-center justify-between gap-2 rounded-lg px-2.5 py-2.5 transition-colors ${
                  active
                    ? 'bg-[#181b23] text-[#f4f4f5]'
                    : 'text-[#a1a1aa] hover:bg-[#12141a] hover:text-[#f4f4f5]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectSandbox(sb.name)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="truncate font-mono text-xs font-semibold text-[#f4f4f5]">
                    {sb.name}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] tabular-nums">
                    <span className="text-[#71717a]">{sb.image}</span>
                    <span aria-hidden="true" className="text-[#52525b]">
                      ·
                    </span>
                    <span
                      className={
                        sb.status === 'running'
                          ? 'text-emerald-400'
                          : sb.status === 'error'
                            ? 'text-red-400'
                            : 'text-amber-400'
                      }
                    >
                      {sb.status === 'running'
                        ? 'Running'
                        : sb.status === 'error'
                          ? 'Error'
                          : 'Stopped'}
                    </span>
                  </div>
                </button>
                {sb.capabilities.startStop && (
                  <button
                    type="button"
                    onClick={() => void onToggleStatus(sb.name, sb.status)}
                    aria-label={
                      sb.status === 'running' ? `Stop ${sb.name}` : `Start ${sb.name}`
                    }
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#a1a1aa] opacity-80 transition-colors hover:bg-white/[0.08] hover:text-[#f4f4f5] hover:opacity-100"
                  >
                    {sb.status === 'running' ? (
                      <Square className="h-3 w-3 text-amber-400" />
                    ) : (
                      <Play className="h-3 w-3 text-emerald-400" />
                    )}
                  </button>
                )}
              </div>
            );
          })}
          {filteredSandboxes.length === 0 && (
            <p className="px-2 py-4 text-xs text-[#71717a]">
              No sandboxes match &ldquo;{searchQuery}&rdquo;.
            </p>
          )}
        </div>
      </aside>

      {/* Main Content Area — Open Canvas Hierarchy */}
      <div className="min-w-0 flex-1 px-4 pt-6 pb-12 sm:px-8 sm:pt-8">
        {/* Mobile Fleet Strip (shown only when user has multiple sandboxes) */}
        {sandboxes.length > 1 && (
          <div className="mb-5 flex gap-2 overflow-x-auto pb-1 lg:hidden">
            {sandboxes.map((sb) => {
              const active = selectedSandbox?.name === sb.name;
              return (
                <button
                  key={sb.id}
                  type="button"
                  onClick={() => onSelectSandbox(sb.name)}
                  className={`inline-flex h-9 shrink-0 items-center gap-2 border-b-2 px-1 font-mono text-xs transition-colors whitespace-nowrap ${
                    active
                      ? 'border-[#f4f4f5] text-[#f4f4f5]'
                      : 'border-transparent text-[#71717a] hover:text-[#f4f4f5]'
                  }`}
                >
                  <span>{sb.name}</span>
                  <span
                    className={
                      sb.status === 'running'
                        ? 'text-emerald-400'
                        : sb.status === 'error'
                          ? 'text-red-400'
                          : 'text-amber-400'
                    }
                  >
                    {sb.status === 'running'
                      ? 'Run'
                      : sb.status === 'error'
                        ? 'Err'
                        : 'Stop'}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Open Hero Identity Header (no heavy rectangle wrapper) */}
        {selectedSandbox && (
          <header>
            <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs text-[#71717a]">
                  <span>{selectedSandbox.routing.providerName}</span>
                  <span aria-hidden="true">/</span>
                  <span
                    className={
                      selectedSandbox.status === 'running'
                        ? 'font-medium text-emerald-400'
                        : selectedSandbox.status === 'error'
                          ? 'font-medium text-red-400'
                          : 'font-medium text-amber-400'
                    }
                  >
                    {selectedSandbox.status === 'running'
                      ? 'Running'
                      : selectedSandbox.status === 'error'
                        ? 'Error'
                        : 'Stopped'}
                  </span>
                </div>
                <h1 className="mt-1 truncate font-mono text-2xl font-bold tracking-tight text-[#f4f4f5] sm:text-3xl">
                  {selectedSandbox.name}
                </h1>
                <p className="mt-1.5 font-mono text-xs text-[#a1a1aa] tabular-nums">
                  {selectedSandbox.routing.isolation}
                  <span className="mx-2 text-[#52525b]" aria-hidden="true">
                    ·
                  </span>
                  {selectedSandbox.image}
                  <span className="mx-2 text-[#52525b]" aria-hidden="true">
                    ·
                  </span>
                  {selectedSandbox.cpus} vCPU
                  <span className="mx-2 text-[#52525b]" aria-hidden="true">
                    ·
                  </span>
                  {selectedSandbox.memoryMib} MiB
                  <span className="mx-2 text-[#52525b]" aria-hidden="true">
                    ·
                  </span>
                  {selectedSandbox.execCount}{' '}
                  {selectedSandbox.execCount === 1 ? 'run' : 'runs'}
                </p>
                {selectedSandbox.statusMessage && (
                  <p className="mt-1.5 text-xs text-red-400">
                    {selectedSandbox.statusMessage}
                  </p>
                )}
              </div>

              {/* Action Hierarchy: 1 Primary CTA + 1 State Control + Overflow Menu */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onOpenPlayground}
                  className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-[#f4f4f5] px-4 text-xs font-semibold text-[#0a0b0e] transition-colors hover:bg-white whitespace-nowrap sm:h-9 sm:flex-initial"
                >
                  <Terminal className="h-3.5 w-3.5" />
                  Playground
                </button>

                {selectedSandbox.capabilities.startStop && (
                  <button
                    type="button"
                    onClick={() =>
                      void onToggleStatus(selectedSandbox.name, selectedSandbox.status)
                    }
                    className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-white/[0.12] bg-transparent px-3.5 text-xs font-medium text-[#f4f4f5] transition-colors hover:bg-[#181b23] whitespace-nowrap sm:h-9"
                  >
                    {selectedSandbox.status === 'running' ? (
                      <>
                        <Square className="h-3.5 w-3.5 text-amber-400" />
                        Stop
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5 text-emerald-400" />
                        Start
                      </>
                    )}
                  </button>
                )}

                <div className="relative" ref={actionsMenuRef}>
                  <button
                    type="button"
                    onClick={() => setActionsMenuOpen((v) => !v)}
                    aria-label="More sandbox actions"
                    aria-expanded={actionsMenuOpen}
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-white/[0.12] bg-transparent text-[#a1a1aa] transition-colors hover:bg-[#181b23] hover:text-[#f4f4f5] sm:h-9 sm:w-9"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>

                  {actionsMenuOpen && (
                    <div className="absolute top-12 right-0 z-30 w-48 overflow-hidden rounded-xl border border-white/[0.12] bg-[#12141a] p-1 shadow-2xl sm:top-10">
                      <button
                        type="button"
                        onClick={() => {
                          setActionsMenuOpen(false);
                          onOpenNewSandbox();
                        }}
                        className="flex h-9 w-full items-center gap-2.5 rounded-lg px-3 text-left text-xs font-medium text-[#f4f4f5] hover:bg-[#181b23]"
                      >
                        <Plus className="h-3.5 w-3.5 text-[#a1a1aa]" />
                        New Sandbox
                      </button>
                      <button
                        type="button"
                        disabled={!selectedSandbox.capabilities.fork}
                        onClick={() => {
                          setActionsMenuOpen(false);
                          onSelectTab('overview');
                          setForkOpen(true);
                        }}
                        className="flex h-9 w-full items-center gap-2.5 rounded-lg px-3 text-left text-xs font-medium text-[#f4f4f5] hover:bg-[#181b23] disabled:opacity-40"
                      >
                        <GitFork className="h-3.5 w-3.5 text-[#a1a1aa]" />
                        Fork Sandbox
                      </button>
                      <button
                        type="button"
                        disabled={!selectedSandbox.capabilities.snapshots}
                        onClick={() => {
                          setActionsMenuOpen(false);
                          void handleCaptureSnapshot();
                        }}
                        className="flex h-9 w-full items-center gap-2.5 rounded-lg px-3 text-left text-xs font-medium text-[#f4f4f5] hover:bg-[#181b23] disabled:opacity-40"
                      >
                        <Camera className="h-3.5 w-3.5 text-[#a1a1aa]" />
                        Snapshot Now
                      </button>
                      <div className="my-1 border-t border-white/[0.08]" />
                      <button
                        type="button"
                        onClick={requestDestroy}
                        className="flex h-9 w-full items-center gap-2.5 rounded-lg px-3 text-left text-xs font-medium text-red-400 hover:bg-red-950/30"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete Sandbox
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Clean Underline Tab Bar — All 4 short labels fit on 1 line on mobile */}
            <div
              role="tablist"
              aria-label="Sandbox sections"
              className="mt-7 flex items-center gap-6 border-b border-white/[0.08]"
            >
              {TABS.map(({ id, label }) => {
                const active = activeTab === id;
                const count =
                  id === 'snapshots'
                    ? snapshots.length
                    : id === 'volumes'
                      ? volumes.length
                      : null;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onSelectTab(id)}
                    className={`relative inline-flex h-10 items-center gap-1.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'text-[#f4f4f5]'
                        : 'text-[#71717a] hover:text-[#f4f4f5]'
                    }`}
                  >
                    <span>{label}</span>
                    {count !== null && count > 0 && (
                      <span className="font-mono text-xs text-[#71717a] tabular-nums">
                        {count}
                      </span>
                    )}
                    {active && (
                      <span className="absolute right-0 -bottom-px left-0 h-[2px] bg-[#f4f4f5]" />
                    )}
                  </button>
                );
              })}
            </div>
          </header>
        )}

        {/* Tab Views */}
        <div className="mt-7">
          {activeTab === 'overview' && selectedSandbox && (
            <div className="space-y-9">
              {/* Open 3-Column Summary Strip (hairline dividers, no floating cards) */}
              <div className="grid grid-cols-1 divide-y divide-white/[0.08] border-b border-white/[0.08] pb-7 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                <div className="pb-4 sm:pr-6 sm:pb-0">
                  <div className="text-xs text-[#71717a]">Resources</div>
                  <div className="mt-1.5 font-mono text-xl font-semibold tracking-tight text-[#f4f4f5] tabular-nums">
                    {selectedSandbox.cpus} vCPU · {selectedSandbox.memoryMib}m
                  </div>
                  <div className="mt-1 font-mono text-xs text-[#a1a1aa]">
                    {selectedSandbox.image}
                  </div>
                </div>

                <div className="py-4 sm:px-6 sm:py-0">
                  <div className="text-xs text-[#71717a]">Environment</div>
                  <div className="mt-1.5 font-mono text-xl font-semibold tracking-tight text-[#f4f4f5] tabular-nums">
                    {envCount} env · {secretCount} {secretCount === 1 ? 'secret' : 'secrets'}
                  </div>
                  <div className="mt-1 text-xs text-[#a1a1aa]">
                    Secrets redacted in logs
                  </div>
                </div>

                <div className="pt-4 sm:pl-6 sm:pt-0">
                  <div className="text-xs text-[#71717a]">Storage</div>
                  <div className="mt-1.5 font-mono text-xl font-semibold tracking-tight text-[#f4f4f5] tabular-nums">
                    {snapshots.length} {snapshots.length === 1 ? 'snapshot' : 'snapshots'} ·{' '}
                    {selectedSandbox.volumes.length}{' '}
                    {selectedSandbox.volumes.length === 1 ? 'vol' : 'vols'}
                  </div>
                  <div className="mt-1 truncate font-mono text-xs text-[#a1a1aa]">
                    {selectedSandbox.volumes.length > 0
                      ? selectedSandbox.volumes.join(', ')
                      : 'No mounted volumes'}
                  </div>
                </div>
              </div>

              {/* 2-Column Open Editorial Layout: Details + Quick Actions */}
              <div className="grid grid-cols-1 gap-9 md:grid-cols-12">
                {/* Left: Workspace Details */}
                <section className="md:col-span-6">
                  <h2 className="text-sm font-semibold text-[#f4f4f5]">
                    Details
                  </h2>
                  <dl className="mt-3 divide-y divide-white/[0.08] border-t border-b border-white/[0.08] text-xs">
                    <div className="flex items-center justify-between gap-4 py-3">
                      <dt className="text-[#71717a]">Working directory</dt>
                      <dd className="truncate font-mono text-[#f4f4f5]">
                        {selectedSandbox.workdir}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-4 py-3">
                      <dt className="text-[#71717a]">Provider</dt>
                      <dd className="truncate text-[#f4f4f5]">
                        {selectedSandbox.routing.providerName} · {selectedSandbox.routing.isolation}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-4 py-3">
                      <dt className="text-[#71717a]">Remote ID</dt>
                      <dd className="truncate font-mono text-[#f4f4f5]">
                        {selectedSandbox.remoteId}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-4 py-3">
                      <dt className="text-[#71717a]">Routing key</dt>
                      <dd className="truncate font-mono text-[#f4f4f5]">
                        {selectedSandbox.routing.keyLabel}{' '}
                        <span className="text-[#71717a]">
                          ({selectedSandbox.routing.mode})
                        </span>
                      </dd>
                    </div>
                    {selectedSandbox.capabilities.networkPolicy && (
                      <div className="flex items-center justify-between gap-4 py-3">
                        <dt className="text-[#71717a]">Outbound hosts</dt>
                        <dd className="truncate font-mono text-[#f4f4f5]">
                          {selectedSandbox.allowedHosts.length > 0
                            ? selectedSandbox.allowedHosts.join(', ')
                            : '* (allow all)'}
                        </dd>
                      </div>
                    )}
                    {selectedSandbox.parentSandbox && (
                      <div className="flex items-center justify-between gap-4 py-3">
                        <dt className="text-[#71717a]">Forked from</dt>
                        <dd className="truncate font-mono text-[#f4f4f5]">
                          {selectedSandbox.parentSandbox}
                        </dd>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-4 py-3">
                      <dt className="text-[#71717a]">Created</dt>
                      <dd className="font-mono text-[#f4f4f5] tabular-nums">
                        {new Date(selectedSandbox.createdAt).toLocaleString()}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-4 py-3">
                      <dt className="text-[#71717a]">Last updated</dt>
                      <dd className="font-mono text-[#f4f4f5] tabular-nums">
                        {new Date(selectedSandbox.updatedAt).toLocaleString()}
                      </dd>
                    </div>
                  </dl>
                </section>

                {/* Right: Quick Action Rows (tap targets >= 48px) */}
                <section className="md:col-span-6">
                  <h2 className="text-sm font-semibold text-[#f4f4f5]">
                    Actions
                  </h2>
                  <div className="mt-3 divide-y divide-white/[0.08] border-t border-b border-white/[0.08]">
                    <button
                      type="button"
                      onClick={() => onSelectTab('config')}
                      className="flex min-h-[52px] w-full items-center justify-between gap-3 py-3 text-left transition-colors hover:bg-white/[0.02]"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <ShieldCheck className="h-4 w-4 shrink-0 text-[#a1a1aa]" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[#f4f4f5]">
                            Edit config &amp; secrets
                          </div>
                          <div className="text-xs text-[#71717a]">
                            {envCount} variables, {secretCount} secrets
                          </div>
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-[#52525b]" />
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleCaptureSnapshot()}
                      disabled={snapshotting || !selectedSandbox.capabilities.snapshots}
                      className="flex min-h-[52px] w-full items-center justify-between gap-3 py-3 text-left transition-colors hover:bg-white/[0.02] disabled:opacity-40"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <Camera className="h-4 w-4 shrink-0 text-[#a1a1aa]" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[#f4f4f5]">
                            {snapshotting
                              ? 'Capturing snapshot...'
                              : 'Capture snapshot'}
                          </div>
                          <div className="text-xs text-[#71717a]">
                            {selectedSandbox.capabilities.snapshots
                              ? 'Save a remote restore point'
                              : `Not supported by ${selectedSandbox.routing.providerName}`}
                          </div>
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-[#52525b]" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onSelectTab('volumes')}
                      className="flex min-h-[52px] w-full items-center justify-between gap-3 py-3 text-left transition-colors hover:bg-white/[0.02]"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <HardDrive className="h-4 w-4 shrink-0 text-[#a1a1aa]" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[#f4f4f5]">
                            Manage volumes
                          </div>
                          <div className="text-xs text-[#71717a]">
                            {selectedSandbox.capabilities.volumes
                              ? `${volumes.length} persistent ${volumes.length === 1 ? 'volume' : 'volumes'}`
                              : 'Modal persistent volumes'}
                          </div>
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-[#52525b]" />
                    </button>

                    <button
                      type="button"
                      disabled={!selectedSandbox.capabilities.fork}
                      onClick={() => setForkOpen((v) => !v)}
                      className="flex min-h-[52px] w-full items-center justify-between gap-3 py-3 text-left transition-colors hover:bg-white/[0.02] disabled:opacity-40"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <GitFork className="h-4 w-4 shrink-0 text-[#a1a1aa]" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[#f4f4f5]">
                            Fork sandbox
                          </div>
                          <div className="text-xs text-[#71717a]">
                            {selectedSandbox.capabilities.fork
                              ? 'Clone files and config into a new remote instance'
                              : `Not supported by ${selectedSandbox.routing.providerName}`}
                          </div>
                        </div>
                      </div>
                      <ChevronRight
                        className={`h-4 w-4 shrink-0 text-[#52525b] transition-transform ${
                          forkOpen ? 'rotate-90' : ''
                        }`}
                      />
                    </button>

                    <button
                      type="button"
                      disabled={reconciling}
                      onClick={() => void handleReconcile()}
                      className="flex min-h-[52px] w-full items-center justify-between gap-3 py-3 text-left transition-colors hover:bg-white/[0.02] disabled:opacity-40"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <RefreshCw
                          className={`h-4 w-4 shrink-0 text-[#a1a1aa] ${
                            reconciling ? 'animate-spin' : ''
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[#f4f4f5]">
                            {reconciling ? 'Reconciling remote state...' : 'Reconcile remote state'}
                          </div>
                          <div className="text-xs text-[#71717a]">
                            Detect externally deleted sandboxes and Modal volumes
                          </div>
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-[#52525b]" />
                    </button>
                  </div>

                  {/* Progressive Disclosure: Inline Fork Form */}
                  {forkOpen && (
                    <form
                      onSubmit={handleFork}
                      className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center"
                    >
                      <input
                        type="text"
                        required
                        autoFocus
                        value={forkName}
                        onChange={(e) => setForkName(e.target.value)}
                        placeholder="new-sandbox-name"
                        className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#12141a] px-3.5 font-mono text-xs text-[#f4f4f5] placeholder-[#71717a] focus:border-[#f4f4f5] focus:outline-none sm:h-9 sm:flex-1"
                      />
                      <button
                        type="submit"
                        disabled={forking}
                        className="inline-flex h-10 w-full items-center justify-center rounded-lg bg-[#f4f4f5] px-4 text-xs font-semibold text-[#0a0b0e] hover:bg-white whitespace-nowrap shrink-0 disabled:opacity-50 sm:h-9 sm:w-auto"
                      >
                        {forking ? 'Forking...' : 'Create Fork'}
                      </button>
                    </form>
                  )}
                </section>
              </div>

              {/* Quiet Single-Line Danger Row */}
              <div className="flex flex-col gap-3 border-t border-white/[0.08] pt-6 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="text-xs font-medium text-[#f4f4f5]">
                    Delete {selectedSandbox.name}
                  </div>
                  <div className="mt-0.5 text-xs text-[#71717a]">
                    Permanently removes workspace files, environment config, and run history.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={requestDestroy}
                  className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-red-500/30 bg-transparent px-3.5 text-xs font-medium text-red-400 transition-colors hover:bg-red-950/30 whitespace-nowrap shrink-0 sm:h-9 sm:w-auto"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              </div>
            </div>
          )}

          {activeTab === 'config' && selectedSandbox && (
            <ConfigSecretsPanel
              sandbox={selectedSandbox}
              onUpdated={onRefresh}
              onNotify={onNotify}
            />
          )}

          {activeTab === 'snapshots' && selectedSandbox && (
            <SnapshotsPanel
              sandbox={selectedSandbox}
              snapshots={snapshots}
              onRefresh={onRefresh}
              onNotify={onNotify}
              onConfirm={onConfirm}
            />
          )}

          {activeTab === 'volumes' && (
            <VolumesPanel
              volumes={volumes}
              keys={keys}
              onRefresh={onRefresh}
              onNotify={onNotify}
              onConfirm={onConfirm}
            />
          )}
        </div>
      </div>
    </div>
  );
}
