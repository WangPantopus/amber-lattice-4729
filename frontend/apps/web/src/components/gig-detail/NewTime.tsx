'use client';

import { useId, useState } from 'react';
import * as api from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';

type NewTimeView = api.gigs.GigNewTime;
const MAIN = 'min-h-[44px] rounded-lg bg-primary-600 hover:bg-primary-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-50';
const QUIET = 'min-h-[44px] rounded-lg border border-app-border px-4 py-2 text-sm font-medium text-app-text hover:bg-app-hover disabled:opacity-50';
/** "2026-12-30T09:00" in the reader's own clock, as the field wants it. */
const forField = (at: Date) => new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/**
 * A new time for a booked task: the poster suggests it, and it counts once the helper says yes. The words and what the reader
 * can do come from the server, for both sides.
 */
export default function NewTime({ gigId, view, onChanged }: { gigId: string; view: NewTimeView; onChanged?: () => void }) {
  const field = useId();
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const asked = view.state === 'asked';

  async function run(act: () => Promise<unknown>, said: string, tell: (words: string) => void = setError) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await act();
      toast.success(said);
      setOpen(false);
    } catch (cause) {
      tell(cause instanceof Error && cause.message ? cause.message : 'That didn’t go out. Please try again.');
    } finally {
      setBusy(false);
      onChanged?.();
    }
  }
  // The card may be gone once the page is read again: a refusal is said beside it.
  const answer = (what: 'yes' | 'no' | 'withdraw', said: string) => void run(() => api.gigs.answerNewTime(gigId, view.id ?? '', what), said, (words) => toast.error(words));
  function show() {
    const first = new Date(view.start ?? view.old_start ?? Date.now() + 24 * 60 * 60_000);
    setStart(forField(first));
    setError('');
    setOpen(true);
  }

  return (
    <section aria-label="A new time" data-testid="gig-new-time" className={`rounded-xl border p-5 space-y-3 ${asked ? 'border-primary-200 bg-primary-50' : 'border-app-border bg-app-surface'}`}>
      {asked && <h3 className="font-semibold text-app-text">{view.mine ? 'You suggested a new time' : 'Does another time work for you?'}</h3>}
      {view.line && <p className="text-sm text-app-text">{view.line}</p>}
      {open ? (
        <form className="space-y-3" onSubmit={(event) => {
          event.preventDefault();
          const at = new Date(start);
          if (!start || Number.isNaN(at.getTime()) || at.getTime() <= Date.now()) { setError('Choose a time that is still ahead.'); return; }
          void run(() => api.gigs.suggestNewTime(gigId, { start: at.toISOString(), ...(note.trim() ? { note: note.trim() } : {}) }), 'Your suggestion is out.');
        }}>
          <label htmlFor={`${field}-at`} className="block text-sm font-medium text-app-text">When, by your own clock?</label>
          <input id={`${field}-at`} type="datetime-local" value={start} min={forField(new Date())} disabled={busy} onChange={(event) => { setStart(event.target.value); setError(''); }}
            className="block w-full max-w-xs rounded-lg border border-app-border bg-app-surface p-2 text-base" />
          <label htmlFor={`${field}-note`} className="block text-sm text-app-text">Anything to add? They read this.</label>
          <textarea id={`${field}-note`} value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={500} disabled={busy}
            className="block w-full rounded-lg border border-app-border bg-app-surface p-2 text-sm" />
          <p className="text-xs text-app-text-secondary">{view.old_start ? 'The time you agreed on stands until they say yes.' : 'It counts once they say yes.'}</p>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className={MAIN}>{busy ? 'Sending…' : 'Suggest it'}</button>
            <button type="button" disabled={busy} onClick={() => { setOpen(false); setError(''); }} className={QUIET}>Never mind</button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {view.can.includes('yes') && <button type="button" disabled={busy} onClick={() => answer('yes', 'The new time counts for both of you.')} className={MAIN}>Yes, that works</button>}
          {view.can.includes('no') && <button type="button" disabled={busy} onClick={() => answer('no', 'They read that you can’t then.')} className={QUIET}>I can’t then</button>}
          {view.can.includes('suggest') && <button type="button" disabled={busy} onClick={show} className={QUIET}>{asked ? 'Another time' : 'Suggest a new time'}</button>}
          {view.can.includes('withdraw') && <button type="button" disabled={busy} onClick={() => answer('withdraw', 'Taken back.')} className={QUIET}>Take it back</button>}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </section>
  );
}
