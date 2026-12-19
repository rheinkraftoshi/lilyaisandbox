import React, { useMemo, useState } from 'react';
import { HardDrive, Search, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { ConfirmState, VolumeRecord } from '../types';

interface VolumesPanelProps {
  volumes: VolumeRecord[];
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
  onRefresh,
  onNotify,
  onConfirm,
}: VolumesPanelProps) {
  const [newName, setNewName] = useState('');
  const [sizeLimitMib, setSizeLimitMib] = useState(512);
  const [filter, setFilter] = useState('');
  const [creating, setCreating] = useState(false);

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
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#1e293b] pb-4">
        <div>
          <h2 className="text-lg font-semibold text-[#f1f5f9]">Persistent Volumes</h2>
          <p className="mt-1 text-xs text-[#94a3b8]">
            Named directories mountable into sandboxes at{' '}
            <code className="text-[#cbd5e1]">/workspace/volumes/&lt;name&gt;</code>.
          </p>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-[#64748b]" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter volumes..."
            className="w-full rounded-lg border border-[#293548] bg-[#0f172a] py-2 pr-3 pl-8 text-xs text-[#f1f5f9] placeholder-[#64748b] focus:border-[#8b5cf6] focus:outline-none"
          />
        </div>
      </div>

      <form onSubmit={handleCreate} className="flex flex-wrap gap-3">
        <input
          type="text"
          required
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Volume name (e.g. agent-datasets)"
          className="min-w-60 flex-1 rounded-lg border border-[#293548] bg-[#0f172a] px-3.5 py-2 font-mono text-sm text-[#f1f5f9] placeholder-[#64748b] focus:border-[#8b5cf6] focus:outline-none"
        />
        <input
          type="number"
          min={64}
          max={8192}
          step={64}
          value={sizeLimitMib}
          onChange={(e) => setSizeLimitMib(Number(e.target.value))}
          aria-label="Volume size limit in MiB"
          className="w-32 rounded-lg border border-[#293548] bg-[#0f172a] px-3 py-2 font-mono text-sm text-[#f1f5f9] focus:border-[#8b5cf6] focus:outline-none"
        />
        <button
          type="submit"
          disabled={creating}
          className="rounded-lg bg-[#8b5cf6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7c3aed] whitespace-nowrap shrink-0 disabled:opacity-50"
        >
          {creating ? 'Creating...' : 'Create Volume'}
        </button>
      </form>

      {filteredVolumes.length === 0 ? (
        <div className="rounded-lg border border-[#1e293b] bg-[#0f172a] p-8 text-center">
          <HardDrive className="mx-auto h-6 w-6 text-[#64748b]" />
          <div className="mt-3 text-sm font-medium text-[#cbd5e1]">No matching volumes</div>
          <p className="mt-1 text-xs text-[#64748b]">
            Create a volume above to share persistent files across sandbox lifecycles.
          </p>
        </div>
      ) : (
        <>
          {/* Mobile Cards (< 640px) */}
          <div className="divide-y divide-[#1e293b] rounded-lg border border-[#1e293b] bg-[#0f172a] sm:hidden">
            {filteredVolumes.map((vol) => (
              <div key={vol.name} className="flex items-center justify-between gap-3 p-4">
                <div className="min-w-0">
                  <div className="truncate font-mono text-sm font-medium text-[#f1f5f9]">
                    {vol.name}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs text-[#94a3b8] tabular-nums">
                    <span>{vol.fileCount} files</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatBytes(vol.sizeBytes)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{vol.sizeLimitMib} MiB</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => requestDelete(vol)}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-[#293548] bg-[#090d16] px-3 text-xs font-medium text-red-400 hover:border-red-500/40 hover:bg-red-950/30"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              </div>
            ))}
          </div>

          {/* Desktop Table (>= 640px) */}
          <div className="hidden overflow-hidden rounded-lg border border-[#1e293b] bg-[#0f172a] sm:block">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#1e293b] bg-[#131b2e] text-[#94a3b8]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Volume</th>
                  <th className="px-4 py-2.5 font-medium">Files</th>
                  <th className="px-4 py-2.5 font-medium">Used</th>
                  <th className="px-4 py-2.5 font-medium">Limit</th>
                  <th className="px-4 py-2.5 font-medium">Created</th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1e293b]">
                {filteredVolumes.map((vol) => (
                  <tr key={vol.name} className="h-11 hover:bg-[#131b2e]">
                    <td className="px-4 font-mono font-medium text-[#f1f5f9]">{vol.name}</td>
                    <td className="px-4 font-mono text-[#cbd5e1] tabular-nums">
                      {vol.fileCount}
                    </td>
                    <td className="px-4 font-mono text-[#cbd5e1] tabular-nums">
                      {formatBytes(vol.sizeBytes)}
                    </td>
                    <td className="px-4 font-mono text-[#94a3b8] tabular-nums">
                      {vol.sizeLimitMib} MiB
                    </td>
                    <td className="px-4 font-mono text-[#94a3b8] tabular-nums">
                      {new Date(vol.createdAt).toLocaleDateString()}
                    </td>
                    <td className="px-4 text-right">
                      <button
                        type="button"
                        onClick={() => requestDelete(vol)}
                        className="inline-flex items-center gap-1 rounded border border-[#293548] bg-[#090d16] px-2.5 py-1 text-xs font-medium text-red-400 hover:border-red-500/40 hover:bg-red-950/30"
                      >
                        <Trash2 className="h-3 w-3" />
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
