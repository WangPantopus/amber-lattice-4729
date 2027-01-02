'use client';

// Payments that a cardholder disputed with their bank. The email to the admins opens one of them here. An admin reads what we
// have about the sale and sends it to the bank. Nothing is sent without that press, and a bank takes only one answer.

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, ChevronRight, ShieldAlert } from 'lucide-react';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { formatCents } from '@/components/money/money';

type Dispute = api.admin.BankDisputeRow;
type Preview = api.admin.BankDisputePreview;
type Credit = api.admin.BankDisputeCredit;

const PATH = '/app/admin/disputes';
const HOUR = 60 * 60 * 1000;
const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);
const statusOf = (err: unknown) => (err as { statusCode?: number } | null)?.statusCode;
const when = (at: string) => new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
const OPEN = ['answer', 'sending', 'late', 'sent'];
const STATE: Record<Dispute['state'], string> = {
  answer: 'Needs an answer', sending: 'Not sure if it was sent', late: 'Deadline passed', sent: 'The bank is deciding', won: 'Won', lost: 'Lost', closed: 'Closed, no money taken',
};

/** "2 days and 3 hours left": how long the bank still waits. */
function left(deadline: string) {
  const hours = Math.floor((new Date(deadline).getTime() - Date.now()) / HOUR);
  if (hours < 1) return 'less than an hour left';
  const days = Math.floor(hours / 24);
  const some = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  return `${days ? some(days, 'day') : ''}${days && days < 4 && hours % 24 ? ' and ' : ''}${!days || (days < 4 && hours % 24) ? some(hours % 24, 'hour') : ''} left`;
}
const isSoon = (dispute: Dispute) => dispute.state === 'late' || (['answer', 'sending'].includes(dispute.state) && Boolean(dispute.deadline) && new Date(dispute.deadline as string).getTime() - Date.now() < 48 * HOUR);

export default function AdminDisputesPage() {
  const router = useRouter();
  const one = useSearchParams().get('dispute');
  const [denied, setDenied] = useState(false);
  const [disputes, setDisputes] = useState<Dispute[] | null>(null);
  const [found, setFound] = useState<{ dispute: Dispute; preview: Preview | null; credits?: Credit[] | null } | null>(null);
  const [problem, setProblem] = useState('');
  const reads = useRef(0);

  const load = useCallback(async (picked: string[] = []) => {
    const read = ++reads.current;
    setProblem('');
    try {
      if (one) {
        const next = picked.length ? await api.admin.previewBankDispute(one, picked) : await api.admin.getBankDispute(one);
        if (read === reads.current) setFound(next);
      } else {
        const next = await api.admin.getBankDisputes();
        if (read === reads.current) setDisputes(next.disputes);
      }
    } catch (err) {
      if (read !== reads.current) return;
      if (statusOf(err) === 403) setDenied(true); else setProblem(errorText(err, 'We couldn’t read this. Please try again.'));
    }
  }, [one]);
  useEffect(() => {
    if (!getAuthToken()) { router.push(`/login?redirectTo=${encodeURIComponent(`${PATH}${one ? `?dispute=${one}` : ''}`)}`); return; }
    setFound(null);
    void load();
  }, [router, load, one]);

  const needs = (dispute: Dispute) => Boolean(dispute.owed_cents) || (dispute.stuck && !OPEN.includes(dispute.state));
  const owed = disputes?.filter(needs) ?? [];
  const open = disputes?.filter((dispute) => OPEN.includes(dispute.state)) ?? [];
  const over = disputes?.filter((dispute) => !OPEN.includes(dispute.state) && !needs(dispute)) ?? [];
  const ready = one ? found : disputes;

  return (
    <div className="min-h-screen bg-app-surface">
      <div className="flex items-center gap-3 border-b border-app-border bg-app-surface px-4 py-3">
        <button type="button" onClick={() => router.back()} className="flex h-11 w-11 items-center justify-center rounded-lg transition hover:bg-app-hover" aria-label="Back"><ArrowLeft className="h-5 w-5 text-app-text" /></button>
        <h1 className="flex-1 text-xl font-bold text-app-text">Bank disputes</h1>
      </div>
      <div className="mx-auto max-w-3xl space-y-4 p-4 pb-40">
        {denied ? (
          <div className="flex flex-col items-center justify-center py-24 text-center" data-testid="admin-disputes-denied">
            <ShieldAlert className="mb-4 h-14 w-14 text-app-text-muted" />
            <p className="text-lg font-semibold text-app-text">Admins only</p>
            <p className="mt-1 text-sm text-app-text-secondary">You do not have admin access.</p>
            <Link href="/app" className="mt-4 rounded-lg border border-app-border px-4 py-2 text-sm font-medium text-app-text transition hover:bg-app-hover">Back to Pantopus</Link>
          </div>
        ) : (
          <>
            {one ? <Link href={PATH} className="inline-block py-2 text-sm font-semibold text-violet-700 hover:underline">See all of them</Link>
              : <p className="text-sm text-app-text-secondary">A customer asked their bank to take a payment back. Read what we have about the sale, and send it to the bank before the deadline. Pantopus sends nothing by itself.</p>}
            {problem ? (
              <div role="alert" className="rounded-xl border border-app-border p-4 text-sm text-app-text">
                {problem} <button type="button" onClick={() => void load()} className="font-semibold text-violet-700 hover:underline">Try again</button>
              </div>
            ) : null}
            {!ready ? (problem ? null : <div role="status" aria-label="Loading disputes" className="h-40 animate-pulse rounded-xl bg-app-surface-sunken motion-reduce:animate-none" />)
              : one ? found && <OneDispute key={`${found.dispute.id}${found.dispute.dispute_id}`} dispute={found.dispute} preview={found.preview} credits={found.credits ?? []} onRead={load} />
                : (
                  <>
                    {owed.length > 0 && (
                      <section>
                        <h2 className="mb-3 text-base font-semibold text-app-text">Needs a person</h2>
                        <ul className="space-y-4">{owed.map((dispute) => <Row key={dispute.id} dispute={dispute} />)}</ul>
                      </section>
                    )}
                    {open.length === 0 && <p className="text-sm text-app-text" data-testid="admin-disputes-empty">No dispute is open.</p>}
                    {open.length > 0 && <ul className="space-y-4">{open.map((dispute) => <Row key={dispute.id} dispute={dispute} />)}</ul>}
                    {over.length > 0 && (
                      <section>
                        <h2 className="mb-3 mt-8 text-base font-semibold text-app-text">Decided lately</h2>
                        <ul className="space-y-4">{over.map((dispute) => <Row key={dispute.id} dispute={dispute} />)}</ul>
                      </section>
                    )}
                  </>
                )}
          </>
        )}
      </div>
    </div>
  );
}

