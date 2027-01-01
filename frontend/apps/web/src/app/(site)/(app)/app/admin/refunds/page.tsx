'use client';

// Refunds that a customer's bank sent back (docs/product/autopilot-v2/14-ordering-contract.md, 8.1). The email to the admins
// opens one of them here. The team repays them at Stripe; what was made good another way is said here, with how. Nothing on
// this page moves money.

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, ShieldAlert } from 'lucide-react';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { formatCents } from '@/components/money/money';

type Refund = api.admin.ReturnedRefundRow;

const PATH = '/app/admin/refunds';
const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);
const statusOf = (err: unknown) => (err as { statusCode?: number } | null)?.statusCode;
const day = (at: string) => new Date(at).toLocaleString('en-US', { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const REPAID: Record<string, string> = { succeeded: 'repaid', pending: 'waiting for Stripe', requires_action: 'waiting for Stripe', failed: 'failed', canceled: 'canceled' };

export default function AdminRefundsPage() {
  const router = useRouter();
  const one = useSearchParams().get('refund');
  const [denied, setDenied] = useState(false);
  const [refunds, setRefunds] = useState<Refund[] | null>(null);
  const [problem, setProblem] = useState('');
  const reads = useRef(0);

  const load = useCallback(async () => {
    const read = ++reads.current;
    setProblem('');
    try {
      const found = await api.admin.getReturnedRefunds(one);
      if (read === reads.current) setRefunds(found.refunds);
    } catch (err) {
      if (read !== reads.current) return;
      if (statusOf(err) === 403) setDenied(true); else setProblem(errorText(err, 'We couldn’t read these refunds. Please try again.'));
    }
  }, [one]);
  useEffect(() => {
    if (!getAuthToken()) { router.push(`/login?redirectTo=${encodeURIComponent(`${PATH}${one ? `?refund=${one}` : ''}`)}`); return; }
    setRefunds(null);
    void load();
  }, [router, load, one]);

  return (
    <div className="min-h-screen bg-app-surface">
      <div className="flex items-center gap-3 border-b border-app-border bg-app-surface px-4 py-3">
        <button type="button" onClick={() => router.back()} className="rounded-lg p-1.5 transition hover:bg-app-hover" aria-label="Back"><ArrowLeft className="h-5 w-5 text-app-text" /></button>
        <h1 className="flex-1 text-xl font-bold text-app-text">Refunds the bank sent back</h1>
      </div>
      <div className="mx-auto max-w-3xl space-y-4 p-4 pb-40">
        {denied ? (
          <div className="flex flex-col items-center justify-center py-24 text-center" data-testid="admin-refunds-denied">
            <ShieldAlert className="mb-4 h-14 w-14 text-app-text-muted" />
            <p className="text-lg font-semibold text-app-text">Admins only</p>
            <p className="mt-1 text-sm text-app-text-secondary">You do not have admin access.</p>
            <Link href="/app" className="mt-4 rounded-lg border border-app-border px-4 py-2 text-sm font-medium text-app-text transition hover:bg-app-hover">Back to Pantopus</Link>
          </div>
        ) : (
          <>
            <p className="text-sm text-app-text-secondary">Stripe confirmed these refunds, and the customer’s bank returned the money to Pantopus. Repay them at Stripe. If one was made good another way, say how. Nothing here moves money.</p>
            {one && <Link href={PATH} className="inline-block py-2 text-sm font-semibold text-violet-700 hover:underline">See all of them</Link>}
            {/* A list already here stays, with whatever is being written on it. */}
            {problem ? (
              <div role="alert" className="rounded-xl border border-app-border p-4 text-sm text-app-text">
                {problem} <button type="button" onClick={() => void load()} className="font-semibold text-violet-700 hover:underline">Try again</button>
              </div>
            ) : null}
            {!refunds ? (problem ? null : <div role="status" aria-label="Loading refunds" className="h-40 animate-pulse rounded-xl bg-app-surface-sunken motion-reduce:animate-none" />)
              : refunds.length === 0 ? <p className="text-sm text-app-text" data-testid="admin-refunds-empty">{one ? 'This refund isn’t on the list.' : 'No bank has sent a refund back.'}</p>
                : <ul className="space-y-4">{refunds.map((refund) => <OneRefund key={refund.id} refund={refund} onChanged={(next) => setRefunds((was) => was && was.map((old) => (old.id === next.id ? next : old)))} onStale={() => void load()} />)}</ul>}
          </>
        )}
      </div>
    </div>
  );
}

function OneRefund({ refund, onChanged, onStale }: { refund: Refund; onChanged: (refund: Refund) => void; onStale: () => void }) {
  const id = useId();
  const [writing, setWriting] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);

  const save = async (settled: { settled: true; owed_cents: number; note: string } | { settled: false }) => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      const { refund: next } = await api.admin.settleReturnedRefund(refund.id, settled);
      onChanged(next);
      setWriting(false);
      setNote('');
      toast.success(settled.settled ? 'Saved. The customer’s order says so too.' : 'Undone. It is owed again.');
      setTimeout(() => heading.current?.focus(), 60);
    } catch (err) {
      const status = statusOf(err);
      setProblem(status && status < 500 ? errorText(err, 'That wasn’t saved. Please try again.') : 'We couldn’t tell if that was saved. This is how it stands now.');
      // Repaid meanwhile, or only the answer was lost: the list as it is now.
      if (!status || status >= 500 || status === 409) onStale();
    } finally {
      setBusy(false);
    }
  };
  const undo = async () => {
    if (await confirmStore.open({ title: 'It wasn’t settled after all?', description: `${refund.about} says again that the money is owed.`, confirmLabel: 'Undo', cancelLabel: 'Leave it' })) await save({ settled: false });
  };

  return (
    <li className="rounded-xl border border-app-border bg-app-surface p-4" data-testid={`admin-refund-${refund.owed_cents > 0 ? 'owed' : refund.settled ? 'settled' : 'done'}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 ref={heading} tabIndex={-1} className="text-base font-semibold text-app-text outline-none">{refund.about}</h2>
        <p className={`text-sm font-semibold ${refund.owed_cents > 0 ? 'text-app-warning' : 'text-app-text-secondary'}`}>
          {refund.owed_cents > 0 ? `${refund.owed_text} still owed` : refund.settled ? 'Settled another way' : refund.again > 0 ? 'Repaid, waiting for Stripe' : 'Repaid'}
        </p>
      </div>
      <p className="mt-1 text-sm text-app-text">{refund.cents_text} came back{refund.returned_at ? ` on ${day(refund.returned_at)}` : ''}.</p>
      {refund.settled && refund.owed_cents > 0 && <p className="mt-1 text-sm text-app-text">{formatCents(refund.settled_cents)} was settled another way.</p>}
      {refund.over > 0 && <p className="mt-1 text-sm font-semibold text-app-warning" data-testid="admin-refund-over">{formatCents(refund.over)} may have been paid twice. Check at Stripe.</p>}
      {refund.dispute && <p className="mt-1 text-sm font-semibold text-app-warning">There is a dispute about this payment: {refund.dispute.replace(/_/g, ' ')}.{refund.owed_cents > 0 ? ' Look at it before you repay.' : ''}</p>}
      {refund.repaid.length > 0 && <ul className="mt-1 text-sm text-app-text">{refund.repaid.map((part) => <li key={part.refund_id} className="break-all">{part.text} {REPAID[part.status] ?? part.status} <span className="text-app-text-secondary">({part.refund_id})</span></li>)}</ul>}
      <p className="mt-2 break-all text-xs text-app-text-secondary">Refund {refund.refund_id ?? 'without a Stripe number'} · Payment {refund.payment_id}</p>
      {refund.log.length > 0 && <ul className="mt-3 space-y-1 border-t border-app-border-subtle pt-3 text-sm text-app-text">{refund.log.map((step) => <li key={`${step.at}${step.did}`} className="break-words">{step.did === 'undone' ? 'Undone' : `${step.text ? `${step.text} settled` : 'Settled'} another way`} by {step.by}, {day(step.at)}{step.note ? `: “${step.note}”` : ''}</li>)}</ul>}
      {writing && refund.can_settle ? (
        <form className="mt-3" onSubmit={(event: FormEvent) => { event.preventDefault(); if (note.trim()) void save({ settled: true, owed_cents: refund.owed_cents, note: note.trim() }); }}>
          <label htmlFor={`${id}-note`} className="block text-sm font-semibold text-app-text">How was the {refund.owed_text} settled?</label>
          <textarea id={`${id}-note`} autoFocus rows={2} maxLength={500} value={note} onChange={(event) => { setNote(event.target.value); setProblem(''); }} placeholder="Paid by check" className="mt-1.5 w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text" />
          <p className="mt-1 text-xs text-app-text-secondary">Only admins read this. The customer’s order says “Settled another way”.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="submit" disabled={busy || !note.trim()} className="min-h-[44px] rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
            <button type="button" disabled={busy} onClick={() => { setWriting(false); setProblem(''); }} className="min-h-[44px] rounded-lg px-4 text-sm font-medium text-app-text-secondary transition hover:bg-app-hover disabled:opacity-50">Not now</button>
          </div>
        </form>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
          {refund.can_settle ? <button type="button" disabled={busy} onClick={() => setWriting(true)} className="min-h-[44px] rounded-lg border border-app-border px-4 text-sm font-semibold text-app-text transition hover:bg-app-hover">Settled another way</button> : null}
          {refund.settled ? <button type="button" disabled={busy} onClick={() => { void undo(); }} className="min-h-[44px] rounded-lg border border-app-border px-4 text-sm font-semibold text-app-text transition hover:bg-app-hover">{busy ? 'Saving…' : 'Undo'}</button> : null}
        </div>
      )}
      {problem && <p role="alert" className="mt-2 text-sm text-red-600">{problem}</p>}
    </li>
  );
}
