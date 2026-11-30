'use client';

// The send flow on a wide window (big-screens build, founder's review of November 29): from 1000 px the steps after
// Pick a card share one shape, the card at the left and the step's controls at the right; from 1360 px the card's back
// lies beside its front. Only while the round's switch (`improved`) is on; narrower windows and the switch off keep
// the steps exactly as they were. The steps render in the browser only (after GET /cards), so the first render already
// knows the width. The layout itself is SendFlowWide.module.css, at the same widths.

import { useSyncExternalStore } from 'react';

/** From this width the flow's steps lay out across the window. */
export const WIDE_FLOW = '(min-width: 1000px)';
/** From this width the card's back lies beside its front (Write on the back, Look it over). */
export const WIDE_FLOW_SIDES = '(min-width: 1360px)';

const watchers = new Map<string, (onChange: () => void) => () => void>();

function watch(query: string) {
  let subscribe = watchers.get(query);
  if (!subscribe) {
    subscribe = (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    };
    watchers.set(query, subscribe);
  }
  return subscribe;
}

/** Whether the window matches `query` now (false on the server), following it as the window changes. */
export function useWindowMatches(query: string): boolean {
  return useSyncExternalStore(watch(query), () => window.matchMedia(query).matches, () => false);
}
