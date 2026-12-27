'use client';

// "Ask for a table" on a café's page (contract 15, section 6.2): when, and for how many; then exactly what the café will
// see and until when it can answer. Nothing goes to the café before the last tap.

import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, Eye, Minus, Plus } from 'lucide-react';
import { getAuthToken, plans, tableRequests } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import type { Opened } from '@/components/decision/WithDecision';
import { LOOKS } from '@/components/dayHelp/looks';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { dateFromToday, wallTime, zonedIso } from '@/components/quotes/zonedTime';
import { FILLED_BUTTON, FOCUS } from '@/components/takenCareOf/parts';
import { TABLES_PATH, takenCareOfOn, useTableRequests } from '@/lib/takenCareOf';
import { useHydrated } from '@/hooks/useHydrated';
import { forgetWanted, wantedTable, type WantedTable } from './elsewhere';
import { isRefusal, whyNot } from './moves';

const MAYBE_ASKED = 'We don’t know yet if they were asked. Try again: they can’t be asked twice.';

const FEWEST = 2;
const MOST = 20;
const DAYS_AHEAD = 30;
const FIELD = `min-h-[52px] w-full rounded-xl border border-app-border-strong bg-app-surface px-4 text-[17px] text-app-text ${FOCUS}`;
const LABEL = 'mb-1.5 block text-[15px] font-semibold text-app-text';

interface Wanted { planId: string | null; date: string; time: string; people: number; placeId: string }

type TablePlace = tableRequests.TablePlace;

/** On the café's page: nothing at all unless this person may ask it now. */
export default function AskForTable({ businessId, name, className = '' }: { businessId: string; name: string; className?: string }) {
  // This page read no switch before. It asks only where this account's app was last seen with the simpler Today on.
  const hydrated = useHydrated();
  const { on, known } = useTableRequests(hydrated && takenCareOfOn());
  const read = useQuery({
    queryKey: ['table-places', businessId], queryFn: () => tableRequests.getTablePlaces(businessId), enabled: on && known, staleTime: 60_000, retry: false,
  });
  const places = on && known ? read.data?.places ?? [] : [];
  return places.length ? <AskAt businessId={businessId} name={name} places={places} className={className} /> : null;
}

