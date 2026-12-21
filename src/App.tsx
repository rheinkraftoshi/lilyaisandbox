import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  KeyRound,
  Layers,
  Lock,
  Menu,
  Plus,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import { api, setAuthToken, setUnauthorizedHandler } from './api';
import { CommandPalette, type AppSection } from './components/CommandPalette';
import { ConfirmDialog } from './components/ConfirmDialog';
import { CreateSandboxModal } from './components/CreateSandboxModal';
import { KeysView } from './components/KeysView';
import { McpDebuggerPanel } from './components/McpDebuggerPanel';
import { PlaygroundView } from './components/PlaygroundView';
import { SandboxView, type SandboxTab } from './components/SandboxView';
import { ToastContainer } from './components/ToastContainer';
import { UnlockScreen } from './components/UnlockScreen';
import type {
  AuthMode,
  ConfirmState,
  MaskedKeyEntry,
  McpTraceEntry,
  ProviderSchema,
  SandboxRecord,
  SnapshotRecord,
  ToastItem,
  VaultStatus,
  VolumeRecord,
} from './types';

const MENU_ITEMS: Array<{
  id: AppSection;
  label: string;
  description: string;
  Icon: typeof Layers;
}> = [
  {
    id: 'sandbox',
    label: 'Sandbox',
    description: 'Manage instances, config, secrets, snapshots & volumes',
    Icon: Layers,
  },
  {
    id: 'playground',
    label: 'Playground',
    description: 'Run shell commands & edit workspace files',
    Icon: Terminal,
  },
  {
    id: 'mcp',
    label: 'MCP',
    description: 'JSON-RPC tools debugger & client config export',
    Icon: Wrench,
  },
  {
    id: 'keys',
    label: 'Keys',
    description: 'Provider credentials, failover order & encrypted HF vault',
    Icon: KeyRound,
  },
];

