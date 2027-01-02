'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, FileText, MailOpen } from 'lucide-react';
import { getAuthToken, mailCampaignMoney } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { apiError } from '@/components/money/money';

type Earn = mailCampaignMoney.EarnSummary;

/**
 * The Earn summary (Wave E, Tier E3), or null. The server answers only where paid reads are open for the person's
 * verified home (`mailbox_earn_rewards`); anywhere else it is a 404 and every Earn surface stays undrawn.
 */
export function useEarnSummary(): Earn | null {
  const { data } = useQuery({
    queryKey: ['mailbox', 'earn-summary'],
    queryFn: async () => {
      try { return (await mailCampaignMoney.getEarnSummary()).earn; } catch { return null; }
    },
    enabled: typeof window !== 'undefined' && Boolean(getAuthToken()),
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  return data ?? null;
}

function when(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function whereText(area: Earn['area']): string {
  return [area.city, area.state].filter(Boolean).join(', ') || (area.zipcode ? `ZIP ${area.zipcode}` : 'your area');
}

const overline = 'text-[11px] font-semibold uppercase tracking-[0.06em] text-app-text-secondary';

/**
 * Earn on the Wallet page (design A10.11 over the person's one real Wallet): what can be cashed out to the bank,
 * what is still clearing, this month and lifetime, the reads behind it, and the year's total toward a tax form.
 * Money here only ever leaves to the person's bank; it can't be topped up or spent.
 */
export default function EarnWalletSection({ onCashOut }: { onCashOut: () => void }) {
  const earn = useEarnSummary();
  const queryClient = useQueryClient();
  const [switching, setSwitching] = useState(false);
  if (!earn) return null;
  const { wallet, clearing, tax } = earn;
  // Older servers send no switch: Earn is on, and there is nothing to switch.
  const optedIn = earn.opted_in !== false;
  const setOptedIn = async (next: boolean) => {
    setSwitching(true);
    try {
      await mailCampaignMoney.setEarnOptIn(next);
      await queryClient.invalidateQueries({ queryKey: ['mailbox', 'earn-summary'] });
      toast.success(next ? 'Your home earns from local mail again.' : "You won't earn from local mail. Offers still arrive.");
    } catch (error) {
      toast.error(apiError(error).message);
    } finally {
      setSwitching(false);
    }
  };
  const [dollars, cents] = wallet.available_text.replace(/^\$/, '').split('.');
  const toThreshold = Math.max(0, Math.min(100, Math.round((tax.ytd_cents / Math.max(1, tax.threshold_cents)) * 100)));

  return (
    <section aria-label="Earn" className="mb-6 space-y-4" data-testid="earn-wallet">
      {/* The balance hero */}
      <div className="relative overflow-hidden rounded-[18px] p-5 text-white" style={{ background: 'linear-gradient(155deg, #075985 0%, #0369a1 55%, #0284c7 100%)' }}>
        <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full border border-white/10" aria-hidden="true" />
        <div className="pointer-events-none absolute -right-6 -top-6 h-36 w-36 rounded-full border border-white/10" aria-hidden="true" />
        <div className="relative flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-sky-200">Available to cash out</span>
          <span className="rounded-full bg-white/15 px-2 py-0.5 text-[11px] font-semibold">{wallet.currency.toUpperCase()}</span>
        </div>
        <p className="relative mt-1 font-extrabold tabular-nums leading-none">
          <span className="align-top text-xl">$</span><span className="text-[44px]">{dollars}</span><span className="text-2xl">.{cents ?? '00'}</span>
        </p>
        <dl className="relative mt-4 grid grid-cols-3 divide-x divide-white/15 rounded-xl bg-white/10 text-center backdrop-blur">
          <div className="px-2 py-2.5">
            <dt className="text-[11px] text-sky-100">Clearing ({clearing.hours}h review)</dt>
            <dd className="text-base font-bold tabular-nums">{clearing.total_text}</dd>
          </div>
          <div className="px-2 py-2.5">
            <dt className="text-[11px] text-sky-100">This month</dt>
            <dd className="text-base font-bold tabular-nums">{earn.this_month_text}</dd>
          </div>
          <div className="px-2 py-2.5">
            <dt className="text-[11px] text-sky-100">Lifetime</dt>
            <dd className="text-base font-bold tabular-nums">{earn.lifetime_text}</dd>
          </div>
        </dl>
        <button
          type="button"
          onClick={onCashOut}
          disabled={!wallet.can_cash_out}
          className="relative mt-4 min-h-[48px] w-full rounded-xl bg-white text-sm font-bold text-sky-800 hover:bg-sky-50 disabled:bg-white/20 disabled:text-white/80"
        >
          {wallet.can_cash_out ? `Cash out ${wallet.available_text} to your bank` : wallet.frozen ? 'Cash out is on hold' : `Cash out unlocks at $${(wallet.cash_out_min_cents / 100).toFixed(2)}`}
        </button>
        <p className="relative mt-2 text-center text-[11px] text-sky-100">
          Earnings only: this money goes to your bank. It can&apos;t be topped up or spent in the app.
        </p>
      </div>

      {/* The person's own switch: off, offers still arrive (and their coupons still work); nothing is earned. */}
      <div className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface px-4 py-3" data-testid="earn-switch">
        <MailOpen className="h-5 w-5 flex-shrink-0 text-app-text-secondary" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p id="earn-switch-label" className="text-sm font-semibold text-app-text">Earn from verified local mailers</p>
          <p className="text-xs text-app-text-secondary">
            Open in {whereText(earn.area)}: your home earns {earn.reward_cents}¢ when it reads a local mailer, once for each mailer. Off, the offers still arrive.
          </p>
        </div>
        {typeof earn.opted_in === 'boolean' ? (
          <button
            type="button"
            role="switch"
            aria-checked={optedIn}
            aria-labelledby="earn-switch-label"
            disabled={switching}
            onClick={() => void setOptedIn(!optedIn)}
            className={`relative h-6 w-10 flex-shrink-0 rounded-full transition disabled:opacity-50 ${optedIn ? 'bg-primary-600' : 'bg-gray-300 dark:bg-gray-600'}`}
          >
            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${optedIn ? 'left-[18px]' : 'left-0.5'}`} />
          </button>
        ) : null}
      </div>

      {/* What is clearing, then what was paid */}
      {clearing.items.length > 0 ? (
        <div>
          <h2 className={`${overline} mb-2`}>Clearing</h2>
          <ul className="divide-y divide-app-border-subtle overflow-hidden rounded-2xl border border-app-border bg-app-surface">
            {clearing.items.map((item) => (
              <li key={item.id} className="flex items-center gap-3 px-4 py-3">
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold text-app-text">{item.business_name}</span>
                    <span className="flex-shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">Pending</span>
                  </span>
                  <span className="block text-xs text-app-text-secondary">Read {when(item.read_at)} · clears {when(item.clears_at)}</span>
                </span>
                <span className="flex-shrink-0 text-sm font-bold tabular-nums text-amber-700 dark:text-amber-300">+{item.amount_text}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {earn.recent.length > 0 ? (
        <div>
          <h2 className={`${overline} mb-2`}>Recent earnings</h2>
          <ul className="divide-y divide-app-border-subtle overflow-hidden rounded-2xl border border-app-border bg-app-surface">
            {earn.recent.map((item) => (
              <li key={item.id} className="flex items-center gap-3 px-4 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-app-text">{item.business_name}</span>
                  <span className="block text-xs text-app-text-secondary">Paid {when(item.paid_at)}</span>
                </span>
                <span className="flex-shrink-0 text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-300">+{item.amount_text}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {clearing.items.length === 0 && earn.recent.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-app-border px-4 py-5 text-center text-sm text-app-text-secondary">
          Nothing earned yet. Open a local mailer in your Home mail and read it; your home&apos;s {earn.reward_cents}¢ shows here.
        </p>
      ) : null}

      {/* The year, toward a tax form */}
      <div className="rounded-2xl border border-app-border bg-app-surface px-4 py-3" data-testid="earn-tax">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[10px] bg-app-surface-sunken text-app-text-secondary"><FileText className="h-4 w-4" aria-hidden="true" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-app-text">{tax.year} earnings from local mail: {tax.ytd_text}</p>
            <p className="text-xs text-app-text-secondary">
              {tax.threshold_reached
                ? `You've passed $${(tax.threshold_cents / 100).toFixed(0)} this year. These earnings can count for your taxes.`
                : `Past $${(tax.threshold_cents / 100).toFixed(0)} in a year, cashing these out needs your tax ID.`}
            </p>
          </div>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-app-surface-sunken" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={toThreshold} aria-label="This year's earnings toward the tax form amount">
          <div className="h-full rounded-full bg-sky-600" style={{ width: `${toThreshold}%` }} />
        </div>
        {tax.tax_info_required ? (
          <Link href="/app/settings/payments" className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
            Add your tax ID to your payout account to cash out what you earned from local mail. Everything else can be cashed out now.
            <ChevronRight className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
          </Link>
        ) : null}
      </div>
    </section>
  );
}

/** The Home drawer's line to the Earn wallet, under Local Offers. Nothing at all unless the summary answers. */
export function EarnMiniCard() {
  const earn = useEarnSummary();
  if (!earn) return null;
  return (
    <div className="px-3 pt-3">
      <Link href="/app/wallet" className="flex items-center justify-between gap-3 rounded-2xl p-4 text-white" style={{ background: 'linear-gradient(135deg, #0c4a6e, #0369a1)' }} data-testid="earn-mini">
        <span>
          <span className="block text-[11px] font-semibold text-sky-100">Earnings · cash out to your bank</span>
          <span className="block text-2xl font-extrabold tabular-nums">{earn.wallet.available_text}</span>
        </span>
        <span className="text-right">
          <span className="block text-sm font-bold tabular-nums">{earn.clearing.total_text}</span>
          <span className="block text-[11px] text-sky-100">Clearing ({earn.clearing.hours}h)</span>
        </span>
      </Link>
    </div>
  );
}