/** The button, and the sheet it opens. */
export function AskAt({ businessId, name, places, className = '', start, trigger, onSheet }: {
  businessId: string; name: string; places: TablePlace[]; className?: string;
  /** Asked from a plan's own page: that plan, already filled in. */
  start?: WantedTable;
  /** What opens the sheet, in place of the button. */
  trigger?: (open: () => void) => ReactNode;
  /** Whether its sheet is open. */
  onSheet?: (open: boolean) => void;
}) {
  const client = useQueryClient();
  const router = useRouter();
  const { isOnline } = useOnlineStatus();
  const [open, setOpen] = useState(false);
  useEffect(() => { onSheet?.(open); }, [open, onSheet]);
  // Their own plans that could still get a table: offered first, so nothing has to be typed twice.
  const mine = useQuery({ queryKey: ['plans', 'mine', 'for-a-table'], queryFn: plans.mine, enabled: open && !!getAuthToken(), staleTime: 60_000, retry: 1 });
  const upcoming = (mine.data?.hosting ?? []).filter((plan) => {
    const at = Date.parse(plan.starts_at ?? '');
    return !plan.business && plan.state === 'upcoming' && plan.place_kind === 'public' && at > Date.now() && at < Date.now() + DAYS_AHEAD * 86_400_000;
  });

  const [typed, setTyped] = useState<Partial<Wanted>>({});
  /** They changed something in the form themselves. */
  const [own, setOwn] = useState(false);
  // One that was brought along from another café is among them, however far down it is.
  const [broughtId, setBroughtId] = useState<string | null>(null);
  const brought = upcoming.find((one) => one.id === broughtId);
  const first = upcoming.slice(0, 3);
  const hosted = brought && !first.includes(brought) ? [brought, ...first.slice(0, 2)] : first;
  const waiting = !!typed.planId && mine.isPending;
  const place = places.find((one) => one.id === typed.placeId) ?? places[0];
  // What they typed stays: a plan that comes in later doesn't take its place.
  const plan = typed.planId === null || (typed.planId === undefined && (typed.date || typed.time)) ? null : hosted.find((one) => one.id === typed.planId) ?? (typed.planId ? null : hosted[0]) ?? null;
  const wanted = {
    date: typed.date ?? '', time: typed.time ?? '',
    people: typed.people ?? (plan ? Math.min(MOST, Math.max(FEWEST, plan.going_count + 1)) : FEWEST),
  };
  const [step, setStep] = useState<{ ask: tableRequests.TableAsk; requestId: string; page: tableRequests.TablePreview } | null>(null);
  const [busy, setBusy] = useState(false);
  /** The plan's row says it all: what the café sees comes first, without the form. */
  const [straight, setStraight] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** It may have arrived: until that is known, only the same request can go again, also after closing the sheet. */
  const [maybe, setMaybe] = useState(false);

  const show = () => {
    // After another café's no: the same day, time and group, unless something was typed here already.
    const same = start ? (own ? null : start) : Object.keys(typed).length ? null : wantedTable();
    if (same) {
      setBroughtId(same.planId);
      const { date, time } = wallTime(new Date(same.at), places[0].time_zone);
      setTyped({ people: same.people, planId: same.planId, date, time });
    }
    setOpen(true);
    if (start && !step && !own) {
      setStraight(true);
      void check({ business_id: businessId, location_id: places[0].id, at: start.at, people: start.people, ...(start.planId ? { plan_id: start.planId } : {}) }).finally(() => setStraight(false));
    }
  };
  const look = async () => {
    if (busy || waiting) return;
    const at = plan ? plan.starts_at : zonedIso(wanted.date, wanted.time, place.time_zone);
    if (!at) { setProblem('Choose a day and a time.'); return; }
    const ask: tableRequests.TableAsk = { business_id: businessId, location_id: place.id, at, people: wanted.people, ...(plan ? { plan_id: plan.id } : typed.planId && (mine.isError || (typed.planId === start?.planId && Date.parse(at) === Date.parse(start.at))) ? { plan_id: typed.planId } : {}) };
    await check(ask);
  };
  /** What the café will see, and until when it answers. A no, or no answer: the form, with why. */
  const check = async (ask: tableRequests.TableAsk) => {
    setBusy(true);
    setProblem(null);
    try {
      setStep({ ask, requestId: crypto.randomUUID(), page: await tableRequests.previewTable(ask) });
    } catch (error) {
      setProblem(whyNot(error, 'We couldn’t check that just now. Try again.'));
    } finally {
      setBusy(false);
    }
  };
  const send = async () => {
    if (busy || !step) return;
    setBusy(true);
    setProblem(null);
    try {
      const request = await tableRequests.askForTable(step.ask, step.requestId);
      router.push(`${TABLES_PATH}/${request.id}`);
      setOpen(false);
      setStep(null);
      setMaybe(false);
      setOwn(false);
      setTyped({});
      forgetWanted();
      void client.invalidateQueries({ queryKey: ['plans'] });
    } catch (error) {
      // A clear no: back to the day and the time.
      const refused = isRefusal(error);
      setMaybe(!refused);
      if (refused) { setProblem(whyNot(error)); setStep(null); }
    } finally {
      setBusy(false);
    }
  };

  const opened: Opened = !open ? null : straight ? { kind: 'other', name: 'checking', body: (heading) => <Checking heading={heading} name={name} /> } : step ? { kind: 'decision', view: {
    look: LOOKS.shop, title: step.page.title, line: step.page.line,
    facts: [{ icon: Eye, title: step.page.sees_line }, { icon: Clock, title: step.page.answer_line, line: step.page.then_line }],
    warning: !isOnline ? 'You’re offline. No one is asked.' : maybe && !busy ? MAYBE_ASKED : undefined,
    yes: { label: `Ask ${name}`, disabled: !isOnline, working: busy ? 'Asking…' : undefined, onPress: () => { void send(); } },
    others: [{ label: start ? 'Change the time or the number' : 'Change the time', disabled: busy || maybe, onPress: () => { setProblem(null); setStep(null); } }],
    nothing: maybe || busy ? undefined : step.page.nothing_line,
  } } : { kind: 'other', name: 'when', body: (heading) => (
    <When heading={heading} name={name} places={places} place={place} hosted={hosted} plan={plan} wanted={wanted} busy={busy || waiting} offline={!isOnline} problem={problem}
      onChange={(change) => { setOwn(true); setTyped((was) => ({ ...was, ...change })); setProblem(null); }} onNext={() => { void look(); }} />
  ) };
  return (
    <>
      {trigger ? trigger(show) : <button type="button" onClick={show} className={className} data-testid="business-ask-table">Ask for a table</button>}
      <DecisionSheet opened={opened} onClose={() => { setOpen(false); setProblem(null); if (!maybe && !busy) setStep(null); }} />
    </>
  );
}

function Checking({ heading, name }: { heading: string; name: string }) {
  return (
    <div role="status" className="space-y-4" data-testid="askTable.checking">
      <h2 id={heading} tabIndex={-1} className="break-words pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">Ask {name} for a table</h2>
      <div aria-hidden className="animate-pulse space-y-4 motion-reduce:animate-none"><div className="h-4 w-3/5 rounded bg-app-border" /><div className="h-20 rounded-2xl bg-app-border" /><div className="h-[52px] rounded-xl bg-app-border" /></div>
    </div>
  );
}

