'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Download } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { apiError } from '@/components/money/money';
import { Busy, Card, Field, Problem, Rows, TextInput, besideRound, crewButton, inputClass, quietButton, secondaryButton } from '../parts';

type Page = crewDays.CrewDaySeasonPage;
type Plan = crewDays.CrewDaySeasonPlanRow;
type Credit = crewDays.CrewDaySeasonCredit;
type Day = crewDays.CrewDayCard;
const MONEY = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const money = (cents: number) => MONEY.format(cents / 100).replace('-', '−');
/** Days that can still take a new home, so a credit can reach somebody. */
const OPEN = ['draft', 'awaiting_crew', 'pending_review', 'open'];
const note = 'text-sm leading-5 text-app-text-secondary';

/** One day's number of homes with a credit: what it should have, not one to add. */
function Homes({ day, now, saving, onSave }: { /** Said aloud: which day this box is for. */ day: string; now: number; saving: boolean; onSave: (homes: number) => void }) {
  // Given `key={now}`, so what is typed starts again from the server's number when that changes.
  const [typed, setTyped] = useState(String(now));
  const value = /^\d{1,3}$/.test(typed.trim()) ? Number(typed) : null;
  return (
    <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (value !== null) onSave(value); }}>
      <div className="w-24"><Field label="Homes">{(p) => <TextInput {...p} aria-label={`Homes with money back, ${day}`} inputMode="numeric" value={typed} onChange={(e) => setTyped(e.target.value)} />}</Field></div>
      <button type="submit" aria-label={`Save homes for ${day}`} className={`${secondaryButton} !w-auto`} disabled={saving || value === null || value === now}><Busy on={saving}>Save</Busy></button>
    </form>
  );
}

function Credits({ credit, days, canEdit, busy, onSave }: { credit: Credit; days: Day[]; canEdit: boolean; busy: string; onSave: (dayId: string, homes: number) => void }) {
  const [adding, setAdding] = useState('');
  const has = new Set(credit.days.map((one) => one.crew_day_id));
  const picked = has.has(adding) ? '' : adding;
  const choices = days.filter((day) => OPEN.includes(day.status) && day.service_date <= credit.ends_on && !has.has(day.id));
  return (
    <div className="space-y-3">
      {credit.text && <p className={note}>{credit.text}</p>}
      {credit.days.length > 0 && <ul className="divide-y divide-app-border-subtle">{credit.days.map((one) => (
        <li key={one.crew_day_id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
          <span className="min-w-0"><span className="block font-semibold text-app-text">{one.title ?? 'A Crew Day'}</span><span className={`block ${note}`}>{[one.date_text, days.find((day) => day.id === one.crew_day_id)?.window_text, `${one.taken} of ${one.homes} taken`, one.used ? `${one.used} used` : null].filter(Boolean).join(', ')}</span></span>
          {canEdit && <Homes key={one.homes} day={[one.title ?? 'a Crew Day', one.date_text].filter(Boolean).join(', ')} now={one.homes} saving={busy === one.crew_day_id} onSave={(homes) => onSave(one.crew_day_id, homes)} />}
        </li>))}</ul>}
      {canEdit && choices.length > 0 && credit.homes_left > 0 && (
        <div className="flex flex-wrap items-end gap-2 border-t border-app-border-subtle pt-3">
          <div className="min-w-[12rem] flex-1"><Field label={credit.days.length ? 'Give credits on another day' : 'Give credits on a day'}>{(p) => (
            <select {...p} className={inputClass} value={picked} onChange={(e) => setAdding(e.target.value)}>
              <option value="">Choose a day</option>
              {choices.map((day) => <option key={day.id} value={day.id}>{day.title}, {day.date_text}, {day.window_text}</option>)}
            </select>)}</Field></div>
          {picked && <Homes key={picked} day={choices.find((day) => day.id === picked)?.title ?? 'the chosen day'} now={0} saving={busy === picked} onSave={(homes) => onSave(picked, homes)} />}
        </div>
      )}
    </div>
  );
}

function Month({ businessId, cycle }: { businessId: string; cycle: crewDays.CrewDaySeasonCycle }) {
  const [statement, setStatement] = useState<crewDays.CrewDaySeasonStatement | null>(null);
  const [problem, setProblem] = useState('');
  const [shown, setShown] = useState(false);
  const show = () => {
    setShown((now) => !now);
    if (shown || statement) return;
    setProblem('');
    crewDays.readSeasonStatement(businessId, cycle.id).then((r) => setStatement(r.statement)).catch((error) => setProblem(apiError(error).message));
  };
  return (
    <li className="py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="min-w-0"><span className="block font-semibold text-app-text">{cycle.label}</span><span className={`block ${note}`}>{[cycle.tier_text, money(cycle.price_cents), cycle.refunded_cents ? `${money(cycle.refunded_cents)} went back` : null].filter(Boolean).join(', ')}</span></span>
        <button type="button" aria-expanded={shown} className={`${quietButton} -ml-3`} onClick={show}>{shown ? 'Close' : 'Statement'}</button>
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
          <a href={crewDays.seasonStatementCsvPath(businessId, cycle.id)} download className={`${secondaryButton} !w-auto`}><Download className="h-4 w-4" aria-hidden />Download as a spreadsheet</a>
        </>}
      </div>}
    </li>
  );
}

