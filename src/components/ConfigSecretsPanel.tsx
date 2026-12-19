import React, { useEffect, useState } from 'react';
import { Plus, Save, ShieldCheck, Trash2 } from 'lucide-react';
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
  const [envRows, setEnvRows] = useState<EnvRow[]>([]);
  const [secretRows, setSecretRows] = useState<SecretRow[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setCpus(sandbox.cpus);
    setMemoryMib(sandbox.memoryMib);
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

      await api.updateSandboxConfig(sandbox.name, {
        cpus,
        memoryMib,
        env,
        secrets,
      });
      await onUpdated();
      onNotify('success', 'Configuration saved', `Updated ${sandbox.name} runtime config`);
    } catch (err) {
      onNotify('error', 'Failed to save config', err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1e293b] pb-4">
        <div>
          <h3 className="text-base font-semibold text-[#f1f5f9]">
            Runtime Configuration &amp; Secrets
          </h3>
          <p className="mt-1 text-xs text-[#94a3b8]">
            Changes apply immediately to subsequent commands inside {sandbox.name}. Secret values are masked in output logs.
          </p>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-lg bg-[#8b5cf6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7c3aed] whitespace-nowrap shrink-0 disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? 'Saving...' : 'Save Changes'}
        </button>
      </div>

      {/* Resource Limits */}
      <div className="grid grid-cols-1 gap-4 rounded-lg border border-[#1e293b] bg-[#0f172a] p-5 sm:grid-cols-3">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-[#94a3b8]">vCPUs</label>
          <input
            type="number"
            min={1}
            max={8}
            value={cpus}
            onChange={(e) => setCpus(Number(e.target.value))}
            className="w-full rounded-md border border-[#293548] bg-[#090d16] px-3 py-2 font-mono text-sm text-[#f1f5f9] focus:border-[#8b5cf6] focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-[#94a3b8]">
            Memory (MiB)
          </label>
          <input
            type="number"
            min={128}
            max={4096}
            step={128}
            value={memoryMib}
            onChange={(e) => setMemoryMib(Number(e.target.value))}
            className="w-full rounded-md border border-[#293548] bg-[#090d16] px-3 py-2 font-mono text-sm text-[#f1f5f9] focus:border-[#8b5cf6] focus:outline-none"
          />
        </div>
        <div>
          <div className="mb-1.5 text-xs font-medium text-[#94a3b8]">Mounted Volumes</div>
          <div className="rounded-md border border-[#1e293b] bg-[#090d16] px-3 py-2 font-mono text-xs text-[#cbd5e1]">
            {sandbox.volumes.length > 0
              ? sandbox.volumes.map((v) => `/workspace/volumes/${v}`).join(', ')
              : 'None attached'}
          </div>
        </div>
      </div>

      {/* Inline Environment Editor */}
      <div className="rounded-lg border border-[#1e293b] bg-[#0f172a] p-5">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h4 className="text-sm font-semibold text-[#f1f5f9]">Environment Variables</h4>
            <p className="mt-0.5 text-xs text-[#94a3b8]">
              Plaintext key-value variables injected into the sandbox shell.
            </p>
          </div>
          <button
            type="button"
            onClick={addEnvRow}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#293548] bg-[#131b2e] px-3 py-1.5 text-xs font-medium text-[#f1f5f9] hover:bg-[#1e293b]"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Variable
          </button>
        </div>

        {envRows.length === 0 ? (
          <div className="rounded-md border border-[#1e293b] bg-[#090d16] p-4 text-xs text-[#64748b]">
            No environment variables configured.
          </div>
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
                  className="w-full rounded-md border border-[#293548] bg-[#090d16] px-3 py-2 font-mono text-xs text-[#f1f5f9] placeholder-[#64748b] focus:border-[#8b5cf6] focus:outline-none sm:w-1/3 sm:py-1.5"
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
                    className="min-w-0 flex-1 rounded-md border border-[#293548] bg-[#090d16] px-3 py-2 font-mono text-xs text-[#f1f5f9] placeholder-[#64748b] focus:border-[#8b5cf6] focus:outline-none sm:py-1.5"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setEnvRows((prev) => prev.filter((r) => r.id !== row.id))
                    }
                    aria-label={`Remove ${row.key || 'variable'}`}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[#64748b] hover:bg-[#1e293b] hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Inline Secret Substitution Manager */}
      <div className="rounded-lg border border-[#1e293b] bg-[#0f172a] p-5">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="mt-0.5 h-4 w-4 text-[#8b5cf6]" />
            <div>
              <h4 className="text-sm font-semibold text-[#f1f5f9]">
                Secret Substitution Rules
              </h4>
              <p className="mt-0.5 text-xs text-[#94a3b8]">
                Values are masked in the UI and automatically replaced with{' '}
                <code className="text-[#cbd5e1]">[REDACTED:KEY]</code> in command output.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={addSecretRow}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#293548] bg-[#131b2e] px-3 py-1.5 text-xs font-medium text-[#f1f5f9] hover:bg-[#1e293b]"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Secret
          </button>
        </div>

        {secretRows.length === 0 ? (
          <div className="rounded-md border border-[#1e293b] bg-[#090d16] p-4 text-xs text-[#64748b]">
            No secret substitution rules configured.
          </div>
        ) : (
          <div className="space-y-2">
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
                  className="rounded-md border border-[#293548] bg-[#090d16] px-3 py-1.5 font-mono text-xs text-[#f1f5f9] placeholder-[#64748b] focus:border-[#8b5cf6] focus:outline-none sm:col-span-4"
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
                  className="rounded-md border border-[#293548] bg-[#090d16] px-3 py-1.5 font-mono text-xs text-[#f1f5f9] placeholder-[#64748b] focus:border-[#8b5cf6] focus:outline-none sm:col-span-4"
                />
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
                  placeholder="Allowed hosts (comma separated)"
                  className="rounded-md border border-[#293548] bg-[#090d16] px-3 py-1.5 font-mono text-xs text-[#f1f5f9] placeholder-[#64748b] focus:border-[#8b5cf6] focus:outline-none sm:col-span-3"
                />
                <div className="flex justify-end sm:col-span-1">
                  <button
                    type="button"
                    onClick={() =>
                      setSecretRows((prev) => prev.filter((r) => r.id !== row.id))
                    }
                    aria-label={`Remove ${row.key || 'secret'}`}
                    className="rounded-md p-2 text-[#64748b] hover:bg-[#1e293b] hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </form>
  );
}
