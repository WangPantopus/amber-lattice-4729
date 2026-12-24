'use client';

import type { FormEvent, ReactNode } from 'react';
import Link from 'next/link';
import { Navigation, Sparkles } from 'lucide-react';
import { ActionButton } from '@/components/decision/Decision';
import type { DecisionButton } from '@/components/decision/types';
import { FILLED_BUTTON, FOCUS, QUIET_BUTTON, Row, RowList, type Look } from '@/components/takenCareOf/parts';

export interface Choice { id: string; look: Look; label: string }

/** The first visit: one question and four ways to answer it. No weather and no place until the person says where they are. */
export function FirstVisit({ picture, choices, onChoose, askHref }: { picture: ReactNode; choices: Choice[]; onChoose: (id: string) => void; askHref: string }) {
  return (
    <div data-testid="firstVisit">
      <div aria-hidden className="mb-5 overflow-hidden rounded-2xl">{picture}</div>
      <h2 className="mb-4 px-1 text-[26px] font-bold leading-8 text-app-text">What would make today better?</h2>
      <RowList>{choices.map((choice) => <Row key={choice.id} look={choice.look} title={choice.label} onOpen={() => onChoose(choice.id)} testId={`firstVisit.${choice.id}`} />)}</RowList>
      <Link href={askHref} className={`mt-4 flex min-h-[52px] items-center gap-3 rounded-full border border-violet-200 bg-app-surface px-5 py-3 text-[16px] text-app-text-secondary hover:text-app-text dark:border-violet-500/40 ${FOCUS}`}>
        <Sparkles aria-hidden className="h-5 w-5 shrink-0 text-violet-700 dark:text-violet-300" />Or say it in your own words
      </Link>
    </div>
  );
}

/** Asked only when the answer needs it, with what happens to it. */
export function WhereAreYou({ headingId, finding, denied, typed, onType, onUseLocation, onPlace }: {
  headingId?: string; finding: boolean;
  /** What they are typing, null until they choose to. The page keeps it, so turning or resizing doesn't lose it. */
  typed: string | null; onType: (words: string) => void;
  /** The browser said no. */
  denied: boolean;
  onUseLocation: () => void; onPlace: (place: string) => void;
}) {
  const place = typed ?? '';
  const submit = (event: FormEvent) => { event.preventDefault(); if (place.trim()) onPlace(place.trim()); };
  return (
    <div className="space-y-4" data-testid="whereAreYou">
      <div>
        <h2 id={headingId} tabIndex={-1} className="pr-10 outline-none text-[21px] font-bold leading-7 text-app-text">Where are you?</h2>
        <p className="mt-0.5 text-[15px] text-app-text-secondary">So we can find something close.</p>
      </div>
      {denied ? <p role="status" className="text-[15px] text-app-text">Your browser didn’t share your location. You can type a place instead.</p> : null}
      <button type="button" onClick={onUseLocation} disabled={finding} className={`min-h-[52px] w-full gap-2 text-[17px] ${FILLED_BUTTON}`}><Navigation aria-hidden className="h-5 w-5" />{finding ? 'Finding you…' : 'Use my location'}</button>
      {typed !== null || denied ? (
        <form onSubmit={submit} className="flex flex-wrap gap-2.5">
          <label className="min-w-0 flex-1 basis-48"><span className="sr-only">A street, a place or a town</span>
            {/* It opens because the person asked to type. */}
            <input autoFocus value={place} onChange={(event) => onType(event.target.value)} placeholder="A street, a place or a town" autoComplete="off"
              className={`min-h-[52px] w-full rounded-xl border border-app-border-strong bg-app-surface px-4 text-[16px] text-app-text placeholder:text-app-text-muted ${FOCUS}`} /></label>
          <button type="submit" disabled={!place.trim()} className={`min-h-[52px] ${QUIET_BUTTON}`}>Find something</button>
        </form>
      ) : <button type="button" onClick={() => onType('')} className={`min-h-[52px] w-full text-[17px] ${QUIET_BUTTON}`}>Type a place</button>}
      <p className="text-center text-[14px] text-app-text-secondary">Used for this answer, then forgotten.</p>
    </div>
  );
}

/** One answer, not a list. */
export function OneAnswer({ map, name, line, go, another }: { map: ReactNode; name: string; line: string; go: DecisionButton; another: DecisionButton }) {
  return (
    <article className="overflow-hidden rounded-2xl border border-app-border bg-app-surface sm:grid sm:grid-cols-2" data-testid="oneAnswer">
      <div className="min-h-[220px] [&>*]:h-full [&>*]:w-full">{map}</div>
      <div className="flex flex-col justify-center gap-4 p-5" aria-live="polite">
        <div><h2 className="text-[21px] font-bold leading-7 text-app-text">{name}</h2><p className="mt-1 text-[16px] leading-6 text-app-text-secondary">{line}</p></div>
        <div className="space-y-1">
          <ActionButton button={go} look={FILLED_BUTTON} className="min-h-[52px] w-full text-[17px]" />
          <ActionButton button={another} look={`${QUIET_BUTTON} border-transparent`} className="w-full" />
        </div>
      </div>
    </article>
  );
}
