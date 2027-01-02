'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ChevronRight, Lock } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { apiError, parseDollars } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import { isServerBehind } from '@/lib/optionalRead';
import GuestRatings from './GuestRatings';
import { NotMine } from '../lostTap';
import { useTurns } from '../newest';
import { Busy, Card, Field, Problem, Rows, StateCard, TextArea, TextInput, besideRound, crewButton, quietButton, secondaryButton, toFirstMissing } from '../parts';
import { CLOSED, ReloadButton, closedText } from './closedPage';
import { useCrewAccess } from './useCrewAccess';

type Result = crewDays.CrewDayResult;
/** The form as it is typed, kept until it is saved: a stray tap beside the sheet loses nothing. */
type Draft = { work: string; trip: string; hours: string; note: string };
const MONEY = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const dollars = (cents: number) => MONEY.format((cents || 0) / 100).replace('-', '−');
const time = (minutes: number) => [minutes >= 60 ? `${Math.floor(minutes / 60)} ${Math.floor(minutes / 60) === 1 ? 'hour' : 'hours'}` : null, minutes % 60 ? `${minutes % 60} ${minutes % 60 === 1 ? 'minute' : 'minutes'}` : null].filter(Boolean).join(' ');
const typedCents = (cents: number | null) => (cents === null ? '' : (cents / 100).toFixed(cents % 100 ? 2 : 0));
const typedHours = (minutes: number | null) => (minutes === null ? '' : String(Math.round((minutes / 60) * 100) / 100));
/** The server's 404 for one day: gone, or the person's place in the business is. Reading the list tells which. */
const missingDay = (error: unknown) => apiError(error).status === 404;
const draftOf = (day: Result): Draft => ({ work: typedCents(day.own_costs.work_cents), trip: typedCents(day.own_costs.trip_cents), hours: typedHours(day.own_costs.minutes), note: day.own_costs.note ?? '' });
const hasCosts = ({ own_costs: costs }: Result) => costs.work_cents !== null || costs.trip_cents !== null || costs.minutes !== null || Boolean(costs.note);

/** What a day cost the crew, in its own words: for whoever sees its money, and nobody else. */
function CostsForm({ day, draft, busy, onDraft, onSave }: { day: Result; draft: Draft; busy: boolean; onDraft: (draft: Draft) => void; /** Says what went wrong, or null. */ onSave: (costs: crewDays.CrewDayOwnCosts | null) => Promise<{ text: string; field?: string } | null> }) {
  const [problem, setProblem] = useState<{ text: string; field?: string } | null>(null);
  const [sure, setSure] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const set = (change: Partial<Draft>) => { setProblem(null); onDraft({ ...draft, ...change }); };
  const refuse = (what: { text: string; field?: string } | null) => { setProblem(what); if (what?.field) toFirstMissing(form.current); };
  const submit = async () => {
    const [work, trip] = [parseDollars(draft.work), parseDollars(draft.trip)];
    if (draft.work.trim() && work === null) { refuse({ text: 'Enter an amount, like $425.', field: 'work_cents' }); return; }
    if (draft.trip.trim() && trip === null) { refuse({ text: 'Enter an amount, like $150.', field: 'trip_cents' }); return; }
    const hours = draft.hours.trim();
    // "5.5" or "5,5"; anything else would be read as another number.
    if (hours && !/^(\d{1,4}([.,]\d{0,2})?|[.,]\d{1,2})$/.test(hours)) { refuse({ text: 'Enter hours as a number, like 5.5.', field: 'minutes' }); return; }
    const costs = { work_cents: work, trip_cents: trip, minutes: hours ? Math.round(Number(hours.replace(',', '.')) * 60) : null, note: draft.note.trim() || null };
    if (Object.values(costs).every((value) => value === null)) { if (hasCosts(day)) setSure(true); else refuse({ text: 'Enter at least one of these.' }); return; }
    refuse(await onSave(costs));
  };
  const wrong = (field: string) => (problem?.field === field ? problem.text : null);
  const amount = (props: object, field: 'work' | 'trip') => <span className="relative block"><span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-base text-app-text-secondary">$</span><TextInput {...props} inputMode="decimal" autoComplete="off" className="pl-7" value={draft[field]} onChange={(e) => set({ [field]: e.target.value })} /></span>;
  return (
    <form ref={form} noValidate className="space-y-4 pb-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Field label="Work" hint="What you paid your people, and materials." error={wrong('work_cents')}>{(p) => amount(p, 'work')}</Field>
      <Field label="The trip" hint="Fuel, dumping, the truck." error={wrong('trip_cents')}>{(p) => amount(p, 'trip')}</Field>
      <Field label="Hours for the crew" hint="All people together, like 5.5." error={wrong('minutes')}>{(p) => <TextInput {...p} inputMode="decimal" autoComplete="off" value={draft.hours} onChange={(e) => set({ hours: e.target.value })} />}</Field>
      <Field label="A note for yourself (optional)">{(p) => <TextArea {...p} rows={2} maxLength={200} value={draft.note} onChange={(e) => set({ note: e.target.value })} />}</Field>
      <p className="flex items-start gap-2 text-[0.8125rem] leading-5 text-app-text-secondary"><Lock className="mt-0.5 h-4 w-4 flex-none" aria-hidden />{day.own_costs.text}</p>
      {problem && !problem.field && <Problem>{problem.text}</Problem>}
      {sure ? (
        <div role="group" aria-label="Take these costs away?" className="space-y-2.5 rounded-xl border border-app-border p-3"><p role="status" className="text-sm font-medium leading-5 text-app-text">Take this day&apos;s costs away for good? Nothing of them is kept.</p>
          <div className="flex flex-wrap gap-2.5"><button type="button" className={`${secondaryButton} !w-auto`} disabled={busy} onClick={() => void onSave(null).then(refuse)}><Busy on={busy}>Take them away</Busy></button><button type="button" className={quietButton} disabled={busy} onClick={() => { setSure(false); onDraft(draftOf(day)); }}>Keep them</button></div></div>
      ) : <><button type="submit" className={crewButton} disabled={busy}><Busy on={busy}>Save</Busy></button>{hasCosts(day) && <button type="button" className={`${quietButton} -ml-3`} disabled={busy} onClick={() => setSure(true)}>Take these away</button>}</>}
    </form>
  );
}

