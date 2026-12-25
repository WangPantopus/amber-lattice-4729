'use client';

// "Weekend schedule" (10B, drawings 74B to 76; contract 10, section 9). The sums, the words and the states are the server's: nothing is
// added up here, and no state is drawn as another. With room for both, a job opens beside its days with what it leaves.

import { useState } from 'react';
import type { deals } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON, FOCUS, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { webPathForAppLink } from '@/lib/appLinks';
import { Caption, InfoCard, Lines, Note, SheetButtons } from '../parts';

const LOOK: Record<string, { box: string; line: string; read: string }> = {
  paid: { box: 'border-green-200 bg-app-success-bg', line: 'text-app-success', read: 'Paid' }, done: { box: 'border-app-border bg-app-surface', line: 'text-app-success', read: 'Done, not paid yet' }, booked: { box: 'border-app-border bg-app-surface', line: 'text-app-success', read: 'Booked' },
  waiting: { box: 'border-app-border bg-app-surface', line: 'text-primary-700', read: 'Not booked. Your bid is waiting' }, suggested: { box: 'border-dashed border-app-border-strong bg-transparent', line: 'text-primary-700', read: 'Not booked. A suggestion' }, problem: { box: 'border-amber-300 bg-amber-50', line: 'text-app-warning', read: 'Not counted' },
};

export default function Schedule({ schedule }: { schedule: deals.WeekendSchedule }) {
  const [open, setOpen] = useState<string | null>(null);
  const jobs = schedule.breakdown.jobs;
  const one = open ? jobs.find((job) => job.gig_id === open) ?? null : null;
  const all = open === 'all';
  const go = webPathForAppLink(schedule.button?.link);
  return (
    <section aria-labelledby="schedule" className="space-y-4" data-testid="schedule">
      <h3 id="schedule" className="break-words px-1 text-[22px] font-bold leading-8 text-app-text">{schedule.title}</h3>
      <Lines rows={schedule.money.map((row) => ({ label: row.label, value: row.value }))} testId="schedule.money" />
      <p className="px-1 text-[16px] font-semibold leading-6 text-app-text" data-testid="schedule.line">{schedule.line}</p>
      {schedule.days.map((day) => (
        <div key={day.day} className="space-y-2" data-testid={`schedule.${day.day}`}>
          <Caption>{day.day}</Caption>
          <ul className="space-y-2">
            {day.rows.map((row) => {
              const look = LOOK[row.state] ?? LOOK.waiting;
              const href = webPathForAppLink(row.link);
              const inside = (
                <>
                  <span className="block break-words text-[16px] font-bold leading-6 text-app-text">{row.time_line} · {row.title}{href ? <span aria-hidden> ›</span> : null}</span>
                  <span className={`block text-[15px] font-semibold leading-5 ${look.line}`}><span className="sr-only">{look.read}. </span>{row.line}</span>
                </>
              );
              const box = `block rounded-xl border-2 px-3.5 py-3 ${look.box}`;
              return <li key={`${row.gig_id}:${row.state}`} data-testid="schedule.job" data-state={row.state}>{href ? <Link href={href} className={`${box} transition hover:brightness-95 ${FOCUS}`}>{inside}</Link> : <div className={box}>{inside}</div>}</li>;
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
            {(one ? [one] : jobs).map((job) => <div key={`${job.gig_id}:${job.state}`} className="space-y-1.5"><h3 className="px-1 text-[16px] font-bold leading-6 text-app-text">{job.title}</h3><p className="px-1 text-[14px] leading-5 text-app-text-secondary">{(LOOK[job.state] ?? LOOK.waiting).read}</p><Lines rows={job.rows} /></div>)}
            {jobs.length ? null : <InfoCard tone="plain" title="Nothing to break down yet." />}
            <SheetButtons><button type="button" onClick={() => setOpen(null)} className={`w-full justify-center ${TEXT_BUTTON}`}>Close</button></SheetButtons>
          </div>
        ),
      }} />
    </section>
  );
}