function Summary({ dispute, title }: { dispute: Dispute; title: 'h2' | 'h3' }) {
  const Title = title;
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <Title className="text-base font-semibold text-app-text">{dispute.kind}{dispute.amount_cents != null ? `, ${formatCents(dispute.amount_cents)}` : ''}</Title>
        <p className={`text-sm font-semibold ${isSoon(dispute) ? 'text-app-warning' : 'text-app-text-secondary'}`}>{STATE[dispute.state]}</p>
      </div>
      {dispute.reason_text && <p className="mt-1 text-sm text-app-text">{dispute.reason_text}.</p>}
      {['answer', 'sending'].includes(dispute.state) && (
        <p className={`mt-1 text-sm ${isSoon(dispute) ? 'font-semibold text-app-warning' : 'text-app-text'}`}>{dispute.deadline ? `Answer before ${when(dispute.deadline)}: ${left(dispute.deadline)}.` : 'We don’t know the deadline yet. Look at Stripe.'}</p>
      )}
      {dispute.state === 'late' && dispute.deadline && <p className="mt-1 text-sm text-app-text">The deadline was {when(dispute.deadline)}.</p>}
      {dispute.state === 'sent' && dispute.sent_at && <p className="mt-1 text-sm text-app-text">We answered on {when(dispute.sent_at)}.</p>}
      {dispute.owed_cents ? <p className="mt-1 text-sm font-semibold text-app-warning" data-testid="admin-dispute-owed">We lost a dispute first and won it later. {dispute.campaign ? 'The campaign stays stopped. The business must get' : 'The helper or shop must get'} {formatCents(dispute.owed_cents)} back. A person has to do that.</p> : null}
      {dispute.on_way_cents ? <p className="mt-1 text-sm text-app-text" data-testid="admin-dispute-on-way">A refund of {formatCents(dispute.on_way_cents)} to the business is on its way. If it does not arrive, we ask for it here.</p> : null}
      {dispute.stuck && <p className="mt-1 text-sm font-semibold text-app-warning" data-testid="admin-dispute-stuck">This needs a person: our books and the bank do not agree.</p>}
      {dispute.others.map((other) => (
        <p key={other.dispute_id} className="mt-1 text-sm text-app-text" data-testid="admin-dispute-other">
          This payment has another dispute, {formatCents(other.amount_cents)}: {STATE[other.state]}.{['answer', 'sending'].includes(other.state) ? ` ${other.deadline ? `Answer before ${when(other.deadline)}. ` : ''}It opens here once this one is answered.` : ''}
        </p>
      ))}
      {dispute.closed_at && <p className="mt-1 text-sm text-app-text">Decided on {when(dispute.closed_at)}.</p>}
    </>
  );
}