function When({ heading, name, places, place, hosted, plan, wanted, busy, offline, problem, onChange, onNext }: {
  heading: string; name: string; places: TablePlace[]; place: TablePlace; hosted: plans.Card[]; plan: plans.Card | null; wanted: { date: string; time: string; people: number };
  busy: boolean; offline: boolean; problem: string | null; onChange: (change: Partial<Wanted>) => void; onNext: () => void;
}) {
  const id = useId();
  const words = (at: string, zone: string) => new Date(at).toLocaleString('en-US', { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: zone });
  // On the chosen day: two places can change their clocks at different times.
  const then = new Date(zonedIso(wanted.date, wanted.time || '12:00', place.time_zone) ?? Date.now());
  const elsewhere = wallTime(then, place.time_zone).time !== wallTime(then).time;
  return (
    <form noValidate onSubmit={(event: FormEvent) => { event.preventDefault(); if (!offline) onNext(); }} className="space-y-5" data-testid="askTable.when">
      <h2 id={heading} tabIndex={-1} className="break-words pr-10 text-[21px] font-bold leading-7 text-app-text outline-none max-[260px]:pr-0">Ask {name} for a table</h2>
      {hosted.length ? (
        <fieldset className="min-w-0 space-y-2.5">
          <legend className={LABEL}>What is it for?</legend>
          {[...hosted, null].map((one) => (
            <label key={one?.id ?? 'other'} className={`flex min-h-[52px] cursor-pointer items-center gap-3 rounded-xl border px-4 py-2.5 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary-500 ${one?.id === plan?.id ? 'border-primary-600 bg-primary-50' : 'border-app-border-strong bg-app-surface hover:bg-app-hover'}`}>
              <input type="radio" name={`${id}-plan`} checked={one?.id === plan?.id} onChange={() => onChange({ planId: one?.id ?? null, people: undefined })} className="h-5 w-5 shrink-0 accent-sky-700 dark:accent-sky-400" />
              <span className="min-w-0"><span className="block break-words text-[16px] font-semibold text-app-text">{one?.title ?? 'Another day or time'}</span>
                {one?.starts_at ? <span className="block text-[14px] text-app-text-secondary">{words(one.starts_at, one.timezone)}</span> : null}</span>
            </label>
          ))}
        </fieldset>
      ) : null}
      {places.length > 1 ? (
        <div><label htmlFor={`${id}-place`} className={LABEL}>Which one?</label>
          <select id={`${id}-place`} value={place.id} onChange={(event) => onChange({ placeId: event.target.value })} className={FIELD}>{places.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select></div>
      ) : null}
      {plan ? null : (
        <div className="grid grid-cols-2 gap-3 max-[260px]:grid-cols-1">
          <div className="min-w-0"><label htmlFor={`${id}-day`} className={LABEL}>Day</label>
            <input id={`${id}-day`} type="date" required value={wanted.date} min={dateFromToday(0, place.time_zone)} max={dateFromToday(DAYS_AHEAD, place.time_zone)} onChange={(event) => onChange({ date: event.target.value })} className={FIELD} /></div>
          <div className="min-w-0"><label htmlFor={`${id}-time`} className={LABEL}>Time</label>
            <input id={`${id}-time`} type="time" required step={900} value={wanted.time} onChange={(event) => onChange({ time: event.target.value })} className={FIELD} /></div>
          {elsewhere ? <p className="col-span-full text-[14px] text-app-text-secondary">The time at {place.name}.</p> : null}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span id={`${id}-people`} className="text-[15px] font-semibold text-app-text">How many people, with you?</span>
        <span role="group" aria-labelledby={`${id}-people`} className="flex items-center gap-1 rounded-xl border border-app-border-strong p-1">
          <button type="button" aria-label="One fewer" aria-disabled={wanted.people <= FEWEST} onClick={() => { if (wanted.people > FEWEST) onChange({ people: wanted.people - 1 }); }} className={`grid h-11 w-11 place-items-center rounded-lg bg-app-surface-sunken text-app-text aria-disabled:opacity-40 dark:bg-app-surface-raised ${FOCUS}`}><Minus aria-hidden className="h-4 w-4" /></button>
          <span aria-live="polite" className="w-10 text-center text-[17px] font-semibold tabular-nums text-app-text">{wanted.people}</span>
          <button type="button" aria-label="One more" aria-disabled={wanted.people >= MOST} onClick={() => { if (wanted.people < MOST) onChange({ people: wanted.people + 1 }); }} className={`grid h-11 w-11 place-items-center rounded-lg bg-app-surface-sunken text-app-text aria-disabled:opacity-40 dark:bg-app-surface-raised ${FOCUS}`}><Plus aria-hidden className="h-4 w-4" /></button>
        </span>
      </div>
      {offline || problem ? <p role="alert" className="text-[15px] font-semibold leading-6 text-app-text">{offline ? 'You’re offline. No one is asked.' : problem}</p> : null}
      <button type="submit" disabled={offline} aria-busy={busy || undefined} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`}>{busy ? 'Checking…' : 'Next'}</button>
      <p className="text-center text-[14px] text-app-text-secondary">No one is asked yet.</p>
    </form>
  );
}
