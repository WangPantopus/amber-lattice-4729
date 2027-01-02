'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarDays, CalendarPlus, ChartColumn, ChevronRight, Clock, FileText, Pencil, Plus, TrendingUp, Truck, Wallet } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { apiError } from '@/components/money/money';
import { dayFromNow } from './DayForm';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { Busy, Card, Chip, Field, Problem, Progress, StateCard, TextArea, crewButton, quietButton, secondaryButton } from '../parts';
import ConnectedCalendars from './ConnectedCalendars';
import { useCrewTeams } from './RouteTeam';
import { onlyPayouts } from './pilot';

/** What the first action is for, the same on every client. */
const FILL = 'Offer guaranteed visits around the jobs you have. One home is enough.';
const dayHref = (businessId: string, dayId: string) => `/app/businesses/${businessId}/crew-days/d/${dayId}`;

function DayRow({ businessId, day }: { businessId: string; day: crewDays.CrewDayCard }) {
  return (
    <Link href={dayHref(businessId, day.id)} className="block p-4 first:rounded-t-2xl last:rounded-b-2xl hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-app-business">
      <span className="flex items-start gap-3">
        {day.status === 'draft' ? <Pencil className="mt-0.5 h-5 w-5 flex-none text-app-business" aria-hidden /> : <Truck className="mt-0.5 h-5 w-5 flex-none text-app-business" aria-hidden />}
        <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><span className="font-semibold leading-6 text-app-text">{day.date_text}, {day.street_label}</span>{day.service_date === dayFromNow(0) && <Chip tone="info">Today</Chip>}<Chip tone={day.state.tone}>{day.state.label}</Chip>{day.needs_reply > 0 && <Chip tone="warn">{day.needs_reply} {day.needs_reply === 1 ? 'needs' : 'need'} a reply</Chip>}</span>
          <span className="block text-sm leading-5 text-app-text-secondary">{day.title}, {day.window_text}{day.team_name && ` · ${day.team_name}`}</span>
          <span className="mt-0.5 block text-sm leading-5 text-app-text-strong">{day.state.key === 'open' ? `${day.committed} of ${day.capacity} homes reserved` : day.state.title}</span></span>
        <ChevronRight className="mt-0.5 h-5 w-5 flex-none text-app-text-muted" aria-hidden />
      </span>
      {day.state.key === 'forming' && day.min_homes && <span className="mt-3 block">{day.state.progress ? <Progress committed={day.state.progress.done} needed={day.state.progress.of} label={day.state.title} /> : <Progress committed={Math.min(day.committed, day.min_homes)} needed={day.min_homes} />}</span>}
    </Link>
  );
}

const months = (list: string[]) => list.map((m) => (m === 'any' ? 'Any time' : new Date(`${m}-15T12:00:00`).toLocaleString('en-US', { month: 'long' }))).join(', ');

/** One home alone is never told, so "nobody" would say too much. */
export const FEW_YET = 'You read it here once several homes with a listed price say this works.';
const OFFER_TONE: Record<crewDays.CrewDayMyOffer['status'], crewDays.Tone> = { pending: 'info', chosen: 'warn', opened: 'good', expired: 'neutral', declined: 'neutral', withdrawn: 'neutral', closed: 'neutral' };

