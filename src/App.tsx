import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Play,
  Plus,
  Settings,
  Square,
  Terminal,
} from 'lucide-react';
import { api } from './api';
import { CommandPalette } from './components/CommandPalette';
import { ConfirmDialog } from './components/ConfirmDialog';
import { CreateSandboxModal } from './components/CreateSandboxModal';
import { FileDrawer } from './components/FileDrawer';
import { SandboxRunner } from './components/SandboxRunner';
import { SettingsPage, type SettingsSection } from './components/SettingsPage';
import { ToastContainer } from './components/ToastContainer';
import type {
  ConfirmState,
  McpTraceEntry,
  SandboxRecord,
  SnapshotRecord,
  ToastItem,
  VolumeRecord,
} from './types';

type ActiveView = 'runner' | 'settings';

export function App() {
  const [activeView, setActiveView] = useState<ActiveView>('runner');
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('general');

  const [sandboxes, setSandboxes] = useState<SandboxRecord[]>([]);
  const [selectedName, setSelectedName] = useState<string>('');
  const [snapshots, setSnapshots] = useState<SnapshotRecord[]>([]);
  const [volumes, setVolumes] = useState<VolumeRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [switcherOpen, setSwitcherOpen] = useState(false);
  const switcherRef = useRef<HTMLDivElement>(null);

  const [fileDrawerOpen, setFileDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createTemplateId, setCreateTemplateId] = useState<string | undefined>(undefined);
  const [mcpTraces, setMcpTraces] = useState<McpTraceEntry[]>([]);

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);

  const notify = useCallback(
    (tone: ToastItem['tone'], title: string, detail?: string) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, tone, title, detail }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3600);
    },
    []
  );

  const loadAll = useCallback(async () => {
    try {
      const [sbRes, volRes, snapRes] = await Promise.all([
        api.listSandboxes(),
        api.listVolumes(),
        api.listSnapshots(),
      ]);
      setSandboxes(sbRes.sandboxes);
      setVolumes(volRes.volumes);
      setSnapshots(snapRes.snapshots);
      setSelectedName((prev) => {
        if (prev && sbRes.sandboxes.some((s) => s.name === prev)) return prev;
        return sbRes.sandboxes[0]?.name ?? '';
      });
    } catch (err) {
      notify(
        'error',
        'Failed to load workspace',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        switcherRef.current &&
        !switcherRef.current.contains(e.target as Node)
      ) {
        setSwitcherOpen(false);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    const handleGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        if (activeView === 'runner') {
          e.preventDefault();
          setFileDrawerOpen((prev) => !prev);
        }
      }
    };
    window.addEventListener('keydown', handleGlobalKey);
    return () => window.removeEventListener('keydown', handleGlobalKey);
  }, [activeView]);

  const selectedSandbox = useMemo(
    () => sandboxes.find((s) => s.name === selectedName) ?? sandboxes[0] ?? null,
    [sandboxes, selectedName]
  );

  const sandboxSnapshots = useMemo(
    () =>
      selectedSandbox
        ? snapshots.filter((s) => s.sandboxName === selectedSandbox.name)
        : [],
    [snapshots, selectedSandbox]
  );

  const openCreateModal = useCallback((templateId?: string) => {
    setCreateTemplateId(templateId);
    setCreateModalOpen(true);
  }, []);

  const handleCreateSandbox = async (
    payload: Parameters<typeof api.createSandbox>[0]
  ) => {
    const res = await api.createSandbox(payload);
    await loadAll();
    setSelectedName(res.sandbox.name);
    setActiveView('runner');
    notify('success', 'Sandbox created', res.sandbox.name);
  };

  const handleToggleStatus = useCallback(async () => {
    if (!selectedSandbox) return;
    try {
      if (selectedSandbox.status === 'running') {
        await api.stopSandbox(selectedSandbox.name);
        notify('info', 'Sandbox stopped', selectedSandbox.name);
      } else {
        await api.startSandbox(selectedSandbox.name);
        notify('success', 'Sandbox started', selectedSandbox.name);
      }
      await loadAll();
    } catch (err) {
      notify(
        'error',
        'Status update failed',
        err instanceof Error ? err.message : String(err)
      );
    }
  }, [selectedSandbox, loadAll, notify]);

  const handleQuickSnapshot = useCallback(async () => {
    if (!selectedSandbox) return;
    try {
      const res = await api.createSnapshot(selectedSandbox.name);
      await loadAll();
      notify('success', 'Snapshot captured', res.snapshot.label);
    } catch (err) {
      notify(
        'error',
        'Snapshot failed',
        err instanceof Error ? err.message : String(err)
      );
    }
  }, [selectedSandbox, loadAll, notify]);

  return (
    <div className="flex min-h-screen flex-col bg-[#090d16] text-[#f1f5f9]">
      {/* Minimal Aligned Top Header: 2 clean rows on mobile, 1 row on desktop */}
      <header className="z-30 border-b border-[#1e293b] bg-[#0f172a] sm:sticky sm:top-0">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-2.5 px-4 py-3 sm:h-14 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-6 sm:py-0">
          {/* Row 1 (Mobile) / Left (Desktop): Brand + Sandbox Switcher */}
          <div className="flex min-w-0 items-center justify-between gap-3 sm:justify-start sm:gap-4">
            <button
              type="button"
              onClick={() => setActiveView('runner')}
              className="text-sm font-bold tracking-tight text-[#f1f5f9] whitespace-nowrap shrink-0"
            >
              lilyaisandbox
            </button>

            <div className="relative min-w-0" ref={switcherRef}>
              <button
                type="button"
                onClick={() => setSwitcherOpen((v) => !v)}
                aria-expanded={switcherOpen}
                className="inline-flex h-10 max-w-[190px] items-center justify-between gap-2 rounded-lg border border-[#293548] bg-[#090d16] px-3 text-xs font-medium text-[#f1f5f9] hover:border-[#334155] whitespace-nowrap shrink-0 sm:h-9 sm:max-w-[220px]"
              >
                <span className="truncate font-mono">
                  {selectedSandbox ? selectedSandbox.name : 'No sandbox'}
                </span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#64748b]" />
              </button>

              {switcherOpen && (
                <div className="absolute top-11 right-0 z-40 w-72 overflow-hidden rounded-xl border border-[#293548] bg-[#0f172a] shadow-2xl sm:right-auto sm:left-0">
                  <div className="border-b border-[#1e293b] px-3 py-2 text-xs font-medium text-[#64748b]">
                    Switch Sandbox ({sandboxes.length})
                  </div>
                  <div className="max-h-72 overflow-y-auto p-1.5">
                    {sandboxes.length === 0 ? (
                      <div className="px-3 py-4 text-xs text-[#64748b]">
                        No sandboxes yet.
                      </div>
                    ) : (
                      sandboxes.map((sb) => {
                        const isSelected = selectedSandbox?.name === sb.name;
                        return (
                          <button
                            key={sb.id}
                            type="button"
                            onClick={() => {
                              setSelectedName(sb.name);
                              setActiveView('runner');
                              setSwitcherOpen(false);
                            }}
                            className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition-colors ${
                              isSelected
                                ? 'bg-[#1e293b] text-[#f1f5f9]'
                                : 'text-[#cbd5e1] hover:bg-[#131b2e]'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="truncate font-mono text-xs font-medium">
                                {sb.name}
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 font-mono text-xs text-[#64748b]">
                                <span>{sb.image}</span>
                                <span aria-hidden="true">·</span>
                                <span
                                  className={
                                    sb.status === 'running'
                                      ? 'text-emerald-400'
                                      : 'text-amber-400'
                                  }
                                >
                                  {sb.status}
                                </span>
                              </div>
                            </div>
                            {isSelected && (
                              <Check className="h-3.5 w-3.5 shrink-0 text-[#8b5cf6]" />
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Row 2 (Mobile) / Right (Desktop): Start/Stop, New, Settings */}
          <div
            className={`grid gap-2 sm:flex sm:shrink-0 sm:items-center sm:gap-2.5 ${
              selectedSandbox ? 'grid-cols-3' : 'grid-cols-2'
            }`}
          >
            {selectedSandbox && (
              <button
                type="button"
                onClick={() => void handleToggleStatus()}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-[#293548] bg-[#131b2e] px-3 text-xs font-medium text-[#f1f5f9] hover:bg-[#1e293b] whitespace-nowrap shrink-0 sm:h-9 sm:px-3.5"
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

            <button
              type="button"
              onClick={() => openCreateModal()}
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#8b5cf6] px-3 text-xs font-semibold text-white hover:bg-[#7c3aed] whitespace-nowrap shrink-0 sm:h-9 sm:px-3.5"
            >
              <Plus className="h-3.5 w-3.5" />
              New
            </button>

            <button
              type="button"
              onClick={() => {
                setFileDrawerOpen(false);
                setActiveView((v) => (v === 'settings' ? 'runner' : 'settings'));
              }}
              className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-medium whitespace-nowrap shrink-0 transition-colors sm:h-9 sm:px-3.5 ${
                activeView === 'settings'
                  ? 'border-[#8b5cf6] bg-[#8b5cf6]/15 text-[#ede9fe]'
                  : 'border-[#293548] bg-[#131b2e] text-[#cbd5e1] hover:bg-[#1e293b] hover:text-[#f1f5f9]'
              }`}
            >
              <Settings className="h-3.5 w-3.5" />
              Settings
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex flex-1 flex-col">
        {loading ? (
          <div className="mx-auto w-full max-w-5xl space-y-4 px-6 py-8">
            <div className="h-16 animate-pulse rounded-xl bg-[#0f172a]" />
            <div className="h-28 animate-pulse rounded-xl bg-[#0f172a]" />
            <div className="h-48 animate-pulse rounded-xl bg-[#0f172a]" />
          </div>
        ) : activeView === 'settings' ? (
          <SettingsPage
            section={settingsSection}
            onSelectSection={setSettingsSection}
            sandbox={selectedSandbox}
            snapshots={sandboxSnapshots}
            volumes={volumes}
            mcpTraces={mcpTraces}
            onAddTrace={(trace) =>
              setMcpTraces((prev) => [trace, ...prev].slice(0, 30))
            }
            onClearTraces={() => setMcpTraces([])}
            onBackToRunner={() => setActiveView('runner')}
            onRefresh={loadAll}
            onSelectSandbox={(name) => setSelectedName(name)}
            onNotify={notify}
            onConfirm={setConfirmState}
          />
        ) : !selectedSandbox ? (
          <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center px-6 py-16 text-center">
            <Terminal className="h-8 w-8 text-[#64748b]" />
            <h1 className="mt-4 text-xl font-semibold text-[#f1f5f9]">
              No Sandboxes Available
            </h1>
            <p className="mt-1.5 max-w-md text-sm text-[#94a3b8]">
              Create a new sandbox workspace to run commands and manage files.
            </p>
            <button
              type="button"
              onClick={() => openCreateModal('mcp-tool-sandbox')}
              className="mt-5 inline-flex h-9 items-center gap-2 rounded-lg bg-[#8b5cf6] px-4 text-xs font-semibold text-white hover:bg-[#7c3aed]"
            >
              <Plus className="h-4 w-4" />
              New Sandbox
            </button>
          </div>
        ) : (
          <SandboxRunner
            sandbox={selectedSandbox}
            onRefreshSandbox={loadAll}
            onOpenFiles={() => setFileDrawerOpen(true)}
            onNotify={notify}
          />
        )}
      </main>

      {selectedSandbox && (
        <FileDrawer
          open={fileDrawerOpen && activeView === 'runner'}
          sandboxName={selectedSandbox.name}
          onClose={() => setFileDrawerOpen(false)}
          onNotify={notify}
          onConfirm={setConfirmState}
        />
      )}

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        sandboxes={sandboxes}
        activeSandbox={selectedSandbox}
        onSelectSandbox={(name) => setSelectedName(name)}
        onOpenRunner={() => setActiveView('runner')}
        onOpenFiles={() => setFileDrawerOpen(true)}
        onOpenSettings={(sec) => {
          setFileDrawerOpen(false);
          setSettingsSection(sec);
          setActiveView('settings');
        }}
        onOpenNewSandbox={openCreateModal}
        onToggleStatus={() => void handleToggleStatus()}
        onQuickSnapshot={() => void handleQuickSnapshot()}
      />

      {createModalOpen && (
        <CreateSandboxModal
          initialTemplateId={createTemplateId}
          volumes={volumes}
          onClose={() => setCreateModalOpen(false)}
          onCreate={handleCreateSandbox}
        />
      )}

      <ConfirmDialog
        state={confirmState}
        onClose={() => setConfirmState(null)}
      />

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}

export default App;
