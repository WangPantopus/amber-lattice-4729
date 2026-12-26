'use client';

// Lightweight inline sign-in / sign-up sheet for public Around you story pages (Draft-First / Tap-First):
// visitors keep their typed reply or tapped reaction on screen, can toggle "Reply with a made-up name",
// and finish with 1-tap Apple / Google OAuth (returning right to this story) or inline email sign-in / sign-up
// without ever being kicked off the article.
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Eye, EyeOff, Lock, Mail, Sparkles, X } from 'lucide-react';
import * as api from '@pantopus/api';
import type { User } from '@pantopus/types';
import { PantopusMark } from '@/components/brand/PantopusMark';
import { carryAuthEmail } from '@/lib/auth-email';
import { extractApiError, normalizeEmail, oauthRedirectParamForWeb } from '@/lib/auth-utils';
import { OAUTH_ATTEMPT_UNAVAILABLE_ERROR, beginOAuthAttempt } from '@/lib/oauth-attempt';
import { rememberPendingSignIn } from '@/lib/pending-sign-in';
import { holdPendingPublicAction, savePendingPublicAction, type PendingPublicAction } from './publicStoryPending';

const PASSWORD_MIN_LENGTH = 12;

export interface PublicInlineAuthSheetProps {
  open: boolean;
  town: string;
  /** The canonical path to return to after Google/Apple OAuth (/news/<state>/<city>/<slug>). */
  returnPath: string;
  pendingAction: PendingPublicAction | null;
  onUpdatePendingAction: (next: PendingPublicAction) => void;
  /** The sheet closes. Unless a confirmation email is on its way, the visitor backed out: nothing posts later. */
  onClose: () => void;
  onAuthenticated: (user: User, action: PendingPublicAction | null) => void;
  /** A new account waits for its email to be confirmed: the page signs this tab in when it is (lib/pending-sign-in). */
  onVerificationSent?: (email: string) => void;
}

function AppleIcon() {
  return (
    <svg className="h-4 w-4 flex-shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M17.05 20.28c-.98.95-2.05.88-3.08.4-1.09-.5-2.08-.48-3.24 0-1.44.62-2.2.44-3.06-.4C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
    </svg>
  );
}

function GoogleIcon() {
  return (
    <svg className="h-4 w-4 flex-shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
    </svg>
  );
}

