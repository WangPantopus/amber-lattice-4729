'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Download } from 'lucide-react';
import { crewDays, onTokenChange } from '@pantopus/api';
import { saveBlob } from '@/lib/saveBlob';
import BottomSheet from '@/components/ui/BottomSheet';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { apiError } from '@/components/money/money';
import { askingAs, isPerson, personOf } from '../lostTap';
import { Busy, Card, Field, Problem, Rows, TextInput, besideRound, crewButton, inputClass, quietButton, secondaryButton } from '../parts';

type Page = crewDays.CrewDaySeasonPage;
type Plan = crewDays.CrewDaySeasonPlanRow;
type Credit = crewDays.CrewDaySeasonCredit;
type Cycle = crewDays.CrewDaySeasonCycle;
type Target = NonNullable<Page['credit_target']>;
type Day = crewDays.CrewDayCard;
const MONEY = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const money = (cents: number) => MONEY.format(cents / 100).replace('-', '−');
/** Days that can still take a new home, so a credit can reach somebody. */
const OPEN = ['draft', 'awaiting_crew', 'pending_review', 'open'];
const note = 'text-sm leading-5 text-app-text-secondary';

type Action = 'pause' | 'resume' | 'credits';
type Change = { plan: Plan; what: 'pause' | 'resume' } | { plan: Plan; what: 'credits'; credit: Credit; month: Cycle; dayId: string; homes?: number };

// The confirmation identifies a location by its visible label, never its position in a list.
const locationName = (plan: Plan) => plan.label?.normalize('NFKC').replace(/\p{Cf}/gu, '').trim().replace(/\s+/g, ' ').toLowerCase();
function distinctLocation(page: Page, plan: Plan) {
  if (page.plans.length === 1) return true;
  const name = locationName(plan);
  return !!name && page.plans.filter((row) => locationName(row) === name).length === 1;
}

function terms(page: Page, plan: Plan, what: Action): crewDays.CrewDaySeasonChange | null {
  const { location_id, price_cents, plan_revision } = plan;
  if (plan.revision !== 181 || typeof location_id !== 'string' || !location_id.trim() || typeof plan_revision !== 'string' || !plan_revision.trim()
    || !Number.isSafeInteger(price_cents) || price_cents <= 0 || !Number.isFinite(Date.parse(plan.paid_through ?? ''))
    || page.plans.filter((row) => row.location_id === location_id).length !== 1 || plan.can?.[what] !== true) return null;
  if (!distinctLocation(page, plan)) return null;
  if (what === 'resume' ? (!['paused', 'ending'].includes(plan.status) || !plan.resume_text?.trim()) : plan.status !== 'active') return null;
  if (what === 'pause' && !plan.pause_text?.trim()) return null;
  return { location_id, price_cents, plan_revision };
}

const counted = (n: number, max: number) => Number.isSafeInteger(n) && n >= 0 && n <= max;
function validCredit(credit: Credit, price: number) {
  const { home_cents: home, cap_cents: cap, homes_left: left, days } = credit;
  if (!Number.isSafeInteger(home) || home <= 0 || !Number.isSafeInteger(cap) || cap <= 0 || cap > price
    || !counted(cap / home, 500) || !counted(left, cap / home) || !Array.isArray(days)) return false;
  const seen = new Set<string>();
  let total = left;
  for (const day of days) {
    if (!day.crew_day_id || seen.has(day.crew_day_id) || !counted(day.homes, 100)
        || !counted(day.taken, day.homes) || !counted(day.used, day.taken)) return false;
    total += day.homes;
    seen.add(day.crew_day_id);
  }
  return total <= cap / home;
}
function maximum(credit: Credit, now: number) {
  return Math.min(100, now + credit.homes_left);
}

/** No first-location fallback, even when taking a day's allocation back to zero. */
function paidMonth(page: Page, credit: Credit) {
  const plan = page.plans.find((row) => row.location_id === credit.location_id);
  const month = page.cycles.find((row) => row.id === credit.cycle_id);
  if (!plan || !terms(page, plan, 'credits') || page.credits.can_edit !== true || !month
    || typeof credit.cycle_id !== 'string' || !credit.cycle_id.trim()
    || page.cycles.filter((one) => one.id === credit.cycle_id).length !== 1
    || page.credits.cycles.filter((one) => one.cycle_id === credit.cycle_id).length !== 1
    || !validCredit(credit, plan.price_cents) || (credit.homes_left > 0 && page.credits.available !== true)
    || month.location_id !== credit.location_id || month.price_cents !== plan.price_cents || month.refunded_cents !== 0
    || month.over !== false || month.ends_on !== credit.ends_on || !month.starts_on || !month.ends_on) return null;
  return { plan, month };
}

