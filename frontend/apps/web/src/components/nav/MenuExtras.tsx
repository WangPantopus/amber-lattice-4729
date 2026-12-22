'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, ChevronRight, Store, X } from 'lucide-react';
import { NavIcons } from '@/lib/icons';
import { useCardsOpenInChrome } from '@/components/mailbox/cards/cardDoors';
import { activeSummaryParts, useActiveSummary } from '@/components/activity/useActiveSummary';
import { activityHref } from '@/lib/activityHub';
import { pickBusiness, useBusinessPendingOrders, useMyBusinessList } from './ownerBusinesses';

// The top of the Personal menu (navigation simplification, spec 2.2), under the "Switch ⌄" card: a 1-tap way into
// your business with its new orders (NAV-4), the seasonal card, and "Active now" only when something is active.

/** "🏪 Open Sunrise Bakery [2 new] →", or "2 businesses →" with several and none opened here before.
 *  [low]: as tall as its icon in the narrow sidebar, for that sidebar while it is open under the pointer. */
export function OwnerChip({ collapsed = false, low = false, onNavigate }: { collapsed?: boolean; low?: boolean; onNavigate?: () => void }) {
  const router = useRouter();
  const { list } = useMyBusinessList();
  const business = pickBusiness(list);
  const pending = useBusinessPendingOrders(business?.id);
  if (list.length === 0) return null;
  const count = pending && pending > 0 ? pending : 0;
  // Its Home; with new orders waiting, straight to Orders & Work → Orders (spec 2.1).
  const href = business ? `/app/businesses/${business.id}/dashboard${count ? '?tab=orders' : ''}` : '/app/businesses';
  const label = business ? `Open ${business.name}` : `${list.length} businesses`;
  const go = () => { router.push(href); onNavigate?.(); };
  if (collapsed) {
    return (
      <button type="button" onClick={go} title={label} aria-label={count ? `${label}, ${count} new orders` : label} data-testid="owner-chip"
        className="relative mx-auto mt-2 flex h-10 w-10 items-center justify-center rounded-lg bg-violet-50 text-violet-700 transition hover:bg-violet-100 dark:bg-violet-900/30 dark:text-violet-200">
        <Store className="h-5 w-5" aria-hidden />
        {count > 0 && <span className="absolute -right-1 -top-1 min-w-[16px] rounded-full bg-violet-600 px-1 text-[9px] font-bold leading-4 text-white">{count > 99 ? '99+' : count}</span>}
      </button>
    );
  }
  return (
    <button type="button" onClick={go} data-testid="owner-chip"
      aria-label={count ? `${label}, ${count} new orders` : label}
      className={`mt-2 flex w-full items-center gap-2 rounded-xl border border-violet-200 bg-violet-50 px-3 text-left font-semibold text-violet-800 transition hover:bg-violet-100 dark:border-violet-500/30 dark:bg-violet-900/30 dark:text-violet-200 ${low ? 'h-10 text-[13px]' : 'py-2 text-sm'}`}>
      <Store className="h-4 w-4 shrink-0" aria-hidden />
      <span className={`min-w-0 flex-1 break-words line-clamp-2 ${low ? 'leading-[15px]' : 'leading-snug'}`}>{label}</span>
      {count > 0 && <span className="shrink-0 rounded-full bg-violet-600 px-1.5 text-[11px] font-bold leading-5 text-white">{count > 99 ? '99+' : count} new</span>}
      <ArrowRight className="h-4 w-4 shrink-0" aria-hidden />
    </button>
  );
}

/** "● 1 pickup order ready · 1 bill to pay →": drawn only while something is active (nothing at all for 0). [low]: OwnerChip's. */
export function ActiveNowPill({ collapsed = false, low = false, onNavigate, enabled = true }: { collapsed?: boolean; low?: boolean; onNavigate?: () => void; enabled?: boolean }) {
  const router = useRouter();
  const summary = useActiveSummary(enabled);
  if (!summary.settled || summary.total <= 0) return null;
  const text = activeSummaryParts(summary).join(' · ');
  const go = () => { router.push(activityHref('active')); onNavigate?.(); };
  if (collapsed) {
    return (
      <button type="button" onClick={go} title={`Active now: ${text}`} aria-label={`Active now: ${text}`} data-testid="active-now"
        className="relative mx-auto mt-2 flex h-10 w-10 items-center justify-center rounded-lg bg-amber-50 text-amber-700 transition hover:bg-amber-100 dark:bg-amber-500/15 dark:text-amber-300">
        <span className="h-2.5 w-2.5 rounded-full bg-amber-500" aria-hidden />
        <span className="absolute -right-1 -top-1 min-w-[16px] rounded-full bg-red-600 px-1 text-[9px] font-bold leading-4 text-white">{summary.total > 99 ? '99+' : summary.total}</span>
      </button>
    );
  }
  return (
    <button type="button" onClick={go} data-testid="active-now" aria-label={`Active now: ${text}`} title={low ? text : undefined}
      className={`mt-2 flex w-full items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 text-left font-semibold text-amber-900 transition hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200 ${low ? 'h-10 text-xs' : 'py-2 text-[13px]'}`}>
      <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" aria-hidden />
      <span className={`min-w-0 flex-1 ${low ? 'line-clamp-2 leading-[14px]' : 'leading-snug'}`}>{text}</span>
      <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />
    </button>
  );
}

const PROMO_HIDDEN = 'pantopus-menu-card-promo-hidden';

/** The seasonal card ("Send a Christmas card") on the phone menu: compact, under the switcher, dismissible for the visit. */
export function SeasonalPromo({ onNavigate }: { onNavigate?: () => void }) {
  const router = useRouter();
  const label = useCardsOpenInChrome();
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    try {
      setHidden(window.sessionStorage.getItem(PROMO_HIDDEN) === '1');
    } catch {
      setHidden(false);
    }
  }, []);
  if (!label || hidden) return null;
  const hide = () => {
    setHidden(true);
    try { window.sessionStorage.setItem(PROMO_HIDDEN, '1'); } catch { /* the promo just comes back next time */ }
  };
  return (
    <div className="mt-2 flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 pr-1 dark:border-red-500/30 dark:bg-red-500/10" data-testid="navDrawer.item.send-a-christmas-card">
      <button type="button" onClick={() => { router.push('/app/mailbox/cards'); onNavigate?.(); }} className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left text-sm font-semibold text-red-800 dark:text-red-200">
        <NavIcons.christmasMail className="h-4 w-4 shrink-0" aria-hidden />
        <span className="truncate">{label}</span>
      </button>
      <button type="button" onClick={hide} aria-label={`Hide ${label} for now`} className="rounded-lg p-1.5 text-red-700/70 hover:bg-red-100 hover:text-red-800 dark:text-red-200/70 dark:hover:bg-red-500/20">
        <X className="h-3.5 w-3.5" aria-hidden />
      </button>
    </div>
  );
}
