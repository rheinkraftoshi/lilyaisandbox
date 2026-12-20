import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { STARTER_TEMPLATES } from '../templates';
import type {
  MaskedKeyEntry,
  ProviderSchema,
  SandboxSecret,
  VolumeRecord,
} from '../types';

interface CreateSandboxModalProps {
  initialTemplateId?: string;
  volumes: VolumeRecord[];
  keys: MaskedKeyEntry[];
  providers: ProviderSchema[];
  onOpenKeys: () => void;
  onClose: () => void;
  onCreate: (payload: {
    name: string;
    image: string;
    cpus: number;
    memoryMib: number;
    env: Record<string, string>;
    secrets: SandboxSecret[];
    volumes: string[];
    routingKeyId?: string;
    files?: Array<{ path: string; content: string }>;
  }) => Promise<void>;
}

const PRESET_IMAGES = ['node:22', 'python:3.12', 'alpine', 'ubuntu', 'rust:1.84'];

export function CreateSandboxModal({
  initialTemplateId,
  volumes,
  keys,
  providers,
  onOpenKeys,
  onClose,
  onCreate,
}: CreateSandboxModalProps) {
  const [templateId, setTemplateId] = useState(
    initialTemplateId || STARTER_TEMPLATES[0].id
  );
  const [name, setName] = useState('');
  const [image, setImage] = useState('node:22');
  const [cpus, setCpus] = useState(2);
  const [memoryMib, setMemoryMib] = useState(512);
  const [envText, setEnvText] = useState('NODE_ENV=sandbox');
  const [secretKey, setSecretKey] = useState('');
  const [secretValue, setSecretValue] = useState('');
  const [secretHost, setSecretHost] = useState('api.openai.com');
  const [selectedVolumes, setSelectedVolumes] = useState<string[]>([]);
  const [routingKeyId, setRoutingKeyId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const enabledKeys = keys.filter((k) => k.enabled);

  const selectedTemplate =
    STARTER_TEMPLATES.find((t) => t.id === templateId) ?? STARTER_TEMPLATES[0];

  useEffect(() => {
    const tpl = STARTER_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) return;
    const suffix = Math.random().toString(36).slice(2, 5);
    setName(`${tpl.suggestedName}-${suffix}`);
    setImage(tpl.image);
    setCpus(tpl.cpus);
    setMemoryMib(tpl.memoryMib);
    setEnvText(
      Object.entries(tpl.env)
        .map(([k, v]) => `${k}=${v}`)
        .join('\n')
    );
    if (tpl.secrets[0]) {
      setSecretKey(tpl.secrets[0].key);
      setSecretValue(tpl.secrets[0].value);
      setSecretHost(tpl.secrets[0].allowHosts.join(', '));
    } else {
      setSecretKey('');
      setSecretValue('');
      setSecretHost('api.openai.com');
    }
  }, [templateId]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose, submitting]);

  const toggleVolume = (volName: string) => {
    setSelectedVolumes((prev) =>
      prev.includes(volName) ? prev.filter((item) => item !== volName) : [...prev, volName]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const env: Record<string, string> = {};
      for (const line of envText.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.includes('=')) continue;
        const idx = trimmed.indexOf('=');
        const key = trimmed.slice(0, idx).trim();
        const val = trimmed.slice(idx + 1).trim();
        if (key) env[key] = val;
      }

      const secrets: SandboxSecret[] = [];
      if (secretKey.trim() && secretValue.trim()) {
        secrets.push({
          key: secretKey.trim(),
          value: secretValue.trim(),
          allowHosts: secretHost
            .split(',')
            .map((h) => h.trim())
            .filter(Boolean),
        });
      }

      await onCreate({
        name: name.trim(),
        image,
        cpus,
        memoryMib,
        env,
        secrets,
        volumes: selectedVolumes,
        routingKeyId: routingKeyId || undefined,
        files: selectedTemplate.files,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-sandbox-title"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-white/[0.12] bg-[#0e1015] p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] pb-4">
          <div>
            <h2 id="create-sandbox-title" className="text-lg font-semibold text-[#f4f4f5]">
              New Sandbox
            </h2>
            <p className="mt-0.5 text-xs text-[#a1a1aa]">
              Choose a starter template or configure custom runtime resources.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#71717a] hover:bg-[#181b23] hover:text-[#f4f4f5]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-5">
          {error && (
            <div className="rounded-lg border border-red-500/40 bg-red-950/30 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}

          {/* Starter Templates */}
          <div>
            <div className="mb-2 text-xs font-medium text-[#a1a1aa]">Starter Template</div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {STARTER_TEMPLATES.map((tpl) => {
                const active = tpl.id === templateId;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setTemplateId(tpl.id)}
                    className={`rounded-lg border p-3 text-left transition-colors ${
                      active
                        ? 'border-[#f4f4f5] bg-[#181b23]'
                        : 'border-white/[0.08] bg-[#12141a] hover:border-white/[0.16]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#f4f4f5]">{tpl.name}</span>
                      <span className="font-mono text-xs text-[#71717a]">{tpl.image}</span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#a1a1aa]">
                      {tpl.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#a1a1aa]">
                Sandbox Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="agent-runner"
                className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#12141a] px-3 font-mono text-sm text-[#f4f4f5] placeholder-[#71717a] focus:border-[#f4f4f5] focus:outline-none sm:h-9"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#a1a1aa]">
                Base Image
              </label>
              <select
                value={image}
                onChange={(e) => setImage(e.target.value)}
                className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#12141a] px-3 font-mono text-sm text-[#f4f4f5] focus:border-[#f4f4f5] focus:outline-none sm:h-9"
              >
                {PRESET_IMAGES.map((img) => (
                  <option key={img} value={img}>
                    {img}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#a1a1aa]">vCPUs</label>
              <input
                type="number"
                min={1}
                max={8}
                value={cpus}
                onChange={(e) => setCpus(Number(e.target.value))}
                className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#12141a] px-3 font-mono text-sm text-[#f4f4f5] focus:border-[#f4f4f5] focus:outline-none sm:h-9"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#a1a1aa]">
                Memory (MiB)
              </label>
              <input
                type="number"
                min={128}
                max={4096}
                step={128}
                value={memoryMib}
                onChange={(e) => setMemoryMib(Number(e.target.value))}
                className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#12141a] px-3 font-mono text-sm text-[#f4f4f5] focus:border-[#f4f4f5] focus:outline-none sm:h-9"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#a1a1aa]">
              Environment Variables (KEY=value per line)
            </label>
            <textarea
              rows={2}
              value={envText}
              onChange={(e) => setEnvText(e.target.value)}
              className="w-full rounded-lg border border-white/[0.12] bg-[#12141a] px-3 py-2 font-mono text-xs text-[#f4f4f5] focus:border-[#f4f4f5] focus:outline-none"
            />
          </div>

          <div className="border-t border-white/[0.08] pt-4">
            <div className="mb-2 text-xs font-medium text-[#a1a1aa]">
              Initial Secret (Redacted in Output)
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <input
                type="text"
                value={secretKey}
                onChange={(e) => setSecretKey(e.target.value)}
                placeholder="AGENT_API_KEY"
                className="h-9 rounded-lg border border-white/[0.1] bg-[#12141a] px-2.5 font-mono text-xs text-[#f4f4f5] placeholder-[#71717a] focus:border-[#f4f4f5] focus:outline-none"
              />
              <input
                type="password"
                value={secretValue}
                onChange={(e) => setSecretValue(e.target.value)}
                placeholder="Secret value"
                className="h-9 rounded-lg border border-white/[0.1] bg-[#12141a] px-2.5 font-mono text-xs text-[#f4f4f5] placeholder-[#71717a] focus:border-[#f4f4f5] focus:outline-none"
              />
              <input
                type="text"
                value={secretHost}
                onChange={(e) => setSecretHost(e.target.value)}
                placeholder="api.openai.com"
                className="h-9 rounded-lg border border-white/[0.1] bg-[#12141a] px-2.5 font-mono text-xs text-[#f4f4f5] placeholder-[#71717a] focus:border-[#f4f4f5] focus:outline-none"
              />
            </div>
          </div>

          <div className="border-t border-white/[0.08] pt-4">
            <label
              htmlFor="routing-key-select"
              className="mb-1.5 block text-xs font-medium text-[#a1a1aa]"
            >
              Routing Target
            </label>
            {enabledKeys.length === 0 ? (
              <div className="flex flex-col gap-2.5 rounded-lg border border-amber-500/30 bg-amber-950/20 px-3 py-2.5 text-xs text-amber-200 sm:flex-row sm:items-center sm:justify-between">
                <span>
                  No enabled provider key configured. Add a Vercel Sandbox, Upstash Box, Modal, or PandaStack key to provision a real sandbox.
                </span>
                <button
                  type="button"
                  onClick={onOpenKeys}
                  className="h-8 shrink-0 rounded-md bg-[#f4f4f5] px-3 text-xs font-semibold text-[#0a0b0e] hover:bg-white whitespace-nowrap"
                >
                  Open Keys
                </button>
              </div>
            ) : (
              <>
                <select
                  id="routing-key-select"
                  value={routingKeyId}
                  onChange={(e) => setRoutingKeyId(e.target.value)}
                  className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#12141a] px-3 text-xs text-[#f4f4f5] focus:border-[#f4f4f5] focus:outline-none sm:h-9"
                >
                  <option value="">
                    Auto (failover order: {enabledKeys[0].label})
                  </option>
                  {enabledKeys.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.label} ({k.providerName} · {k.maskedHint})
                    </option>
                  ))}
                </select>
                {(() => {
                  const chosen =
                    enabledKeys.find((k) => k.id === routingKeyId) ?? enabledKeys[0];
                  const schema = providers.find((p) => p.id === chosen?.provider);
                  return schema ? (
                    <p className="mt-1.5 text-[11px] leading-relaxed text-[#71717a]">
                      {schema.capabilityNotes}
                    </p>
                  ) : null;
                })()}
              </>
            )}
          </div>

          {volumes.length > 0 && (
            <div className="border-t border-white/[0.08] pt-4">
              <div className="mb-2 text-xs font-medium text-[#a1a1aa]">
                Mount Persistent Volumes
              </div>
              <div className="flex flex-wrap gap-2">
                {volumes.map((vol) => {
                  const active = selectedVolumes.includes(vol.name);
                  return (
                    <button
                      key={vol.name}
                      type="button"
                      onClick={() => toggleVolume(vol.name)}
                      className={`h-8 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'border-[#f4f4f5] bg-[#181b23] text-[#f4f4f5]'
                          : 'border-white/[0.1] bg-[#12141a] text-[#a1a1aa] hover:text-[#f4f4f5]'
                      }`}
                    >
                      {vol.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 border-t border-white/[0.08] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-lg border border-white/[0.12] bg-transparent px-4 text-xs font-medium text-[#f4f4f5] hover:bg-[#181b23] whitespace-nowrap shrink-0 sm:h-9"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || enabledKeys.length === 0}
              className="h-10 rounded-lg bg-[#f4f4f5] px-4 text-xs font-semibold text-[#0a0b0e] hover:bg-white whitespace-nowrap shrink-0 disabled:opacity-50 sm:h-9"
            >
              {submitting ? 'Provisioning...' : 'Create Sandbox'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
