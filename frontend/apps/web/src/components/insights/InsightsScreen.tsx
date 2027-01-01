'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import type { insights } from '@pantopus/api';
import ErrorState from '@/components/ui/ErrorState';
import { InsightCards, InsightSkeleton, InsightTabs } from './InsightCards';
import { useInsightControls, useInsightPage } from './useInsights';

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** A whole page of a person's own insights: `path` is what follows /api/insights/ ("post/<id>", "money?period=month"). */
export default function InsightsScreen({ path: asked }: { path: string }) {
  const router = useRouter();
  // A period is another page of the same screen: Back leaves the screen, whichever was open.
  const [path, setPath] = useState(asked);
  useEffect(() => setPath(asked), [asked]);
  const query = useInsightPage(path);
  const controls = useInsightControls(path);
  const page = query.data;
  const gone = (query.error as { statusCode?: number } | null)?.statusCode === 404;
  const show = (tab: insights.InsightTab) => {
    setPath(tab.path);
    window.history.replaceState(window.history.state, '', `/app/insights/${tab.path}`);
  };
  // The tab just pressed is marked at once, before its page has come.
  const tabs = page?.tabs?.map((tab) => ({ ...tab, selected: query.isPlaceholderData ? tab.path === path : tab.selected })) ?? null;
  const wide = page?.cards.some((card) => card.column === 'trailing' && page.cards.some((other) => other.wide)) ?? path.startsWith('money');
  const title = page?.title ?? (path.startsWith('money') ? 'Your money' : path.startsWith('listings') ? 'My listings' : 'Insights');

  return (
    <div className={`mx-auto px-4 py-6 ${wide ? 'max-w-6xl' : 'max-w-4xl'}`} data-testid="insights-page">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 items-center gap-3">
          <button type="button" onClick={() => router.back()} aria-label="Back" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg transition hover:bg-app-hover sm:-ml-2">
            <ArrowLeft className="h-5 w-5 text-app-text" />
          </button>
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-app-text">{title}</h1>
            {page?.sub ? <p className="hidden text-[13px] text-app-text-secondary sm:block">{page.sub}</p> : null}
          </div>
        </div>
        {tabs ? <div className="w-full sm:w-auto sm:min-w-[24rem]"><InsightTabs tabs={tabs} onTab={show} label={title} /></div> : null}
      </header>
      {query.isError && page && !query.isPlaceholderData ? (
        <p role="status" className="mb-3 flex flex-wrap items-center gap-x-3 rounded-xl border border-app-border bg-app-surface px-4 py-2 text-sm text-app-text-secondary">
          This is from {clock(query.dataUpdatedAt)}. We couldn&rsquo;t check for anything newer.
          <button type="button" onClick={() => void query.refetch()} className="min-h-[44px] font-semibold text-app-link hover:underline">Try again</button>
        </p>
      ) : null}
      {page && !(query.isError && query.isPlaceholderData) ? (
        <div aria-busy={query.isPlaceholderData} className={query.isPlaceholderData ? 'opacity-60 transition-opacity' : ''}><InsightCards page={page} controls={controls} /></div>
      ) : query.isError ? (
        <ErrorState title={gone ? 'This isn’t available' : 'We couldn’t load this'} onRetry={gone ? undefined : () => void query.refetch()}
          message={gone ? 'It may have been deleted, or it belongs to another account.' : 'Check your connection and try again.'} />
      ) : <InsightSkeleton cards={path.startsWith('money') ? 4 : 3} />}
    </div>
  );
}
