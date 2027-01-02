'use client';

import { useCrewAccess, type CrewScope } from './useCrewAccess';
import { useCalendarCheck } from './CalendarCheck';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowDown, ArrowLeft, ArrowUp, Ban, ChevronRight, Clock, CloudRain, Lock, MapPin, MessageSquare, Navigation, OctagonX, Pencil, QrCode, Repeat, Users } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import MapsButton from '@/components/map/MapsMenu';
import BottomSheet from '@/components/ui/BottomSheet';
import { apiError } from '@/components/money/money';
import { noAnswer } from '../PayAgain';
import { markOf, useRepeatNumber } from '../repeatNumber';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { toast } from '@/components/ui/toast-store';
import AskLine from '../AskLine';
import { useShown } from '../newest';
import { Busy, Card, Chip, Field, Problem, Progress, Rows, StateCard, TAX_WITHHELD, TextArea, When, besideRound, crewButton, dollars, longSheet, noSums, quietButton, secondaryButton, toFirstMissing, CreditLine } from '../parts';
import DatesForm from './DatesForm';
import HomePanel, { DayPrices, AccessNote, AddressOpens, DoHere, EtaPicker, ExtraPending, mapsPlaceOf, sayOnTheWay, sureToStart, type Step } from './HomePanel';
import { boundBy } from './pilot';
import RainMove from './RainMove';
import { SavingsWaiting } from './SameWork';
import { RouteTeam, concernsTeam, useRouteTeam } from './RouteTeam';
import RouteTime from './RouteTime';
import OfferPreview from './OfferPreview';
import { ManagerCall } from './Stop';
import ShareCard from './ShareCard';
import WalkUps from './WalkUps';
import TaxSaid, { rateOf, taxOpen, type Tax } from './TaxSaid';

type Day = crewDays.CrewDayDetail;

// Occupied spots include homes whose card still needs attention. Only the server can say who is sure.
function early(day: Day) {
  if (day.status !== 'open' || day.confirmed !== false || day.can_edit !== true || day.can?.confirm_early !== true) return null;
  // Private conditions are decided only by the scheduled server check.
  if (Object.hasOwn(day, 'worth') || Object.hasOwn(day, 'worth_text')) return null;
  if (!Object.hasOwn(day, 'confirm_with')) {
    if (day.editable_fields?.includes('worth')) return null;
    // Older days give only occupied spots. A current response never falls back to those spots.
    const homes = day.committed;
    if (!Number.isSafeInteger(homes) || homes <= 0) return null;
    const spots = homes === 1 ? '1 spot is filled.' : `${homes} spots are filled.`;
    return { homes, button: 'Go ahead without your minimum', title: 'Confirm this day?', fixing_text: null,
      occupied: `${spots} Some cards may still need attention.` };
  }
  const count = day.confirm_with;
  if (!count || !Number.isSafeInteger(count.homes) || count.homes <= 0 ||
    typeof count.title !== 'string' || !count.title.trim() || typeof count.button !== 'string' || !count.button.trim() ||
    !Number.isSafeInteger(count.fixing) || count.fixing < 0 || !(count.fixing_text === null || typeof count.fixing_text === 'string')) return null;
  return { ...count, occupied: null };
}
/** What a step on the whole day answers with, beside the day. */
type Result = Partial<crewDays.CrewDayLateResult> & { sent?: number };
type Tool = { key: string; icon: typeof Users; title: string; line: string; act: () => void };
type Sheet = 'share' | 'confirm' | 'move' | 'message' | 'cancel' | 'late' | 'team' | 'past' | null;

/** What can be done about the whole day: each with a line that says what it does. */
function Tools({ tools, busy }: { tools: Tool[]; busy: string }) {
  return (
    <ul className="divide-y divide-app-border-subtle">{tools.map(({ key, icon: Icon, title, line, act }) => (
      <li key={key}><button type="button" disabled={Boolean(busy)} onClick={act} className="-mx-2 flex min-h-14 w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-app-business disabled:opacity-60">
        <Icon className="h-5 w-5 flex-none text-app-business" aria-hidden /><span className="min-w-0 flex-1"><span className="block text-[0.9375rem] font-semibold leading-6 text-app-text"><Busy on={busy === key}>{title}</Busy></span><span className="block break-words text-[0.8125rem] leading-5 text-app-text-secondary">{line}</span></span><ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden /></button></li>
    ))}</ul>
  );
}

function HomeRow({ home, chosen, onOpen, order, time }: { home: crewDays.CrewDayHome; chosen: boolean; /** Left out where this reader opens no home. */ onOpen?: () => void; /** "About 10:55 AM, 45 minutes". */ time?: string; order?: { up: (() => void) | null; down: (() => void) | null; at: number; shown: boolean } }) {
  const said = (
      <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><span className="font-semibold leading-6 text-app-text">{home.address?.line ?? home.label}</span><Chip tone={home.state.tone}>{home.state.label}</Chip>{home.unread && <span className="h-2.5 w-2.5 rounded-full bg-app-business-solid"><span className="sr-only">New message</span></span>}</span>
        <span className="block text-sm leading-5 text-app-text-secondary">{[home.details, home.price_cents !== null && !home.state.line?.includes(dollars(home.price_cents)) ? dollars(home.price_cents) : null].filter(Boolean).join(', ')}</span>{home.moved_text && home.moved_text !== home.state.label && <span className="block text-sm leading-5 text-app-text-strong">{home.moved_text}</span>}{time && <span className="block text-sm leading-5 text-app-text-secondary">{time}</span>}{home.state.line && <span className="block text-sm leading-5 text-app-text-strong">{home.state.line}</span>}</span>
  );
  return (
    <li className={`flex items-center gap-2 rounded-xl border bg-app-surface ${chosen ? 'border-app-business' : 'border-app-border'}`}>
      {order && <span className="ml-3 grid h-7 w-7 flex-none place-items-center rounded-full bg-app-business-bg text-sm font-bold text-app-business">{order.at}</span>}
      {onOpen ? <button type="button" onClick={onOpen} aria-expanded={chosen} className="flex min-w-0 flex-1 items-center gap-3 p-3 text-left">{said}<ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden /></button> : <div className="flex min-w-0 flex-1 p-3">{said}</div>}
      {order?.shown && <span className="flex flex-none flex-col pr-1">{(['up', 'down'] as const).map((way) => <button key={way} type="button" disabled={!order[way]} onClick={() => order[way]?.()} aria-label={`Move ${home.address?.line ?? home.label} ${way}`} className="grid h-11 w-11 place-items-center rounded-lg text-app-text-secondary hover:bg-app-hover disabled:opacity-25">{way === 'up' ? <ArrowUp className="h-4 w-4" aria-hidden /> : <ArrowDown className="h-4 w-4" aria-hidden />}</button>)}</span>}
    </li>
  );
}

/** Somebody of the business who neither works the route nor edits the day opens no home of it. */
/** Only a server that does a number once may be pressed again without looking: another one would move every home a second time. `asked`: homes with a newer question, which another step can have asked as well. */
const lateUnheardText = (minutes: number, once: boolean, asked: number) => `We didn't hear back after you pressed ${minutes} minutes, so ${once ? 'some homes may not know yet' : "we don't know whether the homes were told"}.${
  asked ? ` ${asked === 1 ? '1 home was' : `${asked} homes were`} asked about another time and ${asked === 1 ? "hasn't" : "haven't"} moved yet.` : ''} ${once ? `You can press ${minutes} minutes again.` : "Check the homes' times below before you press again."}`;
