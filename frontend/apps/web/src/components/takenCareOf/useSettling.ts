'use client';

import { confirmStore, type ConfirmOptions } from '@/components/ui/confirm-store';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';

/** After the person acts, the next thing takes the same place, under the same finger. For this long a press was meant for the one before. */
const SETTLE_MS = 500;

/** Asks in a dialog first. The second click of a double click on its button doesn't reach the page that was behind it. */
export async function askFirst(options: ConfirmOptions): Promise<boolean> {
  // An Enter that is still held from the button before doesn't answer: its button has the keyboard as soon as it opens.
  const held = (event: globalThis.KeyboardEvent) => { if (event.repeat && event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); } };
  document.addEventListener('keydown', held, true);
  const yes = await confirmStore.open(options);
  const until = performance.now() + SETTLE_MS;
  const hold = (event: Event) => { if (event.timeStamp < until) { event.preventDefault(); event.stopPropagation(); } };
  document.addEventListener('click', hold, true);
  setTimeout(() => { document.removeEventListener('click', hold, true); document.removeEventListener('keydown', held, true); }, SETTLE_MS);
  return yes;
}

/** The same, over something that isn't saved: Back answers only the question, and what they wrote stays behind it. */
export async function askBeforeLeaving(options: ConfirmOptions): Promise<boolean> {
  let wentBack = false;
  const back = () => { wentBack = true; };
  window.history.pushState(window.history.state, '');
  window.addEventListener('popstate', back);
  const yes = await askFirst(options);
  window.removeEventListener('popstate', back);
  // The entry it stood on goes again, before anything else follows.
  if (!wentBack) await dropEntry();
  return yes;
}

/** Takes the newest history entry away again, and waits until it is gone. */
function dropEntry(): Promise<void> {
  return new Promise((done) => {
    const gone = () => { clearTimeout(timer); window.removeEventListener('popstate', gone); done(); };
    const timer = setTimeout(gone, 1000);
    window.addEventListener('popstate', gone);
    window.history.back();
  });
}

/**
 * While something here isn't saved, the browser's Back asks first, as the screen's own Back does: `close` is that one. What it
 * answers is called, and waited for, right before the screen goes for good (saved, removed or closed).
 */
export function useBackAsks(unsaved: boolean, close: () => void): () => Promise<void> {
  // The entry that stands for this screen: Back lands behind it, and the page itself hasn't moved.
  const entry = useRef<{ id: string; path: string } | null>(null);
  const latest = useRef({ unsaved, close });
  useLayoutEffect(() => { latest.current = { unsaved, close }; });
  const push = (id: string) => window.history.pushState({ ...window.history.state, unsaved: id }, '');
  const onEntry = () => (window.history.state as { unsaved?: string } | null)?.unsaved === entry.current?.id;
  useEffect(() => {
    if (!unsaved || entry.current) return;
    entry.current = { id: crypto.randomUUID(), path: window.location.pathname };
    push(entry.current.id);
  }, [unsaved]);
  useEffect(() => {
    const back = () => {
      const here = entry.current;
      // Back on a question over this screen comes to this entry: that one is answered already.
      if (!here || onEntry()) return;
      // Another page: this screen goes with the one behind it. Another address of the same page leaves it open, and guarded.
      if (window.location.pathname !== here.path) { entry.current = null; return; }
      if (latest.current.unsaved) push(here.id); else entry.current = null;
      latest.current.close();
    };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  // Chrome may pass over entries made without a tap in between (Back pressed twice), and then leaves the whole page: the browser asks there.
  useEffect(() => {
    if (!unsaved) return;
    const leaving = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', leaving);
    return () => window.removeEventListener('beforeunload', leaving);
  }, [unsaved]);
  return useCallback(async () => {
    const mine = !!entry.current && onEntry();
    entry.current = null;
    if (mine) await dropEntry();
  }, []);
}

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
