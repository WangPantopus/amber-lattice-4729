'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ChevronLeft, ChevronRight, Info } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { apiError } from '@/components/money/money';
import { isServerBehind } from '@/lib/optionalRead';
import { NotMine } from '../lostTap';
import { Card, Fact, Field, Problem, TextInput, crewButton, quietButton, secondaryButton } from '../parts';
import { dayFromNow } from './DayForm';
import { clock } from './OfferPreview';
import DayStrip from './DayStrip';
import ConnectedCalendars from './ConnectedCalendars';
import { useCrewTeams } from './RouteTeam';
import { useCrewAccess } from './useCrewAccess';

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

const scheduleLabels: Record<crewDays.CrewScheduleSpan['kind'], string> = {
  crew_day: 'Crew Day', moved_visit: 'Moved visit', appointment: 'Appointment', request: 'Request', calendar: 'Busy',
};

function TeamWeek({ businessId, date, again }: { businessId: string; date: string; /** Counts up whenever somebody comes back to the page: read once more. */ again: number }) {
  const [schedule, setSchedule] = useState<crewDays.CrewSchedule | null>(null);
  const [problem, setProblem] = useState('');
  const [request, setRequest] = useState(0);
  useEffect(() => {
    let live = true;
    crewDays.teamSchedule(businessId, date).then((result) => {
      if (live) { setSchedule(result); setProblem(''); }
    }).catch((error) => {
      if (!live) return;
      const { message, status } = apiError(error);
      // Refused: the teams' hours go. A busy server or a lost line keeps them, and says so.
      if ([401, 403, 404, 410].includes(status ?? 0)) setSchedule(null);
      setProblem(message);
    });
    return () => { live = false; };
  }, [businessId, date, request, again]);
  const unread = problem && <div><Problem>{schedule ? `${problem} What you see may be a little old.` : problem}</Problem><button type="button" className={secondaryButton} onClick={() => setRequest((n) => n + 1)}>Try again</button></div>;
  if (!schedule) return unread || <p role="status" className="text-sm text-app-text-secondary">Checking the teams…</p>;
  const spans = (list: crewDays.CrewScheduleSpan[]) => <ul className="divide-y divide-app-border-subtle">
    {list.map((slot, i) => {
      const route = slot.kind === 'crew_day' || slot.kind === 'moved_visit';
      // An appointment and an imported busy period show only their hours.
      const label = route && slot.title ? slot.title : scheduleLabels[slot.kind] ?? 'Busy';
      return <li key={i} className="py-2 text-sm">
        <span className="block text-app-text-secondary">{slot.date_text}, {slot.time_text}</span>
        {route && slot.crew_day_id
          ? <Link className="font-semibold text-app-business hover:underline" href={`/app/businesses/${businessId}/crew-days/d/${slot.crew_day_id}`}>{label}{slot.kind === 'moved_visit' && ' · Moved visit'}</Link>
          : <span className="text-app-text">{label}</span>}
        {route && slot.shares.map((share) => <p key={share} className="mt-1 text-app-text-secondary">{share}</p>)}
      </li>;
    })}
  </ul>;
  return <section className="space-y-3">
    <h2 className="font-bold text-app-text">Seven days from the date above</h2>
    {unread}
    {!!schedule.business.length && <Card title="Everyone">{spans(schedule.business)}</Card>}
    {schedule.teams.map((team) => <Card key={team.id} title={team.name}>
      {team.spans.length ? spans(team.spans) : <p className="text-sm text-app-text-secondary">No separate work listed for this team.</p>}
    </Card>)}
    {date >= dayFromNow(0) && <Link href={`/app/businesses/${businessId}/crew-days/new?fill=1&date=${date}`} className={crewButton}>Plan a day for a team</Link>}
  </section>;
}

