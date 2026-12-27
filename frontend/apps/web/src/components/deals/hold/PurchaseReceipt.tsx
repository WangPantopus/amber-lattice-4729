'use client';

import type { dealItems } from '@pantopus/api';
import Link from '@/components/takenCareOf/OnlineLink';
import { TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { Lines } from '../parts';
import { receiptPath } from './paths';

/** A purchase whose hold Pantopus placed (06B): the month with it, and "See permission and receipt". It comes with the buyer's own offer, also once that is over; nobody else has it. */
export default function PurchaseReceipt({ offer, month = false, className = '' }: { offer: dealItems.SeenOffer; /** With what this month comes to. */ month?: boolean; className?: string }) {
  const { receipt } = offer;
  if (!receipt) return null;
  return (
    <>
      {month && receipt.month ? <Lines rows={[{ label: receipt.month.line, value: receipt.month.text }]} testId="purchase.month" /> : null}
      <Link href={receiptPath(offer.id)} className={`${TEXT_BUTTON} ${className}`} data-testid="purchase.receipt">{receipt.label}</Link>
    </>
  );
}
