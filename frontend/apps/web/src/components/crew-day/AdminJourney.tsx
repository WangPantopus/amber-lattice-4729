'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { apiError, formatCents, parseDollars } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import { isServerBehind } from '@/lib/optionalRead';
import { day, today } from './adminWords';
import { Busy, Card, DollarInput, Field, Picks, Problem, Rows, StateCard, TextInput, inputClass, primaryButton, quietButton, secondaryButton, toFirstMissing } from './parts';

type Journey = crewDays.AdminCrewDayJourney;
const said = (error: unknown) => (isServerBehind(error) ? (error as Error).message : apiError(error).message);
/** An older server takes this address for a day it can't find. */
const notReady = (error: unknown) => (apiError(error).status === 404 ? "The journey isn't ready yet. Try again in an hour." : said(error));
const daysBefore = (iso: string, days: number) => { const at = new Date(`${iso}T12:00:00Z`); at.setUTCDate(at.getUTCDate() - days); return at.toISOString().slice(0, 10); };
const n = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
/** "2 hours", "3 days": a median that nobody needs to the minute. */
const span = (hours: number) => (hours < 1 ? 'less than an hour' : hours < 48 ? n(Math.round(hours), 'hour') : n(Math.round(hours / 24), 'day'));
const BETWEEN: Record<string, string> = { 'interest-offer': 'From the wish to an offer', 'offer-reserved': 'From the offer to reserving', 'reserved-held': 'From reserving to the card hold', 'reserved-done': 'From reserving to the work done', 'done-paid': 'From the work done to paid', 'paid-paid_out': "From paid to the crew's payout", 'done-again': 'From the work done to reserving again' };
const COSTS: [string, string][] = [['insurance', 'Insurance'], ['software', 'Software'], ['cards', 'Cards and flyers'], ['travel', 'Travel'], ['filing', 'Tax and filing'], ['advice', 'Advice'], ['other', 'Other']];

/** From staff's page to how far homes and routes got. */
export default function JourneyLink() {
  return <Link href="/app/admin/crew-days/journey" className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface p-4 hover:bg-app-hover"><span className="min-w-0 flex-1"><span className="block font-semibold leading-6 text-app-text">The journey</span><span className="block text-sm leading-5 text-app-text-secondary">How far homes and routes get, and why they don&apos;t</span></span><ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden /></Link>;
}

/** Reasons beside their number. The words and what may be shown are the server's. */
function Why({ lines }: { lines: { key: string; text: string; value: string }[] }) {
  return <ul className="divide-y divide-app-border-subtle">{lines.map((one) => <li key={one.key} className="flex items-baseline justify-between gap-4 py-2 text-sm leading-5 first:pt-0 last:pb-0"><span className="min-w-0 text-app-text-strong">{one.text}</span><span className="flex-none tabular-nums text-app-text">{one.value}</span></li>)}</ul>;
}

function Costs({ costs }: { costs: Journey['costs'] }) {
  const list = (title: string, one: crewDays.AdminCrewDayCosts) => <div><h3 className="mb-1.5 text-sm font-bold leading-5 text-app-text">{title}</h3>{one.lines.length ? <Rows rows={[...one.lines.map((line) => ({ label: line.text, value: formatCents(line.cents) })), ...(one.lines.length > 1 ? [{ label: 'Together', value: formatCents(one.cents), strong: true }] : [])]} /> : <p className="text-sm leading-5 text-app-text-secondary">Nothing written down.</p>}</div>;
  return <div className="space-y-5">{list('Comes back', costs.repeats)}{list('Paid once', costs.once)}</div>;
}

