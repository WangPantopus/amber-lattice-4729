'use client';

import { useEffect, useState } from 'react';
import type { Point } from './listApi';

/** How long the page's first view and first read wait to learn whether a position is coming, at most. */
const WAIT_MS = 1500;

/**
 * Where the person is, when their browser already shares it with this site: read once as Pulse opens, and never asked
 * for (a browser that would ask is left alone; the page's own buttons ask on a click). One read for the page: the map's
 * and the list's place on a fresh open, and "Eyes on near you" and "Relics near you", which each read it themselves before.
 *
 * `waiting` is true only when `hold` is given, a browser that can tell is there, and it is not yet known whether a
 * position is coming: until the browser says it does not share one (a few milliseconds), the position arrives, or 1.5 s
 * have passed. A position that arrives after that is still given, and `coming` is true until it is here or fails.
 */
export function useAllowedPlace(hold: boolean): { here: Point | null; waiting: boolean; coming: boolean } {
  const [here, setHere] = useState<Point | null>(null);
  const [coming, setComing] = useState(false);
  const [waiting, setWaiting] = useState(
    () => hold && typeof navigator !== 'undefined' && !!navigator.geolocation && typeof navigator.permissions?.query === 'function',
  );
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation || typeof navigator.permissions?.query !== 'function') return undefined;
    let gone = false;
    const done = () => {
      if (!gone) setWaiting(false);
    };
    const limit = window.setTimeout(done, WAIT_MS);
    navigator.permissions
      .query({ name: 'geolocation' as PermissionName })
      .then((permission) => {
        if (gone) return;
        if (permission.state !== 'granted') return done();
        setComing(true);
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            if (gone) return;
            setHere({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
            setWaiting(false);
            setComing(false);
          },
          () => {
            done();
            if (!gone) setComing(false);
          },
          { maximumAge: 5 * 60_000, timeout: 6_000 },
        );
      })
      .catch(done);
    return () => {
      gone = true;
      window.clearTimeout(limit);
    };
  }, []);
  return { here, waiting, coming };
}
