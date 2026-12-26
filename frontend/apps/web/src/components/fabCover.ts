import { useEffect, useSyncExternalStore } from 'react';

// A form drawn inside its page can't stand over the round + button, which would cover the end of its own button on a phone.
// While one is open the + isn't drawn.
let covers = 0;
const listeners = new Set<() => void>();
const tell = () => { for (const listener of listeners) listener(); };

export function useCoversFab(open: boolean): void {
  useEffect(() => {
    if (!open) return undefined;
    covers += 1; tell();
    return () => { covers -= 1; tell(); };
  }, [open]);
}
export const useFabCovered = (): boolean => useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => covers > 0, () => false);
