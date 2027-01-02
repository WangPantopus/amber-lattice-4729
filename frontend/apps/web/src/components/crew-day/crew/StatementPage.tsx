'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Download } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { apiError } from '@/components/money/money';
import { isServerBehind } from '@/lib/optionalRead';
import { NotMine } from '../lostTap';
import { useShown } from '../newest';
import { Busy, Card, Rows, StateCard, TAX_WITHHELD, When, besideRound, crewButton, quietButton, secondaryButton } from '../parts';
import { CLOSED, ReloadButton, closedText } from './closedPage';
import { useCrewAccess } from './useCrewAccess';

type Statement = crewDays.CrewDayStatement;
type Home = crewDays.CrewDayStatementHome;
const MONEY = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
/** Always with its cents: these columns are compared with a bank's. */
const dollars = (cents: number) => MONEY.format(cents / 100).replace('-', '−');

/** One home's amounts, as they come. What waits for a case or a bank isn't "You get": it can still go back. */
function HomeRows({ home }: { home: Home }) {
  if (home.working || home.net_cents === null || home.paid_cents === null) return null;
  const net = ['paused', 'disputed'].includes(home.payout.key) ? 'Waits' : home.final ? 'You get' : "You'd get";
  return (
    <Rows rows={[
      { label: home.counted ? 'They paid' : 'They pay', value: dollars(home.paid_cents) },
      ...(home.refunded_cents ? [{ label: 'Went back', value: dollars(-home.refunded_cents) }] : []),
      ...(home.fee_cents ? [{ label: 'Pantopus fee', value: dollars(-home.fee_cents) }] : []),
      ...(home.card_fee_cents ? [{ label: 'Card fee', value: dollars(-home.card_fee_cents) }] : []),
      ...(home.tax_withheld_cents && home.tax_withheld_cents > 0 ? [{ label: TAX_WITHHELD, value: dollars(-home.tax_withheld_cents) }] : []),
      { label: <>{net}{home.basis_text && <span className="block text-[0.8125rem] font-normal leading-5">{home.basis_text}</span>}</>, value: dollars(home.net_cents), strong: true, wide: true },
    ]} />
  );
}

