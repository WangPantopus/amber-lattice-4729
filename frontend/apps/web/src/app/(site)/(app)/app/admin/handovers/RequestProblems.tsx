'use client';

// Requests that wait for a decision (backend/services/dispatch/problems.js): one of the two said that something is wrong with help from people nearby, a
// business's job, a Crew Day or an item. Nobody is paid while one is here. What each answer does is said before it is given.

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import * as api from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';

type Request = api.admin.RequestProblemRow;
type What = 'confirm' | 'give_back';
const PATH = '/app/admin/handovers';
const statusOf = (err: unknown) => (err as { statusCode?: number } | null)?.statusCode;
const when = (at: string) => new Date(at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const BUTTON = 'min-h-[44px] rounded-lg border border-app-border px-4 text-sm font-semibold text-app-text transition hover:bg-app-hover disabled:opacity-50';
const INPUT = 'mt-1.5 w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text';

function OneRequest({ request, onDone }: { request: Request; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [refused, setRefused] = useState('');
  const { asked_by: asked, done_by: doer, amount_text: amount, item } = request;
  const held = request.money === 'held';
  const words: Record<What, { label: string; title: string; body: string; yes: string; done: string }> = {
    confirm: item ? {
      label: 'It goes on', title: 'Let it go on?', yes: 'It goes on', done: 'Both are told that it goes on.', body: 'It goes on where it stood, and the two finish it as before.',
    } : {
      label: held ? `The work counts as confirmed, charge ${amount}` : 'The work counts as confirmed', title: held ? `Charge ${amount}?` : 'Count it as confirmed?', yes: held ? 'Charge it' : 'It counts', done: 'It’s confirmed. Both are told.',
      body: held ? `${asked.name}’s card is charged ${amount} now, and ${doer.name} is paid after the usual 48 hours. It can’t be undone here.` : amount ? `The ${amount} already paid goes to ${doer.name} after the usual 48 hours. It can’t be undone here.` : `It’s closed as done by ${doer.name}.`,
    },
    give_back: {
      label: amount ? 'End it, money goes back' : 'End it', title: 'End this one?', yes: 'End it', done: 'It has ended. Both are told.',
      body: `${!amount ? 'It’s over.' : held ? `The ${amount} hold is released, and nobody is paid.` : `The ${amount} goes back in full, and nobody is paid.`} It can’t be undone.`,
    },
  };
  const ready = note.trim().length >= 5 && !request.stop;
  async function decide(what: What) {
    const step = words[what];
    if (busy || !ready || !(await confirmStore.open({ title: step.title, description: `${step.body} Both read: “${note.trim()}”`, confirmLabel: step.yes, cancelLabel: 'Not now' }))) return;
    setBusy(true); setRefused('');
    try {
      await api.admin.decideRequestProblem(request.id, what, note.trim());
      toast.success(step.done);
      onDone();
    } catch (err) {
      setRefused(err instanceof Error && err.message ? err.message : 'That wasn’t finished. Press it again: nothing is charged or given back twice.');
      if (statusOf(err) === 409) onDone();
    } finally { setBusy(false); }
  }
  return (
    <li className="rounded-xl border border-app-border bg-app-surface p-4" data-testid="admin-request">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="min-w-0 break-words text-base font-semibold text-app-text">{request.title}{amount ? ` · ${amount}` : ' · nothing paid'}</h3>
        {request.hold_ends_at ? <p className="text-sm font-semibold text-app-warning">{`The hold ends ${when(request.hold_ends_at)}`}</p> : amount ? <p className="text-sm font-semibold text-app-warning">Charged and kept back</p> : null}
      </div>
      <dl className="mt-2 space-y-1 text-sm text-app-text">
        {request.summary ? <div className="break-words">“{request.summary}”</div> : null}
        <div>{item ? `${asked.name} offered it, ${doer.name} took it.` : `${asked.name} asked for it, ${doer.name} ${request.done_at ? `marked it done ${when(request.done_at)}` : 'said yes'}.`}{request.done_note ? ` “${request.done_note}”` : ''}</div>
        <div>Reported {when(request.since)}.{request.said ? ` “${request.said}”` : ' What they wrote is in the support inbox.'}</div>
      </dl>
      {request.stop ? <p className="mt-3 text-sm text-app-text-secondary">{request.stop}</p> : (
        <>
          <label htmlFor={`${request.id}-note`} className="mt-3 block text-sm font-semibold text-app-text">Why? Both read this sentence.</label>
          <textarea id={`${request.id}-note`} rows={2} maxLength={500} value={note} onChange={(event) => { setNote(event.target.value); setRefused(''); }} className={INPUT} />
          <div className="mt-3 flex flex-wrap gap-2">
            {(['confirm', 'give_back'] as What[]).map((what) => <button key={what} type="button" disabled={busy || !ready} onClick={() => void decide(what)} className={BUTTON}>{words[what].label}</button>)}
          </div>
        </>
      )}
      {refused ? <p role="alert" className="mt-2 text-sm text-app-error">{refused}</p> : null}
    </li>
  );
}

export default function RequestProblems({ only }: { only: string | null }) {
  const [requests, setRequests] = useState<Request[] | null>(null);
  const [failed, setFailed] = useState(false);
  const reads = useRef(0);
  const load = useCallback(async () => {
    const read = ++reads.current;
    setFailed(false);
    try {
      const found = await api.admin.getRequestProblems(only);
      if (read === reads.current) setRequests(found.requests);
    } catch (err) { if (read === reads.current && statusOf(err) !== 403) setFailed(true); }
  }, [only]);
  useEffect(() => { setRequests(null); void load(); }, [load]);
  return (
    <section aria-labelledby="request-problems" className="space-y-4">
      <h2 id="request-problems" className="pt-2 text-lg font-bold text-app-text">Requests</h2>
      <p className="text-sm text-app-text-secondary">Somebody says that something is wrong with help from people nearby, a business’s job, a Crew Day or an item. Write to both, then say here what happens. Nobody is paid before you do.</p>
      {only ? <Link href={PATH} className="inline-block py-2 text-sm font-semibold text-violet-700 hover:underline">See all of them</Link> : null}
      {failed ? <div role="alert" className="rounded-xl border border-app-border p-4 text-sm text-app-text">We couldn’t read these. <button type="button" onClick={() => void load()} className="font-semibold text-violet-700 hover:underline">Try again</button></div> : null}
      {!requests ? (failed ? null : <div role="status" aria-label="Loading" className="h-24 animate-pulse rounded-xl bg-app-surface-sunken motion-reduce:animate-none" />)
        : requests.length === 0 ? <p className="text-sm text-app-text">{only ? 'This one isn’t waiting any more.' : 'No request waits for a decision.'}</p>
          : <ul className="space-y-4">{requests.map((request) => <OneRequest key={request.id} request={request} onDone={() => void load()} />)}</ul>}
    </section>
  );
}
