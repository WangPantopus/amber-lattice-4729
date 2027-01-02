'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Clock, MapPin, Plus, Search, Share2, Users, type LucideIcon } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { apiError } from '@/components/money/money';
import { isServerBehind } from '@/lib/optionalRead';
import { NotMine } from '../lostTap';
import { useShown } from '../newest';
import { Busy, Chip, StateCard, besideRound, crewButton, quietButton, secondaryButton } from '../parts';
import { CLOSED, ReloadButton, closedText } from './closedPage';
import { useCrewAccess } from './useCrewAccess';

/** Each step stands on the page that has it: nothing is sent from here. One this page doesn't know is left out. */
const STEPS: Record<string, { icon: LucideIcon; to: string }> = { share: { icon: Share2, to: '?open=share' }, invite: { icon: Users, to: '?open=past' }, add_place: { icon: Plus, to: '/edit' }, be_found: { icon: Search, to: '/edit' } };

function GrowDay({ businessId, day }: { businessId: string; day: crewDays.CrewDayGrowDay }) {
  const at = `/app/businesses/${businessId}/crew-days/d/${day.id}`;
  const steps = day.actions.filter((action) => STEPS[action.key]);
  const more = day.one_more;
  return (
    <section className="rounded-2xl border border-app-border bg-app-surface p-4 sm:p-5" aria-labelledby={`grow-${day.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1"><h2 id={`grow-${day.id}`} className="min-w-0 text-lg font-bold leading-6 text-app-text"><Link href={at} className="hover:underline">{day.title}</Link></h2><Chip tone={day.places_left ? 'info' : 'neutral'}>{day.places_text}</Chip></div>
      <p id={`grow-${day.id}-date`} className="text-sm leading-5 text-app-text-secondary">{day.date_text}, {day.window_text}</p>
      {(day.free_text || day.fits_text) && <p className="mt-3 flex items-start gap-2 text-sm leading-5 text-app-text-strong"><Clock className="mt-0.5 h-4 w-4 flex-none text-app-text-muted" aria-hidden /><span>{[day.free_text ? `${day.free_text}.` : null, day.fits_text].filter(Boolean).join(' ')}</span></p>}
      {day.interest_text && <p className="mt-2 flex items-start gap-2 text-sm font-medium leading-5 text-app-text"><MapPin className="mt-0.5 h-4 w-4 flex-none text-app-business" aria-hidden />{day.interest_text}</p>}
      {more && (
        <div className="mt-3 rounded-xl bg-app-business-bg p-3">
          <p className="text-[0.9375rem] font-semibold leading-6 text-app-text">{more.text}</p>
          {more.rests_on.text && <p className="mt-1 text-[0.8125rem] leading-5 text-app-text-strong">{more.rests_on.text}{more.counted.length > 0 && ` ${more.counted.join('. ')}.`}</p>}
          <ul className="mt-1 space-y-1">{more.assumes.map((one) => <li key={one} className="text-[0.8125rem] leading-5 text-app-text-strong">{one}</li>)}</ul>
        </div>
      )}
      {steps.length > 0 && <ul className="mt-4 space-y-3">{steps.map((step, i) => { const { icon: Icon, to } = STEPS[step.key]; return (
        <li key={step.key}><Link href={`${at}${to}`} aria-describedby={`grow-${day.id} grow-${day.id}-date`} className={i === 0 ? crewButton : secondaryButton}><Icon className="h-4 w-4 flex-none" aria-hidden />{step.label}</Link>{step.text && <p className="mt-1 text-[0.8125rem] leading-5 text-app-text-secondary">{step.text}</p>}</li>); })}</ul>}
    </section>
  );
}

/** Grow my Crew Day: for each coming day, what is free, whether homes nearby want this work, what one more would leave, and what the crew can do by hand. */
export default function GrowPage({ businessId }: { businessId: string }) {
  const [page, setPage, begin] = useShown<crewDays.CrewDayGrow | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  // Out of the business, or somebody else signed in: what was open goes, and only opening the page again starts over.
  const [closed, setClosed] = useState(false);
  const denied = useCallback(() => { setClosed(true); setPage(null); setProblem(CLOSED); }, [setPage]);
  const { ask, current } = useCrewAccess(denied);
  const load = useCallback(() => { const turn = begin(); return ask(() => crewDays.readGrow(businessId), isServerBehind).then((r) => { if (turn.show(r)) setProblem(''); }, (error) => { if (!(error instanceof NotMine) && (!current() || turn.wanted())) setProblem(isServerBehind(error) ? (error as Error).message : apiError(error).message); }); }, [businessId, begin, ask, current]);
  useEffect(() => {
    void load();
    const back = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [load]);
  return (
    <div className={`mx-auto max-w-5xl px-4 py-5 lg:py-8 ${besideRound}`}>
      <Link href={businessTabHref(businessId, 'crew-days')} className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Crew Days</Link>
      <h1 className="mt-1 text-2xl font-bold leading-tight tracking-tight text-app-text">Grow my Crew Day</h1>
      <p className="mt-0.5 text-sm leading-5 text-app-text-secondary">What your coming days still have room for. Nothing is sent until you send it.</p>
      <div className="mt-5 space-y-5">
        {!page && !problem && <p role="status" className="py-10 text-center text-sm text-app-text-secondary">Looking at your coming days…</p>}
        {problem && <div className="max-w-xl"><div role="alert"><StateCard tone="neutral" title={page ? "We couldn't read this again" : "This page didn't open"} body={page ? `${problem} What you see may be old.` : closed ? closedText(problem) : problem} /></div>{closed ? <ReloadButton className="mt-3 !w-auto" /> : <button type="button" className={`${secondaryButton} mt-3 !w-auto`} disabled={busy} onClick={() => { setBusy(true); void load().finally(() => setBusy(false)); }}><Busy on={busy}>Try again</Busy></button>}</div>}
        {page?.paid_routes && !page.paid_routes.open && page.paid_routes.text && <StateCard tone="neutral" title="Homes can't reserve right now" body={page.paid_routes.text} />}
        {page && (page.days.length > 0 ? <div className="grid gap-4 lg:grid-cols-2 lg:items-start">{page.days.map((day) => <GrowDay key={day.id} businessId={businessId} day={day} />)}</div>
          : <StateCard tone="neutral" title="No coming day takes homes" body={page.empty_text} />)}
        {page?.more_text && <p className="text-sm leading-5 text-app-text-secondary">{page.more_text}</p>}
      </div>
    </div>
  );
}
