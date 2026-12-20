import React, { useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import { api, setAuthToken } from '../api';
import type { AuthMode } from '../types';

interface UnlockScreenProps {
  mode: AuthMode;
  onUnlocked: (mode: AuthMode) => void;
}

export function UnlockScreen({ mode, onUnlocked }: UnlockScreenProps) {
  const isSetup = mode === 'setup-required';
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmed = passcode.trim();
    if (isSetup) {
      if (trimmed.length < 6) {
        setError('Choose a passcode with at least 6 characters.');
        return;
      }
      if (trimmed !== confirmPasscode.trim()) {
        setError('Passcodes do not match.');
        return;
      }
    } else if (!trimmed) {
      setError('Enter your passcode to unlock.');
      return;
    }

    setSubmitting(true);
    try {
      const session = isSetup
        ? await api.setupPasscode(trimmed)
        : await api.login(trimmed);
      setAuthToken(session.token);
      setPasscode('');
      setConfirmPasscode('');
      onUnlocked(session.mode);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#0a0b0e] px-4 py-12 text-[#f4f4f5]">
      <div className="w-full max-w-sm">
        <div className="flex items-center gap-2.5 text-[#a1a1aa]">
          {isSetup ? (
            <ShieldCheck className="h-5 w-5 text-[#f4f4f5]" />
          ) : (
            <Lock className="h-5 w-5 text-[#f4f4f5]" />
          )}
          <span className="text-sm font-bold tracking-tight text-[#f4f4f5]">
            lilyaisandbox
          </span>
        </div>

        <h1 className="mt-6 text-2xl font-bold tracking-tight text-[#f4f4f5]">
          {isSetup ? 'Set workspace passcode' : 'Unlock workspace'}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[#a1a1aa]">
          {isSetup
            ? 'Create a passcode once to protect your sandboxes, MCP endpoint, and encrypted provider keys. You can override this anytime with APP_PASSCODE in server secrets.'
            : 'Enter your server passcode to access sandboxes, Playground, MCP, and saved provider keys.'}
        </p>

        <form onSubmit={handleSubmit} className="mt-7 space-y-4">
          {error && (
            <div className="rounded-lg border border-red-500/40 bg-red-950/30 px-3.5 py-2.5 text-xs text-red-300">
              {error}
            </div>
          )}

          <div>
            <label
              htmlFor="workspace-passcode"
              className="mb-1.5 block text-xs font-medium text-[#a1a1aa]"
            >
              {isSetup ? 'New passcode' : 'Passcode'}
            </label>
            <div className="relative">
              <input
                id="workspace-passcode"
                type={showPasscode ? 'text' : 'password'}
                autoFocus
                required
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                autoComplete={isSetup ? 'new-password' : 'current-password'}
                placeholder={isSetup ? 'At least 6 characters' : 'Enter passcode'}
                className="h-11 w-full rounded-lg border border-white/[0.12] bg-[#12141a] pr-11 pl-3.5 text-sm text-[#f4f4f5] placeholder-[#71717a] focus:border-[#f4f4f5] focus:outline-none sm:h-10"
              />
              <button
                type="button"
                onClick={() => setShowPasscode((v) => !v)}
                aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                className="absolute top-1/2 right-1.5 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-[#71717a] transition-colors hover:text-[#f4f4f5]"
              >
                {showPasscode ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          {isSetup && (
            <div>
              <label
                htmlFor="confirm-passcode"
                className="mb-1.5 block text-xs font-medium text-[#a1a1aa]"
              >
                Confirm passcode
              </label>
              <input
                id="confirm-passcode"
                type={showPasscode ? 'text' : 'password'}
                required
                value={confirmPasscode}
                onChange={(e) => setConfirmPasscode(e.target.value)}
                autoComplete="new-password"
                placeholder="Re-enter passcode"
                className="h-11 w-full rounded-lg border border-white/[0.12] bg-[#12141a] px-3.5 text-sm text-[#f4f4f5] placeholder-[#71717a] focus:border-[#f4f4f5] focus:outline-none sm:h-10"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-[#f4f4f5] px-4 text-sm font-semibold text-[#0a0b0e] transition-colors hover:bg-white disabled:opacity-50 sm:h-10"
          >
            {submitting
              ? isSetup
                ? 'Saving passcode...'
                : 'Unlocking...'
              : isSetup
                ? 'Set Passcode & Enter'
                : 'Unlock'}
          </button>
        </form>

        <p className="mt-6 text-xs leading-relaxed text-[#71717a]">
          Your session stays in memory only — refreshing this tab re-locks the workspace automatically.
        </p>
      </div>
    </div>
  );
}
