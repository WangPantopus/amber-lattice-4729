'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, ChevronRight, Clock } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { apiError, formatCents } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import { isServerBehind } from '@/lib/optionalRead';
import { isKept, nextReview, tomorrow, useKept } from './adminWords';
import { Busy, Card, Chip, Choice, Field, Problem, StateCard, TextArea, TextInput, primaryButton, quietButton, secondaryButton, toFirstMissing } from './parts';

type Crew = crewDays.AdminCrewDayPayouts;
const HREF = '/app/admin/crew-days/payouts';
const counted = (crew: Crew) => `${crew.routes_counted} of ${crew.routes_needed} routes count`;
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const page = 'mx-auto max-w-5xl px-4 py-4';
const back = (href: string, label: string) => <Link href={href} className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />{label}</Link>;

/** Beside the queue: how many crews wait for a decision. Nothing while the server doesn't know this yet. */
export default function PayoutsLink() {
  const [crews, setCrews] = useState<Crew[] | null>(null);
  useEffect(() => { crewDays.adminPayouts().then((r) => setCrews(r.crews)).catch(() => {}); }, []);
  if (!crews) return null;
  const waiting = crews.filter((crew) => crew.needs_review).length;
  return <Link href={HREF} className="flex min-h-14 items-center gap-3 rounded-2xl border border-app-border bg-app-surface p-4 hover:bg-app-hover"><span className="min-w-0 flex-1"><span className="block font-semibold text-app-text">When crews are paid</span><span className="block text-sm leading-5 text-app-text-secondary">{waiting ? `${many(waiting, 'crew waits', 'crews wait')} for a decision` : 'Nobody waits for a decision'}</span></span><ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden /></Link>;
}

/** Every crew with a Crew Day, those that wait for a person first. */
export function PayoutsPage() {
  const [crews, setCrews] = useState<Crew[] | null>(null);
  const [problem, setProblem] = useState('');
  const load = useCallback(() => { setProblem(''); crewDays.adminPayouts().then((r) => setCrews(r.crews)).catch((error) => setProblem(isServerBehind(error) ? (error as Error).message : apiError(error).message)); }, []);
  useEffect(load, [load]);
  return (
    <div className={page}>
      {back('/app/admin/crew-days', 'Street days')}
      <h1 className="mt-1 text-2xl font-bold tracking-tight text-app-text">When crews are paid</h1>
      <p className="mb-5 mt-1 max-w-2xl text-sm leading-5 text-app-text-secondary">A crew starts at seven days after each home&apos;s payment. Once three of its routes count, a person decides whether it gets its money after 48 hours.</p>
      {problem ? <div className="space-y-3"><Problem>{problem}</Problem><button type="button" className={`${secondaryButton} !w-auto`} onClick={load}>Try again</button></div>
        : !crews ? <p role="status" className="text-sm text-app-text-secondary">Reading the crews…</p>
          : crews.length === 0 ? <p className="py-6 text-sm text-app-text-secondary">No crew has opened a Crew Day yet.</p> : (
            <ul className="space-y-2.5">{crews.map((crew) => (
              <li key={crew.business_id}><Link href={`${HREF}/${crew.business_id}`} className="flex min-h-14 items-center gap-3 rounded-2xl border border-app-border bg-app-surface p-4 hover:bg-app-hover">
                <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><span className="font-semibold text-app-text">{crew.name ?? 'A crew without a name'}</span>{crew.needs_review && <Chip tone="warn">Needs a decision</Chip>}</span>
                  <span className="block text-sm leading-5 text-app-text-secondary">{crew.hold ? 'All its new payments wait' : crew.wait_text}. {counted(crew)}.</span></span><ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden /></Link></li>))}</ul>)}
    </div>
  );
}

