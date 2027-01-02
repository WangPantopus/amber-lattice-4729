'use client';

// Payments that a cardholder disputed with their bank. The email to the admins opens one of them here. An admin reads what we
// have about the sale and sends it to the bank. Nothing is sent without that press, and a bank takes only one answer.

import { useCallback, useEffect, useRef, useState } from 'react';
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
  const [found, setFound] = useState<{ dispute: Dispute; preview: Preview | null } | null>(null);
  const [problem, setProblem] = useState('');
  const reads = useRef(0);

  const load = useCallback(async () => {
    const read = ++reads.current;
    setProblem('');
    try {
      if (one) {
        const next = await api.admin.getBankDispute(one);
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

  const owed = disputes?.filter((dispute) => dispute.owed_cents) ?? [];
  const open = disputes?.filter((dispute) => OPEN.includes(dispute.state)) ?? [];
  const over = disputes?.filter((dispute) => !OPEN.includes(dispute.state) && !dispute.owed_cents) ?? [];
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
              : one ? found && <OneDispute key={found.dispute.id} dispute={found.dispute} preview={found.preview} onRead={load} />
                : (
                  <>
                    {owed.length > 0 && (
                      <section>
                        <h2 className="mb-3 text-base font-semibold text-app-text">Won after a loss: needs a person</h2>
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
      {dispute.owed_cents ? <p className="mt-1 text-sm font-semibold text-app-warning" data-testid="admin-dispute-owed">We lost this first, and the bank took {formatCents(dispute.owed_cents)}. Now it gave that back to Pantopus. The helper or shop has not got their share back. A person has to do that.</p> : null}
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

function OneDispute({ dispute, preview, onRead }: { dispute: Dispute; preview: Preview | null; onRead: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const missing = dispute.missing ?? [];

  const send = async () => {
    if (busy || !preview) return;
    const sure = await confirmStore.open({ title: 'Send this to the bank?', description: 'The bank takes only one answer. You can’t change it or add to it later.', confirmLabel: 'Send it', cancelLabel: 'Not yet' });
    if (!sure) return;
    setBusy(true);
    setProblem('');
    try {
      const { already } = await api.admin.sendBankDispute(dispute.id, preview.version);
      toast.success(already ? 'It was sent already.' : 'Sent. The bank decides now.');
      await onRead();
    } catch (err) {
      const status = statusOf(err);
      setProblem(status ? errorText(err, 'That wasn’t finished. Press the button again: nothing is sent twice.') : 'We couldn’t tell if it was sent. Press the button again: nothing is sent twice.');
      // Changed, decided or sent meanwhile: what is on the page must be what is so now.
      if (status === 409) await onRead();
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
        {dispute.stop && <p className="mt-2 text-sm font-semibold text-app-text">{dispute.stop}</p>}
        <p className="mt-2 break-all text-xs text-app-text-secondary">{dispute.dispute_id ? `Dispute ${dispute.dispute_id} · ` : ''}{dispute.campaign ? 'Campaign' : 'Payment'} {dispute.id}</p>
      </div>
      {preview && missing.length > 0 && (
        <section className="rounded-xl border border-app-border bg-app-surface p-4">
          <h2 className="text-base font-semibold text-app-text">Missing or weak</h2>
          <p className="mt-1 text-sm text-app-text-secondary">Only you read this. It is not sent to the bank. If you have papers or photos that help, add them at Stripe before you send.</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-app-text" data-testid="admin-dispute-missing">{missing.map((line) => <li key={line}>{line}</li>)}</ul>
        </section>
      )}
      {preview && (
        <section className="rounded-xl border border-app-border bg-app-surface p-4">
          <h2 className="text-base font-semibold text-app-text">What the bank will read</h2>
          <dl className="mt-3 space-y-4" data-testid="admin-dispute-preview">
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
        <button type="button" disabled={busy} onClick={() => void send()} className="min-h-[44px] w-full rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:opacity-50 sm:w-auto">{busy ? 'Sending…' : 'Send this to the bank'}</button>
      )}
    </div>
  );
}
