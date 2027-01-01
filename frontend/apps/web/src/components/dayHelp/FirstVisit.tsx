'use client';

import { useEffect, useRef, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { Navigation, Sparkles } from 'lucide-react';
import { safeHttpUrl } from '@/lib/safeHttpUrl';
import { ActionButton } from '@/components/decision/Decision';
import type { DecisionButton } from '@/components/decision/types';
import { FILLED_BUTTON, FOCUS, QUIET_BUTTON, Row, RowList, type Look } from '@/components/takenCareOf/parts';

export interface Choice { id: string; look: Look; label: string; /** A quiet mark before the arrow: it is being opened. */ tag?: ReactNode }

/** The first visit: one question and four ways to answer it. No weather and no place until the person says where they are. */
export function FirstVisit({ picture, choices, onChoose, askHref }: { picture: ReactNode; choices: Choice[]; onChoose: (id: string) => void; askHref: string }) {
  return (
    <div data-testid="firstVisit">
      <div aria-hidden className="mb-5 overflow-hidden rounded-2xl">{picture}</div>
      <h2 className="mb-4 px-1 text-[26px] font-bold leading-8 text-app-text">What would make today better?</h2>
      <RowList>{choices.map((choice) => <Row key={choice.id} look={choice.look} title={choice.label} tag={choice.tag} onOpen={() => onChoose(choice.id)} testId={`firstVisit.${choice.id}`} />)}</RowList>
      <Link href={askHref} className={`mt-4 flex min-h-[52px] items-center gap-3 rounded-full border border-violet-200 bg-app-surface px-5 py-3 text-[16px] text-app-text-secondary hover:text-app-text dark:border-violet-500/40 ${FOCUS}`}>
        <Sparkles aria-hidden className="h-5 w-5 shrink-0 text-violet-700 dark:text-violet-300" />Or say it in your own words
      </Link>
    </div>
  );
}

const JUST_OPENED_MS = 500;

/** Asked only when the answer needs it, with what happens to it. The words can be the server's; the drawn ones otherwise. */
export function WhereAreYou({ headingId, title = 'Where are you?', line = 'So we can find something close.', note = 'Used for this answer, then forgotten.', use = 'Use my location', type = 'Type a place',
  field = 'A street, a place or a town', deniedWords = 'Your browser didn’t share your location. You can type a place instead.', finding, denied, busy = false, typed, onType, onUseLocation, onPlace, trouble, instead }: {
  headingId?: string; title?: string; line?: string | null; note?: string | null;
  use?: string;
  /** null: this answer needs a real location, so there is nothing to type. */
  type?: string | null;
  field?: string; deniedWords?: string;
  /** Reading the location. */
  finding: boolean;
  /** Looking, with the place already given. */
  busy?: boolean;
  /** What they are typing, null until they choose to. The page keeps it, so turning or resizing doesn't lose it. */
  typed: string | null; onType: (words: string) => void;
  /** The browser said no. */
  denied: boolean;
  onUseLocation: () => void; onPlace: (place: string) => void;
  /** Why the last try got no answer. */
  trouble?: ReactNode;
  /** After a no, where there is nothing to type: what needs no place. The browser may not ask a second time. */
  instead?: { label: string; href: string };
}) {
  const place = typed ?? '';
  const ready = place.trim().length >= 2;
  // The second half of a double press on what opened it isn't an answer to it.
  const openedAt = useRef(0);
  useEffect(() => { openedAt.current = performance.now(); }, []);
  const justOpened = () => performance.now() - openedAt.current < JUST_OPENED_MS;
  const submit = (event: FormEvent) => { event.preventDefault(); if (ready && !busy && !justOpened()) onPlace(place.trim()); };
  return (
    <div className="space-y-4" data-testid="whereAreYou">
      {/* Read out when it changes in place ("We couldn't find that town"). */}
      <div aria-live="polite">
        <h2 id={headingId} tabIndex={-1} className="pr-10 outline-none text-[21px] font-bold leading-7 text-app-text">{title}</h2>
        {line ? <p className="mt-0.5 text-[15px] text-app-text-secondary">{line}</p> : null}
      </div>
      {denied ? <p role="status" className="text-[15px] text-app-text">{deniedWords}</p> : null}
      {trouble}
      {denied && instead ? <Link href={instead.href} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`}>{instead.label}</Link> : null}
      <button type="button" onClick={() => { if (!justOpened()) onUseLocation(); }} disabled={finding || busy} className={`min-h-[52px] w-full gap-2 text-[17px] ${denied && instead ? QUIET_BUTTON : FILLED_BUTTON}`}><Navigation aria-hidden className="h-5 w-5" />{finding ? 'Finding you…' : use}</button>
      {type === null ? null : typed !== null || denied ? (
        <form onSubmit={submit} className="flex flex-wrap gap-2.5">
          <label className="min-w-0 flex-1 basis-48"><span className="sr-only">{field}</span>
            {/* It opens because the person asked to type. */}
            <input autoFocus value={place} onChange={(event) => onType(event.target.value)} placeholder={field} autoComplete="off" maxLength={80}
              className={`min-h-[52px] w-full rounded-xl border border-app-border-strong bg-app-surface px-4 text-[16px] text-app-text placeholder:text-app-text-muted ${FOCUS}`} /></label>
          <button type="submit" disabled={!ready || busy} className={`min-h-[52px] ${QUIET_BUTTON}`}>Find something</button>
        </form>
      ) : <button type="button" onClick={() => onType('')} disabled={busy} className={`min-h-[52px] w-full text-[17px] ${QUIET_BUTTON}`}>{type}</button>}
      {note ? <p className="text-center text-[14px] text-app-text-secondary">{note}</p> : null}
    </div>
  );
}

/** Several towns have that name. */
export function WhichPlace({ headingId, title, line, note, places, under, type, busy, onPick, trouble }: {
  headingId?: string; title: string; line?: string | null; note?: string | null; places: { id: string; label: string }[];
  /** "Not here? …", and the way back to the field. */
  under?: string | null; type?: { label: string; onPress: () => void } | null;
  busy: boolean; onPick: (id: string) => void; trouble?: ReactNode;
}) {
  return (
    <div className="space-y-4" data-testid="whichPlace">
      <div>
        <h2 id={headingId} tabIndex={-1} className="pr-10 outline-none text-[21px] font-bold leading-7 text-app-text">{title}</h2>
        {line ? <p className="mt-0.5 text-[15px] text-app-text-secondary">{line}</p> : null}
      </div>
      {trouble}
      <RowList>{places.map((place) => <Row key={place.id} title={place.label} onOpen={busy ? () => undefined : () => onPick(place.id)} testId="whichPlace.place" />)}</RowList>
      {under ? <p className="px-1 text-[15px] leading-6 text-app-text-secondary">{under}</p> : null}
      {type ? <button type="button" onClick={type.onPress} disabled={busy} className={`min-h-[52px] w-full text-[17px] ${QUIET_BUTTON}`} data-testid="whichPlace.type">{type.label}</button> : null}
      {note ? <p className="text-center text-[14px] text-app-text-secondary">{note}</p> : null}
    </div>
  );
}

/** "Open until 3 PM" and where that comes from: never the one without the other. */
export function FactsAndSource({ facts, source, center = false }: { facts: string[]; source: SourceLine | null; center?: boolean }) {
  return (
    <>
      {facts.length ? <ul className="mt-1.5 text-[15px] font-semibold leading-6 text-app-text">{facts.map((fact) => <li key={fact}>{fact}</li>)}</ul> : null}
      {source ? <SourceWords source={source} center={center} /> : null}
    </>
  );
}

export interface SourceLine { line: string; credit: string | null; url: string | null }

export function SourceWords({ source, center = false }: { source: SourceLine; center?: boolean }) {
  const href = safeHttpUrl(source.url);
  const linked = (words: string) => (href ? <a href={href} target="_blank" rel="noopener noreferrer" className={`inline-block rounded underline underline-offset-2 hover:text-app-text ${FOCUS}`}>{words}</a> : words);
  return (
    <p className={`mt-1.5 break-words text-[13px] leading-5 text-app-text-secondary ${center ? 'text-center' : ''}`} data-testid="idea.source">
      {source.credit ? <>{source.line} {linked(source.credit)}</> : linked(source.line)}
    </p>
  );
}

/** One answer, not a list. `picture`: one for its kind; no map is opened for it. */
export function OneAnswer({ picture, headingId, name, line, facts = [], source = null, href, go, another, status, busy = false }: {
  picture: ReactNode; headingId?: string; name: string; line: string; facts?: string[]; source?: SourceLine | null;
  /** What the name itself opens. */
  href?: string | null;
  /** The first one is filled, with "Another idea" beside it. Every other one is quiet, under those two. */
  go: DecisionButton[]; another?: DecisionButton | null;
  /** Looking for the next one, or why that didn't work. */
  status?: ReactNode; busy?: boolean;
}) {
  const [first, ...quiet] = go;
  return (
    <article className="overflow-hidden rounded-2xl border border-app-border bg-app-surface sm:grid sm:grid-cols-2" data-testid="oneAnswer">
      <div className="sm:min-h-[220px] [&>*]:h-full [&>*]:w-full max-[260px]:hidden">{picture}</div>
      <div className="flex flex-col justify-center gap-4 p-5">
        <div aria-live="polite" aria-busy={busy}>
          <h2 id={headingId} tabIndex={-1} className="scroll-mt-20 break-words text-[21px] font-bold leading-7 text-app-text outline-none">{href ? <Link href={href} className={`rounded hover:underline ${FOCUS}`}>{name}</Link> : name}</h2>
          <p className="mt-1 break-words text-[16px] leading-6 text-app-text-secondary">{line}</p>
          <FactsAndSource facts={facts} source={source} />
        </div>
        {status}
        <div className="space-y-1">
          <div className="flex flex-wrap gap-2.5">
            {first ? <ActionButton button={first} look={FILLED_BUTTON} className="min-h-[52px] flex-1 basis-28 !px-2 text-[17px] sm:text-[16px]" /> : null}
            {another ? <ActionButton button={another} look={QUIET_BUTTON} className="min-h-[52px] flex-1 basis-28 !px-2 text-[17px] sm:text-[16px]" /> : null}
          </div>
          <QuietButtons buttons={quiet} />
        </div>
      </div>
    </article>
  );
}

/** The other ways on, as words under the two buttons. */
export function QuietButtons({ buttons }: { buttons: DecisionButton[] }) {
  return buttons.length ? <div className="flex flex-wrap gap-x-1">{buttons.map((button) => <ActionButton key={button.label} button={button} look={`${QUIET_BUTTON} border-transparent`} className="max-w-full flex-auto !px-1.5" />)}</div> : null;
}
