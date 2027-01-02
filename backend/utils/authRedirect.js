'use strict';
// Keep the destination allowlist aligned with ui-utils/auth-form.ts.
function safeRedirectPath(redirectTo, fallback = '/app/place') {
  if (typeof redirectTo !== 'string' || !redirectTo) return fallback;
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
      // Saving a receipt paid for without an account. Its token stays in the browser: an address that carries one is refused.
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

module.exports = { safeRedirectPath };
