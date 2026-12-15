// Saving a guest's purchase to an account (Phase A): the claim token from a receipt email, or from the paid screen,
// waiting for whoever signs in. It never rides in an address we build. Sign-up can finish in another tab (the link in
// the confirmation email), so it waits in this browser's storage, for a day at most, and goes as soon as it is used.

const KEY = 'pantopus.claim-receipt';
const KEPT_FOR_MS = 24 * 60 * 60 * 1000;

export const CLAIM_RECEIPT_PATH = '/claim-receipt';

export interface PendingClaim {
  token: string;
  /** They pressed "Save" and went to sign in: coming back signed in finishes it. */
  wanted: boolean;
}

export function keepClaim(token: string, wanted: boolean): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ token, wanted, at: Date.now() }));
  } catch { /* The link in the receipt email still works. */ }
}

export function pendingClaim(): PendingClaim | null {
  try {
    const kept = JSON.parse(window.localStorage.getItem(KEY) || 'null') as { token?: unknown; wanted?: unknown; at?: unknown } | null;
    if (typeof kept?.token === 'string' && kept.token && typeof kept.at === 'number' && Date.now() - kept.at < KEPT_FOR_MS) {
      return { token: kept.token, wanted: kept.wanted === true };
    }
    window.localStorage.removeItem(KEY);
  } catch { /* Nothing kept. */ }
  return null;
}

export function dropClaim(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch { /* It runs out by itself. */ }
}

/** The claim token an email's link carries (`?t=`), taken out of the address bar at once. Null when there is none. */
export function takeClaimFromAddress(): string | null {
  const url = new URL(window.location.href);
  const token = url.searchParams.get('t');
  if (token === null) return null;
  url.searchParams.delete('t');
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`);
  return token.trim() || null;
}
