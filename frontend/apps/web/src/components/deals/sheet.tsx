'use client';

// What every short sheet of the deal agent is made of (docs/product/deal-agent/17-founder-review.md, 2.1; drawings 77 and 78): the goal in one line,
// a closed row for the rest, and "What you get". The levels and the permission are in Permission.tsx. What fills a field that nobody
// typed is always the server's (19-short-sheet-contract.md): no amount is ever worked out here, least of all from a limit.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import type { deals } from '@pantopus/api';
import { FOCUS } from '@/components/takenCareOf/parts';
import { Caption, FIELDS } from './parts';

/** "Yard work on Saturday · 9 AM–2 PM · within 15 miles ›": what it is about. With fields in it, it opens in place. */
export function Goal({ id, over, title, line, open = false, onToggle, children, headingRef, testId = 'goal' }: {
  id?: string; /** The sheet's own name, small. */ over?: string; title: string; line?: ReactNode; open?: boolean; onToggle?: () => void; children?: ReactNode; headingRef?: React.Ref<HTMLHeadingElement>; testId?: string;
}) {
  const words = (
    <>
      <h2 id={id} ref={headingRef} tabIndex={-1} className="break-words text-[21px] font-bold leading-7 text-app-text outline-none">{title}</h2>
      {line ? <span className="flex items-center gap-1 text-[15px] leading-6 text-app-text-secondary"><span className="min-w-0 break-words">{line}</span>{onToggle ? <ChevronRight aria-hidden className={`h-4 w-4 shrink-0 ${open ? 'rotate-90' : ''}`} strokeWidth={2.25} /> : null}</span> : null}
    </>
  );
  return (
    <div className="space-y-2.5" data-testid={testId}>
      {over ? <p className="pr-10 text-[14px] font-semibold text-app-text-secondary">{over}</p> : null}
      {onToggle ? <button type="button" onClick={onToggle} aria-expanded={open} className={`block w-full rounded-lg px-1 text-left ${FOCUS}`} data-testid={`${testId}.open`}>{words}</button> : <div className="px-1">{words}</div>}
      {open && children ? <div className={FIELDS}>{children}</div> : null}
    </div>
  );
}

/** "Adjust negotiation preferences ›", with what is in it. Closed at first; something wrong in it opens it. */
export function Adjust({ title = 'Adjust negotiation preferences', line, wrong = false, children }: { title?: string; line?: string | null; wrong?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (wrong) setOpen(true); }, [wrong]);
  return (
    <div className={FIELDS} data-testid="adjust">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className={`flex min-h-[56px] w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition hover:bg-app-hover ${FOCUS}`} data-testid="adjust.open">
        <span className="min-w-0"><span className="block text-[15px] font-semibold leading-5 text-primary-700">{title}</span>{line ? <span className="mt-0.5 block break-words text-[14px] leading-5 text-app-text-secondary" data-testid="adjust.line">{line}</span> : null}</span>
        <ChevronRight aria-hidden className={`h-4 w-4 shrink-0 text-app-text-muted ${open ? 'rotate-90' : ''}`} strokeWidth={2.25} />
      </button>
      {open ? children : null}
    </div>
  );
}

/** "What you get": three check marks that change with the level. A summary, never the permission. */
export function WhatYouGet({ lines }: { lines?: string[] }) {
  if (!lines?.length) return null;
  return (
    <div className="space-y-2" data-testid="get">
      <Caption>What you get</Caption>
      <ul className="space-y-1.5 px-1">{lines.map((line) => <li key={line} className="flex items-start gap-2.5 text-[15px] leading-6 text-app-text"><Check aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-primary-700" strokeWidth={2.5} /><span className="min-w-0 break-words">{line}</span></li>)}</ul>
    </div>
  );
}

/**
 * "You said so", beside a field a request in words filled in, until it is changed (19-short-sheet-contract.md, section 1). `of`: which of the server's fields each of
 * the sheet's own belongs to. `left` is what goes with the next preview.
 */
export function useSaid(first: string[] | undefined, of: Record<string, string>) {
  const [left, setLeft] = useState(first ?? []);
  return {
    left,
    tag: (field: string) => (left.includes(field) ? 'You said so' : null),
    changed: (part: object) => { const gone = Object.keys(part).map((key) => of[key]); if (left.some((field) => gone.includes(field))) setLeft(left.filter((field) => !gone.includes(field))); },
  };
}

const typedOf = (value: unknown) => (typeof value === 'number' && value > 0 ? String(value / 100) : '');

/**
 * The first offer of someone who hasn't named one: the server's typical price goes into the empty field, and says so until they type. Where there is none, or
 * it no longer fits, the field is empty and stands among the rules (`asked`). Whoever changed or emptied it once keeps what they did: nothing is filled in
 * under their hands again. `never`: with "Handle everything" one is only ever their own, so what was filled in goes. `suggestion`: undefined while there is
 * no answer yet, or this level has no such thing.
 */
export function useFirstOffer(typed: string, suggestion: deals.Suggested | null | undefined, never: boolean, fill: (typed: string) => void): { asked: boolean; from: { label: string; line: string | null } | null } {
  const [filled, setFilled] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  const latest = useRef({ typed, filled, fill });
  /** What the field had when this last looked, and whether a person changed it since it was opened. */
  const before = useRef(typed);
  const theirs = useRef(false);
  const put = (value: string, now: { typed: string; fill: (typed: string) => void }) => { before.current = value; if (now.typed !== value) now.fill(value); };
  useEffect(() => { latest.current = { typed, filled, fill }; });
  useEffect(() => { if (typed !== before.current) { theirs.current = true; before.current = typed; } }, [typed]);
  const known = suggestion !== undefined;
  const value = suggestion ? typedOf(suggestion.value) : '';
  useEffect(() => {
    const now = latest.current;
    const mine = now.filled !== null && now.typed === now.filled && !theirs.current;
    if (never) { if (mine) { setFilled(null); put('', now); } return; }
    if (!known || theirs.current) return;
    if (value) {
      if (now.typed.trim() && !mine) return;
      setFilled(value); setAsked(false); put(value, now);
    } else if (mine) {
      setFilled(null); setAsked(true); put('', now);
    } else if (!now.typed.trim()) setAsked(true);
  }, [known, value, never]);
  return { asked, from: suggestion && filled !== null && typed === filled ? { label: suggestion.label, line: suggestion.line } : null };
}
