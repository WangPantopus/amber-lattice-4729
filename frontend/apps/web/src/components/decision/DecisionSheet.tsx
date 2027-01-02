'use client';

import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import { X } from 'lucide-react';
import BottomSheet from '@/components/ui/BottomSheet';
import { FOCUS } from '@/components/takenCareOf/parts';
import { useSettling } from '@/components/takenCareOf/useSettling';
import { useShortWindow } from '@/components/takenCareOf/useTwoColumns';
import { Decision, Sent } from './Decision';
import type { Opened } from './WithDecision';

/** The second click of the double click that opened it lands on what it has just drawn. */
const JUST_OPENED_MS = 500;

/**
 * A decision over any page: from the bottom on a phone, in the middle of a wider window, and the whole window where there
 * is little height. (WithDecision is the one that goes beside its page.) What is in it can change in place, from loading to
 * the question to what happened: the keyboard goes to the new title, and a double click never answers what came after.
 */
export default function DecisionSheet({ opened, onClose, className }: { opened: Opened; onClose: () => void; /** A wider sheet, for what stands in two columns. */ className?: string }) {
  const short = useShortWindow();
  const id = useId();
  const key = opened ? `${opened.kind}:${opened.kind === 'other' ? opened.name : opened.view.title}` : null;
  const loading = opened?.kind === 'other';
  const acted = useRef(false);
  const openedAt = useRef(0);
  const lastKey = useRef<string | null>(null);
  // Before the guard looks: opening it was a press too, and so is whatever its first answer brings.
  useLayoutEffect(() => {
    if (key && !lastKey.current) { acted.current = true; openedAt.current = performance.now(); }
  }, [key]);
  const settling = useSettling(key ?? '', acted);
  useEffect(() => {
    if (key && lastKey.current && lastKey.current !== key) {
      const title = document.getElementById(id);
      title?.focus({ preventScroll: true });
      // What comes next is read from its beginning, however far down the last one was.
      for (let part = title?.parentElement; part; part = part.parentElement) { if (part.scrollTop) part.scrollTop = 0; if (part.getAttribute('role') === 'dialog') break; }
    }
    lastKey.current = key;
    if (loading) acted.current = true;
  }, [key, id, loading]);
  const close = useCallback(() => { if (performance.now() > openedAt.current + JUST_OPENED_MS) onClose(); }, [onClose]);
  const guard = {
    onClickCapture: (event: MouseEvent) => { settling.onClickCapture(event); if (!event.isPropagationStopped()) acted.current = true; },
    onKeyDownCapture: (event: KeyboardEvent) => settling.onKeyDownCapture(event),
  };
  return (
    <BottomSheet open={!!opened} onClose={close} labelledBy={id} fill={short} tall className={className}>
      <div {...guard}>
        <div className={short ? 'flex' : 'pointer-events-none relative z-10 -mb-9 max-[260px]:mb-0 -mr-1 -mt-3 flex [&>*]:pointer-events-auto'}>
          <button type="button" aria-label="Close" onClick={onClose} className={`ml-auto flex h-11 w-11 items-center justify-center rounded-full text-app-text-secondary hover:bg-app-hover ${FOCUS}`}><X aria-hidden className="h-5 w-5" /></button>
        </div>
        <Fragment key={key}>
          {!opened ? null : opened.kind === 'other' ? opened.body(id) : opened.kind === 'sent' ? <Sent view={opened.view} headingId={id} /> : <Decision view={opened.view} headingId={id} nothingFirst={short} />}
        </Fragment>
      </div>
    </BottomSheet>
  );
}
