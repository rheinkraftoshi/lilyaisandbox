import React, { useMemo, useState } from 'react';
import { HardDrive, Search, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { ConfirmState, MaskedKeyEntry, VolumeRecord } from '../types';

interface VolumesPanelProps {
  volumes: VolumeRecord[];
  keys: MaskedKeyEntry[];
  onRefresh: () => Promise<void>;
  onNotify: (tone: 'success' | 'error' | 'info', title: string, detail?: string) => void;
  onConfirm: (state: ConfirmState) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function VolumesPanel({
  volumes,
  keys,
  onRefresh,
  onNotify,
  onConfirm,
}: VolumesPanelProps) {
  const [newName, setNewName] = useState('');
  const [sizeLimitMib, setSizeLimitMib] = useState(512);
  const [filter, setFilter] = useState('');
  const [creating, setCreating] = useState(false);
  const hasModalKey = keys.some((k) => k.enabled && k.provider === 'modal');

  const filteredVolumes = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return volumes;
    return volumes.filter((v) => v.name.toLowerCase().includes(q));
  }, [volumes, filter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    try {
      const res = await api.createVolume(newName.trim(), sizeLimitMib);
      setNewName('');
      await onRefresh();
      onNotify('success', 'Volume created', res.volume.name);
    } catch (err) {
      onNotify('error', 'Failed to create volume', err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const requestDelete = (vol: VolumeRecord) => {
    onConfirm({
      title: `Delete volume "${vol.name}"?`,
      description: `All ${vol.fileCount} stored files (${formatBytes(vol.sizeBytes)}) inside this volume will be deleted.`,
      confirmLabel: 'Delete Volume',
      destructive: true,
      onConfirm: async () => {
        await api.deleteVolume(vol.name);
        await onRefresh();
        onNotify('info', 'Volume deleted', vol.name);
      },
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold text-[#f4f4f5]">Persistent Volumes</h2>
          <p className="mt-1 text-xs text-[#71717a]">
            Remote persistent volumes backed by Modal and mounted at{' '}
            <code className="text-[#a1a1aa]">/workspace/volumes/&lt;name&gt;</code>.
          </p>
        </div>

        <div className="relative w-full sm:w-56">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-[#71717a]" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter volumes..."
            className="h-9 w-full rounded-lg border border-white/[0.1] bg-[#12141a] pr-3 pl-8 text-xs text-[#f4f4f5] placeholder-[#71717a] focus:border-[#f4f4f5] focus:outline-none"
          />
        </div>
      </div>

      <form onSubmit={handleCreate} className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <input
          type="text"
          required
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Volume name (e.g. agent-datasets)"
          className="h-10 w-full rounded-lg border border-white/[0.1] bg-[#12141a] px-3.5 font-mono text-xs text-[#f4f4f5] placeholder-[#71717a] focus:border-[#f4f4f5] focus:outline-none sm:h-9 sm:flex-1"
        />
        <div className="flex items-center gap-2.5">
          <input
            type="number"
            min={64}
            max={8192}
            step={64}
            value={sizeLimitMib}
            onChange={(e) => setSizeLimitMib(Number(e.target.value))}
            aria-label="Volume size limit in MiB"
            className="h-10 w-28 rounded-lg border border-white/[0.1] bg-[#12141a] px-3 font-mono text-xs text-[#f4f4f5] focus:border-[#f4f4f5] focus:outline-none sm:h-9"
          />
          <button
            type="submit"
            disabled={creating || !hasModalKey}
            className="h-10 flex-1 rounded-lg bg-[#f4f4f5] px-4 text-xs font-semibold text-[#0a0b0e] transition-colors hover:bg-white whitespace-nowrap shrink-0 disabled:opacity-50 sm:h-9 sm:flex-initial"
          >
            {creating ? 'Creating...' : 'Create Volume'}
          </button>
        </div>
      </form>
      {!hasModalKey && (
        <p className="text-xs text-amber-300/90">
          Add and enable a Modal key in Keys to create or delete persistent shared volumes.
        </p>
      )}

      {filteredVolumes.length === 0 ? (
        <div className="border-t border-white/[0.08] py-12 text-center">
          <HardDrive className="mx-auto h-6 w-6 text-[#52525b]" />
          <div className="mt-3 text-sm font-medium text-[#f4f4f5]">No matching volumes</div>
          <p className="mt-1 text-xs text-[#71717a]">
            Create a volume above to share persistent files across sandboxes.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-white/[0.08] border-t border-b border-white/[0.08]">
          {filteredVolumes.map((vol) => (
            <div
              key={vol.name}
              className="flex items-center justify-between gap-4 py-3.5"
            >
              <div className="min-w-0">
                <div className="truncate font-mono text-sm font-medium text-[#f4f4f5]">
                  {vol.name}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-xs text-[#71717a] tabular-nums">
                  <span>{vol.fileCount} files</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatBytes(vol.sizeBytes)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{vol.sizeLimitMib} MiB limit</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => requestDelete(vol)}
                aria-label={`Delete volume ${vol.name}`}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-transparent px-3 text-xs font-medium text-[#a1a1aa] hover:border-red-500/30 hover:bg-red-950/30 hover:text-red-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Delete</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
