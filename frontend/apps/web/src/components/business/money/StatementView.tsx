'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download, UserPlus } from 'lucide-react';
import { businessMoney } from '@pantopus/api';
import ClosedMonthCard from './ClosedMonthCard';
import { RecordedByYou, SalesByLocation } from './StatementGroups';
import { apiError, formatCents } from '@/components/money/money';

function monthOf(date: Date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}
function shiftMonth(month: string, by: number) {
  const [y, m] = month.split('-').map(Number);
  return monthOf(new Date(Date.UTC(y, m - 1 + by, 1)));
}
function monthName(month: string, withYear = true) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'long', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' });
}
/** "+ $9.80"; after a later refund it can be "− $0.67". */
const signedCents = (cents: number) => `${cents < 0 ? '−' : '+'} ${formatCents(Math.abs(cents))}`;

function shortDay(day: string) {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** An amount that can be below zero: "− $12.00". */
const signed = (cents: number) => (cents < 0 ? `− ${formatCents(-cents)}` : formatCents(cents));

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl border border-app-border bg-app-surface p-5">
      <p className="text-xs font-semibold uppercase tracking-wide text-app-text-secondary">{label}</p>
      <p className="mt-2 text-2xl font-bold tabular-nums text-app-text sm:text-3xl">{value}</p>
      {sub && <p className="mt-1 text-sm text-app-text-secondary">{sub}</p>}
    </div>
  );
}

/**
 * The month (board M1): who Pantopus brought and what it kept, the totals, what was sold by who brought the customer,
 * new customers from Pantopus, and how it adds up to what was paid out and what is on its way. Every figure is the
 * server's; the server checks the sum before answering.
 */