/** Until when each home that waits on a date agreed to be reached, and the crew's open question about another time. */
type Times = Record<string, { until: string | null; ask: string | null }>;
/** The day's routes, each with the homes that aren't on it yet in `off_route`: a newer server names them in a list of their own, and may send them in both. */
const routesOf = (day: Day) => day.routes.map((route) => ({ ...route, off_route: route.not_on_route ?? route.off_route }));
const timesOn = (day: Day, date: string): Times => Object.fromEntries(routesOf(day).filter((route) => route.date === date).flatMap((route) => [...route.stops, ...route.off_route])
  .filter((home) => home.id && ['booked', 'on_the_way'].includes(home.status) && !home.started_at)
  .map((home) => [home.id, { until: home.agreed_until ?? null, ask: home.asks?.find((one) => one.kind === 'date' && one.by === 'crew' && one.state === 'offered')?.id ?? null }]));
const clockOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
/** Whether every home that still waits was moved by exactly these minutes since. A home that was only asked keeps its hours until it says yes. Where it can't be seen of one of them, it isn't said. */
const movedBy = (before: Times | null, now: Times, minutes: number) => {
  const both = Object.keys(before ?? {}).filter((home) => now[home]);
  return both.length > 0 && both.every((home) => { const [was, is] = [before?.[home].until, now[home].until]; return Boolean(was && is) && clockOf(is ?? '') - clockOf(was ?? '') === minutes; });
};
/** How many homes have a question about another time that wasn't there before. "On my way" outside a home's hours asks one too. */
const askedSince = (before: Times | null, now: Times) => Object.keys(before ?? {}).filter((home) => now[home]?.ask && now[home].ask !== before?.[home].ask).length;
/** What a "running late" was about, as its number keeps it. */
const lateOf = (about: string) => { const [minutes, date] = about.split(' '); return { minutes: Number(minutes), date }; };
const opensHomesOf = (day: Day) => day.homes_open !== false && (day.can_edit || day.on_route !== false);

// What moves a stop on. A stopped home asks one more thing of the crew, what was done, and then lets the route go on.
const STEPS = ['on_the_way', 'start', 'done', 'access_restored'];
/** Whose turn it is on the route: where they work now, where they are heading, the next untouched one, and a home they can't get into last. */
const turn = (home: crewDays.CrewDayHome) => (home.started_at ? 0 : home.skipped ? 4 : home.state.tone === 'warn' ? 3 : home.status === 'on_the_way' ? 1 : 2);

/** The home to go to next: how to get there and in, and the one step it is waiting for. */
function NextStop({ board, dayId, home, doHere, at, of, onChanged, onOpen }: { board: CrewScope; dayId: string; home: crewDays.CrewDayHome; /** What the work includes, for someone who only works the route. */ doHere: string[] | null; at: number; of: number; onChanged: () => Promise<void>; onOpen: (step?: Step) => void }) {
  const { ask, current, revoke, prompt } = useCrewAccess(board.revoke, board.current, board.offRoute);
  const [eta, setEta] = useState(20);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const next = home.actions.find((a) => a.style === 'primary' && [...STEPS, 'stop_report'].includes(a.key));
  const stuck = home.actions.find((a) => a.key === 'cant_get_in');
  const later = home.actions.find((a) => a.key === 'on_the_way' && a.style !== 'primary');
  const halt = home.actions.find((a) => a.key === 'stop');
  const here = home.actions.find((a) => a.key === 'here');
  const working = Boolean(home.started_at) && next?.key === 'done';
  const go = async () => {
    if (busy || !current()) return;
    if (!next) { onOpen(); return; }
    if (next.key === 'done' || next.key === 'stop_report') { onOpen(next.key); return; }
    if (next.key === 'start' && !await prompt(() => sureToStart(home))) return;
    setBusy(true);
    setProblem('');
    try {
      const { home: updated } = await ask(() => next.key === 'start' ? crewDays.startWork(home.id) : next.key === 'access_restored' ? crewDays.accessRestored(home.id) : sayOnTheWay(home.id, eta));
      if (updated.id !== home.id || updated.day?.id !== dayId) { revoke(); return; }
    } catch (error) {
      if (!current()) return;
      const { code, message } = apiError(error);
      // Outside the hours this home agreed to: it was asked, or it needs another day. Its own state says so from now on.
      if (code === 'HOME_ASKED') toast.info(message, 8000); else setProblem(message);
      if (code === 'HOME_ASKED' || code === 'OUTSIDE_WINDOW') await onChanged();
      setBusy(false);
      return;
    }
    toast.success(next.key === 'start' ? 'Work started.' : next.key === 'access_restored' ? 'Good. Send a new arrival time before you go back.' : 'They know when to expect you.');
    // Busy until the page shows what is so now: a second tap would send another time.
    await onChanged();
    setBusy(false);
    setTimeout(() => { if (board.current()) document.getElementById('crew-day-next')?.focus({ preventScroll: true }); }, 0);
  };
  const tell = async () => {
    if (busy || !current()) return;
    setBusy(true);
    setProblem('');
    try {
      const { home: updated } = await ask(() => crewDays.weAreHere(home.id));
      if (updated.id !== home.id || updated.day?.id !== dayId) { revoke(); return; }
      toast.success('They know you are outside.');
      await onChanged();
    } catch (error) { if (current()) setProblem(apiError(error).message); }
    setBusy(false);
  };
  return (
    <section className="space-y-3 rounded-2xl border-2 border-app-business bg-app-surface p-4 sm:p-5" aria-labelledby="crew-day-next">
      <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="text-sm font-semibold text-app-business">{next?.key === 'stop_report' ? 'Stopped at' : working ? 'Working at' : 'Next'} stop {at} of {of}</p><h2 id="crew-day-next" tabIndex={-1} className="outline-none text-xl font-bold leading-7 text-app-text">{home.address?.line ?? home.label}</h2><p className="text-sm leading-5 text-app-text-secondary">{[home.details, working ? home.started_text : null].filter(Boolean).join('. ')}</p></div><Chip tone={home.state.tone}>{home.state.label}</Chip></div>
      {home.state.line && !working && (home.status === 'on_the_way' || home.state.tone === 'warn' || home.skipped || next?.key === 'stop_report') && <p className="text-sm font-medium leading-5 text-app-text">{home.state.line}</p>}
      {home.unread && <button type="button" onClick={() => onOpen()} className="flex min-h-11 w-full items-center gap-2 rounded-xl bg-app-business-bg px-3 text-left text-sm font-semibold text-app-business"><MessageSquare className="h-4 w-4 flex-none" aria-hidden />New message from this home</button>}
      <AddressOpens home={home} />
      <AccessNote home={home} />
      {home.report_late && home.report_by_text && <p role="status" className="rounded-xl bg-app-warning-bg p-3 text-sm font-medium leading-5 text-app-text">{home.report_by_text}</p>}
      {home.note && <p className="whitespace-pre-wrap text-sm leading-5 text-app-text-strong">“{home.note}”</p>}
      <ExtraPending home={home} onOver={onChanged} />
      {next?.key === 'on_the_way' && <EtaPicker value={eta} onChange={setEta} />}
      <Problem>{problem}</Problem>
      {next && <button type="button" className={`${crewButton} min-h-14 text-base`} disabled={busy || (next.key === 'done' && Boolean(home.extra || home.extra_waiting))} onClick={() => void go()}><Busy on={busy}>{next.label}</Busy></button>}
      <div className="grid grid-cols-2 gap-2 [&>:last-child:nth-child(odd)]:col-span-2">
        {home.address && <MapsButton place={mapsPlaceOf(home.address)} className={secondaryButton}><Navigation className="h-4 w-4 flex-none" aria-hidden />Directions</MapsButton>}
        {here && <button type="button" className={secondaryButton} disabled={busy} onClick={() => void tell()}><MapPin className="h-4 w-4 flex-none" aria-hidden />{here.label}</button>}
        {stuck && <button type="button" className={secondaryButton} onClick={() => onOpen('cant_get_in')}><Lock className="h-4 w-4 flex-none" aria-hidden />{stuck.label}</button>}
        {halt && <button type="button" className={`${secondaryButton} !border-app-error !text-app-error`} onClick={() => onOpen('stop')}><OctagonX className="h-4 w-4 flex-none" aria-hidden />{halt.label}</button>}
        {later && !working && <button type="button" className={secondaryButton} onClick={() => onOpen('on_the_way')}>{later.label}</button>}
        <button type="button" className={secondaryButton} onClick={() => onOpen()}>Open this home</button>
      </div>
      {doHere && <div className="border-t border-app-border pt-3"><h3 className="mb-2 text-sm font-bold leading-5 text-app-text">Do here</h3><DoHere home={home} included={doHere} /></div>}
    </section>
  );
}

