'use client';

import { Card } from '../parts';
import { clock } from './OfferPreview';

type Job = { id: string; what: string; start: string; end: string; time_text: string };
const at = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** One day of a crew's calendar in Pantopus: its jobs, and where a trip would go. Phone jobs aren't on it. */
export default function DayStrip({ date, from = null, to = null, jobs, label = '' }: { date: string; from?: string | null; to?: string | null; jobs: Job[]; label?: string }) {
  const times = [...jobs.flatMap((job) => [at(job.start), at(job.end)]), ...(from && to ? [at(from), at(to)] : [])];
  const [first, last] = [Math.min(8 * 60, ...times), Math.max(17 * 60, ...times)];
  const place = (a: string, b: string) => ({ left: `${((at(a) - first) / (last - first)) * 100}%`, width: `${Math.max(1.5, ((at(b) - at(a)) / (last - first)) * 100)}%` });
  const hour = (minutes: number) => clock(`${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`);
  const day = new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
  return (
    <Card title={day}>
      <div aria-hidden className="space-y-1.5">
        {from && to && <div className="relative h-9 rounded-lg bg-app-surface-sunken"><span className="absolute inset-y-0 grid place-items-center overflow-hidden whitespace-nowrap rounded-lg border border-dashed border-app-business bg-app-business-bg text-xs font-semibold text-app-business" style={place(from, to)}>{label}</span></div>}
        <div className="relative h-9 rounded-lg bg-app-surface-sunken">{jobs.map((job) => <span key={job.id} className="absolute inset-y-0 rounded-lg border border-app-surface bg-app-text-secondary/60" style={place(job.start, job.end)} />)}</div>
        <div className="flex justify-between text-xs text-app-text-secondary"><span>{hour(first)}</span><span>{hour(last)}</span></div>
      </div>
      {jobs.length > 0 ? <ul className="mt-3 divide-y divide-app-border-subtle">{jobs.map((job) => <li key={job.id} className="flex flex-wrap justify-between gap-x-3 py-2 text-sm leading-5"><span className="min-w-[min(8rem,100%)] flex-1 break-words text-app-text">{job.what}</span><span className="flex-none text-app-text-secondary">{job.time_text}</span></li>)}</ul>
        : <p className="mt-3 text-sm leading-5 text-app-text-secondary">Nothing is on your Pantopus calendar that day.</p>}
    </Card>
  );
}