export default function StatementView({ businessId }: { businessId: string }) {
  // The month it is now is the server's, on the business's own clock: late on the 31st it is already next month in UTC.
  const [chosen, setMonth] = useState<string | null>(null);
  const current = useQuery({
    queryKey: ['business-statement', businessId, 'current'],
    queryFn: () => businessMoney.getStatement(businessId),
    retry: false,
  });
  const thisMonth = current.data?.month ?? monthOf(new Date());
  const month = chosen ?? thisMonth;
  const picked = useQuery({
    queryKey: ['business-statement', businessId, month],
    queryFn: () => businessMoney.getStatement(businessId, month),
    enabled: month !== thisMonth,
    retry: false,
  });
  const { data, error, isLoading } = month === thisMonth ? current : picked;

  if (isLoading) return <p className="text-sm text-app-text-secondary">Loading the statement…</p>;
  if (error || !data) return <p role="alert" className="text-sm text-red-600">{apiError(error).message}</p>;
  const t = data.totals;
  const h = data.headline;
  const perCustomer = h.pantopus_fee_per_customer_cents
    ?? (h.pantopus_customers ? Math.round(h.pantopus_fee_cents / h.pantopus_customers) : 0);
  const paidOut = data.payouts.filter((p) => p.to === 'payout_account');
  // One line a day ("Dec 3 $1,421.80"), however many transfers went that day.
  const payoutDays = [...paidOut.reduce((days, p) => days.set(p.sent_on, (days.get(p.sent_on) || 0) + p.cents), new Map<string, number>())];
  const ownerWallet = data.payouts.filter((p) => p.to === 'owner_wallet');
  const mail = data.marketing_spend;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-app-text-secondary">Statement</p>
          <h2 className="text-2xl font-bold text-app-text">{monthName(data.month)}</h2>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => setMonth(shiftMonth(month, -1))} className="flex items-center gap-1 rounded-lg border border-app-border px-3 py-2 text-sm font-medium text-app-text hover:bg-app-hover">
            <ChevronLeft className="h-4 w-4" /> {monthName(shiftMonth(month, -1), false)}
          </button>
          {month < thisMonth && (
            <button type="button" onClick={() => setMonth(shiftMonth(month, 1))} className="flex items-center gap-1 rounded-lg border border-app-border px-3 py-2 text-sm font-medium text-app-text hover:bg-app-hover">
              {monthName(shiftMonth(month, 1), false)} <ChevronRight className="h-4 w-4" />
            </button>
          )}
          <a href={businessMoney.statementCsvPath(businessId, data.month)} download className="flex items-center gap-1 rounded-lg border border-app-border px-3 py-2 text-sm font-medium text-app-text hover:bg-app-hover">
            <Download className="h-4 w-4" /> Download
          </a>
        </div>
      </div>

      <div className="flex gap-3 rounded-2xl bg-blue-50 p-4 dark:bg-blue-950/30">
        <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-blue-600"><UserPlus className="h-5 w-5 text-white" aria-hidden /></span>
        <div>
          <p className="font-semibold text-app-text">
            Pantopus brought you {h.pantopus_customers} {h.pantopus_customers === 1 ? 'customer' : 'customers'} this month, {h.pantopus_new} of them new to you.
          </p>
          <p className="text-sm text-app-text-secondary">
            Pantopus kept {formatCents(h.pantopus_fee_cents)} on their sales{h.pantopus_customers ? `, or ${formatCents(perCustomer)} a customer` : ''}.
            It kept {formatCents(h.own_fee_cents)} on sales to customers you brought yourself.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Sales" value={String(t.sales)} sub={`to ${t.customers} ${t.customers === 1 ? 'customer' : 'customers'}`} />
        <Tile label="Paid by customers" value={formatCents(t.paid_cents)} sub={t.refunded_cents ? `${formatCents(t.refunded_cents)} of it refunded` : undefined} />
        <Tile label="Pantopus kept" value={formatCents(t.pantopus_fee_cents)} sub={t.card_fee_cents ? `plus ${formatCents(t.card_fee_cents)} in card fees` : undefined} />
        <Tile label="Paid out to you" value={formatCents(t.paid_out_cents)} sub={`${formatCents(t.waiting_cents)} more is on its way`} />
      </div>

      <div className="overflow-x-auto rounded-2xl border border-app-border bg-app-surface p-5">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-app-border text-left text-xs uppercase tracking-wide text-app-text-secondary">
              <th className="pb-3 font-semibold">What you sold</th><th className="pb-3 font-semibold">Who brought the customer</th>
              <th className="pb-3 text-right font-semibold">Sales</th><th className="pb-3 text-right font-semibold">Paid</th>
              <th className="pb-3 text-right font-semibold">Rate</th><th className="pb-3 text-right font-semibold">Pantopus kept</th>
              <th className="pb-3 text-right font-semibold">Card fees</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-app-border-subtle">
            {data.by_channel.map((c) => (
              <tr key={`${c.feature}-${c.brought_by}-${c.rate_pct}`}>
                <td className="py-3 font-medium text-app-text">{c.label}</td>
                <td className="py-3">
                  <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${c.brought_by === 'pantopus' ? 'bg-blue-50 text-blue-700' : 'bg-app-surface-sunken text-app-text-secondary'}`}>
                    {c.brought_by === 'pantopus' ? 'Pantopus' : 'You'}
                  </span>
                </td>
                <td className="py-3 text-right tabular-nums">{c.sales}</td>
                <td className="py-3 text-right tabular-nums">{formatCents(c.net_paid_cents)}</td>
                <td className="py-3 text-right tabular-nums">{c.rate_pct === null ? '—' : `${c.rate_pct}%`}</td>
                <td className="py-3 text-right tabular-nums">{formatCents(c.pantopus_fee_cents)}</td>
                <td className="py-3 text-right tabular-nums">{c.card_fee_cents ? formatCents(c.card_fee_cents) : c.card_fee_included ? 'included' : formatCents(0)}</td>
              </tr>
            ))}
            {data.by_channel.length === 0 && <tr><td colSpan={7} className="py-6 text-center text-app-text-secondary">{data.recorded_by_you ? 'No payments through Pantopus this month.' : 'No sales this month.'}</td></tr>}
          </tbody>
        </table>
        {t.refunded_cents > 0 && <p className="mt-4 text-sm text-app-text-secondary">Paid and kept are after refunds.</p>}
        {data.gift_card_orders && data.gift_card_orders.orders > 0 && (
          <p className="mt-4 text-sm text-app-text-secondary" data-testid="statement-gift-cards">
            Gift cards also paid {formatCents(data.gift_card_orders.paid_cents)} on {data.gift_card_orders.orders} {data.gift_card_orders.orders === 1 ? 'order' : 'orders'}. It isn’t counted above: you were paid when the cards were bought.
          </p>
        )}
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
        <div className="rounded-2xl border border-app-border bg-app-surface p-5">
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-app-text-secondary">New from Pantopus</h3>
          {data.new_from_pantopus.length === 0 ? <p className="text-sm text-app-text-secondary">No new customers from Pantopus this month.</p> : (
            <table className="w-full text-sm">
              <tbody className="divide-y divide-app-border-subtle">
                {data.new_from_pantopus.map((n, i) => (
                  <tr key={i}>
                    <td className="py-2.5 font-medium text-app-text">{n.first_name}</td>
                    <td className="py-2.5 text-app-text-secondary">{n.what} · {shortDay(n.on)}</td>
                    <td className="py-2.5 text-right tabular-nums">{formatCents(n.paid_cents)}</td>
                    <td className="py-2.5 text-right tabular-nums text-app-text-secondary">{formatCents(n.fee_cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="rounded-2xl border border-app-border bg-app-surface p-5">
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-app-text-secondary">How it adds up</h3>
          <dl className="divide-y divide-app-border-subtle text-sm">
            {[
              ['Paid by customers', formatCents(t.paid_cents)],
              ['Refunded', `− ${formatCents(t.refunded_cents)}`],
              ['Pantopus kept', `− ${formatCents(t.pantopus_fee_cents)}`],
              ['Card fees', `− ${formatCents(t.card_fee_cents)}`],
              ...(t.tax_held_cents ? [['Sales tax Pantopus sends in', `− ${formatCents(t.tax_held_cents)}`]] : []),
              ...(t.fee_corrected_cents ? [['Fees corrected', signedCents(t.fee_corrected_cents)]] : []),
            ].map(([k, v]) => <div key={k} className="flex justify-between py-2.5"><dt className="text-app-text">{k}</dt><dd className="tabular-nums">{v}</dd></div>)}
            <div className="flex justify-between py-2.5 font-semibold"><dt>Yours</dt><dd className="tabular-nums">{formatCents(t.yours_cents)}</dd></div>
            <div className="py-2.5">
              <div className="flex justify-between"><dt>Paid out</dt><dd className="tabular-nums">{formatCents(t.paid_out_cents)}</dd></div>
              {payoutDays.length > 0 && <p className="text-xs text-app-text-secondary">{payoutDays.map(([day, cents]) => `${shortDay(day)} ${formatCents(cents)}`).join(' · ')}</p>}
              {ownerWallet.length > 0 && <p className="text-xs text-app-text-secondary">{formatCents(ownerWallet.reduce((n, p) => n + p.cents, 0))} went to the owner&apos;s wallet before payouts were set up</p>}
            </div>
            <div className="py-2.5">
              <div className="flex justify-between"><dt>On its way</dt><dd className="tabular-nums">{formatCents(t.waiting_cents)}</dd></div>
              <p className="text-xs text-app-text-secondary">Sent 48 hours after each sale</p>
            </div>
            {t.disputed_held_cents > 0 && (
              <div className="py-2.5">
                <div className="flex justify-between"><dt>Held in disputes</dt><dd className="tabular-nums">{formatCents(t.disputed_held_cents)}</dd></div>
                <p className="text-xs text-app-text-secondary">Held while a customer&apos;s bank reviews a dispute</p>
              </div>
            )}
            {t.tips_cents > 0 && (
              <div className="py-2.5">
                <div className="flex justify-between"><dt>Tips</dt><dd className="tabular-nums">{formatCents(t.tips_cents)}</dd></div>
                <p className="text-xs text-app-text-secondary">Card fee on tips {formatCents(t.tip_card_fee_cents)}; Pantopus takes none of a tip</p>
              </div>
            )}
            {t.tax_cents - (t.tax_held_cents ?? 0) > 0 && <div className="flex justify-between py-2.5"><dt>Sales tax you collected</dt><dd className="tabular-nums">{formatCents(t.tax_cents - (t.tax_held_cents ?? 0))}</dd></div>}
          </dl>
        </div>
      </div>

      {data.fee_corrections && data.fee_corrections.length > 0 && (
        <div className="rounded-2xl border border-app-border bg-app-surface p-5" data-testid="statement-fee-corrections">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-app-text-secondary">Fees corrected</h3>
          <p className="text-sm text-app-text-secondary">These sales were to customers of your own. The sales themselves stay as they were, in the month they were made.</p>
          <ul className="mt-2 divide-y divide-app-border-subtle text-sm">
            {data.fee_corrections.map((c) => (
              <li key={c.payment_id} className="flex justify-between gap-3 py-2.5">
                <span className="min-w-0 break-words text-app-text">{c.what} <span className="text-app-text-secondary">sold {shortDay(c.sold_on)}, corrected {shortDay(c.on)}</span></span>
                <span className="tabular-nums">{signedCents(c.cents)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {data.recorded_by_you && <RecordedByYou key={`recorded-${data.month}`} recorded={data.recorded_by_you} />}
      {data.by_location && data.by_location.length > 0 && <SalesByLocation rows={data.by_location} />}
      {data.closed_month_report && <ClosedMonthCard key={`closed-${data.month}`} businessId={businessId} month={data.month} />}

      {mail && mail.campaigns.length > 0 && (
        <div className="rounded-2xl border border-app-border bg-app-surface p-5" data-testid="statement-mail">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-app-text-secondary">Mail campaigns</h3>
          <p className="mb-3 mt-1 text-sm text-app-text-secondary">What you paid Pantopus to send mail. Not part of the totals above.</p>
          <dl className="divide-y divide-app-border-subtle text-sm">
            {mail.campaigns.map((c) => (
              <div key={c.campaign_id} className="py-2.5">
                <div className="flex justify-between gap-3"><dt className="min-w-0 break-words font-medium text-app-text">{c.name}</dt><dd className="tabular-nums">{signed(c.net_cents)}</dd></div>
                <p className="text-xs text-app-text-secondary">{[
                  c.paid_cents ? `${formatCents(c.paid_cents)} paid` : null,
                  c.refunded_cents ? `${formatCents(c.refunded_cents)} unspent, sent back` : null,
                  c.disputed_cents > 0 ? `${formatCents(c.disputed_cents)} taken back by your bank` : null,
                  c.disputed_cents < 0 ? `${formatCents(-c.disputed_cents)} of a dispute returned` : null,
                  c.reads ? `${c.reads} ${c.reads === 1 ? 'read' : 'reads'} used ${formatCents(c.used_cents)}` : null,
                ].filter(Boolean).join(' · ')}</p>
              </div>
            ))}
            {mail.campaigns.length > 1 && <div className="flex justify-between py-2.5"><dt className="text-app-text">All campaigns</dt><dd className="tabular-nums">{signed(mail.net_cents)}</dd></div>}
            {data.net_after_marketing_cents !== undefined && <div className="flex justify-between py-2.5 font-semibold"><dt>Yours, less mail campaigns</dt><dd className="tabular-nums">{signed(data.net_after_marketing_cents)}</dd></div>}
          </dl>
        </div>
      )}
      <p className="text-xs text-app-text-muted">A sale counts in the month it was paid. You see customers&apos; first names only.</p>
    </div>
  );
}