const WIDE = '(min-width: 1024px)';
const watchWide = (changed: () => void) => { const query = window.matchMedia(WIDE); query.addEventListener('change', changed); return () => query.removeEventListener('change', changed); };

/** Projected, collected and paid out are three different things, and are never shown as one. */
function MoneyCard({ money, day }: { money: crewDays.CrewDayMoney; day: Day }) {
  const real = money.collected_cents || money.awaiting_payout_cents || money.paid_out_cents || money.in_review_cents || money.paused_cents || money.refunded_cents || money.card_problem_cents || money.off_route_cents;
  // The server counts a stopped home, one whose share is being worked out and one that a bank decides about among the homes, and leaves their money out.
  const counted = money.homes - (money.stopped_homes ?? 0) - (money.working?.homes ?? 0) - (money.waiting?.homes ?? 0);
  const apart = Boolean(money.working || money.waiting);
  const rates = money.rates ?? [];
  // No home's share is known: the server's sentence stands alone.
  const unknown = noSums(money);
  // Two different things, each from the server: what Pantopus takes, and the card's fee where the crew bears it.
  const fees: [string, number][] = money.commission_cents === undefined || money.card_fee_cents === undefined ? [['Pantopus fee and card fees', money.fee_cents]]
    : [['Pantopus fee', money.commission_cents], ...(money.card_fee_cents > 0 ? [['Card fees', money.card_fee_cents] as [string, number]] : [])];
  if (money.tax_withheld_cents && money.tax_withheld_cents > 0) fees.push([TAX_WITHHELD, money.tax_withheld_cents]);
  // Every home paid: nothing about the amount is a projection any more. What went back is out of both sums already; added
  // here, it could stand in for a home that still has to pay.
  const settled = money.collected_cents > 0 && money.collected_cents >= money.customer_total_cents && !money.stopped_homes && !apart && !money.in_review_cents && !money.paused_cents && !money.card_problem_cents && !money.off_route_cents;
  return (
    <section className="rounded-2xl bg-gradient-to-br from-[#143a45] to-[#1d5c4f] p-5 text-white">
      <p className="text-sm font-semibold text-white/85">{settled ? 'Your payout' : 'Projected for you'}</p>{!unknown && <><p className="mt-0.5 text-[2.25rem] font-bold leading-none tabular-nums tracking-tight">{dollars(money.projected_net_cents)}</p>
      <p className="mt-1.5 text-sm text-white/85">{counted} {counted === 1 ? 'home' : 'homes'} at agreed prices{day.confirmed ? '' : ', if the day goes ahead'}</p>
      <dl className="mt-4 space-y-1.5 border-t border-white/20 pt-3 text-sm tabular-nums">
        {([['Homes pay', money.customer_total_cents], ...fees.map(([label, cents]) => [label, -cents] as [string, number])] as [string, number][]).map(([label, cents]) => <div key={label} className="flex justify-between gap-3"><dt className="text-white/85">{label}</dt><dd className="font-semibold">{dollars(cents)}</dd></div>)}
      </dl></>}
      {rates.length > 0 && <ul className="mt-2 space-y-1.5 border-l-2 border-white/25 pl-3 text-[0.8125rem] leading-5 text-white/85">{rates.map((rate) => <li key={`${rate.basis}-${rate.fee_pct}`} className="flex justify-between gap-3 tabular-nums"><span>{rates.length > 1 && `${rate.homes} ${rate.homes === 1 ? 'home' : 'homes'}. `}{rate.text}</span>{rates.length > 1 && <span className="flex-none">{dollars(-rate.fee_cents)}</span>}</li>)}</ul>}
      {money.stopped_homes ? <p className="mt-2 text-[0.8125rem] leading-5 text-white/85">{money.stopped_homes} stopped {money.stopped_homes === 1 ? 'home isn\'t' : 'homes aren\'t'} counted until {money.stopped_homes === 1 ? 'it has' : 'they have'} a price.</p> : null}
      {money.working?.text && <p className="mt-2 text-[0.8125rem] leading-5 text-white/85">{money.working.text}</p>}
      {money.waiting?.text && <p className="mt-2 text-[0.8125rem] leading-5 text-white/85">{money.waiting.text}</p>}
      {money.moved?.text && <p className="mt-2 text-[0.8125rem] leading-5 text-white/85">{money.moved.text}</p>}
      {!unknown && day.tax_rate_bp > 0 && <p className="mt-2 text-[0.8125rem] leading-5 text-white/85">Sales tax of {day.tax_rate_bp / 100}% is inside these amounts.{day.tax_note ? ` ${day.tax_note}` : ''}{rates.length > 0 && (rates.length > 1 ? ' The percents are taken of the price before tax.' : ' The percent is taken of the price before tax.')}</p>}
      {real ? <dl className="mt-3 space-y-1.5 border-t border-white/20 pt-3 text-sm tabular-nums">{([['Collected from homes', money.collected_cents], ['On its way to you', money.awaiting_payout_cents], ['Paid out to you', money.paid_out_cents], ['In review, not charged yet', money.in_review_cents], ['Paused with support', money.paused_cents], ['Card needs attention', money.card_problem_cents], ['Not on the route yet', money.off_route_cents ?? 0], ['Refunded', money.refunded_cents]] as const)
        .filter(([label, cents]) => cents > 0 || (!apart && label === 'Collected from homes')).map(([label, cents]) => <div key={label} className="flex justify-between gap-3"><dt className="text-white/85">{label}</dt><dd className="font-semibold">{dollars(cents)}</dd></div>)}</dl> : !apart && <p className="mt-3 border-t border-white/20 pt-3 text-sm text-white/85">Nothing is collected until the work is done and reviewed.</p>}
    </section>
  );
}

/** What each home pays and where that stands, once there is something to state. */
function ByHome({ day, businessId }: { day: Day; businessId: string }) {
  const homes = day.groups.flatMap((group) => (['ended', 'waitlist', 'needs_reply', 'waiting'].includes(group.key) ? group.homes.filter((home) => home.problem) : group.homes)).filter((home) => home.price_cents !== null);
  if (!homes.length) return null;
  return (
    <Card title="By home">
      <Rows rows={homes.map((home) => ({ label: <>{home.address?.line ?? home.label}<span className="block text-[0.8125rem]">{home.state.label}</span>{home.fee && <span className="block text-[0.8125rem]">{home.fee.final ? 'You keep' : "You'd keep"} {dollars(home.fee.net_cents)}. {home.fee.text}</span>}{!home.fee && home.fee_note && <span className="block text-[0.8125rem]">{home.fee_note}</span>}</>, value: dollars(home.pays_now_cents ?? home.price_cents ?? 0), wide: true }))} />
      <div className="mt-2 flex flex-wrap gap-x-5"><Link href={`/app/businesses/${businessId}/crew-days/d/${day.id}/statement`} className="inline-flex min-h-11 items-center text-sm font-semibold text-app-business hover:underline">See every dollar</Link>
        <Link href={`${businessTabHref(businessId, 'money')}&section=payouts`} className="inline-flex min-h-11 items-center text-sm font-semibold text-app-business hover:underline">Fees and payouts</Link></div>
    </Card>
  );
}

