import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CornerDownLeft,
  FolderOpen,
  HardDrive,
  Play,
  Plus,
  Search,
  Settings2,
  Square,
  Terminal,
  Wrench,
} from 'lucide-react';
import type { SandboxRecord } from '../types';
import { STARTER_TEMPLATES } from '../templates';
import type { SettingsSection } from './SettingsPage';

export interface PaletteAction {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: 'sandbox' | 'action' | 'template' | 'nav' | 'mcp' | 'files';
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  sandboxes: SandboxRecord[];
  activeSandbox: SandboxRecord | null;
  onSelectSandbox: (name: string) => void;
  onOpenRunner: () => void;
  onOpenFiles: () => void;
  onOpenSettings: (section: SettingsSection) => void;
  onOpenNewSandbox: (templateId?: string) => void;
  onToggleStatus: () => void;
  onQuickSnapshot: () => void;
}

export function CommandPalette({
  open,
  onClose,
  sandboxes,
  activeSandbox,
  onSelectSandbox,
  onOpenRunner,
  onOpenFiles,
  onOpenSettings,
  onOpenNewSandbox,
  onToggleStatus,
  onQuickSnapshot,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  const actions = useMemo<PaletteAction[]>(() => {
    const list: PaletteAction[] = [];

    if (activeSandbox) {
      list.push(
        {
          id: 'act-toggle-status',
          group: 'Active Sandbox',
          label:
            activeSandbox.status === 'running'
              ? `Stop ${activeSandbox.name}`
              : `Start ${activeSandbox.name}`,
          hint: activeSandbox.status,
          icon: 'action',
          run: onToggleStatus,
        },
        {
          id: 'act-files',
          group: 'Active Sandbox',
          label: `Open Files Drawer for ${activeSandbox.name}`,
          hint: 'Cmd+B',
          icon: 'files',
          run: () => {
            onOpenRunner();
            onOpenFiles();
          },
        },
        {
          id: 'act-snapshot',
          group: 'Active Sandbox',
          label: `Capture snapshot of ${activeSandbox.name}`,
          hint: 'Snapshot',
          icon: 'action',
          run: onQuickSnapshot,
        },
        {
          id: 'nav-runner',
          group: 'Navigation',
          label: 'Go to Sandbox Runner',
          icon: 'sandbox',
          run: onOpenRunner,
        },
        {
          id: 'nav-settings-general',
          group: 'Settings',
          label: 'Settings: General, Fork & Destroy',
          icon: 'nav',
          run: () => onOpenSettings('general'),
        },
        {
          id: 'nav-settings-env',
          group: 'Settings',
          label: 'Settings: Environment & Secrets',
          icon: 'nav',
          run: () => onOpenSettings('env'),
        },
        {
          id: 'nav-settings-snapshots',
          group: 'Settings',
          label: 'Settings: Snapshots',
          icon: 'nav',
          run: () => onOpenSettings('snapshots'),
        }
      );
    }

    list.push(
      {
        id: 'nav-settings-volumes',
        group: 'Settings',
        label: 'Settings: Persistent Volumes',
        icon: 'nav',
        run: () => onOpenSettings('volumes'),
      },
      {
        id: 'nav-settings-mcp',
        group: 'Settings',
        label: 'Settings: MCP Debugger & SDK Export',
        hint: '/api/mcp',
        icon: 'mcp',
        run: () => onOpenSettings('mcp'),
      },
      {
        id: 'nav-new-sandbox',
        group: 'Create',
        label: 'New Sandbox...',
        hint: 'Custom',
        icon: 'template',
        run: () => onOpenNewSandbox(),
      },
      ...STARTER_TEMPLATES.map((tpl) => ({
        id: `tpl-${tpl.id}`,
        group: 'Starter Templates',
        label: `Create from template: ${tpl.name}`,
        hint: tpl.image,
        icon: 'template' as const,
        run: () => onOpenNewSandbox(tpl.id),
      }))
    );

    for (const sb of sandboxes) {
      list.push({
        id: `sb-${sb.name}`,
        group: 'Switch Sandbox',
        label: sb.name,
        hint: `${sb.image} · ${sb.status}`,
        icon: 'sandbox',
        run: () => {
          onSelectSandbox(sb.name);
          onOpenRunner();
        },
      });
    }

    return list;
  }, [
    activeSandbox,
    sandboxes,
    onToggleStatus,
    onOpenRunner,
    onOpenFiles,
    onQuickSnapshot,
    onOpenSettings,
    onOpenNewSandbox,
    onSelectSandbox,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) =>
        a.label.toLowerCase().includes(q) ||
        a.group.toLowerCase().includes(q) ||
        (a.hint && a.hint.toLowerCase().includes(q))
    );
  }, [actions, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0
        );
      } else if (e.key === 'Enter') {
        const chosen = filtered[activeIndex];
        if (chosen) {
          e.preventDefault();
          chosen.run();
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, filtered, activeIndex, onClose]);

  if (!open) return null;

  const renderIcon = (item: PaletteAction) => {
    if (item.id === 'act-toggle-status') {
      return activeSandbox?.status === 'running' ? (
        <Square className="h-4 w-4 text-amber-400" />
      ) : (
        <Play className="h-4 w-4 text-emerald-400" />
      );
    }
    if (item.id === 'act-snapshot') return <Camera className="h-4 w-4 text-[#94a3b8]" />;
    if (item.icon === 'files') return <FolderOpen className="h-4 w-4 text-[#8b5cf6]" />;
    if (item.icon === 'template') return <Plus className="h-4 w-4 text-[#8b5cf6]" />;
    if (item.icon === 'mcp') return <Wrench className="h-4 w-4 text-[#8b5cf6]" />;
    if (item.icon === 'sandbox') return <Terminal className="h-4 w-4 text-[#94a3b8]" />;
    if (item.icon === 'nav') return <Settings2 className="h-4 w-4 text-[#94a3b8]" />;
    return <HardDrive className="h-4 w-4 text-[#94a3b8]" />;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/75 px-4 pt-20"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-xl border border-[#293548] bg-[#0f172a] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-[#1e293b] px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-[#64748b]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search sandboxes, templates, files, or settings..."
            className="w-full bg-transparent text-sm text-[#f1f5f9] placeholder-[#64748b] focus:outline-none"
          />
          <span className="font-mono text-xs text-[#64748b]">ESC</span>
        </div>

        <div className="max-h-96 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="px-3 py-8 text-center text-sm text-[#64748b]">
              No matching commands or sandboxes.
            </div>
          ) : (
            filtered.map((item, idx) => {
              const active = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    item.run();
                    onClose();
                  }}
                  className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                    active ? 'bg-[#1e293b] text-[#f1f5f9]' : 'text-[#cbd5e1] hover:bg-[#131b2e]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    {renderIcon(item)}
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{item.label}</div>
                      <div className="text-xs text-[#64748b]">{item.group}</div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {item.hint && (
                      <span className="font-mono text-xs text-[#64748b]">{item.hint}</span>
                    )}
                    {active && <CornerDownLeft className="h-3.5 w-3.5 text-[#8b5cf6]" />}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