/** What the day was worth beside one stop and staying home, and what happened on the way. */
function DayWorth({ day }: { day: Result }) {
  const way = [day.tries?.text, day.between?.text, ...(day.given ?? []).map((one) => one.text)].filter((text): text is string => Boolean(text));
  const fees = day.fees ?? [];
  return (
    <>
      {day.compare && day.compare.length > 0 ? (
        <Card title="Was it worth it?"><ul className="divide-y divide-app-border-subtle">{day.compare.map((one) => (
          <li key={one.key} className="py-3 first:pt-0 last:pb-0"><p className={`text-[0.9375rem] leading-6 text-app-text ${one.key === 'route' ? 'font-semibold' : ''}`}>{one.text}</p>
            {one.per_hour_cents !== null && <p className="text-sm leading-5 text-app-text-secondary">{dollars(one.per_hour_cents)} for each hour</p>}</li>))}</ul></Card>
      ) : day.compare_text && <p className="rounded-2xl border border-app-border bg-app-surface px-4 py-3 text-sm leading-5 text-app-text-secondary">{day.compare_text}</p>}
      {(way.length > 0 || fees.length > 0) && (
        <Card title="Time, money back and fees"><ul className="space-y-1.5">{way.map((text) => <li key={text} className="text-sm leading-5 text-app-text-strong">{text}</li>)}</ul>
          {fees.length > 0 && <><h3 className={`text-sm font-bold leading-5 text-app-text ${way.length ? 'mt-4' : ''}`}>Which fee applied</h3><ul className="mt-1 space-y-1.5">{fees.map((fee) => <li key={fee.text} className="text-sm leading-5 text-app-text-strong">{fee.text.replace(/\.$/, '')}. {fee.homes} {fee.homes === 1 ? 'home' : 'homes'}.</li>)}</ul></>}</Card>
      )}
      {day.assumed && day.assumed.length > 0 && <div className="px-1"><h3 className="text-sm font-bold leading-5 text-app-text">What isn&apos;t in these numbers</h3><ul className="mt-1 space-y-1">{day.assumed.map((text) => <li key={text} className="text-[0.8125rem] leading-5 text-app-text-secondary">{text}</li>)}</ul></div>}
    </>
  );
}

