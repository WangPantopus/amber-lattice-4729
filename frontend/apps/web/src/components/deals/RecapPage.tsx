'use client';

// "Your December with Pantopus" (drawing 86; 17-founder-review.md, 3.3): what was completed, for this person alone. Only what is on record, in the server's words:
// no difference is worked out here, nothing says "saved", and nothing is kept.

import { usePathname, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { deals } from '@pantopus/api';
import { CouldNotLoad, PageFrame, Row, RowList, RowsWaiting } from '@/components/takenCareOf/parts';
import { webPathForAppLink } from '@/lib/appLinks';
import { TAKEN_CARE_OF_PATH, useAnyDeal } from '@/lib/takenCareOf';
import Badge from './Badge';
import { useDealPage } from './guard';
import { Caption, InfoCard, Note, Segments } from './parts';
import { NOT_LOADED } from './words';

const PERIODS = [{ value: 'week', label: 'This week' }, { value: 'month', label: 'This month' }] as const;

export default function RecapPage() {
  const params = useSearchParams();
  const allowed = useDealPage(useAnyDeal(), usePathname(), TAKEN_CARE_OF_PATH);
  const asked = params.get('period') === 'week' ? 'week' : 'month';
  const day = /^\d{4}-\d{2}-\d{2}$/.test(params.get('of') ?? '') ? params.get('of') : null;
  /** From its row it is the month before; a tap on one of the two buttons is about now. */
  const [chosen, setChosen] = useState<{ period: 'week' | 'month'; of: string | null }>({ period: asked, of: day });
  const read = useQuery({ queryKey: ['deals', 'recap', chosen.period, chosen.of], queryFn: () => deals.getRecap(chosen.period, chosen.of), enabled: allowed, staleTime: 0, gcTime: 0 });
  const recap = read.data?.recap ?? null;
  return (
    <PageFrame title={recap?.title ?? 'Your recap'} back={TAKEN_CARE_OF_PATH} testId="recap.screen">
      <div className="space-y-4">
        {read.isError || (!read.data && read.fetchStatus === 'paused') ? <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us." trying={read.isFetching} onRetry={() => { void read.refetch(); }} testId="recap.error" />
          : !read.data ? <RowsWaiting rows={3} label="Loading" />
            : !recap ? <InfoCard tone="plain" title={chosen.of ? 'Nothing was completed then.' : chosen.period === 'week' ? 'Nothing completed this week.' : 'Nothing completed this month.'} status testId="recap.none" />
              : (
                <>
                  <ul className="grid grid-cols-2 gap-2.5 max-[340px]:grid-cols-1" data-testid="recap.facts">
                    {recap.facts.map((fact) => {
                      // The number large, as the server wrote it.
                      const [, number, rest] = fact.text.match(/^(\$?[\d.,]+)\s+(.*)$/) ?? [null, null, fact.text];
                      return <li key={fact.key} className={`rounded-2xl border border-app-border bg-app-surface p-4 ${recap.facts.length === 1 ? 'col-span-full' : ''}`}>{number ? <span className="block break-words text-[26px] font-bold leading-8 tracking-tight text-app-text">{number} </span> : null}<span className="block break-words text-[15px] leading-5 text-app-text-secondary">{rest}</span></li>;
                    })}
                  </ul>
                  <Caption>What happened</Caption>
                  <RowList>{recap.happened.map((one) => <Row key={`${one.kind}:${one.at}:${one.link}`} title={one.title} line={<>{one.line ? <span className="block">{one.line}</span> : null}<Badge badge={one.badge} className="mt-1" /></>} href={webPathForAppLink(one.link)} />)}</RowList>
                  <Note testId="recap.note">{recap.note}</Note>
                </>
              )}
        <Segments label="Look at" options={[...PERIODS]} value={chosen.of ? ('' as 'week') : chosen.period} onChange={(period) => setChosen({ period, of: null })} testId="recap.period" />
      </div>
    </PageFrame>
  );
}
