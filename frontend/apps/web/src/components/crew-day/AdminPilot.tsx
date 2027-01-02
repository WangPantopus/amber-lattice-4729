'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { apiError, formatCents } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import { isServerBehind } from '@/lib/optionalRead';
import { dayOf, useKept } from './adminWords';
import { useShown } from './newest';
import { Busy, Card, Chip, Field, Problem, Rows, StateCard, TextArea, primaryButton, quietButton, secondaryButton, toFirstMissing } from './parts';

type Steps = crewDays.AdminCrewDayPilotSteps;
type Key = crewDays.AdminCrewDayCheckpoint;
const KEYS: Key[] = ['reconciled', 'after_b', 'after_ten'];
const TRIAL: Record<string, string> = { trial_a: 'Trial A', trial_b: 'Trial B', routes: 'Route' };
const said = (error: unknown) => (isServerBehind(error) ? (error as Error).message : apiError(error).message);

/** From staff's page to the pilot's order of routes. */
export default function PilotLink() {
  return <Link href="/app/admin/crew-days/pilot" className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface p-4 hover:bg-app-hover"><span className="min-w-0 flex-1"><span className="block font-semibold leading-6 text-app-text">The pilot&apos;s steps</span><span className="block text-sm leading-5 text-app-text-secondary">Which route is next, what is missing, and what is switched on</span></span><ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden /></Link>;
}

/** What one checkpoint asks. It belongs to the route it was opened for: when the routes move meanwhile, what was typed stays to be read. */
function WriteForm({ steps, name, about, onSteps, onDone }: { steps: Steps; name: Key; about: string; onSteps: (steps: Steps) => void; onDone: () => void }) {
  const may = steps.can_write[name];
  const { fields } = steps.fields[name];
  const moved = !may.ok || may.crew_day_id !== about || Boolean(writtenOn(steps, name));
  const [words, setWords, forget] = useKept(`crew-day-pilot-${name}-${about}`);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; field?: string } | null>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { form.current?.querySelector('textarea')?.focus(); }, []);
  const send = async () => {
    if (busy || moved) return;
    const short = Object.keys(fields).find((key) => (words[key] ?? '').trim().length < 10);
    if (short) { setProblem({ text: '', field: short }); toFirstMissing(form.current); return; }
    setBusy(true);
    setProblem(null);
    try {
      const next = await crewDays.adminWriteStep({ ...words, key: name, crew_day_id: about, ...(name === 'reconciled' ? { payments: may.payments, charged_cents: may.charged_cents } : {}) });
      forget();
      toast.success('Written down. It opens nothing by itself.');
      onDone();
      onSteps(next);
      return;
    } catch (error) {
      const field = (error as { data?: { field?: string } })?.data?.field;
      setProblem({ text: said(error), field });
      if (field) toFirstMissing(form.current);
      // The routes or the sums moved: what stands now is read again, and what was typed stays.
      if (['CHANGED', 'NOT_YET'].includes(String(apiError(error).code))) crewDays.adminPilotSteps().then(onSteps).catch(() => {});
    }
    setBusy(false);
  };
  return (
    <form ref={form} noValidate className="mt-3 space-y-4" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {name === 'reconciled' && !moved && <p className="rounded-xl bg-app-surface-sunken p-3 text-sm leading-5 text-app-text">You confirm {may.payments} {may.payments === 1 ? 'payment' : 'payments'}, {formatCents(may.charged_cents ?? 0)} together. <Link href={`/app/admin/crew-days/d/${about}`} className="font-semibold text-app-link hover:underline">Look at the route</Link></p>}
      {name === 'after_b' && steps.money && <Rows rows={[{ label: 'At risk now', value: formatCents(steps.money.outstanding_cents) }, { label: 'Lost so far', value: formatCents(steps.money.loss_cents) }, { label: 'Money set aside', value: formatCents(steps.money.funding_cents) }, { label: 'Protected of it', value: steps.money.protected_cents === null ? 'Not set' : formatCents(steps.money.protected_cents) }, { label: 'The most that may be at risk', value: formatCents(steps.money.ceiling_cents) }]} />}
      {Object.entries(fields).map(([key, question]) => <Field key={key} label={question} error={problem?.field === key ? 'Answer this in a sentence.' : null}>{(p) => <TextArea {...p} rows={3} maxLength={2000} value={words[key] ?? ''} disabled={busy} onChange={(e) => { setProblem(null); setWords({ ...words, [key]: e.target.value }); }} />}</Field>)}
      {moved ? <Problem>The routes changed while you were writing, or somebody else wrote this. Nothing of yours was sent. Copy what you need before you close it.</Problem> : (
        <><p className="text-sm leading-5 text-app-text-secondary">Leave out names and addresses. It can&apos;t be changed later.</p>
          {problem?.text && !problem.field && <Problem>{problem.text}</Problem>}
          <button type="submit" className={primaryButton} disabled={busy}><Busy on={busy}>Write it down</Busy></button></>)}
      <button type="button" className={`${quietButton} w-full`} disabled={busy} onClick={() => { if (moved) forget(); onDone(); }}>{moved ? 'Close' : 'Later'}</button>
    </form>
  );
}

