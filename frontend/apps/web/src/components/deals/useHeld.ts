'use client';

import { useLayoutEffect, useRef, useState } from 'react';

/** After a step the next button takes the last one's place. For this long none of them answers a press that was meant for the one before. */
const HOLD_MS = 1500;

/** True for a moment and a half after `step` has changed. `undefined`: nothing has been read yet, so what comes first holds nothing. */
export function useHeld(step: string | number | null | undefined): boolean {
  const drawn = useRef(step);
  const [held, setHeld] = useState(false);
  useLayoutEffect(() => {
    if (drawn.current === step) return undefined;
    const first = drawn.current === undefined;
    drawn.current = step;
    if (first) return undefined;
    setHeld(true);
    const timer = setTimeout(() => setHeld(false), HOLD_MS);
    return () => clearTimeout(timer);
  }, [step]);
  return held;
}
