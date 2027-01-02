'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import * as api from '@pantopus/api';
import PaymentBreakdown from '@/components/payments/PaymentBreakdown';
import ErrorState from '@/components/ui/ErrorState';
import GigPaymentRefundPanel from '@/components/payments/GigPaymentRefundPanel';
import AssignedGigAuthorization from '@/components/payments/AssignedGigAuthorization';
import GigBidCheckout from './GigBidCheckout';
import type { Payment } from '@pantopus/types';

interface PaymentSectionProps {
  gigId: string;
  gigPrice: number;
  isOwner: boolean;
  isWorker: boolean;
  paymentStatusFromGig: string;
  gigStatus?: string;
  actorId?: string;
  onChanged?: () => void;
  /** Whether the payer's bank has sent a refund of it back: "Refunded" isn't the whole of it then. */
  onRefundReturned?: (returned: boolean) => void;
  /** What is said about money that isn't held. A page that takes it shows it under the task's state on a phone, where this section stands far down. */
  onHoldNote?: (note: string | null) => void;
}

/** What both people read about money that isn't held. */
export function HoldNote({ note, className = '' }: { note: string; className?: string }) {
  return <p className={`rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 ${className}`}>{note}</p>;
}

export default function PaymentSection(props: PaymentSectionProps) {
  return <ScopedPaymentSection key={`${props.actorId ?? ''}:${props.gigId}`} {...props} />;
}

function ScopedPaymentSection({ gigId, isOwner, isWorker, paymentStatusFromGig, gigStatus, actorId, onChanged, onRefundReturned, onHoldNote }: PaymentSectionProps) {
  const search = useSearchParams();
  const paymentReturn = search.get('payment');
  const [gigPayment, setGigPayment] = useState<Payment | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    setError(false);
    setLoading(false);
    // What is shown stays while it is read again: a card form that is open must not close when the hold changes.
    if (!actorId || !(isOwner || isWorker)) setGigPayment(null);
    else {
      setLoading(true);
      void api.payments.getPaymentForGig(gigId).then((result) => {
        if (active) setGigPayment(result.payment || null);
      }).catch(() => { if (active) setError(true); })
        .finally(() => { if (active) setLoading(false); });
    }
    return () => { active = false; };
  }, [gigId, actorId, isOwner, isWorker, paymentStatusFromGig, paymentReturn, refresh]);

  // Before the start an amount that was never held; for work under way a hold that ends soon or is gone.
  const toHold = Boolean(gigPayment?.hold_again) || (gigStatus === 'assigned'
    && ['authorization_failed', 'authorize_pending', 'ready_to_authorize'].includes(gigPayment?.payment_status ?? ''));
  const returned = Boolean(gigPayment?.refund_note);
  // A Need now task's money that isn't held: the words change at that minute, and again once the task has been called off.
  const ends = gigPayment?.hold_ends_at;
  useEffect(() => {
    if (!ends) return undefined;
    const left = Date.parse(ends) - Date.now();
    const timer = setTimeout(() => { setRefresh((value) => value + 1); if (left <= 0) onChanged?.(); }, left > 0 ? left + 1000 : 65_000);
    return () => clearTimeout(timer);
  }, [ends, gigPayment, onChanged]);
  useEffect(() => { onRefundReturned?.(returned); }, [returned, onRefundReturned]);
  const holdNote = (actorId && (isOwner || isWorker) && gigPayment?.hold_note) || null;
  useEffect(() => { onHoldNote?.(holdNote); }, [holdNote, onHoldNote]);

  return (
    <>
      {actorId && isOwner && <GigBidCheckout gigId={gigId} actorId={actorId} onAccepted={() => {
        setRefresh((value) => value + 1);
        onChanged?.();
      }} />}
      {actorId && (isOwner || isWorker) && loading && !gigPayment && (
        <p className="text-sm text-app-text-secondary text-center py-4">Loading payment details...</p>
      )}
      {actorId && (isOwner || isWorker) && error && (
        <div role="alert">
          <ErrorState message="We couldn't load payment details. Please try again." onRetry={() => setRefresh((value) => value + 1)} />
        </div>
      )}
      {actorId && gigPayment && (isOwner || isWorker) && (
        <PaymentBreakdown payment={gigPayment} perspective={isOwner ? 'payer' : 'payee'} />
      )}
      {holdNote && <HoldNote note={holdNote} className={onHoldNote ? 'hidden lg:block' : ''} />}
      {actorId && isOwner && gigPayment && toHold && (
        <AssignedGigAuthorization actorId={actorId} gigId={gigId} payeeId={gigPayment.payee_id} again={gigPayment.hold_again ?? undefined} done={gigStatus === 'completed'}
          onAuthorized={() => { setRefresh((value) => value + 1); onChanged?.(); }} />
      )}
      {actorId && isOwner && gigPayment?.payer_id === actorId && (
        <GigPaymentRefundPanel actorId={actorId} payment={gigPayment} onPaymentChanged={(updated) => {
          setGigPayment((current) => current?.id === updated.id ? { ...current, ...updated } : current);
          onChanged?.();
        }} />
      )}
    </>
  );
}
