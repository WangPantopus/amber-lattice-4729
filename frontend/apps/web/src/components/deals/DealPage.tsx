'use client';

import { useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { PageFrame, RowsWaiting } from '@/components/takenCareOf/parts';
import { useBeside } from '@/components/takenCareOf/useTwoColumns';
import { TAKEN_CARE_OF_PATH, useAnyDeal } from '@/lib/takenCareOf';
import DealView, { useDeal } from './DealView';
import { useDealPage } from './guard';
import { JobBeside, firstJob } from './learn/Schedule';

/** A deal's own page, where a notice or a link opens it. Only its owner ever gets an answer here. */
export default function DealPage({ id }: { id: string }) {
  const router = useRouter();
  const allowed = useDealPage(useAnyDeal(), usePathname(), '/app/today');
  const deal = useDeal(id, allowed).data;
  const changing = useSearchParams().get('change') === 'instructions';
  // A weekend's days stand left, the job that is open right (drawing 76).
  const wide = useBeside();
  const [picked, setPicked] = useState<string | null>(null);
  const schedule = wide && allowed && deal?.schedule?.breakdown.jobs.length ? deal.schedule : null;
  const job = schedule ? (schedule.breakdown.jobs.some((one) => one.gig_id === picked) ? picked : firstJob(schedule)) : null;
  const page = (
    <PageFrame title={deal?.title ?? 'Your request'} back={TAKEN_CARE_OF_PATH} testId="deal.screen">
      {allowed ? <DealView id={id} changing={changing} titled={!!deal?.title} job={job} onJob={schedule ? setPicked : undefined} onGone={() => router.replace(TAKEN_CARE_OF_PATH)} /> : <RowsWaiting rows={3} label="Loading" />}
    </PageFrame>
  );
  return (
    <div className={schedule ? 'lg:mx-auto lg:grid lg:max-w-6xl lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]' : ''}>
      <div>{page}</div>
      {schedule && job ? <div className="sticky top-14 max-h-[calc(100dvh-3.5rem)] min-h-[calc(100dvh-3.5rem)] self-start overflow-y-auto border-l border-app-border"><div className="mx-auto max-w-2xl px-6 py-8" aria-live="polite"><JobBeside schedule={schedule} gigId={job} /></div></div> : null}
    </div>
  );
}
