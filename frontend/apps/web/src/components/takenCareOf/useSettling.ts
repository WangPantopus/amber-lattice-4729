'use client';

import { useLayoutEffect, useMemo, useRef, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';

/** After the person acts, the next thing takes the same place, under the same finger. For this long a press was meant for the one before. */
const SETTLE_MS = 500;

/** Spread on what holds the buttons. */
export interface Settling { onClickCapture: (event: MouseEvent) => void; onKeyDownCapture: (event: KeyboardEvent) => void }

/**
 * Keeps a double click, or a held Enter, from pressing what has just moved into its place. `shown` names what is on the
 * screen; `acted` is set when the person does something. Counted from when the screen changes: an answer can bring the
 * next thing only after the server's.
 */
export function useSettling(shown: string, acted: RefObject<boolean>): Settling {
  const settledAt = useRef(0);
  useLayoutEffect(() => {
    if (!acted.current) return;
    acted.current = false;
    settledAt.current = performance.now() + SETTLE_MS;
  }, [shown, acted]);
  return useMemo<Settling>(() => ({
    onClickCapture: (event) => { if (event.timeStamp < settledAt.current) { event.preventDefault(); event.stopPropagation(); } },
    // A held Enter keeps pressing whatever has the keyboard, for as long as it is held.
    onKeyDownCapture: (event) => { if (event.repeat && event.key === 'Enter') event.preventDefault(); },
  }), []);
}
