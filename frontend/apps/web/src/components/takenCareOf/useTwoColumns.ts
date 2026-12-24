import { useSyncExternalStore } from 'react';

/** Tailwind's `xl`, from which Today has two columns. */
const TWO = '(min-width: 1280px)';

export function useTwoColumns(): boolean {
  return useSyncExternalStore(
    (listener) => {
      const query = window.matchMedia?.(TWO);
      query?.addEventListener('change', listener);
      return () => query?.removeEventListener('change', listener);
    },
    () => !!window.matchMedia?.(TWO).matches,
    () => false,
  );
}
