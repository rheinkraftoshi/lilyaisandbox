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
    onConfirm({
      title: `Restore snapshot "${snap.label}"?`,
      description: `This will overwrite all current files in ${sandbox.name}'s /workspace with the contents captured on ${new Date(snap.createdAt).toLocaleString()}.`,
      confirmLabel: 'Restore Workspace',
      destructive: false,
      onConfirm: async () => {
        await api.restoreSnapshot(sandbox.name, snap.id);
        await onRefresh();
        onNotify('success', 'Workspace restored', snap.label);
      },
    });
  };

  const requestDelete = (snap: SnapshotRecord) => {
    onConfirm({
      title: `Delete snapshot "${snap.label}"?`,
      description: `Snapshot ${snap.id} (${snap.fileCount} files) will be permanently removed.`,
      confirmLabel: 'Delete Snapshot',
      destructive: true,
      onConfirm: async () => {
        await api.deleteSnapshot(snap.id);
        await onRefresh();
        onNotify('info', 'Snapshot deleted', snap.label);
      },
    });
  };

  return (
    <div className="space-y-5">
      <form onSubmit={handleCapture} className="flex flex-wrap gap-3">
        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Snapshot label (e.g. before-agent-edit)"
          className="min-w-64 flex-1 rounded-lg border border-[#293548] bg-[#0f172a] px-3.5 py-2 text-sm text-[#f1f5f9] placeholder-[#64748b] focus:border-[#8b5cf6] focus:outline-none"
        />
        <button
          type="submit"
          disabled={creating}
          className="inline-flex items-center gap-2 rounded-lg bg-[#8b5cf6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7c3aed] whitespace-nowrap shrink-0 disabled:opacity-50"
        >
          <Camera className="h-3.5 w-3.5" />
          {creating ? 'Capturing...' : 'Capture Snapshot'}
        </button>
      </form>

      {snapshots.length === 0 ? (
        <div className="rounded-lg border border-[#1e293b] bg-[#0f172a] p-8 text-center">
          <div className="text-sm font-medium text-[#cbd5e1]">
            No snapshots for {sandbox.name}
          </div>
          <p className="mt-1 text-xs text-[#64748b]">
            Capture a snapshot before running destructive agent commands so you can roll back cleanly.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-[#1e293b] rounded-lg border border-[#1e293b] bg-[#0f172a]">
          {snapshots.map((snap) => (
            <div
              key={snap.id}
              className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <div className="text-sm font-medium text-[#f1f5f9]">{snap.label}</div>
                <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs text-[#94a3b8] tabular-nums">
                  <span>{snap.id}</span>
                  <span aria-hidden="true">·</span>
                  <span>{snap.fileCount} files</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatBytes(snap.sizeBytes)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{new Date(snap.createdAt).toLocaleString()}</span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => requestRestore(snap)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#293548] bg-[#131b2e] px-3 py-1.5 text-xs font-medium text-[#f1f5f9] hover:bg-[#1e293b] whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restore
                </button>
                <button
                  type="button"
                  onClick={() => requestDelete(snap)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#293548] bg-[#090d16] px-3 py-1.5 text-xs font-medium text-red-400 hover:border-red-500/40 hover:bg-red-950/30 whitespace-nowrap shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