/** When this was written for the route it is about now, or undefined. */
const writtenOn = (steps: Steps, name: Key) => steps.written.find((one) => one.key === name && one.crew_day_id === steps.can_write[name].crew_day_id)?.at;

/** One thing staff write down before the next route. What is typed stays in this tab until it is sent. */
function Write({ steps, name, onSteps }: { steps: Steps; name: Key; onSteps: (steps: Steps) => void }) {
  const may = steps.can_write[name];
  const at = writtenOn(steps, name);
  const [about, setAbout] = useState<string | null>(null);
  const title = useRef<HTMLParagraphElement>(null);
  const id = `crew-day-pilot-${name}`;
  return (
    <li className="py-4 first:pt-0 last:pb-0"><p ref={title} id={id} tabIndex={-1} className="text-[0.9375rem] font-semibold leading-6 text-app-text">{steps.fields[name].title}</p>
      {about ? <WriteForm steps={steps} name={name} about={about} onSteps={onSteps} onDone={() => { setAbout(null); requestAnimationFrame(() => title.current?.focus()); }} />
        : at ? <p className="text-sm leading-5 text-app-text-secondary">Written on {dayOf(at)}.</p>
          : may.ok && may.crew_day_id ? <button type="button" aria-describedby={id} className={`${secondaryButton} mt-2 !w-auto`} onClick={() => setAbout(may.crew_day_id)}>Write it</button>
            : <p className="text-sm leading-5 text-app-text-secondary">Nothing to write now. {may.why}</p>}</li>
  );
}

/** Reasons under a part, each on a line of its own. */
function Reasons({ title, lines }: { title: string; lines?: string[] }) {
  if (!lines?.length) return null;
  return <div className="mt-1.5 text-sm leading-5 text-app-text-strong"><p className="font-semibold">{title}</p><ul className="list-disc space-y-0.5 pl-5">{lines.map((line) => <li key={line}>{line}</li>)}</ul></div>;
}

function Switches() {
  const [page, setPage] = useState<Awaited<ReturnType<typeof crewDays.adminSwitches>> | null>(null);
  useEffect(() => { crewDays.adminSwitches().then(setPage).catch(() => {}); }, []);
  if (!page) return null;
  const { parts, founder = [] } = page;
  const row = 'flex items-start gap-3 py-3 first:pt-0 last:pb-0';
  const head = 'mb-2 mt-5 text-sm font-bold leading-5 text-app-text';
  const words = (name: string, text: string | null) => <><p className="text-sm font-semibold leading-5 text-app-text">{name}</p>{text && <p className="text-sm leading-5 text-app-text-secondary">{text}</p>}</>;
  const list = (some: crewDays.AdminCrewDaySwitch[]) => <ul className="divide-y divide-app-border-subtle">{some.map((part) => (
    <li key={part.key} className={row}><div className="min-w-0 flex-1">{words(part.name, part.why ?? part.text)}
      <Reasons title="Can't work yet" lines={part.can_work === false ? part.missing : undefined} />
      <Reasons title="Not all of it yet" lines={part.partly} />
      {part.with_parts && part.with_parts.length > 0 && <p className="mt-1.5 text-sm leading-5 text-app-text-secondary">Works together with {part.with_parts.map((one) => `${one.name} (${one.on ? 'on' : 'off'})`).join(', ')}.</p>}
    </div><Chip tone={part.on ? 'good' : 'neutral'}>{part.on ? 'On' : 'Off'}</Chip></li>))}</ul>;
  return (
    <Card title="What is switched on">{list(parts.filter((part) => part.in_pilot))}
      {parts.some((part) => !part.in_pilot) && <><h3 className={head}>Not in the pilot</h3>{list(parts.filter((part) => !part.in_pilot))}</>}
      {founder.length > 0 && <><h3 className={head}>Above all the parts</h3><ul className="divide-y divide-app-border-subtle">{founder.map((one) => (
        <li key={one.key} className={row}><div className="min-w-0 flex-1">{words(one.name, one.text)}<Reasons title="What stays closed or as it was" lines={one.partly} />
          {one.open_days && <p className="mt-1.5 text-sm leading-5 text-app-text-secondary">Open days now: {one.open_days.with_limits} with the limits, {one.open_days.without_limits} without.</p>}
        </div><Chip tone={one.set ? 'good' : 'neutral'}>{one.set ? 'Set' : 'Not set'}</Chip></li>))}</ul></>}
      <p className="mt-3 text-sm leading-5 text-app-text-secondary">To read only. The founder sets these on the server.</p></Card>
  );
}

