'use client';

// "Weekend schedule" (10B, drawings 74B to 76; contract 10, section 9). The sums, the words and the states are the server's: nothing is
// added up here, and no state is drawn as another. With room for both, a job opens beside its days with what it leaves.

import { useState } from 'react';
import type { deals } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON, FOCUS, QUIET_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { webPathForAppLink } from '@/lib/appLinks';
import { Caption, InfoCard, Lines, Note, SheetButtons } from '../parts';

const LOOK: Record<string, { box: string; line: string; read: string }> = {
  paid: { box: 'border-green-200 bg-app-success-bg', line: 'text-app-success', read: 'Paid' }, done: { box: 'border-app-border bg-app-surface', line: 'text-app-success', read: 'Done, not paid yet' }, booked: { box: 'border-app-border bg-app-surface', line: 'text-app-success', read: 'Booked' },
  waiting: { box: 'border-app-border bg-app-surface', line: 'text-primary-700', read: 'Not booked. Your bid is waiting' }, suggested: { box: 'border-dashed border-app-border-strong bg-transparent', line: 'text-primary-700', read: 'Not booked. A suggestion' }, problem: { box: 'border-amber-300 bg-amber-50', line: 'text-app-warning', read: 'Not counted' },
};

type Job = deals.WeekendSchedule['breakdown']['jobs'][number];
const dayOf = (schedule: deals.WeekendSchedule, gigId: string) => schedule.days.find((day) => day.rows.some((row) => row.gig_id === gigId)) ?? null;
const rowOf = (schedule: deals.WeekendSchedule, gigId: string) => dayOf(schedule, gigId)?.rows.find((row) => row.gig_id === gigId) ?? null;
/** The one the page's button is about, else the first. */
export const firstJob = (schedule: deals.WeekendSchedule): string | null => (schedule.days.flatMap((day) => day.rows).find((row) => row.link === schedule.button?.link) ?? schedule.breakdown.jobs[0])?.gig_id ?? null;

/** What one job leaves. */
function JobMoney({ job }: { job: Job }) {
  return <div className="space-y-1.5"><h3 className="break-words px-1 text-[16px] font-bold leading-6 text-app-text">{job.title}</h3><p className="px-1 text-[14px] leading-5 text-app-text-secondary">{(LOOK[job.state] ?? LOOK.waiting).read}</p><Lines rows={job.rows} /></div>;
}
/** The way to it: the plan's own button where it is the one that waits, else the task. */
function JobWay({ schedule, gigId }: { schedule: deals.WeekendSchedule; gigId: string }) {
  const row = rowOf(schedule, gigId);
  const href = webPathForAppLink(row?.link);
  if (!row || !href) return null;
  return row.link === schedule.button?.link ? <Link href={href} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="job.go">{schedule.button.label}</Link> : <Link href={href} className={`w-full ${QUIET_BUTTON}`} data-testid="job.go">See the task</Link>;
}
/** Beside the days, where there is room (drawing 76). */
export function JobBeside({ schedule, gigId }: { schedule: deals.WeekendSchedule; gigId: string }) {
  const job = schedule.breakdown.jobs.find((one) => one.gig_id === gigId);
  const row = rowOf(schedule, gigId);
  if (!job || !row) return <p className="px-2 py-16 text-center text-[16px] text-app-text-secondary">Choose a job to see what it leaves.</p>;
  const look = LOOK[row.state] ?? LOOK.waiting;
  return (
    <section aria-labelledby="schedule-job" className="space-y-4" data-testid="schedule.beside" data-state={row.state}>
      <div className="space-y-0.5">
        <Caption>{dayOf(schedule, gigId)?.day}</Caption>
        <h2 id="schedule-job" className="break-words px-1 text-[22px] font-bold leading-8 text-app-text">{job.title}</h2>
        <p className="px-1 text-[15px] leading-6 text-app-text-secondary">{row.time_line}</p>
        <p className={`px-1 text-[15px] font-semibold leading-6 ${look.line}`}>{row.line}</p>
      </div>
      {row.state === 'suggested' ? <InfoCard title="Not booked yet" line="Each job needs your own yes." /> : null}
      <Lines rows={job.rows} testId="schedule.besideRows" />
      <JobWay schedule={schedule} gigId={gigId} />
    </section>
  );
}