function daysFor(page: Page, credit: Credit, days: Day[]) {
  const current = paidMonth(page, credit);
  if (!current) return [];
  return days.filter((day) => {
    if (typeof day.id !== 'string' || !day.id.trim() || days.filter((one) => one.id === day.id).length !== 1 || !day.service_date
      || day.service_date < current.month.starts_on || day.service_date > current.month.ends_on) return false;
    const owners = page.credits.cycles.filter((row) => row.days.some((one) => one.crew_day_id === day.id));
    if (owners.length && (owners.length !== 1 || owners[0].cycle_id !== credit.cycle_id)) return false;
    return OPEN.includes(day.status);
  });
}

function sameTarget(a: Target, b: Target) {
  return a.crew_day_id === b.crew_day_id && a.location_id === b.location_id && a.cycle_id === b.cycle_id
    && a.credit_revision === b.credit_revision && a.home_cents === b.home_cents && a.cap_cents === b.cap_cents;
}

function reviewed(page: Page, change: Change) {
  const plan = page.plans.find((row) => row.location_id === change.plan.location_id);
  if (!plan || JSON.stringify(plan) !== JSON.stringify(change.plan) || Date.parse(plan.paid_through ?? '') <= Date.now()) return null;
  if (change.what === 'credits') {
    const credit = page.credits.cycles.find((row) => row.cycle_id === change.credit.cycle_id);
    const target = page.credit_target;
    const current = credit && paidMonth(page, credit);
    if (!current || JSON.stringify(current.month) !== JSON.stringify(change.month) || JSON.stringify(credit) !== JSON.stringify(change.credit)
      || !target || target.crew_day_id !== change.dayId || target.location_id !== plan.location_id
      || target.cycle_id !== current.month.id || typeof target.credit_revision !== 'string' || !target.credit_revision.trim()
      || target.home_cents !== change.credit.home_cents || target.cap_cents !== change.credit.cap_cents) return null;
  }
  return terms(page, plan, change.what);
}

/** One day's number of homes with a credit: what it should have, not one to add. */
function Homes({ day, credit, now, saving, onSave }: { credit: Credit; /** Said aloud: which day this box is for. */ day: string; now: number; saving: boolean; onSave: (homes: number) => void }) {
  // Given `key={now}`, so what is typed starts again from the server's number when that changes.
  const [typed, setTyped] = useState(String(now));
  const value = /^\d{1,3}$/.test(typed.trim()) ? Number(typed) : null;
  const limit = maximum(credit, now);
  const valid = !saving && value !== null && value <= limit && value !== now;
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (valid) onSave(value); }}>
      <p className={`w-full ${note}`}>{money(credit.home_cents)} per home, up to {money(credit.cap_cents)} this month. Up to {limit} {limit === 1 ? 'home' : 'homes'} on this day.</p>
      <div className="w-24"><Field label="Homes">{(p) => <TextInput {...p} aria-label={`Homes with money back, ${day}`} inputMode="numeric" value={typed} onChange={(e) => setTyped(e.target.value)} />}</Field></div>
      <button type="submit" aria-label={`Save homes for ${day}`} className={`${secondaryButton} !w-auto`} disabled={!valid}><Busy on={saving}>Save</Busy></button>
    </form>
  );
}