/** A street that wants this crew's work: how wide the interest is, in the server's words, and this crew's own offer. */
function StreetCard({ businessId, request, ready, checked, noPayouts, why, onPass }: { /** Only payouts are missing. */ noPayouts: boolean; businessId: string; request: crewDays.CrewDayStreet; ready: boolean; /** Pantopus checked this crew's documents: only then it may send offers. */ checked: boolean; /** What is missing for that, in the server's words. */ why: string | null; onPass: () => void }) {
  const mine = request.my_offer;
  const offers = Boolean(request.can_offer) && checked;
  // A pool takes an offer of a crew that can't be paid yet, too.
  const early = Boolean(request.pool && request.can_offer) && noPayouts;
  const live = mine && (mine.status === 'pending' || mine.status === 'chosen');
  // In a pool nobody chooses: the crew reads how many say yes, and opens its day itself.
  const pooled = mine?.pooled && mine.status === 'pending' ? mine : null;
  const setUp = `/app/businesses/${businessId}/crew-days/new?request=${request.id}`;
  return (
    <Card>
      <p className="font-semibold leading-6 text-app-text">{request.service_label} on {request.street_label}, {request.city}</p>
      <p className="text-sm leading-5 text-app-text-secondary">{[request.homes_text && !request.detail.includes(request.homes_text) ? request.homes_text : null, request.months_text ?? months(request.months), request.fit_text].filter(Boolean).join('. ')}. {request.detail}</p>
      {request.note && <p className="mt-1 text-sm leading-5 text-app-text-strong">“{request.note}”</p>}
      {request.asked_again && <p className="mt-2 text-sm font-medium leading-5 text-app-text">A home asks if you&apos;re still free. Send an offer again if you are.</p>}
      {mine && (
        <Link href={`/app/businesses/${businessId}/crew-days/offers/${mine.id}`} className="mt-3 flex items-start gap-2 rounded-xl border border-app-border p-3 hover:bg-app-hover">
          <span className="min-w-0 flex-1"><Chip tone={mine.group ? (mine.group.state === 'short' ? 'warn' : 'info') : mine.waits_for_pantopus ? 'info' : OFFER_TONE[mine.status] ?? 'neutral'}>{mine.group?.title ?? mine.title}</Chip><span className="mt-1 block text-sm leading-5 text-app-text-strong">{mine.date_text}, {mine.window_text}</span><span className="block text-sm leading-5 text-app-text-secondary">{mine.group ? mine.group.short?.until_text ?? mine.group.answer_by_text ?? mine.group.text : pooled ? mine.expires_text : mine.text}</span>{pooled && <span className="mt-1 block text-sm font-semibold leading-5 text-app-text">{pooled.works_text ?? FEW_YET}</span>}{pooled?.booking_open === false && pooled.open_text && <span className="mt-1 block text-sm leading-5 text-app-text-secondary">{pooled.open_text}</span>}{mine.yes_ahead?.given && <span className="mt-1 block text-sm leading-5 text-app-text-strong">{mine.yes_ahead.text}</span>}{mine.fits_text && <span className="block text-sm font-medium leading-5 text-app-text">{mine.fits_text}</span>}</span>
          <ChevronRight className="mt-0.5 h-5 w-5 flex-none text-app-text-muted" aria-hidden /></Link>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {pooled?.can_open && <Link href={`/app/businesses/${businessId}/crew-days/offers/${pooled.id}`} className={`${pooled.enough ? crewButton : secondaryButton} !w-auto`}>Open this day</Link>}
        {mine?.reserved_text && !mine.group && <span className="self-center text-sm font-semibold leading-5 text-app-text">{mine.reserved_text}</span>}
        {mine?.status === 'chosen' && <Link href={`/app/businesses/${businessId}/crew-days/offers/${mine.id}`} className={`${mine.waits_for_pantopus || mine.group?.waits_for_pantopus ? secondaryButton : crewButton} !w-auto`}>Check your calendar</Link>}
        {((ready && offers) || early) && <Link href={`/app/businesses/${businessId}/crew-days/new?offer=${request.id}`} className={`${crewButton} !w-auto`}>{mine ? 'Make another offer' : 'Make an offer'}</Link>}
        {ready && !live && <Link href={setUp} className={`${offers ? secondaryButton : crewButton} !w-auto`}>Set up a day</Link>}
        {ready && !checked && !live && (why || request.can_offer) && <p className="order-last w-full text-[0.8125rem] leading-5 text-app-text-secondary">{why ?? 'You can make offers here once Pantopus has checked your documents.'}</p>}
        {ready && offers && !live && <p className="order-last w-full text-[0.8125rem] leading-5 text-app-text-secondary">Homes compare offers first. A day you set up opens straight away.</p>}
        {!live && <button type="button" className={`${offers ? quietButton : secondaryButton} !w-auto`} onClick={onPass}>{request.any_crew ? 'Not for us' : <>Can&apos;t make it</>}</button>}
      </div>
    </Card>
  );
}

/** Orders → Crew Days: what needs the crew first, then its days. */
export default function CrewDaysTab({ businessId }: { businessId: string }) {
  const [list, setList] = useState<crewDays.CrewDayList | null>(null);
  const [problem, setProblem] = useState('');
  const [declining, setDeclining] = useState<crewDays.CrewDayStreet | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { setProblem(''); crewDays.crewList(businessId).then(setList).catch((error) => setProblem(apiError(error).message)); }, [businessId]);
  useEffect(load, [load]);
  // The season plan is off unless the server's switch is on: then it answers, and only then is it offered.
  const [season, setSeason] = useState(false);
  const mayPlan = Boolean(list?.can_edit);
  useEffect(() => { if (mayPlan) crewDays.readSeasonPlan(businessId).then(() => setSeason(true)).catch(() => setSeason(false)); }, [mayPlan, businessId]);
  const teams = useCrewTeams(list?.can_edit ? businessId : null);
  if (!list) return problem ? <Card><Problem>{problem}</Problem><button type="button" className={`${secondaryButton} mt-3`} onClick={load}>Try again</button></Card> : <p role="status" className="py-8 text-center text-sm text-app-text-secondary">Loading Crew Days…</p>;
  const rows = (days: crewDays.CrewDayCard[]) => <div className="divide-y divide-app-border-subtle rounded-2xl border border-app-border bg-app-surface">{days.map((day) => <DayRow key={day.id} businessId={businessId} day={day} />)}</div>;
  // Today, and what an earlier day still has open, stand apart from what is only coming.
  const now = dayFromNow(0);
  const today = list.active.filter((day) => day.service_date === now);
  const before = list.active.filter((day) => day.service_date < now);
  const later = list.active.filter((day) => day.service_date > now);
  // Days still to come that people can join: one that waits for an answer stands under "Needs you" and counts too.
  const filling = [...list.active, ...list.needs_you].some((day) => day.service_date > now && day.status === 'open');
  const group = (title: string, days: crewDays.CrewDayCard[]) => days.length > 0 && <section className="space-y-2.5"><h3 className="text-base font-bold text-app-text">{title}</h3>{rows(days)}</section>;
  // Homes that chose this crew wait for its answer, so they come before everything else.
  const needsAnswer = ({ my_offer: mine }: crewDays.CrewDayStreet) => (mine?.group ? !mine.group.waits_for_pantopus : mine?.status === 'chosen' && !mine.waits_for_pantopus) || Boolean(mine?.status === 'pending' && mine.pooled && mine.enough && mine.can_open);
  const chosen = list.requests.filter(needsAnswer);
  const looking = list.requests.filter((request) => !needsAnswer(request));
  const street = (request: crewDays.CrewDayStreet) => <StreetCard key={request.id} businessId={businessId} request={request} ready={list.readiness.ready} noPayouts={onlyPayouts(list.readiness)} checked={list.readiness.can_offer ?? list.readiness.documents_verified !== false} why={list.readiness.offer_text ?? null} onPass={() => { setNote(''); setDeclining(request); }} />;
  const empty = !chosen.length && !list.needs_you.length && !list.active.length && !list.drafts.length && !list.past.length;
  const decline = async () => {
    if (!declining) return;
    setBusy(true);
    try { await crewDays.declineRequest(declining.id, businessId, note.trim()); setDeclining(null); load(); } catch (error) { setProblem(apiError(error).message); }
    setBusy(false);
  };
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-xl font-bold text-app-text">Crew Days</h2><p className="text-sm leading-5 text-app-text-secondary">Serve several homes on one trip. From a customer new to you, Pantopus keeps {list.fee_pct}% of the price before tax and pays the card&apos;s fee. One who paid you before has another rate.</p></div>
        {list.can_edit && list.readiness.ready && (
          <div className="w-full space-y-2 sm:w-auto sm:max-w-md">
            <div className="flex flex-wrap gap-2.5">
              <Link href={`/app/businesses/${businessId}/crew-days/new?fill=1`} className={`${crewButton} !w-auto min-w-[min(12rem,100%)] flex-1`}><Clock className="h-4 w-4 flex-none" aria-hidden />Fill a gap</Link>
              <Link href={`/app/businesses/${businessId}/crew-days/new`} className={`${secondaryButton} !w-auto min-w-[min(12rem,100%)] flex-1`}><Plus className="h-4 w-4" aria-hidden />Create a Crew Day</Link>
            </div>
            {!empty && <p className="text-[0.8125rem] leading-5 text-app-text-secondary">{FILL}</p>}
          </div>
        )}
      </div>
      {!list.can_edit && <ConnectedCalendars key={businessId} businessId={businessId} />}
      {(list.can_edit || filling) && (
        <div className="-mx-3 !mt-2 flex flex-wrap">
          {filling && <Link href={`/app/businesses/${businessId}/crew-days/grow`} className={quietButton}><TrendingUp className="h-4 w-4" aria-hidden />Fill your coming days</Link>}
          {list.can_edit && <>
            <Link href={`/app/businesses/${businessId}/crew-days/calendar`} className={quietButton}><CalendarDays className="h-4 w-4" aria-hidden />Your calendar</Link>
            {teams.page && <Link href={`/app/businesses/${businessId}/crew-days/teams`} className={quietButton}><Truck className="h-4 w-4" aria-hidden />Teams and equipment</Link>}
            {list.templates && <Link href={`/app/businesses/${businessId}/crew-days/templates`} className={quietButton}><FileText className="h-4 w-4" aria-hidden />Templates</Link>}
            <Link href={`${businessTabHref(businessId, 'money')}&section=payouts`} className={quietButton}><Wallet className="h-4 w-4" aria-hidden />Payouts</Link>
            {season && <Link href={`/app/businesses/${businessId}/crew-days/season-plan`} className={quietButton}><CalendarDays className="h-4 w-4" aria-hidden />Season plan</Link>}
            {list.past.length > 0 && <Link href={`/app/businesses/${businessId}/crew-days/results`} className={quietButton}><ChartColumn className="h-4 w-4" aria-hidden />Results</Link>}
          </>}
        </div>
      )}
      {!list.readiness.ready && list.can_edit && (
        <StateCard tone="warn" title="Before you open a Crew Day" body="Homes reserve with a card, so your page and payouts have to be ready first.">
          <div className="flex flex-wrap gap-2">{list.readiness.missing.includes('publish_page') && <Link href={businessTabHref(businessId, 'profile')} className={`${secondaryButton} !w-auto`}>Publish your page</Link>}
            {list.readiness.missing.includes('set_up_payouts') && <Link href={`${businessTabHref(businessId, 'money')}&section=payouts`} className={`${secondaryButton} !w-auto`}>Set up payouts</Link>}</div>
        </StateCard>
      )}
      {list.paid_routes && !list.paid_routes.open && list.paid_routes.text && <StateCard tone="neutral" title="Paid bookings aren't open right now" body={list.paid_routes.text} />}
      {(list.needs_you.length > 0 || chosen.length > 0) && <section className="space-y-2.5"><h3 className="text-base font-bold text-app-text">Needs you</h3>{chosen.map(street)}{list.needs_you.length > 0 && rows([...list.needs_you].sort((a, b) => Number(b.service_date === now) - Number(a.service_date === now)))}</section>}
      {group('Today', today)}
      {group('Still open from before', before)}
      {group('Coming up', later)}
      {looking.length > 0 && <section className="space-y-2.5"><h3 className="text-base font-bold text-app-text">Homes looking for a crew</h3>{looking.map(street)}</section>}
      {list.requests_note && <p className="rounded-2xl border border-app-border bg-app-surface px-4 py-3 text-sm leading-5 text-app-text-secondary">{list.requests_note}</p>}
      {group('Drafts', list.drafts)}
      {group('Past', list.past)}
      {empty && list.readiness.ready && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Card><Clock className="h-6 w-6 text-app-business" aria-hidden /><p className="mt-2 font-semibold text-app-text">Fill a gap</p><p className="mt-1 text-sm leading-5 text-app-text-secondary">{FILL} Your other customers stay private.</p>
            {list.can_edit && <Link href={`/app/businesses/${businessId}/crew-days/new?fill=1`} className={`${crewButton} mt-3`}>Fill a gap</Link>}</Card>
          <Card><CalendarPlus className="h-6 w-6 text-app-business" aria-hidden /><p className="mt-2 font-semibold text-app-text">Create a Crew Day</p><p className="mt-1 text-sm leading-5 text-app-text-secondary">Pick a street and a date, set your prices, then share one link or a card with a QR code.</p>
            {list.can_edit && <Link href={`/app/businesses/${businessId}/crew-days/new`} className={`${secondaryButton} mt-3`}>Create a Crew Day</Link>}</Card>
        </div>
      )}
      <BottomSheet open={declining !== null} onClose={() => setDeclining(null)} title={declining?.any_crew ? 'Pass on this street?' : "Tell them you can't make it"}>
        <div className="space-y-4 pb-4">{declining?.any_crew ? <p className="text-sm leading-5 text-app-text-secondary">It leaves your list for good. Other crews can still take it, and nobody is told you passed.</p> : <Field label="A short note (optional)">{(p) => <TextArea {...p} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="We're full until April." />}</Field>}<button type="button" className={crewButton} disabled={busy} onClick={() => void decline()}><Busy on={busy}>{declining?.any_crew ? 'Pass' : 'Send'}</Busy></button></div>
      </BottomSheet>
    </div>
  );
}