function Row({ dispute }: { dispute: Dispute }) {
  const missing = dispute.missing ?? [];
  return (
    <li data-testid={`admin-dispute-${dispute.state}`}>
      <Link href={`${PATH}?dispute=${dispute.id}`} className="flex items-center gap-3 rounded-xl border border-app-border bg-app-surface p-4 transition hover:bg-app-hover">
        <div className="min-w-0 flex-1">
          <Summary dispute={dispute} title="h3" />
          {missing.length > 0 && <p className="mt-2 text-sm text-app-text-secondary">Missing or weak: {missing[0]}{missing.length > 1 ? ` And ${missing.length - 1} more.` : ''}</p>}
        </div>
        <ChevronRight className="h-5 w-5 shrink-0 text-app-text-muted" aria-hidden />
      </Link>
    </li>
  );
}

const PARTS: [keyof Preview['evidence'], string][] = [
  ['product_description', 'What was sold'], ['service_date', 'Day of the sale'], ['customer_name', 'Customer'], ['customer_email_address', 'Customer’s email'],
  ['cancellation_policy_disclosure', 'Terms'], ['uncategorized_text', 'What happened'],
];

/** How the payee got their money back: a line in their wallet, or another way. It only writes that down. */
function GiveBack({ dispute, credits, onRead }: { dispute: Dispute; credits: Credit[]; onRead: () => Promise<void> }) {
  const id = useId();
  const owed = dispute.owed_cents ?? 0;
  const who = dispute.campaign ? 'the business' : 'the helper or shop';
  const [how, setHow] = useState(credits[0]?.id ?? 'outside');
  const [amount, setAmount] = useState((owed / 100).toFixed(2));
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const typed = /^\d{1,7}(\.\d{1,2})?$/.test(amount.trim()) ? Math.round(Number(amount) * 100) : 0;
  const line = credits.find((one) => one.id === how);
  const cents = line ? line.cents : typed;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!cents) { setProblem('Say how much they got.'); return; }
    if (!line && reference.trim().length < 3) { setProblem('Say how they got it, with its number.'); return; }
    if (cents > owed) { setProblem(`That is more than is owed. ${formatCents(owed)} is owed.`); return; }
    const sure = await confirmStore.open({ title: `Did ${who} get ${formatCents(cents)}?`, description: `This moves no money. ${dispute.campaign ? 'The business reads it on its campaign.' : cents < owed ? 'They hear of it once they have all of it.' : 'They read that they have it back.'} You can’t undo it here.`, confirmLabel: 'Yes, they have it', cancelLabel: 'Not yet' });
    if (!sure) return;
    setBusy(true);
    setProblem('');
    try {
      const { left_cents: left } = await api.admin.giveBackBankDispute(dispute.id, line ? { how: 'wallet', reference: line.id, left_cents: owed } : { how: 'outside', reference: reference.trim(), cents, left_cents: owed });
      toast.success(left ? `Saved. ${formatCents(left)} is still owed.` : 'Saved. Nothing is owed anymore.');
      await onRead();
    } catch (err) {
      const status = statusOf(err);
      setProblem(status ? errorText(err, 'That wasn’t saved. Please try again.') : 'We couldn’t tell if that was saved. Press the button again: nothing is counted twice.');
      if (status === 409) await onRead();
    } finally {
      setBusy(false);
    }
  };

  const option = 'flex min-h-[44px] cursor-pointer items-center gap-3 text-sm text-app-text';
  return (
    <form onSubmit={(event) => void save(event)} noValidate className="rounded-xl border border-app-border bg-app-surface p-4" data-testid="admin-dispute-give-back">
      <h2 className="text-base font-semibold text-app-text">How did they get it back?</h2>
      <p className="mt-1 text-sm text-app-text-secondary">First give {who} the money. Then write it down here. This page moves no money.</p>
      {credits.length > 0 && (
        <fieldset className="mt-2">
          <legend className="sr-only">How they got it</legend>
          {credits.map((one) => (
            <label key={one.id} className={option}>
              <input type="radio" name={`${id}-how`} checked={how === one.id} onChange={() => { setHow(one.id); setProblem(''); }} className="h-4 w-4 shrink-0" />
              <span className="min-w-0 break-words">In their wallet: {formatCents(one.cents)}, {when(one.at)}{one.about ? `, “${one.about}”` : ''}</span>
            </label>
          ))}
          <label className={option}>
            <input type="radio" name={`${id}-how`} checked={how === 'outside'} onChange={() => { setHow('outside'); setProblem(''); }} className="h-4 w-4 shrink-0" />
            <span>Another way</span>
          </label>
        </fieldset>
      )}
      {!line && (
        <div className="mt-3 grid gap-3 sm:grid-cols-[10rem_1fr]">
          <div>
            <label htmlFor={`${id}-amount`} className="block text-sm font-semibold text-app-text">How much</label>
            <input id={`${id}-amount`} inputMode="decimal" autoComplete="off" value={amount} onChange={(event) => { setAmount(event.target.value); setProblem(''); }} className="mt-1.5 min-h-[44px] w-full rounded-lg border border-app-border bg-app-surface px-3 text-base text-app-text" />
          </div>
          <div>
            <label htmlFor={`${id}-reference`} className="block text-sm font-semibold text-app-text">How, and its number</label>
            <input id={`${id}-reference`} maxLength={200} autoComplete="off" value={reference} onChange={(event) => { setReference(event.target.value); setProblem(''); }} placeholder={dispute.campaign ? 'Refund at Stripe, re_…' : 'Transfer at Stripe, tr_…'} className="mt-1.5 min-h-[44px] w-full rounded-lg border border-app-border bg-app-surface px-3 text-base text-app-text" />
          </div>
        </div>
      )}
      {problem && <p role="alert" className="mt-3 text-sm text-red-600">{problem}</p>}
      <button type="submit" disabled={busy} className="mt-3 min-h-[44px] w-full rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:opacity-50 sm:w-auto">{busy ? 'Saving…' : 'They have it back'}</button>
    </form>
  );
}

