import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  ConfirmState,
  MaskedKeyEntry,
  ProviderId,
  ProviderSchema,
  VaultStatus,
} from '../types';

interface KeysViewProps {
  providers: ProviderSchema[];
  keys: MaskedKeyEntry[];
  vault: VaultStatus | null;
  onRefresh: () => Promise<void>;
  onNotify: (tone: 'success' | 'error' | 'info', title: string, detail?: string) => void;
  onConfirm: (state: ConfirmState) => void;
}

function computeNextAutoLabel(
  provider: ProviderSchema,
  rawLabel: string,
  keys: MaskedKeyEntry[],
  excludeId?: string
): string {
  const base = rawLabel.trim() || provider.name;
  const taken = new Set(
    keys
      .filter((k) => k.provider === provider.id && k.id !== excludeId)
      .map((k) => k.label.trim().toLowerCase())
  );
  if (!taken.has(base.toLowerCase())) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`.toLowerCase())) n += 1;
  return `${base} ${n}`;
}

function getVaultTone(state?: VaultStatus['state']): {
  label: string;
  textClass: string;
  Icon: typeof ShieldCheck;
} {
  if (state === 'synced') {
    return { label: 'Encrypted & synced', textClass: 'text-emerald-400', Icon: ShieldCheck };
  }
  if (state === 'public_repo_blocked') {
    return { label: 'Public repo blocked', textClass: 'text-red-400', Icon: ShieldAlert };
  }
  if (state === 'sync_error') {
    return { label: 'Sync error', textClass: 'text-red-400', Icon: ShieldAlert };
  }
  if (state === 'local_memory') {
    return { label: 'Server memory only', textClass: 'text-amber-400', Icon: ShieldAlert };
  }
  return { label: 'Vault not connected', textClass: 'text-amber-400', Icon: ShieldAlert };
}

export function KeysView({
  providers,
  keys,
  vault,
  onRefresh,
  onNotify,
  onConfirm,
}: KeysViewProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingKey, setEditingKey] = useState<MaskedKeyEntry | null>(null);
  const [selectedProviderId, setSelectedProviderId] = useState<ProviderId>(
    providers[0]?.id ?? 'pandastack'
  );
  const [label, setLabel] = useState('');
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [revealedFields, setRevealedFields] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [pushing, setPushing] = useState(false);

  const activeProvider = useMemo(
    () => providers.find((p) => p.id === selectedProviderId) ?? providers[0],
    [providers, selectedProviderId]
  );

  const enabledCount = useMemo(() => keys.filter((k) => k.enabled).length, [keys]);

  const labelPreview = useMemo(() => {
    if (!activeProvider) return '';
    return computeNextAutoLabel(activeProvider, label, keys, editingKey?.id);
  }, [activeProvider, label, keys, editingKey]);

  const openAddModal = () => {
    const initialProvider = providers[0]?.id ?? 'pandastack';
    setEditingKey(null);
    setSelectedProviderId(initialProvider);
    setLabel('');
    setFieldValues({});
    setRevealedFields({});
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (entry: MaskedKeyEntry) => {
    const schema = providers.find((p) => p.id === entry.provider);
    const initialFields: Record<string, string> = {};
    if (schema) {
      for (const f of schema.fields) {
        // Non-secret fields (teamId, projectId, baseUrl, tokenId) can be prefilled; secrets stay empty to preserve existing value.
        initialFields[f.key] = f.secret ? '' : entry.maskedFields[f.key] || '';
      }
    }
    setEditingKey(entry);
    setSelectedProviderId(entry.provider);
    setLabel(entry.label);
    setFieldValues(initialFields);
    setRevealedFields({});
    setFormError(null);
    setModalOpen(true);
  };

  const handleProviderChange = (nextId: ProviderId) => {
    setSelectedProviderId(nextId);
    setFieldValues({});
    setRevealedFields({});
    setFormError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProvider) return;
    setFormError(null);

    // Client-side required field check (respects secret preservation on edit)
    for (const field of activeProvider.fields) {
      const val = (fieldValues[field.key] || '').trim();
      const canPreserve = Boolean(editingKey && field.secret && editingKey.maskedFields[field.key]);
      if (field.required && !val && !canPreserve) {
        setFormError(`${activeProvider.name}: ${field.label} is required.`);
        return;
      }
    }

    setSaving(true);
    try {
      if (editingKey) {
        const res = await api.updateKey(editingKey.id, {
          label,
          credentials: fieldValues,
        });
        await onRefresh();
        setModalOpen(false);
        onNotify('success', 'Key updated', res.key.label);
      } else {
        const res = await api.addKey({
          provider: activeProvider.id,
          label,
          credentials: fieldValues,
          enabled: true,
        });
        await onRefresh();
        setModalOpen(false);
        onNotify('success', 'Key saved', res.key.label);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (entry: MaskedKeyEntry) => {
    setBusyId(entry.id);
    try {
      const res = await api.toggleKey(entry.id);
      await onRefresh();
      onNotify(
        'info',
        res.key.enabled ? 'Key enabled' : 'Key disabled',
        res.key.label
      );
    } catch (err) {
      onNotify(
        'error',
        'Toggle failed',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleMove = async (entry: MaskedKeyEntry, direction: 'up' | 'down') => {
    setBusyId(entry.id);
    try {
      await api.moveKey(entry.id, direction);
      await onRefresh();
    } catch (err) {
      onNotify(
        'error',
        'Reorder failed',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleTest = async (entry: MaskedKeyEntry) => {
    setTestingId(entry.id);
    try {
      const res = await api.testKey(entry.id);
      await onRefresh();
      onNotify(
        res.key.lastTestStatus === 'ok' ? 'success' : 'error',
        res.key.lastTestStatus === 'ok' ? 'Check passed' : 'Check failed',
        res.key.lastTestMessage || entry.label
      );
    } catch (err) {
      onNotify(
        'error',
        'Connection check failed',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setTestingId(null);
    }
  };

  const handleDelete = (entry: MaskedKeyEntry) => {
    onConfirm({
      title: `Delete key "${entry.label}"?`,
      description: `Removes ${entry.providerName} credential (${entry.maskedHint}) from routing order and updates the encrypted vault.`,
      confirmLabel: 'Delete Key',
      destructive: true,
      onConfirm: async () => {
        await api.deleteKey(entry.id);
        await onRefresh();
        onNotify('info', 'Key deleted', entry.label);
      },
    });
  };

  const runPullVault = async () => {
    setSyncing(true);
    try {
      const res = await api.syncVault();
      await onRefresh();
      onNotify('success', 'Vault pulled', res.vault.message);
    } catch (err) {
      await onRefresh();
      onNotify(
        'error',
        'Vault pull failed',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setSyncing(false);
    }
  };

  const handleSyncNow = () => {
    if (vault?.state === 'sync_error') {
      onConfirm({
        title: 'Pull vault and overwrite server memory?',
        description:
          'The last vault push failed. Pulling now will replace current in-memory keys, bindings, secrets, and tokens with the last saved copy in Hugging Face. Use Push Vault instead to save local changes.',
        confirmLabel: 'Pull & Overwrite',
        destructive: true,
        onConfirm: runPullVault,
      });
      return;
    }
    void runPullVault();
  };

  const handlePushVault = async () => {
    setPushing(true);
    try {
      const res = await api.pushVault();
      await onRefresh();
      onNotify('success', 'Vault pushed', res.vault.message);
    } catch (err) {
      await onRefresh();
      onNotify(
        'error',
        'Vault push failed',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setPushing(false);
    }
  };

  const vaultMeta = getVaultTone(vault?.state);
  const VaultIcon = vaultMeta.Icon;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 pt-6 pb-16 sm:px-8 sm:pt-8">
      {/* Open Hero Header */}
      <header className="flex flex-col gap-5 border-b border-white/[0.08] pb-7 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs text-[#71717a]">
            <span>Router</span>
            <span aria-hidden="true">/</span>
            <span className="text-[#a1a1aa]">Failover &amp; Vault</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#f4f4f5] sm:text-3xl">
            Keys
          </h1>
          <p className="mt-1.5 text-sm text-[#a1a1aa] tabular-nums">
            {enabledCount} active
            <span className="mx-2 text-[#52525b]" aria-hidden="true">
              ·
            </span>
            {keys.length} total
            <span className="mx-2 text-[#52525b]" aria-hidden="true">
              ·
            </span>
            {providers.length} providers supported
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#f4f4f5] px-4 text-xs font-semibold text-[#0a0b0e] transition-colors hover:bg-white whitespace-nowrap sm:h-9 sm:flex-initial"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Key
          </button>
          <button
            type="button"
            onClick={() => void handlePushVault()}
            disabled={pushing || syncing || !vault?.configured}
            title="Save current in-memory keys, bindings, secrets, and tokens to Hugging Face"
            className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-white/[0.12] bg-transparent px-3.5 text-xs font-medium text-[#f4f4f5] transition-colors hover:bg-[#181b23] whitespace-nowrap disabled:opacity-40 sm:h-9"
          >
            <UploadCloud className={`h-3.5 w-3.5 ${pushing ? 'animate-pulse' : ''}`} />
            {pushing ? 'Pushing...' : 'Push Vault'}
          </button>
          <button
            type="button"
            onClick={handleSyncNow}
            disabled={syncing || pushing || !vault?.configured}
            title="Load the encrypted vault from Hugging Face into server memory"
            className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-white/[0.12] bg-transparent px-3.5 text-xs font-medium text-[#f4f4f5] transition-colors hover:bg-[#181b23] whitespace-nowrap disabled:opacity-40 sm:h-9"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            Pull Vault
          </button>
        </div>
      </header>

      {/* Quiet Vault Status Strip */}
      <section className="flex flex-col gap-3 border-b border-white/[0.08] py-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <VaultIcon className={`mt-0.5 h-4 w-4 shrink-0 ${vaultMeta.textClass}`} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
              <span className={`font-semibold ${vaultMeta.textClass}`}>
                {vaultMeta.label}
              </span>
              {vault?.repo && (
                <>
                  <span aria-hidden="true" className="text-[#52525b]">
                    ·
                  </span>
                  <span className="truncate font-mono text-[#f4f4f5]">
                    {vault.repo}
                  </span>
                  <span aria-hidden="true" className="text-[#52525b]">
                    ·
                  </span>
                  <span className="font-mono text-[#71717a]">{vault.branch}</span>
                </>
              )}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#a1a1aa]">
              {vault?.message ||
                'Connect a private Hugging Face Dataset repo to store AES-256-GCM encrypted keys.'}
            </p>
            {vault && !vault.configured && vault.missingEnvVars.length > 0 && (
              <p className="mt-1.5 font-mono text-[11px] text-[#71717a]">
                Missing server secrets: {vault.missingEnvVars.join(', ')}
              </p>
            )}
          </div>
        </div>
        {vault?.lastSyncedAt && (
          <div className="shrink-0 font-mono text-[11px] text-[#71717a] tabular-nums">
            Synced {new Date(vault.lastSyncedAt).toLocaleString()}
          </div>
        )}
      </section>

      {/* Routing Order List */}
      <section className="mt-7 flex-1">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
          <h2 className="text-sm font-semibold text-[#f4f4f5]">
            Routing order
          </h2>
          <p className="text-xs text-[#71717a]">
            New sandboxes try enabled keys top to bottom and skip keys in cooldown.
          </p>
        </div>

        {keys.length === 0 ? (
          <div className="mt-5 flex flex-col items-center justify-center border-t border-b border-white/[0.08] px-4 py-16 text-center">
            <KeyRound className="h-7 w-7 text-[#71717a]" />
            <h3 className="mt-3 text-base font-semibold text-[#f4f4f5]">
              No provider keys added
            </h3>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[#a1a1aa]">
              Add credentials for PandaStack, Vercel Sandbox, Upstash Box, or Modal. Labels are optional and auto-number automatically when you add another key for the same provider.
            </p>
            <button
              type="button"
              onClick={openAddModal}
              className="mt-5 inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#f4f4f5] px-4 text-xs font-semibold text-[#0a0b0e] transition-colors hover:bg-white"
            >
              <Plus className="h-3.5 w-3.5" />
              Add First Key
            </button>
          </div>
        ) : (
          <div className="mt-4 divide-y divide-white/[0.08] border-t border-b border-white/[0.08]">
            {keys.map((entry, idx) => {
              const isBusy = busyId === entry.id;
              const isTesting = testingId === entry.id;
              const statusLabel = !entry.enabled
                ? 'Disabled'
                : entry.inCooldown
                  ? 'Cooldown'
                  : entry.lastTestStatus === 'error'
                    ? 'Check failed'
                    : entry.lastTestStatus === 'ok'
                      ? 'Verified'
                      : 'Active';
              const statusColor = !entry.enabled
                ? 'text-[#71717a]'
                : entry.inCooldown
                  ? 'text-amber-400'
                  : entry.lastTestStatus === 'error'
                    ? 'text-red-400'
                    : 'text-emerald-400';

              return (
                <div
                  key={entry.id}
                  className="flex flex-col gap-4 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  {/* Left: Priority index + Identity */}
                  <div className="flex min-w-0 items-start gap-3.5">
                    <span className="mt-0.5 w-6 shrink-0 font-mono text-xs font-semibold text-[#71717a] tabular-nums">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span
                          className={`truncate text-sm font-semibold ${
                            entry.enabled ? 'text-[#f4f4f5]' : 'text-[#71717a]'
                          }`}
                        >
                          {entry.label}
                        </span>
                        <span aria-hidden="true" className="text-[#52525b]">
                          ·
                        </span>
                        <span className={`text-xs font-medium ${statusColor}`}>
                          {statusLabel}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-xs text-[#71717a] tabular-nums">
                        <span>{entry.providerName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{entry.isolation}</span>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#a1a1aa]">{entry.maskedHint}</span>
                      </div>
                      {entry.lastTestMessage && (
                        <p className="mt-1.5 text-xs text-[#a1a1aa]">
                          {entry.lastTestMessage}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Right: Actions */}
                  <div className="flex flex-wrap items-center gap-1.5 pl-9 sm:shrink-0 sm:justify-end sm:pl-0">
                    <button
                      type="button"
                      onClick={() => void handleMove(entry, 'up')}
                      disabled={isBusy || idx === 0}
                      aria-label={`Move ${entry.label} up`}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-white/[0.08] text-[#a1a1aa] transition-colors hover:bg-[#181b23] hover:text-[#f4f4f5] disabled:opacity-30 sm:h-8 sm:w-8"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleMove(entry, 'down')}
                      disabled={isBusy || idx === keys.length - 1}
                      aria-label={`Move ${entry.label} down`}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-white/[0.08] text-[#a1a1aa] transition-colors hover:bg-[#181b23] hover:text-[#f4f4f5] disabled:opacity-30 sm:h-8 sm:w-8"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleToggle(entry)}
                      disabled={isBusy}
                      aria-pressed={entry.enabled}
                      className={`inline-flex h-10 items-center rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50 sm:h-8 ${
                        entry.enabled
                          ? 'border-white/[0.14] bg-[#181b23] text-[#f4f4f5] hover:bg-[#202430]'
                          : 'border-white/[0.08] bg-transparent text-[#71717a] hover:text-[#f4f4f5]'
                      }`}
                    >
                      {entry.enabled ? 'Enabled' : 'Disabled'}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleTest(entry)}
                      disabled={isTesting}
                      className="inline-flex h-10 items-center rounded-lg border border-white/[0.08] px-3 text-xs font-medium text-[#f4f4f5] transition-colors hover:bg-[#181b23] whitespace-nowrap disabled:opacity-50 sm:h-8"
                    >
                      {isTesting ? 'Testing...' : 'Test'}
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditModal(entry)}
                      aria-label={`Edit ${entry.label}`}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-white/[0.08] text-[#a1a1aa] transition-colors hover:bg-[#181b23] hover:text-[#f4f4f5] sm:h-8 sm:w-8"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDelete(entry)}
                      aria-label={`Delete ${entry.label}`}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-white/[0.08] text-[#a1a1aa] transition-colors hover:border-red-500/30 hover:bg-red-950/30 hover:text-red-400 sm:h-8 sm:w-8"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Supported Providers Reference Strip */}
      <section className="mt-10 border-t border-white/[0.08] pt-6">
        <h2 className="text-xs font-semibold text-[#a1a1aa]">
          Credential requirements by provider
        </h2>
        <div className="mt-3 grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
          {providers.map((p) => (
            <div key={p.id} className="text-xs">
              <div className="font-medium text-[#f4f4f5]">{p.name}</div>
              <div className="mt-0.5 text-[#71717a]">{p.isolation}</div>
              <div className="mt-1 font-mono text-[11px] text-[#a1a1aa]">
                {p.authSummary}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Add / Edit Key Modal — Dynamically renders exact provider schema */}
      {modalOpen && activeProvider && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="key-modal-title"
          onClick={() => {
            if (!saving) setModalOpen(false);
          }}
        >
          <div
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-white/[0.12] bg-[#0e1015] p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-4">
              <div>
                <h2 id="key-modal-title" className="text-lg font-semibold text-[#f4f4f5]">
                  {editingKey ? `Edit ${editingKey.label}` : 'Add Provider Key'}
                </h2>
                <p className="mt-0.5 text-xs text-[#a1a1aa]">
                  Encrypted server-side with AES-256-GCM. Secrets never return to the browser.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#71717a] hover:bg-[#181b23] hover:text-[#f4f4f5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              {formError && (
                <div className="rounded-lg border border-red-500/40 bg-red-950/30 px-3 py-2 text-xs text-red-300">
                  {formError}
                </div>
              )}

              {/* Provider Selector */}
              <div>
                <label
                  htmlFor="key-provider"
                  className="mb-1.5 block text-xs font-medium text-[#a1a1aa]"
                >
                  Provider
                </label>
                <select
                  id="key-provider"
                  value={selectedProviderId}
                  disabled={Boolean(editingKey)}
                  onChange={(e) => handleProviderChange(e.target.value as ProviderId)}
                  className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#12141a] px-3 text-sm text-[#f4f4f5] focus:border-[#f4f4f5] focus:outline-none disabled:opacity-60 sm:h-9"
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.isolation})
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-[#71717a]">
                  Auth: {activeProvider.authSummary}
                </p>
              </div>

              {/* Optional Label with Auto-Numbering Preview */}
              <div>
                <label
                  htmlFor="key-label"
                  className="mb-1.5 block text-xs font-medium text-[#a1a1aa]"
                >
                  Label (optional)
                </label>
                <input
                  id="key-label"
                  type="text"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder={labelPreview}
                  className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#12141a] px-3 text-sm text-[#f4f4f5] placeholder-[#71717a] focus:border-[#f4f4f5] focus:outline-none sm:h-9"
                />
                <p className="mt-1 text-[11px] text-[#71717a]">
                  Will save as <span className="font-mono text-[#a1a1aa]">{labelPreview}</span>
                </p>
              </div>

              {/* Provider-Specific Credential Fields */}
              <div className="space-y-3 border-t border-white/[0.08] pt-4">
                {activeProvider.fields.map((field) => {
                  const isRevealed = Boolean(revealedFields[field.key]);
                  const existingMask = editingKey?.maskedFields[field.key];
                  const isRequired =
                    field.required && !(editingKey && field.secret && existingMask);
                  const htmlType =
                    field.secret && !isRevealed
                      ? 'password'
                      : field.inputType === 'url'
                        ? 'url'
                        : 'text';

                  return (
                    <div key={field.key}>
                      <label
                        htmlFor={`cred-${field.key}`}
                        className="mb-1.5 flex items-center justify-between text-xs font-medium text-[#a1a1aa]"
                      >
                        <span>
                          {field.label}
                          {isRequired ? ' *' : ''}
                        </span>
                        {editingKey && field.secret && existingMask && (
                          <span className="font-mono text-[11px] text-[#71717a]">
                            Saved: {existingMask}
                          </span>
                        )}
                      </label>
                      <div className="relative">
                        <input
                          id={`cred-${field.key}`}
                          type={htmlType}
                          required={isRequired}
                          value={fieldValues[field.key] || ''}
                          onChange={(e) =>
                            setFieldValues((prev) => ({
                              ...prev,
                              [field.key]: e.target.value,
                            }))
                          }
                          placeholder={
                            editingKey && field.secret && existingMask
                              ? 'Leave blank to keep existing value'
                              : field.placeholder
                          }
                          autoComplete="off"
                          spellCheck={false}
                          className={`h-10 w-full rounded-lg border border-white/[0.12] bg-[#12141a] px-3 font-mono text-xs text-[#f4f4f5] placeholder-[#71717a] focus:border-[#f4f4f5] focus:outline-none sm:h-9 ${
                            field.secret ? 'pr-10' : ''
                          }`}
                        />
                        {field.secret && (
                          <button
                            type="button"
                            onClick={() =>
                              setRevealedFields((prev) => ({
                                ...prev,
                                [field.key]: !prev[field.key],
                              }))
                            }
                            aria-label={isRevealed ? `Hide ${field.label}` : `Show ${field.label}`}
                            className="absolute top-1/2 right-1.5 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-[#71717a] hover:text-[#f4f4f5]"
                          >
                            {isRevealed ? (
                              <EyeOff className="h-3.5 w-3.5" />
                            ) : (
                              <Eye className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                      </div>
                      {field.helper && (
                        <p className="mt-1 text-[11px] text-[#71717a]">{field.helper}</p>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="h-10 rounded-lg border border-white/[0.12] bg-transparent px-4 text-xs font-medium text-[#f4f4f5] hover:bg-[#181b23] whitespace-nowrap sm:h-9"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-10 rounded-lg bg-[#f4f4f5] px-4 text-xs font-semibold text-[#0a0b0e] hover:bg-white whitespace-nowrap disabled:opacity-50 sm:h-9"
                >
                  {saving ? 'Saving...' : editingKey ? 'Save Changes' : 'Save Key'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
