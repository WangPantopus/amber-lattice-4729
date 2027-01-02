'use client';

// Money whose owner or outcome nobody knows (backend/services/moneyCases.js): charges, holds, payouts, refunds and withdrawals that stand still, and payments at
// Stripe that we have no record of. Somebody here has each one, asks the bank, and writes how it ended. Nothing on this page
// charges a card or gives money back. A return whose refund was settled another way is ended here, and nothing more is sent for it. A refund that somebody made at Stripe in place of ours is closed here, and then the rest of that payment is paid out.
// Beside them stand the questions of businesses about a fee (./FeeQuestions.tsx), where a yes corrects the fee.

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import * as api from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { formatCents } from '@/components/money/money';
import FeeQuestions from './FeeQuestions';

type Row = api.admin.OpenMoneyRow;
type Step = Parameters<typeof api.admin.actOnOpenMoney>[1];
type Found = Awaited<ReturnType<typeof api.admin.getOpenMoney>>;
type Bank = Awaited<ReturnType<typeof api.admin.askBankAboutMoney>>;
const PATH = '/app/admin/handovers';
const statusOf = (err: unknown) => (err as { statusCode?: number } | null)?.statusCode;
const when = (at: string) => new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const DID: Record<string, string> = { taken: 'took it', resolved: 'resolved it', reopened: 'opened it again', closed: 'closed it, given back at Stripe', settled: 'settled it another way' };
const BUTTON = 'min-h-[44px] rounded-lg border border-app-border px-4 text-sm font-semibold text-app-text transition hover:bg-app-hover disabled:opacity-50';
const MAIN = 'min-h-[44px] rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:opacity-50';
const QUIET = 'min-h-[44px] rounded-lg px-4 text-sm font-medium text-app-text-secondary transition hover:bg-app-hover disabled:opacity-50';
const LINK = 'font-semibold text-violet-700 hover:underline';

const CHARGE = { refund: 'Given back', dispute: 'Disputed', refund_failed: 'Refund sent back by the bank', payment: 'Paid, and we couldn’t check the membership' };
/** What a charge's own number is, where it isn't the charge's. */
const NUMBER = { refund: null, dispute: 'Dispute', refund_failed: 'Refund', payment: 'Invoice' };
const sum = (cents: number, currency: string) => (currency === 'usd' ? formatCents(cents) : `${(cents / 100).toFixed(2)} ${currency.toUpperCase()}`);

