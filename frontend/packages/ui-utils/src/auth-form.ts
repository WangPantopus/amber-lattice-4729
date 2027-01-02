/**
 * Shared auth form helpers (web + mobile): redirects, API errors, email normalization.
 */

/**
 * Read post-login redirect from common query param names used across the app.
 */
export function readAuthRedirectQuery(params: Pick<URLSearchParams, 'get'> | null | undefined): string | undefined {
  const raw =
    params?.get('redirectTo') ||
    params?.get('redirect') ||
    params?.get('returnUrl');
  return raw?.trim() || undefined;
}

/**
 * Validate a redirect path (+ optional same-origin query) for internal navigation after login/register.
 */
export function safeRedirectPath(redirectTo: string | null | undefined, fallback = '/app/hub'): string {
  if (!redirectTo) return fallback;
  let target = redirectTo.trim();
  // URLSearchParams already decodes the outer query. Only decode a legacy
  // encoded *whole* path here; decoding its query again corrupts nested URLs.
  try {
    if (/^%2f/i.test(target)) target = decodeURIComponent(target);
    if (/[\s\u0000-\u001f\u007f]/.test(target)) return fallback;
    const boundary = target.search(/[?#]/);
    const rawPath = boundary < 0 ? target : target.slice(0, boundary);
    const suffix = boundary < 0 ? '' : target.slice(boundary);
    const path = decodeURIComponent(rawPath);
    if (/[\s\u0000-\u001f\u007f%\\]/.test(path) || path.includes('//') || path.includes('..')) return fallback;
    const allowed = path.startsWith('/app/') ||
      /^\/(?:invite|persona|posts)\/[a-zA-Z0-9_-]+$/.test(path) ||
      // A business's public page, or one of its pages (/b/:username/:slug).
      /^\/b\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)?$/.test(path) ||
      // A letter's claim page (/open/:mailId?token=…), opened from its email before signing in.
      /^\/open\/[a-fA-F0-9-]+$/.test(path) ||
      // A business's payment link (/pay/:token) or counter QR (/pay/b/:username): sign in to pay and come back.
      /^\/pay\/(?:b\/[a-zA-Z0-9_.-]{1,64}|[A-Za-z0-9_-]{32,128})$/.test(path) ||
      // Booking a time (/book/:page, a service on it, its last step, or a one-off link): sign in to book and come back.
      /^\/book\/[a-zA-Z0-9_-]{1,128}(?:\/[a-zA-Z0-9_-]{1,128}(?:\/confirm)?)?$/.test(path) ||
      // A session package's own page.
      /^\/book\/[a-zA-Z0-9_-]{1,128}\/packages\/[a-fA-F0-9-]{36}$/.test(path) ||
      // An order's own page (/order/<order id>). A guest's receipt link (/order/<token>) is never a target.
      /^\/order\/[a-fA-F0-9-]{36}$/.test(path) ||
      // Finding a business: everywhere, in a town, or one kind of business there.
      /^\/businesses\/explore(?:\/[a-z0-9-]{1,100}){0,2}$/.test(path) ||
      // A local news story: sign in or join from it to answer, and come back to it.
      /^\/news(?:\/[a-z0-9-]{1,120}){3}$/.test(path) ||
      // "List your business": make an account from a customer's invitation and come back to it.
      path === '/list-your-business' ||
      // A Crew Day's invitation: sign in to reserve and come back to it. (A visit's private link is never a target.)
      /^\/crew-day\/[a-hjkmnp-z2-9]{8}$/.test(path) ||
      // Saving a guest's receipt to an account. Its token waits in the browser, never in this address.
      (path === '/claim-receipt' && !suffix) ||
      /^\/@[a-zA-Z0-9_-]+$/.test(path) ||
      // A person's profile (pantopus.com/<username>, /u/<username>, or its posts): sign in or join from it and come
      // back to it. A username is 3 to 30 letters, numbers or underscores; a link for one purpose is never a target,
      // and neither are the sign-in pages or the API that share the site's top level.
      (/^\/(?:u\/)?[a-zA-Z0-9_]{3,30}(?:\/posts)?$/.test(path)
        && !/^\/(?:login|register|logout|signout|auth|session|api)(?:\/|$)/i.test(path));
    return allowed ? path + suffix : fallback;
  } catch {
    return fallback;
  }
}

/** Carry only a validated destination across auth screens. */
export function authPageHref(page: string, redirectTo?: string | null, extras: Record<string, string> = {}): string {
  const params = new URLSearchParams(extras);
  params.set('redirectTo', safeRedirectPath(redirectTo, '/app/place'));
  return `${page}?${params.toString()}`;
}

export function extractApiError(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (!err) return fallback;

  const errObj = err as Record<string, unknown> | null;

  const validationErrors = Array.isArray(errObj?.validationErrors) ? errObj.validationErrors : [];
  if (validationErrors.length > 0) {
    return validationErrors.map((m: unknown) => `- ${m}`).join('\n');
  }

  if (typeof errObj?.message === 'string' && errObj.message) {
    return errObj.message;
  }

  const data = errObj?.data as Record<string, unknown> | undefined;
  if (typeof data?.error === 'string' && data.error) {
    return data.error;
  }

  if (err instanceof Error && err.message) {
    return err.message;
  }

  return fallback;
}

export function extractFieldErrors(err: unknown): Record<string, string> {
  const errObj = err as Record<string, unknown> | null;
  const details = Array.isArray(errObj?.validationDetails) ? errObj.validationDetails : [];
  const fieldErrors: Record<string, string> = {};
  for (const d of details) {
    const detail = d as Record<string, unknown>;
    if (typeof detail?.field === 'string' && typeof detail?.message === 'string' && !fieldErrors[detail.field]) {
      fieldErrors[detail.field] = detail.message;
    }
  }
  return fieldErrors;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Query parameter that carries a sign-in attempt's random check through the provider and back to the
 * callback, which accepts only the check its own attempt started with (the iOS and Android apps use the
 * same name on `pantopus://auth/callback`).
 */
export const OAUTH_NONCE_PARAM = 'app_nonce';

/**
 * Backend OAuth validates `redirectTo` with `new URL(...)` — must be absolute same-origin on web.
 * The attempt's check goes last, after `redirectTo`, so the address still matches the Auth server's
 * allowed redirect patterns.
 */
export function oauthRedirectParamForWeb(
  raw: string | undefined,
  origin: string | undefined,
  nonce?: string
): string | undefined {
  if (!origin) return undefined;
  try {
    const callback = new URL('/auth/callback', origin);
    callback.searchParams.set('redirectTo', safeRedirectPath(raw, '/app/place'));
    if (nonce) callback.searchParams.set(OAUTH_NONCE_PARAM, nonce);
    return callback.href;
  } catch {
    return undefined;
  }
}
