'use client';

// "See permission and receipt" (06B; 09-commitment-contract.md, section 10.5): what the buyer allowed, in the words they read, and what happened with their card.
// The buyer's own alone. Nothing is changed here.

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { dealHolds } from '@pantopus/api';
import Link from '@/components/takenCareOf/OnlineLink';
import { CouldNotLoad, PageFrame, RowsWaiting, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { TAKEN_CARE_OF_PATH, useItemDeals } from '@/lib/takenCareOf';
import Badge from '../Badge';
import { ALWAYS, useDealPage } from '../guard';
import { Caption, InfoCard, Lines, Note } from '../parts';
import { DEAL_KEY } from '../keys';
import { NOT_LOADED, statusOf } from '../words';
import { receiptPath } from './paths';

export default function ReceiptPage({ offerId }: { offerId: string }) {
  const router = useRouter();
  const deals = useItemDeals();
  const allowed = useDealPage(ALWAYS, receiptPath(offerId), TAKEN_CARE_OF_PATH);
  const read = useQuery({ queryKey: [...DEAL_KEY, 'receipt', offerId], queryFn: () => dealHolds.getHoldReceipt(offerId), enabled: allowed, staleTime: 0, retry: (count, error) => count < 1 && (statusOf(error) ?? 500) >= 500 });
  const receipt = read.data;
  // Released, and nothing was charged: it is in no month then.
  const rows = [...(receipt?.parts ? [{ label: receipt.headings?.price ?? 'Price and delivery', value: receipt.parts }] : []), ...(receipt?.month ? [{ label: receipt.month.line, value: receipt.month.text }] : [])];
  // What somebody allowed stays readable for them, whatever is switched off since. Without a receipt there is no trace of the page then.
  const away = statusOf(read.error) === 404 && !deals.on;
  useEffect(() => { if (away && deals.known) router.replace(TAKEN_CARE_OF_PATH); }, [away, deals.known, router]);
  return (
    <PageFrame title="Permission and receipt" back={TAKEN_CARE_OF_PATH} testId="receipt.screen">
      {receipt ? (
        <div className="space-y-4" data-testid="receipt">
          <h2 className="break-words px-1 text-[22px] font-bold leading-8 text-app-text">{receipt.title} · {receipt.price}</h2>
          <Badge badge={receipt.badge} className="px-1" />
          {rows.length ? <Lines rows={rows} testId="receipt.rows" /> : null}
          <section className="space-y-2.5" aria-label="What happened" data-testid="receipt.happened"><Caption>What happened</Caption>
            <ol className="divide-y divide-app-border-subtle rounded-xl border border-app-border bg-app-surface">{receipt.happened.map((one, n) => <li key={`${one.at}-${n}`} className="flex min-h-[44px] flex-wrap items-center justify-between gap-x-4 gap-y-0.5 px-3.5 py-2.5"><span className="text-[15px] text-app-text-secondary">{one.when}</span><span className="min-w-0 break-words text-[15px] font-semibold text-app-text">{one.text}</span></li>)}</ol>
          </section>
          {receipt.confirmed.length ? <section className="space-y-2.5" aria-label={receipt.headings?.confirmed ?? 'What the seller had confirmed'}><Caption>{receipt.headings?.confirmed ?? 'What the seller had confirmed'}</Caption><ul className="space-y-1.5 px-1 text-[15px] leading-6 text-app-text">{receipt.confirmed.map((one) => <li key={one.key} className="break-words">{one.label}</li>)}</ul></section> : null}
          <section className="space-y-2.5" aria-label="What you allowed" data-testid="receipt.allowed">
            <Caption>What you allowed</Caption>
            <p className="whitespace-pre-line break-words rounded-xl border border-app-border bg-app-surface p-4 text-[15px] leading-6 text-app-text">{receipt.allowed.text}</p>
            <Lines rows={[{ label: 'Allowed', value: receipt.allowed.given }, { label: 'How I knew it was you', value: receipt.allowed.verified }, { label: 'Card', value: receipt.allowed.card }]} />
          </section>
          <Note>Only you see this page.</Note>
          {receipt.gig_id ? <Link href={`/app/gigs/${encodeURIComponent(receipt.gig_id)}`} className={`-ml-2 ${TEXT_BUTTON}`} data-testid="receipt.task">{receipt.headings?.back ?? 'Back to your task'}<span aria-hidden className="ml-1">›</span></Link> : null}
        </div>
      ) : read.isError && !away ? (statusOf(read.error) === 404 ? <InfoCard tone="plain" title="This isn’t here any more." status testId="receipt.gone" />
        : <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us." trying={read.isFetching} onRetry={() => { void read.refetch(); }} testId="receipt.error" />) : <RowsWaiting rows={5} label="Loading" />}
    </PageFrame>
  );
}