/** Why, and when to look again: under both decisions. `decide`: also which. */
function DecisionForm({ crew, kind, onDone, onClose }: { crew: Crew; kind: 'review' | 'hold' | 'go_on'; onDone: (crew: Crew) => void; onClose: () => void }) {
  const [said, setSaid, forget] = useKept(`crew-day-payout-${kind}-${crew.business_id}`);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; field?: string } | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const set = (change: Record<string, string>) => { setProblem(null); setSaid({ ...said, ...change }); };
  const send = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const why = said.why ?? '';
      const { crew: next } = await (kind === 'review' ? crewDays.adminPayoutReview(crew.business_id, { decision: said.decision ?? '', why, next_review: said.next_review ?? '' })
        : crewDays.adminPayoutHold(crew.business_id, kind === 'hold' ? { on: true, why, next_review: said.next_review ?? '' } : { on: false, why }));
      forget();
      toast.success(kind === 'review' ? 'The decision is written down.' : kind === 'hold' ? 'New payments wait. The crew was told.' : 'Payments go on. The crew was told.');
      onDone(next);
    } catch (error) {
      setProblem({ text: apiError(error).message, field: (error as { data?: { field?: string } })?.data?.field });
      setTimeout(() => toFirstMissing(form.current), 0);
    }
    setBusy(false);
  };
  const wrong = (field: string) => (problem?.field === field ? problem.text : null);
  return (
    <form ref={form} noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {kind === 'review' && (
        <fieldset className="space-y-2" data-missing={wrong('decision') ? 'true' : undefined}><legend className="mb-1.5 text-sm font-semibold text-app-text">From now on, this crew gets its money</legend>
          <Choice name="crew-day-payout" checked={said.decision === 'faster'} disabled={busy || !crew.can_go_faster} onChange={() => set({ decision: 'faster' })} title="48 hours after each payment" detail={crew.can_go_faster ? null : `Only once ${crew.routes_needed} routes count. So far ${crew.routes_counted === 1 ? 'one does' : `${crew.routes_counted} do`}.`} />
          <Choice name="crew-day-payout" checked={said.decision === 'seven_days'} disabled={busy} onChange={() => set({ decision: 'seven_days' })} title="Seven days after each payment" />
          {wrong('decision') && <p className="text-sm text-app-error">{wrong('decision')}</p>}</fieldset>
      )}
      <Field label="Why?" hint="Staff read this, not the crew. Leave out names and addresses." error={wrong('why')}>{(p) => <TextArea {...p} rows={3} maxLength={2000} value={said.why ?? ''} disabled={busy} onChange={(e) => set({ why: e.target.value })} />}</Field>
      {kind !== 'go_on' && <Field label="When does somebody look again?" hint={kind === 'hold' ? 'The crew reads this date.' : undefined} error={wrong('next_review')}>{(p) => <TextInput {...p} type="date" min={tomorrow()} value={said.next_review ?? ''} disabled={busy} onChange={(e) => set({ next_review: e.target.value })} />}</Field>}
      {problem && !['decision', 'why', 'next_review'].includes(problem.field ?? '') && <Problem>{problem.text}</Problem>}
      <button type="submit" className={primaryButton} disabled={busy}><Busy on={busy}>{kind === 'review' ? 'Write it down' : kind === 'hold' ? 'Hold all new payments' : 'Let payments go on'}</Busy></button>
      <button type="button" className={`${quietButton} w-full`} disabled={busy} onClick={() => { forget(); onClose(); }}>Leave it as it is</button>
    </form>
  );
}

/** One route, each reason it counts or doesn't, and what else staff look at. */
function Route({ route }: { route: crewDays.AdminCrewDayRoute }) {
  const { facts } = route;
  const { disputes } = facts;
  const said = [`Work at ${many(facts.homes_done, 'home')}, ${facts.homes_with_photos} with photos`, many(facts.late_starts, 'late start'), many(facts.reports, 'report'), facts.refunded_cents ? `${formatCents(facts.refunded_cents)} given back to ${many(facts.refunds, 'home')}` : 'nothing given back',
    ...(disputes.open + disputes.won + disputes.lost ? [`bank disputes: ${[disputes.open && `${disputes.open} open`, disputes.won && `${disputes.won} won`, disputes.lost && `${disputes.lost} lost`].filter(Boolean).join(', ')}`] : [])];
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2"><Link href={`/app/admin/crew-days/d/${route.day_id}`} className="inline-flex min-h-11 items-center font-semibold text-app-link hover:underline">{route.title}, {route.date_text}</Link><Chip tone={route.counts ? 'good' : 'neutral'}>{route.counts ? 'Counts' : "Doesn't count"}</Chip></div>
      <ul className="space-y-1">{[...route.lines].sort((a, b) => Number(a.ok) - Number(b.ok)).map((line) => <li key={line.key} className={`flex items-start gap-2 text-sm leading-5 ${line.ok ? 'text-app-text-secondary' : 'font-medium text-app-text'}`}>{line.ok ? <Check className="mt-0.5 h-4 w-4 flex-none text-app-success" aria-hidden /> : <Clock className="mt-0.5 h-4 w-4 flex-none text-app-warning" aria-hidden />}<span><span className="sr-only">{line.ok ? 'Fine: ' : 'In the way: '}</span>{line.text}</span></li>)}</ul>
      {(facts.homes_done > 0 || facts.reports > 0) && <p className="mt-2 text-sm leading-5 text-app-text-secondary">{said.join(', ')}.</p>}
    </li>
  );
}

const FEW = 6;