/** How one day went: what is left, and what that is made of. Every sum comes from the server. */
function DayResult({ businessId, day, busy, problem, onCosts }: { businessId: string; day: Result; busy: boolean; problem: string; onCosts: () => void }) {
  const costs = day.own_costs;
  const mark = day.estimate ? 'Estimate' : day.settled ? null : 'Not final yet';
  const lost = day.left_cents !== null && day.left_cents < 0;
  // Nobody can say yet what any home of this day leaves: every number is 0 and means nothing, so the sentence stands alone.
  const unknown = day.working?.all === true ? day.working.text : null;
  return (
    <div className="space-y-5">
      <section className="rounded-2xl bg-gradient-to-br from-[#143a45] to-[#1d5c4f] p-5 text-white">
        <h2 id="crew-day-result" tabIndex={-1} className="scroll-mt-4 text-sm font-semibold text-white/85 outline-none">{day.street_text}, {day.date_text}, {day.homes_text}</h2>
        {mark && <p className="mt-2 inline-block rounded-full border border-white/40 px-2.5 py-0.5 text-[0.8125rem] font-semibold leading-5">{mark}</p>}
        {unknown ? <p className="mt-2 text-sm font-medium leading-5 text-white">{unknown}</p> : <><p className="mt-1 text-[2.25rem] font-bold leading-none tabular-nums tracking-tight">{day.result_text.replace(/^-/, '−')}</p>
        <p className="mt-2 text-sm leading-5 text-white/85">{day.result_line}</p></>}
      </section>
      <Card title={unknown ? 'Your own costs' : 'What it is made of'}>
        {!unknown && <Rows rows={[{ label: day.estimate ? "You'd get" : 'You get', value: dollars(day.net_cents) }, ...(day.tax_cents ? [{ label: 'Sales tax', value: dollars(-day.tax_cents) }] : []),
          ...(costs.work_cents !== null ? [{ label: 'Your work', value: dollars(-costs.work_cents) }] : []), ...(costs.trip_cents !== null ? [{ label: 'Your trip', value: dollars(-costs.trip_cents) }] : []),
          { label: day.left_cents === null ? 'Before your own costs' : lost ? 'Less than it cost you' : day.estimate ? "You'd keep" : 'Left for you', value: dollars(day.result_cents), strong: true },
          ...(day.crew_minutes && day.minutes_text ? [{ label: day.minutes_text, value: time(day.crew_minutes) }] : []), ...(day.per_hour_cents !== null ? [{ label: 'For each hour', value: dollars(day.per_hour_cents) }] : [])]} />}
        {costs.note && <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-5 text-app-text-strong">“{costs.note}”</p>}
        {!unknown && day.tax_note && <p className="mt-2 text-[0.8125rem] leading-5 text-app-text-secondary">{day.tax_note}</p>}
        {!unknown && day.notes.map((note) => <p key={note} className="mt-2 text-[0.8125rem] leading-5 text-app-text-secondary">{note}</p>)}
        {problem && <div className="mt-3"><Problem>{problem}</Problem></div>}
        <div className="mt-4 flex flex-wrap gap-2.5"><button type="button" className={`${hasCosts(day) ? secondaryButton : crewButton} !w-auto`} disabled={busy} onClick={onCosts}><Busy on={busy}>{hasCosts(day) ? 'Change your costs' : 'Add what it cost you'}</Busy></button>
          <Link href={`/app/businesses/${businessId}/crew-days/d/${day.id}/statement`} className={`${secondaryButton} !w-auto`}>See every dollar</Link></div>
      </Card>
      {!unknown && <DayWorth day={day} />}
    </div>
  );
}

/** How a crew's finished days went, the newest first. `wanted`: opened for one day, which may not be over yet. */
export default function ResultsPage({ businessId, wanted }: { businessId: string; wanted: string | null }) {
  const [days, setDays] = useState<Result[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  // Every earlier day was read: reading the newest again doesn't bring the button back.
  const allRead = useRef(false);
  const [words, setWords] = useState('');
  const [one, setOne] = useState<Result | null>(null);
  // The day that was asked for isn't one of this crew's.
  const [missing, setMissing] = useState(false);
  const [shown, setShown] = useState<string | null>(wanted);
  const [sheet, setSheet] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState<{ text: string; status?: number } | null>(null);
  const [beside, setBeside] = useState('');
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  // Beside the days, never in their way: without an answer it is left out.
  const [seasons, setSeasons] = useState<{ seasons: crewDays.CrewDaySeason[]; text: string } | null>(null);
  // Refused, out of the business, or somebody else signed in: what was open goes, what was typed too, and only opening the page again starts over.
  const [closed, setClosed] = useState(false);
  const denied = useCallback(() => { setClosed(true); setDays(null); setOne(null); setSheet(null); setDrafts({}); setSeasons(null); setProblem({ text: CLOSED }); }, []);
  const { ask, current } = useCrewAccess(denied);
  const failed = useCallback((error: unknown) => {
    if (error instanceof NotMine) return;
    const { message, status } = apiError(error);
    setProblem({ text: isServerBehind(error) ? (error as Error).message : message, status });
  }, []);
  const turns = useTurns();
  const load = useCallback(async () => {
    const newer = turns.begin();
    try {
      const [list, day] = await Promise.all([ask(() => crewDays.readResults(businessId), isServerBehind),
        // One day that isn't there says nothing about the business: the list beside it does.
        wanted ? ask(() => crewDays.readResult(wanted), missingDay).then((r) => (r.result.business_user_id && r.result.business_user_id !== businessId ? null : r.result), (error) => { if (apiError(error).status === 404 && !isServerBehind(error)) return null; throw error; }) : undefined]);
      if (!newer()) return;
      setProblem(null);
      setWords(list.text);
      setOne(day ?? null);
      setMissing(day === null);
      // Earlier days that were opened stay; what is read again takes the place of what stood there.
      setDays((before) => { const read = new Set(list.days.map((each) => each.id)); return [...list.days, ...(before ?? []).filter((each) => !read.has(each.id))]; });
      setNext((before) => (allRead.current ? null : before ?? list.next_before));
    } catch (error) { if (!current() || newer()) failed(error); }
  }, [businessId, wanted, failed, turns, ask, current]);
  useEffect(() => { void load(); }, [load]);
  // Costs that were added count into a season too.
  const costed = days?.map((each) => each.result_cents).join();
  useEffect(() => {
    let live = true;
    if (costed !== undefined) ask(() => crewDays.readSeasons(businessId), isServerBehind).then((r) => { if (live) setSeasons(r); }).catch(() => { if (live) setSeasons(null); });
    return () => { live = false; };
  }, [businessId, costed, ask]);
  // Back on the page: payments settle meanwhile. Under a form that is being filled in nothing changes: there it only asks whether the person may still see money.
  useEffect(() => {
    const back = () => {
      if (document.visibilityState !== 'visible') return;
      if (!sheet) { void load(); return; }
      ask(() => crewDays.readResults(businessId), isServerBehind).catch((error) => { if (!current()) failed(error); });
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [load, sheet, businessId, ask, current, failed]);
  const more = async () => {
    if (!next || busy) return;
    setBusy('more');
    setProblem(null);
    try {
      const list = await ask(() => crewDays.readResults(businessId, next), isServerBehind);
      setDays((before) => [...(before ?? []), ...list.days.filter((day) => !before?.some((had) => had.id === day.id))]);
      allRead.current = list.next_before === null;
      setNext(list.next_before);
    } catch (error) { failed(error); }
    setBusy('');
  };
  const picked = useRef(false);
  useEffect(() => { if (!picked.current) return; picked.current = false; const head = document.getElementById('crew-day-result'); head?.scrollIntoView({ block: 'center' }); head?.focus({ preventScroll: true }); }, [shown]);
  const put = (result: Result) => {
    turns.settle();
    setDays((before) => before?.map((day) => (day.id === result.id ? result : day)) ?? null);
    setOne((before) => (before?.id === result.id ? result : before));
  };
  /** The form saves all of it at once, so it opens on what stands there now: somebody else may have added to it. */
  const openCosts = async (day: Result) => {
    if (busy) return;
    setBusy('open');
    setBeside('');
    try {
      const { result } = await ask(() => crewDays.readResult(day.id), missingDay);
      const changed = JSON.stringify(result.own_costs) !== JSON.stringify(day.own_costs);
      put(result);
      setDrafts((before) => (before[day.id] && !changed ? before : { ...before, [day.id]: draftOf(result) }));
      setSheet(day.id);
    } catch (error) { if (!current()) failed(error); else { setBeside(apiError(error).message); if (missingDay(error)) void load(); } }
    setBusy('');
  };
  const save = async (day: Result, costs: crewDays.CrewDayOwnCosts | null) => {
    if (busy) return null;
    setBusy('save');
    try {
      put((await ask(() => crewDays.setOwnCosts(day.id, costs ?? { work_cents: null, trip_cents: null, minutes: null, note: null }), missingDay)).result);
      setDrafts(({ [day.id]: _saved, ...rest }) => rest);
      setSheet(null);
      toast.success(costs ? 'Saved. Only people who see money here can read it.' : 'Taken away.');
      return null;
    } catch (error) {
      if (!current()) failed(error); else if (missingDay(error)) void load();
      return { text: apiError(error).message, field: (error as { data?: { field?: string } }).data?.field };
    } finally { setBusy(''); }
  };
  const back = <Link href={businessTabHref(businessId, 'crew-days')} className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Crew Days</Link>;
  const page = `mx-auto max-w-5xl px-4 py-5 lg:py-8 ${besideRound}`;
  if (closed || !days) {
    const refused = problem?.status === 403;
    return (
      <div className={page}>{back}
        {!problem ? <p className="py-10 text-center text-sm text-app-text-secondary" role="status">Opening your results…</p> : (
          <div className="mt-4 max-w-xl"><div role="alert"><StateCard heading="h1" tone="neutral" title={refused ? "You can't see money here" : "Your results didn't open"} body={refused ? 'Ask the owner if you need to.' : closed ? closedText(problem.text) : problem.text} /></div>
            {closed && <ReloadButton className="mt-3 !w-auto" />}
            {!refused && !closed && <button type="button" className={`${secondaryButton} mt-3 !w-auto`} disabled={busy === 'again'} onClick={() => { setBusy('again'); void load().finally(() => setBusy('')); }}><Busy on={busy === 'again'}>Try again</Busy></button>}</div>)}
      </div>
    );
  }
  const all = one && !days.some((day) => day.id === one.id) ? [one, ...days] : days;
  const day = all.find((each) => each.id === shown) ?? all[0] ?? null;
  const costsOf = all.find((each) => each.id === sheet) ?? null;
  return (
    <div className={page}>
      {back}
      <h1 className="mt-1 text-2xl font-bold leading-tight tracking-tight text-app-text">Results</h1>
      <p className="mt-0.5 text-sm leading-5 text-app-text-secondary">How your Crew Days went. {words}</p>
      {missing && <p role="status" className="mt-3 text-sm font-medium leading-5 text-app-text">We couldn&apos;t find that day. These are your finished ones.</p>}
      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-start lg:gap-10">
        {day ? <DayResult businessId={businessId} day={day} busy={busy === 'open'} problem={beside} onCosts={() => void openCosts(day)} />
          : <StateCard tone="neutral" title={next ? 'No finished days among the newest' : 'Nothing here yet'} body={next ? 'Look at earlier days.' : 'Your finished Crew Days show up here.'} />}
        <div className="space-y-3">
          {all.length > 1 && (
            <Card title="Your days"><ul className="-mx-2 divide-y divide-app-border-subtle">{all.map((each) => (
              <li key={each.id}><button type="button" aria-current={each.id === day?.id ? 'true' : undefined} onClick={() => { picked.current = each.id !== shown; setBeside(''); setShown(each.id); }} className={`flex min-h-14 w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-app-hover ${each.id === day?.id ? 'bg-app-business-bg' : ''}`}>
                <span className="min-w-0 flex-1"><span className="block break-words font-semibold leading-6 text-app-text">{each.street_text}</span><span className="block text-[0.8125rem] leading-5 text-app-text-secondary">{each.date_text}, {each.homes_text}</span></span>
                <span className="flex-none text-right">{each.working?.all !== true && <span className="block font-semibold tabular-nums text-app-text">{each.result_text.replace(/^-/, '−')}</span>}{(each.estimate || !each.settled || each.left_cents === null) && <span className="block text-[0.8125rem] text-app-text-secondary">{each.estimate ? 'Estimate' : !each.settled ? 'Not final yet' : 'Before costs'}</span>}</span>
                <ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden /></button></li>))}</ul></Card>)}
          {problem && <Problem>{problem.text}</Problem>}
          {next && <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => void more()}><Busy on={busy === 'more'}>Earlier days</Busy></button>}
          <GuestRatings businessId={businessId} />
          {seasons && seasons.seasons.length > 0 && (
            <Card title="By season"><ul className="divide-y divide-app-border-subtle">{seasons.seasons.map((one) => (
              <li key={one.key} className="py-3 first:pt-0 last:pb-0"><p className="flex items-baseline justify-between gap-3 font-semibold leading-6 text-app-text"><span>{one.label}</span><span className="flex-none tabular-nums">{dollars(one.result_cents)}</span></p><p className="text-[0.8125rem] leading-5 text-app-text-secondary">{one.text}</p></li>))}</ul>
              <p className="mt-3 text-[0.8125rem] leading-5 text-app-text-secondary">{seasons.text}</p></Card>)}
        </div>
      </div>
      <BottomSheet open={costsOf !== null} onClose={() => { if (busy !== 'save') setSheet(null); }} title="What this day cost you" subhead={costsOf ? `${costsOf.street_text}, ${costsOf.date_text}` : undefined} tall>
        {costsOf && <CostsForm key={costsOf.id} day={costsOf} draft={drafts[costsOf.id] ?? draftOf(costsOf)} busy={busy === 'save'} onDraft={(draft) => setDrafts((before) => ({ ...before, [costsOf.id]: draft }))} onSave={(costs) => save(costsOf, costs)} />}
      </BottomSheet>
    </div>
  );
}
