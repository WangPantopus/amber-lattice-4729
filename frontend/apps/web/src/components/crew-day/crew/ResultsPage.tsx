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
import { Busy, Card, DollarInput, Field, Problem, Rows, StateCard, TextArea, TextInput, besideRound, crewButton, quietButton, secondaryButton } from '../parts';

type Result = crewDays.CrewDayResult;
const MONEY = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const dollars = (cents: number) => MONEY.format((cents || 0) / 100).replace('-', '−');
const time = (minutes: number) => [minutes >= 60 ? `${Math.floor(minutes / 60)} ${Math.floor(minutes / 60) === 1 ? 'hour' : 'hours'}` : null, minutes % 60 ? `${minutes % 60} ${minutes % 60 === 1 ? 'minute' : 'minutes'}` : null].filter(Boolean).join(' ');
const inHours = (minutes: number | null) => (minutes === null ? '' : String(Math.round((minutes / 60) * 100) / 100));

/** What a day cost the crew, in its own words: for whoever sees its money, and nobody else. Everything empty takes it away. */
function CostsForm({ day, onSaved }: { day: Result; onSaved: (result: Result) => void }) {
  const said = day.own_costs;
  const [work, setWork] = useState(said.work_cents);
  const [trip, setTrip] = useState(said.trip_cents);
  const [hours, setHours] = useState(inHours(said.minutes));
  const [note, setNote] = useState(said.note ?? '');
  // What stands in the two amounts: something that isn't one must not be saved as nothing.
  const typed = useRef({ work: '', trip: '' });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; field?: string } | null>(null);
  const had = said.work_cents !== null || said.trip_cents !== null || said.minutes !== null || Boolean(said.note);
  const save = async (costs: crewDays.CrewDayOwnCosts) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try { onSaved((await crewDays.setOwnCosts(day.id, costs)).result); } catch (error) { setProblem({ text: apiError(error).message, field: (error as { data?: { field?: string } }).data?.field }); setBusy(false); }
  };
  const submit = () => {
    if (work === null && typed.current.work.trim()) { setProblem({ text: 'Enter an amount, like $425.', field: 'work_cents' }); return; }
    if (trip === null && typed.current.trip.trim()) { setProblem({ text: 'Enter an amount, like $150.', field: 'trip_cents' }); return; }
    const number = hours.trim().replace(',', '.');
    const minutes = number ? Math.round(Number(number) * 60) : null;
    if (minutes !== null && !(Number.isFinite(minutes) && minutes >= 0)) { setProblem({ text: 'Enter hours as a number, like 5.5.', field: 'minutes' }); return; }
    void save({ work_cents: work, trip_cents: trip, minutes, note: note.trim() || null });
  };
  const wrong = (field: string) => (problem?.field === field ? problem.text : null);
  return (
    <form noValidate className="space-y-4 pb-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <Field label="Work" hint="What you paid your people, and materials." error={wrong('work_cents')}>{(p) => <DollarInput {...p} cents={work} parse={(text) => { typed.current.work = text; return parseDollars(text); }} onCents={(cents) => { setProblem(null); setWork(cents); }} />}</Field>
      <Field label="The trip" hint="Fuel, dumping, the truck." error={wrong('trip_cents')}>{(p) => <DollarInput {...p} cents={trip} parse={(text) => { typed.current.trip = text; return parseDollars(text); }} onCents={(cents) => { setProblem(null); setTrip(cents); }} />}</Field>
      <Field label="Hours for the crew" hint="All people together, like 5.5." error={wrong('minutes')}>{(p) => <TextInput {...p} inputMode="decimal" value={hours} onChange={(e) => { setProblem(null); setHours(e.target.value); }} />}</Field>
      <Field label="A note for yourself (optional)">{(p) => <TextArea {...p} rows={2} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
      <p className="flex items-start gap-2 text-[0.8125rem] leading-5 text-app-text-secondary"><Lock className="mt-0.5 h-4 w-4 flex-none" aria-hidden />{said.text}</p>
      {problem && !problem.field && <Problem>{problem.text}</Problem>}
      <button type="submit" className={crewButton} disabled={busy}><Busy on={busy}>Save</Busy></button>
      {had && <button type="button" className={`${quietButton} -ml-3`} disabled={busy} onClick={() => void save({ work_cents: null, trip_cents: null, minutes: null, note: null })}>Take these away</button>}
    </form>
  );
}

