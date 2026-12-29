// Paying a business without an account (Phase A): what this tab keeps while someone pays, so a refresh, a trip to the
// bank's page or a second tap is the same purchase and never a second charge, and a paid receipt is still there after a
// reload. Only this tab has it, and neither id ever goes into an address.
//
// One exception: on Android the bank's page can come back in another tab (the browser hands our address to the app, and
// the app gives it back). What finishes the payment is left for that tab only while the card is being confirmed
// (leavingForBank), never the email or name, for ten minutes at most, and only a page a bank returned to reads it.

export interface GuestPurchase {
  /** One per checkout: sent again for a retry, the server answers the same purchase. */
  requestId: string;
  /** What it was started for (the amount and note at a counter, a party's size): another needs another checkout. */
  what: string;
  email: string;
  name: string;
  /** Opens the receipt, once the payment was started. */
  receiptToken?: string;
  /** An order's: that its email was confirmed here. Good for this order only, and for twelve hours. */
  proof?: string;
  /** When the proof runs out, by this device's clock. */
  proofUntil?: number;
  /** What the server made of it, once it answered. */
  orderId?: string;
  /** What was in the bag it was sent with: one that is another by now isn't emptied for it. */
  contents?: string;
}

const key = (scope: string) => `pantopus.guest-purchase.${scope}`;

const RETURN_PREFIX = 'pantopus.guest-return.';
const RETURN_MS = 10 * 60 * 1000;

/** A copy as it was left, or null when there is none or it can't be read. */
function returnCopy(name: string): { at?: number; purchase?: Partial<GuestPurchase> } | null {
  try {
    return JSON.parse(window.localStorage.getItem(name) || 'null') as { at?: number; purchase?: Partial<GuestPurchase> } | null;
  } catch {
    return null;
  }
}

/** Forgets the copies whose time is over or that can't be read, and this scope's when it is named. */
function forgetReturns(scope?: string): void {
  try {
    for (const name of Object.keys(window.localStorage)) {
      if (!name.startsWith(RETURN_PREFIX)) continue;
      if (name === RETURN_PREFIX + scope || !(Date.now() - Number(returnCopy(name)?.at) < RETURN_MS)) window.localStorage.removeItem(name);
    }
  } catch { /* Nothing can be kept here, so there is nothing to forget. */ }
}

/**
 * Runs the card's confirmation, which can leave for a bank's page: while it runs, another tab the bank comes back to can
 * finish this scope's purchase. Answered here instead, there is no bank to come back from and the copy goes at once.
 */
export async function leavingForBank<T>(scope: string | undefined, confirmCard: () => Promise<T>): Promise<T> {
  if (!scope) return confirmCard();
  const purchase = keptPurchase(scope);
  if (purchase) {
    const { requestId, what, receiptToken, orderId, contents } = purchase;
    try {
      window.localStorage.setItem(RETURN_PREFIX + scope, JSON.stringify({ at: Date.now(), purchase: { requestId, what, receiptToken, orderId, contents } }));
    } catch { /* Only a bank's return in another tab needs it. */ }
  }
  try {
    return await confirmCard();
  } finally {
    forgetReturns(scope);
  }
}

/** Back from a bank in a tab that didn't start the payment: this tab keeps the purchase from here on, and no other can. */
function takeReturned(scope: string): void {
  forgetReturns();
  if (!new URLSearchParams(window.location.search).has('payment_intent')) return;
  try {
    const copy = returnCopy(RETURN_PREFIX + scope);
    if (copy?.purchase && !window.sessionStorage.getItem(key(scope))) window.sessionStorage.setItem(key(scope), JSON.stringify(copy.purchase));
    forgetReturns(scope);
  } catch { /* The page then asks them to pay or sign in, and their receipt is in their email. */ }
}

/** The scopes this tab keeps a purchase for that begin like this. */
export function keptScopes(prefix: string): string[] {
  try {
    return Object.keys(window.sessionStorage).filter((name) => name.startsWith(key(prefix))).map((name) => name.slice(key('').length));
  } catch {
    return [];
  }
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
      ...(typeof kept.proof === 'string' && kept.proof ? { proof: kept.proof, ...(typeof kept.proofUntil === 'number' ? { proofUntil: kept.proofUntil } : {}) } : {}),
      ...(typeof kept.orderId === 'string' && kept.orderId ? { orderId: kept.orderId } : {}),
      ...(typeof kept.contents === 'string' ? { contents: kept.contents } : {}),
    };
  } catch {
    return null;
  }
}

export function keepPurchase(scope: string, purchase: GuestPurchase): void {
  try {
    window.sessionStorage.setItem(key(scope), JSON.stringify(purchase));
  } catch { /* It lives as long as the page. */ }
}

export function dropPurchase(scope: string): void {
  try {
    window.sessionStorage.removeItem(key(scope));
  } catch { /* It goes with the tab. */ }
  forgetReturns(scope);
}