/** One crew: when it is paid, what its routes say, the decision, and the hold on all its new payments. */
export function CrewPayoutsPage({ businessId }: { businessId: string }) {
  const [crew, setCrew] = useState<Crew | null>(null);
  const [problem, setProblem] = useState('');
  const [writing, setWriting] = useState<'review' | 'hold' | 'go_on' | null>(null);
  const [all, setAll] = useState(false);
  const load = useCallback(() => { crewDays.adminCrewPayouts(businessId).then((r) => { setCrew(r.crew); setProblem(''); }).catch((error) => setProblem(isServerBehind(error) ? (error as Error).message : apiError(error).message)); }, [businessId]);
  useEffect(() => {
    load();
    const again = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [load]);
  // What was begun before is there again.
  useEffect(() => { const begun = (['review', 'hold', 'go_on'] as const).find((kind) => isKept(`crew-day-payout-${kind}-${businessId}`)); if (begun) setWriting(begun); }, [businessId]);
  if (!crew) return <div className={`${page} space-y-4`}>{back(HREF, 'When crews are paid')}{problem ? <><Problem>{problem}</Problem><button type="button" className={`${secondaryButton} !w-auto`} onClick={load}>Try again</button></> : <p role="status" className="text-sm text-app-text-secondary">Reading the crew…</p>}</div>;
  const { hold, review, setbacks } = crew;
  const wait = `${crew.wait_text.charAt(0).toLowerCase()}${crew.wait_text.slice(1)}`;
  // What waits for a person, first: the hold's own date, a setback, or a decision.
  const why = [hold ? `Once they go on, they are paid ${wait}.` : '', hold && crew.needs_review && !setbacks.length ? 'The date to look again has come.' : '', ...setbacks, `${counted(crew)}.`,
    !hold && !setbacks.length && crew.needs_review ? (review ? 'The date to look again has come.' : 'Decide whether it goes faster.') : ''].filter(Boolean).join(' ');
  // The ones that count are what a decision rests on.
  const routes = [...crew.routes.filter((route) => route.counts), ...crew.routes.filter((route) => !route.counts)];
  const done = (next: Crew) => { setCrew(next); setWriting(null); };
  const word = (one: crewDays.AdminCrewDayPayoutWord) => <><p className="whitespace-pre-wrap break-words text-sm leading-5 text-app-text-strong">“{one.why}”</p><p className="mt-1 text-sm leading-5 text-app-text-secondary">Written {one.at_text}. Next look: {nextReview(one.next_review)}.</p></>;
  return (
    <div className={page}>
      {back(HREF, 'When crews are paid')}
      <h1 className="mb-5 mt-1 text-2xl font-bold tracking-tight text-app-text">{crew.name ?? 'A crew without a name'}</h1>
      {problem && <div className="mb-5"><Problem>{problem} What you see may be old.</Problem></div>}
      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-start lg:gap-8">
        <div className="contents lg:block lg:space-y-5">
          <div className="order-1"><StateCard tone={crew.needs_review || hold ? 'warn' : 'info'} title={hold ? 'All its new payments wait' : `Paid ${wait}`} body={why} /></div>
          <div className="order-4"><Card title="Its routes">{crew.routes.length === 0 ? <p className="text-sm text-app-text-secondary">No route has had its day yet.</p> : <>
            <ul className="divide-y divide-app-border-subtle">{(all ? routes : routes.slice(0, FEW)).map((route) => <Route key={route.day_id} route={route} />)}</ul>
            {!all && crew.routes.length > FEW && <button type="button" className={`${quietButton} -ml-3 mt-2`} onClick={() => setAll(true)}>Show all {crew.routes.length}</button>}</>}</Card></div>
        </div>
        <div className="contents lg:block lg:space-y-5">
          <div className="order-2"><Card title="The decision"><div className="space-y-4">
            {review ? <div><p className="mb-1 text-sm font-semibold text-app-text">{review.decision === 'faster' ? '48 hours after each payment' : 'Seven days after each payment'}{setbacks.length ? ', until it was set back' : ''}</p>{word(review)}</div> : <p className="text-sm leading-5 text-app-text-secondary">Nobody has decided yet. It stays at seven days until somebody does.</p>}
            {writing === 'review' ? <DecisionForm crew={crew} kind="review" onDone={done} onClose={() => setWriting(null)} /> : <button type="button" className={crew.needs_review && !hold ? primaryButton : secondaryButton} onClick={() => setWriting('review')}>{review ? 'Decide again' : 'Decide'}</button>}
            <p className="text-sm leading-5 text-app-text-secondary">It counts for payments from now on. Money that already has a date keeps it.</p>
          </div></Card></div>
          <div className="order-3"><Card title="All its new payments"><div className="space-y-4">
            {hold ? <div><p className="mb-1 text-sm font-semibold text-app-text">They wait</p>{word(hold)}</div> : <p className="text-sm leading-5 text-app-text-strong">They go out as decided. A report or a dispute already holds that one home&apos;s money. Hold everything only when more than one home is affected.</p>}
            {writing === 'hold' || writing === 'go_on' ? <DecisionForm key={writing} crew={crew} kind={hold ? 'go_on' : 'hold'} onDone={done} onClose={() => setWriting(null)} /> : <button type="button" className={secondaryButton} onClick={() => setWriting(hold ? 'go_on' : 'hold')}>{hold ? 'Let payments go on' : 'Hold all new payments'}</button>}
            <p className="text-sm leading-5 text-app-text-secondary">The crew is told at once. {hold ? 'Homes with an open report stay held.' : 'Money that already has a date still goes out.'}</p>
          </div></Card></div>
        </div>
      </div>
    </div>
  );
}
