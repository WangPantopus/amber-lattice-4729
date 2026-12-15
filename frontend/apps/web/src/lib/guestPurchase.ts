// Paying a business without an account (Phase A): what this tab keeps while someone pays, so a refresh, a trip to the
// bank's page or a second tap is the same purchase and never a second charge, and a paid receipt is still there after a
// reload. Only this tab has it, and neither id ever goes into an address.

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

/** `scope`: the page it is paid on (`link:<token>`, `counter:<username>`…). */
export function keptPurchase(scope: string): GuestPurchase | null {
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
}

export function dropPurchase(scope: string): void {
  try {
    window.sessionStorage.removeItem(key(scope));
  } catch { /* It goes with the tab. */ }
}
