'use client';

// What Pantopus is doing and what it did (drawing 84; 19-short-sheet-contract.md, section 2). Only what is on record, in the server's sentences:
// nothing is counted, added up or kept here. What isn't known isn't said, and never stands as a zero.

import { useState } from 'react';
import type { deals } from '@pantopus/api';
import { Section, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { InfoCard } from './parts';
import { dealPath } from './paths';

const SHOWN = 5;
const timeOf = (at: string) => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const isToday = (at: string) => new Date(at).toDateString() === new Date().toDateString();

/** "12 listings checked · 3 matches · Negotiating with 2 sellers · Best current total $230". */
export const factsOf = (progress: deals.Progress) => progress.facts.map((fact) => fact.text).join(' · ');

export function ProgressLine({ progress }: { progress?: deals.Progress | null }) {
  if (!progress?.facts.length) return null;
  return (
    <div className="rounded-2xl border border-app-border bg-app-surface px-4 py-3" data-testid="deal.progress">
      <p className="break-words text-[16px] font-semibold leading-6 text-app-text">{factsOf(progress)}</p>
      {progress.as_of ? <p className="text-[14px] leading-5 text-app-text-secondary">As of {isToday(progress.as_of) ? timeOf(progress.as_of) : new Date(progress.as_of).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}</p> : null}
    </div>
  );
}

/** One of those that something repeating started: stopping it stops only this one (10-learning-contract.md, section 8). */
export function StartedBy({ repeatId }: { repeatId?: string | null }) {
  return repeatId ? <InfoCard tone="plain" title="It repeats" line="This is one of them. Stopping it here stops only this one." href={dealPath(repeatId)} testId="deal.startedBy" /> : null;
}

/** What happened, newest first. A few at a time. */
export default function Trail({ history, title = 'What happened' }: { history: { at: string; day: string; line: string }[]; title?: string }) {
  const [all, setAll] = useState(false);
  if (!history.length) return null;
  const shown = all ? history : history.slice(0, SHOWN);
  return (
    <Section title={title}>
      <ol className="divide-y divide-app-border-subtle rounded-2xl border border-app-border bg-app-surface" data-testid="deal.trail">
        {shown.map((one, i) => <li key={`${one.at}:${i}`} className="flex flex-wrap items-baseline gap-x-3 px-4 py-3"><time dateTime={one.at} className="w-20 shrink-0 text-[14px] font-semibold leading-6 text-app-text-secondary">{isToday(one.at) ? timeOf(one.at) : one.day}</time><span className="min-w-0 flex-1 basis-44 break-words text-[15px] leading-6 text-app-text">{one.line}</span></li>)}
      </ol>
      {history.length > shown.length ? <button type="button" onClick={() => setAll(true)} className={TEXT_BUTTON} data-testid="deal.trail.more">Show earlier</button> : null}
    </Section>
  );
}
