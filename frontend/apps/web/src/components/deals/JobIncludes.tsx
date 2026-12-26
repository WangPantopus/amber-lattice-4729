'use client';

// "What must the job include?" (screen 11): the category's own list, what the description names already ticked, and for
// something to bring, whose it is. The list, its words and what is ticked first come from the server (contract, section 3).

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { deals } from '@pantopus/api';
import { FOCUS, QUIET_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import Link from '@/components/takenCareOf/OnlineLink';
import { preferencePath } from './learn/paths';
import SuggestionCard from './learn/SuggestionCard';
import { Choice, InfoCard, Note, numberWord } from './parts';
import { NOT_LOADED, statusOf } from './words';

/** What the person has done to the list. Kept with a draft. */
export interface JobTaps { ticked: Record<string, boolean>; mine: Record<string, boolean>; skipped: boolean }
export const NO_TAPS: JobTaps = { ticked: {}, mine: {}, skipped: false };

/** An existing task's own list: nothing is ticked for it. */
export const tapsOf = (rows: deals.RequirementRow[]): JobTaps => ({
  ticked: Object.fromEntries(rows.map((row) => [row.key, true])), mine: Object.fromEntries(rows.filter((row) => row.by === 'poster').map((row) => [row.key, true])), skipped: rows.length === 0,
});

/** One row the helper is asked for. */
export interface Asked { key: string; label: string; short?: string; core?: boolean; /** "supply", "work" or "fee". */ kind?: string; /** Inside a sentence: "haul-away". */ noun?: string }

export interface JobIncludesState {
  /** There is a list for this kind of job. */
  shown: boolean;
  list: deals.JobList | null;
  failed: boolean;
  retry: () => void;
  isOn: (item: deals.JobItem) => boolean;
  isMine: (item: deals.JobItem) => boolean;
  full: boolean;
  tap: (key: string, on: boolean) => void;
  setMine: (key: string, mine: boolean) => void;
  skipped: boolean;
  setSkipped: (skipped: boolean) => void;
  /** For the task: in the list's order. undefined while there is no list, so the task says nothing about it. */
  requirements: deals.Requirement[] | undefined;
  /** What the helper is asked for, in full. */
  asked: Asked[];
  /** Every row as everyone reads it. */
  rows: string[];
}

/** `own`: the task exists already, so its words tick nothing. */
export function useJobIncludes({ on, category, text, taps, onTaps, own = false }: { on: boolean; category: string; text: string; taps: JobTaps; onTaps: (next: JobTaps) => void; own?: boolean }): JobIncludesState {
  const client = useQueryClient();
  const [list, setList] = useState<deals.JobList | null>(null);
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  const wanted = on && category && category !== 'General' ? category : null;
  const words = own ? '' : text;
  // Another kind of job: the old list is not this one's.
  const mine = list && list.category === wanted ? list : null;
  const waits = !!mine;
  useEffect(() => {
    if (!wanted) return undefined;
    let current = true;
    // The first list at once, then as the person writes.
    const timer = setTimeout(() => {
      deals.getJobList(wanted, words).then((next) => { if (current) { setList({ ...next, category: wanted }); setFailed(false); } }, (error) => {
        if (!current) return;
        if (statusOf(error) === 404) void client.invalidateQueries({ queryKey: ['featureFlag', 'gig_scope'] });
        else setFailed(true);
      });
    }, waits ? 600 : 0);
    return () => { current = false; clearTimeout(timer); };
    // Only another list, other words or "Try again" read it; an answer doesn't.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, words, again, client]);

  const picked = useMemo(() => {
    if (!mine) return new Set<string>();
    const keys = mine.items.filter((item) => taps.ticked[item.key] ?? (!own && item.picked)).map((item) => item.key);
    return new Set(keys.slice(0, mine.max));
  }, [mine, taps, own]);
  const isOn = useCallback((item: deals.JobItem) => picked.has(item.key), [picked]);
  const isMine = useCallback((item: deals.JobItem) => item.kind === 'supply' && !!taps.mine[item.key], [taps]);
  const chosen = useMemo(() => (mine && !taps.skipped ? mine.items.filter(isOn) : []), [mine, taps.skipped, isOn]);
  const requirements = useMemo(() => (mine?.items.length ? chosen.map((item): deals.Requirement => ({ key: item.key, by: isMine(item) ? 'poster' : 'helper' })) : undefined), [mine, chosen, isMine]);
  const asked = useMemo(() => chosen.filter((item) => !isMine(item)).map(({ key, label, short, core, kind, noun }): Asked => ({ key, label, short, core, kind, noun })), [chosen, isMine]);
  const rows = useMemo(() => chosen.map((item) => (isMine(item) ? `The poster has: ${(item.short ?? item.label).toLowerCase()}` : item.label)), [chosen, isMine]);
  return {
    shown: !!wanted && (mine ? mine.items.length > 0 : failed),
    list: mine, failed: failed && !mine, retry: () => { setFailed(false); setAgain((n) => n + 1); },
    isOn, isMine, full: !!mine && picked.size >= mine.max,
    tap: (key, ticked) => onTaps({ ...taps, ticked: { ...taps.ticked, [key]: ticked } }),
    setMine: (key, value) => onTaps({ ...taps, mine: { ...taps.mine, [key]: value } }),
    skipped: taps.skipped, setSkipped: (skipped) => onTaps({ ...taps, skipped }),
    requirements, asked, rows,
  };
}

/** "them" for a rake and bags, "it" for a mower. */
const pronoun = (item: deals.JobItem) => (/s$/i.test(item.poster_label ?? item.label) ? 'them' : 'it');

export default function JobIncludes({ job, own = false, bids = 0 }: { job: JobIncludesState; own?: boolean; /** Bids that wait on a posted task: a change asks each helper to look again. */ bids?: number }) {
  if (!job.shown) return null;
  if (job.failed) {
    return <Note>{NOT_LOADED} <button type="button" onClick={job.retry} className={TEXT_BUTTON}>Try again</button></Note>;
  }
  const items = job.list?.items ?? [];
  const some = items.some((item) => item.picked);
  return (
    <fieldset className="min-w-0 space-y-2.5" data-testid="jobIncludes">
      <legend className="mb-1 text-[17px] font-bold text-app-text">What must the job include?</legend>
      {job.skipped ? (
        <button type="button" onClick={() => job.setSkipped(false)} className={`w-full ${QUIET_BUTTON}`} data-testid="jobIncludes.open">Say what it must include</button>
      ) : (
        <>
          <Note>{own ? 'Tap to change it.' : some ? 'I ticked what your description names. Tap to change it.' : 'Tap what the job needs.'}</Note>
          {items.map((item) => {
            const on = job.isOn(item);
            const mine = job.isMine(item);
            const it = pronoun(item);
            return (
              <Choice key={item.key} on={on} title={on && mine ? item.poster_label ?? item.label : item.label} disabled={!on && job.full} onChange={(next) => job.tap(item.key, next)} testId={`jobIncludes.${item.key}`}
                under={on && item.from_memory ? (
                  <>{item.from_memory.line} <Link href={preferencePath(item.from_memory.memory_id)} className={`min-h-[28px] rounded font-semibold text-primary-600 hover:underline ${FOCUS}`}>See this preference</Link></>
                ) : on && item.kind === 'supply' && item.poster_label ? (
                  <>
                    {mine ? 'Helpers see that. ' : `The helper brings ${it}. `}
                    <button type="button" onClick={() => job.setMine(item.key, !mine)} className={`min-h-[28px] rounded font-semibold text-primary-600 hover:underline ${FOCUS}`}>{mine ? `The helper brings ${it}` : `I have ${it}`} <span aria-hidden>›</span></button>
                  </>
                ) : null} />
            );
          })}
          {!own && job.list?.suggestion ? <SuggestionCard key={job.list.suggestion.seen} suggestion={job.list.suggestion} onAnswered={(answer) => { const row = job.list?.suggestion?.id.split(':').pop(); if (answer !== 'no' && row) job.tap(row, true); }} /> : null}
          {job.full ? <Note>That’s {numberWord(job.list?.max ?? 6).toLowerCase()}, the most a job can list.</Note> : null}
          <InfoCard title="Helpers answer each one" line="They say included, not included or unsure. Notes don’t count as a yes." />
          {bids > 0 ? <Note>When you change this, everyone who sent a bid is asked to check it.</Note> : null}
          <button type="button" onClick={() => job.setSkipped(true)} className={TEXT_BUTTON} data-testid="jobIncludes.skip">{own ? 'Leave this out' : 'Skip this'}</button>
        </>
      )}
    </fieldset>
  );
}
