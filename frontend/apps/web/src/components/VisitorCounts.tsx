'use client';

import { Analytics, type BeforeSendEvent } from '@vercel/analytics/next';

// Pages whose address is itself the key: a link's token, code or id rides in the path (an invitation, a guest pass, a
// booking's manage link, a letter or card opened from its link), so the path alone would hand a working link to the
// analytics service. Only the page's kind is sent for these.
const KEYED_PAGES = [
  '/invite/', '/guest/', '/shared/', '/status/', '/booking/', '/book/o/', '/join/', '/no-mail/', '/fridge-card/',
  '/verify-claim/', '/verify-residency/', '/identity-check/', '/open/', '/c/', '/cards/journey/', '/plan-link/',
  '/plan-invitation/', '/unlisted/', '/session/', '/support-trains/', '/pay/', '/order/',
  '/crew-day/visit/', '/crew-day/',
];
// Nothing at all is counted here: the page is opened with a claim token.
const UNCOUNTED_PAGES = new Set(['/claim-receipt']);

function withoutKey(path: string): string {
  const keyed = KEYED_PAGES.find((prefix) => path.startsWith(prefix));
  if (keyed) return `${keyed}[key]`;
  // A profile's link for one purpose: /<username>/v/<key>.
  return /^\/[^/]+\/v\/[^/]+/.test(path) ? '/[username]/v/[key]' : path;
}

// Counts visitors and page views with Vercel Web Analytics: no cookies, no personal data. A link's
// query string and #part can carry invite codes, sign-in tokens or search words, so only the path is
// sent, and for a page reached by a private link only its kind.
function pathOnly(event: BeforeSendEvent): BeforeSendEvent | null {
  try {
    const url = new URL(event.url);
    if (UNCOUNTED_PAGES.has(url.pathname)) return null;
    return { ...event, url: `${url.origin}${withoutKey(url.pathname)}` };
  } catch {
    // An address that can't be read can't be cleaned either: nothing is sent for it.
    return null;
  }
}

export default function VisitorCounts() {
  return <Analytics beforeSend={pathOnly} />;
}
