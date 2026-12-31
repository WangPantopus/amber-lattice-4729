'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { apiError, parseDollars } from '@/components/money/money';
import { isServerBehind } from '@/lib/optionalRead';
import { Busy, Card, Chip, DollarInput, Field, Problem, StateCard, TextInput, primaryButton, quietButton, secondaryButton, toFirstMissing } from './parts';

type WhatIf = crewDays.AdminCrewDayWhatIf;
type Company = crewDays.AdminCrewDayCompany;
/** An older server doesn't know this address. */
const said = (error: unknown) => (apiError(error).status === 404 ? "This page isn't ready yet. Try again in an hour." : isServerBehind(error) ? (error as Error).message : apiError(error).message);
const minus = (text: string) => text.replace(/-\$/g, '−$');
const whole = (text: string) => { const plain = text.trim().replace(/^(\d{1,3})((?:,\d{3})+)$/, (_, first: string, rest: string) => first + rest.replace(/,/g, '')); return /^\d{1,10}$/.test(plain) ? Number(plain) : null; };

/** A whole number, as it is typed: "5,000" is one too. */
function Count({ onCount, ...props }: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean; disabled: boolean; onCount: (count: number | null) => void }) {
  const [typed, setTyped] = useState('');
  return <TextInput {...props} inputMode="numeric" autoComplete="off" value={typed} onChange={(e) => { setTyped(e.target.value); onCount(whole(e.target.value)); }} />;
}

/** From staff's page to the scenarios. */
export default function WhatIfLink() {
  return <Link href="/app/admin/crew-days/what-if" className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface p-4 hover:bg-app-hover"><span className="min-w-0 flex-1"><span className="block font-semibold leading-6 text-app-text">What if</span><span className="block text-sm leading-5 text-app-text-secondary">No paid visit at all, or many more: what is left, and what is at risk</span></span><ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden /></Link>;
}

/** What is left without any paid visit. The company's own figures are typed for this one answer: nothing keeps them, here or on the server. */
function WithoutAny({ fields }: { fields: NonNullable<WhatIf['company_fields']> }) {
  const [figures, setFigures] = useState<Partial<Record<keyof Company, number | null>>>({});
  const [answer, setAnswer] = useState<WhatIf['without_any']>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; field?: string } | null>(null);
  const form = useRef<HTMLFormElement>(null);
  // An answer belongs to the figures it was asked with.
  const type = (key: keyof Company, value: number | null) => { setProblem(null); setAnswer(null); setFigures((now) => ({ ...now, [key]: value })); };
  const stop = (text: string, field?: string) => { setProblem({ text, field }); if (field) toFirstMissing(form.current); };
  const ask = async () => {
    if (busy) return;
    const missing = fields.find(({ key }) => figures[key] == null || (key === 'households' && figures[key] === 0));
    if (missing) { stop(missing.money ? 'Type an amount, such as 12,000.' : missing.key === 'households' ? 'Type a whole number, 1 or more.' : 'Type a whole number, or 0.', missing.key); return; }
    setBusy(true);
    setProblem(null);
    try { setAnswer((await crewDays.adminWhatIf(figures as Company)).without_any); } catch (error) { stop(said(error), (error as { data?: { field?: string } })?.data?.field?.replace(/^company\./, '')); }
    setBusy(false);
  };
  return (
    <Card title="Without any paid visit">
      <p className="mb-4 text-sm leading-5 text-app-text-secondary">Type the company&apos;s own figures for one month. They are used for this answer and not kept: after a reload they are gone.</p>
      <form ref={form} noValidate autoComplete="off" className="space-y-4" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
        {fields.map(({ key, label, hint, money }) => <Field key={key} label={label} hint={hint} error={problem?.field === key ? problem.text : null}>{(p) => (money ? <DollarInput {...p} cents={figures[key] ?? null} parse={parseDollars} disabled={busy} onCents={(cents) => type(key, cents)} /> : <Count {...p} disabled={busy} onCount={(count) => type(key, count)} />)}</Field>)}
        {problem && !fields.some(({ key }) => key === problem.field) && <Problem>{problem.text}</Problem>}
        <button type="submit" className={primaryButton} disabled={busy}><Busy on={busy}>Work it out</Busy></button>
      </form>
      <div role="status">{answer && <p className="mt-4 rounded-xl bg-app-surface-sunken p-4 text-[0.9375rem] font-semibold leading-6 text-app-text">{minus(answer.text)}</p>}</div>
    </Card>
  );
}

function Scenarios({ all }: { all: WhatIf }) {
  const line = (text: string) => <li key={text} className="py-2.5 text-app-text-strong first:pt-0 last:pb-0">{minus(text)}</li>;
  return (
    <>
      <Card title="More visits a month"><ul className="divide-y divide-app-border-subtle">{all.scenarios.map((one) => (
        <li key={one.visits} className="py-3 first:pt-0 last:pb-0"><div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"><h3 className="text-[0.9375rem] font-semibold leading-6 text-app-text">{one.visits ? `${one.visits.toLocaleString('en-US')} more` : 'None at all'}</h3>{one.visits > 0 && <Chip tone={one.fits_today ? 'good' : 'warn'}>{one.fits_today ? "Within today's limit" : "Over today's limit"}</Chip>}</div>
          <p className="mt-0.5 text-sm leading-5 text-app-text-strong">{minus(one.text)}</p></li>))}</ul></Card>
      <Card title="What one visit leaves Pantopus"><p className="mb-3 text-sm leading-5 text-app-text-secondary">{all.example.text}</p><ul className="divide-y divide-app-border-subtle text-sm leading-5">{[all.spare, all.shared, all.own].map((one) => line(one.text))}</ul></Card>
      <Card title="At risk, in no sum here"><ul className="divide-y divide-app-border-subtle text-sm leading-5">{[all.at_risk.text, all.today.text].map(line)}</ul></Card>
    </>
  );
}

/** Scenarios for staff alone. Every number and sentence is the server's; it keeps nothing and changes nothing. */
export function WhatIfPage() {
  const [all, setAll] = useState<WhatIf | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(true);
  const read = useCallback(async () => {
    setBusy(true);
    try { setAll(await crewDays.adminWhatIf()); setProblem(''); } catch (error) { setProblem(said(error)); }
    setBusy(false);
  }, []);
  useEffect(() => { void read(); }, [read]);
  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-4">
      <div><Link href="/app/admin/crew-days" className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Street days</Link>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-app-text">What if</h1>
        <p className="mt-1 text-sm leading-5 text-app-text-secondary">For staff only. Never say these numbers to a crew or a home. Nothing here changes a limit, a price or a visit.</p></div>
      {problem && <><Problem>{problem}</Problem><button type="button" className={`${secondaryButton} !w-auto`} disabled={busy} onClick={() => void read()}><Busy on={busy}>Try again</Busy></button></>}
      {busy && !all && !problem && <p role="status" className="text-sm text-app-text-secondary">Working it out…</p>}
      {all && <><StateCard tone="info" title="Scenarios" body={all.text} />
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start lg:gap-8"><div className="space-y-5"><Scenarios all={all} /></div>{all.company_fields && <WithoutAny fields={all.company_fields} />}</div></>}
    </div>
  );
}
