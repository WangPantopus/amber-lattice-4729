import { useEffect, useRef, useState } from 'react';
import { dayOpensHere } from './cardOccasions';

/** This device's time until `until`, second by second; null when there's nothing to wait for. `drift`: how far the
 *  server's clock is ahead of this one, so a phone set a few minutes wrong still opens a card on time. */
export function useTimeLeft(until: string | null, drift: number): number | null {
  const target = until ? Date.parse(until) - drift : null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (target === null) return undefined;
    let timer = 0;
    const tick = () => {
      window.clearTimeout(timer);
      const at = Date.now();
      setNow(at);
      if (target > at) timer = window.setTimeout(tick, (target - at) % 1000 || 1000);
    };
    // A phone that slept through the ticks catches up as it wakes.
    const wake = () => { if (document.visibilityState === 'visible') tick(); };
    tick();
    document.addEventListener('visibilitychange', wake);
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', wake); };
  }, [target]);
  return target === null ? null : Math.max(0, target - now);
}

/** Read again when someone comes back to the page after this long: the card may have been taken back. */
const STALE_MS = 10 * 60_000;
/** Calls back as someone returns to a page read a while ago, while its card is still shut (`until`). */
export function useStale(waiting: boolean, readAt: number, until: string | null, drift: number, onStale: (() => void) | undefined) {
  const stale = useRef(onStale);
  stale.current = onStale;
  useEffect(() => {
    if (!waiting || !readAt || !until) return undefined;
    // Not once its time has come: then the page is about to say so, and opening the card asks the server anyway.
    const back = () => {
      if (document.visibilityState === 'visible' && Date.now() - readAt > STALE_MS && Date.parse(until) - drift > Date.now()) stale.current?.();
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [waiting, readAt, until, drift]);
}

export const some = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** "3 days", "5 hours", "12 minutes". */
export function timeLeft(left: number): string {
  const minutes = Math.ceil(left / 60_000);
  return minutes >= 2880 ? some(Math.floor(minutes / 1440), 'day') : minutes > 90 ? some(Math.round(minutes / 60), 'hour') : some(minutes, 'minute');
}

/** Whether its day hasn't come by this browser's clock; what the server took it to be until the page is up. */
export function useBeforeDay(day: string | null, hour: number, server: boolean): boolean {
  const [before, setBefore] = useState(server);
  useEffect(() => { setBefore(day !== null && Date.now() < dayOpensHere(day, hour)); }, [day, hour]);
  return before;
}
