'use client';

import type { dealLearning } from '@pantopus/api';
import { Row, RowList } from '@/components/takenCareOf/parts';
import { webPathForAppLink } from '@/lib/appLinks';
import { Caption, InfoCard } from '../parts';

/** "Your last seven days" (drawing 71; contract 10, section 8): closed, at the end of "Done today". What waits for a decision stands first. */
export default function WeekBehind({ week }: { week: dealLearning.WeekBehind }) {
  return (
    <details className="group mt-3 rounded-2xl border border-app-border bg-app-surface" data-testid="weekBehind">
      <summary className="flex min-h-[56px] cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-4 py-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 [&::-webkit-details-marker]:hidden">
        <span><span className="block text-[16px] font-bold leading-6 text-app-text">{week.title}</span><span className="block text-[14px] leading-5 text-app-text-secondary">{week.range}{week.decide.length ? ` · ${week.decide.length} to decide` : ''}</span></span>
        <span aria-hidden className="text-app-text-muted transition group-open:rotate-180 motion-reduce:transition-none">⌄</span>
      </summary>
      <div className="space-y-3 px-3 pb-3">
        {week.decide.length ? <><Caption>To decide</Caption><div className="space-y-2.5">{week.decide.map((one) => <InfoCard key={one.link + one.title} tone="warn" title={one.title} line={one.line} href={webPathForAppLink(one.link)} testId="weekBehind.decide" />)}</div></> : null}
        {week.rows.length ? <><Caption>What ran</Caption><RowList>{week.rows.map((one) => (
          <Row key={one.deal_id} title={one.title} href={webPathForAppLink(one.link)}
            line={one.missed.length ? <>{one.line}{one.missed.map((lost) => <span key={lost.title + lost.line} className="mt-1 block"><span className="font-semibold text-app-text">Missed: {lost.title}.</span> {lost.line}</span>)}</> : one.line} />
        ))}</RowList></> : null}
      </div>
    </details>
  );
}