export default function PublicInlineAuthSheet({
  open,
  town,
  returnPath,
  pendingAction,
  onUpdatePendingAction,
  onClose,
  onAuthenticated,
  onVerificationSent,
}: PublicInlineAuthSheetProps) {
  const [mode, setMode] = useState<'pick' | 'login' | 'register'>('pick');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<'apple' | 'google' | null>(null);
  const [error, setError] = useState('');
  const [verificationSent, setVerificationSent] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  // Closing the sheet without signing in is backing out: the saved reaction or vote is dropped and a reply stays only
  // as a draft, so a later sign-in never posts it. While a confirmation email is on its way the action is kept.
  const dismiss = () => {
    if (!verificationSent) holdPendingPublicAction();
    onClose();
  };
  const onCloseRef = useRef(dismiss);
  onCloseRef.current = dismiss;

  useEffect(() => {
    if (!open) return undefined;
    setError('');
    setVerificationSent(null);
    const previousFocus = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = prevOverflow;
      previousFocus?.focus?.({ preventScroll: true });
    };
  }, [open]);

  if (!open) return null;

  const heading = (() => {
    if (!pendingAction) return `Join the ${town} conversation`;
    if (pendingAction.kind === 'reply') return 'One quick step to post your reply';
    if (pendingAction.kind === 'reaction') return `Save your ${pendingAction.emoji} reaction`;
    return 'Mark this reply helpful';
  })();

  const togglePenName = (checked: boolean) => {
    if (!pendingAction || pendingAction.kind !== 'reply') return;
    const next: PendingPublicAction = { ...pendingAction, usePenName: checked };
    savePendingPublicAction(next);
    onUpdatePendingAction(next);
  };

  const handleOAuth = async (provider: 'apple' | 'google') => {
    if (oauthLoading || submitting) return;
    setError('');
    setOauthLoading(provider);
    try {
      if (pendingAction) savePendingPublicAction(pendingAction);
      const nonce = beginOAuthAttempt();
      if (!nonce) {
        setError(OAUTH_ATTEMPT_UNAVAILABLE_ERROR);
        setOauthLoading(null);
        return;
      }
      const { url } = await api.auth.getOAuthUrl(
        provider,
        oauthRedirectParamForWeb(returnPath, typeof window !== 'undefined' ? window.location.origin : undefined, nonce),
      );
      window.location.href = url;
    } catch (err: unknown) {
      setError(extractApiError(err, `Couldn’t start ${provider === 'apple' ? 'Apple' : 'Google'} sign-in.`));
      setOauthLoading(null);
    }
  };

  const handleLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setError('');
    setSubmitting(true);
    try {
      if (pendingAction) savePendingPublicAction(pendingAction);
      const res = await api.auth.login({ email: normalizeEmail(email), password });
      if (res.requiresEmailVerification) {
        rememberPendingSignIn(normalizeEmail(email), password);
        setVerificationSent(normalizeEmail(email));
        onVerificationSent?.(normalizeEmail(email));
        return;
      }
      onAuthenticated(res.user, pendingAction);
    } catch (err: unknown) {
      setError(extractApiError(err, 'Sign-in failed. Check your email and password and try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setError('');
    if (!firstName.trim() || !lastName.trim()) {
      setError('Enter your first and last name.');
      return;
    }
    if (password.length < PASSWORD_MIN_LENGTH) {
      setError(`Password must be at least ${PASSWORD_MIN_LENGTH} characters.`);
      return;
    }
    if (!termsAccepted) {
      setError('Please accept the Terms of Service and Privacy Policy to continue.');
      return;
    }
    setSubmitting(true);
    try {
      if (pendingAction) savePendingPublicAction(pendingAction);
      const anonId = api.getFunnelAnonId();
      const cleanEmail = normalizeEmail(email);
      const res = await api.auth.register({
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        email: cleanEmail,
        password,
        redirectTo: returnPath,
        ...(anonId ? { anon_id: anonId } : {}),
      });
      const token = res.accessToken || res.token;
      if (token && !res.requiresEmailVerification) {
        onAuthenticated(res.user, pendingAction);
      } else {
        rememberPendingSignIn(cleanEmail, password);
        setVerificationSent(cleanEmail);
        onVerificationSent?.(cleanEmail);
      }
    } catch (err: unknown) {
      setError(extractApiError(err, 'Couldn’t create your account. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    'w-full rounded-xl border border-[var(--p-border)] bg-[var(--p-surface)] px-3 py-2.5 text-sm text-[var(--p-ink)] placeholder:text-[var(--p-ink-muted)] focus:border-[var(--p-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--p-primary-tint-strong)]';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="public-auth-sheet-title"
      data-testid="publicInlineAuthSheet"
      className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget && !submitting && !oauthLoading) dismiss();
      }}
    >
      <div className="relative max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl border border-[var(--p-border)] bg-[var(--p-surface)] p-5 text-[var(--p-ink)] shadow-2xl sm:max-w-md sm:rounded-3xl sm:p-6">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <PantopusMark size={26} className="flex-shrink-0" />
            <div>
              <h2 id="public-auth-sheet-title" className="aym-serif m-0 text-xl font-bold leading-snug text-[var(--p-ink)]">
                {heading}
              </h2>
              <p className="m-0 mt-0.5 text-xs text-[var(--p-ink-sec)]">
                Free · You stay right on this story.
              </p>
            </div>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={dismiss}
            disabled={submitting || Boolean(oauthLoading)}
            aria-label="Close sign in"
            data-testid="publicAuthClose"
            className="inline-flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full border border-[var(--p-border)] text-[var(--p-ink-sec)] hover:bg-[var(--p-surface-raised)] disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Saved pending action preview */}
        {pendingAction?.kind === 'reply' ? (
          <div className="mb-4 space-y-2.5 rounded-2xl border border-[var(--p-brief-border)] bg-[var(--p-brief-box)] p-3.5" data-testid="publicAuthDraftPreview">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--p-primary)]">
              Draft saved · posts automatically
            </div>
            <p className="m-0 line-clamp-3 text-sm leading-relaxed text-[var(--p-ink)]">
              “{pendingAction.text}”
            </p>
            <label className="flex cursor-pointer items-center justify-between gap-3 border-t border-[var(--p-border-subtle)] pt-2.5">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--p-ink-strong)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--p-primary)]" aria-hidden="true" />
                Reply with a made-up name
              </span>
              <input
                type="checkbox"
                checked={pendingAction.usePenName}
                onChange={(event) => togglePenName(event.target.checked)}
                data-testid="publicAuthPenNameToggle"
                className="h-4 w-4 rounded border-[var(--p-border)] accent-[var(--p-primary-fill)]"
              />
            </label>
          </div>
        ) : pendingAction?.kind === 'reaction' ? (
          <div className="mb-4 flex items-center gap-2 rounded-2xl border border-[var(--p-brief-border)] bg-[var(--p-brief-box)] px-3.5 py-2.5 text-xs font-semibold text-[var(--p-ink-strong)]">
            <span className="text-base" aria-hidden="true">{pendingAction.emoji}</span>
            <span>Your “{pendingAction.label}” reaction will be saved right away.</span>
          </div>
        ) : pendingAction?.kind === 'upvote' ? (
          <div className="mb-4 rounded-2xl border border-[var(--p-brief-border)] bg-[var(--p-brief-box)] px-3.5 py-2.5 text-xs font-semibold text-[var(--p-ink-strong)]">
            Your helpful vote on {pendingAction.authorName}’s reply will be saved right away.
          </div>
        ) : null}

        {verificationSent ? (
          <div className="space-y-3 rounded-2xl border border-[var(--p-border)] bg-[var(--p-surface-raised)] p-4 text-sm" data-testid="publicAuthVerifySent">
            <p className="m-0 font-bold text-[var(--p-ink)]">Check {verificationSent}</p>
            <p className="m-0 text-xs leading-relaxed text-[var(--p-ink-sec)]">
              Tap the confirmation link we just sent you and keep this tab open: it signs you in here as soon as your email is confirmed{pendingAction?.kind === 'reply' ? ', and your reply posts' : ''}.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-10 w-full items-center justify-center rounded-xl bg-[var(--p-primary-fill)] px-4 text-sm font-bold text-white hover:opacity-90"
            >
              Back to story
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {error ? (
              <div role="alert" className="rounded-xl border border-[var(--p-red-border)] bg-[var(--p-red-tint)] px-3.5 py-2.5 text-xs font-semibold text-[var(--p-red)]">
                {error}
              </div>
            ) : null}

            {/* 1-Tap OAuth buttons */}
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => { void handleOAuth('apple'); }}
                disabled={Boolean(oauthLoading) || submitting}
                data-testid="publicAuthApple"
                className="flex h-11 w-full items-center justify-center gap-2.5 rounded-xl bg-[var(--p-ink)] px-4 text-sm font-bold text-[var(--p-surface)] transition hover:opacity-90 disabled:opacity-50"
              >
                <AppleIcon />
                {oauthLoading === 'apple' ? 'Opening Apple…' : 'Continue with Apple'}
              </button>
              <button
                type="button"
                onClick={() => { void handleOAuth('google'); }}
                disabled={Boolean(oauthLoading) || submitting}
                data-testid="publicAuthGoogle"
                className="flex h-11 w-full items-center justify-center gap-2.5 rounded-xl border border-[var(--p-border)] bg-[var(--p-surface-raised)] px-4 text-sm font-bold text-[var(--p-ink)] transition hover:bg-[var(--p-surface-sunken)] disabled:opacity-50"
              >
                <GoogleIcon />
                {oauthLoading === 'google' ? 'Opening Google…' : 'Continue with Google'}
              </button>
            </div>

            <div className="relative py-1 text-center">
              <div className="absolute inset-x-0 top-1/2 h-px bg-[var(--p-border)]" aria-hidden="true" />
              <span className="relative bg-[var(--p-surface)] px-2.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--p-ink-muted)]">
                or with email
              </span>
            </div>

            {mode === 'pick' ? (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => { setError(''); setMode('login'); }}
                  data-testid="publicAuthChooseLogin"
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-[var(--p-border)] bg-[var(--p-surface)] px-3 text-xs font-bold text-[var(--p-ink)] transition hover:bg-[var(--p-surface-raised)]"
                >
                  <Mail className="h-3.5 w-3.5" aria-hidden="true" /> Sign in
                </button>
                <button
                  type="button"
                  onClick={() => { setError(''); setMode('register'); }}
                  data-testid="publicAuthChooseRegister"
                  className="inline-flex h-10 items-center justify-center rounded-xl border border-[var(--p-brief-border)] bg-[var(--p-primary-tint)] px-3 text-xs font-bold text-[var(--p-primary)] transition hover:bg-[var(--p-primary-tint-strong)]"
                >
                  Create free account
                </button>
              </div>
            ) : mode === 'login' ? (
              <form onSubmit={handleLogin} className="space-y-3" data-testid="publicAuthLoginForm">
                <div>
                  <label htmlFor="public-auth-email" className="mb-1 block text-xs font-semibold text-[var(--p-ink-strong)]">
                    Email
                  </label>
                  <input
                    id="public-auth-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@example.com"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor="public-auth-password" className="mb-1 block text-xs font-semibold text-[var(--p-ink-strong)]">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="public-auth-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder="Your password"
                      className={`${inputClass} pr-10`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--p-ink-muted)] hover:text-[var(--p-ink)]"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  data-testid="publicAuthLoginSubmit"
                  className="inline-flex h-11 w-full items-center justify-center rounded-xl bg-[var(--p-primary-fill)] px-4 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50"
                >
                  {submitting
                    ? 'Signing in…'
                    : pendingAction?.kind === 'reply'
                      ? 'Sign in & post reply'
                      : 'Sign in & continue'}
                </button>
                <div className="flex items-center justify-between text-xs">
                  <button type="button" onClick={() => { setError(''); setMode('register'); }} className="font-semibold text-[var(--p-primary)] hover:underline">
                    Need an account? Sign up
                  </button>
                  <Link href="/forgot-password" onClick={() => carryAuthEmail(email)} className="text-[var(--p-ink-muted)] hover:underline">
                    Forgot password?
                  </Link>
                </div>
              </form>
            ) : (
              <form onSubmit={handleRegister} className="space-y-3" data-testid="publicAuthRegisterForm">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="public-auth-first" className="mb-1 block text-xs font-semibold text-[var(--p-ink-strong)]">
                      First name
                    </label>
                    <input
                      id="public-auth-first"
                      type="text"
                      autoComplete="given-name"
                      required
                      value={firstName}
                      onChange={(event) => setFirstName(event.target.value)}
                      placeholder="First"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="public-auth-last" className="mb-1 block text-xs font-semibold text-[var(--p-ink-strong)]">
                      Last name
                    </label>
                    <input
                      id="public-auth-last"
                      type="text"
                      autoComplete="family-name"
                      required
                      value={lastName}
                      onChange={(event) => setLastName(event.target.value)}
                      placeholder="Last"
                      className={inputClass}
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="public-auth-reg-email" className="mb-1 block text-xs font-semibold text-[var(--p-ink-strong)]">
                    Email
                  </label>
                  <input
                    id="public-auth-reg-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@example.com"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor="public-auth-reg-password" className="mb-1 block text-xs font-semibold text-[var(--p-ink-strong)]">
                    Password <span className="font-normal text-[var(--p-ink-muted)]">(12+ characters)</span>
                  </label>
                  <div className="relative">
                    <input
                      id="public-auth-reg-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={PASSWORD_MIN_LENGTH}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder="Create a passphrase"
                      className={`${inputClass} pr-10`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--p-ink-muted)] hover:text-[var(--p-ink)]"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
                <label className="flex cursor-pointer items-start gap-2 text-[11px] leading-relaxed text-[var(--p-ink-sec)]">
                  <input
                    type="checkbox"
                    checked={termsAccepted}
                    onChange={(event) => setTermsAccepted(event.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-[var(--p-border)] accent-[var(--p-primary-fill)]"
                  />
                  <span>
                    I agree to Pantopus’s{' '}
                    <Link href="/terms" target="_blank" className="font-semibold text-[var(--p-primary)] underline">Terms</Link>{' '}
                    and{' '}
                    <Link href="/privacy" target="_blank" className="font-semibold text-[var(--p-primary)] underline">Privacy Policy</Link>.
                  </span>
                </label>
                <button
                  type="submit"
                  disabled={submitting}
                  data-testid="publicAuthRegisterSubmit"
                  className="inline-flex h-11 w-full items-center justify-center rounded-xl bg-[var(--p-primary-fill)] px-4 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50"
                >
                  {submitting
                    ? 'Creating account…'
                    : pendingAction?.kind === 'reply'
                      ? 'Create account & post reply'
                      : 'Create free account'}
                </button>
                <div className="text-center text-xs">
                  <button type="button" onClick={() => { setError(''); setMode('login'); }} className="font-semibold text-[var(--p-primary)] hover:underline">
                    Already have an account? Sign in
                  </button>
                </div>
              </form>
            )}

            <p className="m-0 flex items-center justify-center gap-1.5 pt-1 text-center text-[11px] text-[var(--p-ink-muted)]">
              <Lock className="h-3 w-3 flex-shrink-0" aria-hidden="true" />
              No home address required to join local news discussions.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
