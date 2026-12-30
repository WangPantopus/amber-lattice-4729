'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { apiError, formatCents } from '@/components/money/money';
import { isServerBehind } from '@/lib/optionalRead';
import { Busy, Card, Chip, Field, Problem, StateCard, TextInput, quietButton, secondaryButton } from './parts';

type Economics = crewDays.AdminCrewDayEconomics;
const said = (error: unknown) => (isServerBehind(error) ? (error as Error).message : apiError(error).message);
/** A sum can have parts of a cent. */
const money = (cents: number) => formatCents(Math.round(cents)).replace('-', '−');
const dayAgo = (days: number) => { const at = new Date(); at.setDate(at.getDate() - days); return at.toLocaleDateString('en-CA'); };

/** From staff's page to what the days leave Pantopus. */
export default function EconomicsLink() {
  return <Link href="/app/admin/crew-days/economics" className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface p-4 hover:bg-app-hover"><span className="min-w-0 flex-1"><span className="block font-semibold leading-6 text-app-text">What days leave Pantopus</span><span className="block text-sm leading-5 text-app-text-secondary">Commission, card fees, support, losses and trips, each apart</span></span><ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden /></Link>;
}

/** Lines as they add up. The last one is what they come to. */
function Lines({ lines, sum = null }: { lines: crewDays.AdminCrewDayLeft[]; sum?: { text: string; amount: string } | null }) {
  const row = (key: string, text: string, amount: string, allowance: boolean, strong: boolean) => (
    <li key={key} className={`flex items-baseline justify-between gap-4 py-2.5 text-sm leading-5 first:pt-0 last:pb-0 ${strong ? 'font-bold text-app-text' : 'text-app-text-strong'}`}><span className="min-w-0">{text}{allowance && <span className="ml-2 inline-block align-middle"><Chip>Allowance</Chip></span>}</span><span className="flex-none tabular-nums">{amount.replace(/^-/, '−')}</span></li>);
  return <ul className="divide-y divide-app-border-subtle">{lines.map((line) => row(line.key, line.text, line.amount_text, line.source === 'allowance' && !/allowance/i.test(line.text), line.key === 'commission'))}{sum && row('sum', sum.text, sum.amount, false, true)}</ul>;
}

function Figures({ all }: { all: Economics }) {
  if (!all.visits && !all.routes && !all.failed_routes) return <StateCard tone="neutral" title="Nothing was charged in this time" body={all.at_risk.cents ? `${money(all.at_risk.cents)}: ${all.at_risk.text.toLowerCase()}.` : null} />;
  return (
    <div className="space-y-5">
      <StateCard tone={all.leaves_cents < 0 ? 'warn' : 'info'} title={all.text.replace(/-\$/g, '−$')} body={`${all.visits} ${all.visits === 1 ? 'visit' : 'visits'} on ${all.days} ${all.days === 1 ? 'day' : 'days'}: ${all.introduced} introduced, ${all.own} the crews' own.`} />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:items-start">
        <Card title="What came in, and whose it is"><Lines lines={all.money} /></Card>
        <Card title="What the visits leave"><Lines lines={[...all.money.filter((line) => line.key === 'commission'), ...all.costs]} sum={{ text: 'Left of the commission', amount: money(all.stops_leave_cents) }} /></Card>
        <Card title="After the trips"><Lines lines={all.trips} sum={{ text: 'Left in all', amount: money(all.leaves_cents) }} /></Card>
        <Card title="Beside it, in no sum"><ul className="space-y-3 text-sm leading-5 text-app-text-strong">
          <li><span className="font-semibold text-app-text">{money(all.at_risk.cents)}</span>, {all.at_risk.charges} {all.at_risk.charges === 1 ? 'charge' : 'charges'}. {all.at_risk.text}.</li>
          <li><span className="font-semibold text-app-text">{all.minutes.total} {all.minutes.total === 1 ? 'minute' : 'minutes'}</span> on {all.minutes.visits} {all.minutes.visits === 1 ? 'visit' : 'visits'}. {all.minutes.text}</li>
          {all.compared && <li>{all.compared.text}</li>}</ul></Card>
      </div>
    </div>
  );
}

