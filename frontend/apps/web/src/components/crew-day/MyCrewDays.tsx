'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { CalendarDays, ChevronRight, Plus } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import BottomSheet from '@/components/ui/BottomSheet';
import { Busy, Card, Chip, Problem, dollars, primaryButton, quietButton, secondaryButton, aboutPrice, isEstimate } from './parts';
import RequestPage from './RequestPage';
import { takeClaim } from './visitExtras';

export function VisitRow({ visit }: { visit: crewDays.CrewDayVisitCard }) {
  return (
    <Link href={`/app/crew-days/bookings/${visit.id}`} className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface p-4 hover:bg-app-hover">
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2"><span className="font-semibold leading-6 text-app-text">{visit.title}</span>{visit.unread && <Chip tone="info">New message</Chip>}</span>
        <span className="block text-sm leading-5 text-app-text-secondary">{[visit.crew_name, visit.visit_text].filter(Boolean).join(', ')}</span>
        <span className={`mt-1 block text-sm font-semibold leading-5 ${visit.state.tone === 'warn' ? 'text-app-warning' : 'text-app-text-strong'}`}>{visit.state.title}{visit.state.who === 'you' && visit.state.deadline_line ? <span className="block font-medium text-app-text-secondary">{visit.state.deadline_line}</span> : null}</span>
      </span><ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden />
    </Link>
  );
}

export function NearbyRow({ day }: { day: crewDays.CrewDayNearby }) {
  return (
    <Link href={`/crew-day/${day.code}?via=nearby`} className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface p-4 hover:bg-app-hover">
      <span className="min-w-0 flex-1"><span className="block font-semibold leading-6 text-app-text">{day.title}</span>
        <span className="block text-sm leading-5 text-app-text-secondary">{[day.crew?.name, day.date_text].filter(Boolean).join(', ')}</span>{day.standing && <span className="block text-sm leading-5 text-app-text-strong">{day.standing.label}</span>}</span>
      {day.price_from?.price_cents && <span className="flex-none text-right text-sm text-app-text-secondary">{isEstimate(day.price_from) ? aboutPrice(day.price_from.price_cents, true) : <>from <strong className="text-base text-app-text">{dollars(day.price_from.price_cents)}</strong></>}</span>}
      <ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden />
    </Link>
  );
}

const askedTone = (request: crewDays.CrewDayRequest): crewDays.Tone => (request.offer || request.offers?.some((offer) => offer.status === 'pending') ? 'good' : request.status === 'no_crew' ? 'neutral' : request.can?.ask_others || request.can?.still_right || request.can?.renew ? 'warn' : 'info');

/** A request in the list: where it stands, and the way in. */
function RequestRow({ request }: { request: crewDays.CrewDayRequest }) {
  return (
    <Link href={`/app/crew-days?request=${request.id}`} className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface p-4 hover:bg-app-hover">
      <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><span className="font-semibold leading-6 text-app-text">{request.service_label} on {request.street_label}</span><Chip tone={askedTone(request)}>{request.status_text}</Chip></span>
        <span className="block text-sm leading-5 text-app-text-secondary">{[request.joined ? 'You counted yourself in' : request.crew?.name ?? 'Any local crew', request.months_text, request.homes_text].filter(Boolean).join(', ')}</span>
        {request.answer_note && <span className="mt-0.5 block text-sm leading-5 text-app-text-strong">{request.answer_note}</span>}{request.next_word && <span className="mt-0.5 block text-sm leading-5 text-app-text-secondary">{request.next_word.text}</span>}</span>
      <ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden />
    </Link>
  );
}

