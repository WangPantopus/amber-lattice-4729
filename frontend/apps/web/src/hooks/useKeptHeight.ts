import { useEffect, useMemo, useRef, useState } from 'react';
import { useHydrated } from './useHydrated';

/** A read that hangs holds the place no longer than this. */
const LONGEST_WAIT_MS = 8000;

function lastHeight(key: string): number | null {
  try {
    const [width, height] = (localStorage.getItem(key) ?? '').split(':').map(Number);
    return width === window.innerWidth && Number.isFinite(height) ? height : null;
  } catch {
    return null;
  }
}

/**
 * For a place whose rows come after the page has drawn: until all are in ([reading]), it is as tall as it came to last
 * time on this device at this width of the window (kept under [key], "390:359"), so what is under it stays where it is.
 * [first]: its height while nothing is kept yet. Put [box] on the place, and [height] on it as its least height.
 */
export function useKeptHeight(key: string, { reading, failed, first = 0 }: { reading: boolean; failed: boolean; first?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const kept = useRef('');
  const hydrated = useHydrated();
  const last = useMemo(() => (hydrated ? lastHeight(key) : null), [hydrated, key]);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), LONGEST_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    // What stands there after a read that failed says nothing about the next visit.
    if (reading || failed || !box.current) return;
    const now = `${window.innerWidth}:${box.current.offsetHeight}`;
    if (now === kept.current) return;
    kept.current = now;
    try {
      localStorage.setItem(key, now);
    } catch {
      // Not kept: next time the place starts at its first height.
    }
  });
  return { box, height: reading && !waited ? last ?? first : 0 };
}
