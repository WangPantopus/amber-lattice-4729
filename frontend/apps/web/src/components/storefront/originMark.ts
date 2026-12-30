/**
 * What the server gave with a shop in a search, kept from the tap on it until something is ordered there, so the server can see that it
 * showed them that shop (backend saleOrigin.js). It is kept in this browser for a week at most, never in an address, and says nothing
 * here: no price or answer a customer sees depends on it.
 */
const PREFIX = 'pantopus.origin.';
const KEPT_FOR_MS = 7 * 24 * 60 * 60 * 1000;

const read = (key: string): { mark: string; at: number } | null => {
  try {
    const kept = JSON.parse(window.localStorage.getItem(key) || 'null') as { mark?: unknown; at?: unknown } | null;
    return kept && typeof kept.mark === 'string' && Date.now() - Number(kept.at) < KEPT_FOR_MS ? { mark: kept.mark, at: Number(kept.at) } : null;
  } catch {
    return null;
  }
};

/** Somebody opened this shop from a search. The ones that ran out go. */
export function keepOrigin(businessId: string, mark: string | null | undefined): void {
  if (!mark) return;
  try {
    for (const key of Object.keys(window.localStorage)) if (key.startsWith(PREFIX) && !read(key)) window.localStorage.removeItem(key);
    window.localStorage.setItem(PREFIX + businessId, JSON.stringify({ mark, at: Date.now() }));
  } catch { /* A browser that keeps nothing: the order says less, and goes through all the same. */ }
}

export const originFor = (businessId: string): string | null => read(PREFIX + businessId)?.mark ?? null;