/** Every dollar of one day, by home. The amounts come from the payments themselves; nothing is added up here. */
export default function StatementPage({ businessId, dayId }: { businessId: string; dayId: string }) {
  const [now, setNow, begin] = useShown<Statement | null>(null);
  const [problem, setProblem] = useState<{ text: string; status?: number } | null>(null);
  const [again, setAgain] = useState(false);
  // Refused, out of the business, or somebody else signed in: what was open goes, and only opening the page again starts over.
  const [closed, setClosed] = useState(false);
  const denied = useCallback(() => { setClosed(true); setNow(null); setProblem({ text: CLOSED }); }, [setNow]);
  const { ask, current } = useCrewAccess(denied);
  const load = useCallback(() => { const turn = begin(); return ask(() => crewDays.readStatement(dayId), isServerBehind).then((r) => { if (turn.show(r.statement)) setProblem(null); }).catch((error) => {
    if (error instanceof NotMine || (current() && !turn.wanted())) return;
    const { message, status } = apiError(error);
    setProblem({ text: isServerBehind(error) ? (error as Error).message : message, status });
  }); }, [dayId, begin, ask, current]);
  useEffect(() => { void load(); const back = () => { if (document.visibilityState === 'visible') void load(); }; document.addEventListener('visibilitychange', back); return () => document.removeEventListener('visibilitychange', back); }, [load]);
  const dayHref = `/app/businesses/${businessId}/crew-days/d/${dayId}`;
  const page = `mx-auto max-w-5xl px-4 py-5 lg:py-8 ${besideRound}`;
  const back = <Link href={dayHref} className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />The day</Link>;
  if (closed || !now) {
    const refused = problem?.status === 403;
    return (
      <div className={page}>{back}
        {!problem ? <p className="py-10 text-center text-sm text-app-text-secondary" role="status">Opening the statement…</p> : (
          <div className="mt-4 max-w-xl">
            <div role="alert"><StateCard heading="h1" tone="neutral" title={refused ? "You can't see money here" : "The statement didn't open"} body={refused ? 'Ask the owner if you need to.' : closed ? closedText(problem.text) : problem.text} /></div>
            {closed && <ReloadButton className="mt-3 !w-auto" />}
            {!refused && !closed && <button type="button" className={`${secondaryButton} mt-3 !w-auto`} disabled={again} onClick={() => { setAgain(true); void load().finally(() => setAgain(false)); }}><Busy on={again}>Try again</Busy></button>}
          </div>)}
      </div>
    );
  }
  const { state, lines, tax, delayed, open, homes } = now;
  // Somebody who may see only the money opens no home from here.
  const opens = now.homes_open !== false;
  // No home's share is known: the sums are 0 and mean nothing, and `state` says the sentence.
  const unknown = now.working?.all === true;
  const openText = open && (unknown && state.text === now.working?.text ? open.text.replace(now.working.text, '').trim() : open.text);
  return (
    <div className={page}>
      {back}
      <h1 className="mt-1 text-2xl font-bold leading-tight tracking-tight text-app-text">Statement</h1>
      <p className="mt-0.5 text-sm font-semibold leading-5 text-app-text-secondary">{now.title}</p>
      <div className="mt-1.5"><When>{now.visit_text}</When></div>
      {problem && <p role="alert" className="mt-3 text-sm text-app-error">{problem.text} What you see may be a little old.</p>}
      {homes.length === 0 ? <div className="mt-5 max-w-xl"><StateCard tone="neutral" title="No homes to show for this day" body="Once a home reserves, its amounts are here." /></div> : (
        <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:items-start lg:gap-10">
          <div className="space-y-5">
            <section className="rounded-2xl bg-gradient-to-br from-[#143a45] to-[#1d5c4f] p-5 text-white">
              <h2 className="text-sm font-semibold text-white/85">{state.title}</h2>
              {!unknown && <p className="mt-0.5 text-[2.25rem] font-bold leading-none tabular-nums tracking-tight">{dollars(state.amount_cents)}</p>}
              <p className="mt-2 text-sm leading-5 text-white/85">{state.text}</p>
              {now.payout_note && <p className="mt-2 text-sm font-medium leading-5 text-white">{now.payout_note}</p>}
            </section>
            {delayed && <StateCard tone="warn" title={delayed.text}>{opens && delayed.homes?.length ? <div className="flex flex-wrap gap-2">{delayed.homes.map((id) => <Link key={id} href={`${dayHref}?home=${id}`} className={`${secondaryButton} !w-auto`}>Open {homes.find((home) => home.id === id)?.label ?? 'the home'}</Link>)}</div> : null}</StateCard>}
            {unknown ? openText && <p className="px-1 text-sm leading-5 text-app-text-strong">{openText}</p> : <Card title="Every dollar">
              <Rows rows={lines.map((line) => ({ label: line.label, value: dollars(line.amount_cents), strong: line.key === 'net' }))} />
              {tax && <p className="mt-3 text-[0.8125rem] leading-5 text-app-text-secondary">{tax.text}</p>}
              {open && <p className="mt-2 text-[0.8125rem] leading-5 text-app-text-secondary">{openText}</p>}
            </Card>}
          </div>
          <div className="space-y-5">
            <Card title="By home"><ul className="divide-y divide-app-border-subtle">{homes.map((home, i) => (
              <li key={home.id ?? `${home.label}-${i}`} className="py-3 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between gap-4">{opens && home.id ? <Link href={`${dayHref}?home=${home.id}`} className="inline-flex min-h-11 items-center font-semibold text-app-business hover:underline">{home.label}</Link> : <span className="inline-flex min-h-11 items-center font-semibold text-app-text">{home.label}</span>}<span className="text-sm text-app-text-secondary">{home.state}</span></div>
                {home.moved_text && home.moved_text !== home.state && <p className="text-sm leading-5 text-app-text-strong">{home.moved_text}</p>}
                <HomeRows home={home} />
                {/* While it is worked out, its payout says the same words as its state. */}
                {!home.working && <p className="mt-1 text-[0.8125rem] leading-5 text-app-text-secondary">Payout: {home.payout.text}</p>}
              </li>))}</ul></Card>
            <div className="space-y-2.5">
              <a href={crewDays.statementCsvPath(dayId)} download className={state.key === 'estimate' ? secondaryButton : crewButton}><Download className="h-4 w-4" aria-hidden />Download as a spreadsheet</a>
              <Link href={`/app/businesses/${businessId}/crew-days/results?day=${dayId}`} className={secondaryButton}>What&apos;s left after your costs</Link>
              <Link href={`${businessTabHref(businessId, 'money')}&section=payouts`} className={`${quietButton} -ml-3`}>Fees and payouts</Link>
            </div>
          </div>
        </div>)}
    </div>
  );
}
