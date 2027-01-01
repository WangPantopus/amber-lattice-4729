'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { apiError, formatCents } from '@/components/money/money';
import { isServerBehind } from '@/lib/optionalRead';
import { Busy, Card, Problem, Rows, quietButton, secondaryButton } from './parts';

type Risk = crewDays.AdminCrewDayRisk;
/** An older server doesn't know this address. */
const said = (error: unknown) => (apiError(error).status === 404 ? "This page isn't ready yet. Try again in an hour." : isServerBehind(error) ? (error as Error).message : apiError(error).message);
const some = (n: number, one: string) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;

/** From staff's page to the preview. */
export default function RiskLink() {
  return <Link href="/app/admin/crew-days/risk" className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface p-4 hover:bg-app-hover"><span className="min-w-0 flex-1"><span className="block font-semibold leading-6 text-app-text">Risk preview</span><span className="block text-sm leading-5 text-app-text-secondary">What could be lost, and what a model would set aside. It changes nothing.</span></span><ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden /></Link>;
}

/** One of the three numbers. One nobody can tell is left to the server's sentence, which says so: never $0. */
function Figure({ title, cents, text, note }: { title: string; cents: number | null; text: string; note?: string | null }) {
  return (
    <section className="rounded-2xl border border-app-border bg-app-surface p-4">
      <h2 className="text-sm font-semibold leading-5 text-app-text-secondary">{title}</h2>
      {cents === null ? <p className="mt-1 text-base font-bold leading-6 text-app-text">{text}</p> : <><p className="mt-1 text-2xl font-bold tabular-nums leading-8 text-app-text">{formatCents(cents)}</p>
        <p className="mt-1.5 text-sm leading-5 text-app-text-strong">{text}</p></>}
      {note && <p className="mt-1.5 text-sm leading-5 text-app-text-secondary">{note}</p>}
    </section>
  );
}

