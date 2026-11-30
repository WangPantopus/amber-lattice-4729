'use client';

// A screen that keeps the floating Messages button off itself while it is open: the Christmas card send flow (big-screens
// build, founder's review of November 29), whose "Seal and send" and postage line sit where the button floats. Messages
// stay in the app header and the sidebar. Counted, so two such screens open at once don't show it again early.

import { useEffect, useSyncExternalStore } from 'react';

let hidden = 0;
const listeners = new Set<() => void>();
const changed = () => { listeners.forEach((listener) => listener()); };

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** True while some open screen keeps the floating Messages button off. */
export function useFloatingChatHidden(): boolean {
  return useSyncExternalStore(subscribe, () => hidden > 0, () => false);
}

/** Keeps the floating Messages button off while this screen is open and `on`. */
export function useHideFloatingChat(on: boolean): void {
  useEffect(() => {
    if (!on) return undefined;
    hidden += 1;
    changed();
    return () => { hidden -= 1; changed(); };
  }, [on]);
}
