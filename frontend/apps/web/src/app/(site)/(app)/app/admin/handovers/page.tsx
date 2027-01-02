'use client';

// Something is wrong with a Marketplace handover, and a person at Pantopus looks at it (docs/product/deal-agent/09-commitment-contract.md,
// section 5.2). The email to the admins opens one of them here. Nothing on this page charges a card: what can be done with one is
// the server's list, and every step stays in its log.

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, ShieldAlert } from 'lucide-react';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import TaskFees from './TaskFees';
import TaskEndings from './TaskEndings';
import TaskCases from './TaskCases';
import OpenMoney from './OpenMoney';
import TaskBookings from './TaskBookings';
import RequestProblems from './RequestProblems';

type Problem = api.admin.HandoverProblemRow;

const PATH = '/app/admin/handovers';
const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);
const statusOf = (err: unknown) => (err as { statusCode?: number } | null)?.statusCode;
const when = (at: string) => new Date(at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const STATES: Record<string, string> = { held: 'The card is held', charged: 'The card was charged', checking: 'Waiting for Stripe', ended: 'The hold has ended, nothing was charged', over: 'Settled' };
/** `asks`: what stands between the button and the step. A note goes into the log, for admins alone. */
const STEPS: Record<string, { label: string; done: string; note?: string; sure?: { title: string; body: string; yes: string } }> = {
  begin: { label: 'I’m looking at it', done: 'Both were told that somebody is looking.' },
  ask: { label: 'Ask the buyer once more', done: 'The buyer was asked to confirm.', sure: { title: 'Ask the buyer to confirm?', body: 'Only they can confirm, and that charges their card.', yes: 'Ask them' } },
  new_time: { label: 'Set a new time', done: 'Both were told the new time.', note: 'Who told you, and how?' },
  let_go: { label: 'Let the hold go', done: 'The hold goes, and nothing is charged.', note: 'Why?', sure: { title: 'Let the hold go?', body: 'Nothing is charged, and the item is on sale again. It can’t be undone.', yes: 'Let it go' } },
  give_back: { label: 'Give the money back', done: 'All of it goes back to the buyer.', note: 'Why?', sure: { title: 'Give all of the money back?', body: 'The buyer gets everything back, and the seller isn’t paid. It can’t be undone.', yes: 'Give it back' } },
  settle: { label: 'It’s settled', done: 'Both were told.', note: 'How was it settled?' },
};
const BUTTON = 'min-h-[44px] rounded-lg border border-app-border px-4 text-sm font-semibold text-app-text transition hover:bg-app-hover disabled:opacity-50';
const MAIN = 'min-h-[44px] rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:opacity-50';
const INPUT = 'mt-1.5 w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text';

export default function AdminHandoversPage() {
  const router = useRouter();
  const params = useSearchParams();
  const one = params.get('offer');
  /** One late fee, from the email about it. */
  const fee = params.get('fee');
  /** One task that waits for a decision, from the email about it. */
  const task = params.get('task');
  /** One request, from the email about it. */
  const request = params.get('request');
  /** One support case, from the email or the notice about it, by its id or its number. */
  const taskCase = params.get('case');
  /** One amount that nobody could place, by its subject. */
  const money = params.get('money');
  const [denied, setDenied] = useState(false);
  const [problems, setProblems] = useState<Problem[] | null>(null);
  const [failed, setFailed] = useState('');
  const reads = useRef(0);

  const load = useCallback(async () => {
    const read = ++reads.current;
    setFailed('');
    try {
      const found = await api.admin.getHandoverProblems(one);
      if (read === reads.current) setProblems(found.problems);
    } catch (err) {
      if (read !== reads.current) return;
      if (statusOf(err) === 403) setDenied(true); else setFailed(errorText(err, 'We couldn’t read these. Please try again.'));
    }
  }, [one]);
  useEffect(() => {
    if (!getAuthToken()) { router.push(`/login?redirectTo=${encodeURIComponent(`${PATH}${one ? `?offer=${one}` : fee ? `?fee=${fee}` : task ? `?task=${task}` : request ? `?request=${request}` : taskCase ? `?case=${encodeURIComponent(taskCase)}` : money ? `?money=${encodeURIComponent(money)}` : ''}`)}`); return; }
    setProblems(null);
    void load();
  }, [router, load, one, fee, task, request, taskCase, money]);

  return (
    <div className="min-h-screen bg-app-surface">
      <div className="flex items-center gap-3 border-b border-app-border bg-app-surface px-4 py-3">
        <button type="button" onClick={() => router.back()} className="rounded-lg p-1.5 transition hover:bg-app-hover" aria-label="Back"><ArrowLeft className="h-5 w-5 text-app-text" /></button>
        <h1 className="flex-1 text-xl font-bold text-app-text">Problems to look at</h1>
      </div>
      <div className="mx-auto max-w-3xl space-y-4 p-4 pb-40">
        {denied ? (
          <div className="flex flex-col items-center justify-center py-24 text-center" data-testid="admin-handovers-denied">
            <ShieldAlert className="mb-4 h-14 w-14 text-app-text-muted" />
            <p className="text-lg font-semibold text-app-text">Admins only</p>
            <p className="mt-1 text-sm text-app-text-secondary">You do not have admin access.</p>
            <Link href="/app" className="mt-4 rounded-lg border border-app-border px-4 py-2 text-sm font-medium text-app-text transition hover:bg-app-hover">Back to Pantopus</Link>
          </div>
        ) : (
          <>
            {fee || task || request || one || money ? null : <TaskCases only={taskCase} />}
            {fee || task || request || one || taskCase ? null : <OpenMoney only={money} />}
            {fee || task || taskCase || money ? null : <RequestProblems only={request} />}
            {fee || request || taskCase || money ? null : <TaskEndings only={task} />}
            {task || request || taskCase || money ? null : <TaskFees only={fee} />}
            {fee || task || request || taskCase || money || one ? null : <TaskBookings />}
            {fee || task || request || taskCase || money ? null : <h2 className="pt-2 text-lg font-bold text-app-text">Handovers</h2>}
            {fee || task || request || taskCase || money ? null : <>
            <p className="text-sm text-app-text-secondary">A buyer or a seller says that something went wrong with an item. Talk to both, then say here what happens. Nobody can charge a card from here: only the buyer’s own yes does.</p>
            {one && <Link href={PATH} className="inline-block py-2 text-sm font-semibold text-violet-700 hover:underline">See all of them</Link>}
            {failed ? <div role="alert" className="rounded-xl border border-app-border p-4 text-sm text-app-text">{failed} <button type="button" onClick={() => void load()} className="font-semibold text-violet-700 hover:underline">Try again</button></div> : null}
            {!problems ? (failed ? null : <div role="status" aria-label="Loading" className="h-40 animate-pulse rounded-xl bg-app-surface-sunken motion-reduce:animate-none" />)
              : problems.length === 0 ? <p className="text-sm text-app-text" data-testid="admin-handovers-empty">{one ? 'This one isn’t on the list.' : 'Nobody has a problem right now.'}</p>
                : <ul className="space-y-4">{problems.map((problem) => <OneProblem key={problem.offer_id} problem={problem} onChanged={(next) => setProblems((was) => was && was.map((old) => (old.offer_id === next.offer_id ? next : old)))} onStale={() => void load()} />)}</ul>}
            </>}
          </>
        )}
      </div>
    </div>
  );
}

function OneProblem({ problem, onChanged, onStale }: { problem: Problem; onChanged: (problem: Problem) => void; onStale: () => void }) {
  const id = useId();
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  // A refund that isn't through yet is finished by the same step with the same key.
  const refundKey = useRef<string | null>(null);
  const over = problem.state === 'over';
  const names = { buyer: problem.buyer.name || 'The buyer', seller: problem.seller.name || 'The seller' };

  const send = async (what: string) => {
    if (busy) return;
    const step = STEPS[what];
    if (step.sure && !(await confirmStore.open({ title: step.sure.title, description: step.sure.body, confirmLabel: step.sure.yes, cancelLabel: 'Not now' }))) return;
    if (what === 'give_back') refundKey.current ??= crypto.randomUUID();
    setBusy(true); setRefused('');
    try {
      const { problem: next } = await api.admin.lookAtHandoverProblem(problem.offer_id, {
        what, ...(step.note && note.trim() ? { note: note.trim() } : {}), ...(what === 'settle' && toBoth ? { to_both: true } : {}), ...(what === 'new_time' ? { starts_at: new Date(from).toISOString(), ends_at: new Date(to).toISOString() } : {}), ...(what === 'give_back' && refundKey.current ? { request_id: refundKey.current } : {}),
      });
      onChanged(next);
      if (next.refund === 'pending') { setRefused('The money isn’t back yet. Press “Give the money back” again in a few minutes.'); return; }
      setOpen(null); setNote(''); setFrom(''); setTo(''); refundKey.current = null;
      toast.success(step.done);
      setTimeout(() => heading.current?.focus(), 60);
    } catch (err) {
      const status = statusOf(err);
      setRefused(status && status < 500 ? errorText(err, 'That didn’t happen. Please try again.') : 'We couldn’t tell if that happened. This is how it stands now.');
      if (!status || status >= 500 || status === 409) onStale();
    } finally {
      setBusy(false);
    }
  };
  const press = (what: string) => { setRefused(''); if (STEPS[what].note) { setOpen(what); } else void send(what); };
  // Nothing is held any more: what is written here goes to the buyer and the seller, and not only into the log.
  const toBoth = open === 'settle' && problem.state === 'ended';
  const timed = open !== 'new_time' || (!!from && !!to && to > from);

  return (
    <li className="rounded-xl border border-app-border bg-app-surface p-4" data-testid="admin-handover" data-state={problem.state}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 ref={heading} tabIndex={-1} className="min-w-0 break-words text-base font-semibold text-app-text outline-none">{problem.title}{problem.amount_text ? ` · ${problem.amount_text}` : ''}</h2>
        <p className={`text-sm font-semibold ${problem.overdue ? 'text-red-600' : over ? 'text-app-text-secondary' : 'text-app-warning'}`}>{over ? STATES.over : problem.overdue ? 'Overdue' : problem.begun_at ? `${problem.begun_by} is looking` : `Begin by ${when(problem.begin_by)}`}</p>
      </div>
      <p className="mt-1 break-words text-sm text-app-text"><span className="font-semibold">{({ buyer: names.buyer, seller: names.seller } as Record<string, string>)[problem.said.by] ?? 'Pantopus'}:</span> {problem.said.text}. <span className="text-app-text-secondary">{when(problem.said.at)}</span></p>
      <dl className="mt-2 grid gap-x-6 gap-y-1 text-sm text-app-text sm:grid-cols-2">
        <div><dt className="inline text-app-text-secondary">Buyer: </dt><dd className="inline break-words">{names.buyer}{problem.said.by === 'buyer' && problem.said.has_it ? ', says they have it' : ''}</dd></div>
        <div><dt className="inline text-app-text-secondary">Seller: </dt><dd className="inline break-words">{names.seller}{problem.seller_says_they_have_it_at ? ', says it was handed over' : ''}</dd></div>
        <div><dt className="inline text-app-text-secondary">Money: </dt><dd className="inline">{over ? 'See the log' : STATES[problem.state] ?? problem.state}</dd></div>
        {problem.agreed_text ? <div><dt className="inline text-app-text-secondary">Agreed: </dt><dd className="inline">{problem.agreed_text}, by the clock there</dd></div> : null}
        {problem.hold_ends_at ? <div><dt className="inline text-app-text-secondary">The bank ends the hold: </dt><dd className="inline">{when(problem.hold_ends_at)}</dd></div> : null}
      </dl>
      {problem.state === 'ended' ? <p className="mt-2 text-sm text-app-text" data-testid="admin-handover-ended">Nothing is held any more. {names.seller} says that {names.buyer} has it: then the seller has neither the item nor the money. The buyer can’t be charged for this sale now. Whether Pantopus pays the seller is decided for each one by itself, not here.</p> : null}
      <p className="mt-2 break-all text-xs text-app-text-secondary">Offer {problem.offer_id}{problem.payment_id ? ` · Payment ${problem.payment_id}` : ''}</p>
      {problem.log.length > 0 && <ul className="mt-3 space-y-1 border-t border-app-border-subtle pt-3 text-sm text-app-text" data-testid="admin-handover-log">{problem.log.map((step) => <li key={`${step.at}${step.did}`} className="break-words">{step.text}{step.note ? `: ${step.note}` : ''} <span className="text-app-text-secondary">{step.by}, {when(step.at)}</span></li>)}</ul>}
      {open ? (
        <form className="mt-3 space-y-3" data-testid="admin-handover-form" onSubmit={(event: FormEvent) => { event.preventDefault(); if (note.trim() && timed) void send(open); }}>
          {open === 'new_time' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm font-semibold text-app-text">From<input type="datetime-local" value={from} onChange={(event) => { setFrom(event.target.value); if (!to) setTo(event.target.value); }} className={INPUT} data-testid="admin-handover-from" /></label>
              <label className="block text-sm font-semibold text-app-text">To<input type="datetime-local" value={to} onChange={(event) => setTo(event.target.value)} className={INPUT} data-testid="admin-handover-to" /></label>
              <p className="text-xs text-app-text-secondary sm:col-span-2">By your own clock. Both have to have told you that this time works.</p>
            </div>
          ) : null}
          <div>
            <label htmlFor={`${id}-note`} className="block text-sm font-semibold text-app-text">{toBoth ? 'What do both of them read?' : STEPS[open].note}</label>
            <textarea id={`${id}-note`} rows={2} maxLength={500} value={note} onChange={(event) => { setNote(event.target.value); setRefused(''); }} className={INPUT} data-testid="admin-handover-note" />
            <p className="mt-1 text-xs text-app-text-secondary">{toBoth ? 'The buyer and the seller get exactly this, and that nothing was charged. It stays in the log.' : 'Only admins read this.'}{toBoth ? '' : open === 'settle' ? (problem.state === 'charged' ? ' The sale stands, and the seller is paid.' : ' It goes on as before, with the card still held.') : ''}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy || !note.trim() || !timed} className={MAIN} data-testid="admin-handover-send">{busy ? 'Saving…' : STEPS[open].label}</button>
            <button type="button" disabled={busy} onClick={() => { setOpen(null); setNote(''); setFrom(''); setTo(''); setRefused(''); }} className="min-h-[44px] rounded-lg px-4 text-sm font-medium text-app-text-secondary transition hover:bg-app-hover disabled:opacity-50">Not now</button>
          </div>
        </form>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2 empty:hidden">{problem.can.filter((what) => STEPS[what]).map((what) => <button key={what} type="button" disabled={busy} onClick={() => press(what)} className={what === 'begin' ? MAIN : BUTTON} data-testid={`admin-handover-${what}`}>{STEPS[what].label}</button>)}</div>
      )}
      {refused && <p role="alert" className="mt-2 text-sm text-red-600">{refused}</p>}
    </li>
  );
}
