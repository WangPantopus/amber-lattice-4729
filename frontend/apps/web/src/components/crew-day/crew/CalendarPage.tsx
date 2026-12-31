'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ChevronLeft, ChevronRight, Info } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { apiError } from '@/components/money/money';
import { Fact, Field, Problem, TextInput, crewButton, quietButton, secondaryButton } from '../parts';
import { dayFromNow } from './DayForm';
import { clock } from './OfferPreview';
import DayStrip from './DayStrip';

const move = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
/** The longest unbroken free stretch of a working day (8 to 5), an hour at least. */
const longest = (jobs: { start: string; end: string }[]) => {
  let [at, best] = ['08:00', null as [string, string] | null];
  const take = (from: string, to: string) => { if (minutes(to) - minutes(from) >= Math.max(60, best ? minutes(best[1]) - minutes(best[0]) + 1 : 0)) best = [from, to]; };
  for (const job of [...jobs].sort((a, b) => a.start.localeCompare(b.start))) { take(at, job.start < '17:00' ? job.start : '17:00'); if (job.end > at) at = job.end; }
  take(at, '17:00');
  return best as [string, string] | null;
};

/** A day at a time: what a crew has on Pantopus, and the way to offer what is left. */
export default function CalendarPage({ businessId }: { businessId: string }) {
  const [date, setDate] = useState(() => dayFromNow(0));
  const [found, setFound] = useState<Awaited<ReturnType<typeof crewDays.crewJobs>> | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    let live = true;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
    crewDays.crewJobs(businessId, date).then((r) => { if (live) { setFound({ ...r, date }); setProblem(''); } }).catch((error) => { if (live) setProblem(apiError(error).message); });
    return () => { live = false; };
  }, [businessId, date]);
  const past = date < dayFromNow(0);
  const free = found?.date === date && !past ? longest(found.jobs) : null;
  return (
    <div className="mx-auto max-w-2xl space-y-5 px-4 py-4">
      <div><Link href={businessTabHref(businessId, 'crew-days')} className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Crew Days</Link><h1 className="mt-1 text-2xl font-bold tracking-tight text-app-text">Your calendar</h1></div>
      <div className="flex flex-wrap items-end gap-2">
        <button type="button" aria-label="The day before" className={`${secondaryButton} !w-12 flex-none !px-0`} onClick={() => setDate(move(date, -1))}><ChevronLeft className="h-5 w-5" aria-hidden /></button>
        <div className="min-w-[min(9rem,100%)] flex-1"><Field label="Day">{(p) => <TextInput {...p} type="date" value={date} onChange={(e) => { if (e.target.value) setDate(e.target.value); }} />}</Field></div>
        <button type="button" aria-label="The day after" className={`${secondaryButton} !w-12 flex-none !px-0`} onClick={() => setDate(move(date, 1))}><ChevronRight className="h-5 w-5" aria-hidden /></button>
      </div>
      <Problem>{problem}</Problem>
      {found?.date === date ? <DayStrip date={date} jobs={found.jobs} /> : !problem && <p role="status" className="text-sm text-app-text-secondary">Reading that day…</p>}
      {found?.date === date && !past && (free ? (
        <div className="space-y-2.5"><p className="text-sm leading-5 text-app-text-strong">Longest free stretch: {clock(free[0])} to {clock(free[1])}.</p>
          <Link href={`/app/businesses/${businessId}/crew-days/new?fill=1&date=${date}&from=${free[0]}&to=${free[1]}`} className={crewButton}>Fill this gap</Link></div>
      ) : <p className="text-sm leading-5 text-app-text-strong">No free hour is left between 8 AM and 5 PM.</p>)}
      <ul className="space-y-2.5"><Fact icon={Info}>Only work booked through Pantopus is here. Phone jobs aren&apos;t.</Fact><Fact icon={Info}>A home fits only in one unbroken stretch. Two short gaps don&apos;t add up.</Fact></ul>
    </div>
  );
}
