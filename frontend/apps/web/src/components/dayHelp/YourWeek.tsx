'use client';

import { useId, type ReactNode } from 'react';
import Link from '@/components/takenCareOf/OnlineLink';
import { Check, type LucideIcon } from 'lucide-react';
import { ActionButton } from '@/components/decision/Decision';
import type { DecisionButton } from '@/components/decision/types';
import { FILLED_BUTTON, FOCUS, Row, RowList, Section, SOFT_BUTTON, Tile, type Look } from '@/components/takenCareOf/parts';
import { LOOKS } from './looks';

export interface HouseJob {
  id: string; day: string; weather: LucideIcon | null; weatherLabel: string; temperature: string; title: string; reason: string;
  /** "Already on the list": it can't be ticked. */
  settled?: boolean; note?: string | null;
}

/** Private, reversible jobs, already ticked. Who will see them is said before the tap. */
export function ForTheHouse({ title = 'For the house', jobs, picked, onPick, onAdd, adding, off = false, whoSees, problem }: {
  title?: string; jobs: HouseJob[]; picked: ReadonlySet<string>; onPick: (id: string) => void; onAdd: () => void; adding?: boolean;
  /** Offline: nothing can be added. */
  off?: boolean;
  /** null: nobody else lives there. */
  whoSees: string | null; problem?: ReactNode;
}) {
  const id = useId();
  const count = jobs.filter((job) => !job.settled && picked.has(job.id)).length;
  // Every one is on the list already: there is nothing to press, and nobody will see anything new.
  const toAdd = jobs.some((job) => !job.settled);
  return (
    <Section title={title}>
      <div className="overflow-hidden rounded-2xl border border-app-border bg-app-surface">
        <ul className="divide-y divide-app-border-subtle">
          {jobs.map(({ id: job, day, weather: Weather, weatherLabel, temperature, title: name, reason, settled = false, note }) => (
            <li key={job}>
              <label className={`flex min-h-[76px] ${settled ? '' : 'cursor-pointer hover:bg-app-hover'} items-center gap-4 max-[260px]:flex-wrap max-[260px]:justify-between px-4 py-3 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-primary-500`}>
                <span className="w-10 shrink-0 text-center text-[13px] font-semibold leading-5 text-app-text"><span className="block">{day}</span>{Weather ? <Weather role="img" aria-label={weatherLabel} className="mx-auto h-[18px] w-[18px] text-app-text-secondary" /> : null}<span className="block tabular-nums">{temperature}</span></span>
                <span className="min-w-0 flex-1 max-[260px]:order-first max-[260px]:basis-full"><span className="block break-words text-[16px] font-semibold leading-6 text-app-text">{name}</span><span className="block text-[14px] leading-5 text-app-text-secondary">{reason}</span>{note ? <span className="block text-[14px] font-semibold leading-5 text-app-text">{note}</span> : null}</span>
                {settled ? <Check aria-hidden className="h-6 w-6 shrink-0 text-app-success" strokeWidth={2.75} /> : null}
                <input type="checkbox" checked={settled || picked.has(job)} disabled={settled || off} onChange={() => onPick(job)} aria-describedby={`${id}-who`} className={`${settled ? 'sr-only' : ''} h-6 w-6 shrink-0 rounded accent-sky-700 disabled:opacity-50 dark:accent-sky-400`} />
              </label>
            </li>
          ))}
        </ul>
        {toAdd ? <div className="border-t border-app-border-subtle p-4 text-center">
          <button type="button" onClick={adding ? undefined : onAdd} disabled={count === 0 || off} aria-busy={adding || undefined} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`}>{adding ? 'Adding…' : count === 0 ? 'Pick at least one' : count === 1 ? 'Add this one' : `Add these ${count}`}</button>
          {problem}
          {whoSees ? <p id={`${id}-who`} className="mt-2 text-[14px] text-app-text-secondary">{whoSees}</p> : null}
        </div> : null}
      </div>
    </Section>
  );
}

/** What was just added, with the way back. */
export function Added({ title, line, onUndo, undoing = false, headingId, problem }: { title: string; line: string | null; /** null: it can't be undone any more. */ onUndo: (() => void) | null; undoing?: boolean; headingId?: string; problem?: string | null }) {
  return (
    <div className="mb-6 flex items-center gap-3.5 max-[260px]:flex-wrap rounded-2xl border border-app-border bg-app-surface p-4">
      <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-white max-[260px]:hidden"><Check className="h-5 w-5" strokeWidth={2.75} /></span>
      <span role="status" className="min-w-0 flex-1 max-[260px]:basis-full"><span id={headingId} tabIndex={-1} className="block text-[16px] font-bold text-app-text outline-none">{title}</span>{line ? <span className="block text-[14px] text-app-text-secondary">{line}</span> : null}{problem ? <span className="mt-0.5 block text-[14px] font-semibold text-app-text">{problem}</span> : null}</span>
      {onUndo ? <button type="button" onClick={undoing ? undefined : onUndo} aria-busy={undoing || undefined} className={`min-h-[44px] shrink-0 rounded-lg px-3 text-[15px] font-semibold text-primary-600 hover:underline ${FOCUS}`}>{undoing ? 'Undoing…' : 'Undo'}</button> : null}
    </div>
  );
}

/** Somebody was asked: said, with whose it still is and where it can be taken back. */
export function AskedLine({ title, line, href, label, headingId }: { title: string; line: string; href: string; label: string; headingId?: string }) {
  return (
    <div className="mb-6 flex items-center gap-3.5 max-[260px]:flex-wrap rounded-2xl border border-app-border bg-app-surface p-4" data-testid="week.asked">
      <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-white max-[260px]:hidden"><Check className="h-5 w-5" strokeWidth={2.75} /></span>
      <span role="status" className="min-w-0 flex-1 max-[260px]:basis-full"><span id={headingId} tabIndex={-1} className="block text-[16px] font-bold text-app-text outline-none">{title}</span><span className="block text-[14px] text-app-text-secondary">{line}</span></span>
      <Link href={href} className={`inline-flex min-h-[44px] shrink-0 items-center rounded-lg px-3 text-[15px] font-semibold text-primary-600 hover:underline ${FOCUS}`}>{label}</Link>
    </div>
  );
}

/** A face, by its first letter. */
export function Face({ letter, tone = 0, className = '' }: { letter: string; tone?: number; className?: string }) {
  const tones = ['bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200', 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200', 'bg-pink-100 text-pink-800 dark:bg-pink-900/50 dark:text-pink-200', 'bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-200'];
  return <span aria-hidden className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[17px] font-bold ring-2 ring-app-surface ${tones[tone % tones.length]} ${className}`}>{letter}</span>;
}

/** What sends a message, listed: asked one at a time. */
export function ThenOneAtATime({ rows, note }: { rows: { id: string; look?: Look; lead?: ReactNode; title: string; line: string; onOpen: () => void }[]; note: string | null }) {
  return (
    <Section title="Then, one at a time">
      <RowList>{rows.map((row) => <Row key={row.id} look={row.look} lead={row.lead} title={row.title} line={row.line} onOpen={row.onOpen} />)}</RowList>
      {note ? <p className="mt-2 px-1 text-[14px] text-app-text-secondary">{note}</p> : null}
    </Section>
  );
}

/** The one being asked now. `line` is the person's own reason: the other one never sees it. */
export function OneAtATime({ people, title, headingId, line, wordsLabel, words, choose, yes, no, after, problem, onSkip = null, section = 'Now, one at a time' }: {
  people: string[]; title: string; headingId?: string; line: string | null;
  /** "Sam gets:" */
  wordsLabel?: string; words?: string;
  /** Who to ask, when more than one person could. */
  choose?: ReactNode;
  /** Goes on to the next question without answering this one. */
  onSkip?: (() => void) | null; yes: DecisionButton | null; no: DecisionButton | null; after: string | null; problem?: ReactNode; section?: string;
}) {
  return (
    <Section title={section}>
      <div className="rounded-2xl border border-app-border bg-app-surface p-4" data-testid="week.question">
        <div aria-live="polite">
          <div className="flex items-start gap-3.5">
            {people.length ? <span className="flex shrink-0 -space-x-3 max-[260px]:hidden">{people.slice(0, 3).map((name, i) => <Face key={`${name}-${i}`} letter={name[0]} tone={i} />)}</span> : <Tile look={LOOKS.people} />}
            <div className="min-w-0"><h3 id={headingId} tabIndex={-1} className="scroll-mt-20 break-words text-[18px] font-bold leading-6 text-app-text outline-none">{title}</h3>{line ? <p className="mt-0.5 text-[15px] text-app-text-secondary">{line}</p> : null}</div>
          </div>
          {choose}
          {wordsLabel && words ? <p className="mt-4 px-1 text-[14px] font-semibold text-app-text-secondary">{wordsLabel}</p> : null}
          {words ? <blockquote className={`${wordsLabel ? 'mt-1.5' : 'mt-4'} break-words rounded-2xl bg-app-surface-sunken p-4 text-[16px] leading-7 text-app-text dark:bg-app-surface-raised`}>{words}</blockquote> : null}
        </div>
        {problem}
        <div className="mt-4 flex flex-wrap gap-2.5">{yes ? <ActionButton button={yes} look={FILLED_BUTTON} className="flex-1 basis-32" /> : null}{no ? <ActionButton button={no} look={SOFT_BUTTON} className="flex-1 basis-32" /> : null}</div>
      </div>
      {after || onSkip ? <p className="mt-1 flex flex-wrap items-center justify-center gap-x-1 text-center text-[14px] text-app-text-secondary"><span className="py-2">{after}</span>{onSkip ? <button type="button" onClick={onSkip} className={`inline-flex min-h-[44px] items-center rounded-lg px-2 font-semibold text-primary-600 hover:underline ${FOCUS}`}>Skip for now</button> : null}</p> : null}
    </Section>
  );
}

export interface WeekColumn {
  date: string; label: string; day: number; high: number | null; weather: LucideIcon | null; weatherLabel: string;
  jobs: HouseJob[]; has: { title: string; line: string | null; href: string | null }[];
}

/** The seven days across, where there is room: the ideas for the house among what is already there. */
export function SevenDays({ days, picked, onPick, off }: { days: WeekColumn[]; picked: ReadonlySet<string>; onPick: (id: string) => void; off: boolean }) {
  return (
    <ol className="grid grid-cols-7 gap-3" data-testid="week.days">
      {days.map((day) => (
        <li key={day.date} className="min-w-0 space-y-2">
          <h2 className="flex items-end justify-between px-1">
            <span><span className="block text-[13px] font-bold uppercase tracking-wide text-app-text-secondary">{day.label}</span><span className="block text-[22px] font-bold leading-7 text-app-text">{day.day}</span></span>
            <span className="flex flex-col items-end text-[13px] font-semibold tabular-nums text-app-text-secondary">{day.weather ? <day.weather role="img" aria-label={day.weatherLabel} className="h-4 w-4" /> : null}{day.high === null ? <><span aria-hidden>–</span><span className="sr-only">No forecast yet</span></> : `${day.high}°`}</span>
          </h2>
          {day.jobs.map((job) => {
            const on = !!job.settled || picked.has(job.id);
            return (
              <label key={job.id} className={`block rounded-2xl border-2 p-3 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary-500 ${job.settled ? 'border-app-border bg-app-surface' : `cursor-pointer ${on ? 'border-primary-600 bg-primary-50' : 'border-app-border-strong border-dashed bg-app-surface hover:bg-app-hover'}`}`}>
                {job.settled ? <Check aria-hidden className="mb-2 h-6 w-6 text-app-success" strokeWidth={2.75} /> : null}
                <input type="checkbox" checked={on} disabled={job.settled || off} onChange={() => onPick(job.id)} className={`${job.settled ? 'sr-only' : ''} mb-2 block h-6 w-6 rounded accent-sky-700 disabled:opacity-50 dark:accent-sky-400`} />
                <span className="block break-words text-[15px] font-semibold leading-5 text-app-text">{job.title}</span>
                <span className="mt-1 block break-words text-[13px] leading-[18px] text-app-text-secondary">{job.reason}</span>
                {job.note ? <span className="mt-1 block text-[13px] font-semibold leading-[18px] text-app-text">{job.note}</span> : null}
              </label>
            );
          })}
          {day.has.map((thing, i) => {
            const inside = <><span className="block break-words text-[15px] font-semibold leading-5 text-app-text">{thing.title}</span>{thing.line ? <span className="mt-1 block break-words text-[13px] leading-[18px] text-app-text-secondary">{thing.line}</span> : null}</>;
            const shape = 'block rounded-2xl border border-app-border bg-app-surface p-3';
            return thing.href ? <Link key={`${thing.title}-${i}`} href={thing.href} className={`${shape} transition hover:bg-app-hover ${FOCUS}`}>{inside}</Link> : <div key={`${thing.title}-${i}`} className={shape}>{inside}</div>;
          })}
        </li>
      ))}
    </ol>
  );
}
