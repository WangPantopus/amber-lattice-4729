import { readMark, shownMarks } from '@pantopus/api/endpoints/shownMarks';

/**
 * The server's word that it showed them a shop (backend saleOrigin.js), kept from then until something is ordered there: for each way it was shown, as the
 * bag says which way it was begun, and for each place of the shop. It is kept in this browser for a week at most, never in an address, and says nothing
 * here: no price or answer a customer sees depends on it.
 */
const PREFIX = 'pantopus.origin.';
const KEPT_FOR_MS = 7 * 24 * 60 * 60 * 1000;
const MOST = 5;

const read = (key: string): string[] | null => {
  try {
    const kept = JSON.parse(window.localStorage.getItem(key) || 'null') as { marks?: unknown; at?: unknown } | null;
    return kept && Array.isArray(kept.marks) && Date.now() - Number(kept.at) < KEPT_FOR_MS ? kept.marks.filter((mark): mark is string => typeof mark === 'string') : null;
  } catch {
    return null;
  }
};
const keyOf = (businessId: string, way: string) => `${PREFIX}${businessId}:${way}`;

function keep(businessId: string, way: string, marks: string[]): void {
  if (!marks.length) return;
  try {
    for (const key of Object.keys(window.localStorage)) if (key.startsWith(PREFIX) && !read(key)) window.localStorage.removeItem(key);
    // One a place, the newest.
    const all = new Map([...marks, ...(read(keyOf(businessId, way)) ?? [])].reverse().map((mark) => [readMark(mark)?.place, mark] as const));
    window.localStorage.setItem(keyOf(businessId, way), JSON.stringify({ marks: [...all.values()].reverse().slice(0, MOST), at: Date.now() }));
  } catch { /* A browser that keeps nothing: the order says less, and goes through all the same. */ }
}

/** Somebody opened this shop from where it was shown. */
export function keepOrigin(businessId: string, mark: string | null | undefined): void {
  const way = readMark(mark)?.channel;
  if (way) keep(businessId, way, [mark as string]);
}

/** They came to this shop by `way`: the marks of when it was shown there, if it was, stay with the bag. */
export const keepShown = (businessId: string, way: string | null | undefined): void => { if (way) keep(businessId, way, shownMarks(businessId, way)); };

export const originFor = (businessId: string, way: string | null | undefined): string[] | null => (way ? read(keyOf(businessId, way)) : null);