/** How one day went: what is left, and what that is made of. Every sum comes from the server. */
function DayResult({ businessId, day, onCosts }: { businessId: string; day: Result; onCosts: () => void }) {
  const costs = day.own_costs;
  const had = costs.work_cents !== null || costs.trip_cents !== null || costs.minutes !== null;
  return (
    <div className="space-y-5">
      <section className="rounded-2xl bg-gradient-to-br from-[#143a45] to-[#1d5c4f] p-5 text-white">
        <h2 id="crew-day-result" tabIndex={-1} className="scroll-mt-4 text-sm font-semibold text-white/85 outline-none">{day.street_text}, {day.date_text}, {day.homes_text}</h2>
        <p className="mt-0.5 text-[2.25rem] font-bold leading-none tabular-nums tracking-tight">{day.result_text}</p>
        <p className="mt-2 text-sm leading-5 text-white/85">{day.result_line}</p>
      </section>
      <Card title="What it is made of">
        <Rows rows={[{ label: day.estimate ? "You'd get" : 'You get', value: dollars(day.net_cents) }, ...(day.tax_cents ? [{ label: 'Sales tax you report and pay', value: dollars(-day.tax_cents) }] : []),
          ...(costs.work_cents !== null ? [{ label: 'Your work', value: dollars(-costs.work_cents) }] : []), ...(costs.trip_cents !== null ? [{ label: 'Your trip', value: dollars(-costs.trip_cents) }] : []),
          { label: day.left_cents === null ? 'Before your own costs' : 'Left for you', value: dollars(day.result_cents), strong: true },
          ...(day.crew_minutes && day.minutes_text ? [{ label: day.minutes_text, value: time(day.crew_minutes) }] : []), ...(day.per_hour_cents !== null ? [{ label: 'For each hour', value: dollars(day.per_hour_cents) }] : [])]} />
        {costs.note && <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-5 text-app-text-strong">“{costs.note}”</p>}
        {day.notes.map((note) => <p key={note} className="mt-2 text-[0.8125rem] leading-5 text-app-text-secondary">{note}</p>)}
        <div className="mt-4 flex flex-wrap gap-2.5"><button type="button" className={`${had ? secondaryButton : crewButton} !w-auto`} onClick={onCosts}>{had || costs.note ? 'Change your costs' : 'Add what it cost you'}</button>
          <Link href={`/app/businesses/${businessId}/crew-days/d/${day.id}/statement`} className={`${secondaryButton} !w-auto`}>See every dollar</Link></div>
      </Card>
    </div>
  );
}

/** How a crew's finished days went, the newest first. `wanted`: opened for one day, which may not be over yet. */
export default function ResultsPage({ businessId, wanted }: { businessId: string; wanted: string | null }) {
  const [days, setDays] = useState<Result[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [words, setWords] = useState<{ empty: string | null; text: string }>({ empty: null, text: '' });
  const [one, setOne] = useState<Result | null>(null);
  const [shown, setShown] = useState<string | null>(wanted);
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; status?: number } | null>(null);
  const failed = useCallback((error: unknown) => setProblem({ text: isServerBehind(error) ? (error as Error).message : apiError(error).message, status: apiError(error).status }), []);
  const load = useCallback(async () => {
    setProblem(null);
    try {
      const [list, day] = await Promise.all([crewDays.readResults(businessId), wanted ? crewDays.readResult(wanted) : null]);
      setDays(list.days);
      setNext(list.next_before);
      setWords({ empty: list.empty_text, text: list.text });
      setOne(day?.result ?? null);
    } catch (error) { failed(error); }
  }, [businessId, wanted, failed]);
  useEffect(() => { void load(); }, [load]);
  const more = async () => {
    if (!next || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const list = await crewDays.readResults(businessId, next);
      setDays((before) => [...(before ?? []), ...list.days.filter((day) => !before?.some((had) => had.id === day.id))]);
      setNext(list.next_before);
    } catch (error) { failed(error); }
    setBusy(false);
  };
  const picked = useRef(false);
  useEffect(() => { if (!picked.current) return; picked.current = false; const head = document.getElementById('crew-day-result'); head?.scrollIntoView({ block: 'center' }); head?.focus({ preventScroll: true }); }, [shown]);
  const saved = (result: Result) => {
    setDays((before) => before?.map((day) => (day.id === result.id ? result : day)) ?? null);
    setOne((before) => (before?.id === result.id ? result : before));
    setSheet(false);
    toast.success('Saved. Only you and whoever sees money here can read it.');
  };
  const back = <Link href={businessTabHref(businessId, 'crew-days')} className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Crew Days</Link>;
  const page = `mx-auto max-w-5xl px-4 py-5 lg:py-8 ${besideRound}`;
  if (!days) {
    const refused = problem?.status === 403;
    return (
      <div className={page}>{back}
        {!problem ? <p className="py-10 text-center text-sm text-app-text-secondary" role="status">Opening your results…</p> : (
          <div className="mt-4 max-w-xl"><div role="alert"><StateCard heading="h1" tone="neutral" title={refused ? "You can't see money here" : "Your results didn't open"} body={refused ? 'Ask the owner if you need to.' : problem.text} /></div>
            {!refused && <button type="button" className={`${secondaryButton} mt-3 !w-auto`} onClick={() => void load()}>Try again</button>}</div>)}
      </div>
    );
  }
  const all = one && !days.some((day) => day.id === one.id) ? [one, ...days] : days;
  const day = all.find((each) => each.id === shown) ?? all[0] ?? null;
  return (
    <div className={page}>
      {back}
      <h1 className="mt-1 text-2xl font-bold leading-tight tracking-tight text-app-text">Results</h1>
      <p className="mt-0.5 text-sm leading-5 text-app-text-secondary">How your Crew Days went. {words.text}</p>
      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-start lg:gap-10">
        {day ? <DayResult businessId={businessId} day={day} onCosts={() => setSheet(true)} /> : <StateCard tone="neutral" title="Nothing here yet" body={words.empty ?? 'No finished day among the newest. Look at earlier ones.'} />}
        <div className="space-y-3">
          {all.length > 1 && (
            <Card title="Your days"><ul className="-mx-2 divide-y divide-app-border-subtle">{all.map((each) => (
              <li key={each.id}><button type="button" aria-current={each.id === day?.id ? 'true' : undefined} onClick={() => { picked.current = true; setShown(each.id); }} className={`flex min-h-14 w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-app-hover ${each.id === day?.id ? 'bg-app-business-bg' : ''}`}>
                <span className="min-w-0 flex-1"><span className="block break-words font-semibold leading-6 text-app-text">{each.street_text}</span><span className="block text-[0.8125rem] leading-5 text-app-text-secondary">{each.date_text}, {each.homes_text}</span></span>
                <span className="flex-none text-right"><span className="block font-semibold tabular-nums text-app-text">{each.result_text}</span>{(each.estimate || each.left_cents === null) && <span className="block text-[0.8125rem] text-app-text-secondary">{each.estimate ? 'Estimate' : 'Before costs'}</span>}</span>
                <ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden /></button></li>))}</ul></Card>)}
          {problem && <Problem>{problem.text}</Problem>}
          {next && <button type="button" className={secondaryButton} disabled={busy} onClick={() => void more()}><Busy on={busy}>Earlier days</Busy></button>}
        </div>
      </div>
      <BottomSheet open={sheet && day !== null} onClose={() => setSheet(false)} title="What this day cost you" subhead={day ? `${day.street_text}, ${day.date_text}` : undefined} tall>{day && <CostsForm key={day.id} day={day} onSaved={saved} />}</BottomSheet>
    </div>
  );
}