/** Your Crew Days: visits, days this person asked for, and days near their home that a crew chose to show. */
export default function MyCrewDays() {
  const router = useRouter();
  const opened = useSearchParams().get('request');
  const [list, setList] = useState<Awaited<ReturnType<typeof crewDays.mine>> | null>(null);
  const [problem, setProblem] = useState('');
  const [leaving, setLeaving] = useState<crewDays.CrewDayRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { setProblem(''); crewDays.mine().then(setList).catch((error) => setProblem(apiError(error).message)); }, []);
  useEffect(() => {
    // A visit booked without an account, brought along by whoever just signed in.
    const waiting = takeClaim();
    if (!waiting) { load(); return; }
    crewDays.claim(waiting).then(({ booking_id: id }) => { toast.success('Your visit is in your account.'); window.location.replace(`/app/crew-days/bookings/${id}`); })
      .catch((error) => { toast.error(apiError(error).message); load(); });
  }, [load]);
  // Back from a request: what changed there shows in the list.
  const wasOpen = useRef(opened);
  useEffect(() => { if (wasOpen.current && !opened) load(); wasOpen.current = opened; }, [opened, load]);
  const takeBack = async () => {
    if (!leaving) return;
    setBusy(true);
    try { await crewDays.withdrawRequest(leaving.id); toast.success(leaving.status === 'requested' ? 'Taken back.' : 'Removed.'); setLeaving(null); load(); } catch (error) { toast.error(apiError(error).message); }
    setBusy(false);
  };
  const section = (title: string, children: React.ReactNode) => <section className="space-y-2.5"><h2 className="text-base font-bold text-app-text">{title}</h2>{children}</section>;
  if (opened) return <RequestPage key={opened} id={opened} onBack={() => router.push('/app/crew-days')} />;
  return (
    <div className="mx-auto max-w-3xl space-y-7 px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold tracking-tight text-app-text">Your Crew Days</h1>
        <Link href="/app/crew-days/ask" className={`${secondaryButton} !w-auto`}><Plus className="h-4 w-4" aria-hidden />Ask for a day</Link></div>
      {problem && <Card><Problem>{problem}</Problem><button type="button" className={`${secondaryButton} mt-3`} onClick={load}>Try again</button></Card>}
      {!list && !problem && <p role="status" className="text-sm text-app-text-secondary">Loading…</p>}
      {list && (
        <>
          {list.upcoming.length > 0 && section('Coming up', list.upcoming.map((visit) => <VisitRow key={visit.id} visit={visit} />))}
          {list.requests.length > 0 && section('Days you asked for', list.requests.map((request) => (request.steps ? <RequestRow key={request.id} request={request} /> : (
            <Card key={request.id}>
              <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="font-semibold leading-6 text-app-text">{request.service_label} on {request.street_label}</p>
                <p className="text-sm leading-5 text-app-text-secondary">{request.crew?.name ?? 'Any local crew'}</p></div><Chip tone={request.offer ? 'good' : request.status === 'no_crew' ? 'neutral' : 'info'}>{request.status_text}</Chip></div>
              {request.answer_note && <p className="mt-2 text-sm leading-5 text-app-text-strong">{request.answer_note}</p>}
              {request.offer ? <Link href={`/crew-day/${request.offer.code}?via=request`} className={`${primaryButton} mt-3`}>Check my price and share</Link>
                : <div className="-ml-3 mt-1 flex flex-wrap gap-x-2">{request.status === 'no_crew' && <Link href="/app/crew-days/ask" className={quietButton}>Ask again</Link>}
                  <button type="button" className={quietButton} onClick={() => setLeaving(request)}>{request.status === 'requested' ? 'Take back this request' : 'Remove'}</button></div>}
            </Card>
          ))))}
          {list.joined_requests && list.joined_requests.length > 0 && section('You counted yourself in', list.joined_requests.map((request) => <RequestRow key={request.id} request={request} />))}
          {list.nearby_requests && list.nearby_requests.some((request) => !request.joined) && section('Interested nearby', list.nearby_requests.filter((request) => !request.joined).map((request) => (
            <Link key={request.id} href={`/app/crew-days?request=${request.id}`} className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface p-4 hover:bg-app-hover">
              <span className="min-w-0 flex-1"><span className="block font-semibold leading-6 text-app-text">{request.title}</span><span className="block text-sm leading-5 text-app-text-secondary">{request.line}</span></span>
              <span className="flex-none text-sm font-semibold text-app-link">Count me in</span><ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden /></Link>
          )))}
          {list.nearby.length > 0 && section('Coming near your home', list.nearby.map((day) => <NearbyRow key={day.id} day={day} />))}
          {list.past.length > 0 && section('Past', list.past.map((visit) => <VisitRow key={visit.id} visit={visit} />))}
          {!list.upcoming.length && !list.requests.length && !list.past.length && (
            <Card className="text-center"><CalendarDays className="mx-auto h-8 w-8 text-app-text-muted" aria-hidden /><p className="mt-3 font-semibold text-app-text">One crew, several homes, one trip</p>
              <p className="mx-auto mt-1 max-w-md text-sm leading-5 text-app-text-secondary">Ask a crew you like to spend a day on your street. Each home gets its own price and pays only for its own work.</p>
              <Link href="/app/crew-days/ask" className={`${primaryButton} mx-auto mt-4 max-w-xs`}>Ask for a day</Link></Card>
          )}
        </>
      )}
      <BottomSheet open={leaving !== null} onClose={() => setLeaving(null)} title={leaving?.status === 'requested' ? 'Take back this request?' : 'Remove this from your list?'}>
        <div className="space-y-4 pb-4"><p className="text-sm leading-5 text-app-text-secondary">{leaving?.status === 'requested' ? 'It leaves your list, and crews stop seeing your street. You can ask again any time.' : 'You can ask for a day again any time.'}</p>
          <button type="button" className={primaryButton} disabled={busy} onClick={() => void takeBack()}><Busy on={busy}>{leaving?.status === 'requested' ? 'Take it back' : 'Remove'}</Busy></button>
          <button type="button" className={secondaryButton} disabled={busy} onClick={() => setLeaving(null)}>Keep it</button></div>
      </BottomSheet>
    </div>
  );
}
