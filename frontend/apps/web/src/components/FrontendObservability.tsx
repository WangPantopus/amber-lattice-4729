'use client';

import { useEffect } from 'react';

// Starts Grafana Faro (lib/faro.ts) once the page is idle, in a chunk of its own, so it never competes with the
// first paint or a page's own scripts. Web vitals are read from the browser's buffered entries, so starting late
// still measures the page load. Builds that don't report (previews, local) never load the chunk.
export default function FrontendObservability() {
  useEffect(() => {
    if (!process.env.NEXT_PUBLIC_FARO_ENV) return;
    const start = () => {
      import('@/lib/faro').then(({ startFaro }) => startFaro()).catch(() => {});
    };
    if ('requestIdleCallback' in window) {
      const handle = window.requestIdleCallback(start, { timeout: 4000 });
      return () => window.cancelIdleCallback(handle);
    }
    const timer = setTimeout(start, 2000);
    return () => clearTimeout(timer);
  }, []);
  return null;
}

/** For error boundaries: reports a caught error, starting Faro first if the page broke before it was idle. */
export function reportCaughtError(error: unknown) {
  if (!process.env.NEXT_PUBLIC_FARO_ENV) return;
  import('@/lib/faro')
    .then((faro) => {
      faro.startFaro();
      faro.reportCaughtError(error);
    })
    .catch(() => {});
}
