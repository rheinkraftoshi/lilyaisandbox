import React, { useState } from 'react';
import { Camera, RotateCcw, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { ConfirmState, SandboxRecord, SnapshotRecord } from '../types';

interface SnapshotsPanelProps {
  sandbox: SandboxRecord;
  snapshots: SnapshotRecord[];
  onRefresh: () => Promise<void>;
  onNotify: (tone: 'success' | 'error' | 'info', title: string, detail?: string) => void;
  onConfirm: (state: ConfirmState) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function SnapshotsPanel({
  sandbox,
  snapshots,
  onRefresh,
  onNotify,
  onConfirm,
}: SnapshotsPanelProps) {
  const [label, setLabel] = useState('');
  const [creating, setCreating] = useState(false);

  const handleCapture = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await api.createSnapshot(sandbox.name, label.trim() || undefined);
      setLabel('');
      await onRefresh();
      onNotify('success', 'Snapshot captured', res.snapshot.label);
    } catch (err) {
      onNotify('error', 'Snapshot failed', err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const requestRestore = (snap: SnapshotRecord) => {
    const providerNote =
      sandbox.routing.provider === 'upstash-box'
        ? `This creates a new Upstash Box from the snapshot captured on ${new Date(snap.createdAt).toLocaleString()} and rebinds ${sandbox.name} to it.`
        : `This replaces ${sandbox.name}'s remote state (workdir ${sandbox.workdir}) with the snapshot captured on ${new Date(snap.createdAt).toLocaleString()}.`;
    onConfirm({
      title: `Restore snapshot "${snap.label}"?`,
      description: providerNote,
      confirmLabel: 'Restore Snapshot',
      destructive: false,
      onConfirm: async () => {
        await api.restoreSnapshot(sandbox.name, snap.id);
        await onRefresh();
        onNotify('success', 'Snapshot restored', snap.label);
      },
    });
  };

  const requestDelete = (snap: SnapshotRecord) => {
    const countNote = snap.fileCount !== undefined ? ` (${snap.fileCount} files)` : '';
    onConfirm({
      title: `Delete snapshot "${snap.label}"?`,
      description: `Snapshot ${snap.id}${countNote} will be permanently removed.`,
      confirmLabel: 'Delete Snapshot',
      destructive: true,
      onConfirm: async () => {
        await api.deleteSnapshot(snap.id, sandbox.name);
        await onRefresh();
        onNotify('info', 'Snapshot deleted', snap.label);
      },
    });
  };

  if (!sandbox.capabilities.snapshots) {
    return (
      <div className="border-t border-b border-white/[0.08] py-12 text-center">
        <Camera className="mx-auto h-6 w-6 text-[#52525b]" />
        <div className="mt-3 text-sm font-medium text-[#f4f4f5]">
          Snapshots unavailable on {sandbox.routing.providerName}
        </div>
        <p className="mx-auto mt-1 max-w-md text-xs text-[#71717a]">
          Remote snapshot capture, listing, and restore are supported on Vercel Sandbox and Upstash Box instances.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <form onSubmit={handleCapture} className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Snapshot label (e.g. before-agent-edit)"
          className="h-10 w-full rounded-lg border border-white/[0.1] bg-[#12141a] px-3.5 text-xs text-[#f4f4f5] placeholder-[#71717a] focus:border-[#f4f4f5] focus:outline-none sm:h-9 sm:flex-1"
        />
        <button
          type="submit"
          disabled={creating}
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#f4f4f5] px-4 text-xs font-semibold text-[#0a0b0e] transition-colors hover:bg-white whitespace-nowrap shrink-0 disabled:opacity-50 sm:h-9 sm:w-auto"
        >
          <Camera className="h-3.5 w-3.5" />
          {creating ? 'Capturing...' : 'Capture Snapshot'}
        </button>
      </form>

      {snapshots.length === 0 ? (
        <div className="border-t border-white/[0.08] py-12 text-center">
          <Camera className="mx-auto h-6 w-6 text-[#52525b]" />
          <div className="mt-3 text-sm font-medium text-[#f4f4f5]">
            No snapshots for {sandbox.name}
          </div>
          <p className="mt-1 text-xs text-[#71717a]">
            Save a restore point before running experimental commands or agent edits.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-white/[0.08] border-t border-b border-white/[0.08]">
          {snapshots.map((snap) => (
            <div
              key={snap.id}
              className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-[#f4f4f5]">{snap.label}</div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-xs text-[#71717a] tabular-nums">
                  <span className="truncate">{snap.id}</span>
                  {snap.fileCount !== undefined && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{snap.fileCount} files</span>
                    </>
                  )}
                  {snap.sizeBytes !== undefined && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{formatBytes(snap.sizeBytes)}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>{new Date(snap.createdAt).toLocaleString()}</span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => requestRestore(snap)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.12] bg-transparent px-3 text-xs font-medium text-[#f4f4f5] hover:bg-[#181b23] whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restore
                </button>
                <button
                  type="button"
                  onClick={() => requestDelete(snap)}
                  aria-label={`Delete snapshot ${snap.label}`}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-transparent text-[#71717a] hover:border-red-500/30 hover:bg-red-950/30 hover:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