function Credits({ credit, days, canEdit, busy, chosen, onChoose, onSave }: {
  credit: Credit; days: Day[]; canEdit: boolean; busy: string; chosen: string;
  onChoose: (dayId: string) => void; onSave: (dayId: string, homes: number) => void;
}) {
  const has = new Set(credit.days.map((one) => one.crew_day_id));
  const choices = days.filter((day) => OPEN.includes(day.status) && !has.has(day.id));
  const picked = choices.some((day) => day.id === chosen) ? chosen : '';
  return (
    <div className="space-y-3">
      {credit.text && <p className={note}>{credit.text}</p>}
      {credit.days.length > 0 && <ul className="divide-y divide-app-border-subtle">{credit.days.map((one) => (
        <li key={one.crew_day_id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
          <span className="min-w-0"><span className="block font-semibold text-app-text">{one.title ?? 'A Crew Day'}</span><span className={`block ${note}`}>{[one.date_text, days.find((day) => day.id === one.crew_day_id)?.window_text, `${one.taken} of ${one.homes} taken`, one.used ? `${one.used} used` : null].filter(Boolean).join(', ')}</span></span>
          {canEdit && days.some((day) => day.id === one.crew_day_id) && (chosen === one.crew_day_id
            ? <Homes credit={credit} key={one.homes} day={[one.title ?? 'a Crew Day', one.date_text].filter(Boolean).join(', ')} now={one.homes} saving={Boolean(busy)} onSave={(homes) => onSave(one.crew_day_id, homes)} />
            : <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => onChoose(one.crew_day_id)}>Change homes</button>)}
        </li>))}</ul>}
      {canEdit && choices.length > 0 && credit.homes_left > 0 && (
        <div className="flex flex-wrap items-end gap-2 border-t border-app-border-subtle pt-3">
          <div className="min-w-[12rem] flex-1"><Field label={credit.days.length ? 'Give credits on another day' : 'Give credits on a day'}>{(p) => (
            <select {...p} disabled={Boolean(busy)} className={inputClass} value={picked} onChange={(e) => onChoose(e.target.value)}>
              <option value="">Choose a day</option>
              {choices.map((day) => <option key={day.id} value={day.id}>{day.title}, {day.date_text}, {day.window_text}</option>)}
            </select>)}</Field></div>
          {picked && <Homes credit={credit} key={picked} day={choices.find((day) => day.id === picked)?.title ?? 'the chosen day'} now={0} saving={busy === picked} onSave={(homes) => onSave(picked, homes)} />}
        </div>
      )}
    </div>
  );
}

type PrivateRead = ReturnType<typeof askingAs>;
function Month({ businessId, cycle, read, current, unique }: {
  businessId: string; cycle: Cycle; read: PrivateRead; current: () => boolean; unique: boolean;
}) {
  const [statement, setStatement] = useState<crewDays.CrewDaySeasonStatement | null>(null);
  const [problem, setProblem] = useState('');
  const [shown, setShown] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const turn = useRef(0);
  useLayoutEffect(() => () => { turn.current += 1; }, []);
  const open = async (file: boolean) => {
    const request = ++turn.current;
    const wanted = () => request === turn.current && current();
    setProblem('');
    setShown(true);
    setDownloading(file);
    try {
      const { statement: fresh } = await read(() => crewDays.readSeasonStatement(businessId, cycle.id));
      if (!wanted()) return;
      if (!fresh || fresh.id !== cycle.id) throw new Error('We could not confirm this month. Close the statement and open it again.');
      setStatement(fresh);
      if (file) {
        const csv = await read(() => crewDays.readSeasonStatementCsv(businessId, fresh.id));
        if (!wanted()) return;
        if (!csv.size || !/^text\/csv(?:;|$)/i.test(csv.type)) throw new Error('We could not read the spreadsheet.');
        saveBlob(csv, `crew-day-season-${cycle.starts_on}.csv`);
      }
    } catch (error) {
      if (!wanted()) return;
      setStatement(null);
      setProblem(apiError(error).message);
    } finally {
      if (wanted()) setDownloading(false);
    }
  };
  const show = () => {
    if (!shown) { void open(false); return; }
    turn.current += 1;
    setStatement(null);
    setShown(false);
    setDownloading(false);
  };
  return (
    <li className="py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="min-w-0"><span className="block font-semibold text-app-text">{cycle.label}</span><span className={`block ${note}`}>{[cycle.tier_text, money(cycle.price_cents), cycle.refunded_cents ? `${money(cycle.refunded_cents)} went back` : null].filter(Boolean).join(', ')}</span></span>
        <button type="button" disabled={!unique} aria-expanded={shown} className={`${quietButton} -ml-3`} onClick={show}>{shown ? 'Close' : 'Statement'}</button>
      </div>
      {shown && <div className="mt-2 space-y-3">
        <Problem>{problem}</Problem>
        {!statement && !problem && <p role="status" className={note}>Loading the statement…</p>}
        {statement && <>
          <Rows rows={statement.lines.map((line) => ({ label: line.label, value: money(line.amount_cents), strong: line.key === 'net' }))} />
          {statement.text && <p className={note}>{statement.text}</p>}
          <p className={note}>{statement.days_text}</p>
          {statement.credits && <p className={note}>{statement.credits.text}</p>}
          {statement.entries.length > 0 && <ul className="divide-y divide-app-border-subtle">{statement.entries.map((entry, i) => (
            <li key={i} className="flex justify-between gap-3 py-2 text-sm"><span className="min-w-0 text-app-text">{entry.label}<span className={`block ${note}`}>{[entry.date_text, entry.day_title, entry.home].filter(Boolean).join(', ')}</span></span><span className="flex-none tabular-nums text-app-text">{money(entry.amount_cents)}</span></li>))}</ul>}
          <button type="button" disabled={downloading} onClick={() => void open(true)} className={`${secondaryButton} !w-auto`}><Download className="h-4 w-4" aria-hidden /><Busy on={downloading}>Download as a spreadsheet</Busy></button>
        </>}
      </div>}
    </li>
  );
}