/** What people wrote. It stays out of the answer until the admin picks it, one by one. */
function LeftOut({ preview, onPick, disabled }: { preview: Preview; onPick: (picked: string[]) => void; disabled: boolean }) {
  const [picked, setPicked] = useState(preview.picked);
  // What was sent for last stands until the page has it, so that two quick presses both count.
  const pick = (id: string) => {
    const next = picked.includes(id) ? picked.filter((other) => other !== id) : [...picked, id];
    setPicked(next);
    onPick(next);
  };
  const notes = preview.extra.filter((one) => !one.id.startsWith('message:'));
  const messages = preview.extra.filter((one) => one.id.startsWith('message:'));
  const line = (one: Preview['extra'][number]) => (
    <li key={one.id}>
      <label className="flex min-h-[44px] cursor-pointer items-start gap-3 py-2 text-sm text-app-text">
        <input type="checkbox" checked={picked.includes(one.id)} disabled={disabled} onChange={() => pick(one.id)} className="mt-0.5 h-5 w-5 shrink-0" />
        <span className="min-w-0 break-words">{one.id.startsWith('message:') ? null : <span className="block font-semibold">{one.about}</span>}{one.text}</span>
      </label>
    </li>
  );
  return (
    <section className="rounded-xl border border-app-border bg-app-surface p-4" data-testid="admin-dispute-left-out">
      <h2 className="text-base font-semibold text-app-text">What people wrote: not sent</h2>
      <p className="mt-1 text-sm text-app-text-secondary">None of this goes to the bank until you pick it. Pick only what helps to answer. Leave out keys, door codes, health, family and other people.</p>
      {notes.length > 0 && <ul className="mt-2 divide-y divide-app-border">{notes.map(line)}</ul>}
      {messages.length > 0 && (
        <details className="mt-2">
          <summary className="flex min-h-[44px] cursor-pointer items-center text-sm font-semibold text-violet-700">Messages between the two: {messages.length}{picked.some((id) => id.startsWith('message:')) ? `, ${picked.filter((id) => id.startsWith('message:')).length} picked` : ''}</summary>
          <ul className="divide-y divide-app-border">{messages.map(line)}</ul>
        </details>
      )}
    </section>
  );
}

