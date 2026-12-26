'use client';

// "Plan my weekend" (10A, drawing 74A; contract 10, section 9): what they want to earn after costs, when they can on the two days, and
// their own travel numbers. It suggests jobs that don't overlap and asks before each one. What it may and never does is read back
// above the button, as on every sheet; the same form changes a plan.

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { deals, type dealLearning } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import Link from '@/components/takenCareOf/OnlineLink';
import { CouldNotLoad, FILLED_BUTTON, PageFrame, RowsWaiting, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { toast } from '@/components/ui/toast-store';
import { TAKEN_CARE_OF_PATH, useLearning } from '@/lib/takenCareOf';
import { previewAsking } from '../adult';
import { useDealPage } from '../guard';
import { DEAL_KEY } from '../keys';
import { FIELD, FIELDS, FieldRow, InfoCard, centsOf, toProblem } from '../parts';
import { dealPath } from '../paths';
import Permission, { samePermission, useReadBack } from '../Permission';
import { WhatYouGet } from '../sheet';
import { NOT_CONFIRMED, NOT_LOADED, OFFLINE_NOT_SENT, codeOf, hasRunOut, isRefusal, reasonOf } from '../words';
import Categories from './Categories';
import { PLAN_PATH } from './paths';
import UsedHere from './Uses';

interface PlanDraft { target: string; weekend: string; sat: { on: boolean; from: string; to: string }; sun: { on: boolean; from: string; to: string }; categories: string[]; radius: string; rate: string; buffer: string; most: string; trip: string; perMile: string; learned: deals.Learned[] }
interface Loaded { start: PlanDraft; saved: { id: string; revision: number } | null; uses: dealLearning.Used[]; weekends: { value: string; label: string }[]; /** The nearest weekend has a plan already: this form is for the next one. */ taken: { words: string; id?: string } | null }

const day = (terms: deals.HelperTerms, weekday: number, fallback: [string, string]) => { const one = terms.windows.find((window) => window.days.includes(weekday)); return { on: !!one, from: one?.from ?? fallback[0], to: one?.to ?? fallback[1] }; };
const draftOf = (terms: deals.HelperTerms): PlanDraft => ({
  target: terms.plan?.target_cents ? String(terms.plan.target_cents / 100) : '', weekend: terms.plan?.weekend_of ?? '', sat: day(terms, 6, ['09:00', '17:00']), sun: day(terms, 7, ['09:00', '15:00']), categories: terms.categories, radius: String(terms.radius_miles),
  rate: terms.min_net_cents_per_hour ? String(terms.min_net_cents_per_hour / 100) : '', buffer: String(terms.buffer_minutes), most: String(terms.plan?.most_jobs ?? 4), trip: String(terms.trip_minutes), perMile: terms.cents_per_mile ? (terms.cents_per_mile / 100).toFixed(2) : '', learned: terms.learned ?? [],
});
const termsOf = (draft: PlanDraft): Partial<deals.HelperTerms> => ({
  level: 'assist', categories: draft.categories, radius_miles: Number(draft.radius) || 0, min_net_cents_per_hour: draft.rate.trim() ? centsOf(draft.rate) : null, buffer_minutes: Number(draft.buffer) || 0, trip_minutes: Number(draft.trip) || 0, cents_per_mile: Math.round((Number(draft.perMile) || 0) * 100), learned: draft.learned,
  windows: [...(draft.sat.on ? [{ days: [6], from: draft.sat.from, to: draft.sat.to }] : []), ...(draft.sun.on ? [{ days: [7], from: draft.sun.from, to: draft.sun.to }] : [])],
  plan: { weekend_of: draft.weekend || null, target_cents: draft.target.trim() ? centsOf(draft.target) : null, most_jobs: Number(draft.most) || 1 },
});
/** "Jan 2–3", from the Saturday. */
export const weekendLabel = (saturday: string) => { const [y, m, d] = saturday.split('-').map(Number); const [a, b] = [new Date(y, m - 1, d), new Date(y, m - 1, d + 1)]; const word = (at: Date) => at.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); return a.getMonth() === b.getMonth() ? `${word(a)}–${b.getDate()}` : `${word(a)} – ${word(b)}`; };
const nextWeek = (saturday: string, weeks: number) => { const [y, m, d] = saturday.split('-').map(Number); const at = new Date(y, m - 1, d + 7 * weeks); return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`; };
/** This Saturday, or the next: as the server counts them. */
const thisSaturday = () => { const now = new Date(); return nextWeek(`${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate() + ((6 - now.getDay() + 7) % 7)}`, 0); };
const emptyPlan = (weekend_of: string | null) => ({ plan: { weekend_of, target_cents: null, most_jobs: 4 } });
const FOUR = [0, 1, 2, 3];
/** There is one plan for a weekend: the first one without, and which one has a plan before it. */
async function nextFree() {
  let planned: string | null = null;
  for (const n of FOUR) {
    const saturday = nextWeek(thisSaturday(), n);
    const first = await deals.previewSearch(emptyPlan(saturday), null).catch((error) => { if (codeOf(error) !== 'DEAL_EXISTS') throw error; planned ??= weekendLabel(saturday); return null; });
    // One whose hours are over is no choice either.
    if (first && !first.problems.some((problem) => problem.field === 'plan.weekend_of')) return { first, planned };
  }
  return null;
}
const whole = (typed: string, most: number, least = 0) => /^\d+$/.test(typed) && Number(typed) >= least && Number(typed) <= most;

function PlanForm({ start, saved, uses, weekends, taken, onDone, onReload }: Loaded & { onDone: (id: string) => void; onReload: () => void }) {
  const client = useQueryClient();
  const offline = !useOnlineStatus().isOnline;
  const [draft, setDraft] = useState(start);
  const [tried, setTried] = useState(false);
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<{ words: string; id?: string; stale?: boolean; paused?: boolean } | null>(null);
  const change = (part: Partial<PlanDraft>) => { setFailure(null); setDraft({ ...draft, ...part }); };
  const wrong = {
    target: draft.target.trim() && ((centsOf(draft.target) ?? 0) < 1000 || (centsOf(draft.target) ?? 0) > 1_000_000) ? 'From $10 to $10,000.' : undefined, radius: whole(draft.radius, 50, 1) ? undefined : 'From 1 to 50 miles.', rate: draft.rate.trim() && (centsOf(draft.rate) === null || (centsOf(draft.rate) as number) > 100_000) ? 'Check this amount.' : undefined,
    buffer: whole(draft.buffer, 480) ? undefined : 'Up to 480 minutes.', trip: whole(draft.trip, 480) ? undefined : 'Up to 480 minutes.', most: whole(draft.most, 6, 1) ? undefined : 'From 1 to 6.', perMile: Number(draft.perMile || '0') >= 0 && Number(draft.perMile || '0') <= 10 ? undefined : 'Up to $10 a mile.',
  };
  const readable = !Object.values(wrong).some(Boolean);
  const terms = termsOf(draft);
  const back = useReadBack(readable ? JSON.stringify([terms, saved]) : null, () => deals.previewSearch(terms, saved));
  /** What is missing is said once they tried to go on. */
  const said = (...fields: string[]) => (tried ? back.read?.problems.find((problem) => fields.includes(problem.field ?? ''))?.line : undefined);
  const known = ['plan.target_cents', 'plan.weekend_of', 'windows', 'categories', 'radius_miles', 'min_net_cents_per_hour', 'trip_minutes', 'cents_per_mile', 'buffer_minutes', 'plan.most_jobs'];
  const others = (back.read?.problems ?? []).filter((problem) => !known.includes(problem.field ?? ''));
  const noHome = back.read?.problems.some((problem) => problem.field === 'radius_miles') ?? false;
  const build = async () => {
    setTried(true);
    if (working || !readable || !back.settled || !back.read) return;
    if (back.read.problems.some((problem) => problem.code !== 'ADULT_CONFIRM_NEEDED')) { toProblem('planWeekend'); return; }
    setWorking(true); setFailure(null);
    try {
      const fresh = back.read.card_id && Date.parse(back.read.expires_at ?? '') > Date.now() + 60_000 ? back.read : await previewAsking(() => deals.previewSearch(terms, saved));
      if (!fresh.card_id || !samePermission(back.read, fresh)) { back.again(); setFailure({ words: 'What I may do has changed. Read it once more.' }); return; }
      const rule = await deals.startDeal(fresh.card_id);
      void client.invalidateQueries({ queryKey: DEAL_KEY });
      needsYouChanged(client);
      toast.success(saved ? 'Saved. I’m planning with these from now on.' : 'I’m building it. Each job needs your own yes.');
      onDone(rule.id);
    } catch (error) {
      const code = codeOf(error);
      if (hasRunOut(error)) back.again();
      setFailure({ words: isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED, id: code === 'DEAL_EXISTS' ? (error as { data?: { rule_id?: string } }).data?.rule_id : undefined, stale: code === 'DEAL_CHANGED', paused: code === 'PAUSED_ALL' || code === 'DEAL_LIMIT' });
    } finally { setWorking(false); }
  };
  const hint = (text: string | undefined) => (text ? <span data-problem>{text}</span> : undefined);
  const amount = (label: string, key: 'target' | 'rate' | 'perMile', unit: string, problem: string | undefined, note?: string) => (
    <FieldRow label={label} note={note} hint={hint(problem)}>
      {(id) => <span className="flex items-center gap-1.5 text-[15px] text-app-text-secondary"><span aria-hidden>$</span><input id={id} inputMode="decimal" autoComplete="off" placeholder={key === 'target' ? '' : 'None'} value={draft[key]} aria-describedby={`${id}-unit`} onChange={(event) => change({ [key]: event.target.value.replace(/[^\d.,]/g, '').slice(0, 9) })} className={`w-24 text-right ${FIELD}`} data-testid={`plan.${key}`} /><span id={`${id}-unit`}>{unit}</span></span>}
    </FieldRow>
  );
  const number = (label: string, key: 'radius' | 'buffer' | 'most' | 'trip', unit: string, problem: string | undefined, note?: string) => (
    <FieldRow label={label} note={note} hint={hint(problem)}>
      {(id) => <span className="flex items-center gap-1.5 text-[15px] text-app-text-secondary"><input id={id} inputMode="numeric" autoComplete="off" value={draft[key]} aria-describedby={`${id}-unit`} onChange={(event) => change({ [key]: event.target.value.replace(/\D/g, '').slice(0, 3) })} className={`w-20 text-right ${FIELD}`} data-testid={`plan.${key}`} /><span id={`${id}-unit`}>{unit}</span></span>}
    </FieldRow>
  );
  const hours = (label: string, key: 'sat' | 'sun') => (
    <FieldRow label={label}>
      {(id) => (
        <span className="flex flex-wrap items-center justify-end gap-1.5 text-[15px] text-app-text-secondary">
          {draft[key].on ? <><input id={id} type="time" value={draft[key].from} aria-label={`${label}, from`} onChange={(event) => change({ [key]: { ...draft[key], from: event.target.value } })} className={FIELD} data-testid={`plan.${key}.from`} /><span>to</span><input type="time" value={draft[key].to} aria-label={`${label}, to`} onChange={(event) => change({ [key]: { ...draft[key], to: event.target.value } })} className={FIELD} data-testid={`plan.${key}.to`} /></> : null}
          <button type="button" id={draft[key].on ? undefined : id} onClick={() => change({ [key]: { ...draft[key], on: !draft[key].on } })} className={TEXT_BUTTON} data-testid={`plan.${key}.toggle`}>{draft[key].on ? 'Not this day' : `Add ${label}`}</button>
        </span>
      )}
    </FieldRow>
  );
  return (
    <form className="space-y-4" data-testid="planWeekend" onSubmit={(event) => { event.preventDefault(); void build(); }}>
      {noHome ? <InfoCard tone="warn" title="Add your home to plan near it." line="The distance is counted from your home. Nobody sees it." testId="plan.noHome"><Link href="/app/homes/new" className={TEXT_BUTTON}>Add your home</Link></InfoCard> : null}
      {taken ? <InfoCard tone="plain" title={taken.words} testId="plan.taken">{taken.id ? <Link href={dealPath(taken.id)} className={TEXT_BUTTON}>Open it</Link> : null}</InfoCard> : null}
      <h2 className="px-1 text-[21px] font-bold leading-7 text-app-text">How much do you want to earn?</h2>
      <div className={FIELDS}>
        {amount('Target after costs', 'target', '', wrong.target ?? said('plan.target_cents'))}
        <FieldRow label="Weekend" hint={hint(said('plan.weekend_of'))}>
          {(id) => <select id={id} value={draft.weekend} onChange={(event) => change({ weekend: event.target.value })} className={`max-w-full ${FIELD}`} data-testid="plan.weekend">{weekends.map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}</select>}
        </FieldRow>
        {hours('Saturday', 'sat')}
        {hours('Sunday', 'sun')}
        {said('windows') ? <p role="alert" data-problem className="px-3.5 py-2 text-[14px] font-semibold text-app-warning">{said('windows')}</p> : null}
        <Categories value={draft.categories} onChange={(categories) => change({ categories, learned: draft.learned.filter((one) => one.field !== 'categories') })} hint={said('categories')} open={!start.categories.length} testId="plan.categories" />
        {number('Distance, up to', 'radius', 'miles', wrong.radius)}
        {amount('Minimum net rate', 'rate', '/ hour', wrong.rate ?? said('min_net_cents_per_hour'))}
        {number('Between jobs, at least', 'buffer', 'min', wrong.buffer ?? said('buffer_minutes'))}
        {number('Maximum jobs', 'most', '', wrong.most ?? said('plan.most_jobs'))}
        {number('Round-trip time allowance', 'trip', 'min', wrong.trip ?? said('trip_minutes'))}
        {amount('Cost per mile', 'perMile', '', wrong.perMile ?? said('cents_per_mile'))}
      </div>
      {draft.learned.some((one) => one.field === 'categories') ? <UsedHere uses={uses} field="categories" /> : null}
      <InfoCard title="Suggest a schedule" line="Include fees, your travel allowance and supplies. Ask before booking each job." />
      {back.read ? <div aria-busy={!back.settled} className={`space-y-4 ${back.settled ? '' : 'opacity-60'}`}><WhatYouGet lines={back.read.get} /><Permission words={back.read} ends={back.read.ends_line} /></div>
        : back.error ? <InfoCard tone="warn" title={isRefusal(back.error) ? reasonOf(back.error) : NOT_LOADED} status testId="plan.unread">{codeOf(back.error) === 'DEAL_EXISTS' ? <Link href={dealPath(String((back.error as { data?: { rule_id?: string } }).data?.rule_id))} className={TEXT_BUTTON}>Open it</Link> : codeOf(back.error) === 'DEAL_CHANGED' ? <button type="button" onClick={onReload} className={TEXT_BUTTON}>Show what’s saved</button> : <button type="button" onClick={back.again} className={TEXT_BUTTON}>Try again</button>}</InfoCard>
          : <p role="status" className="px-1 text-[15px] text-app-text-secondary">{readable ? 'Reading it back…' : 'Check the numbers above first.'}</p>}
      {tried ? others.map((problem) => <InfoCard key={problem.line} tone="warn" title={problem.line} status />) : null}
      {failure ? <InfoCard tone="warn" title={failure.words} status testId="plan.failure">{failure.id ? <Link href={dealPath(failure.id)} className={TEXT_BUTTON}>Open it</Link> : failure.paused ? <Link href={TAKEN_CARE_OF_PATH} className={TEXT_BUTTON}>Open Taken care of</Link> : failure.stale ? <button type="button" onClick={onReload} className={TEXT_BUTTON}>Show what’s saved</button> : null}</InfoCard> : null}
      {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
      <button type="submit" disabled={working || offline || !readable || !back.settled} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="plan.build">{working ? 'Saving…' : saved ? 'Save and plan again' : 'Build my weekend'}</button>
    </form>
  );
}

/** `id`: the plan being changed. */
export default function PlanWeekend({ id = null }: { id?: string | null }) {
  const router = useRouter();
  const allowed = useDealPage(useLearning(), id ? `${dealPath(id)}/edit` : PLAN_PATH, TAKEN_CARE_OF_PATH);
  const [read, setRead] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState<{ words: string; id?: string; refused: boolean } | null>(null);
  const [round, setRound] = useState(0);
  const { isOnline } = useOnlineStatus();
  // The connection is back: no tap is needed for that.
  useEffect(() => { if (isOnline && failed && !failed.refused) setRound((n) => n + 1); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline]);
  useEffect(() => {
    if (!allowed) return undefined;
    let current = true;
    setRead(null); setFailed(null);
    (async () => {
      const now = id ? await deals.getDeal(id) : null;
      let taken: Loaded['taken'] = null;
      const first = await deals.previewSearch(now ? now.terms : emptyPlan(null), now ? { id: now.id, revision: now.revision } : null).catch(async (error) => {
        const free = !now && codeOf(error) === 'DEAL_EXISTS' ? await nextFree() : null;
        if (!free) throw error;
        taken = { words: free.planned ? `You already have a plan for ${free.planned}.` : reasonOf(error), id: (error as { data?: { rule_id?: string } }).data?.rule_id };
        return free.first;
      });
      const start = draftOf(first.terms);
      const from = taken ? thisSaturday() : start.weekend;
      const weekends = from ? FOUR.map((n) => { const value = nextWeek(from, n); return { value, label: weekendLabel(value) }; }) : [{ value: '', label: 'The next one' }];
      if (current) setRead({ start, saved: now ? { id: now.id, revision: now.revision } : null, uses: first.uses ?? [], weekends, taken });
    })().catch((error) => { if (current) setFailed({ words: isRefusal(error) ? reasonOf(error) : NOT_LOADED, id: (error as { data?: { rule_id?: string } }).data?.rule_id, refused: isRefusal(error) }); });
    return () => { current = false; };
  }, [allowed, id, round]);
  return (
    <PageFrame title={id ? 'Change preferences' : 'Plan my weekend'} back={id ? dealPath(id) : TAKEN_CARE_OF_PATH} testId="plan.screen">
      {read ? <PlanForm key={read.saved?.revision ?? 0} {...read} onDone={(rule) => router.replace(dealPath(rule))} onReload={() => setRound((n) => n + 1)} />
        : failed?.refused ? <InfoCard tone="plain" title={failed.words} status testId="plan.refused"><Link href={failed.id ? dealPath(failed.id) : TAKEN_CARE_OF_PATH} className={TEXT_BUTTON}>{failed.id ? 'Open it' : 'Open Taken care of'}</Link></InfoCard>
          : failed ? <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us." trying={false} onRetry={() => setRound((n) => n + 1)} testId="plan.error" /> : <RowsWaiting rows={4} label="Loading" />}
    </PageFrame>
  );
}