/** `picked` and `onPick`: a job opens beside the days. Without them it opens what it leaves, over the page. */
export default function Schedule({ schedule, picked = null, onPick }: { schedule: deals.WeekendSchedule; picked?: string | null; onPick?: (gigId: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const jobs = schedule.breakdown.jobs;
  const one = open ? jobs.find((job) => job.gig_id === open) ?? null : null;
  const all = open === 'all';
  // Beside the days it stands under its job.
  const go = onPick && picked && rowOf(schedule, picked)?.link === schedule.button?.link ? null : webPathForAppLink(schedule.button?.link);
  return (
    <section aria-labelledby="schedule" className="space-y-4" data-testid="schedule">
      <h3 id="schedule" className="break-words px-1 text-[22px] font-bold leading-8 text-app-text">{schedule.title}</h3>
      <Lines rows={schedule.money.map((row) => ({ label: row.label, value: row.value }))} testId="schedule.money" />
      {/* The goal is reached, or there are as many jobs as they wanted: nothing has to be changed. */}
      {schedule.line.endsWith('I stopped looking.') ? <InfoCard tone="good" title={schedule.line} testId="schedule.line" /> : <p className="px-1 text-[16px] font-semibold leading-6 text-app-text" data-testid="schedule.line">{schedule.line}</p>}
      {schedule.days.map((day) => (
        <div key={day.day} className="space-y-2" data-testid={`schedule.${day.day}`}>
          <Caption>{day.day}</Caption>
          <ul className="space-y-2">
            {day.rows.map((row) => {
              const look = LOOK[row.state] ?? LOOK.waiting;
              const href = webPathForAppLink(row.link);
              const inside = (
                <>
                  <span className="block break-words text-[16px] font-bold leading-6 text-app-text">{row.time_line} · {row.title}{onPick || !href ? null : <span aria-hidden> ›</span>}</span>
                  <span className={`block text-[15px] font-semibold leading-5 ${look.line}`}><span className="sr-only">{look.read}. </span>{row.line}</span>
                </>
              );
              const on = !!onPick && row.gig_id === picked;
              const box = `block w-full rounded-xl border-2 px-3.5 py-3 text-left ${on ? (row.state === 'suggested' ? 'border-dashed border-primary-600 bg-transparent' : 'border-primary-600 bg-primary-50') : look.box}`;
              const reach = `${box} transition hover:brightness-95 ${FOCUS}`;
              const known = jobs.some((job) => job.gig_id === row.gig_id);
              return <li key={`${row.gig_id}:${row.state}`} data-testid="schedule.job" data-state={row.state}>{known ? <button type="button" onClick={() => (onPick ?? setOpen)(row.gig_id)} aria-pressed={onPick ? on : undefined} aria-haspopup={onPick ? undefined : 'dialog'} className={reach}>{inside}</button> : href ? <Link href={href} className={reach}>{inside}</Link> : <div className={box}>{inside}</div>}</li>;
            })}
          </ul>
          {day.gap_line ? <Note>{day.gap_line}</Note> : null}
        </div>
      ))}
      <Note testId="schedule.note">{schedule.note}</Note>
      {schedule.button && go ? <Link href={go} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="schedule.go">{schedule.button.label}</Link> : null}
      {jobs.length ? <button type="button" onClick={() => setOpen('all')} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="schedule.breakdown">See earnings breakdown</button> : null}
      <DecisionSheet onClose={() => setOpen(null)} opened={!one && !all ? null : {
        kind: 'other', name: 'breakdown', body: (id) => (
          <div className="space-y-3.5" data-testid="breakdown">
            <h2 id={id} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{schedule.breakdown.title}</h2>
            {(one ? [one] : jobs).map((job) => <JobMoney key={`${job.gig_id}:${job.state}`} job={job} />)}
            {jobs.length ? null : <InfoCard tone="plain" title="Nothing to break down yet." />}
            <SheetButtons>{one ? <JobWay schedule={schedule} gigId={one.gig_id} /> : null}<button type="button" onClick={() => setOpen(null)} className={`w-full justify-center ${TEXT_BUTTON}`}>Close</button></SheetButtons>
          </div>
        ),
      }} />
    </section>
  );
}