function OneDispute({ dispute, preview, credits, onRead }: { dispute: Dispute; preview: Preview | null; credits: Credit[]; onRead: (picked?: string[]) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState(0);
  const [problem, setProblem] = useState('');
  // The page shows what the bank will read only while it is for the picks on the page.
  const [picked, setPicked] = useState(preview?.picked ?? []);
  const fits = preview != null && asked === 0 && picked.length === preview.picked.length && picked.every((id) => preview.picked.includes(id));
  const pick = (next: string[]) => {
    setPicked(next);
    setProblem('');
    setAsked((n) => n + 1);
    void onRead(next).finally(() => setAsked((n) => n - 1));
  };
  const missing = dispute.missing ?? [];

  const send = async () => {
    if (busy || !preview || !fits) return;
    // With two disputes of one payment the other one opens here right after: which one this is has to be clear.
    const next = dispute.others.some((other) => other.state === 'answer');
    const sure = await confirmStore.open({ title: next && dispute.amount_cents != null ? `Send this to the bank about the ${formatCents(dispute.amount_cents)}?` : 'Send this to the bank?', description: 'The bank takes only one answer. You can’t change it or add to it later.', confirmLabel: 'Send it', cancelLabel: 'Not yet' });
    if (!sure) return;
    setBusy(true);
    setProblem('');
    try {
      const { already } = await api.admin.sendBankDispute(dispute.id, preview.version, preview.picked);
      toast.success(already ? 'It was sent already.' : next ? 'Sent. The other dispute of this payment is open here now.' : 'Sent. The bank decides now.');
      await onRead();
      if (next) window.scrollTo({ top: 0 });
    } catch (err) {
      const status = statusOf(err);
      setProblem(status ? errorText(err, 'That wasn’t finished. Press the button again: nothing is sent twice.') : 'We couldn’t tell if it was sent. Press the button again: nothing is sent twice.');
      // Changed, decided or sent meanwhile: what is on the page must be what is so now.
      if (status === 409) await onRead(picked);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-app-border bg-app-surface p-4" data-testid={`admin-dispute-one-${dispute.state}`}>
        <Summary dispute={dispute} title="h2" />
        {dispute.inquiry && OPEN.includes(dispute.state) && <p className="mt-1 text-sm text-app-text">The bank only asks for now. It has not taken the money. A good answer can stop a dispute.</p>}
        {dispute.paid_cents != null && dispute.amount_cents != null && dispute.paid_cents !== dispute.amount_cents && <p className="mt-1 text-sm text-app-text">The customer paid {formatCents(dispute.paid_cents)} in all.</p>}
        {dispute.stop && !dispute.owed_cents && <p className="mt-2 text-sm font-semibold text-app-text">{dispute.stop}</p>}
        {dispute.given_back.length > 0 && (
          <ul className="mt-2 space-y-1 text-sm text-app-text" data-testid="admin-dispute-given">
            {dispute.given_back.map((one) => <li key={`${one.how}${one.reference}`} className="break-words">{formatCents(one.cents)} was given back {one.how === 'wallet' ? 'in their wallet' : `another way (${one.reference})`}. {one.by} wrote it down on {when(one.at)}.</li>)}
          </ul>
        )}
        <p className="mt-2 break-all text-xs text-app-text-secondary">{dispute.dispute_id ? `Dispute ${dispute.dispute_id} · ` : ''}{dispute.campaign ? 'Campaign' : 'Payment'} {dispute.id}</p>
      </div>
      {dispute.owed_cents ? <GiveBack key={dispute.owed_cents} dispute={dispute} credits={credits} onRead={onRead} /> : null}
      {preview && missing.length > 0 && (
        <section className="rounded-xl border border-app-border bg-app-surface p-4">
          <h2 className="text-base font-semibold text-app-text">Missing or weak</h2>
          <p className="mt-1 text-sm text-app-text-secondary">Only you read this. It is not sent to the bank. If you have papers or photos that help, add them at Stripe before you send.</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-app-text" data-testid="admin-dispute-missing">{missing.map((line) => <li key={line}>{line}</li>)}</ul>
        </section>
      )}
      {preview && preview.extra.length > 0 && <LeftOut preview={preview} onPick={pick} disabled={busy} />}
      {preview && (
        <section className="rounded-xl border border-app-border bg-app-surface p-4">
          <h2 className="text-base font-semibold text-app-text">What the bank will read</h2>
          <dl className={`mt-3 space-y-4 ${fits ? '' : 'opacity-50'}`} aria-busy={!fits} data-testid="admin-dispute-preview">
            {PARTS.filter(([key]) => preview.evidence[key]).map(([key, name]) => (
              <div key={key}>
                <dt className="text-sm font-semibold text-app-text">{name}</dt>
                <dd className="mt-1 whitespace-pre-wrap break-words text-sm text-app-text">{preview.evidence[key]}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {problem && <p role="alert" className="text-sm text-red-600">{problem}</p>}
      {preview && !dispute.stop && (
        <button type="button" disabled={busy || !fits} onClick={() => void send()} className="min-h-[44px] w-full rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:opacity-50 sm:w-auto">{busy ? 'Sending…' : 'Send this to the bank'}</button>
      )}
    </div>
  );
}
