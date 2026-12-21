import React, { useEffect, useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { SandboxRecord, SandboxSecret } from '../types';

interface ConfigSecretsPanelProps {
  sandbox: SandboxRecord;
  onUpdated: () => Promise<void>;
  onNotify: (tone: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}

interface EnvRow {
  id: string;
  key: string;
  value: string;
}

interface SecretRow {
  id: string;
  key: string;
  value: string;
  allowHosts: string;
}

export function ConfigSecretsPanel({
  sandbox,
  onUpdated,
  onNotify,
}: ConfigSecretsPanelProps) {
  const [cpus, setCpus] = useState(sandbox.cpus);
  const [memoryMib, setMemoryMib] = useState(sandbox.memoryMib);
  const [allowedHostsText, setAllowedHostsText] = useState(
    (sandbox.allowedHosts ?? []).join(', ')
  );
  const [envRows, setEnvRows] = useState<EnvRow[]>([]);
  const [secretRows, setSecretRows] = useState<SecretRow[]>([]);
  const [saving, setSaving] = useState(false);

  const isVercel = sandbox.routing.provider === 'vercel-sandbox';
  const effectiveMemoryMib =
    sandbox.capabilities.updateConfig && isVercel ? cpus * 2048 : memoryMib;

  useEffect(() => {
    setCpus(sandbox.cpus);
    setMemoryMib(sandbox.memoryMib);
    setAllowedHostsText((sandbox.allowedHosts ?? []).join(', '));
    setEnvRows(
      Object.entries(sandbox.env).map(([key, value], idx) => ({
        id: `env-${idx}-${key}`,
        key,
        value,
      }))
    );
    setSecretRows(
      sandbox.secrets.map((s, idx) => ({
        id: `sec-${idx}-${s.key}`,
        key: s.key,
        value: s.value,
        allowHosts: s.allowHosts.join(', '),
      }))
    );
  }, [sandbox]);

  const addEnvRow = () => {
    setEnvRows((prev) => [
      ...prev,
      { id: `env-${Date.now()}`, key: '', value: '' },
    ]);
  };

  const addSecretRow = () => {
    setSecretRows((prev) => [
      ...prev,
      { id: `sec-${Date.now()}`, key: '', value: '', allowHosts: '*' },
    ]);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const env: Record<string, string> = {};
      for (const row of envRows) {
        const k = row.key.trim();
        if (k) env[k] = row.value;
      }

      const secrets: SandboxSecret[] = [];
      for (const row of secretRows) {
        const k = row.key.trim();
        if (!k) continue;
        secrets.push({
          key: k,
          value: row.value,
          allowHosts: row.allowHosts
            .split(',')
            .map((h) => h.trim())
            .filter(Boolean),
        });
      }

      const payload: Parameters<typeof api.updateSandboxConfig>[1] = {
        cpus,
        memoryMib: effectiveMemoryMib,
        env,
        secrets,
      };
      if (sandbox.capabilities.networkPolicy) {
        payload.allowedHosts = allowedHostsText
          .split(',')
          .map((h) => h.trim())
          .filter(Boolean);
      }

      await api.updateSandboxConfig(sandbox.name, payload);
      await onUpdated();
      onNotify('success', 'Configuration saved', `Updated ${sandbox.name}`);
    } catch (err) {
      onNotify('error', 'Failed to save config', err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold text-[#f4f4f5]">
            Runtime Configuration
          </h2>
          <p className="mt-1 text-xs text-[#71717a]">
            Applies to subsequent commands inside {sandbox.name}. Secret values are masked in output logs.
          </p>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#f4f4f5] px-4 text-xs font-semibold text-[#0a0b0e] transition-colors hover:bg-white whitespace-nowrap shrink-0 disabled:opacity-50 sm:h-9 sm:w-auto"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? 'Saving...' : 'Save Changes'}
        </button>
      </div>

      {/* Compute Resources */}
      <section className="border-t border-white/[0.08] pt-6">
        <h3 className="text-xs font-semibold text-[#f4f4f5]">Compute</h3>
        <p className="mt-1 text-xs text-[#71717a]">
          {sandbox.capabilities.updateConfig
            ? isVercel
              ? `${sandbox.routing.providerName} supports updating vCPUs and allocates 2048 MiB RAM per vCPU automatically.`
              : `${sandbox.routing.providerName} supports updating vCPUs; memory is fixed by the provider tier.`
            : `${sandbox.routing.providerName} does not support live CPU or memory resizing after creation.`}
        </p>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-xs text-[#a1a1aa]">vCPUs</label>
            <input
              type="number"
              min={1}
              max={8}
              disabled={!sandbox.capabilities.updateConfig}
              value={cpus}
              onChange={(e) => setCpus(Number(e.target.value))}
              className="h-10 w-full rounded-lg border border-white/[0.1] bg-[#12141a] px-3 font-mono text-sm text-[#f4f4f5] focus:border-[#f4f4f5] focus:outline-none disabled:opacity-50 sm:h-9"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-[#a1a1aa]">
              Memory (MiB)
            </label>
            <input
              type="number"
              disabled
              value={effectiveMemoryMib}
              readOnly
              className="h-10 w-full rounded-lg border border-white/[0.1] bg-[#12141a] px-3 font-mono text-sm text-[#f4f4f5] focus:border-[#f4f4f5] focus:outline-none disabled:opacity-50 sm:h-9"
            />
          </div>
          <div>
            <div className="mb-1.5 text-xs text-[#a1a1aa]">Mounted Volumes</div>
            <div className="flex h-10 items-center truncate rounded-lg border border-white/[0.06] bg-[#12141a]/60 px-3 font-mono text-xs text-[#a1a1aa] sm:h-9">
              {sandbox.volumes.length > 0
                ? sandbox.volumes.map((v) => `/workspace/volumes/${v}`).join(', ')
                : 'None attached'}
            </div>
          </div>
        </div>
        {sandbox.capabilities.networkPolicy && (
          <div className="mt-4">
            <label
              htmlFor="allowed-hosts-input"
              className="mb-1.5 block text-xs text-[#a1a1aa]"
            >
              Allowed Outbound Hosts (Vercel networkPolicy)
            </label>
            <input
              id="allowed-hosts-input"
              type="text"
              value={allowedHostsText}
              onChange={(e) => setAllowedHostsText(e.target.value)}
              placeholder="api.openai.com, registry.npmjs.org (empty or * allows all)"
              className="h-10 w-full rounded-lg border border-white/[0.1] bg-[#12141a] px-3 font-mono text-xs text-[#f4f4f5] placeholder-[#71717a] focus:border-[#f4f4f5] focus:outline-none sm:h-9"
            />
            <p className="mt-1.5 text-[11px] text-[#71717a]">
              Comma-separated hostnames enforced directly on {sandbox.routing.providerName} egress. Leave empty or enter <code className="text-[#a1a1aa]">*</code> to allow all outbound traffic.
            </p>
          </div>
        )}
      </section>

      {/* Environment Variables */}
      <section className="border-t border-white/[0.08] pt-6">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-xs font-semibold text-[#f4f4f5]">
              Environment Variables
            </h3>
            <p className="mt-0.5 text-xs text-[#71717a]">
              Plaintext key-value variables injected into the shell.
            </p>
          </div>
          <button
            type="button"
            onClick={addEnvRow}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-white/[0.12] bg-transparent px-3 text-xs font-medium text-[#f4f4f5] hover:bg-[#181b23] whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Add
          </button>
        </div>

        {envRows.length === 0 ? (
          <p className="text-xs text-[#71717a]">No environment variables configured.</p>
        ) : (
          <div className="space-y-3 sm:space-y-2">
            {envRows.map((row) => (
              <div
                key={row.id}
                className="flex flex-col gap-2 sm:flex-row sm:items-center"
              >
                <input
                  type="text"
                  value={row.key}
                  onChange={(e) =>
                    setEnvRows((prev) =>
                      prev.map((r) =>
                        r.id === row.id ? { ...r, key: e.target.value } : r
                      )
                    )
                  }
                  placeholder="KEY"
                  className="h-10 w-full rounded-lg border border-white/[0.1] bg-[#12141a] px-3 font-mono text-xs text-[#f4f4f5] placeholder-[#71717a] focus:border-[#f4f4f5] focus:outline-none sm:h-9 sm:w-1/3"
                />
                <div className="flex flex-1 items-center gap-2">
                  <input
                    type="text"
                    value={row.value}
                    onChange={(e) =>
                      setEnvRows((prev) =>
                        prev.map((r) =>
                          r.id === row.id ? { ...r, value: e.target.value } : r
                        )
                      )
                    }
                    placeholder="value"
                    className="h-10 min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-[#12141a] px-3 font-mono text-xs text-[#f4f4f5] placeholder-[#71717a] focus:border-[#f4f4f5] focus:outline-none sm:h-9"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setEnvRows((prev) => prev.filter((r) => r.id !== row.id))
                    }
                    aria-label={`Remove ${row.key || 'variable'}`}
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[#71717a] hover:bg-[#181b23] hover:text-red-400 sm:h-9 sm:w-9"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Secret Substitution Rules */}
      <section className="border-t border-white/[0.08] pt-6">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-xs font-semibold text-[#f4f4f5]">Secrets</h3>
            <p className="mt-0.5 text-xs text-[#71717a]">
              Encrypted inside your private Hugging Face vault when configured (otherwise server memory only) and replaced with{' '}
              <code className="text-[#a1a1aa]">[REDACTED:KEY]</code> in command output.{' '}
              {sandbox.capabilities.networkPolicy
                ? 'Host allowlists feed Vercel Sandbox outbound networkPolicy.'
                : 'Outbound allowHosts policies are enforced on Vercel Sandbox only.'}
            </p>
          </div>
          <button
            type="button"
            onClick={addSecretRow}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-white/[0.12] bg-transparent px-3 text-xs font-medium text-[#f4f4f5] hover:bg-[#181b23] whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Add
          </button>
        </div>

        {secretRows.length === 0 ? (
          <p className="text-xs text-[#71717a]">No secrets configured.</p>
        ) : (
          <div className="space-y-3 sm:space-y-2">
            {secretRows.map((row) => (
              <div
                key={row.id}
                className="grid grid-cols-1 items-center gap-2 sm:grid-cols-12"
              >
                <input
                  type="text"
                  value={row.key}
                  onChange={(e) =>
                    setSecretRows((prev) =>
                      prev.map((r) =>
                        r.id === row.id ? { ...r, key: e.target.value } : r
                      )
                    )
                  }
                  placeholder="SECRET_KEY"
                  className="h-10 rounded-lg border border-white/[0.1] bg-[#12141a] px-3 font-mono text-xs text-[#f4f4f5] placeholder-[#71717a] focus:border-[#f4f4f5] focus:outline-none sm:col-span-4 sm:h-9"
                />
                <input
                  type="password"
                  value={row.value}
                  onChange={(e) =>
                    setSecretRows((prev) =>
                      prev.map((r) =>
                        r.id === row.id ? { ...r, value: e.target.value } : r
                      )
                    )
                  }
                  placeholder="Secret value"
                  className="h-10 rounded-lg border border-white/[0.1] bg-[#12141a] px-3 font-mono text-xs text-[#f4f4f5] placeholder-[#71717a] focus:border-[#f4f4f5] focus:outline-none sm:col-span-4 sm:h-9"
                />
                <div className="flex items-center gap-2 sm:col-span-4">
                  <input
                    type="text"
                    value={row.allowHosts}
                    onChange={(e) =>
                      setSecretRows((prev) =>
                        prev.map((r) =>
                          r.id === row.id ? { ...r, allowHosts: e.target.value } : r
                        )
                      )
                    }
                    placeholder="Allowed hosts"
                    className="h-10 min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-[#12141a] px-3 font-mono text-xs text-[#f4f4f5] placeholder-[#71717a] focus:border-[#f4f4f5] focus:outline-none sm:h-9"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setSecretRows((prev) => prev.filter((r) => r.id !== row.id))
                    }
                    aria-label={`Remove ${row.key || 'secret'}`}
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[#71717a] hover:bg-[#181b23] hover:text-red-400 sm:h-9 sm:w-9"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </form>
  );
}
