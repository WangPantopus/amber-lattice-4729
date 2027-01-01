'use client';

import { useEffect, useId, useRef, useState } from 'react';
import * as api from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';

type Ending = api.gigs.GigEnding;
const MAIN = 'rounded-lg bg-primary-600 hover:bg-primary-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-50';
const QUIET = 'rounded-lg border border-app-border px-3 py-2 text-sm font-medium text-app-text hover:bg-app-hover disabled:opacity-50';

/**
 * Ending a task that has started, by agreement: one side suggests it, the other says yes or no, and support decides when
 * they don't agree. The words and what the reader can do come from the server, for both sides.
 * @param opened counts the presses on "End this task" elsewhere on the page
 */
export default function EndTask({ gigId, ending, opened = 0, onChanged }: { gigId: string; ending: Ending; opened?: number; onChanged?: () => void }) {
  const field = useId();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const card = useRef<HTMLElement>(null);
  const canAsk = ending.can.includes('ask');

  useEffect(() => {
    if (!opened) return;
    if (canAsk) setAsking(true);
    setTimeout(() => { card.current?.scrollIntoView({ block: 'center' }); card.current?.focus({ preventScroll: true }); }, 60);
    // Only a press opens it, not a change of what can be done.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  async function run(act: () => Promise<{ gig: { status?: string } }>, said: (over: boolean) => string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const { gig } = await act();
      toast.success(said(gig.status === 'cancelled'));
      setAsking(false);
      onChanged?.();
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : 'That didn’t go out. Please try again.');
      onChanged?.();
    } finally { setBusy(false); }
  }
  async function agree() {
    if (!(await confirmStore.open({ title: 'End this task?', description: ending.line ?? undefined, confirmLabel: 'Yes, end it', cancelLabel: 'Not now' }))) return;
    await run(() => api.gigs.answerEnding(gigId, 'agree'), (over) => (over ? 'The task has ended. Both of you are told.' : 'Saved. The task ends in a moment.'));
  }

  if (canAsk && !asking) return ending.line ? <p className="text-sm text-app-text-secondary">{ending.line}</p> : null;
  return (
    <section ref={card} tabIndex={-1} aria-label="Ending this task" className="rounded-xl border border-amber-200 bg-amber-50 p-5 space-y-3 outline-none">
      <h3 className="font-semibold text-amber-900">{canAsk ? 'End this task' : ending.state === 'with_support' ? 'Support decides' : 'Ending this task'}</h3>
      <p className="text-sm text-amber-900">{canAsk ? ending.rule : ending.line}</p>
      {canAsk && (
        <form className="space-y-3" onSubmit={(event) => {
          event.preventDefault();
          if (!reason) { setError('Choose what fits best.'); return; }
          void run(() => api.gigs.suggestEnding(gigId, { reason, ...(note.trim() ? { note: note.trim() } : {}) }), () => 'Your suggestion is out.');
        }}>
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium text-app-text">Why?</legend>
            {(ending.reasons ?? []).map(({ key, label }) => (
              <label key={key} className="flex min-h-[36px] items-center gap-2 text-sm text-app-text">
                <input type="radio" name={field} value={key} checked={reason === key} onChange={() => { setReason(key); setError(''); }} /> {label}
              </label>
            ))}
          </fieldset>
          <label htmlFor={field} className="block text-sm text-app-text">Anything to add? They read this.</label>
          <textarea id={field} value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={1000} disabled={busy}
            className="block w-full rounded-lg border border-app-border bg-app-surface p-2 text-sm" />
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className={MAIN}>{busy ? 'Sending…' : 'Suggest ending it'}</button>
            <button type="button" disabled={busy} onClick={() => { setAsking(false); setError(''); }} className={QUIET}>Never mind</button>
          </div>
        </form>
      )}
      {!canAsk && ending.can.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {ending.can.includes('agree') && <button type="button" disabled={busy} onClick={() => void agree()} className={MAIN}>Agree and end it</button>}
          {ending.can.includes('decline') && <button type="button" disabled={busy} onClick={() => void run(() => api.gigs.answerEnding(gigId, 'decline'), () => 'Saved. Support looks at it.')} className={QUIET}>I don’t agree</button>}
          {ending.can.includes('withdraw') && <button type="button" disabled={busy} onClick={() => void run(() => api.gigs.answerEnding(gigId, 'withdraw'), () => 'Taken back. The task goes on.')} className={QUIET}>Take it back</button>}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </section>
  );
}
