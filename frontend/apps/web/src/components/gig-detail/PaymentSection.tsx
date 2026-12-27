'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import * as api from '@pantopus/api';
import PaymentBreakdown from '@/components/payments/PaymentBreakdown';
import ErrorState from '@/components/ui/ErrorState';
import GigPaymentRefundPanel from '@/components/payments/GigPaymentRefundPanel';
import GigBidCheckout from './GigBidCheckout';
import type { Payment } from '@pantopus/types';

interface PaymentSectionProps {
  gigId: string;
  gigPrice: number;
  isOwner: boolean;
  isWorker: boolean;
  paymentStatusFromGig: string;
  actorId?: string;
  onChanged?: () => void;
  /** Whether the payer's bank has sent a refund of it back: "Refunded" isn't the whole of it then. */
  onRefundReturned?: (returned: boolean) => void;
}

export default function PaymentSection(props: PaymentSectionProps) {
  return <ScopedPaymentSection key={`${props.actorId ?? ''}:${props.gigId}`} {...props} />;
}

function ScopedPaymentSection({ gigId, isOwner, isWorker, paymentStatusFromGig, actorId, onChanged, onRefundReturned }: PaymentSectionProps) {
  const search = useSearchParams();
  const paymentReturn = search.get('payment');
  const [gigPayment, setGigPayment] = useState<Payment | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    setGigPayment(null);
    setError(false);
    setLoading(false);
    if (actorId && (isOwner || isWorker)) {
      setLoading(true);
      void api.payments.getPaymentForGig(gigId).then((result) => {
        if (active) setGigPayment(result.payment || null);
      }).catch(() => { if (active) setError(true); })
        .finally(() => { if (active) setLoading(false); });
    }
    return () => { active = false; };
  }, [gigId, actorId, isOwner, isWorker, paymentStatusFromGig, paymentReturn, refresh]);

  const returned = Boolean(gigPayment?.refund_note);
  useEffect(() => { onRefundReturned?.(returned); }, [returned, onRefundReturned]);

  return (
    <>
      {actorId && isOwner && <GigBidCheckout gigId={gigId} actorId={actorId} onAccepted={() => {
        setRefresh((value) => value + 1);
        onChanged?.();
      }} />}
      {actorId && (isOwner || isWorker) && loading && (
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
      {actorId && gigPayment?.hold_note && (isOwner || isWorker) && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{gigPayment.hold_note}</p>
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
