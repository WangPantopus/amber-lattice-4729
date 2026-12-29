'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Download } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { apiError } from '@/components/money/money';
import { Card, Rows, StateCard, When, crewButton, quietButton, secondaryButton } from '../parts';

type Statement = crewDays.CrewDayStatement;
const MONEY = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
/** Always with its cents: these columns are compared with a bank's. */
const dollars = (cents: number) => MONEY.format(cents / 100).replace('-', '−');

/** Every dollar of one day, by home. The amounts come from the payments themselves; nothing is added up here. */
export default function StatementPage({ businessId, dayId }: { businessId: string; dayId: string }) {
  const [now, setNow] = useState<Statement | null>(null);
  const [problem, setProblem] = useState<{ text: string; status?: number } | null>(null);
  const load = useCallback(() => crewDays.readStatement(dayId).then((r) => { setNow(r.statement); setProblem(null); }).catch((error) => setProblem({ text: apiError(error).message, status: apiError(error).status })), [dayId]);
  useEffect(() => { void load(); const back = () => { if (document.visibilityState === 'visible') void load(); }; document.addEventListener('visibilitychange', back); return () => document.removeEventListener('visibilitychange', back); }, [load]);
  const dayHref = `/app/businesses/${businessId}/crew-days/d/${dayId}`;
  const back = <Link href={dayHref} className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />The day</Link>;
  if (!now) return (
    <div className="mx-auto max-w-5xl px-4 py-5 lg:py-8">{back}
      {!problem ? <p className="py-10 text-center text-sm text-app-text-secondary" role="status">Opening the statement…</p>
        : <div className="mt-4 max-w-xl"><StateCard heading="h1" tone="neutral" title={problem.status === 403 ? 'You can’t see money here' : 'The statement didn’t open'} body={problem.status === 403 ? 'Ask the owner if you need to.' : problem.text} />{problem.status !== 403 && <button type="button" className={`${secondaryButton} mt-3 !w-auto`} onClick={() => { setProblem(null); void load(); }}>Try again</button>}</div>}</div>
  );
  const { state, lines, tax, delayed, open, homes } = now;
  const nobodyPaid = state.key === 'estimate';
  return (
    <div className="mx-auto max-w-5xl px-4 py-5 lg:py-8">
      {back}
      <h1 className="mt-1 text-2xl font-bold leading-tight tracking-tight text-app-text">Statement</h1>
      <p className="mt-0.5 text-sm font-semibold leading-5 text-app-text-secondary">{now.title}</p>
      <div className="mt-1.5"><When>{now.visit_text}</When></div>
      {problem && <p role="alert" className="mt-3 text-sm text-app-error">{problem.text} What you see may be a little old.</p>}
      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:items-start lg:gap-10">
        <div className="space-y-5">
          <section className="rounded-2xl bg-gradient-to-br from-[#143a45] to-[#1d5c4f] p-5 text-white">
            <h2 className="text-sm font-semibold text-white/85">{state.title}</h2>
            <p className="mt-0.5 text-[2.25rem] font-bold leading-none tabular-nums tracking-tight">{dollars(state.amount_cents)}</p>
            <p className="mt-2 text-sm leading-5 text-white/85">{state.text}</p>
          </section>
          {delayed && <StateCard tone="warn" title={delayed.text}><div className="flex flex-wrap gap-2">{delayed.homes.map((id) => <Link key={id} href={`${dayHref}?home=${id}`} className={`${secondaryButton} !w-auto`}>Open {homes.find((home) => home.id === id)?.label ?? 'the home'}</Link>)}</div></StateCard>}
          <Card title="Every dollar">
            <Rows rows={lines.map((line) => ({ label: line.label, value: dollars(line.amount_cents), strong: line.key === 'net' }))} />
            {tax && <p className="mt-3 text-[0.8125rem] leading-5 text-app-text-secondary">{tax.text}</p>}
            {open && <p className="mt-2 text-[0.8125rem] leading-5 text-app-text-secondary">{open.text}</p>}
          </Card>
        </div>
        <div className="space-y-5">
          <Card title="By home"><ul className="divide-y divide-app-border-subtle">{homes.map((home) => (
            <li key={home.id} className="py-3 first:pt-0 last:pb-0">
              <div className="flex items-baseline justify-between gap-4"><Link href={`${dayHref}?home=${home.id}`} className="font-semibold text-app-text underline-offset-2 hover:underline">{home.label}</Link><span className="text-sm text-app-text-secondary">{home.state}</span></div>
              {home.net_cents !== null && home.paid_cents !== null && <Rows rows={[{ label: home.counted ? 'They paid' : 'They pay', value: dollars(home.paid_cents) }, ...(home.refunded_cents ? [{ label: 'Went back', value: dollars(-home.refunded_cents) }] : []), ...(home.fee_cents ? [{ label: 'Pantopus fee', value: dollars(-home.fee_cents) }] : []), ...(home.card_fee_cents ? [{ label: 'Card fee', value: dollars(-home.card_fee_cents) }] : []), { label: home.final ? 'You get' : "You'd get", value: dollars(home.net_cents), strong: true }]} />}
              <p className="mt-1 text-[0.8125rem] leading-5 text-app-text-secondary">{[home.basis_text, home.payout.text].filter(Boolean).join('. ')}.</p>
            </li>))}</ul></Card>
          <div className="space-y-2.5">
            {homes.length > 0 && <a href={crewDays.statementCsvPath(dayId)} download className={nobodyPaid ? secondaryButton : crewButton}><Download className="h-4 w-4" aria-hidden />Download as a spreadsheet</a>}
            <Link href={`${businessTabHref(businessId, 'money')}&section=payouts`} className={`${quietButton} -ml-3`}>Fees and payouts</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
