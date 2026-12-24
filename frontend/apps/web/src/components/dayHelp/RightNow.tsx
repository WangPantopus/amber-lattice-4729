'use client';

import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { ActionButton } from '@/components/decision/Decision';
import type { DecisionButton } from '@/components/decision/types';
import { FILLED_BUTTON, Row, RowList, SOFT_BUTTON, Tile, type Look } from '@/components/takenCareOf/parts';

/** A good idea for this moment. It is titled "Right now", not "Needs you", because it doesn't need them. */
export function RightNow({ look, title, lines, yes, no }: { look: Look; title: string; lines: string[]; yes: DecisionButton; no: DecisionButton }) {
  return (
    <section aria-labelledby="right-now" data-testid="rightNow">
      <h2 id="right-now" className="mb-2 px-1 text-[17px] font-bold text-app-text">Right now</h2>
      <div className="rounded-2xl border border-app-border bg-app-surface p-4" aria-live="polite">
        <div className="flex items-start gap-3.5">
          <Tile look={look} large />
          <div className="min-w-0 flex-1">
            <h3 className="break-words text-[19px] font-bold leading-6 text-app-text">{title}</h3>
            {lines.map((line) => <p key={line} className="mt-0.5 break-words text-[15px] leading-5 text-app-text-secondary">{line}</p>)}
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2.5">
          <ActionButton button={yes} look={FILLED_BUTTON} className="min-w-0 flex-1 basis-32" />
          <ActionButton button={no} look={SOFT_BUTTON} className="min-w-0 flex-1 basis-32" />
        </div>
      </div>
    </section>
  );
}

export interface LocalStory { id: string; title: string; line: string; href?: string }

/** The local news, as headlines with what they are about. */
export function LocalStories({ title, stories }: { title: string; stories: LocalStory[] }) {
  return (
    <section aria-labelledby="local-stories">
      <h2 id="local-stories" className="mb-2 px-1 text-[17px] font-bold text-app-text">{title}</h2>
      <RowList>{stories.map((story) => <Row key={story.id} title={story.title} line={story.line} href={story.href} />)}</RowList>
    </section>
  );
}

/** One plain card on Today: free time, or home while away. */
export function DayCard({ look, title, line, href, large = false }: { look: Look; title: string; line: string; href?: string; large?: boolean }) {
  const inside = (
    <><Tile look={look} large={large} />
      <span className="min-w-0"><span className={`block font-bold text-app-text ${large ? 'text-[19px] leading-6' : 'text-[16px] leading-5'}`}>{title}</span><span className="mt-0.5 block text-[15px] leading-5 text-app-text-secondary">{line}</span></span>
      {href ? <ChevronRight aria-hidden className="ml-auto h-4 w-4 shrink-0 text-app-text-muted" /> : null}</>
  );
  const shape = 'flex items-center gap-3.5 rounded-2xl border border-app-border bg-app-surface p-4';
  return href ? <Link href={href} className={`${shape} transition hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500`}>{inside}</Link> : <div className={shape}>{inside}</div>;
}
