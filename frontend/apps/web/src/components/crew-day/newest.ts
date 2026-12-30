import { useCallback, useMemo, useRef, useState, type SetStateAction } from 'react';

/** The order in which a page asked. `begin` a reading: `wanted` says, once it is answered, whether nothing that was asked later stands there already. `settle`: a step taken here was answered, and no reading from before it says anything about after it. */
export function useTurns() {
  const asked = useRef(0);
  const stands = useRef(0);
  return useMemo(() => ({
    begin: () => {
      asked.current += 1;
      const mine = asked.current;
      return () => { if (mine < stands.current) return false; stands.current = mine; return true; };
    },
    settle: () => { asked.current += 1; stands.current = asked.current; },
  }), []);
}

/**
 * What a page shows, on a page that also reads it again by itself: [shown, set, begin]. `set` is for the answer to a step taken here. A reading takes its turn with `begin()`
 * as it is asked and writes with `show`, which leaves out an answer that came late. A slow line doesn't hold the page back: each answer newer than what stands is shown.
 */
export function useShown<T>(first: T) {
  const [shown, keep] = useState<T>(first);
  const turns = useTurns();
  const set = useCallback((next: SetStateAction<T>) => { turns.settle(); keep(next); }, [turns]);
  const begin = useCallback(() => {
    const wanted = turns.begin();
    return { wanted, show: (next: T) => { const newer = wanted(); if (newer) keep(next); return newer; } };
  }, [turns]);
  return [shown, set, begin] as const;
}