/** One cost that Pantopus had. A second tap, or another try after a lost answer, is still one. */
function CostForm({ onAdded, onClose }: { onAdded: (date: string) => void; onClose: () => void }) {
  const [key] = useState(() => crypto.randomUUID());
  const [kind, setKind] = useState('');
  const [cents, setCents] = useState<number | null>(null);
  const [repeats, setRepeats] = useState<boolean | undefined>(undefined);
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; field?: string } | null>(null);
  // No answer came: it may be kept already, so only the same cost may be sent once more.
  const [unsure, setUnsure] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { form.current?.querySelector('select')?.focus(); }, []);
  const send = async () => {
    if (busy) return;
    const stop = (field: string, text: string) => { setProblem({ field, text }); toFirstMissing(form.current); };
    if (!kind) { stop('kind', 'Pick what it was for.'); return; }
    if (!cents) { stop('cents', 'Enter an amount.'); return; }
    if (repeats === undefined) { stop('repeats', 'Pick one.'); return; }
    if (!date) { stop('date', 'Pick the day it was paid.'); return; }
    setBusy(true);
    setProblem(null);
    try {
      await crewDays.adminAddCost({ request_id: key, kind, cents, repeats, date });
      toast.success('Written down.');
      onAdded(date);
    } catch (error) {
      const field = (error as { data?: { field?: string } })?.data?.field;
      const lost = !apiError(error).status;
      setUnsure(lost);
      setProblem({ text: lost ? "We don't know whether it was kept. Send the same once more: it counts once." : said(error), field });
      if (field) toFirstMissing(form.current);
      setBusy(false);
    }
  };
  const of = (field: string) => (problem?.field === field ? problem.text : null);
  return (
    <form ref={form} noValidate className="mt-4 space-y-4 border-t border-app-border-subtle pt-4" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <Field label="What was it for?" error={of('kind')}>{(p) => <select {...p} className={inputClass} value={kind} disabled={busy || unsure} onChange={(e) => { setProblem(null); setKind(e.target.value); }}><option value="">Pick one</option>{COSTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>}</Field>
      <Field label="How much?" error={of('cents')}>{(p) => <DollarInput {...p} cents={cents} parse={parseDollars} disabled={busy || unsure} onCents={(v) => { setProblem(null); setCents(v); }} />}</Field>
      <fieldset disabled={busy || unsure} data-missing={of('repeats') ? 'true' : undefined} aria-describedby={of('repeats') ? 'cost-repeats-missing' : undefined}><Picks legend="Does it come back?" name="cost-repeats" options={[{ value: true, label: 'Yes, again and again' }, { value: false, label: 'No, paid once' }]} value={repeats} onPick={(v) => { setProblem(null); setRepeats(v); }} />{of('repeats') && <p id="cost-repeats-missing" className="mt-1 text-sm leading-5 text-app-error">{of('repeats')}</p>}</fieldset>
      <Field label="When was it paid?" error={of('date')}>{(p) => <TextInput {...p} type="date" max={today()} value={date} disabled={busy || unsure} onChange={(e) => { setProblem(null); setDate(e.target.value); }} />}</Field>
      <p className="text-sm leading-5 text-app-text-secondary">It can&apos;t be changed or taken back later.</p>
      {problem && !['kind', 'cents', 'repeats', 'date'].includes(problem.field ?? '') && <Problem>{problem.text}</Problem>}
      <button type="submit" className={primaryButton} disabled={busy}><Busy on={busy}>{unsure ? 'Send the same once more' : 'Write it down'}</Busy></button>
      <button type="button" className={`${quietButton} w-full`} disabled={busy} onClick={onClose}>Not now</button>
    </form>
  );
}

function Figures({ all, adding, onAdding, onAdded }: { all: Journey; adding: boolean; onAdding: (on: boolean) => void; onAdded: (date: string) => void }) {
  const { routes, homes_lost: lost, minutes } = all;
  const toButton = () => requestAnimationFrame(() => document.getElementById('crew-day-add-cost')?.focus());
  const spans = all.between.filter((one) => one.median_hours !== null && BETWEEN[`${one.from}-${one.to}`]);
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:items-start">
      <div className="space-y-5">
        <Card title="How far homes get">{all.small || !all.stages.length ? <p className="text-sm leading-5 text-app-text-secondary">Too few homes in this time to show anything about them.</p> : (
          <table className="w-full text-sm leading-5"><thead><tr className="text-left text-app-text-secondary"><th scope="col" className="pb-2 font-medium">Step</th><th scope="col" className="pb-2 pl-3 text-right font-medium">Homes</th><th scope="col" className="pb-2 pl-3 text-right font-medium">Of the step before</th></tr></thead>
            <tbody className="divide-y divide-app-border-subtle border-t border-app-border-subtle">{all.stages.map((one) => <tr key={one.key}><th scope="row" className="py-2 text-left font-normal text-app-text-strong">{one.text}</th><td className="py-2 pl-3 text-right font-semibold tabular-nums text-app-text">{one.homes_text}</td><td className="py-2 pl-3 text-right tabular-nums text-app-text-secondary">{one.of_before_pct === null ? <span aria-label="not shown">–</span> : `${one.of_before_pct}%`}</td></tr>)}</tbody></table>)}
          <p className="mt-3 text-sm leading-5 text-app-text-secondary">One address is one home. A step a home skipped stays empty, so a later one can be higher.</p></Card>
        {spans.length > 0 && <Card title="How long it takes"><Why lines={spans.map((one) => ({ key: `${one.from}${one.to}`, text: BETWEEN[`${one.from}-${one.to}`], value: span(one.median_hours ?? 0) }))} /><p className="mt-3 text-sm leading-5 text-app-text-secondary">Half of the homes were faster, half slower.</p></Card>}
        <Card title="Why homes dropped out" aside={<span className="text-sm font-semibold text-app-text">{lost.homes_text}</span>}>{lost.why.length ? <Why lines={lost.why.map((one) => ({ key: one.why, text: one.text, value: one.homes_text }))} /> : <p className="text-sm leading-5 text-app-text-secondary">{lost.homes === 0 ? 'No home dropped out.' : "The reasons aren't shown, because they would tell of single homes."}</p>}</Card>
      </div>
      <div className="space-y-5">
        <Card title="Routes"><Rows rows={[{ label: 'Opened', value: routes.tried }, { label: 'Work was done', value: routes.ran }, { label: 'Came to nothing', value: routes.failed }, { label: 'Still ahead', value: routes.open }, { label: 'Opened again by their crew', value: routes.opened_again }, { label: 'What a crew kept of a route, in the middle', value: routes.crew_median_cents === null ? 'Too few routes' : formatCents(routes.crew_median_cents) }, { label: 'Lost on them', value: formatCents(routes.lost_cents) }]} />
          {routes.why.length > 0 && <><h3 className="mb-1.5 mt-5 text-sm font-bold leading-5 text-app-text">Why routes came to nothing</h3><Why lines={routes.why.map((one) => ({ key: one.why, text: one.text, value: String(one.routes) }))} /></>}
          {routes.refused.length > 0 && <><h3 className="mb-1.5 mt-5 text-sm font-bold leading-5 text-app-text">Crews turned away</h3><Why lines={routes.refused.map((one) => ({ key: one.why, text: one.text, value: n(one.times, 'time') }))} /></>}</Card>
        <Card title="Our time"><Rows rows={[{ label: 'In all', value: n(minutes.total, 'minute') }, { label: 'For each route', value: minutes.per_route === null ? 'No route yet' : n(minutes.per_route, 'minute') }, { label: 'On single visits', value: n(minutes.on_cases, 'minute') }]} /><p className="mt-3 text-sm leading-5 text-app-text-secondary">{minutes.text}</p></Card>
        <Card title="What it costs Pantopus"><Costs costs={all.costs} />{all.costs.text && <p className="mt-4 text-sm leading-5 text-app-text-secondary">{all.costs.text}</p>}
          {adding ? <CostForm onAdded={(date) => { onAdded(date); toButton(); }} onClose={() => { onAdding(false); toButton(); }} /> : <button type="button" id="crew-day-add-cost" className={`${secondaryButton} mt-3 !w-auto`} onClick={() => onAdding(true)}>Write down a cost</button>}</Card>
      </div>
    </div>
  );
}