/** A crew's plan for the season: what it is, what it gives, what its months came to. Every word and sum is the server's. */
export default function SeasonPlanPage({ businessId }: { businessId: string }) {
  return <Season key={businessId} businessId={businessId} />;
}

function Season({ businessId }: { businessId: string }) {
  const [person] = useState(() => personOf(null));
  const [readOnly, setReadOnly] = useState(false);
  const [chosen, setChosen] = useState<Page['credit_target']>(null);
  const [generation, setGeneration] = useState(0);
  const inFlight = useRef(false);
  const active = useRef(false);
  const version = useRef(0);
  const denied = useRef(false);
  const mine = useCallback(() => active.current && !denied.current && isPerson(null, person), [person]);
  const [page, setPage] = useState<Page | null>(null);
  const [days, setDays] = useState<Day[]>([]);
  const [problem, setProblem] = useState('');
  // What was refused about a day's number is said beside the days, where it was typed.
  const [refused, setRefused] = useState('');
  const [busy, setBusy] = useState('');
  const [ask, setAsk] = useState<{ plan: Plan; what: 'pause' | 'resume' } | null>(null);
  // The button that paused or started the plan goes with it: focus stays on that plan's card.
  const [acted, setActed] = useState<{ plan: string } | null>(null);
  useEffect(() => { if (acted && (!document.activeElement || document.activeElement === document.body)) document.querySelector<HTMLElement>(`[data-plan="${acted.plan}"]`)?.focus(); }, [acted]);
  const revoke = useCallback((why = 'Reload this page to check your access to the season plan.') => {
    if (!active.current || denied.current) return;
    denied.current = true;
    version.current += 1;
    setAsk(null);
    setChosen(null);
    setPage(null);
    setDays([]);
    setRefused('');
    setReadOnly(true);
    setProblem(why);
  }, []);
  // A refusal on any statement, export or change retires the whole private page.
  const read = useCallback(async <T,>(request: () => Promise<T>) => {
    const started = version.current;
    try {
      const response = await askingAs(mine)(request);
      if (version.current !== started) throw new Error('The page changed. Check it again.');
      return response;
    } catch (error) {
      const { status, message } = apiError(error);
      // Without the right to see money, reloading changes nothing: the server says whom to ask.
      if (!mine() || [401, 403, 404, 410].includes(status ?? 0)) revoke(!mine() ? undefined : status === 404 ? "The season plan isn't available for this business." : status === 403 ? message : undefined);
      throw error;
    }
  }, [mine, revoke]);
  const load = useCallback((dayId?: string) => {
    const started = ++version.current;
    const wanted = () => mine() && version.current === started;
    return read(() => crewDays.readSeasonPlan(businessId, dayId)).then(async (current) => {
      if (!wanted()) return;
      setPage(current);
      setGeneration((value) => value + 1);
      if (current.credits.can_edit) {
        const list = await read(() => crewDays.crewList(businessId)).catch(() => null);
        if (wanted()) setDays(list?.can_edit === true ? [...list.needs_you, ...list.active, ...list.drafts] : []);
      }
    }).catch((error) => {
      if (!wanted()) return;
      setPage(null);
      setProblem(apiError(error).message);
    });
  }, [businessId, mine, read]);
  useLayoutEffect(() => {
    active.current = true;
    const changed = () => { if (!mine()) revoke(); };
    const unsubscribe = onTokenChange(changed);
    window.addEventListener('storage', changed);
    window.addEventListener('focus', changed);
    document.addEventListener('visibilitychange', changed);
    return () => {
      active.current = false;
      version.current += 1;
      unsubscribe();
      window.removeEventListener('storage', changed);
      window.removeEventListener('focus', changed);
      document.removeEventListener('visibilitychange', changed);
    };
  }, [mine, revoke]);
  useEffect(() => { void load(); }, [load]);
  const run = async (change: Change) => {
    if (inFlight.current || !page || readOnly || !mine()) return;
    if (change.what === 'credits' && change.homes !== undefined
      && (!chosen || chosen.crew_day_id !== change.dayId || chosen.location_id !== change.plan.location_id
        || chosen.cycle_id !== change.credit.cycle_id)) return;
    setChosen(null);
    inFlight.current = true;
    setBusy(change.what === 'credits' ? change.dayId : 'plan');
    setProblem('');
    setRefused('');
    const stale = new Error('The plan or this month changed. Review the new terms before making another choice.');
    try {
      const list = change.what === 'credits' && change.homes !== undefined ? await read(() => crewDays.crewList(businessId)) : null;
      const latest = await read(() => crewDays.readSeasonPlan(businessId, change.what === 'credits' ? change.dayId : undefined));
      if (!mine()) return;
      const data = reviewed(latest, change);
      if (!data) {
        if (change.what === 'credits') throw new Error('We could not confirm this day for this location and paid month. Review the plan and choose a day again.');
        throw stale;
      }
      let saved: Page;
      if (change.what === 'credits') {
        const { credit, dayId, homes } = change;
        if (homes === undefined) {
          setChosen(latest.credit_target);
          return;
        }
        const target = latest.credit_target;
        const prior = credit.days.find((row) => row.crew_day_id === dayId)?.homes ?? 0;
        if (list?.can_edit !== true || !chosen || !target || !sameTarget(chosen, target)
          || !counted(homes, maximum(credit, prior)) || homes === prior) throw stale;
        const current = daysFor(latest, credit, [...list.needs_you, ...list.active, ...list.drafts]).find((day) => day.id === dayId);
        const previous = daysFor(page, credit, days).find((day) => day.id === dayId);
        if (!current || !previous || current.status !== previous.status || current.service_date !== previous.service_date
          || current.title !== previous.title || current.window_text !== previous.window_text) throw stale;
        const { cycle_id, credit_revision, home_cents, cap_cents } = chosen;
        saved = await read(() => crewDays.setSeasonCredit(businessId, dayId, {
          ...data, cycle_id, homes, credit_revision, home_cents, cap_cents,
        }));
      } else {
        saved = await read(() => change.what === 'resume' ? crewDays.resumeSeasonPlan(businessId, data) : crewDays.pauseSeasonPlan(businessId, data));
        setActed({ plan: change.plan.location_id });
      }
      if (!mine()) return;
      version.current += 1;
      setPage(saved);
      setGeneration((value) => value + 1);
    } catch (error) {
      // Never repeat a change on an unknown outcome. A new choice needs a fresh page.
      if (!mine()) return;
      const { message } = apiError(error);
      setPage(null);
      setAsk(null);
      (change.what === 'credits' ? setRefused : setProblem)(message);
      setDays([]);
      await load(change.what === 'credits' ? change.dayId : undefined);
    } finally {
      setAsk(null);
      setBusy('');
      inFlight.current = false;
    }
  };
  const back = <Link href={businessTabHref(businessId, 'crew-days')} className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Crew Days</Link>;
  if (!page) return <div className="mx-auto max-w-2xl px-4 py-6">{back}{problem ? <Card><Problem>{problem}</Problem>{!readOnly && <button type="button" className={`${secondaryButton} mt-3`} onClick={() => { setProblem(''); void load(); }}>Try again</button>}</Card> : <p role="status" className={`py-8 text-center ${note}`}>Loading the season plan…</p>}</div>;
  const { credits, compare } = page;
  const ambiguous = page.plans.some((plan) => !distinctLocation(page, plan));
  return (
    <div className={`mx-auto max-w-2xl space-y-5 px-4 py-4 ${besideRound}`}>
      {back}
      <div><h1 className="text-2xl font-bold leading-tight tracking-tight text-app-text">Season plan</h1><p className={`mt-1 ${note}`}>{page.never_sold}</p></div>
      <Problem>{ask ? '' : problem}</Problem>
      {ambiguous && <p className={note}>A separate location name is needed to change each plan.</p>}
      {page.plans.map((plan) => (
        <div key={plan.location_id} data-plan={plan.location_id} tabIndex={-1} className="rounded-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-business"><Card title={plan.label ?? plan.tier_text ?? 'Your plan'}>
          <p className="text-sm leading-5 text-app-text-strong">{[plan.label ? plan.tier_text : null, `${money(plan.price_cents)} a month`].filter(Boolean).join(', ')}</p>
          <p className={`mt-1 ${note}`}>{plan.text}</p>
          {!readOnly && terms(page, plan, 'pause') && <button disabled={Boolean(busy)} type="button" className={`${secondaryButton} mt-3 !w-auto`} onClick={() => { setProblem(''); setAsk({ plan, what: 'pause' }); }}>Pause the plan</button>}
          {!readOnly && terms(page, plan, 'resume') && <button disabled={Boolean(busy)} type="button" className={`${crewButton} mt-3 !w-auto`} onClick={() => { setProblem(''); setAsk({ plan, what: 'resume' }); }}>Start it again</button>}
        </Card></div>
      ))}
      {page.text && <Card><p className="text-sm leading-5 text-app-text-strong">{page.text}</p></Card>}
      {compare.options.length > 0 && (
        <Card title="With the plan and without">
          <ul className="space-y-2.5">{compare.options.map((one) => (
            <li key={one.key} className={`flex justify-between gap-3 ${one.enough ? '' : 'opacity-70'}`}>
              <span className="min-w-0"><span className="block text-sm font-semibold text-app-text">{one.label}</span>{one.text && <span className={`block ${note}`}>{one.text}</span>}</span>
              {one.cents !== null && <span className="flex-none text-sm tabular-nums text-app-text">{money(one.cents)}</span>}
            </li>))}</ul>
          {[compare.text, compare.quiet_text, compare.left_out].filter(Boolean).map((line) => <p key={line} className={`mt-2 ${note}`}>{line}</p>)}
        </Card>
      )}
      <Card title="Credits for homes">
        {credits.text && <p className={note}>{credits.text}</p>}
        <Problem>{refused}</Problem>
        {busy && busy !== 'plan' && <p className={note} role="status">Checking the day, location and paid month…</p>}
        {credits.cycles.map((credit) => {
          const current = paidMonth(page, credit);
          const eligible = daysFor(page, credit, days);
          return <div key={`${credit.cycle_id}-${generation}`} className="mt-3 space-y-2">
            {current && <p className="text-sm font-semibold text-app-text">{[current.plan.label, current.month.label, money(current.plan.price_cents)].filter(Boolean).join(', ')}</p>}
            <Credits credit={credit} days={eligible} canEdit={Boolean(current && !readOnly)} busy={busy}
              chosen={chosen && chosen.cycle_id === credit.cycle_id && chosen.location_id === credit.location_id ? chosen.crew_day_id : ''}
              onChoose={(dayId) => {
                if (current && dayId) void run({ what: 'credits', plan: current.plan, credit, month: current.month, dayId });
                else setChosen(null);
              }}
              onSave={(dayId, homes) => { if (current) void run({ what: 'credits', plan: current.plan, credit, month: current.month, dayId, homes }); }} />
          </div>;
        })}
      </Card>
      {page.cycles.length > 0 && (
        <Card title="Your months">
          {page.cycles_text && <p className={note}>{page.cycles_text}</p>}
          <ul className="mt-2 divide-y divide-app-border-subtle">{page.cycles.map((cycle, i) => (
            <Month key={`${generation}-${cycle.id}-${i}`} businessId={businessId} cycle={cycle} read={read} current={mine}
              unique={Boolean(cycle.id) && page.cycles.filter((other) => other.id === cycle.id).length === 1} />
          ))}</ul>
        </Card>
      )}
      <BottomSheet open={Boolean(ask)} onClose={() => { if (!busy) setAsk(null); }} title={ask?.what === 'resume' ? 'Start the plan again?' : 'Pause the plan?'}>
        {ask && <div className="space-y-4 pb-4">
          <p className="font-semibold text-app-text">{[ask.plan.label, ask.plan.tier_text, `${money(ask.plan.price_cents)} a month`].filter(Boolean).join(', ')}</p>
          <p className="text-sm leading-5 text-app-text-strong">{ask.what === 'resume' ? ask.plan.resume_text : ask.plan.pause_text}</p>
          <Problem>{problem}</Problem>
          <button type="button" className={crewButton} disabled={Boolean(busy)} onClick={() => void run(ask)}><Busy on={busy === 'plan'}>{ask.what === 'resume' ? 'Start it again' : 'Pause the plan'}</Busy></button>
          <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => setAsk(null)}>{ask.what === 'resume' ? 'Not now' : 'Keep it running'}</button>
        </div>}
      </BottomSheet>
    </div>
  );
}