function Preview({ all, names }: { all: Risk; names: Map<string, string> }) {
  const cases = all.cases, late = all.late_claims, back = all.recovery, aside = all.set_aside;
  // A server without a name for a crew still has it apart from the others.
  const crewOf = (crew: string | null) => (crew === null ? "Crew can't be told" : names.get(crew) ?? `Crew ${crew.slice(0, 8)}`);
  const unnamed = all.crews.some((one) => one.crew === null);
  const asideNote = aside.floor_cents > 0 && aside.cents === aside.floor_cents ? 'This is the floor, the least it ever sets aside.'
    : aside.in_full && aside.cents < all.at_risk.cents ? "What is lost already isn't set aside again." : null;
  return (
    <>
      <div className="grid gap-3 md:grid-cols-3">
        <Figure title="At risk now" cents={all.at_risk.cents} text={all.at_risk.text} />
        <Figure title="Expected loss" cents={all.expected_loss.cents} text={all.expected_loss.text} />
        <Figure title="A model would set aside" cents={aside.cents} text={aside.text} note={asideNote} />
      </div>
      <p className="text-sm leading-5 text-app-text-secondary">Three different questions. They aren&apos;t added up or taken from each other.</p>
      {all.gaps.length > 0 && <Card title="What isn't known"><ul className="list-disc space-y-1.5 pl-5 text-sm leading-5 text-app-text-strong">{all.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul></Card>}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:items-start">
        <div className="space-y-5">
          <Card title="What the numbers are made of">
            <Rows rows={[
              { label: `Open cases, ${some(cases.charges, 'charge')}`, value: formatCents(cases.cents), wide: true },
              { label: 'Late claims still to come on the rest', value: late.cents === null ? 'Not known' : formatCents(late.cents), wide: true },
              { label: `Share of the money taken that was lost, over ${some(late.finished, 'finished charge')}`, value: late.rate_pct === null ? 'Not known' : `${late.rate_pct}%`, wide: true },
              { label: 'The floor: never less is set aside', value: formatCents(aside.floor_cents), wide: true },
            ]} />
          </Card>
          <Card title="Money that had to come back from a crew">
            {back.times === 0 ? <p className="text-sm leading-5 text-app-text-secondary">No money has had to come back from a crew yet.</p> : (
              <Rows rows={[
                { label: 'Asked back', value: formatCents(back.asked_cents), wide: true },
                { label: 'Came back', value: `${formatCents(back.back_cents)}${back.back_pct === null ? '' : `, ${back.back_pct}%`}`, wide: true },
                { label: 'Times', value: back.times.toLocaleString('en-US'), wide: true },
                { label: 'Median days, where all of it came back', value: back.median_days === null ? 'Not known' : back.median_days.toLocaleString('en-US'), wide: true },
              ]} />
            )}
          </Card>
        </div>
        <div className="space-y-5">
          <Card title="If something goes wrong">
            {all.at_risk.charges === 0 ? <p className="text-sm leading-5 text-app-text-secondary">Nothing counts now.</p> : (
              <>
                <ul className="divide-y divide-app-border-subtle">{all.scenarios.map((one) => (
                  <li key={one.key} className="py-3 first:pt-0 last:pb-0"><p className="text-base font-bold tabular-nums leading-6 text-app-text">{formatCents(one.cents)}</p><p className="mt-0.5 text-sm leading-5 text-app-text-strong">{one.text}</p></li>
                ))}</ul>
                <p className="mt-3 text-sm leading-5 text-app-text-secondary">{unnamed && "Where a crew fails, charges whose crew can't be told count as that crew's too. "}The amount to set aside isn&apos;t sized for the last one.</p>
              </>
            )}
          </Card>
          <Card title="By crew">
            {all.crews.length === 0 ? <p className="text-sm leading-5 text-app-text-secondary">Nothing counts now.</p> : (
              <ul className="divide-y divide-app-border-subtle">{all.crews.map((one) => (
                <li key={one.crew ?? 'unknown'} className="py-3 first:pt-0 last:pb-0">
                  <p className="break-words text-[0.9375rem] font-semibold leading-6 text-app-text">{crewOf(one.crew)}</p>
                  {/* No count where nobody can tell the crew: the server counts the rest of a long list as one line there. */}
                  <p className="text-sm leading-5 text-app-text-strong">{one.crew !== null && `${some(one.charges, 'charge')}, `}{formatCents(one.at_risk_cents)} at risk, {one.share_pct}% of all of it</p>
                  <p className="text-sm leading-5 text-app-text-secondary">{one.crew === null ? "This can hold the rest of a long list. The crews' own lines then leave their part of it out." : `If this crew fails, up to ${formatCents(one.fails_cents)} could be lost.`}</p>
                </li>
              ))}</ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}

/** A preview for staff alone. Every number and sentence is the server's: the page only reads, and nothing it shows decides anything. */
export function RiskPage() {
  const [all, setAll] = useState<Risk | null>(null);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(true);
  const read = useCallback(async () => {
    setBusy(true);
    // The names stand in another read of staff's. Without them the page still says everything, crew by crew.
    const [risk, exposure] = await Promise.allSettled([crewDays.adminRisk(), crewDays.adminExposure()]);
    if (exposure.status === 'fulfilled') setNames(new Map((exposure.value.businesses ?? []).flatMap((one) => (one.name ? [[one.business_user_id, one.name] as [string, string]] : []))));
    if (risk.status === 'fulfilled') { setAll(risk.value); setProblem(''); } else { setAll(null); setProblem(said(risk.reason)); }
    setBusy(false);
  }, []);
  useEffect(() => { void read(); }, [read]);
  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-4">
      <div><Link href="/app/admin/crew-days" className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Street days</Link>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-app-text">Risk preview</h1>
        <p className="mt-1 text-sm leading-5 text-app-text-secondary">For staff only: never say these numbers to a crew or a home. It only watches: nothing here changes what a customer sees, an offer, a price, a reservation, a message or any money.</p></div>
      {problem && <><Problem>{problem}</Problem><button type="button" className={`${secondaryButton} !w-auto`} disabled={busy} onClick={() => void read()}><Busy on={busy}>Try again</Busy></button></>}
      {busy && !all && !problem && <p role="status" className="text-sm text-app-text-secondary">Working it out…</p>}
      {all && <><p className="rounded-xl bg-app-info-bg px-4 py-3 text-sm leading-5 text-app-text">{all.text}</p><Preview all={all} names={names} /></>}
    </div>
  );
}