/** What Crew Days leave Pantopus, for one day or a stretch of them. Every amount and what it rests on comes from the server. */
export function EconomicsPage({ dayId }: { dayId: string | null }) {
  const [from, setFrom] = useState(() => dayAgo(13));
  const [to, setTo] = useState(() => dayAgo(0));
  const [all, setAll] = useState<Economics | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(true);
  const read = useCallback(async (first: string, last: string) => {
    setBusy(true);
    setProblem('');
    try { setAll(await (dayId ? crewDays.adminDayEconomics(dayId) : crewDays.adminEconomics(first, last))); } catch (error) { setAll(null); setProblem(said(error)); }
    setBusy(false);
  }, [dayId]);
  // Once with the usual two weeks; after that when it is asked for.
  useEffect(() => { void read(dayAgo(13), dayAgo(0)); }, [read]);
  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-4">
      <div><Link href={dayId ? `/app/admin/crew-days/d/${dayId}` : '/app/admin/crew-days'} className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />{dayId ? 'The day' : 'Street days'}</Link>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-app-text">{dayId ? 'What this day leaves Pantopus' : 'What days leave Pantopus'}</h1>
        <p className="mt-1 text-sm leading-5 text-app-text-secondary">For staff only. Never say these numbers to a crew or a home. What is marked as an allowance is planned, not measured.</p></div>
      {!dayId && <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (!busy) void read(from, to); }}>
        <div className="w-40"><Field label="From">{(p) => <TextInput {...p} type="date" required max={to} value={from} onChange={(e) => setFrom(e.target.value)} />}</Field></div><div className="w-40"><Field label="Until">{(p) => <TextInput {...p} type="date" required min={from} value={to} onChange={(e) => setTo(e.target.value)} />}</Field></div>
        <button type="submit" className={`${secondaryButton} !w-auto`} disabled={busy}><Busy on={busy}>Show</Busy></button></form>}
      {problem && <div className="space-y-3"><Problem>{problem}</Problem>{dayId && <button type="button" className={`${secondaryButton} !w-auto`} onClick={() => void read(from, to)}>Try again</button>}</div>}
      {busy && !all && <p role="status" className="text-sm text-app-text-secondary">Adding it up…</p>}
      {all && <div aria-busy={busy}><Figures all={all} /></div>}
    </div>
  );
}

/** Minutes staff spent on a visit, written down by hand. They stand beside the allowance for support and turn into no money. */
export function CaseMinutes({ visitId }: { visitId: string }) {
  const [open, setOpen] = useState(false);
  const [kept, setKept] = useState<crewDays.AdminCrewDayMinutes | null>(null);
  const [minutes, setMinutes] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const show = () => { setOpen(true); crewDays.adminMinutes(visitId).then((r) => setKept(r.minutes)).catch((error) => setProblem(said(error))); };
  const add = async () => {
    if (busy) return;
    const whole = /^\d{1,3}$/.test(minutes.trim()) ? Number(minutes) : 0;
    if (whole < 1 || whole > 480) { setProblem('Enter whole minutes, from 1 to 480.'); return; }
    setBusy(true);
    setProblem('');
    try { setKept((await crewDays.adminAddMinutes(visitId, whole, note.trim())).minutes); setMinutes(''); setNote(''); } catch (error) { setProblem(said(error)); }
    setBusy(false);
  };
  if (!open) return <button type="button" className={`${quietButton} -ml-3 mt-2`} onClick={show}>Minutes on this visit</button>;
  return (
    <form noValidate className="mt-3 space-y-3 rounded-xl border border-app-border p-3" onSubmit={(e) => { e.preventDefault(); void add(); }}>
      <p className="text-sm font-bold leading-5 text-app-text">Minutes on this visit{kept && kept.total > 0 ? `: ${kept.total}` : ''}</p>
      {kept && kept.entries.length > 0 && <ul className="space-y-1.5">{kept.entries.map((one) => <li key={one.at} className="break-words text-sm leading-5 text-app-text-strong">{one.minutes} {one.minutes === 1 ? 'minute' : 'minutes'}, {one.who}, {one.at_text}{one.note && `. ${one.note}`}</li>)}</ul>}
      <div className="grid gap-3 sm:grid-cols-[7rem_minmax(0,1fr)]"><Field label="Minutes">{(p) => <TextInput {...p} inputMode="numeric" autoComplete="off" value={minutes} disabled={busy} onChange={(e) => { setProblem(''); setMinutes(e.target.value); }} />}</Field><Field label="What for? (optional)">{(p) => <TextInput {...p} maxLength={300} value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} />}</Field></div>
      <Problem>{problem}</Problem>
      <div className="flex flex-wrap gap-2"><button type="submit" className={`${secondaryButton} !w-auto`} disabled={busy}><Busy on={busy}>Write them down</Busy></button><button type="button" className={quietButton} onClick={() => { setProblem(''); setOpen(false); }}>Close</button></div>
    </form>
  );
}
