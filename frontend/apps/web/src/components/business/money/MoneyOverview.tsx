'use client';

import { useQuery } from '@tanstack/react-query';
import { QrCode } from 'lucide-react';
import { businessMoney } from '@pantopus/api';
import { apiError, formatCents } from '@/components/money/money';

const PAYOUT_WORDS: Record<string, string> = { paid_out: 'Paid out', on_its_way: 'On its way', disputed: 'Disputed', refunded: 'Refunded' };

/** The Money home: this month at a glance (from the statement), the counter QR, and the latest payments. */
export default function MoneyOverview({ businessId, hub, onOpenPayment, onCounterQr }: {
  businessId: string;
  hub: businessMoney.MoneyHub;
  onOpenPayment: (paymentId: string) => void;
  onCounterQr: () => void;
}) {
  const statement = useQuery({
    queryKey: ['business-statement', businessId, 'current'],
    queryFn: () => businessMoney.getStatement(businessId),
    enabled: hub.switches.statement,
    retry: false,
  });
  const payments = useQuery({
    queryKey: ['business-payments', businessId],
    queryFn: () => businessMoney.listPayments(businessId, { limit: 20 }),
    enabled: hub.switches.statement || hub.switches.invoice_refunds,
    retry: false,
  });
  const t = statement.data?.totals;
  return (
    <div className="space-y-5">
      {!hub.payouts_ready && (
        <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          Set up payouts (the Payouts section) before sending invoices or payment links. Money is paid only into your business&apos;s own payout account.
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {t && (
          <>
            <div className="rounded-2xl border border-app-border bg-app-surface p-4"><p className="text-xs text-app-text-secondary">Paid out this month</p><p className="mt-1 text-xl font-bold tabular-nums">{formatCents(t.paid_out_cents)}</p></div>
            <div className="rounded-2xl border border-app-border bg-app-surface p-4"><p className="text-xs text-app-text-secondary">On its way</p><p className="mt-1 text-xl font-bold tabular-nums">{formatCents(t.waiting_cents)}</p></div>
            <div className="rounded-2xl border border-app-border bg-app-surface p-4"><p className="text-xs text-app-text-secondary">Tips</p><p className="mt-1 text-xl font-bold tabular-nums">{formatCents(t.tips_cents)}</p></div>
          </>
        )}
        {hub.switches.pay_links && (
          <button type="button" onClick={onCounterQr} className="flex flex-col items-start rounded-2xl border border-app-border bg-app-surface p-4 text-left hover:bg-app-hover">
            <QrCode className="h-6 w-6 text-violet-600" aria-hidden />
            <span className="mt-1 text-sm font-semibold text-app-text">Counter QR</span>
            <span className="text-xs text-app-text-secondary">Customers scan and pay</span>
          </button>
        )}
      </div>
      {statement.error && <p className="text-sm text-app-text-secondary">{apiError(statement.error).message}</p>}
      {(hub.switches.statement || hub.switches.invoice_refunds) && (
        <section className="rounded-2xl border border-app-border bg-app-surface">
          <h3 className="border-b border-app-border-subtle px-4 py-3 text-sm font-semibold text-app-text">Latest payments</h3>
          {payments.error && <p role="alert" className="px-4 py-3 text-sm text-red-600">{apiError(payments.error).message}</p>}
          <ul className="divide-y divide-app-border-subtle">
            {(payments.data?.payments || []).map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => onOpenPayment(p.id)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-app-hover">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-app-text">{p.customer.name} · {p.kind_text}</span>
                    <span className="block text-xs text-app-text-secondary">{new Date(p.captured_at).toLocaleString()} · {PAYOUT_WORDS[p.payout]}{p.refunded_cents && p.payout !== 'refunded' ? ' · refunded in part' : ''}</span>
                  </span>
                  <span className="text-right">
                    <span className="block text-sm font-semibold tabular-nums text-app-text">{p.paid_text}</span>
                    <span className="block text-xs tabular-nums text-app-text-secondary">yours {p.yours_text}</span>
                  </span>
                </button>
              </li>
            ))}
            {payments.data && payments.data.payments.length === 0 && <li className="px-4 py-6 text-center text-sm text-app-text-secondary">No payments yet.</li>}
          </ul>
        </section>
      )}
    </div>
  );
}
