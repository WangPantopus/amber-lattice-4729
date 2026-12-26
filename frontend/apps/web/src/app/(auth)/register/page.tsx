'use client';

// ============================================================
// Register — name, email and password (or OAuth).
//
// First and last name are required (middle is optional): they are how
// the household, neighbors and helpers know the person. No username:
// the backend makes one up, and the person can choose their own later
// in Edit Profile. The page usually receives a pendingPlace stashed by
// /start, and lands on /app/place to claim it.
// ============================================================

import { useEffect, useMemo, useState } from 'react';
import { carryAuthEmail } from '@/lib/auth-email';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import * as api from '@pantopus/api';
import { bindPlaceArrival } from '@/components/place/pendingPlace';
import PantopusBadge from '@/components/PantopusBadge';
import AuthForm from '@/components/auth/AuthForm';
import {
  authPageHref,
  extractApiError,
  extractFieldErrors,
  normalizeEmail,
  oauthRedirectParamForWeb,
  readAuthRedirectQuery,
  safeRedirectPath,
} from '@/lib/auth-utils';
import { markLeavingAuthPage, useLeavingAuthPage } from '@/lib/auth-leaving';
import { launchFeatures } from '@/lib/featureFlags';
import { OAUTH_ATTEMPT_UNAVAILABLE_ERROR, beginOAuthAttempt } from '@/lib/oauth-attempt';
import { rememberPendingSignIn, takeReturnedSignUp } from '@/lib/pending-sign-in';
import { intentFromPath, stampEntryIntentFromPath } from '@/lib/entryIntent';
import WithSearchParams, { type SearchParamsProps } from '@/components/auth/WithSearchParams';

const PASSWORD_MIN_LENGTH = 12;

