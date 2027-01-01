'use client';

import type { ReactNode } from 'react';
import Link from '@/components/takenCareOf/OnlineLink';
import { ChevronRight } from 'lucide-react';
import { ActionButton } from '@/components/decision/Decision';
import type { DecisionButton } from '@/components/decision/types';
import { FactsAndSource, QuietButtons, type SourceLine } from './FirstVisit';
import { FILLED_BUTTON, FOCUS, Row, RowList, SOFT_BUTTON, Tile, type Look } from '@/components/takenCareOf/parts';

interface IdeaPanelProps {
  look: Look; title: string; lines: string[]; facts?: string[]; source?: SourceLine | null;
  /** What the name itself opens. */
  href?: string | null;
  /** The first filled, the rest quiet. */
  buttons: DecisionButton[];
  /** Other ways on, under those. */
  under?: DecisionButton[];
  status?: ReactNode; nameId?: string;
}

/** One idea: what it is, what we know and from whom, and its buttons. */
export function IdeaPanel({ look, title, lines, facts = [], source = null, href, buttons, under = [], status, nameId }: IdeaPanelProps) {
  return (
    <div className="rounded-2xl border border-app-border bg-app-surface p-4">
      <div className="flex items-start gap-3.5" aria-live="polite">
        <Tile look={look} large />
        <div className="min-w-0 flex-1">
          <h3 id={nameId} tabIndex={nameId ? -1 : undefined} className="scroll-mt-20 break-words outline-none text-[19px] font-bold leading-6 text-app-text">{href ? <Link href={href} className={`rounded hover:underline ${FOCUS}`}>{title}</Link> : title}</h3>
          {lines.map((line) => <p key={line} className="mt-0.5 break-words text-[15px] leading-5 text-app-text-secondary">{line}</p>)}
          <FactsAndSource facts={facts} source={source} />
        </div>
      </div>
      {status}
      {buttons.length ? <div className="mt-4 flex flex-wrap gap-2.5">{buttons.map((button, i) => <ActionButton key={button.label} button={button} look={i === 0 ? FILLED_BUTTON : SOFT_BUTTON} className={`min-w-0 flex-1 ${under.length ? 'basis-28 !px-2' : 'basis-32'}`} />)}</div> : null}
      <QuietButtons buttons={under} />
    </div>
  );
}

/** A good idea for this moment. It is titled "Right now", not "Needs you", because it doesn't need them. */
export function RightNow({ yes, no, headingId = 'right-now', ...idea }: Omit<IdeaPanelProps, 'buttons'> & { yes: DecisionButton | null; no: DecisionButton | null; headingId?: string }) {
  return (
    <section aria-labelledby={headingId} data-testid="rightNow">
      <h2 id={headingId} tabIndex={-1} className="mb-2 scroll-mt-20 px-1 text-[17px] font-bold text-app-text outline-none">Right now</h2>
      <IdeaPanel {...idea} buttons={[yes, no].filter((button): button is DecisionButton => !!button)} />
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
