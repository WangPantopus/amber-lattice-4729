'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { businessMoney } from '@pantopus/api';
import QuoteLines from '@/components/money/QuoteLines';
import { apiError, formatCents, parseDollars, requestId } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import FeeQuestionCard from './FeeQuestionCard';
import SidePanel from './SidePanel';

const PAYOUT_TONE: Record<string, string> = {
  paid_out: 'bg-green-100 text-green-700', on_its_way: 'bg-blue-100 text-blue-700', disputed: 'bg-amber-100 text-amber-800', refunded: 'bg-gray-100 text-gray-600',
};

/**
 * One payment as the business sees it (the server's lines: subtotal, tax, tip, Pantopus's fee, the card fee, yours),
 * its payout, and the refund: all or part until it is paid out, a part leaving the tip. One request id per refund, kept
 * for its retries, so a retry never refunds twice.
 */
export default function PaymentPanel({ businessId, paymentId, canRefund, onClose, onChanged }: {
  businessId: string;
  paymentId: string | null;
  canRefund: boolean;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [payment, setPayment] = useState<businessMoney.PaymentDetail | null>(null);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'full' | 'part'>('full');
  const [amountText, setAmountText] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const pending = useRef<{ draft: string; id: string } | null>(null);

  useEffect(() => {
    if (!paymentId) return;
    setPayment(null); setError(''); setMessage(''); setMode('full'); setAmountText(''); setNote(''); pending.current = null;
    businessMoney.getPayment(businessId, paymentId).then((r) => setPayment(r.payment)).catch((e) => setError(apiError(e).message));
  }, [businessId, paymentId]);

  const refundable = payment?.refundable;
  // Full or Part, whichever the server allows now (after a refund or a reload the other may have closed).
  useEffect(() => {
    if (!refundable) return;
    if (mode === 'full' && !refundable.full_allowed && refundable.can_partial) setMode('part');
    if (mode === 'part' && !refundable.can_partial && refundable.full_allowed) setMode('full');
  }, [refundable, mode]);
  const partCents = mode === 'part' ? parseDollars(amountText) : null;
  const partOk = mode === 'full' ? Boolean(refundable?.full_allowed)
    : partCents !== null && partCents >= 50 && partCents <= (refundable?.max_partial_cents || 0);

  const refund = async () => {
    if (!payment || !refundable || !partOk) return;
    const body = { amount_cents: mode === 'full' ? null : partCents, note: note.trim() || null };
    const draft = JSON.stringify(body);
    if (pending.current?.draft !== draft) pending.current = { draft, id: requestId() };
    setBusy(true); setMessage('');
    try {
      const r = await businessMoney.refundPayment(businessId, payment.id, {
        ...body, client_request_id: pending.current.id, expected_refunded_cents: payment.refunded_cents,
      });
      pending.current = null;
      setPayment(r.payment);
      setAmountText(''); setNote('');
      toast.success('Refund sent. The customer\'s bank can take a few days.');
      onChanged?.();
    } catch (e) {
      const problem = apiError(e);
      setMessage(problem.message);
      // A refusal (4xx) means nothing was refunded: a new tap is a new refund. A server or network failure may have
      // refunded already, so the next tap repeats this same request (the server answers it once), as does one still
      // going through.
      const refused = typeof problem.status === 'number' && problem.status >= 400 && problem.status < 500;
      if (refused && problem.code !== 'refund_pending') pending.current = null;
      // Show what is true now: what was refunded and what can still be.
      businessMoney.getPayment(businessId, payment.id).then((r) => setPayment(r.payment)).catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SidePanel open={Boolean(paymentId)} title={payment ? `${payment.kind_text} · ${payment.customer.name}` : 'Payment'} onClose={onClose}>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {!payment && !error && <p className="text-sm text-app-text-secondary">Loading…</p>}
      {payment && (
        <div className="space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-2xl font-bold tabular-nums text-app-text">{payment.paid_text}</p>
              <p className="text-xs text-app-text-secondary">{new Date(payment.captured_at).toLocaleString()} · {payment.method_text} · {payment.brought_by === 'pantopus' ? 'Brought by Pantopus' : 'Your customer'}</p>
            </div>
            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${PAYOUT_TONE[payment.payout] || ''}`}>
              {{ paid_out: 'Paid out', on_its_way: 'On its way', disputed: 'Disputed', refunded: 'Refunded' }[payment.payout]}
            </span>
          </div>
          <QuoteLines lines={payment.lines} />
          {payment.fee_question && <FeeQuestionCard key={payment.id} businessId={businessId} paymentId={payment.id} fee={payment.fee_question} onPayment={(next) => { setPayment(next); onChanged?.(); }} />}
          <p className="text-sm text-app-text-secondary">{payment.payout_text}</p>

          {canRefund && refundable && (
            <section className="space-y-3 rounded-xl border border-app-border p-4">
              <h4 className="text-sm font-semibold text-app-text">Refund</h4>
              {!refundable.can_refund ? (
                <div className="space-y-1 text-sm text-app-text-secondary">
                  <p>{refundable.closed_text}</p>
                  {refundable.closed_reason === 'refund_window_closed' && (
                    <Link href="/contact" className="font-medium text-violet-600 hover:underline">Contact Pantopus support</Link>
                  )}
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="How much to refund">
                    {(['full', 'part'] as const).map((m) => (
                      <button key={m} type="button" role="radio" aria-checked={mode === m} disabled={(m === 'full' && !refundable.full_allowed) || (m === 'part' && !refundable.can_partial)}
                        onClick={() => setMode(m)}
                        className={`h-10 rounded-lg border text-sm font-semibold disabled:opacity-40 ${mode === m ? 'border-violet-600 bg-violet-50 text-violet-700' : 'border-app-border text-app-text'}`}>
                        {m === 'full' ? `All ${formatCents(refundable.left_cents)}` : 'Part'}
                      </button>
                    ))}
                  </div>
                  {mode === 'part' && (
                    <div>
                      <label htmlFor="refund-amount" className="mb-1 block text-xs text-app-text-secondary">Amount (up to {formatCents(refundable.max_partial_cents)})</label>
                      <input id="refund-amount" inputMode="decimal" placeholder="$0.00" value={amountText} onChange={(e) => setAmountText(e.target.value)}
                        className="h-10 w-full rounded-lg border border-app-border bg-app-surface px-3 text-sm text-app-text" />
                    </div>
                  )}
                  {refundable.package && (
                    <p className="text-xs text-app-text-secondary">
                      {refundable.package.used} of {refundable.package.total} sessions used. A refund takes back the unused sessions it pays for.
                    </p>
                  )}
                  {payment.tip_note && <p className="text-xs text-app-text-secondary">{payment.tip_note}</p>}
                  <input aria-label="Note (optional)" placeholder="Note (optional, for your records)" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)}
                    className="h-10 w-full rounded-lg border border-app-border bg-app-surface px-3 text-sm text-app-text" />
                  {message && <p role="alert" className="text-sm text-red-600">{message}</p>}
                  <button type="button" disabled={busy || !partOk} onClick={() => void refund()}
                    className="h-11 w-full rounded-lg bg-red-600 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50">
                    {busy ? 'Refunding…' : mode === 'full' ? `Refund ${formatCents(refundable.left_cents)}` : partCents ? `Refund ${formatCents(partCents)}` : 'Refund'}
                  </button>
                </>
              )}
            </section>
          )}
        </div>
      )}
    </SidePanel>
  );
}
