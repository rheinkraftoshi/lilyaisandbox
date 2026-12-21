import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CornerDownLeft,
  HardDrive,
  KeyRound,
  Layers,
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
import type { SandboxTab } from './SandboxView';

export type AppSection = 'sandbox' | 'playground' | 'mcp' | 'keys';

export interface PaletteAction {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: 'sandbox' | 'playground' | 'action' | 'template' | 'config' | 'mcp' | 'keys' | 'volumes';
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  sandboxes: SandboxRecord[];
  activeSandbox: SandboxRecord | null;
  onSelectSandbox: (name: string) => void;
  onNavigateSection: (section: AppSection) => void;
  onOpenSandboxTab: (tab: SandboxTab) => void;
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
  onNavigateSection,
  onOpenSandboxTab,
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
    const list: PaletteAction[] = [
      {
        id: 'nav-sandbox',
        group: 'Menu',
        label: 'Go to Sandbox',
        hint: 'Instances & Config',
        icon: 'sandbox',
        run: () => onNavigateSection('sandbox'),
      },
      {
        id: 'nav-playground',
        group: 'Menu',
        label: 'Go to Playground',
        hint: 'Terminal & Files',
        icon: 'playground',
        run: () => onNavigateSection('playground'),
      },
      {
        id: 'nav-mcp',
        group: 'Menu',
        label: 'Go to MCP',
        hint: '/api/mcp',
        icon: 'mcp',
        run: () => onNavigateSection('mcp'),
      },
      {
        id: 'nav-keys',
        group: 'Menu',
        label: 'Go to Keys',
        hint: 'Providers & Vault',
        icon: 'keys',
        run: () => onNavigateSection('keys'),
      },
    ];

    if (activeSandbox) {
      if (activeSandbox.capabilities.startStop) {
        list.push({
          id: 'act-toggle-status',
          group: 'Active Sandbox',
          label:
            activeSandbox.status === 'running'
              ? `Stop ${activeSandbox.name}`
              : `Start ${activeSandbox.name}`,
          hint: activeSandbox.status,
          icon: 'action',
          run: onToggleStatus,
        });
      }
      if (activeSandbox.capabilities.snapshots) {
        list.push({
          id: 'act-snapshot',
          group: 'Active Sandbox',
          label: `Capture snapshot of ${activeSandbox.name}`,
          hint: 'Snapshot',
          icon: 'action',
          run: onQuickSnapshot,
        });
      }
      list.push(
        {
          id: 'sb-tab-config',
          group: 'Sandbox',
          label: 'Config & Secrets',
          icon: 'config',
          run: () => onOpenSandboxTab('config'),
        },
        {
          id: 'sb-tab-snapshots',
          group: 'Sandbox',
          label: 'Snapshots',
          icon: 'config',
          run: () => onOpenSandboxTab('snapshots'),
        }
      );
    }

    list.push(
      {
        id: 'sb-tab-volumes',
        group: 'Sandbox',
        label: 'Persistent Volumes',
        icon: 'volumes',
        run: () => onOpenSandboxTab('volumes'),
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
        },
      });
    }

    return list;
  }, [
    activeSandbox,
    sandboxes,
    onNavigateSection,
    onToggleStatus,
    onQuickSnapshot,
    onOpenSandboxTab,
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
    if (item.id === 'act-snapshot') return <Camera className="h-4 w-4 text-[#a1a1aa]" />;
    if (item.icon === 'template') return <Plus className="h-4 w-4 text-[#f4f4f5]" />;
    if (item.icon === 'mcp') return <Wrench className="h-4 w-4 text-[#a1a1aa]" />;
    if (item.icon === 'keys') return <KeyRound className="h-4 w-4 text-[#a1a1aa]" />;
    if (item.icon === 'playground') return <Terminal className="h-4 w-4 text-[#a1a1aa]" />;
    if (item.icon === 'sandbox') return <Layers className="h-4 w-4 text-[#a1a1aa]" />;
    if (item.icon === 'config') return <Settings2 className="h-4 w-4 text-[#a1a1aa]" />;
    return <HardDrive className="h-4 w-4 text-[#a1a1aa]" />;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/75 px-4 pt-20 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-xl border border-white/[0.12] bg-[#0e1015] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-white/[0.08] px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-[#71717a]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to Sandbox, Playground, MCP, or templates..."
            className="w-full bg-transparent text-sm text-[#f4f4f5] placeholder-[#71717a] focus:outline-none"
          />
          <span className="font-mono text-xs text-[#71717a]">ESC</span>
        </div>

        <div className="max-h-96 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="px-3 py-8 text-center text-sm text-[#71717a]">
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
                    active ? 'bg-[#181b23] text-[#f4f4f5]' : 'text-[#a1a1aa] hover:bg-[#12141a]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    {renderIcon(item)}
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-[#f4f4f5]">{item.label}</div>
                      <div className="text-xs text-[#71717a]">{item.group}</div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {item.hint && (
                      <span className="font-mono text-xs text-[#71717a]">{item.hint}</span>
                    )}
                    {active && <CornerDownLeft className="h-3.5 w-3.5 text-[#f4f4f5]" />}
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
