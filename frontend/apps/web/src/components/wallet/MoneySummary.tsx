'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { CardView, InsightTabs } from '@/components/insights/InsightCards';
import { useInsightControls, useInsightPage } from '@/components/insights/useInsights';

/**
 * Pay & Wallet's summary: a period, and one sentence about it. What makes it up is one press away, on "Your money"
 * (docs/product/insights-2026-12-25, part 3). Only here, never on a profile.
 */
export default function MoneySummary() {
  const [path, setPath] = useState('money?period=month');
  const query = useInsightPage(path);
  const controls = useInsightControls(path);
  const page = query.data;
  // A reading that failed says so in its own place: the rest of Pay & Wallet stays as it is.
  if (query.isError && (!page || query.isPlaceholderData)) {
    return (
      <section className="mb-6 rounded-2xl border border-app-border bg-app-surface p-4 text-sm text-app-text-secondary shadow-sm" data-testid="money-summary">
        We couldn&rsquo;t load your summary.{' '}
        <button type="button" onClick={() => void query.refetch()} className="min-h-[44px] font-semibold text-app-link hover:underline">Try again</button>
      </section>
    );
  }
  const answer = page?.cards.find((card) => card.key === 'answer');
  const tabs = page?.tabs?.map((tab) => ({ ...tab, selected: tab.path === path }));
  return (
    <section className="mb-6" aria-label="Your money" data-testid="money-summary">
      {tabs && answer ? (
        <div className="space-y-3">
          <InsightTabs tabs={tabs} onTab={(tab) => setPath(tab.path)} label="Period" />
          <div aria-busy={query.isPlaceholderData} className={query.isPlaceholderData ? 'opacity-60 transition-opacity' : ''}>
            <CardView card={answer} controls={controls} className="rounded-b-none" />
            <Link href={`/app/insights/${path}`} data-testid="money-summary-all"
              className="flex min-h-[48px] items-center justify-between rounded-b-xl border border-t-0 border-app-border bg-app-surface px-4 text-sm font-semibold text-app-text hover:bg-app-hover">
              See what makes it up <ChevronRight className="h-4 w-4 text-app-text-secondary" aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : (
        <div role="status" aria-label="Loading" className="animate-pulse space-y-3">
          <div className="h-[50px] rounded-xl bg-app-surface-muted" /><div className="h-[150px] rounded-xl border border-app-border bg-app-surface" />
        </div>
      )}
    </section>
  );
}