function RegisterContent({ searchParams }: SearchParamsProps) {
  const router = useRouter();
  const prefillEmail = (searchParams?.get('email') || '').trim().toLowerCase();
  const redirectTo = safeRedirectPath(readAuthRedirectQuery(searchParams), '/app/place');
  // A friend's invite link (/join/:code) arrives as ?invite_code=; sending it credits them with this account.
  // Anything the server's code rule would refuse is left out rather than failing sign-up.
  const rawInviteCode = (searchParams?.get('invite_code') || '').trim();
  const inviteCode = /^[A-Za-z0-9_-]{6,12}$/.test(rawInviteCode) ? rawInviteCode : '';
  type FieldErrors = Record<string, string>;
  const [formData, setFormData] = useState({
    firstName: '',
    middleName: '',
    lastName: '',
    email: '',
    password: '',
    confirmPassword: '',
  });
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitting, setLoading] = useState(false);
  // Signed up and on the way to the next page: the form stays busy until that page shows.
  const leaving = useLeavingAuthPage();
  const loading = submitting || leaving;
  const [showPw, setShowPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  // The refused address has an account: the ways on from here, with the address filled in.
  const [emailTaken, setEmailTaken] = useState(false);
  const [resending, setResending] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<string | null>(null);

  useEffect(() => {
    if (!prefillEmail) return;
    setFormData((prev) => (prev.email ? prev : { ...prev, email: prefillEmail }));
  }, [prefillEmail]);

  // Back from "Use a different email": everything but the address is as they typed it, the terms as they accepted them.
  useEffect(() => {
    const typed = takeReturnedSignUp();
    if (!typed) return undefined;
    setFormData((prev) => ({ ...prev, ...typed, confirmPassword: typed.password }));
    setTermsAccepted(true);
    // Once the form takes typing again: it is still busy while this page arrives.
    const timer = setTimeout(() => {
      const field = document.getElementById('email') as HTMLInputElement | null;
      field?.focus();
      field?.select();
    }, 100);
    return () => clearTimeout(timer);
  }, []);

  // Funnel: the register form mounted (fires once per mount; the anon id
  // joins this to the T0 preview events).
  useEffect(() => {
    api.recordFunnelEvent('register_started');
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const key = e.target.name;
    if (error) setError('');
    setEmailTaken(false);
    setFormData((prev) => ({
      ...prev,
      [key]: e.target.value,
    }));
    setFieldErrors((prev) => {
      const next = { ...prev };
      let changed = false;
      if (prev[key]) {
        delete next[key];
        changed = true;
      }
      if ((key === 'password' || key === 'confirmPassword') && prev.confirmPassword) {
        delete next.confirmPassword;
        changed = true;
      }
      if (!changed) return prev;
      return next;
    });
  };

  const passwordHint = useMemo(() => {
    const p = formData.password;
    if (!p) return `Use at least ${PASSWORD_MIN_LENGTH} characters. A passphrase is a strong choice.`;
    if (p.length < PASSWORD_MIN_LENGTH) return `Too short. Aim for ${PASSWORD_MIN_LENGTH}+ characters.`;
    if (p.length < 16) return 'Good start. Longer is even better.';
    return 'Strong password length.';
  }, [formData.password]);

  // The server says the same whether or not the address waits to be confirmed, and sends only if it does.
  const sendConfirmation = async () => {
    setResending(true);
    try {
      await api.auth.resendVerification(normalizeEmail(formData.email), redirectTo);
      router.push(authPageHref('/verify-email-sent', redirectTo, { email: normalizeEmail(formData.email) }));
    } catch (err) {
      setEmailTaken(false);
      setError(extractApiError(err, 'Could not send the email. Please try again.'));
    } finally { setResending(false); }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setEmailTaken(false);
    setFieldErrors({});

    const nextFieldErrors: FieldErrors = {};

    if (!formData.firstName.trim()) {
      nextFieldErrors.firstName = 'Enter your first name.';
    }
    if (!formData.lastName.trim()) {
      nextFieldErrors.lastName = 'Enter your last name.';
    }
    if (formData.password.length < PASSWORD_MIN_LENGTH) {
      nextFieldErrors.password = `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
    }
    if (formData.password !== formData.confirmPassword) {
      nextFieldErrors.confirmPassword = 'Passwords do not match.';
    }
    if (!termsAccepted) {
      nextFieldErrors.terms = 'You must accept the Terms of Service and Privacy Policy.';
    }
    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      setError(Object.values(nextFieldErrors)[0]);
      document.getElementById(Object.keys(nextFieldErrors)[0])?.focus();
      return;
    }

    setLoading(true);

    try {
      const anonId = api.getFunnelAnonId();
      const middleName = formData.middleName.trim();
      const response = await api.auth.register({
        firstName: formData.firstName.trim(),
        ...(middleName ? { middleName } : {}),
        lastName: formData.lastName.trim(),
        email: normalizeEmail(formData.email),
        password: formData.password,
        redirectTo,
        ...(anonId ? { anon_id: anonId } : {}),
        ...(inviteCode ? { invite_code: inviteCode } : {}),
      });

      bindPlaceArrival(redirectTo, response.user?.id);
      stampEntryIntentFromPath(redirectTo);
      const token = response.accessToken || response.token;
      // From here the next page is on its way: keep the form busy until it shows (lib/auth-leaving).
      markLeavingAuthPage();
      if (token) {
        // Backend sets httpOnly cookies via same-origin proxy.
        router.push(safeRedirectPath(redirectTo, '/app/place'));
      } else {
        // This tab signs itself in once the email is confirmed (lib/pending-sign-in).
        rememberPendingSignIn(normalizeEmail(formData.email), formData.password, {
          firstName: formData.firstName, middleName: formData.middleName, lastName: formData.lastName,
        });
        router.push(authPageHref('/verify-email-sent', redirectTo, { email: normalizeEmail(formData.email) }));
      }
    } catch (err: unknown) {
      setFieldErrors(extractFieldErrors(err));
      const message = extractApiError(err, 'Registration failed. Please try again.');
      setEmailTaken(/^email already registered/i.test(message));
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  const handleOAuth = async (provider: 'google' | 'apple') => {
    if (oauthLoading) return;
    setOauthLoading(provider);
    try {
      // A friend's link's code rides the attempt, so a Google or Apple sign-up credits them too.
      const nonce = beginOAuthAttempt(inviteCode || undefined);
      if (!nonce) {
        setError(OAUTH_ATTEMPT_UNAVAILABLE_ERROR);
        setOauthLoading(null);
        return;
      }
      const { url } = await api.auth.getOAuthUrl(
        provider,
        oauthRedirectParamForWeb(redirectTo, typeof window !== 'undefined' ? window.location.origin : undefined, nonce),
      );
      window.location.href = url;
    } catch (err: unknown) {
      setError(extractApiError(err, `Failed to start ${provider} sign-in`));
      setOauthLoading(null);
    }
  };

  const inputClass =
    'appearance-none block w-full px-3 py-2 rounded-md shadow-sm ' +
    'border border-app-border ' +
    'bg-app-surface ' +
    'text-app-text ' +
    'placeholder-gray-400 dark:placeholder-gray-500 ' +
    'focus:outline-none focus:ring-primary-500 focus:border-primary-500';
  const inputErrorClass = ' border-red-300 dark:border-red-700 bg-red-50/40 dark:bg-red-950/20';
  const fieldErrorClass = 'mt-1 text-xs text-red-600 dark:text-red-300';

  const labelClass = 'block text-sm font-medium text-app-text-strong';

  return (
    <div className="min-h-screen bg-gradient-to-b from-blue-50 to-white dark:from-gray-950 dark:to-gray-950 flex flex-col justify-center py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-lg">
        <div className="flex justify-center">
          <PantopusBadge />
        </div>

        <h1 className="mt-6 text-center text-3xl font-bold text-app-text dark:text-white">
          Create your free account
        </h1>

        <p className="mt-2 text-center text-sm text-app-text-secondary">
          {/* Launch cut #1 (Beacon): the copy leaves Beacons out. Someone sent here from a card is told about the card. */}
          {intentFromPath(redirectTo) === 'card' ? 'For cards with your own photo or voice. Your card is kept, and you go right back to it.' : launchFeatures.beacon ? 'Keep track of your home, join conversations, and follow Beacons.' : 'Keep track of your home and join conversations.'}
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-lg">
        <div className="bg-app-surface/90 backdrop-blur py-8 px-4 shadow-lg shadow-black/5 dark:shadow-black/30 rounded-2xl border border-app-border-subtle sm:px-10">
          <AuthForm fieldsClassName="space-y-6" onSubmit={handleSubmit}>
            {/* Name: first and last are required, middle is optional */}
            <div>
              <label htmlFor="firstName" className={labelClass}>
                First name <span className="text-red-500">*</span>
              </label>
              <div className="mt-1">
                <input
                  id="firstName"
                  name="firstName"
                  type="text"
                  autoComplete="given-name"
                  required
                  maxLength={255}
                  value={formData.firstName}
                  onChange={handleChange}
                  aria-invalid={fieldErrors.firstName ? true : undefined}
                  aria-describedby={fieldErrors.firstName ? 'firstName-error' : undefined}
                  className={inputClass + (fieldErrors.firstName ? inputErrorClass : '')}
                />
                {fieldErrors.firstName ? <p id="firstName-error" className={fieldErrorClass}>{fieldErrors.firstName}</p> : null}
              </div>
            </div>

            <div>
              <label htmlFor="middleName" className={labelClass}>
                Middle name <span className="font-normal text-app-text-secondary">(optional)</span>
              </label>
              <div className="mt-1">
                <input
                  id="middleName"
                  name="middleName"
                  type="text"
                  autoComplete="additional-name"
                  maxLength={255}
                  value={formData.middleName}
                  onChange={handleChange}
                  className={inputClass + (fieldErrors.middleName ? inputErrorClass : '')}
                />
                {fieldErrors.middleName ? <p className={fieldErrorClass}>{fieldErrors.middleName}</p> : null}
              </div>
            </div>

            <div>
              <label htmlFor="lastName" className={labelClass}>
                Last name <span className="text-red-500">*</span>
              </label>
              <div className="mt-1">
                <input
                  id="lastName"
                  name="lastName"
                  type="text"
                  autoComplete="family-name"
                  required
                  maxLength={255}
                  value={formData.lastName}
                  onChange={handleChange}
                  aria-invalid={fieldErrors.lastName ? true : undefined}
                  aria-describedby={fieldErrors.lastName ? 'lastName-error' : undefined}
                  className={inputClass + (fieldErrors.lastName ? inputErrorClass : '')}
                />
                {fieldErrors.lastName ? <p id="lastName-error" className={fieldErrorClass}>{fieldErrors.lastName}</p> : null}
              </div>
            </div>

            {/* Email */}
            <div>
              <label htmlFor="email" className={labelClass}>
                Email address <span className="text-red-500">*</span>
              </label>
              <div className="mt-1">
                <input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={formData.email}
                  onChange={handleChange}
                  className={inputClass + (fieldErrors.email ? inputErrorClass : '')}
                  placeholder="you@example.com"
                />
                {fieldErrors.email ? <p className={fieldErrorClass}>{fieldErrors.email}</p> : null}
              </div>
            </div>

            {/* Password */}
            <div>
              <label htmlFor="password" className={labelClass}>
                Password <span className="text-red-500">*</span>
              </label>
              <div className="mt-1 relative">
                <input
                  id="password"
                  name="password"
                  type={showPw ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={PASSWORD_MIN_LENGTH}
                  value={formData.password}
                  onChange={handleChange}
                  className={inputClass + ' pr-20' + (fieldErrors.password ? inputErrorClass : '')}
                  placeholder="Create a secure password"
                />
                <button
                  type="button"
                  onClick={() => setShowPw((v) => !v)}
                  aria-label={showPw ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-2 my-auto h-9 px-3 rounded-md text-sm font-medium text-app-text-strong hover:bg-app-hover dark:hover:bg-gray-800"
                >
                  {showPw ? 'Hide' : 'Show'}
                </button>
              </div>
              {fieldErrors.password ? <p className={fieldErrorClass}>{fieldErrors.password}</p> : null}
              <p className="mt-1 text-xs text-app-text-secondary dark:text-app-text-muted">{passwordHint}</p>
            </div>

            <div>
              <label htmlFor="confirmPassword" className={labelClass}>
                Confirm password <span className="text-red-500">*</span>
              </label>
              <div className="mt-1 relative">
                <input
                  id="confirmPassword"
                  name="confirmPassword"
                  type={showConfirmPw ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={PASSWORD_MIN_LENGTH}
                  value={formData.confirmPassword}
                  onChange={handleChange}
                  className={inputClass + ' pr-20' + (fieldErrors.confirmPassword ? inputErrorClass : '')}
                  placeholder="Repeat your password"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPw((v) => !v)}
                  aria-label={showConfirmPw ? 'Hide confirm password' : 'Show confirm password'}
                  className="absolute inset-y-0 right-2 my-auto h-9 px-3 rounded-md text-sm font-medium text-app-text-strong hover:bg-app-hover dark:hover:bg-gray-800"
                >
                  {showConfirmPw ? 'Hide' : 'Show'}
                </button>
              </div>
              {fieldErrors.confirmPassword ? <p className={fieldErrorClass}>{fieldErrors.confirmPassword}</p> : null}
            </div>

            {/* Terms */}
            <div>
              <div className="flex items-start gap-3">
                <input
                  id="terms"
                  name="terms"
                  type="checkbox"
                  checked={termsAccepted}
                  onChange={(e) => {
                    setTermsAccepted(e.target.checked);
                    if (e.target.checked && fieldErrors.terms) {
                      setFieldErrors((prev) => {
                        const next = { ...prev };
                        delete next.terms;
                        return next;
                      });
                    }
                  }}
                  className={`mt-1 h-4 w-4 text-primary-600 focus:ring-primary-500 border-app-border rounded bg-app-surface${fieldErrors.terms ? ' border-red-300 dark:border-red-700' : ''}`}
                />
                <label htmlFor="terms" className="text-sm text-app-text-strong">
                  I agree to the{' '}
                  <Link href="/terms" className="text-primary-700 dark:text-primary-300 hover:opacity-90">
                    Terms of Service
                  </Link>{' '}
                  and{' '}
                  <Link href="/privacy" className="text-primary-700 dark:text-primary-300 hover:opacity-90">
                    Privacy Policy
                  </Link>
                  .
                </label>
              </div>
              {fieldErrors.terms ? <p className={fieldErrorClass}>{fieldErrors.terms}</p> : null}
            </div>

            {/* Beside the button that was pressed: on a phone the top of this form is a screen away. */}
            {error && (
              <div role="alert" className="bg-red-50 dark:bg-red-950 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-200 px-4 py-3 rounded-lg whitespace-pre-line">
                {emailTaken ? 'This email already has an account.' : error}
                {emailTaken && (
                  <div className="mt-3 space-y-3">
                    <div className="flex flex-wrap gap-2">
                      <Link href={authPageHref('/login', redirectTo)} onClick={() => carryAuthEmail(formData.email)}
                        className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700">Sign in</Link>
                      <Link href={authPageHref('/forgot-password', redirectTo)} onClick={() => carryAuthEmail(formData.email)}
                        className="rounded-lg border border-app-border bg-app-surface px-4 py-2 text-sm font-semibold text-app-text hover:bg-app-hover">Forgot password</Link>
                    </div>
                    <p className="text-sm text-app-text">Signed up before but never confirmed it?{' '}
                      <button type="button" onClick={() => void sendConfirmation()} disabled={resending} className="font-semibold underline disabled:opacity-50">
                        {resending ? 'Sending…' : 'Send a new confirmation email'}</button></p>
                  </div>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full flex justify-center py-2.5 px-4 rounded-lg shadow-sm text-sm font-semibold text-white bg-primary-600 hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-400/40 disabled:opacity-50 disabled:cursor-not-allowed transition"
            >
              {loading ? 'Creating account...' : 'Create account'}
            </button>

            <p className="text-center text-xs text-app-text-secondary dark:text-app-text-muted">
              Use the name people know you by. You can change it later in your profile.
            </p>
          </AuthForm>

          <div className="mt-6">
            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-app-border" />
              </div>
              <div className="relative flex justify-center text-sm">
                <span className="px-2 bg-app-surface/90 text-app-text-secondary">
                  Or continue with
                </span>
              </div>
            </div>

            <div className="mt-6 grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={!!oauthLoading}
                onClick={() => handleOAuth('google')}
                className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 border border-app-border rounded-md shadow-sm bg-app-surface text-sm font-medium text-app-text-strong hover:bg-app-hover dark:hover:bg-gray-700 transition disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <svg className="h-5 w-5" viewBox="0 0 24 24">
                  <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4" />
                  <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
                  <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
                  <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
                </svg>
                {oauthLoading === 'google' ? 'Redirecting...' : 'Continue with Google'}
              </button>
              <button
                type="button"
                disabled={!!oauthLoading}
                onClick={() => handleOAuth('apple')}
                className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 border border-app-border rounded-md shadow-sm bg-app-surface text-sm font-medium text-app-text-strong hover:bg-app-hover dark:hover:bg-gray-700 transition disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M17.05 20.28c-.98.95-2.05.88-3.08.4-1.09-.5-2.08-.48-3.24 0-1.44.62-2.2.44-3.06-.4C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
                </svg>
                {oauthLoading === 'apple' ? 'Redirecting...' : 'Continue with Apple'}
              </button>
            </div>
          </div>
        </div>

        <p className="mt-6 text-center text-sm text-app-text-secondary dark:text-app-text-muted">
          Already have an account?{' '}
          <Link href={authPageHref('/login', redirectTo)} className="font-medium text-primary-700 dark:text-primary-300 hover:opacity-90">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}

export default function RegisterPage() {
  return <WithSearchParams Content={RegisterContent} />;
}
