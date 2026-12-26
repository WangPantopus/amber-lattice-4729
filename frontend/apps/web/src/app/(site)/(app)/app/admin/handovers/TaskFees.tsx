'use client';

// The late fee of a task that somebody canceled for an emergency, and asked us to look at (docs/product/deal-agent/09-commitment-contract.md, section 11.2). Nothing
// is charged before somebody decides here, and never when nobody does in time. What each answer does, and to whom, is said before it is given.

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import * as api from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';

type Fee = api.admin.TaskFeeRow;

const PATH = '/app/admin/handovers';
const statusOf = (err: unknown) => (err as { statusCode?: number } | null)?.statusCode;
const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);
const when = (at: string) => new Date(at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const day = (at: string) => new Date(at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const BUTTON = 'min-h-[44px] rounded-lg border border-app-border px-4 text-sm font-semibold text-app-text transition hover:bg-app-hover disabled:opacity-50';
const MAIN = 'min-h-[44px] rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:opacity-50';

function OneFee({ fee, onChanged, onStale }: { fee: Fee; onChanged: (fee: Fee) => void; onStale: () => void }) {
  const id = useId();
  const [what, setWhat] = useState<'waive' | 'stand' | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const asker = fee.canceled_by?.name || 'Whoever canceled';
  const other = (fee.canceled_by?.id === fee.poster?.id ? fee.helper : fee.poster)?.name || 'the other side';
  const open = fee.can.length > 0;
  /** Both answers, with what follows from each. */
  const answers = {
    waive: { label: `No fee`, line: `${asker} pays nothing, and the hold on their card goes. ${other} reads that no cancellation fee comes, not why.` },
    stand: { label: `Charge ${fee.fee_text}`, line: `${asker} is charged ${fee.fee_text}, and the rest of the ${fee.total_text} hold goes. ${other} reads that a cancellation fee was charged, not that somebody looked.` },
  };
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!what || !note.trim() || busy) return;
    setBusy(true); setRefused('');
    try {
      const { fee: next } = await api.admin.decideTaskFee(fee.id, what, note.trim());
      onChanged(next);
      setWhat(null); setNote('');
      toast.success(({ waived: 'No fee. Both are told.', charged: `${fee.fee_text} charged. Both are told.`, gone: 'The hold had ended already, so nothing was charged. Both are told.' } as Record<string, string>)[next.state]
        ?? `Saved: ${answers[what].label.toLowerCase()}. The card isn’t through yet; both are told once it is.`);
      setTimeout(() => heading.current?.focus(), 60);
    } catch (err) {
      const status = statusOf(err);
      const words = status && status < 500 ? errorText(err, 'That didn’t happen. Please try again.') : 'We couldn’t tell if that was saved. This is how it stands now.';
      setRefused(words);
      // Read again, it may leave this list, and its row with the words: they are said beside it, too.
      if (!status || status >= 500 || status === 409) { toast.info(words); onStale(); }
    } finally { setBusy(false); }
  };
  return (
    <li className="rounded-xl border border-app-border bg-app-surface p-4" data-testid="admin-fee" data-state={fee.state}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 ref={heading} tabIndex={-1} className="min-w-0 break-words text-base font-semibold text-app-text outline-none">{fee.title} · {fee.fee_text} late fee</h3>
        <p className={`text-sm font-semibold ${open ? 'text-app-warning' : 'text-app-text-secondary'}`}>{open ? `Decide by ${when(fee.due_at)}` : { deciding: 'Decided, the card isn’t through yet', waived: 'No fee', charged: `${fee.fee_text} charged`, gone: 'The hold had ended, nothing was charged' }[fee.state] ?? fee.state}</p>
      </div>
      <p className="mt-1 break-words text-sm text-app-text">{asker} canceled a {fee.total_text} task with {other} and says it was an emergency. They ask us not to charge the {fee.fee_text} late fee.</p>
      {open ? <p className="mt-1 text-sm text-app-text">Nothing is charged until you decide. If nobody does by then, there’s no fee.</p> : null}
      <dl className="mt-2 grid gap-x-6 gap-y-1 text-sm text-app-text sm:grid-cols-2">
        <div className="sm:col-span-2"><dt className="sr-only">Reason</dt><dd className="break-words">{fee.said}</dd></div>
        <div><dt className="inline text-app-text-secondary">Asked: </dt><dd className="inline">{when(fee.asked_at)}</dd></div>
        <div className="sm:col-span-2"><dt className="inline text-app-text-secondary">Waived for {asker} in the last 12 months: </dt><dd className="inline break-words">{fee.waived_before.length ? fee.waived_before.map((one) => `${day(one.at)}, ${one.title} (${one.by})`).join(' · ') : 'Never'}</dd></div>
      </dl>
      <p className="mt-2 break-all text-xs text-app-text-secondary">Request {fee.id}{fee.payment_id ? ` · Payment ${fee.payment_id}` : ''}</p>
      {fee.log.length > 0 && <ul className="mt-3 space-y-1 border-t border-app-border-subtle pt-3 text-sm text-app-text" data-testid="admin-fee-log">{fee.log.map((step) => <li key={`${step.at}${step.did}`} className="break-words">{step.text}{step.note ? `: ${step.note}` : ''} <span className="text-app-text-secondary">{step.by ? `${step.by}, ` : ''}{when(step.at)}</span></li>)}</ul>}
      {open ? (
        <form className="mt-3 space-y-3" onSubmit={(event) => { void send(event); }} data-testid="admin-fee-form">
          <div role="radiogroup" aria-label={`What about the ${fee.fee_text} fee?`} className="space-y-2">
            {(['waive', 'stand'] as const).filter((one) => fee.can.includes(one)).map((one) => (
              <label key={one} className={`relative flex min-h-[44px] cursor-pointer items-start gap-3 rounded-lg border-2 px-3 py-2.5 ${what === one ? 'border-violet-600 bg-violet-50 dark:bg-violet-950/30' : 'border-app-border'}`}>
                <input type="radio" name={`${id}-what`} checked={what === one} onChange={() => { setWhat(one); setRefused(''); }} className="mt-1 h-4 w-4 shrink-0" data-testid={`admin-fee-${one}`} />
                <span className="min-w-0"><span className="block text-sm font-semibold text-app-text">{answers[one].label}</span><span className="mt-0.5 block break-words text-sm text-app-text-secondary">{answers[one].line}</span></span>
              </label>
            ))}
          </div>
          {what ? (
            <>
              <div>
                <label htmlFor={`${id}-note`} className="block text-sm font-semibold text-app-text">Why?</label>
                <textarea id={`${id}-note`} rows={2} maxLength={1000} value={note} onChange={(event) => { setNote(event.target.value); setRefused(''); }} className="mt-1.5 w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text" data-testid="admin-fee-note" />
                <p className="mt-1 text-xs text-app-text-secondary">Only admins read this. It can’t be changed afterwards.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={busy || !note.trim()} className={MAIN} data-testid="admin-fee-send">{busy ? 'Saving…' : answers[what].label}</button>
                <button type="button" disabled={busy} onClick={() => { setWhat(null); setNote(''); setRefused(''); }} className={BUTTON}>Not now</button>
              </div>
            </>
          ) : null}
        </form>
      ) : null}
      {refused && <p role="alert" className="mt-2 text-sm text-red-600">{refused}</p>}
    </li>
  );
}

