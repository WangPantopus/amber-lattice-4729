'use client';

// A business says that the customer of a sale was its own already, so it paid too much (backend/services/businessMoney/feeCases.js). Somebody here looks at
// what Pantopus knows, and says yes or no with a reason that the business reads. A yes corrects the fee at once, and only once.

import { useId, useState, type FormEvent } from 'react';
import * as api from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';

type Row = api.admin.FeeCaseRow;
type Step = Parameters<typeof api.admin.actOnFeeCase>[1];
const BUTTON = 'min-h-[44px] rounded-lg border border-app-border px-4 text-sm font-semibold text-app-text transition hover:bg-app-hover disabled:opacity-50';
const MAIN = 'min-h-[44px] rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:opacity-50';
const when = (at: string) => new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function OneQuestion({ row, onDone }: { row: Row; onDone: () => void }) {
  const id = useId();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState('');
  const open = row.state === 'open';
  const ready = note.trim().length >= 5 && !busy;

  const send = async (step: Step, said: string) => {
    setBusy(true); setRefused('');
    try {
      await api.admin.actOnFeeCase(row.subject, step);
      toast.success(said); setNote(''); onDone();
    } catch (err) {
      const status = (err as { statusCode?: number } | null)?.statusCode;
      setRefused(status && status < 500 && err instanceof Error && err.message ? err.message : 'We couldn’t tell if that was saved. This is how it stands now.');
      if (!status || status >= 500 || status === 409) onDone();
    } finally { setBusy(false); }
  };
  const take = async () => {
    if (row.owner && !(await confirmStore.open({ title: `Take it from ${row.owner.name}?`, description: 'Talk to them first. They aren’t told by this page.', confirmLabel: 'Take it', cancelLabel: 'Not now' }))) return;
    await send({ action: 'take', from: row.owner?.id ?? null }, 'You have it.');
  };
  const decide = async (yes: boolean) => {
    if (!ready) return;
    if (yes && !(await confirmStore.open({ title: `Give ${row.stake?.text ?? 'it'} back to ${row.business ?? 'the business'}?`, description: 'The fee is corrected now, and this customer’s next sales are the business’s own. It can’t be undone.', confirmLabel: 'Yes, correct it', cancelLabel: 'Not now' }))) return;
    await send({ action: 'decide', round: row.round, yes, note: note.trim() }, yes ? 'The fee is corrected.' : 'Saved. The fee stays as it is.');
  };

  return (
    <li className="rounded-xl border border-app-border bg-app-surface p-4" data-testid="admin-fee" data-state={row.state}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="min-w-0 break-words text-base font-semibold text-app-text">{row.stake?.text ? `${row.stake.text} · ` : ''}“This was already my customer” <span className="whitespace-nowrap text-sm font-normal text-app-text-secondary">{row.number}</span></h3>
        {row.due_text ? <p className={`text-sm font-semibold ${row.late ? 'text-red-600' : 'text-app-warning'}`}>{row.late ? 'Late: due' : 'Answer by'} {row.due_text}</p> : null}
      </div>
      <dl className="mt-2 grid gap-x-6 gap-y-1 text-sm text-app-text sm:grid-cols-2">
        <div><dt className="inline text-app-text-secondary">Business: </dt><dd className="inline break-words">{row.business ?? 'Not known'}</dd></div>
        <div><dt className="inline text-app-text-secondary">Customer: </dt><dd className="inline break-words">{row.customer ?? 'Not known'}</dd></div>
        <div><dt className="inline text-app-text-secondary">For: </dt><dd className="inline">{row.sold}, {row.paid_text}{row.on ? `, ${row.on}` : ''}{row.refunded_text ? ` (${row.refunded_text} refunded)` : ''}</dd></div>
        {open ? <div><dt className="inline text-app-text-secondary">Who has it: </dt><dd className="inline font-semibold">{row.owner ? (row.owner.you ? 'You' : row.owner.name) : 'Nobody yet'}</dd></div> : null}
        {row.stake?.was ? <div><dt className="inline text-app-text-secondary">It paid: </dt><dd className="inline">{row.stake.was}</dd></div> : null}
        {row.stake?.own ? <div><dt className="inline text-app-text-secondary">For its own customer: </dt><dd className="inline">{row.stake.own}</dd></div> : null}
      </dl>
      {row.stake?.why ? <p className="mt-2 text-sm font-semibold text-app-text">{row.stake.why}</p> : null}
      <p className="mt-3 break-words text-sm text-app-text"><span className="text-app-text-secondary">It says: {row.way_text}. </span>“{row.reason}”</p>
      {row.before ? <p className="mt-1 break-words text-sm text-app-text-secondary">Asked before: “{row.before.reason}” The answer was no: “{row.before.note}”</p> : null}
      {row.evidence.length ? (
        <div className="mt-3 border-t border-app-border-subtle pt-3 text-sm text-app-text" data-testid="admin-fee-evidence">
          <p className="font-semibold">What Pantopus knows</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">{row.evidence.map((one) => <li key={one.key} className="break-words">{one.text}</li>)}</ul>
        </div>
      ) : null}
      {row.answer ? <p className="mt-3 break-words text-sm text-app-text">{row.answer.by} said {row.answer.yes ? `yes${row.answer.cents_text ? `, ${row.answer.cents_text} back` : ''}` : 'no'}: “{row.answer.note}” <span className="text-app-text-secondary">{when(row.answer.at)}</span></p> : null}
      {row.can.includes('decide') ? (
        <form className="mt-3 space-y-3" onSubmit={(event: FormEvent) => event.preventDefault()}>
          <div>
            <label htmlFor={`${id}-note`} className="block text-sm font-semibold text-app-text">Your reason</label>
            <textarea id={`${id}-note`} rows={2} maxLength={500} value={note} onChange={(event) => { setNote(event.target.value); setRefused(''); }} className="mt-1.5 w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text" data-testid="admin-fee-note" />
            <p className="mt-1 text-xs text-app-text-secondary">The business reads this word for word. Leave out what Pantopus knows about the customer.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!ready || !row.stake?.text} onClick={() => void decide(true)} className={MAIN} data-testid="admin-fee-yes">Yes, correct the fee</button>
            <button type="button" disabled={!ready} onClick={() => void decide(false)} className={BUTTON} data-testid="admin-fee-no">No, it stays</button>
          </div>
        </form>
      ) : null}
      {row.can.includes('take') ? <button type="button" disabled={busy} onClick={() => void take()} className={`mt-3 ${BUTTON}`} data-testid="admin-fee-take">{row.owner ? `Take it from ${row.owner.name}` : 'Take it'}</button> : null}
      {refused ? <p role="alert" className="mt-2 text-sm text-red-600">{refused}</p> : null}
    </li>
  );
}

export default function FeeQuestions({ rows, onDone }: { rows: Row[]; onDone: () => void }) {
  const list = (some: Row[]) => <ul className="space-y-4">{some.map((row) => <OneQuestion key={`${row.subject}:${row.round}`} row={row} onDone={onDone} />)}</ul>;
  const [open, answered] = [rows.filter((row) => row.state === 'open'), rows.filter((row) => row.state === 'answered')];
  if (!rows.length) return null;
  return (
    <div className="space-y-4" data-testid="admin-fees">
      <h3 className="pt-2 text-base font-bold text-app-text">Questions about a fee</h3>
      <p className="text-sm text-app-text-secondary">A business says that Pantopus didn’t bring this customer. A yes gives back what it paid too much. The customer isn’t told.</p>
      {open.length ? list(open) : null}
      {answered.length ? (open.length || rows.length > 1 ? (
        <details className="rounded-xl border border-app-border p-4">
          <summary className="min-h-[24px] cursor-pointer text-sm font-semibold text-app-text">Answered ({answered.length})</summary>
          <div className="mt-4">{list(answered)}</div>
        </details>
      ) : list(answered)) : null}
    </div>
  );
}