/** A day at a time: what a crew has on Pantopus, and the way to offer what is left. */
export default function CalendarPage({ businessId }: { businessId: string }) {
  const [revision, setRevision] = useState(0);
  const teams = useCrewTeams(businessId);
  const [date, setDate] = useState(() => dayFromNow(0));
  const [found, setFound] = useState<Awaited<ReturnType<typeof crewDays.crewJobs>> | null>(null);
  const [problem, setProblem] = useState('');
  // Refused, or somebody else signed in: the jobs go and stay away. The server tells a member who edits no days the same, and that member's own calendars below stand.
  const [closed, setClosed] = useState(false);
  const denied = useCallback(() => { setClosed(true); setFound(null); setProblem('You no longer have access to this page. Load it again to check.'); }, []);
  const { ask } = useCrewAccess(denied);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    const back = () => { if (document.visibilityState === 'visible') setAgain((n) => n + 1); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);
  useEffect(() => {
    let live = true;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
    ask(() => crewDays.crewJobs(businessId, date), isServerBehind).then((r) => { if (live) { setFound({ ...r, date }); setProblem(''); } }).catch((error) => { if (live && !(error instanceof NotMine)) setProblem(apiError(error).message); });
    return () => { live = false; };
  }, [businessId, date, revision, again, ask]);
  const past = date < dayFromNow(0);
  // With the times somebody is busy in a calendar outside Pantopus: a server that knows them sends them apart.
  const jobs = found?.date === date ? [...found.jobs, ...(found.calendar_times ?? []).filter((time) => !time.other_team).map((time, i) => ({ ...time, id: `calendar-${i}` }))] : null;
  const free = jobs && !past ? longest(jobs) : null;
  return (
    <div className="mx-auto max-w-2xl space-y-5 px-4 py-4">
      <div><Link href={businessTabHref(businessId, 'crew-days')} className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Crew Days</Link><h1 className="mt-1 text-2xl font-bold tracking-tight text-app-text">Your calendar</h1></div>
      <div className="flex flex-wrap items-end gap-2">
        <button type="button" aria-label="The day before" className={`${secondaryButton} !w-12 flex-none !px-0`} onClick={() => setDate(move(date, -1))}><ChevronLeft className="h-5 w-5" aria-hidden /></button>
        <div className="min-w-[min(9rem,100%)] flex-1"><Field label="Day">{(p) => <TextInput {...p} type="date" value={date} onChange={(e) => { if (e.target.value) setDate(e.target.value); }} />}</Field></div>
        <button type="button" aria-label="The day after" className={`${secondaryButton} !w-12 flex-none !px-0`} onClick={() => setDate(move(date, 1))}><ChevronRight className="h-5 w-5" aria-hidden /></button>
      </div>
      <Problem>{problem}</Problem>
      {jobs ? <DayStrip date={date} jobs={jobs} /> : !problem && <p role="status" className="text-sm text-app-text-secondary">Reading that day…</p>}
      {!closed && teams.page?.teams.length ? <TeamWeek key={businessId + date + revision} businessId={businessId} date={date} again={again} /> : null}
      {teams.error && <div className="space-y-2.5"><Problem>{teams.error}</Problem><button type="button" className={secondaryButton} onClick={teams.refresh}>Try again</button></div>}
      {!teams.loading && !teams.error && !teams.page?.teams.length && found?.date === date && !past && (free ? (
        <div className="space-y-2.5"><p className="text-sm leading-5 text-app-text-strong">Longest free stretch: {clock(free[0])} to {clock(free[1])}.</p>
          <Link href={`/app/businesses/${businessId}/crew-days/new?fill=1&date=${date}&from=${free[0]}&to=${free[1]}`} className={crewButton}>Fill this gap</Link></div>
      ) : <p className="text-sm leading-5 text-app-text-strong">No free hour is left between 8 AM and 5 PM.</p>)}
      <ConnectedCalendars key={`${businessId}:${closed}`} businessId={businessId} updated={() => { setFound(null); setRevision((n) => n + 1); }} />
      <ul className="space-y-2.5"><Fact icon={Info}>Only work booked through Pantopus is here. Phone jobs aren&apos;t.</Fact><Fact icon={Info}>A home fits only in one unbroken stretch. Two short gaps don&apos;t add up.</Fact></ul>
    </div>
  );
}
