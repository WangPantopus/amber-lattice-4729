'use client';

import { useId, type ReactNode } from 'react';
import { Check, type LucideIcon } from 'lucide-react';
import { ActionButton } from '@/components/decision/Decision';
import type { DecisionButton } from '@/components/decision/types';
import { FILLED_BUTTON, FOCUS, Row, RowList, Section, SOFT_BUTTON, type Look } from '@/components/takenCareOf/parts';

export interface HouseJob { id: string; day: string; weather: LucideIcon; weatherLabel: string; temperature: string; title: string; reason: string }

/** Private, reversible jobs, already ticked. Who will see them is said before the tap. */
export function ForTheHouse({ jobs, picked, onPick, onAdd, adding, whoSees }: {
  jobs: HouseJob[]; picked: ReadonlySet<string>; onPick: (id: string) => void; onAdd: () => void; adding?: boolean; whoSees: string;
}) {
  const id = useId();
  const count = jobs.filter((job) => picked.has(job.id)).length;
  return (
    <Section title="For the house">
      <div className="overflow-hidden rounded-2xl border border-app-border bg-app-surface">
        <ul className="divide-y divide-app-border-subtle">
          {jobs.map(({ id: job, day, weather: Weather, weatherLabel, temperature, title, reason }) => (
            <li key={job}>
              <label className="flex min-h-[76px] cursor-pointer items-center gap-4 max-[260px]:flex-wrap max-[260px]:justify-between px-4 py-3 hover:bg-app-hover has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-primary-500">
                <span className="w-10 shrink-0 text-center text-[13px] font-semibold leading-5 text-app-text"><span className="block">{day}</span><Weather role="img" aria-label={weatherLabel} className="mx-auto h-[18px] w-[18px] text-app-text-secondary" /><span className="block tabular-nums">{temperature}</span></span>
                <span className="min-w-0 flex-1 max-[260px]:order-first max-[260px]:basis-full"><span className="block break-words text-[16px] font-semibold leading-6 text-app-text">{title}</span><span className="block text-[14px] leading-5 text-app-text-secondary">{reason}</span></span>
                <input type="checkbox" checked={picked.has(job)} onChange={() => onPick(job)} aria-describedby={`${id}-who`} className="h-6 w-6 shrink-0 rounded accent-sky-700 dark:accent-sky-400" />
              </label>
            </li>
          ))}
        </ul>
        <div className="border-t border-app-border-subtle p-4 text-center">
          <button type="button" onClick={onAdd} disabled={count === 0 || adding} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`}>{adding ? 'Adding…' : count === 0 ? 'Pick at least one' : count === 1 ? 'Add this one' : `Add these ${count}`}</button>
          <p id={`${id}-who`} className="mt-2 text-[14px] text-app-text-secondary">{whoSees}</p>
        </div>
      </div>
    </Section>
  );
}

/** What was just added, with the way back. */
export function Added({ title, line, onUndo }: { title: string; line: string; onUndo: () => void }) {
  return (
    <div role="status" className="mb-6 flex items-center gap-3.5 rounded-2xl border border-app-border bg-app-surface p-4">
      <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-white"><Check className="h-5 w-5" strokeWidth={2.75} /></span>
      <span className="min-w-0 flex-1"><span className="block text-[16px] font-bold text-app-text">{title}</span><span className="block text-[14px] text-app-text-secondary">{line}</span></span>
      <button type="button" onClick={onUndo} className={`min-h-[44px] rounded-lg px-3 text-[15px] font-semibold text-primary-600 hover:underline ${FOCUS}`}>Undo</button>
    </div>
  );
}

/** A face, by its first letter. */
export function Face({ letter, tone = 0, className = '' }: { letter: string; tone?: number; className?: string }) {
  const tones = ['bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200', 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200', 'bg-pink-100 text-pink-800 dark:bg-pink-900/50 dark:text-pink-200', 'bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-200'];
  return <span aria-hidden className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[17px] font-bold ring-2 ring-app-surface ${tones[tone % tones.length]} ${className}`}>{letter}</span>;
}

/** What sends a message, listed: asked one at a time. */
export function ThenOneAtATime({ rows, note }: { rows: { id: string; look?: Look; lead?: ReactNode; title: string; line: string; onOpen: () => void }[]; note: string }) {
  return (
    <Section title="Then, one at a time">
      <RowList>{rows.map((row) => <Row key={row.id} look={row.look} lead={row.lead} title={row.title} line={row.line} onOpen={row.onOpen} />)}</RowList>
      <p className="mt-2 px-1 text-[14px] text-app-text-secondary">{note}</p>
    </Section>
  );
}

/** The one being asked now. */
export function OneAtATime({ people, title, line, words, yes, no, after }: { people: string[]; title: string; line: string; words?: string; yes: DecisionButton; no: DecisionButton; after: string | null }) {
  return (
    <Section title="Now, one at a time">
      <div className="rounded-2xl border border-app-border bg-app-surface p-4" aria-live="polite">
        <div className="flex items-start gap-3.5">
          <span className="flex shrink-0 -space-x-3">{people.map((name, i) => <Face key={name} letter={name[0]} tone={i} />)}</span>
          <div className="min-w-0"><h3 className="break-words text-[18px] font-bold leading-6 text-app-text">{title}</h3><p className="mt-0.5 text-[15px] text-app-text-secondary">{line}</p></div>
        </div>
        {words ? <blockquote className="mt-4 rounded-2xl bg-app-surface-sunken p-4 text-[16px] leading-7 text-app-text dark:bg-app-surface-raised">{words}</blockquote> : null}
        <div className="mt-4 flex flex-wrap gap-2.5"><ActionButton button={yes} look={FILLED_BUTTON} className="flex-1 basis-32" /><ActionButton button={no} look={SOFT_BUTTON} className="flex-1 basis-32" /></div>
      </div>
      {after ? <p className="mt-3 text-center text-[14px] text-app-text-secondary">{after}</p> : null}
    </Section>
  );
}