function OneAmount({ row, onDone, onStale }: { row: Row; onDone: () => void; onStale: () => void }) {
  const id = useId();
  const [writing, setWriting] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [bank, setBank] = useState<Bank | null>(null);
  const [bankFailed, setBankFailed] = useState(false);
  const [refused, setRefused] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const open = row.state === 'open';
  const settles = row.can.includes('settle');
  const numbers = [row.payment_id ? `Payment ${row.payment_id}` : null, row.intent_id ? `Stripe ${row.intent_id}` : null, row.event ? `Message ${row.event}` : null, row.subject.startsWith('withdrawal:') ? `Withdrawal ${row.subject.slice(11)}` : null, row.subject.startsWith('refund:') ? `Refund request ${row.subject.slice(7)}` : null, row.subject.startsWith('return:') ? `Return ${row.subject.slice(7)}` : null].filter(Boolean);

  const send = async (step: Step, said: string) => {
    if (busy) return;
    setBusy(true); setRefused('');
    try {
      await api.admin.actOnOpenMoney(row.subject, step);
      toast.success(said);
      setWriting(false); setNote('');
      onDone();
      setTimeout(() => heading.current?.focus(), 60);
    } catch (err) {
      const status = statusOf(err);
      setRefused(status && status < 500 && err instanceof Error && err.message ? err.message : 'We couldn’t tell if that was saved. This is how it stands now.');
      // Somebody was faster, or the answer was lost: the list as it is now. What was typed stays.
      if (!status || status >= 500 || status === 409) onStale();
    } finally { setBusy(false); }
  };
  const take = async () => {
    if (row.owner && !(await confirmStore.open({ title: `Take it from ${row.owner.name}?`, description: 'Talk to them first. They aren’t told by this page.', confirmLabel: 'Take it', cancelLabel: 'Not now' }))) return;
    await send({ action: 'take', from: row.owner?.id ?? null }, 'You have it.');
  };
  const close = async () => {
    if (!(await confirmStore.open({ title: 'Did you give it back at Stripe?', description: 'We look at Stripe’s own list first. If it’s there, our refund isn’t sent any more, and what is left of the payment is paid out as usual. This can’t be undone.', confirmLabel: 'Look and close it', cancelLabel: 'Not now' }))) return;
    setClosing(true);
    await send({ action: 'close' }, 'Closed. It’s with the resolved ones.');
    setClosing(false);
  };
  const ask = async () => {
    if (asking) return;
    setAsking(true); setBankFailed(false);
    try { setBank(await api.admin.askBankAboutMoney(row.subject)); } catch { setBank(null); setBankFailed(true); } finally { setAsking(false); }
  };

  return (
    <li className="rounded-xl border border-app-border bg-app-surface p-4" data-testid="admin-money" data-state={row.state} data-kind={row.kind}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 ref={heading} tabIndex={-1} className="min-w-0 break-words text-base font-semibold text-app-text outline-none">{row.amount_cents != null ? `${sum(row.amount_cents, row.currency)} · ` : row.charges?.length ? '' : 'Amount not known yet · '}{row.title}</h3>
        {row.since ? <p className={`text-sm font-semibold ${open ? 'text-app-warning' : 'text-app-text-secondary'}`}>Since {when(row.since)}</p> : null}
      </div>
      {row.cleared ? <p className="mt-1 text-sm font-semibold text-app-text" data-testid="admin-money-cleared">It has cleared up since. Write down how, and close it.</p> : row.next ? <p className="mt-1 break-words text-sm text-app-text">{row.next}</p> : null}
      {row.still ? <p className="mt-1 text-sm text-app-text" data-testid="admin-money-still">Our records still say the same.</p> : null}
      <dl className="mt-2 grid gap-x-6 gap-y-1 text-sm text-app-text sm:grid-cols-2">
        {row.sold ? <div><dt className="inline text-app-text-secondary">For: </dt><dd className="inline">{row.gig_id ? <Link href={`/app/gigs/${encodeURIComponent(row.gig_id)}`} className={LINK}>{row.sold}</Link> : row.sold}</dd></div> : null}
        {row.payer ? <div><dt className="inline text-app-text-secondary">Paid by: </dt><dd className="inline break-words">{row.payer}</dd></div> : null}
        {row.payee ? <div><dt className="inline text-app-text-secondary">{['withdrawal_unknown', 'account_gone'].includes(row.kind) ? 'Whose wallet: ' : row.kind === 'charge_unread' ? 'Whose account: ' : 'Goes to: '}</dt><dd className="inline break-words">{row.payee}</dd></div> : null}
        {open ? <div><dt className="inline text-app-text-secondary">Who has it: </dt><dd className="inline font-semibold" data-testid="admin-money-owner">{row.owner ? (row.owner.you ? 'You' : row.owner.name) : 'Nobody yet'}</dd></div> : null}
      </dl>
      {row.charges?.length ? (
        <ul className="mt-2 space-y-1 text-sm text-app-text" aria-label="Charges" data-testid="admin-money-charges">
          {row.charges.map((one) => (
            <li key={`${one.what}${one.id}`} className="break-words">
              {CHARGE[one.what] ?? 'Charge'}{one.cents != null ? `: ${sum(one.cents, one.currency ?? 'usd')}` : ''}, {when(one.at)}{one.settled ? ' · settled' : ''}
              <span className="block text-xs text-app-text-secondary">{[one.charge && `Charge ${one.charge}`, NUMBER[one.what] && `${NUMBER[one.what]} ${one.id}`, one.subscription && `Subscription ${one.subscription}`, one.customer && `Customer ${one.customer}`, `Account ${one.account}`].filter(Boolean).join(' · ')}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-app-text" aria-live="polite">
        {bank ? <p className="min-w-0 break-words" data-testid="admin-money-bank"><span className="text-app-text-secondary">{bank.known ? 'Stripe says: ' : ''}</span>{bank.text}{bank.until ? ` The hold ends ${when(bank.until)}.` : ''} <span className="text-app-text-secondary">Asked {when(bank.asked_at)}.</span></p> : null}
        {bankFailed ? <p className="text-app-text">We couldn’t ask Stripe. Please try again.</p> : null}
        <button type="button" disabled={asking} onClick={() => void ask()} className={`min-h-[44px] ${LINK} disabled:opacity-50`} data-testid="admin-money-ask">{asking ? 'Asking Stripe…' : bank ? 'Ask again' : 'What does Stripe say?'}</button>
      </div>
      <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-app-text-secondary">{numbers.map((one) => <span key={one} className="min-w-0 break-words">{one}</span>)}</p>
      {row.log.length ? <ul className="mt-3 space-y-1 border-t border-app-border-subtle pt-3 text-sm text-app-text" data-testid="admin-money-log">{row.log.map((one) => <li key={`${one.at}${one.did}`} className="break-words">{one.by} {DID[one.did] ?? one.did}{one.note ? `: “${one.note}”` : ''} <span className="text-app-text-secondary">{when(one.at)}</span></li>)}</ul> : null}
      {writing && (settles || row.can.includes('resolve')) ? (
        <form className="mt-3 space-y-3" data-testid="admin-money-form" onSubmit={(event: FormEvent) => { event.preventDefault(); if (note.trim().length >= 5) void send(settles ? { action: 'settle', note: note.trim() } : { action: 'resolve', note: note.trim(), kind: row.kind, charges: row.charges?.length ?? 0 }, 'Saved. It’s with the resolved ones.'); }}>
          <div>
            <label htmlFor={`${id}-note`} className="block text-sm font-semibold text-app-text">{settles ? 'How was it settled?' : 'How did it end?'}</label>
            <textarea id={`${id}-note`} rows={2} maxLength={500} value={note} onChange={(event) => { setNote(event.target.value); setRefused(''); }} className="mt-1.5 w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text" data-testid="admin-money-note" />
            <p className="mt-1 text-xs text-app-text-secondary">{settles ? 'If you still have to pay them outside Stripe, press this first, then pay. At Stripe, give it back first. Pay only for this return. Only admins read this. Our refund isn’t sent any more, and the return is over for the customer and the shop. This can’t be undone.' : row.kind === 'refund_refused' ? 'Only admins read this, and nobody is told. What happens to the money is said above.' : 'Only admins read this. No money moves and nobody is told.'}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy || note.trim().length < 5} className={MAIN} data-testid="admin-money-save">{busy ? 'Saving…' : settles ? 'It’s settled' : 'It’s resolved'}</button>
            <button type="button" disabled={busy} onClick={() => { setWriting(false); setRefused(''); }} className={QUIET}>Not now</button>
          </div>
        </form>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
          {row.can.includes('take') ? <button type="button" disabled={busy} onClick={() => void take()} className={row.owner ? BUTTON : MAIN} data-testid="admin-money-take">{row.owner ? `Take it from ${row.owner.name}` : 'Take it'}</button> : null}
          {row.can.includes('close') ? <button type="button" disabled={busy} onClick={() => void close()} className={BUTTON} data-testid="admin-money-close">{closing ? 'Looking at Stripe…' : 'I gave it back at Stripe'}</button> : null}
          {settles ? <button type="button" disabled={busy} onClick={() => { setRefused(''); setWriting(true); }} className={row.owner ? MAIN : BUTTON} data-testid="admin-money-settle">I settled it another way</button> : null}
          {row.can.includes('resolve') ? <button type="button" disabled={busy} onClick={() => { setRefused(''); setWriting(true); }} className={row.owner ? MAIN : BUTTON} data-testid="admin-money-resolve">It’s resolved</button> : null}
          {row.can.includes('reopen') ? <button type="button" disabled={busy} onClick={() => void send({ action: 'reopen' }, 'It’s open again, and you have it.')} className={BUTTON} data-testid="admin-money-reopen">Open it again</button> : null}
        </div>
      )}
      {refused ? <p role="alert" className="mt-2 text-sm text-red-600">{refused}</p> : null}
    </li>
  );
}

/** `only`: one of them, by its subject, also when it is resolved. */
export default function OpenMoney({ only }: { only: string | null }) {
  const [found, setFound] = useState<Found | null>(null);
  const [failed, setFailed] = useState('');
  const reads = useRef(0);
  const load = useCallback(async () => {
    const read = ++reads.current;
    setFailed('');
    try {
      const next = await api.admin.getOpenMoney(only);
      if (read === reads.current) setFound(next);
    } catch (err) {
      if (read !== reads.current) return;
      // Who may read it is said by the page, and a link to something that isn't there says so below. Anything else couldn't be read, also from a server
      // that doesn't have this list yet: an empty page would say that all is well.
      const status = statusOf(err);
      if (status === 403 || (status === 404 && only && (err as { code?: string }).code === 'NOT_FOUND')) setFound({ open: [], resolved: [], more: false });
      else setFailed(status === 404 || !(err instanceof Error && err.message) ? 'We couldn’t read these. Please try again.' : err.message);
    }
  }, [only]);
  useEffect(() => { setFound(null); void load(); }, [load]);
  const fees = found?.fees ?? [];
  const money = Boolean(found?.open.length || found?.resolved.length);
  if (!only && !failed && !money && !fees.length) return null;
  const rows = (list: Row[]) => <ul className="space-y-4">{list.map((row) => <OneAmount key={row.subject} row={row} onDone={() => void load()} onStale={() => void load()} />)}</ul>;
  return (
    <section aria-labelledby="open-money" className="space-y-4" data-testid="admin-open-money">
      <h2 id="open-money" className="pt-2 text-lg font-bold text-app-text">{fees.length ? 'Open money' : 'Money nobody could place'}</h2>
      {fees.length ? null : <p className="text-sm text-app-text-secondary">Nobody knows yet whose it is, or how it ended. Take one, ask Stripe, and write down how it ended. Nothing here charges a card or gives money back.</p>}
      {only ? <Link href={PATH} className="inline-block py-2 text-sm font-semibold text-violet-700 hover:underline">See everything</Link> : null}
      {failed ? <div role="alert" className="rounded-xl border border-app-border p-4 text-sm text-app-text">{failed} <button type="button" onClick={() => void load()} className={LINK}>Try again</button></div> : null}
      {!found && !failed ? <div role="status" aria-label="Loading" className="h-40 animate-pulse rounded-xl bg-app-surface-sunken motion-reduce:animate-none" /> : null}
      {only && found && !money && !fees.length ? <p className="text-sm text-app-text" data-testid="admin-money-none">This one isn’t on the list any more.</p> : null}
      <FeeQuestions rows={fees} onDone={() => void load()} />
      {fees.length && money ? <div><h3 className="pt-2 text-base font-bold text-app-text">Money nobody could place</h3><p className="mt-1 text-sm text-app-text-secondary">Nobody knows yet whose it is, or how it ended. Take one, ask Stripe, and write down how it ended. Nothing in this part moves money.</p></div> : null}
      {found?.open.length ? rows(found.open) : null}
      {found?.more ? <p className="text-sm text-app-text" data-testid="admin-money-more">There are more than fit here. They come up as these are resolved.</p> : null}
      {found?.resolved.length ? (only ? rows(found.resolved) : (
        <details className="rounded-xl border border-app-border p-4">
          <summary className="min-h-[24px] cursor-pointer text-sm font-semibold text-app-text" data-testid="admin-money-resolved">Resolved ({found.resolved.length})</summary>
          <div className="mt-4">{rows(found.resolved)}</div>
        </details>
      )) : null}
    </section>
  );
}
