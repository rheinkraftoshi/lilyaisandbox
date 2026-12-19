import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { STARTER_TEMPLATES } from '../templates';
import type { SandboxSecret, VolumeRecord } from '../types';

interface CreateSandboxModalProps {
  initialTemplateId?: string;
  volumes: VolumeRecord[];
  onClose: () => void;
  onCreate: (payload: {
    name: string;
    image: string;
    cpus: number;
    memoryMib: number;
    env: Record<string, string>;
    secrets: SandboxSecret[];
    volumes: string[];
    files?: Array<{ path: string; content: string }>;
  }) => Promise<void>;
}

const PRESET_IMAGES = ['node:22', 'python:3.12', 'alpine', 'ubuntu', 'rust:1.84'];

export function CreateSandboxModal({
  initialTemplateId,
  volumes,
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
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-sandbox-title"
    >
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[#293548] bg-[#0f172a] p-6">
        <div className="flex items-center justify-between border-b border-[#1e293b] pb-4">
          <div>
            <h2 id="create-sandbox-title" className="text-lg font-semibold text-[#f1f5f9]">
              New Sandbox
            </h2>
            <p className="mt-0.5 text-xs text-[#94a3b8]">
              Choose a starter template or configure custom runtime resources.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-md p-1.5 text-[#64748b] hover:bg-[#1e293b] hover:text-[#f1f5f9]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-5">
          {error && (
            <div className="rounded-lg border border-red-500/40 bg-red-950/30 px-3 py-2 text-sm text-red-300">
              {error}
            </div>
          )}

          {/* Starter Templates */}
          <div>
            <div className="mb-2 text-xs font-medium text-[#94a3b8]">Starter Template</div>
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
                        ? 'border-[#8b5cf6] bg-[#131b2e]'
                        : 'border-[#1e293b] bg-[#090d16] hover:border-[#293548]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#f1f5f9]">{tpl.name}</span>
                      <span className="font-mono text-xs text-[#64748b]">{tpl.image}</span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#94a3b8]">
                      {tpl.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#94a3b8]">
                Sandbox Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="agent-runner"
                className="w-full rounded-lg border border-[#293548] bg-[#090d16] px-3 py-2 font-mono text-sm text-[#f1f5f9] placeholder-[#64748b] focus:border-[#8b5cf6] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#94a3b8]">
                Base Image
              </label>
              <select
                value={image}
                onChange={(e) => setImage(e.target.value)}
                className="w-full rounded-lg border border-[#293548] bg-[#090d16] px-3 py-2 font-mono text-sm text-[#f1f5f9] focus:border-[#8b5cf6] focus:outline-none"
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
              <label className="mb-1.5 block text-xs font-medium text-[#94a3b8]">vCPUs</label>
              <input
                type="number"
                min={1}
                max={8}
                value={cpus}
                onChange={(e) => setCpus(Number(e.target.value))}
                className="w-full rounded-lg border border-[#293548] bg-[#090d16] px-3 py-2 font-mono text-sm text-[#f1f5f9] focus:border-[#8b5cf6] focus:outline-none"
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
                className="w-full rounded-lg border border-[#293548] bg-[#090d16] px-3 py-2 font-mono text-sm text-[#f1f5f9] focus:border-[#8b5cf6] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#94a3b8]">
              Environment Variables (KEY=value per line)
            </label>
            <textarea
              rows={2}
              value={envText}
              onChange={(e) => setEnvText(e.target.value)}
              className="w-full rounded-lg border border-[#293548] bg-[#090d16] px-3 py-2 font-mono text-xs text-[#f1f5f9] focus:border-[#8b5cf6] focus:outline-none"
            />
          </div>

          <div className="rounded-lg border border-[#1e293b] bg-[#090d16] p-3">
            <div className="mb-2 text-xs font-medium text-[#cbd5e1]">
              Initial Secret Substitution (Redacted in Output)
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <input
                type="text"
                value={secretKey}
                onChange={(e) => setSecretKey(e.target.value)}
                placeholder="AGENT_API_KEY"
                className="rounded-md border border-[#293548] bg-[#0f172a] px-2.5 py-1.5 font-mono text-xs text-[#f1f5f9] placeholder-[#64748b] focus:border-[#8b5cf6] focus:outline-none"
              />
              <input
                type="password"
                value={secretValue}
                onChange={(e) => setSecretValue(e.target.value)}
                placeholder="Secret value"
                className="rounded-md border border-[#293548] bg-[#0f172a] px-2.5 py-1.5 font-mono text-xs text-[#f1f5f9] placeholder-[#64748b] focus:border-[#8b5cf6] focus:outline-none"
              />
              <input
                type="text"
                value={secretHost}
                onChange={(e) => setSecretHost(e.target.value)}
                placeholder="api.openai.com"
                className="rounded-md border border-[#293548] bg-[#0f172a] px-2.5 py-1.5 font-mono text-xs text-[#f1f5f9] placeholder-[#64748b] focus:border-[#8b5cf6] focus:outline-none"
              />
            </div>
          </div>

          {volumes.length > 0 && (
            <div>
              <div className="mb-1.5 text-xs font-medium text-[#94a3b8]">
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
                      className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'border-[#8b5cf6] bg-[#8b5cf6]/15 text-[#ede9fe]'
                          : 'border-[#293548] bg-[#090d16] text-[#94a3b8] hover:text-[#f1f5f9]'
                      }`}
                    >
                      {vol.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 border-t border-[#1e293b] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#293548] bg-[#131b2e] px-4 py-2 text-xs font-medium text-[#cbd5e1] hover:bg-[#1e293b] whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[#8b5cf6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7c3aed] whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {submitting ? 'Creating...' : 'Create Sandbox'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