/** `only`: one of them, also when it is settled. */
export default function TaskFees({ only }: { only: string | null }) {
  const [fees, setFees] = useState<Fee[] | null>(null);
  const [failed, setFailed] = useState('');
  const reads = useRef(0);
  const load = useCallback(async () => {
    const read = ++reads.current;
    setFailed('');
    try {
      const found = await api.admin.getTaskFees(only);
      if (read === reads.current) setFees(found.fees);
    } catch (err) {
      // An older server has no such list, and the page above says who may read it.
      if (read === reads.current) { if ([403, 404].includes(statusOf(err) ?? 0)) setFees([]); else setFailed(errorText(err, 'We couldn’t read these. Please try again.')); }
    }
  }, [only]);
  useEffect(() => { void load(); }, [load]);
  if (!failed && (!fees || (!fees.length && !only))) return null;
  return (
    <section aria-labelledby="task-fees" className="space-y-4" data-testid="admin-fees">
      <h2 id="task-fees" className="text-lg font-bold text-app-text">Late fees</h2>
      {only ? <Link href={PATH} className="inline-block py-2 text-sm font-semibold text-violet-700 hover:underline">See everything</Link> : null}
      {failed ? <div role="alert" className="rounded-xl border border-app-border p-4 text-sm text-app-text">{failed} <button type="button" onClick={() => void load()} className="font-semibold text-violet-700 hover:underline">Try again</button></div> : null}
      {fees?.length ? <ul className="space-y-4">{fees.map((fee) => <OneFee key={fee.id} fee={fee} onChanged={(next) => setFees((was) => was && was.map((old) => (old.id === next.id ? next : old)))} onStale={() => void load()} />)}</ul> : fees && only ? <p className="text-sm text-app-text">This one isn’t on the list.</p> : null}
    </section>
  );
}