export function App() {
  const [authChecking, setAuthChecking] = useState(true);
  const [authMode, setAuthMode] = useState<AuthMode>('env');
  const [authenticated, setAuthenticated] = useState(false);

  const [activeSection, setActiveSection] = useState<AppSection>('sandbox');
  const [sandboxTab, setSandboxTab] = useState<SandboxTab>('overview');
  const [menuOpen, setMenuOpen] = useState(false);

  const [sandboxes, setSandboxes] = useState<SandboxRecord[]>([]);
  const [selectedName, setSelectedName] = useState<string>('');
  const [snapshots, setSnapshots] = useState<SnapshotRecord[]>([]);
  const [volumes, setVolumes] = useState<VolumeRecord[]>([]);
  const [providers, setProviders] = useState<ProviderSchema[]>([]);
  const [keys, setKeys] = useState<MaskedKeyEntry[]>([]);
  const [vault, setVault] = useState<VaultStatus | null>(null);
  const [loading, setLoading] = useState(true);

  const [switcherOpen, setSwitcherOpen] = useState(false);
  const switcherRef = useRef<HTMLDivElement>(null);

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

  const resetLockedState = useCallback(() => {
    setAuthToken(null);
    setAuthenticated(false);
    setMenuOpen(false);
    setPaletteOpen(false);
    setCreateModalOpen(false);
    setSwitcherOpen(false);
    setKeys([]);
    setVault(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      resetLockedState();
      notify('info', 'Session locked', 'Enter your passcode to continue.');
    });
    return () => setUnauthorizedHandler(null);
  }, [resetLockedState, notify]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const status = await api.getAuthStatus();
        if (cancelled) return;
        setAuthMode(status.mode);
        setAuthenticated(status.authenticated);
      } catch {
        if (!cancelled) {
          setAuthenticated(false);
        }
      } finally {
        if (!cancelled) setAuthChecking(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [sbRes, volRes, snapRes, keyRes] = await Promise.all([
        api.listSandboxes(),
        api.listVolumes(),
        api.listSnapshots(),
        api.listKeys(),
      ]);
      setSandboxes(sbRes.sandboxes);
      setVolumes(volRes.volumes);
      setSnapshots(snapRes.snapshots);
      setProviders(keyRes.providers);
      setKeys(keyRes.keys);
      setVault(keyRes.vault);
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
    if (authenticated) {
      setLoading(true);
      void loadAll();
    }
  }, [authenticated, loadAll]);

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
    if (!authenticated) return;
    const handleGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setMenuOpen(false);
        setPaletteOpen((prev) => !prev);
      } else if (e.key === 'Escape' && menuOpen) {
        e.preventDefault();
        setMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleGlobalKey);
    return () => window.removeEventListener('keydown', handleGlobalKey);
  }, [authenticated, menuOpen]);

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
    setMenuOpen(false);
    setCreateTemplateId(templateId);
    setCreateModalOpen(true);
  }, []);

  const handleCreateSandbox = async (
    payload: Parameters<typeof api.createSandbox>[0]
  ) => {
    const res = await api.createSandbox(payload);
    await loadAll();
    setSelectedName(res.sandbox.name);
    if (res.failoverAttempts && res.failoverAttempts.length > 0) {
      notify(
        'info',
        'Sandbox created via failover',
        `${res.sandbox.name} provisioned on ${res.sandbox.routing.keyLabel} after ${res.failoverAttempts.length} failed ${res.failoverAttempts.length === 1 ? 'attempt' : 'attempts'}.`
      );
    } else {
      notify(
        'success',
        'Sandbox created',
        `${res.sandbox.name} on ${res.sandbox.routing.providerName}`
      );
    }
  };

  const handleToggleStatus = useCallback(
    async (name: string, currentStatus: SandboxRecord['status']) => {
      try {
        if (currentStatus === 'running') {
          await api.stopSandbox(name);
          notify('info', 'Sandbox stopped', name);
        } else {
          await api.startSandbox(name);
          notify('success', 'Sandbox started', name);
        }
        await loadAll();
      } catch (err) {
        notify(
          'error',
          'Status update failed',
          err instanceof Error ? err.message : String(err)
        );
      }
    },
    [loadAll, notify]
  );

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

  const handleLock = async () => {
    try {
      await api.logout();
    } catch {
      // Ignore logout transport errors and still clear local memory token
    }
    resetLockedState();
    notify('info', 'Workspace locked');
  };

  const navigateTo = (section: AppSection) => {
    setActiveSection(section);
    setMenuOpen(false);
  };

  if (authChecking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0a0b0e] text-[#71717a]">
        <div className="text-xs font-medium">Checking session...</div>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <>
        <UnlockScreen
          mode={authMode}
          onUnlocked={(nextMode) => {
            setAuthMode(nextMode);
            setAuthenticated(true);
          }}
        />
        <ToastContainer
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
      </>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#0a0b0e] text-[#f4f4f5]">
      {/* Minimal Single-Row Header */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0a0b0e]/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-3 px-4 sm:gap-8 sm:px-6">
          {/* Left: Top-left Triple-Stack Menu Icon + Brand Wordmark */}
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Open navigation menu"
              aria-expanded={menuOpen}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-[#12141a] text-[#f4f4f5] transition-colors hover:bg-[#181b23] sm:h-9 sm:w-9"
            >
              <Menu className="h-[18px] w-[18px]" />
            </button>
            <button
              type="button"
              onClick={() => navigateTo('sandbox')}
              className="truncate text-sm font-bold tracking-tight text-[#f4f4f5] whitespace-nowrap"
            >
              lilyaisandbox
            </button>
          </div>

          {/* Center (Desktop): 4 Clean Navigation Links */}
          <nav
            aria-label="Primary"
            className="hidden items-center gap-7 md:flex"
          >
            {MENU_ITEMS.map(({ id, label }) => {
              const active = activeSection === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => navigateTo(id)}
                  className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'text-[#f4f4f5]'
                      : 'text-[#a1a1aa] hover:text-[#f4f4f5]'
                  }`}
                >
                  {label}
                  {active && (
                    <span className="absolute right-0 -bottom-[17px] left-0 h-[2px] bg-[#f4f4f5]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right: Active Sandbox Switcher */}
          <div className="relative shrink-0" ref={switcherRef}>
            <button
              type="button"
              onClick={() => setSwitcherOpen((v) => !v)}
              aria-expanded={switcherOpen}
              className="inline-flex h-10 max-w-[160px] items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#12141a] px-3 text-xs font-medium text-[#f4f4f5] transition-colors hover:border-white/[0.16] whitespace-nowrap sm:h-9 sm:max-w-[210px]"
            >
              <span className="truncate font-mono">
                {selectedSandbox ? selectedSandbox.name : 'No sandbox'}
              </span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#71717a]" />
            </button>

            {switcherOpen && (
              <div className="absolute top-11 right-0 z-40 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-white/[0.12] bg-[#12141a] shadow-2xl">
                <div className="flex items-center justify-between border-b border-white/[0.08] px-3.5 py-2.5">
                  <span className="text-xs font-medium text-[#a1a1aa]">
                    Sandboxes ({sandboxes.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSwitcherOpen(false);
                      openCreateModal();
                    }}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#f4f4f5] hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    New
                  </button>
                </div>
                <div className="max-h-72 overflow-y-auto p-1.5">
                  {sandboxes.length === 0 ? (
                    <div className="px-3 py-4 text-xs text-[#71717a]">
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
                            setSwitcherOpen(false);
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition-colors ${
                            isSelected
                              ? 'bg-[#181b23] text-[#f4f4f5]'
                              : 'text-[#a1a1aa] hover:bg-[#181b23]/60 hover:text-[#f4f4f5]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="truncate font-mono text-xs font-medium text-[#f4f4f5]">
                              {sb.name}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 font-mono text-xs text-[#71717a]">
                              <span>{sb.image}</span>
                              <span aria-hidden="true">·</span>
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
                          </div>
                          {isSelected && (
                            <Check className="h-3.5 w-3.5 shrink-0 text-[#f4f4f5]" />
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
      </header>

      {/* Top-Left Navigation Drawer */}
      {menuOpen && (
        <div
          className="fixed inset-0 z-50 flex bg-black/70 backdrop-blur-xs"
          onClick={() => setMenuOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <aside
            className="flex h-full w-72 max-w-[85vw] flex-col border-r border-white/[0.1] bg-[#0e1015] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/[0.08] px-4">
              <span className="text-sm font-bold tracking-tight text-[#f4f4f5]">
                lilyaisandbox
              </span>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label="Close menu"
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-white/[0.08] bg-[#12141a] text-[#a1a1aa] hover:text-[#f4f4f5] sm:h-9 sm:w-9"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <nav className="flex-1 space-y-1 overflow-y-auto p-3" aria-label="Menu list">
              {MENU_ITEMS.map(({ id, label, description, Icon }) => {
                const active = activeSection === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => navigateTo(id)}
                    className={`flex min-h-[54px] w-full items-start gap-3 rounded-lg px-3 py-3 text-left transition-colors ${
                      active
                        ? 'bg-[#181b23] text-[#f4f4f5]'
                        : 'text-[#a1a1aa] hover:bg-[#12141a] hover:text-[#f4f4f5]'
                    }`}
                  >
                    <Icon
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        active ? 'text-[#f4f4f5]' : 'text-[#71717a]'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold">{label}</div>
                      <div className="mt-0.5 text-xs leading-snug text-[#71717a]">
                        {description}
                      </div>
                    </div>
                  </button>
                );
              })}
            </nav>

            <div className="shrink-0 space-y-2.5 border-t border-white/[0.08] p-4">
              {selectedSandbox && (
                <div className="pb-1 text-xs">
                  <div className="text-[#71717a]">Active sandbox</div>
                  <div className="mt-0.5 truncate font-mono font-medium text-[#f4f4f5]">
                    {selectedSandbox.name}
                  </div>
                </div>
              )}
              <button
                type="button"
                onClick={() => openCreateModal()}
                className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#f4f4f5] px-4 text-xs font-semibold text-[#0a0b0e] transition-colors hover:bg-white"
              >
                <Plus className="h-3.5 w-3.5" />
                New Sandbox
              </button>
              <button
                type="button"
                onClick={() => void handleLock()}
                className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-transparent px-4 text-xs font-medium text-[#a1a1aa] transition-colors hover:bg-[#181b23] hover:text-[#f4f4f5]"
              >
                <Lock className="h-3.5 w-3.5" />
                Lock Workspace
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <main className="flex flex-1 flex-col">
        {loading ? (
          <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-8 sm:px-6">
            <div className="h-12 w-64 animate-pulse rounded-lg bg-[#12141a]" />
            <div className="h-px w-full bg-white/[0.06]" />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="h-20 animate-pulse rounded-lg bg-[#12141a]" />
              <div className="h-20 animate-pulse rounded-lg bg-[#12141a]" />
              <div className="h-20 animate-pulse rounded-lg bg-[#12141a]" />
            </div>
            <div className="h-48 animate-pulse rounded-lg bg-[#12141a]" />
          </div>
        ) : activeSection === 'sandbox' ? (
          <SandboxView
            sandboxes={sandboxes}
            selectedSandbox={selectedSandbox}
            snapshots={sandboxSnapshots}
            volumes={volumes}
            keys={keys}
            activeTab={sandboxTab}
            onSelectTab={setSandboxTab}
            onSelectSandbox={(name) => setSelectedName(name)}
            onOpenNewSandbox={openCreateModal}
            onOpenKeys={() => navigateTo('keys')}
            onOpenPlayground={() => setActiveSection('playground')}
            onToggleStatus={handleToggleStatus}
            onQuickSnapshot={handleQuickSnapshot}
            onRefresh={loadAll}
            onNotify={notify}
            onConfirm={setConfirmState}
          />
        ) : activeSection === 'playground' ? (
          !selectedSandbox ? (
            <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center px-6 py-16 text-center">
              <Terminal className="h-8 w-8 text-[#71717a]" />
              <h1 className="mt-4 text-xl font-semibold text-[#f4f4f5]">
                No Sandboxes Available
              </h1>
              <p className="mt-1.5 max-w-md text-sm text-[#a1a1aa]">
                {keys.some((k) => k.enabled)
                  ? 'Create a remote cloud sandbox to run commands and edit workspace files.'
                  : 'Connect a Vercel Sandbox, Upstash Box, Modal, or PandaStack key first.'}
              </p>
              <button
                type="button"
                onClick={() =>
                  keys.some((k) => k.enabled)
                    ? openCreateModal('mcp-tool-sandbox')
                    : navigateTo('keys')
                }
                className="mt-5 inline-flex h-10 items-center gap-2 rounded-lg bg-[#f4f4f5] px-4 text-xs font-semibold text-[#0a0b0e] hover:bg-white"
              >
                <Plus className="h-4 w-4" />
                {keys.some((k) => k.enabled) ? 'New Sandbox' : 'Add Provider Key'}
              </button>
            </div>
          ) : (
            <PlaygroundView
              sandbox={selectedSandbox}
              onRefreshSandbox={loadAll}
              onToggleStatus={() =>
                handleToggleStatus(selectedSandbox.name, selectedSandbox.status)
              }
              onNotify={notify}
              onConfirm={setConfirmState}
            />
          )
        ) : activeSection === 'keys' ? (
          <KeysView
            providers={providers}
            keys={keys}
            vault={vault}
            onRefresh={loadAll}
            onNotify={notify}
            onConfirm={setConfirmState}
          />
        ) : (
          <McpDebuggerPanel
            activeSandbox={selectedSandbox}
            traces={mcpTraces}
            onAddTrace={(trace) =>
              setMcpTraces((prev) => [trace, ...prev].slice(0, 30))
            }
            onClearTraces={() => setMcpTraces([])}
            onWorkspaceMutated={loadAll}
            onNotify={notify}
          />
        )}
      </main>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        sandboxes={sandboxes}
        activeSandbox={selectedSandbox}
        onSelectSandbox={(name) => setSelectedName(name)}
        onNavigateSection={(sec) => setActiveSection(sec)}
        onOpenSandboxTab={(tab) => {
          setSandboxTab(tab);
          setActiveSection('sandbox');
        }}
        onOpenNewSandbox={openCreateModal}
        onToggleStatus={() => {
          if (selectedSandbox) {
            void handleToggleStatus(selectedSandbox.name, selectedSandbox.status);
          }
        }}
        onQuickSnapshot={() => void handleQuickSnapshot()}
      />

      {createModalOpen && (
        <CreateSandboxModal
          initialTemplateId={createTemplateId}
          volumes={volumes}
          keys={keys}
          providers={providers}
          onOpenKeys={() => {
            setCreateModalOpen(false);
            navigateTo('keys');
          }}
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
