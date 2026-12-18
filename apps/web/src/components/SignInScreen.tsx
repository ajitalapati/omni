import { BookOpen, Lock, Sparkles } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useAuth } from '../auth/auth-context';

export function SignInScreen() {
  const {
    runtimeConfig,
    pendingNewPassword,
    signInWithCognito,
    completeNewPassword,
    enterDemoMode,
  } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isCognitoConfigured = Boolean(
    runtimeConfig?.config && !runtimeConfig.isPlaceholder,
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (pendingNewPassword) {
        await completeNewPassword(newPassword);
      } else {
        await signInWithCognito(email, password);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDemoClick() {
    setError(null);
    setSubmitting(true);
    try {
      await enterDemoMode();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="omni-signin-backdrop min-h-dvh flex items-center justify-center px-4"
      style={{
        color: 'var(--omni-text)',
        paddingTop: 'max(2.5rem, calc(env(safe-area-inset-top, 0px) + 1rem))',
        paddingBottom:
          'max(2.5rem, calc(env(safe-area-inset-bottom, 0px) + 1rem))',
      }}
    >
      <div
        className="omni-animate-in omni-card-shadow w-full max-w-md rounded-2xl border overflow-hidden"
        style={{
          backgroundColor: 'var(--omni-surface)',
          borderColor: 'var(--omni-border)',
        }}
      >
        <div
          className="px-7 py-6 border-b flex items-center gap-3.5"
          style={{
            backgroundColor: 'var(--omni-rail-bg)',
            borderColor: 'var(--omni-rail-border)',
            color: 'var(--omni-rail-text)',
          }}
        >
          <div
            className="h-11 w-11 rounded-xl border flex items-center justify-center shrink-0"
            style={{
              backgroundColor: 'var(--omni-rail-surface)',
              borderColor: 'var(--omni-rail-border)',
              color: 'var(--omni-rail-active-fg)',
            }}
          >
            <BookOpen className="h-5 w-5" />
          </div>
          <div>
            <h1 className="omni-font-display text-2xl font-semibold tracking-tight leading-none">
              Omni
            </h1>
            <p
              className="text-xs mt-1"
              style={{ color: 'var(--omni-rail-muted)' }}
            >
              Personal offline-first reading library
            </p>
          </div>
        </div>

        <div className="p-7">
          {!isCognitoConfigured && (
            <div
              className="mb-5 rounded-xl border px-3.5 py-3 text-xs leading-relaxed"
              style={{
                backgroundColor: 'var(--omni-surface-muted)',
                borderColor: 'var(--omni-border)',
                color: 'var(--omni-text-muted)',
              }}
            >
              Runtime <code className="font-mono">/config.json</code> is not
              configured for Cognito yet. Launch <strong>Demo Mode</strong>{' '}
              below to explore articles, clean reader mode, PDF.js, and offline
              sync locally.
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {pendingNewPassword ? (
              <>
                <p
                  className="text-sm"
                  style={{ color: 'var(--omni-text-muted)' }}
                >
                  Set a permanent password (minimum 12 characters) for{' '}
                  <strong style={{ color: 'var(--omni-text)' }}>
                    {pendingNewPassword.email}
                  </strong>
                  .
                </p>
                <div>
                  <label
                    htmlFor="omni-new-password"
                    className="block text-xs font-medium mb-1.5"
                  >
                    New permanent password
                  </label>
                  <input
                    id="omni-new-password"
                    type="password"
                    required
                    minLength={12}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="omni-input w-full rounded-lg px-3 py-2 text-sm outline-none"
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <label
                    htmlFor="omni-email"
                    className="block text-xs font-medium mb-1.5"
                  >
                    Email
                  </label>
                  <input
                    id="omni-email"
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={!isCognitoConfigured || submitting}
                    className="omni-input w-full rounded-lg px-3 py-2 text-sm outline-none disabled:opacity-60"
                  />
                </div>

                <div>
                  <label
                    htmlFor="omni-password"
                    className="block text-xs font-medium mb-1.5"
                  >
                    Password
                  </label>
                  <input
                    id="omni-password"
                    type="password"
                    required
                    autoComplete="current-password"
                    placeholder="••••••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={!isCognitoConfigured || submitting}
                    className="omni-input w-full rounded-lg px-3 py-2 text-sm outline-none disabled:opacity-60"
                  />
                </div>
              </>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-lg border px-3 py-2 text-xs"
                style={{
                  backgroundColor: 'var(--omni-danger-bg)',
                  borderColor: 'var(--omni-danger-border)',
                  color: 'var(--omni-danger-fg)',
                }}
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={!isCognitoConfigured || submitting}
              className="omni-btn-primary w-full flex items-center justify-center gap-2 rounded-lg py-2.5 px-4 text-sm font-semibold disabled:opacity-50 cursor-pointer"
            >
              <Lock className="h-4 w-4" />
              {pendingNewPassword
                ? 'Save Permanent Password'
                : submitting
                  ? 'Signing in…'
                  : 'Sign in with Cognito SRP'}
            </button>
          </form>

          <div className="relative my-5">
            <div className="absolute inset-0 flex items-center">
              <div
                className="w-full border-t"
                style={{ borderColor: 'var(--omni-border)' }}
              />
            </div>
            <div className="relative flex justify-center text-xs">
              <span
                className="px-2.5"
                style={{
                  backgroundColor: 'var(--omni-surface)',
                  color: 'var(--omni-text-muted)',
                }}
              >
                or explore locally
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleDemoClick}
            disabled={submitting}
            className="w-full flex items-center justify-center gap-2 rounded-lg border py-2.5 px-4 text-sm font-semibold transition hover:opacity-90 cursor-pointer"
            style={{
              backgroundColor: 'var(--omni-accent-soft)',
              borderColor: 'var(--omni-border-strong)',
              color: 'var(--omni-accent-fg)',
            }}
          >
            <Sparkles className="h-4 w-4" />
            Try Demo Mode
          </button>

          <p
            className="mt-5 text-center text-[11px]"
            style={{ color: 'var(--omni-text-muted)' }}
          >
            In-app Cognito SRP auth • Zero Hosted UI redirects • Offline-ready
          </p>
        </div>
      </div>
    </div>
  );
}
