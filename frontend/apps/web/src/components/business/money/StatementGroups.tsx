'use client';

import { useState } from 'react';
import type { businessMoney } from '@pantopus/api';
import { formatCents } from '@/components/money/money';

const FIRST = 10;
const shortDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Sales paid to the business directly and recorded by it: a group of its own, in none of the statement's totals. */
export function RecordedByYou({ recorded }: { recorded: NonNullable<businessMoney.Statement['recorded_by_you']> }) {
  const [all, setAll] = useState(false);
  const shown = all ? recorded.list : recorded.list.slice(0, FIRST);
  return (
    <section className="rounded-2xl border border-app-border bg-app-surface p-5" data-testid="statement-recorded">
      <h3 className="text-sm font-semibold text-app-text">{recorded.label}</h3>
      <p className="mt-1 text-sm text-app-text-secondary">
        Orders customers paid for at your counter, in cash or another way. You already have this money. Pantopus took no fee on it. It is not in the other amounts on this page or in your payouts.
      </p>
      <p className="mt-3 text-2xl font-bold tabular-nums text-app-text">{formatCents(recorded.paid_cents)}</p>
      <p className="text-sm text-app-text-secondary">
        {plural(recorded.sales, 'sale', 'sales')}{recorded.tax_cents > 0 ? `, with ${formatCents(recorded.tax_cents)} of sales tax` : ''}
      </p>
      <ul className="mt-3 divide-y divide-app-border-subtle text-sm">
        {shown.map((o) => (
          <li key={o.order_id} className="flex justify-between gap-3 py-2.5">
            <span className="min-w-0">
              <span className="block break-words font-medium text-app-text">{o.what} · {o.customer}</span>
              <span className="block break-words text-xs text-app-text-secondary">{[shortDay(o.on), o.location].filter(Boolean).join(' · ')}</span>
            </span>
            <span className="tabular-nums text-app-text">{formatCents(o.paid_cents)}</span>
          </li>
        ))}
      </ul>
      {recorded.list.length > FIRST && (
        <button type="button" onClick={() => setAll(!all)} className="mt-2 rounded-lg border border-app-border px-3 py-2 text-sm font-medium text-app-text hover:bg-app-hover">
          {all ? 'Show fewer' : `Show all ${recorded.list.length}`}
        </button>
      )}
      <p className="mt-3 text-xs text-app-text-secondary">If you gave money back at the counter, Pantopus does not know about it. If a customer paid with your counter QR code and did not write the order number, the order can be here too.</p>
    </section>
  );
}

/** The month by the location each sale's own record names. Every line adds up to the statement's total. */
export function SalesByLocation({ rows }: { rows: businessMoney.StatementLocation[] }) {
  return (
    <section data-testid="statement-locations">
      <h3 className="text-lg font-semibold text-app-text">By location</h3>
      <p className="mb-3 text-sm text-app-text-secondary">Together, the locations add up to the amounts on this page.</p>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {rows.map((row) => (
          <div key={row.location_id ?? 'none'} className="rounded-2xl border border-app-border bg-app-surface p-5">
            <h4 className="break-words font-semibold text-app-text">{row.name}{row.closed ? ' (closed)' : ''}</h4>
            {row.location_id === null && <p className="text-xs text-app-text-secondary">These sales do not say where they were made.</p>}
            <dl className="mt-2 text-sm">
              {(row.sales > 0 || (row.fee_corrected_cents ?? 0) !== 0) && ([
                ['Sales', String(row.sales)],
                ['Paid by customers', formatCents(row.paid_cents)],
                row.refunded_cents > 0 && ['Refunded', `− ${formatCents(row.refunded_cents)}`],
                ['Pantopus kept', `− ${formatCents(row.pantopus_fee_cents)}`],
                ['Card fees', `− ${formatCents(row.card_fee_cents)}`],
                (row.tax_held_cents ?? 0) > 0 && ['Sales tax Pantopus sends in', `− ${formatCents(row.tax_held_cents ?? 0)}`],
                (row.fee_corrected_cents ?? 0) !== 0 && ['Fees corrected', `${(row.fee_corrected_cents ?? 0) < 0 ? '−' : '+'} ${formatCents(Math.abs(row.fee_corrected_cents ?? 0))}`],
                ['Yours', formatCents(row.yours_cents), true],
                ['Paid out', formatCents(row.paid_out_cents)],
                ['On its way', formatCents(row.waiting_cents)],
                row.disputed_held_cents > 0 && ['Held in disputes', formatCents(row.disputed_held_cents)],
              ].filter(Boolean) as [string, string, boolean?][]).map(([label, value, strong]) => (
                <div key={label} className={`flex justify-between gap-3 py-1.5 ${strong ? 'font-semibold' : ''}`}>
                  <dt className="text-app-text">{label}</dt><dd className="tabular-nums">{value}</dd>
                </div>
              ))}
              {row.recorded_sales > 0 && (
                <div className={`flex justify-between gap-3 py-1.5 ${row.sales > 0 ? 'mt-1 border-t border-app-border-subtle pt-2.5' : ''}`}>
                  <dt className="text-app-text">Recorded by you, not paid through Pantopus</dt><dd className="tabular-nums">{formatCents(row.recorded_cents)}</dd>
                </div>
              )}
            </dl>
          </div>
        ))}
      </div>
    </section>
  );
}
