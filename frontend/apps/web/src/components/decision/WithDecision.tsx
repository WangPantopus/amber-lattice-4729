'use client';

import { Fragment, useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import BottomSheet from '@/components/ui/BottomSheet';
import { FOCUS } from '@/components/takenCareOf/parts';
import { useShortWindow, useTwoColumns } from '@/components/takenCareOf/useTwoColumns';
import { Decision, Sent } from './Decision';
import type { DecisionView, SentView } from './types';

export type Opened = { kind: 'decision'; view: DecisionView } | { kind: 'sent'; view: SentView }
  /** Something else in the same place; `heading` is the id its title takes. */
  | { kind: 'other'; name: string; body: (heading: string) => ReactNode } | null;

const JUST_OPENED_MS = 500;

/**
 * A page and the decision opened from it: a sheet from the bottom on a phone, a column beside the page on a wide window,
 * and a whole page where there is little height (200% zoom, a phone on its side). Turning or resizing keeps it open.
 */
export default function WithDecision({ opened, onClose, children }: { opened: Opened; onClose: () => void; children: ReactNode }) {
  // Beside the page only where the page keeps room of its own next to the app's sidebar.
  const wide = useTwoColumns();
  const short = useShortWindow();
  const id = useId();
  const panel = useRef<HTMLElement>(null);
  const key = opened ? `${opened.kind}:${opened.kind === 'other' ? opened.name : opened.view.title}` : null;
  const opener = useRef<HTMLElement | null>(null);
  // Beside the page nothing is covered, so the keyboard isn't kept inside: it goes to the decision, and back after.
  useEffect(() => {
    if (!wide || !key) return;
    if (!panel.current?.contains(document.activeElement)) {
      if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) opener.current = document.activeElement;
      panel.current?.focus({ preventScroll: true });
    }
  }, [wide, key]);
  const isOpen = key !== null;
  // The second click of the double click that opened it lands on the shade behind the sheet: that isn't "close".
  const openedAt = useRef(0);
  useLayoutEffect(() => { if (isOpen) openedAt.current = performance.now(); }, [isOpen]);
  const closeSheet = () => { if (performance.now() > openedAt.current + JUST_OPENED_MS) onClose(); };
  // One decision became another in place (the price changed): the keyboard goes to its name, never stays on a button that
  // now means something else.
  const lastKey = useRef<string | null>(null);
  useEffect(() => {
    if (key && lastKey.current && lastKey.current !== key) document.getElementById(id)?.focus({ preventScroll: true });
    lastKey.current = key;
  }, [key, id]);
  useEffect(() => { if (!isOpen && opener.current) { if (document.activeElement === document.body) opener.current.focus(); opener.current = null; } }, [isOpen]);

  const body = !opened ? null : opened.kind === 'other' ? opened.body(id) : opened.kind === 'sent' ? <Sent view={opened.view} headingId={id} /> : <Decision view={opened.view} headingId={id} nothingFirst={short} />;
  const close = <button type="button" aria-label="Close" onClick={onClose} className={`ml-auto flex h-11 w-11 items-center justify-center rounded-full text-app-text-secondary hover:bg-app-hover ${FOCUS}`}><X aria-hidden className="h-5 w-5" /></button>;
  return (
    <div className={wide && opened ? 'grid grid-cols-[minmax(0,1fr)_420px]' : ''}>
      <div className="min-w-0">{children}</div>
      {opened && wide ? (
        <aside ref={panel} tabIndex={-1} role="dialog" aria-labelledby={id} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}
          className="sticky top-14 h-[calc(100dvh-3.5rem)] overflow-y-auto border-l border-app-border bg-app-surface px-6 pb-10 pt-3 outline-none" data-testid="decision.beside">
          <div className="flex">{close}</div>
          <Fragment key={key}>{body}</Fragment>
        </aside>
      ) : null}
      {!wide ? (
        <BottomSheet open={!!opened} onClose={closeSheet} labelledBy={id} fill={short}>
          <div className={short ? 'flex' : 'pointer-events-none relative z-10 -mb-9 max-[260px]:mb-0 -mr-1 -mt-3 flex [&>*]:pointer-events-auto'}>{close}</div>
          <Fragment key={key}>{body}</Fragment>
        </BottomSheet>
      ) : null}
    </div>
  );
}