/** How far homes and routes get, for staff. It counts; nothing depends on it, and it leads to no address and no name. */
export function JourneyPage() {
  const [from, setFrom] = useState(() => daysBefore(today(), 29));
  const [to, setTo] = useState(today);
  const [all, setAll] = useState<Journey | null>(null);
  const [problem, setProblem] = useState<{ text: string; field?: string } | null>(null);
  const [busy, setBusy] = useState(true);
  const [adding, setAdding] = useState(false);
  const read = useCallback(async (first: string, last: string) => {
    setBusy(true);
    setProblem(null);
    try { setAll(await crewDays.adminJourney(first, last)); } catch (error) { setProblem({ text: notReady(error), field: (error as { data?: { field?: string } })?.data?.field }); }
    setBusy(false);
  }, []);
  // Once with the last 30 days; after that when it is asked for.
  useEffect(() => { void read(daysBefore(today(), 29), today()); }, [read]);
  const added = (date: string) => {
    setAdding(false);
    // A cost from another time isn't in what stands here: the stretch on the page is read again as it was.
    if (all) void read(all.from, all.to).then(() => { if (date < all.from || date > all.to) toast.info('It lies outside the time shown here.'); });
  };
  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-4">
      <div><Link href="/app/admin/crew-days" className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Street days</Link><h1 className="mt-1 text-2xl font-bold tracking-tight text-app-text">The journey</h1>
        <p className="mt-1 text-sm leading-5 text-app-text-secondary">How far homes and routes get, and why they don&apos;t. Days count by their own date, wishes by when they were made. Small numbers of homes are never shown.</p></div>
      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (!busy) void read(from, to); }}>
        <div className="w-40"><Field label="From" error={problem?.field === 'from' ? problem.text : null}>{(p) => <TextInput {...p} type="date" required max={to} value={from} onChange={(e) => setFrom(e.target.value)} />}</Field></div><div className="w-40"><Field label="Until" error={problem?.field === 'to' ? problem.text : null}>{(p) => <TextInput {...p} type="date" required min={from} value={to} onChange={(e) => setTo(e.target.value)} />}</Field></div>
        <button type="submit" className={`${secondaryButton} !w-auto`} disabled={busy}><Busy on={busy}>Show</Busy></button></form>
      {problem && !['from', 'to'].includes(problem.field ?? '') && <div className="space-y-3"><Problem>{problem.text}{all ? ' What stands below is from before.' : ''}</Problem><button type="button" className={`${secondaryButton} !w-auto`} disabled={busy} onClick={() => void read(from, to)}>Try again</button></div>}
      {busy && !all && <p role="status" className="text-sm text-app-text-secondary">Counting…</p>}
      {all && <div aria-busy={busy} className="space-y-5"><StateCard tone={all.small ? 'neutral' : 'info'} title={`${day(all.from)} to ${day(all.to)}, ${all.to.slice(0, 4)}`} body={all.text} /><Figures all={all} adding={adding} onAdding={setAdding} onAdded={added} /></div>}
    </div>
  );
}
