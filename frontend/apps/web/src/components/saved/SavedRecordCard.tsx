'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Lock } from 'lucide-react';
import { saved as savedApi } from '@pantopus/api';
import { isServerBehind } from '@/lib/optionalRead';
import SavedIcon from './SavedIcon';
import { SAVED_COUNTS_KEY, savedHref } from './saved';

/**
 * Saved on the Record tab of your own profile (the founder, December 24, 2026): how many of each kind you saved, and
 * the way to each. Nobody else's view of the page has it: it is drawn by the app for its owner, and never sent with
 * the profile.
 */
export default function SavedRecordCard() {
  const read = useQuery({
    queryKey: SAVED_COUNTS_KEY,
    queryFn: () => savedApi.list({ limit: 1 }).then(({ total, categories }) => ({ total, categories })),
    staleTime: 0,
    refetchOnMount: 'always',
    retry: false,
  });
  // A server not updated yet has no such list: the card comes with it.
  if (isServerBehind(read.error)) return null;
  return (
    <section aria-labelledby="record-saved" data-testid="record-saved" className="overflow-hidden rounded-[1.25rem] border border-app bg-surface print:hidden">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 px-4 pt-3.5 pb-1">
        <h2 id="record-saved" className="text-base font-bold text-app">Saved</h2>
        <p className="flex items-center gap-1 text-xs leading-4 text-app-muted"><Lock className="h-3 w-3" aria-hidden="true" /> Only you see this</p>
      </div>
      {read.data?.categories.length ? (
        <ul className="divide-y divide-app">
          {read.data.categories.map((category) => (
            <li key={category.key}>
              <Link href={savedHref(category.key)} className="flex min-h-[3.25rem] items-center gap-3 px-4 py-2 hover-bg-app" data-testid={`record-saved-${category.key}`}>
                <SavedIcon category={category.key} className="h-9 w-9 rounded-[9px]" />
                <span className="min-w-0 flex-1 text-[0.9375rem] font-medium text-app">{category.label}</span>
                <span className="text-[0.9375rem] text-app-muted">{category.count}</span>
                <ChevronRight className="h-4 w-4 shrink-0 text-app-muted" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      ) : read.data ? (
        <p className="px-4 pb-3 text-[0.8125rem] leading-[1.125rem] text-app-secondary">Posts, plans, tasks, items and businesses you save show up here.</p>
      ) : read.isError ? (
        <p role="alert" className="px-4 pb-3 text-[0.8125rem] leading-[1.125rem] text-app-secondary">
          Couldn’t load what you saved.{' '}
          <button type="button" onClick={() => void read.refetch()} className="min-h-[2.75rem] font-semibold text-app-link hover:underline">Try again</button>
        </p>
      ) : (
        <div role="status" aria-label="Loading what you saved" className="space-y-3 px-4 pb-4 pt-2">
          {[0, 1, 2].map((i) => <span key={i} className="block h-9 animate-pulse rounded-lg bg-app-surface-sunken" />)}
        </div>
      )}
      <Link href={savedHref()} className="flex min-h-[2.75rem] items-center border-t border-app px-4 text-[0.8125rem] font-semibold text-app-link hover-bg-app" data-testid="record-saved-all">
        {read.data && read.data.total > 0 ? `See all ${read.data.total}, newest first` : 'Open Saved'}
      </Link>
    </section>
  );
}
