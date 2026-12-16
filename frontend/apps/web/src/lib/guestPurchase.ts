// Paying a business without an account (Phase A): what this tab keeps while someone pays, so a refresh, a trip to the
// bank's page or a second tap is the same purchase and never a second charge, and a paid receipt is still there after a
// reload. Only this tab has it, and neither id ever goes into an address.
//
// One exception: on Android the bank's page can come back in another tab (the browser hands our address to the app, and
// the app gives it back). A started payment is kept for that too, for an hour, and only a page a bank returned to reads it.

export interface GuestPurchase {
  /** One per checkout: sent again for a retry, the server answers the same purchase. */
  requestId: string;
  /** What it was started for (the amount and note at a counter, a party's size): another needs another checkout. */
  what: string;
  email: string;
  name: string;
  /** Opens the receipt, once the payment was started. */
  receiptToken?: string;
}

const key = (scope: string) => `pantopus.guest-purchase.${scope}`;

const RETURN_PREFIX = 'pantopus.guest-return.';
const RETURN_MS = 60 * 60 * 1000;

/** Forgets the copies whose hour is over, and this scope's when it is named. */
function forgetReturns(scope?: string): void {
  for (const name of Object.keys(window.localStorage)) {
    if (!name.startsWith(RETURN_PREFIX)) continue;
    const at = Number((JSON.parse(window.localStorage.getItem(name) || 'null') as { at?: number } | null)?.at);
    if (name === RETURN_PREFIX + scope || !(Date.now() - at < RETURN_MS)) window.localStorage.removeItem(name);
  }
}

/** Back from a bank in a tab that didn't start the payment: this tab keeps the purchase from here on, and no other can. */
function takeReturned(scope: string): void {
  if (!new URLSearchParams(window.location.search).has('payment_intent')) return;
  try {
    forgetReturns();
    const copy = JSON.parse(window.localStorage.getItem(RETURN_PREFIX + scope) || 'null') as { purchase?: GuestPurchase } | null;
    if (copy?.purchase && !window.sessionStorage.getItem(key(scope))) window.sessionStorage.setItem(key(scope), JSON.stringify(copy.purchase));
    forgetReturns(scope);
  } catch { /* The page then asks them to pay or sign in, and their receipt is in their email. */ }
}

/** `scope`: the page it is paid on (`link:<token>`, `counter:<username>`…). */
export function keptPurchase(scope: string): GuestPurchase | null {
  takeReturned(scope);
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(key(scope)) || 'null') as Partial<GuestPurchase> | null;
    if (typeof kept?.requestId !== 'string' || !kept.requestId) return null;
    return {
      requestId: kept.requestId, what: String(kept.what ?? ''), email: String(kept.email ?? ''), name: String(kept.name ?? ''),
      ...(typeof kept.receiptToken === 'string' && kept.receiptToken ? { receiptToken: kept.receiptToken } : {}),
    };
  } catch {
    return null;
  }
}

export function keepPurchase(scope: string, purchase: GuestPurchase): void {
  try {
    window.sessionStorage.setItem(key(scope), JSON.stringify(purchase));
  } catch { /* It lives as long as the page. */ }
  try {
    forgetReturns();
    if (purchase.receiptToken) window.localStorage.setItem(RETURN_PREFIX + scope, JSON.stringify({ at: Date.now(), purchase }));
  } catch { /* Only a bank's return in another tab needs it. */ }
}

export function dropPurchase(scope: string): void {
  try {
    window.sessionStorage.removeItem(key(scope));
    forgetReturns(scope);
  } catch { /* It goes with the tab. */ }
}
