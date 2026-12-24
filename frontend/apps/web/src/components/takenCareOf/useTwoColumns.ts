import { useSyncExternalStore } from 'react';

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      const media = window.matchMedia?.(query);
      media?.addEventListener('change', listener);
      return () => media?.removeEventListener('change', listener);
    },
    () => !!window.matchMedia?.(query).matches,
    () => false,
  );
}

/** Tailwind's `xl`, from which Today has two columns. */
export const useTwoColumns = (): boolean => useMedia('(min-width: 1280px)');
/** Little height for the width: 200% zoom, a phone on its side. */
export const useShortWindow = (): boolean => useMedia('(max-height: 560px)');
/** Room for a list with the opened thing beside it. */
export const useBeside = (): boolean => useMedia('(min-width: 1024px)');
