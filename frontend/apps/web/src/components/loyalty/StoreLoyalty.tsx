'use client';

import Link from 'next/link';
import { Gift } from 'lucide-react';
import type { LoyaltySummary } from '@pantopus/api/endpoints/loyalty';
import { useStorefront } from '@/components/storefront/Storefront';
import { authPageHref } from '@/lib/auth-utils';
import { dealText, rewardsText } from './loyaltyWords';
import PunchCard from './PunchCard';

/**
 * The business's loyalty card on its page: what it gives, and how far along the person looking is. `brief`: one line, over
 * the menu.
 */
export default function StoreLoyalty({ summary, username, signedIn, brief = false }: { summary: LoyaltySummary; username: string; signedIn: boolean; brief?: boolean }) {
  const store = useStorefront();
  const mine = summary.viewer_card;
  if (brief) {
    return (
      <p className="flex items-start gap-2 rounded-xl border border-violet-200 bg-app-business-bg px-4 py-3 text-sm text-app-text" data-testid="store-loyalty-brief">
        <Gift className="mt-0.5 h-4 w-4 shrink-0 text-app-business" aria-hidden />
        <span className="min-w-0">
          <span className="font-semibold">{dealText(summary)}</span>
          {mine && <> · {mine.progress_text}</>}
          {mine && mine.rewards_available > 0 && <span className="font-semibold text-green-700"> · {rewardsText(mine.rewards_available)}</span>}
        </span>
      </p>
    );
  }
  return (
    <section aria-labelledby="store-loyalty" className="rounded-2xl border border-violet-200 bg-app-business-bg p-4 sm:p-5" data-testid="store-loyalty">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h2 id="store-loyalty" className="break-words text-base font-semibold text-app-text">{summary.title}</h2>
          <p className="text-sm text-app-text">{dealText(summary)}</p>
        </div>
        {mine && <p className="shrink-0 text-sm font-semibold text-app-business" data-testid="loyalty-progress">{mine.progress_text}</p>}
      </div>
      {mine && <div className="mt-3"><PunchCard program={summary} progress={mine} /></div>}
      {mine && mine.rewards_available > 0 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-green-200 bg-green-50 p-3 text-sm" data-testid="loyalty-ready">
          <span className="flex items-center gap-2 font-semibold text-green-700"><Gift className="h-4 w-4 shrink-0" aria-hidden /> {rewardsText(mine.rewards_available)}: {summary.reward_text}</span>
          {store && (store.lines.length > 0
            ? <button type="button" onClick={store.openBag} className="font-semibold text-app-text underline">Use it in your bag</button>
            : <span className="text-app-text">Use it on your next order.</span>)}
        </div>
      )}
      <p className="mt-3 text-xs text-app-text-secondary">
        Orders of {summary.min_order_text} or more count when you pay by card.
        {!signedIn && <> <Link href={authPageHref('/login', `/b/${encodeURIComponent(username)}`)} className="font-semibold text-app-text underline">Sign in to collect</Link></>}
      </p>
    </section>
  );
}
