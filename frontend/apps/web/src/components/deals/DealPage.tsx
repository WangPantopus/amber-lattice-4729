'use client';

import { usePathname, useRouter } from 'next/navigation';
import { PageFrame, RowsWaiting } from '@/components/takenCareOf/parts';
import { TAKEN_CARE_OF_PATH, useDealAgent } from '@/lib/takenCareOf';
import DealView, { useDeal } from './DealView';
import { useDealPage } from './guard';

/** A deal's own page, where a notice or a link opens it. Only its owner ever gets an answer here. */
export default function DealPage({ id }: { id: string }) {
  const router = useRouter();
  const allowed = useDealPage(useDealAgent(), usePathname(), '/app/today');
  const title = useDeal(id, allowed).data?.title;
  return (
    <PageFrame title={title ?? 'Your request'} back={TAKEN_CARE_OF_PATH} testId="deal.screen">
      {allowed ? <DealView id={id} titled={!!title} onGone={() => router.replace(TAKEN_CARE_OF_PATH)} /> : <RowsWaiting rows={3} label="Loading" />}
    </PageFrame>
  );
}