/** One Crew Day for its crew: what needs an answer first, the route, the money, and what they can do about the day. */
export default function CrewDayPage({ businessId, dayId }: { businessId: string; dayId: string }) {
  const key = businessId + ':' + dayId;
  const [denied, setDenied] = useState<string | null>(null);
  const close = useCallback(() => setDenied(key), [key]);
  // Unmount the entire private view, including the phone sheet title, messages and signed photos.
  if (denied === key) return (
    <div className="mx-auto max-w-sm space-y-4 px-4 py-16 text-center">
      <Problem>We couldn’t verify your access to this day. Reload to check again.</Problem>
      <button type="button" className={secondaryButton} onClick={() => window.location.reload()}>Reload</button>
      <Link href={businessTabHref(businessId, 'crew-days')} className={quietButton}>Crew Days</Link>
    </div>
  );
  return <DayBoard key={key} businessId={businessId} dayId={dayId} onDenied={close} />;
}

function DayBoard({ businessId, dayId, onDenied }: { businessId: string; dayId: string; onDenied: () => void }) {
  // Taken off the route while the page is open: nothing of a home stays, and the day comes back as they may see it now.
  const leaveRoute = useRef<(message: string) => void>(() => {});
  const offRoute = useCallback((message: string) => leaveRoute.current(message), []);
  const scope = useCrewAccess(onDenied, undefined, offRoute);
  const { ask, current, revoke } = scope;
  const access = { current, revoke, offRoute };
  const editor = useRef(false);
  // Raised each time the homes close for this reader. An answer to something asked before that may still hold them, and is left out.
  const closings = useRef(0);
  const opened = useRef(false);
  const closeHomes = useRef(() => {});
  const sameDay = useCallback((value: Day) => {
    if (value?.id !== dayId || value.business_user_id !== businessId || (editor.current && value.can_edit !== true)) {
      revoke();
      return false;
    }
    editor.current = value.can_edit === true;
    const may = opensHomesOf(value);
    if (opened.current && !may) closeHomes.current();
    opened.current = may;
    return true;
  }, [dayId, businessId, revoke]);
  const calendar = useCalendarCheck(businessId + ':' + dayId);
  const router = useRouter();
  const asked = useSearchParams();
  const wanted = asked.get('home');
  // From "Grow my Crew Day": its share sheet, or the past customers in it, stands open.
  const opens = asked.get('open');
  const [day, setDay, begin] = useShown<Day | null>(null);
  const [problem, setProblem] = useState('');
  const [sheet, setSheet] = useState<Sheet>(null);
  const [busy, setBusy] = useState('');
  const [text, setText] = useState('');
  const [homeId, setHomeId] = useState<string | null>(wanted);
  const [heard, setHeard] = useState('');
  const [lateSaid, setLateSaid] = useState<{ text: string; cannot: string[] } | null>(null);
  // Whoever presses again after a lost answer sends the same number. Half an hour later the same words can be meant once more, and a quarter of an hour later the same delay.
  const { send: messageOnce } = useRepeatNumber(`message.${dayId}`, 30);
  const { send: lateOnce, end: lateSeen, unheard: latePress } = useRepeatNumber<Times>(`late.${dayId}`, 15);
  /** "Running late" without an answer, while none is on its way: said until one comes, the new times are seen, or the time or the date is another. */
  const lateUnheard = latePress && !busy.startsWith('late') ? lateOf(latePress.about) : null;
  // The homes' times as they are read now show that it arrived: then the next press is a new delay.
  useEffect(() => {
    if (!day || !latePress || busy.startsWith('late')) return;
    const { minutes, date } = lateOf(latePress.about);
    if (!movedBy(latePress.before, timesOn(day, date), minutes)) return;
    lateSeen();
    toast.success(`The homes have the new time, ${minutes} minutes later.`);
  }, [day, latePress, busy, lateSeen]);
  const [firstStep, setFirstStep] = useState<Step>(null);
  const [ordering, setOrdering] = useState(false);
  const [route, setRoute] = useState<string | null>(null);
  const team = useRouteTeam(day?.can_edit ? businessId : null, {
    team_id: day?.team?.id, assigned_user_ids: day?.assigned_user_ids, equipment_ids: day?.team?.equipment.map((e) => e.id),
  }, false, true);
  // A home opens beside the list on a wide window, and over it on a phone.
  const wide = useSyncExternalStore(watchWide, () => window.matchMedia(WIDE).matches, () => true);
  const [tax, setTax] = useState<Tax>({ rate: '', none: false });
  const [taxPressed, setTaxPressed] = useState(false);
  const taxBox = useRef<HTMLDivElement>(null);
  const [unread, setUnread] = useState(false);
  const [reviewed, setReviewed] = useState<{ id: string; homes: number; occupied: string | null } | null>(null);
  const read = useCallback(async () => {
    const turn = begin();
    try {
      const fresh = await ask(() => crewDays.readDay(dayId));
      if (!turn.wanted() || !sameDay(fresh) || !turn.show(fresh)) return null;
      const count = early(fresh);
      setReviewed((was) => was && count && was.id === fresh.id && was.homes === count.homes && was.occupied === count.occupied ? was : null);
      setUnread(false);
      setProblem('');
      return fresh;
    } catch (error) {
      if (current() && turn.wanted()) { setUnread(true); setReviewed(null); setProblem(apiError(error).message); }
      return null;
    }
  }, [dayId, ask, current, sameDay, begin]);
  const load = useCallback(async () => { await read(); }, [read]);
  useEffect(() => {
    closeHomes.current = () => {
      closings.current += 1;
      setHomeId(null);
      setOrdering(false);
      setLateSaid(null);
      setSheet((open) => (open === 'late' ? null : open));
    };
    leaveRoute.current = (message) => {
      closeHomes.current();
      opened.current = false;
      setSheet(null);
      setDay(null);
      toast.error(message);
      void load();
    };
  }, [load, setDay]);
  useEffect(() => {
    void load();
    const refresh = () => { if (document.visibilityState === 'visible') void load(); };
    const timer = setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [load]);
  // The device clock schedules a read. The server decides whether the deadline has passed.
  const cutoff = day?.can.confirm_early && day.decide_by;
  useEffect(() => {
    if (!cutoff) return undefined;
    const delay = Date.parse(cutoff) - Date.now();
    if (delay > 0 && delay < 2_147_483_647) {
      const timer = setTimeout(() => void load(), delay + 100);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [cutoff, load]);
  const review = async () => {
    if (busy) return;
    setBusy('review');
    const fresh = await read();
    setBusy('');
    if (!fresh) return;
    const count = early(fresh);
    if (!count) { setProblem(fresh.confirmed ? 'This day is already confirmed.' : 'This day can no longer be confirmed early.'); return; }
    setReviewed({ id: fresh.id, homes: count.homes, occupied: count.occupied });
    setSheet('confirm');
  };
  useEffect(() => { if (wanted) setHomeId(wanted); }, [wanted]);
  // A report closes the home and goes to the top: focus goes to the next stop's name once the page shows it, else to the day's.
  const reported = useRef(false);
  useEffect(() => {
    if (!reported.current) return;
    reported.current = false;
    (document.getElementById('crew-day-next') ?? document.getElementById('crew-day-title'))?.focus({ preventScroll: true });
  }, [day]);
  const shareable = day?.can.share;
  const past = day?.can_edit && day.past_customers > 0;
  useEffect(() => {
    if (shareable === undefined || (opens !== 'share' && opens !== 'past')) return;
    if (shareable) setSheet(opens === 'past' && past ? 'past' : 'share');
    // Once: closed, it stays closed after a reload.
    router.replace(window.location.pathname, { scroll: false });
  }, [opens, shareable, past, router]);

  const run = async (key: string, call: () => Promise<{ crew_day: Day; result?: Result }>, said?: (result: Result) => string | null, /** Without an answer: whether the day as it stands now shows that this very press arrived. */ arrived?: (now: Day) => boolean) => {
    if (busy) return;
    setBusy(key);
    setProblem('');
    const since = closings.current;
    try {
      const answer = await ask(call);
      if (since !== closings.current) { setBusy(''); void load(); return; }
      if (!sameDay(answer.crew_day)) return;
      setDay(answer.crew_day);
      setSheet(null);
      const words = said?.(answer.result ?? {});
      if (words) toast.success(words);
    } catch (error) {
      if (!current()) return;
      if (since !== closings.current) { setBusy(''); void load(); return; }
      team.refused(error);
      if (concernsTeam(error)) {
        if (apiError(error).code === 'TEAM_NEEDED') setSheet('team');
      }
      // Not a fault: Pantopus heard that this day is wanted, and looks for somebody.
      const { code, message } = apiError(error);
      if (key === 'confirm' || key === 'move') {
        // A lost reply can hide a saved decision. Never repeat it automatically.
        setSheet(null);
        setReviewed(null);
        setDay((current) => current);
        const fresh = await read();
        if (key === 'confirm' && fresh?.confirmed) toast.success('This Crew Day is confirmed.');
        else if (fresh) setProblem(message);
      } else {
        if (['HOMES_CHANGED', 'CHANGED', 'PRESS_CHANGED', 'PRESS_OLD'].includes(String(code))) await load();
        if (arrived && noAnswer(error)) {
          const fresh = await read();
          if (fresh && arrived(fresh)) { setSheet(null); setBusy(''); return; }
        }
        if (code === 'NEEDS_DUTY' && day && !['open', 'in_progress'].includes(day.status)) setHeard(message); else if (!(key.startsWith('late') && noAnswer(error))) setProblem(message);
      }
    }
    setBusy('');
  };
  // Without a rate or the crew's own word nobody can book yet: a day from an older app, or one Pantopus prepared.
  const askTax = day?.can.open === true && day.tax_rate_bp === 0 && !day.not_taxed;
  const openIt = () => {
    if (!day) return;
    if (askTax && (taxOpen(tax) || rateOf(tax.rate) === null)) { setTaxPressed(true); setTimeout(() => toFirstMissing(taxBox.current), 0); return; }
    void run('open', async () => {
      if (askTax && !tax.none) {
        const since = closings.current;
        const edited = await ask(() => crewDays.editDay(day.id, { tax_rate_bp: rateOf(tax.rate) ?? 0 }));
        if (since !== closings.current || !sameDay(edited.crew_day)) throw new Error('Check your access to this day.');
        setDay(edited.crew_day);
      }
      return calendar.check((checked) => ask(() => crewDays.openDay(day.id, { ...checked, ...(askTax && tax.none ? { not_taxed: true } : {}) })));
    }, () => 'Your Crew Day is open. Share the link.');
  };
  const late = (minutes: number, date: string) => {
    const before = day ? timesOn(day, date) : null;
    void run(`late${minutes}`, () => lateOnce(`${minutes} ${date}`, (tryId) => crewDays.runningLate(dayId, minutes, date, tryId), before), ({ moved = 0, text, homes = [] }) => {
      // Homes that were asked, or need another day: it stays on the page, not in a toast.
      const cannot = homes.filter((home) => home.kind === 'cannot').map((home) => home.id);
      setLateSaid(text && homes.some((home) => home.kind !== 'told') ? { text, cannot } : null);
      return text ? (homes.every((home) => home.kind === 'told') ? text : null) : `${moved} ${moved === 1 ? 'home' : 'homes'} told.`;
    }, (now) => movedBy(before, timesOn(now, date), minutes));
  };
  const open = (next: Sheet) => { setProblem(''); setText(next === 'message' ? "We'll be on your street that day. We'll send an arrival time before we come." : ''); setSheet(next); };
  const openTeam = () => {
    team.setPicked(null);
    team.refresh();
    open('team');
  };
  if (!day) return <div className="mx-auto max-w-sm space-y-4 px-4 py-16 text-center">{problem ? <><p role="alert" className="text-sm text-app-text">{problem}</p><button type="button" className={secondaryButton} onClick={() => void load()}>Try again</button></> : <p role="status" className="text-sm text-app-text-secondary">Opening the Crew Day…</p>}</div>;

  const { state, can } = day;
  // Somebody of the business who neither works this route nor edits the day sees its homes and opens none.
  const opensHomes = opensHomesOf(day);
  const keyOf = (home: crewDays.CrewDayHome) => (opensHomes ? home.id : home.label);
  const bound = boundBy(day.pilot);
  const routes = routesOf(day);
  const shownRoute = routes.find((r) => r.date === route) ?? routes.find((r) => r.done < r.total) ?? routes[0];
  const onDay = day.status === 'in_progress' || day.routes.some((r) => r.stops.some((s) => s.address));
  // When each stop is likely to be reached, by the crew's own minutes for a home. It is for the crew alone.
  const times = new Map(day.routes.flatMap((r) => r.stops).filter((home) => home.about_text && home.minutes).map((home) => [keyOf(home), `${home.about_text}, ${home.minutes} minutes`]));
  // On the day, a stop is in the route above: listed once.
  const onRoute = new Set(onDay && shownRoute ? [...shownRoute.stops, ...shownRoute.off_route].map(keyOf) : []);
  const groups = day.groups.map((group) => ({ ...group, homes: group.homes.filter((home) => !onRoute.has(keyOf(home))) })).filter((group) => group.homes.length > 0);
  const move = (from: number, to: number) => {
    if (!shownRoute) return;
    const ids = shownRoute.stops.map((s) => s.id);
    ids.splice(to, 0, ...ids.splice(from, 1));
    void run('order', () => crewDays.setRouteOrder(day.id, ids));
  };
  const openHome = (id: string, step: Step = null) => { setFirstStep(step); setHomeId(id); };
  // The first home still to be worked on, on the day itself.
  const stepping = onDay && opensHomes ? (shownRoute?.stops ?? []).filter((home) => home.actions.some((a) => STEPS.includes(a.key) || (a.key === 'stop_report' && a.style === 'primary' && !home.stop?.urgent))) : [];
  const nextStop = stepping.reduce<crewDays.CrewDayHome | undefined>((best, home) => (best && turn(best) <= turn(home) ? best : home), undefined);
  const crewNames = day.assigned_user_ids.length;
  const names = day.assigned_user_ids.map((id) => team.people.find((member) => member.id === id)?.name);
  const routeWho = !crewNames ? 'Nobody picked yet' : names.every(Boolean) ? names.join(', ') : `${crewNames} ${crewNames === 1 ? 'person' : 'people'} picked`;
  const tools: Tool[] = [
    ...(can.message_all ? [{ key: 'message', icon: MessageSquare, title: 'Message every home', line: 'One private message each', act: () => open('message') }] : []),
    ...(!unread && can.move ? [{ key: 'move', icon: CloudRain, title: day.rain_date ? `Move to ${day.rain_date.date_text}` : 'Move for rain', line: bound && !day.rain_date ? 'This day has no rain date' : 'Each home takes a new date or cancels free', act: () => open('move') }] : []),
    ...(day.can_edit ? [{ key: 'team', icon: Users, title: 'Who works this route', line: day.team ? day.team.name + ' · ' + routeWho : routeWho, act: openTeam }] : []),
    ...(day.past_customers > 0 && day.can_edit && day.status === 'open' && day.committed < day.capacity ? [{ key: 'past', icon: Users, title: 'Invite past customers nearby', line: 'Choose who hears about this day', act: () => open('past') }] : []),
    ...(can.repeat ? [{ key: 'repeat', icon: Repeat, title: 'Repeat this route', line: 'The same street and prices on a new date', act: () => router.push(`/app/businesses/${businessId}/crew-days/new?repeat=${day.id}`) }] : []),
  ];
  if (can.cancel) tools.push({ key: 'cancel', icon: Ban, title: 'Call off this day', line: 'Every home hears at once', act: () => open('cancel') });
  // Someone who only works the route: the stop in front of them, then what comes after it.
  const worker = !day.can_edit;
  const calm = Boolean(nextStop) && ['good', 'info'].includes(state.tone);
  const count = !unread && day.id === dayId ? early(day) : null;
  const sure = count?.occupied ? undefined : count?.homes;
  const homesIn = `${sure} ${sure === 1 ? 'home' : 'homes'}`;
  const enoughIn = Boolean(day.decided_by_cards && day.min_homes && sure && sure >= day.min_homes);
  const fixing = count?.fixing_text;
  // The server warns while a day forms only where no new home can join and too few are in: then this is the one way it goes ahead.
  const onlyWay = state.key === 'forming' && state.tone === 'warn';
  const panel = opensHomes && homeId && <HomePanel board={access} dayId={dayId} key={`${homeId}${firstStep ?? ''}`} homeId={homeId} pilot={day.pilot ?? null} first={firstStep} known={shownRoute?.stops.find((home) => home.id === homeId) ?? null} manager={worker ? day.manager_phone : undefined} onChanged={() => void load()} onReported={() => { reported.current = true; setHomeId((open) => open === homeId ? null : open); window.scrollTo({ top: 0 }); }} onClose={() => setHomeId(null)} />;
  // Beside the route; under it while a stop is open there.
  const dayCards = (
    <>
          {shownRoute?.time && shownRoute.total > 0 && shownRoute.done < shownRoute.total && <RouteTime time={shownRoute.time} dateText={day.routes.length > 1 ? shownRoute.date_text : null} />}
          {day.can_edit === true && day.walk_ups && (day.walk_ups.can_change || (day.walk_ups.why && onDay)) &&
            <WalkUps key={JSON.stringify(day.walk_ups)} board={access} day={{ ...day, walk_ups: day.walk_ups }} refresh={read} />}
          {day.money && (day.money.homes > 0 || day.money.moved) && <MoneyCard money={day.money} day={day} />}
          {day.money && <ByHome day={day} businessId={businessId} />}
          {day.credits && day.credits.length > 0 && <Card title="Money back for homes"><div className="space-y-3">{day.credits.map((credit, i) => <CreditLine key={i} credit={credit} />)}</div></Card>}
          {(day.can_edit || !onDay) && <Card title="This day"><Rows rows={[{ label: 'Spots', value: `${day.committed} of ${day.capacity} filled` }, /* For the crew alone. */ ...day.price_options.filter((one) => one.minutes).map((one) => ({ label: `Time for ${one.label}`, value: `${one.minutes} minutes` })), ...(day.public_standing ? [{ label: 'Homes read', value: day.public_standing.label }] : []), ...(day.status === 'cancelled' || ['called_off', 'moving'].includes(state.key) ? [] : [{ label: 'Goes ahead', value: day.confirmed || day.commitment === 'guaranteed' ? 'Yes' : `With ${day.min_homes} homes, by ${day.decide_by_text}` }]), { label: 'Booking closes', value: day.booking_closes_text }, ...(day.rain_date ? [{ label: 'Rain date', value: `${day.rain_date.date_text}, ${day.rain_date.window_text}` }] : []), { label: 'Found by', value: day.discoverable ? 'Link and people nearby' : 'Link only' }, { label: 'Invitation opened', value: `${day.invitations_opened} ${day.invitations_opened === 1 ? 'time' : 'times'}` }]} />{day.can_edit && day.tax_text && !askTax && !(day.money && day.money.homes > 0 && day.tax_rate_bp > 0) && <p className="mt-2 text-[0.8125rem] leading-5 text-app-text-secondary">{day.tax_text}</p>}{day.rain_check && <p className="mt-2 text-[0.8125rem] leading-5 text-app-text-secondary">Rain date: {day.rain_check.text}</p>}{day.can_edit && <SavingsWaiting prices={day.price_options} />}</Card>}
          {['open', 'in_progress'].includes(day.status) && <AskLine surface="crew_day" id={day.id} label="Ask about this Crew Day" question={day.money ? 'What\'s missing, and is it worth it?' : 'What is this day waiting for?'} page={`/app/businesses/${businessId}/crew-days/d/${day.id}`} className="-ml-3" />}
          {tools.length > 0 && (
            <Card title={onDay ? 'Run the day' : 'What you can do'}><Tools tools={tools} busy={busy} /></Card>
          )}
    </>
  );
  return (
    <div className={`mx-auto max-w-6xl px-4 py-4 ${besideRound}`}>
      <Link href={businessTabHref(businessId, 'crew-days')} className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Crew Days</Link>
      <div className="mt-1 flex flex-wrap items-start justify-between gap-4">
        <div><div className="flex flex-wrap items-center gap-2.5"><h1 id="crew-day-title" tabIndex={-1} className="outline-none text-2xl font-bold leading-tight tracking-tight text-app-text">{day.title}</h1>{onDay && day.service_date === new Date().toLocaleDateString('en-CA', { timeZone: day.timezone }) && <Chip tone="info">Today</Chip>}<Chip tone={state.tone}>{state.label}</Chip></div><div className="mt-1.5"><When>{day.date_text}, {day.window_text}</When></div>
          {day.address_note_text && <p className="mt-1.5 flex items-start gap-2 text-sm leading-5 text-app-text-secondary"><Lock className="mt-0.5 h-4 w-4 flex-none" aria-hidden />{day.address_note_text}</p>}</div>
        <div className="flex flex-wrap gap-2">
          {can.share && (day.can_edit || !onDay) && <button type="button" className={`${secondaryButton} !w-auto`} onClick={() => open('share')}><QrCode className="h-4 w-4" aria-hidden />Share or print</button>}
          {day.can_edit && day.editable_fields.length > 0 && <Link href={`/app/businesses/${businessId}/crew-days/d/${day.id}/edit`} className={`${secondaryButton} !w-auto`}><Pencil className="h-4 w-4" aria-hidden />Edit</Link>}
        </div>
      </div>
      <DayPrices.Provider value={day.price_options}>
      <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <div className="space-y-5">
          {!calm && <StateCard tone={state.tone} title={state.title} body={state.body}>{state.key === 'forming' && day.min_homes && (state.progress ? <Progress committed={state.progress.done} needed={state.progress.of} label={state.title} /> : <Progress committed={Math.min(day.committed, day.min_homes)} needed={day.min_homes} />)}</StateCard>}
          {!sheet && <Problem>{problem}</Problem>}
          {unread && !sheet && <button type="button" className={secondaryButton} onClick={() => void load()}>Refresh this day</button>}
          {day.team && <Card title={day.team.name}>
            {day.team.equipment.length > 0 && <p className="text-sm text-app-text-secondary">{day.team.equipment.map((e) => e.name).join(', ')}</p>}
            {day.team.needs.map((text, i) => <p key={i} className="mt-2 rounded-xl bg-app-warning-bg p-2 text-sm text-app-text">{text}</p>)}
          </Card>}
          {day.places && ['open', 'in_progress'].includes(day.status) && <StateCard tone="warn" title="Fewer homes fit now" body={day.places.text} />}
          {day.mix?.text && ['open', 'in_progress'].includes(day.status) && <p className="text-sm leading-5 text-app-text-secondary">{day.mix.text}</p>}
          {opensHomes && lateUnheard && lateUnheard.date === (shownRoute?.date ?? day.service_date) && <div role="status"><StateCard tone="warn" title="We don't know yet whether every home was told" body={lateUnheardText(lateUnheard.minutes, day.once_numbers === true, askedSince(latePress?.before ?? null, timesOn(day, lateUnheard.date)))} /></div>}
          {opensHomes && lateSaid && <div role="status"><StateCard tone={lateSaid.cannot.length ? 'warn' : 'info'} title="You're running late" body={lateSaid.text}><div className="mt-3 flex flex-wrap gap-2">{day.groups.flatMap((group) => group.homes).filter((home) => lateSaid.cannot.includes(home.id)).map((home) => <button key={home.id} type="button" className={`${secondaryButton} !w-auto`} onClick={() => openHome(home.id, 'new_time')}>{home.address ? `${home.label}, ${home.address.line}` : home.label}</button>)}<button type="button" className={quietButton} onClick={() => setLateSaid(null)}>Hide this</button></div></StateCard></div>}
          {heard && !['open', 'in_progress'].includes(day.status) && <div role="status"><StateCard tone="info" title="Pantopus looks for somebody on duty" body={heard} /></div>}
          {day.paid_routes && !day.paid_routes.open && day.paid_routes.text && day.can_edit && !heard && !['done', 'cancelled'].includes(day.status) && state.key !== 'called_off' && !day.paid_routes.text.startsWith(state.title) && <StateCard tone="neutral" title={can.open ? 'Pantopus looks for somebody on duty' : ['open', 'in_progress'].includes(day.status) ? 'This day takes no new homes' : "Paid bookings aren't open right now"} body={day.paid_routes.text} />}
          {askTax && <div ref={taxBox}><Card title="Before homes can book"><TaxSaid note={day.tax_note} tax={tax} onTax={setTax} asked={taxPressed} /></Card></div>}
          {can.open && <button type="button" className={crewButton} disabled={Boolean(busy)} onClick={openIt}><Busy on={busy === 'open'}>{day.status === 'awaiting_crew' ? 'Approve and open' : 'Open for booking'}</Busy></button>}
          {count && <div>
            <button type="button" disabled={Boolean(busy)} className={onlyWay ? crewButton : `${quietButton} -ml-3 text-left`} onClick={() => void review()}>
              <Busy on={busy === 'review'}>{count.button}</Busy>{!onlyWay && <ChevronRight className="h-4 w-4 flex-none" aria-hidden />}
            </button>
            <p className={`${onlyWay ? 'mt-2' : '-mt-1'} text-sm leading-5 text-app-text-secondary`}>{count.occupied ?? (enoughIn ? `You would come even if fewer than ${day.min_homes} cards hold.` : `You would come for ${homesIn}, even if no more join.`)}</p>
            {fixing && <p className="mt-1 text-sm leading-5 text-app-text-strong">{fixing}</p>}
          </div>}
          {day.rain && <Card title="Answers to the new dates"><p className="mb-3 flex flex-wrap gap-2"><Chip tone="good">{day.rain.accepted} accepted</Chip><Chip tone="warn">{day.rain.waiting} waiting</Chip><Chip>{day.rain.declined} declined</Chip></p><p className="text-sm leading-5 text-app-text-secondary">Homes answer by {day.rain.deadline_text}. No answer releases that spot, free.</p></Card>}
          {day.could_go && <StateCard tone="info" title="Homes that need another day" body={day.could_go.text} />}
          {nextStop && !(wide && homeId === nextStop.id) && <NextStop board={access} dayId={dayId} key={JSON.stringify([nextStop.id, nextStop.status, nextStop.actions, day.can_edit, day.on_route])} home={nextStop} doHere={day.can_edit ? null : day.included} at={(shownRoute?.stops.indexOf(nextStop) ?? 0) + 1} of={shownRoute?.stops.length ?? 1} onChanged={load} onOpen={(step) => openHome(nextStop.id, step ?? null)} />}
          {worker && day.manager_phone && <ManagerCall phone={day.manager_phone} />}
          {can.open && <Card title="What homes will see"><OfferPreview offer={{ ...day, crew_name: day.crew?.name ?? null }} feePct={day.money?.fee_pct ?? null} /></Card>}
          {onDay && shownRoute && shownRoute.total + shownRoute.off_route.length > 0 && (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold text-app-text">{worker && nextStop ? 'Other stops' : 'Route'} <span className="text-sm font-medium text-app-text-secondary">{shownRoute.done} of {shownRoute.total} reported done</span></h2>{opensHomes && shownRoute.done < shownRoute.total && <button type="button" className={quietButton} onClick={() => open('late')}><Clock className="h-4 w-4" aria-hidden />Running late</button>}</div>
              {day.routes.length > 1 && <div className="flex flex-wrap gap-2" role="tablist" aria-label="Route date">{day.routes.map((r) => <button key={r.date} type="button" role="tab" aria-selected={r.date === shownRoute.date} onClick={() => setRoute(r.date)} className={`min-h-11 rounded-full border px-4 text-sm font-semibold ${r.date === shownRoute.date ? 'border-app-business bg-app-business-bg text-app-business' : 'border-app-border-strong text-app-text'}`}>{r.date_text} ({r.total})</button>)}</div>}
              <ol className="space-y-2">{shownRoute.stops.map((home, i) => (worker && !ordering && home.id === nextStop?.id ? null : <HomeRow key={keyOf(home)} home={home} time={times.get(keyOf(home))} chosen={opensHomes && home.id === homeId} onOpen={opensHomes ? () => openHome(home.id) : undefined} order={{ at: i + 1, shown: opensHomes && ordering, up: i > 0 ? () => move(i, i - 1) : null, down: i < shownRoute.stops.length - 1 ? () => move(i, i + 1) : null }} />))}</ol>
              {opensHomes && shownRoute.stops.length > 1 && shownRoute.done < shownRoute.total && <button type="button" aria-pressed={ordering} className={quietButton} onClick={() => setOrdering(!ordering)}>{ordering ? 'Keep this order' : 'Change order'}</button>}
              {shownRoute.off_route.length > 0 && <><h3 className="text-sm font-semibold text-app-text-secondary">Not on the route yet</h3><ul className="space-y-2">{shownRoute.off_route.map((home) => <HomeRow key={keyOf(home)} home={home} chosen={opensHomes && home.id === homeId} onOpen={opensHomes ? () => openHome(home.id) : undefined} />)}</ul></>}
            </section>
          )}
          {groups.map((group) => (
            <section key={group.key} className="space-y-2.5"><h2 className="text-base font-bold text-app-text">{group.label} <span className="font-medium text-app-text-secondary">{group.homes.length}</span></h2><ul className="space-y-2">{group.homes.map((home) => <HomeRow key={keyOf(home)} home={home} time={times.get(keyOf(home))} chosen={opensHomes && home.id === homeId} onOpen={opensHomes ? () => openHome(home.id) : undefined} />)}</ul></section>
          ))}
          {groups.length === 0 && onRoute.size === 0 && day.status === 'open' && <Card><Users className="h-6 w-6 text-app-business" aria-hidden /><p className="mt-2 font-semibold text-app-text">No homes yet</p><p className="mt-1 text-sm leading-5 text-app-text-secondary">Share the link or hang printed cards on the street. {day.invitations_opened > 0 ? `The invitation was opened ${day.invitations_opened} ${day.invitations_opened === 1 ? 'time' : 'times'}.` : ''}</p><button type="button" className={`${crewButton} mt-3`} onClick={() => open('share')}>Share or print</button></Card>}
          {wide && panel && dayCards}
        </div>
        <div className="space-y-5">
          {wide && panel && <div className="rounded-2xl border border-app-border bg-app-surface p-5">{panel}</div>}
          {!(wide && panel) && dayCards}
        </div>
      </div>
      <BottomSheet open={!wide && Boolean(panel)} onClose={() => setHomeId(null)} title={homeId ? day.groups.flatMap((group) => group.homes).map((home) => (home.id === homeId ? home.address?.line ?? home.label : '')).find(Boolean) ?? 'One home' : undefined} tall fill className={longSheet}><div className="pb-6">{!wide && panel}</div></BottomSheet>
      </DayPrices.Provider>
      <BottomSheet open={can.share === true && (sheet === 'share' || sheet === 'past')} onClose={() => setSheet(null)} title="Street invitation" subhead="The same for every home. It never shows who has booked." tall>{can.share === true && (sheet === 'share' || sheet === 'past') && <ShareCard key={day.share_url} board={access} day={day} choose={sheet === 'past'} refresh={read} />}</BottomSheet>
      <BottomSheet open={sheet === 'confirm'} onClose={() => setSheet(null)} title={count?.title ?? 'Confirm this day'}>
        <div className="space-y-4 pb-4">
          {count && reviewed?.id === day.id && count.homes === reviewed.homes && count.occupied === reviewed.occupied ? <>
            <p className="text-sm leading-5 text-app-text-strong">{count.occupied ?? (enoughIn ? `${homesIn} ${sure === 1 ? 'is' : 'are'} in. Their cards decide by ${day.decide_by_text} whether the day goes ahead.` : `You asked for ${day.min_homes} homes. You would come for ${homesIn}.`)} If you confirm now, you come even if a card can’t be held or a home cancels. You can’t go back to a minimum afterwards.</p>
            <p className="text-sm leading-5 text-app-text-strong">Every home keeps its agreed price.</p>
            {fixing && <p className="text-sm leading-5 text-app-text-strong">{fixing}</p>}
            {day.money && <Rows rows={[{ label: 'Projected for you', value: dollars(day.money.projected_net_cents), strong: true }]} />}
            <button type="button" className={crewButton} disabled={Boolean(busy)} onClick={() => void run('confirm', () => crewDays.confirmDay(day.id, count.homes), () => 'This Crew Day is confirmed.')}><Busy on={busy === 'confirm'}>{count.button}</Busy></button>
            <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => setSheet(null)}>Keep my minimum</button>
          </> : <>
            <Problem>{problem || (count ? 'The number of homes changed. Review the day again before you confirm.' : day.confirmed ? 'This day is already confirmed.' : 'This day can no longer be confirmed early.')}</Problem>
            <button type="button" className={secondaryButton} onClick={() => setSheet(null)}>Close</button>
          </>}
        </div>
      </BottomSheet>
      <BottomSheet open={sheet === 'move'} onClose={() => setSheet(null)} title="Move for rain" subhead={bound && !day.rain_date ? undefined : 'The visit is off for every home until it picks a date or cancels free. Prices stay the same.'} tall>{bound ? <RainMove day={day} busy={busy === 'move'} problem={problem} onCancel={() => open('cancel')} onSubmit={(data) => void run('move', () => calendar.check((checked) => crewDays.moveDay(day.id, { ...data, ...checked })), () => 'Sent. Each home answers for itself.')} /> : <DatesForm min={2} first={day.rain_date ?? null} start={day.window_start} end={day.window_end} note="Rain is in the forecast." submitLabel="Send new dates" busy={busy === 'move'} problem={problem} onSubmit={(data) => void run('move', () => calendar.check((checked) => crewDays.moveDay(day.id, { ...data, ...checked })), () => 'Sent. Each home answers for itself.')} />}</BottomSheet>
      <BottomSheet open={sheet === 'message'} onClose={() => setSheet(null)} title="Message every home" subhead="Each home gets its own private message. Replies come back one by one."><div className="space-y-4 pb-4"><Field label="Message">{(p) => <TextArea {...p} rows={4} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />}</Field><Problem>{problem}</Problem><button type="button" className={crewButton} disabled={Boolean(busy) || !text.trim()} onClick={() => void run('message', () => messageOnce(markOf(text.trim()), (tryId) => crewDays.messageAll(day.id, text.trim(), tryId)), (r) => `Sent to ${r.sent} ${r.sent === 1 ? 'home' : 'homes'}.`)}><Busy on={busy === 'message'}>Send</Busy></button></div></BottomSheet>
      <BottomSheet open={opensHomes && sheet === 'late'} onClose={() => setSheet(null)} title="Running late" subhead={bound ? 'Every home still waiting hears it now. The hours a home agreed to never move without its yes.' : 'Every home still waiting on this route hears the new time.'}><div className={`grid gap-2.5 pb-4 ${day.running_late ? 'grid-cols-1' : 'grid-cols-2'}`}>{(day.running_late?.choices ?? [15, 30, 60, 90].map((minutes) => ({ minutes, text: null }))).map(({ minutes, text: what }) => <button key={minutes} type="button" className={`${secondaryButton} ${what ? '!block !text-left' : ''}`} disabled={Boolean(busy)} onClick={() => late(minutes, shownRoute?.date ?? day.service_date)}><Busy on={busy === `late${minutes}`}>{minutes} minutes{what && <span className="block text-sm font-normal leading-5 text-app-text-secondary">{what}</span>}</Busy></button>)}<div className="col-span-full"><Problem>{lateUnheard && lateUnheard.date === (shownRoute?.date ?? day.service_date) ? lateUnheardText(lateUnheard.minutes, day.once_numbers === true, askedSince(latePress?.before ?? null, timesOn(day, lateUnheard.date))) : problem}</Problem></div></div></BottomSheet>
      <BottomSheet open={sheet === 'team'} onClose={() => setSheet(null)} title="Who works this route" subhead="They see each address and its access instructions from 5 PM the evening before." tall>
        {day.can_edit && <div className="space-y-3 pb-4">
          <RouteTeam route={team} change={() => setProblem('')} pressed />
          <p className="text-sm leading-5 text-app-text-secondary">Whoever may edit this day sees addresses from 48 hours before. With nobody picked, they see the access instructions too.</p>
          <Problem>{problem}</Problem>
          <button type="button" className={crewButton} disabled={Boolean(busy || team.why || (team.page && !team.people.length))} onClick={() => void run('team', () => calendar.check(async (checked) => {
            const fresh = await read();
            if (!fresh?.can_edit || JSON.stringify([day.team, day.assigned_user_ids]) !== JSON.stringify([fresh.team, fresh.assigned_user_ids])) {
              throw Object.assign(new Error('Check who is assigned to this day and choose again.'), { code: 'TEAM_CHANGED' });
            }
            await team.verify();
            return ask(() => crewDays.editDay(day.id, { ...team.assignment, ...checked }));
          }), () => 'Saved.')}><Busy on={busy === 'team'}>Save</Busy></button>
        </div>}
      </BottomSheet>
      <BottomSheet open={sheet === 'cancel'} onClose={() => setSheet(null)} title="Call off this day?"><div className="space-y-4 pb-4"><p className="text-sm leading-5 text-app-text-strong">{day.cancel_text}</p><Field label="Why (optional)">{(p) => <TextArea {...p} rows={2} maxLength={300} value={text} onChange={(e) => setText(e.target.value)} />}</Field><Problem>{problem}</Problem><button type="button" className={`${crewButton} !bg-app-error-solid`} disabled={Boolean(busy)} onClick={() => void run('cancel', () => crewDays.cancelDay(day.id, text.trim()), undefined, (now) => now.status === 'cancelled')}><Busy on={busy === 'cancel'}>Call it off</Busy></button><button type="button" className={secondaryButton} onClick={() => setSheet(null)}>Keep the day</button></div></BottomSheet>
      {calendar.prompt}
    </div>
  );
}
