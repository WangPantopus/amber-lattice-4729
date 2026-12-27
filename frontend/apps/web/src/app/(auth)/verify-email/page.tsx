'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import * as api from '@pantopus/api';
import PantopusBadge from '@/components/PantopusBadge';
import { authPageHref, readAuthRedirectQuery, safeRedirectPath, extractApiError, normalizeEmail } from '@/lib/auth-utils';
import { rememberSignInHandoff, takeSignInHandoff } from '@/lib/email-verified-handoff';
import { announceEmailConfirmed } from '@/lib/pending-sign-in';
import WithSearchParams, { type SearchParamsProps } from '@/components/auth/WithSearchParams';

type VerifyState = 'verifying' | 'success' | 'error';

/** How long a sign-up tab in this browser gets to sign in before this one offers Sign in. */
const SIGN_UP_TAB_WAIT_MS = 3000;

function VerifyEmailPageContent({ searchParams }: SearchParamsProps) {
  const router = useRouter();
  const redirectTo = safeRedirectPath(readAuthRedirectQuery(searchParams), '/app/place');
  const loginHref = authPageHref('/login', redirectTo);
  // Sign in after a confirmation says so instead of "Welcome back".
  const confirmedLoginHref = authPageHref('/login', redirectTo, { confirmed: '1' });
  const requestRef = useRef<{ key: string; promise: ReturnType<typeof api.auth.verifyEmail> } | null>(null);
  const redirectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopAnnouncingRef = useRef<(() => void) | null>(null);

  const [state, setState] = useState<VerifyState>('verifying');
  const [message, setMessage] = useState('Verifying your email...');
  const [resending, setResending] = useState(false);
  // A new link was asked for from here: what is shown is news, not the refusal.
  const [resent, setResent] = useState(false);
  const [emailHint, setEmailHint] = useState('');
  // Offline, timed out or Pantopus busy: the link wasn't checked and still works, so offer the
  // same link again rather than a new one.
  const [canRetry, setCanRetry] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Cleanup redirect timeout on unmount
  useEffect(() => {
    return () => {
      if (redirectTimeoutRef.current) clearTimeout(redirectTimeoutRef.current);
      stopAnnouncingRef.current?.();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    async function run() {
      const hashParams = new URLSearchParams(
        typeof window !== 'undefined' ? window.location.hash.replace(/^#/, '') : ''
      );

      const tokenHash = searchParams?.get('token_hash') || hashParams.get('token_hash') || '';
      const token = searchParams?.get('token') || hashParams.get('token') || '';
      const email = normalizeEmail(searchParams?.get('email') || hashParams.get('email') || '');
      const typeParam = searchParams?.get('type') || hashParams.get('type') || 'signup';
      const allowedTypes = new Set(['email', 'signup', 'magiclink']);
      const type = (allowedTypes.has(typeParam) ? typeParam : 'signup') as 'email' | 'signup' | 'magiclink';

      setEmailHint(email);

      // Require a verification token — do not trust access_token alone
      if (!tokenHash && !token) {
        if (!cancelled) {
          setState('error');
          setCanRetry(false);
          setMessage('Verification link is missing required token parameters.');
        }
        return;
      }

      try {
        timeoutId = setTimeout(() => {
          if (cancelled) return;
          setState('error');
          setCanRetry(true);
          setMessage('Verification request timed out. Please try again or contact support.');
        }, 15000);

        const key = JSON.stringify([tokenHash, token, email, type, attempt]);
        if (requestRef.current?.key !== key) {
          requestRef.current = { key, promise: api.auth.verifyEmail({
            tokenHash: tokenHash || undefined, token: token || undefined,
            email: email || undefined, type,
          }) };
        }
        const res = await requestRef.current.promise;
        if (timeoutId) clearTimeout(timeoutId);
        if (!cancelled) {
          setState('success');
          setMessage(res?.message || 'Email verified successfully. You can now sign in.');
          rememberSignInHandoff(email, 'email-confirmed');
          // The tab in this browser that signed up with this address signs itself in; this one then follows it
          // into the app. Otherwise (another browser or device), Sign in here.
          stopAnnouncingRef.current?.();
          stopAnnouncingRef.current = announceEmailConfirmed(email, () => {
            if (redirectTimeoutRef.current) clearTimeout(redirectTimeoutRef.current);
            takeSignInHandoff();
            router.push(redirectTo);
          });
          redirectTimeoutRef.current = setTimeout(() => router.push(confirmedLoginHref), SIGN_UP_TAB_WAIT_MS);
        }
      } catch (err: unknown) {
        if (timeoutId) clearTimeout(timeoutId);
        if (!cancelled) {
          const statusCode = (err as { statusCode?: number } | null)?.statusCode;
          setState('error');
          setCanRetry(statusCode === undefined || statusCode === 429 || statusCode >= 500);
          setMessage(extractApiError(err, 'Verification failed. The link may be invalid or expired.'));
        }
      }
    }

    run();
    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [searchParams, router, confirmedLoginHref, redirectTo, attempt]);

  const retry = () => {
    setState('verifying');
    setMessage('Verifying your email...');
    setAttempt((n) => n + 1);
  };

  const resend = async () => {
    if (!emailHint) {
      setMessage('Sign in with your email to get a new link.');
      setState('error');
      return;
    }
    setResending(true);
    try {
      const res = await api.auth.resendVerification(emailHint, redirectTo);
      setResent(true);
      setMessage(res?.message || 'If this address still needs confirming, a new link is on its way.');
    } catch (err: unknown) {
      setMessage(extractApiError(err, 'Could not resend verification email.'));
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-blue-50 to-white dark:from-gray-950 dark:to-gray-950 flex flex-col justify-center py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <div className="flex justify-center">
          <PantopusBadge />
        </div>
        <h1 className="mt-6 text-center text-3xl font-bold text-app-text dark:text-white">Verify your email</h1>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="bg-app-surface/90 backdrop-blur py-8 px-4 shadow-lg shadow-black/5 dark:shadow-black/30 rounded-2xl border border-app-border-subtle sm:px-10">
          <div
            role={state === 'error' && !resent ? 'alert' : 'status'}
            className={`rounded-lg px-4 py-3 text-sm ${
              state === 'success'
                ? 'bg-green-50 border border-green-200 text-green-700 dark:bg-green-950 dark:border-green-900 dark:text-green-200'
                : state === 'error' && !resent
                  ? 'bg-red-50 border border-red-200 text-red-700 dark:bg-red-950 dark:border-red-900 dark:text-red-200'
                  : 'bg-blue-50 border border-blue-200 text-blue-700 dark:bg-blue-950 dark:border-blue-900 dark:text-blue-200'
            }`}
          >
            {message}
          </div>

          <div className="mt-6 space-y-3">
            <Link
              href={loginHref}
              className="w-full inline-flex justify-center py-2.5 px-4 rounded-lg shadow-sm text-sm font-semibold text-white bg-primary-600 hover:bg-primary-700"
            >
              Go to Sign in
            </Link>

            {state === 'error' && canRetry ? (
              <button
                type="button"
                onClick={retry}
                className="w-full py-2 text-sm font-medium text-primary-700 dark:text-primary-300 hover:opacity-90"
              >
                Try again
              </button>
            ) : null}
            {state === 'error' && !canRetry ? (
              <button
                type="button"
                onClick={resend}
                disabled={resending}
                className="w-full py-2 text-sm font-medium text-primary-700 dark:text-primary-300 hover:opacity-90 disabled:opacity-60"
              >
                {resending ? 'Sending…' : resent ? 'Send it again' : 'Send a new link'}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function VerifyEmailPage() {
  return <WithSearchParams Content={VerifyEmailPageContent} />;
}