/** The pilot's order of routes for staff. Nothing on this page opens a route: the founder's setting does, and the three gates. */
export function PilotPage() {
  const [steps, setSteps, begin] = useShown<Steps | null>(null);
  const [problem, setProblem] = useState('');
  const load = useCallback(() => { const turn = begin(); crewDays.adminPilotSteps().then((r) => { if (turn.show(r)) setProblem(''); }).catch((error) => { if (turn.wanted()) setProblem(said(error)); }); }, [begin]);
  useEffect(() => {
    load();
    const again = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [load]);
  const head = <div><Link href="/app/admin/crew-days" className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Street days</Link><h1 className="mt-1 text-2xl font-bold tracking-tight text-app-text">The pilot&apos;s steps</h1>
    <p className="mt-1 text-sm leading-5 text-app-text-secondary">One route at a time. Nothing here opens one: the founder does, on the server, and only while money, people and product are ready.</p></div>;
  if (!steps) return <div className="mx-auto max-w-5xl space-y-5 px-4 py-4">{head}{problem ? <><Problem>{problem}</Problem><button type="button" className={`${secondaryButton} !w-auto`} onClick={load}>Try again</button></> : <p role="status" className="text-sm text-app-text-secondary">Reading the steps…</p>}</div>;
  const { next, routes, written } = steps;
  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-4">
      {head}
      {problem && <Problem>{problem} What you see may be old.</Problem>}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-start lg:gap-8">
        <div className="space-y-5">
          <StateCard tone={next.needs.length ? 'warn' : 'good'} title={`Next: route ${next.number}${next.trial === 'routes' ? '' : `, ${TRIAL[next.trial] ?? next.trial}`}`} body={next.needs.length ? 'It waits for this:' : [next.text, next.same_crew ? 'With the crew the pilot began with.' : null].filter(Boolean).join(' ')}>
            {next.needs.length > 0 && <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-5 text-app-text">{next.needs.map((need) => <li key={need}>{need}</li>)}</ul>}</StateCard>
          <Card title={`Routes so far: ${steps.attempts}`}>{routes.length === 0 ? <p className="text-sm leading-5 text-app-text-secondary">None yet. A day counts from the moment it opens, whatever becomes of it.</p> : (
            <ul className="-mx-2 divide-y divide-app-border-subtle">{[...routes].reverse().map((route) => (
              <li key={route.number}><Link href={`/app/admin/crew-days/d/${route.crew_day_id}`} className="flex min-h-14 items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-app-hover"><span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><span className="font-semibold leading-6 text-app-text">{route.number}. {TRIAL[route.trial] === 'Route' ? route.title : `${TRIAL[route.trial] ?? route.trial}, ${route.title}`}</span><Chip tone={route.state === 'active' ? 'info' : 'neutral'}>{route.state === 'active' ? 'Going on' : 'Over'}</Chip></span>
                <span className="block text-sm leading-5 text-app-text-secondary">{[route.date_text, route.ran ? `${route.homes_paid} ${route.homes_paid === 1 ? 'home' : 'homes'} paid` : route.state === 'over' ? 'No work was done' : null, route.reconciled ? 'reconciled' : null].filter(Boolean).join(', ')}{route.waits_for ? `. ${route.waits_for}` : ''}</span></span><ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden /></Link></li>))}</ul>)}</Card>
          <Card title="To write down"><ul className="divide-y divide-app-border-subtle">{KEYS.filter((key) => steps.can_write[key] && steps.fields[key]).map((key) => <Write key={key} steps={steps} name={key} onSteps={setSteps} />)}</ul></Card>
          {written.length > 0 && <Card title="Written so far"><ul className="space-y-4">{written.map((one) => (
            <li key={`${one.at}${one.key}`}><details><summary className="min-h-6 cursor-pointer text-sm font-semibold leading-6 text-app-text">{steps.fields[one.key]?.title ?? one.key}, {dayOf(one.at)}</summary>
              <dl className="mt-2 space-y-3 text-sm leading-5">{one.payments !== undefined && <div><dt className="font-semibold text-app-text">Confirmed</dt><dd className="text-app-text-strong">{one.payments} {one.payments === 1 ? 'payment' : 'payments'}, {formatCents(one.charged_cents ?? 0)}</dd></div>}{Object.entries(steps.fields[one.key]?.fields ?? {}).map(([key, question]) => <div key={key}><dt className="font-semibold text-app-text">{question}</dt><dd className="whitespace-pre-wrap break-words text-app-text-strong">{String(one[key] ?? '')}</dd></div>)}</dl></details></li>))}</ul></Card>}
        </div>
        <Switches />
      </div>
    </div>
  );
}
