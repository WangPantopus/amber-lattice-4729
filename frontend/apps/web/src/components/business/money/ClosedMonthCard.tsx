'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { businessMoney } from '@pantopus/api';
import { apiError, formatCents } from '@/components/money/money';

const payments = (n: number) => `${n} ${n === 1 ? 'payment' : 'payments'}`;

/**
 * A month that is over, by product and location. Asked for with a button, never on its own: the first answer is the only one
 * the month can have, and the server shows nothing once something in the month has changed.
 */
export default function ClosedMonthCard({ businessId, month }: { businessId: string; month: string }) {
  const [asked, setAsked] = useState(false);
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ['business-closed-month', businessId, month],
    queryFn: () => businessMoney.getClosedMonth(businessId, month),
    enabled: asked,
    retry: false,
  });
  const report = data?.report;
  const button = 'mt-3 rounded-lg border border-app-border px-3 py-2 text-sm font-medium text-app-text hover:bg-app-hover disabled:opacity-60';

  return (
    <section className="rounded-2xl border border-app-border bg-app-surface p-5" data-testid="statement-closed-month">
      <h3 className="text-lg font-semibold text-app-text">Compare what you sold</h3>
      <p className="mt-1 text-sm text-app-text-secondary">
        This month is over. See it by product and location. If a payment or a booking of this month changes after you look, we can’t show it again.
      </p>
      {!asked && <button type="button" onClick={() => setAsked(true)} className={button}>Show the comparison</button>}
      {asked && isFetching && <p role="status" className="mt-3 text-sm text-app-text-secondary">Loading the comparison…</p>}
      {asked && !isFetching && error && (
        <div role="alert" className="mt-3 text-sm text-red-600">
          <p>{apiError(error).message}</p>
          <button type="button" onClick={() => refetch()} className={button}>Try again</button>
        </div>
      )}
      {!isFetching && !error && data && !report && (
        <p role="status" className="mt-3 text-sm text-app-text">
          We can’t show a comparison for this month. To protect your customers, every group needs at least {data.min_distinct_customers} different customers with an account, and nothing in the month may have changed since the first look.
        </p>
      )}
      {!isFetching && !error && report && (
        <div className="mt-4 space-y-4 text-sm">
          <div className="flex justify-between gap-3 border-b border-app-border pb-3 font-semibold text-app-text">
            <span>All payments through Pantopus<span className="block text-xs font-normal text-app-text-secondary">{payments(report.payments)} · after refunds and fees</span></span>
            <span className="tabular-nums">{formatCents(report.after_refunds_and_fees_cents)}</span>
          </div>
          {report.by_location.map((place, i) => (
            <div key={i}>
              <div className="flex justify-between gap-3 font-medium text-app-text">
                <span className="min-w-0 break-words">{place.name}</span>
                <span className="tabular-nums">{formatCents(place.after_refunds_and_fees_cents)}</span>
              </div>
              <ul className="mt-1 divide-y divide-app-border-subtle">
                {place.by_product.map((one) => (
                  <li key={one.label} className="flex justify-between gap-3 py-2">
                    <span className="min-w-0 text-app-text">{one.label}<span className="block text-xs text-app-text-secondary">{payments(one.payments)}</span></span>
                    <span className="tabular-nums">{formatCents(one.after_refunds_and_fees_cents)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div className="border-t border-app-border pt-3 text-app-text-secondary">
            <p>{report.visits} booked {report.visits === 1 ? 'visit' : 'visits'}{report.visits_by_status.length > 0 ? `: ${report.visits_by_status.map((s) => `${s.visits} ${s.label.toLowerCase()}`).join(', ')}` : ''}.</p>
            <p>{report.confirmed_requests} confirmed {report.confirmed_requests === 1 ? 'job' : 'jobs'} from customer requests.</p>
            <p className="mt-1 text-xs">One visit can have two payments, such as a deposit and a final bill. Money paid at your counter is not here.</p>
          </div>
        </div>
      )}
    </section>
  );
}
