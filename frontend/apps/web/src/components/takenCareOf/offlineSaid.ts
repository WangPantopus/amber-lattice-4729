// A page that says itself that it is offline, with how old it is (AgeLine), needs no second banner from the app's frame.

import { useLayoutEffect, useSyncExternalStore } from 'react';

let saying = 0;
const listeners = new Set<() => void>();
const change = (by: number) => { saying += by; listeners.forEach((tell) => tell()); };
const listen = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };

export function useSaysOffline(says: boolean): void {
  // Before anything is drawn, so both are never there at once.
  useLayoutEffect(() => {
    if (!says) return undefined;
    change(1);
    return () => change(-1);
  }, [says]);
}

export const useOfflineSaid = (): boolean => useSyncExternalStore(listen, () => saying > 0, () => false);