/** A crew's plan for the season: what it is, what it gives, what its months came to. Every word and sum is the server's. */
export default function SeasonPlanPage({ businessId }: { businessId: string }) {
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
  const load = useCallback(() => crewDays.readSeasonPlan(businessId).then(setPage).catch((error) => setProblem(apiError(error).message)), [businessId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { crewDays.crewList(businessId).then((list) => setDays([...list.needs_you, ...list.active, ...list.drafts])).catch(() => {}); }, [businessId]);
  const run = async (key: string, call: () => Promise<Page>) => {
    if (busy) return;
    setBusy(key);
    setProblem('');
    setRefused('');
    try { setPage(await call()); setAsk(null); if (ask) setActed({ plan: ask.plan.location_id }); } catch (error) {
      const { code, message } = apiError(error);
      // The price moved since it was shown: read it again, and keep the words.
      if (code === 'PRICE_CHANGED') { await load(); setAsk(null); }
      (key === 'plan' ? setProblem : setRefused)(message);
    }
    setBusy('');
  };
  const back = <Link href={businessTabHref(businessId, 'crew-days')} className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Crew Days</Link>;
  if (!page) return <div className="mx-auto max-w-2xl px-4 py-6">{back}{problem ? <Card><Problem>{problem}</Problem><button type="button" className={`${secondaryButton} mt-3`} onClick={() => { setProblem(''); void load(); }}>Try again</button></Card> : <p role="status" className={`py-8 text-center ${note}`}>Loading the season plan…</p>}</div>;
  const { credits, compare } = page;
  return (
    <div className={`mx-auto max-w-2xl space-y-5 px-4 py-4 ${besideRound}`}>
      {back}
      <div><h1 className="text-2xl font-bold leading-tight tracking-tight text-app-text">Season plan</h1><p className={`mt-1 ${note}`}>{page.never_sold}</p></div>
      <Problem>{ask ? '' : problem}</Problem>
      {page.plans.map((plan) => (
        <div key={plan.location_id} data-plan={plan.location_id} tabIndex={-1} className="rounded-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-business"><Card title={plan.label ?? plan.tier_text ?? 'Your plan'}>
          <p className="text-sm leading-5 text-app-text-strong">{[plan.label ? plan.tier_text : null, `${money(plan.price_cents)} a month`].filter(Boolean).join(', ')}</p>
          <p className={`mt-1 ${note}`}>{plan.text}</p>
          {plan.can.pause && <button type="button" className={`${secondaryButton} mt-3 !w-auto`} onClick={() => { setProblem(''); setAsk({ plan, what: 'pause' }); }}>Pause the plan</button>}
          {plan.can.resume && <button type="button" className={`${crewButton} mt-3 !w-auto`} onClick={() => { setProblem(''); setAsk({ plan, what: 'resume' }); }}>Start it again</button>}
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
        {credits.cycles.map((credit) => <Credits key={credit.cycle_id} credit={credit} days={days} canEdit={credits.can_edit} busy={busy} onSave={(dayId, homes) => void run(dayId, () => crewDays.setSeasonCredit(businessId, dayId, homes))} />)}
      </Card>
      {page.cycles.length > 0 && (
        <Card title="Your months">
          {page.cycles_text && <p className={note}>{page.cycles_text}</p>}
          <ul className="mt-2 divide-y divide-app-border-subtle">{page.cycles.map((cycle) => <Month key={cycle.id} businessId={businessId} cycle={cycle} />)}</ul>
        </Card>
      )}
      <BottomSheet open={Boolean(ask)} onClose={() => setAsk(null)} title={ask?.what === 'resume' ? 'Start the plan again?' : 'Pause the plan?'}>
        {ask && <div className="space-y-4 pb-4">
          <p className="text-sm leading-5 text-app-text-strong">{ask.what === 'resume' ? ask.plan.resume_text : ask.plan.pause_text}</p>
          <Problem>{problem}</Problem>
          <button type="button" className={crewButton} disabled={Boolean(busy)} onClick={() => void run('plan', () => (ask.what === 'resume' ? crewDays.resumeSeasonPlan(businessId, ask.plan.location_id, ask.plan.price_cents) : crewDays.pauseSeasonPlan(businessId, ask.plan.location_id)))}><Busy on={busy === 'plan'}>{ask.what === 'resume' ? 'Start it again' : 'Pause the plan'}</Busy></button>
          <button type="button" className={secondaryButton} onClick={() => setAsk(null)}>{ask.what === 'resume' ? 'Not now' : 'Keep it running'}</button>
        </div>}
      </BottomSheet>
    </div>
  );
}
