import { useCallback, useEffect, useRef } from 'react';
import { mailCoupons } from '@pantopus/api';

/** At least half of a piece, on screen for this long. */
const ON_SCREEN_MS = 1000;
/** Pieces that came on screen close together go in one call. */
const GATHER_MS = 1200;
const MOST_AT_ONCE = 40;

// Said once for each piece while the page is open, whichever way the shelf is drawn again.
const said = new Set<string>();

/**
 * Tells the server which pieces of the open shelf were really on screen: at least half of each, for a second, in a tab
 * that is showing. It is for the businesses' totals (never who), nothing waits for it, and a failure is never shown.
 * Answers a `ref` for a piece's row.
 */
export default function useOffersSeen(): (deliveryId: string) => (row: HTMLElement | null) => void {
  const observer = useRef<IntersectionObserver | null>(null);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const waiting = useRef(new Set<string>());
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rows = useRef(new Map<string, HTMLElement>());

  const flush = useCallback(() => {
    if (flushTimer.current) { clearTimeout(flushTimer.current); flushTimer.current = null; }
    const all = [...waiting.current];
    waiting.current.clear();
    for (let from = 0; from < all.length; from += MOST_AT_ONCE) {
      const ids = all.slice(from, from + MOST_AT_ONCE);
      // Not heard: said again the next time it is on screen.
      mailCoupons.offersSeen(ids).catch(() => ids.forEach((id) => said.delete(id)));
    }
  }, []);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined;
    const running = timers.current;
    observer.current = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.deliveryId;
        if (!id) continue;
        const timer = timers.current.get(id);
        if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
          if (timer || said.has(id)) continue;
          timers.current.set(id, setTimeout(() => {
            timers.current.delete(id);
            if (document.visibilityState !== 'visible' || said.has(id)) return;
            said.add(id);
            waiting.current.add(id);
            flushTimer.current ??= setTimeout(flush, GATHER_MS);
          }, ON_SCREEN_MS));
        } else if (timer) {
          clearTimeout(timer);
          timers.current.delete(id);
        }
      }
    }, { threshold: [0, 0.5] });
    // The rows are drawn before this runs: watch what is there.
    rows.current.forEach((row) => observer.current?.observe(row));
    return () => {
      observer.current?.disconnect();
      observer.current = null;
      running.forEach((timer) => clearTimeout(timer));
      running.clear();
      flush();
    };
  }, [flush]);

  // One callback for each piece, kept: a row drawn again is the same row, and one that leaves is no longer counted.
  const refs = useRef(new Map<string, (row: HTMLElement | null) => void>());
  return useCallback((deliveryId: string) => {
    const kept = refs.current.get(deliveryId);
    if (kept) return kept;
    const ref = (row: HTMLElement | null) => {
      const before = rows.current.get(deliveryId);
      if (before) observer.current?.unobserve(before);
      if (!row) {
        rows.current.delete(deliveryId);
        clearTimeout(timers.current.get(deliveryId));
        timers.current.delete(deliveryId);
        return;
      }
      row.dataset.deliveryId = deliveryId;
      rows.current.set(deliveryId, row);
      observer.current?.observe(row);
    };
    refs.current.set(deliveryId, ref);
    return ref;
  }, []);
}
