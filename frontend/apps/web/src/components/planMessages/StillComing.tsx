'use client';

// A friend's page after a change (docs/product/autopilot-v2/15-friends-and-plans-contract.md, section 5): the plan as it is
// now, and one question. Nobody's silence is a no: until they answer they stay in, and the question stays here.

import { useEffect, useRef, useState } from 'react';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import type { PublicPlanStillComing } from '@/lib/publicShare';

type Answer = 'in' | 'cant';

const BUTTON = 'flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-center text-base font-semibold aria-disabled:cursor-not-allowed aria-disabled:opacity-60';

export default function StillComing({ ask, planId, refreshing, onAnswered, onOver, onField }: {
  ask: PublicPlanStillComing; planId: string;
  /** Saved: the page is read again. */
  onAnswered: (answer: Answer) => void;
  /** Read the page again: the plan is over, no longer theirs, or only the answer's way back was lost. */
  onOver: () => void;
  /** The server needs something more from them first, such as an email once the plan is at a home. */
  onField: (field: string, message: string) => void;
  /** The page is being read again after an answer. */
  refreshing: boolean;
}) {
  const { isOnline } = useOnlineStatus();
  const [busy, setBusy] = useState<Answer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // Changed again while the page was open: another question, not the one just answered.
  const said = `${ask.title}|${ask.line}`;
  const before = useRef(said);
  useEffect(() => {
    if (before.current === said) return;
    before.current = said;
    setBusy(null);
    heading.current?.focus();
  }, [said]);

  // Read again, and still asked: the buttons work again.
  const wasRefreshing = useRef(refreshing);
  useEffect(() => {
    if (wasRefreshing.current && !refreshing) setBusy(null);
    wasRefreshing.current = refreshing;
  }, [refreshing]);

  const answer = async (which: Answer) => {
    if (busy || !isOnline) return;
    setBusy(which);
    setProblem(null);
    try {
      const response = await fetch(`/api/public/plans/${encodeURIComponent(planId)}/answers/mine`, {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ answer: which }),
      });
      if (response.ok) { onAnswered(which); return; }
      const why = await response.json().catch(() => null);
      if (response.status === 422 && typeof why?.field === 'string') { onField(why.field, String(why.message ?? '')); setBusy(null); return; }
      setProblem(response.status === 429 ? 'Try again in a little while.' : typeof why?.message === 'string' ? why.message : 'Something went wrong. Please try again.');
      if (response.status === 404 || why?.error === 'ended') onOver();
    } catch {
      // It may have arrived: the page as it is now says so, and the same answer twice is one answer.
      setProblem('We couldn’t tell if that went through. You can try again.');
      onOver();
    }
    setBusy(null);
  };

  return (
    <section aria-labelledby="still-coming-title" className="rounded-[20px] border border-app-border bg-app-surface px-4 py-4 shadow-sm" data-testid="plan.stillComing">
      <p className="text-sm font-semibold leading-5 text-app-text-secondary">{ask.title}</p>
      <h2 id="still-coming-title" ref={heading} tabIndex={-1} className="mt-1 break-words text-xl font-semibold leading-[26px] tracking-[-0.012em] text-app-text outline-none">{ask.line}</h2>
      {ask.place || ask.group_line || ask.table_line ? (
        <p className="mt-2 text-sm leading-5 text-app-text-strong">
          {ask.place ? <span className="block break-words">{[ask.place.name, ask.place.address].filter(Boolean).join(', ')}</span> : null}
          {ask.group_line ? <span className="block break-words">{ask.group_line}</span> : null}
          {ask.table_line ? <span className="block break-words">{ask.table_line}</span> : null}
        </p>
      ) : null}
      <div className="mt-4 grid gap-[10px] sm:grid-cols-2">
        <button type="button" aria-disabled={busy !== null || !isOnline} onClick={() => { void answer('in'); }} className={`${BUTTON} bg-primary-600 text-white hover:bg-primary-700`}>{busy === 'in' ? 'Saving…' : ask.yes}</button>
        <button type="button" aria-disabled={busy !== null || !isOnline} onClick={() => { void answer('cant'); }} className={`${BUTTON} border border-app-border-strong bg-app-surface text-app-text hover:bg-app-hover`}>{busy === 'cant' ? 'Saving…' : ask.no}</button>
      </div>
      {!isOnline ? <p role="status" className="mt-3 text-sm leading-5 text-app-text-secondary">You’re offline. Nothing is sent until you press a button again.</p> : null}
      {problem && isOnline ? <p role="alert" className="mt-3 text-sm leading-5 text-app-error">{problem}</p> : null}
    </section>
  );
}
