'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { businesses } from '@pantopus/api';

const FIRST = 5;
const SOON_MS = 60 * 60 * 1000;

/** What can't wait: a new order, something late, or a deadline within the hour. */
const isUrgent = (need: businesses.BusinessNeed, asOf: string) => need.turn === 'you'
  && (need.late || need.type === 'order' || (!!need.deadline && Date.parse(need.deadline) - Date.parse(asOf) < SOON_MS));

/**
 * What needs this member at the business, in the server's order and words: what, whose turn, until when, and a link that
 * opens exactly that. What couldn't be read has a line of its own.
 */
export default function NeedsYouList({ list, trying, onRetry }: { list: businesses.BusinessNeedsYou; trying: boolean; onRetry: () => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? list.items : list.items.slice(0, FIRST);
  const more = list.items.length - shown.length;
  return (
    <section aria-labelledby="business-needs-you" data-testid="business-needs-you">
      <h2 id="business-needs-you" className="mb-2 text-base font-bold text-app">What needs you</h2>
      {shown.length > 0 ? (
        <ul className="space-y-2">
          {shown.map((need) => {
            const urgent = isUrgent(need, list.as_of);
            const yours = need.turn === 'you';
            return (
              <li key={need.id}>
                <Link href={need.link} data-testid={`need-${need.type}`}
                  className={`flex min-h-[56px] items-center gap-3 rounded-xl border px-4 py-2.5 transition ${urgent
                    ? 'border-red-200 bg-red-50 text-red-900 hover:bg-red-100 dark:border-red-500/40 dark:bg-red-500/15 dark:text-red-100'
                    : yours ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-100'
                      : 'border-app bg-surface text-app hover:bg-surface-raised'}`}>
                  <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${urgent ? 'bg-red-600' : yours ? 'bg-amber-500' : 'bg-gray-400'}`} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-[15px] font-bold leading-5">{need.title}</span>
                    <span className="mt-0.5 block break-words text-sm leading-5"><span className="font-semibold">{need.turn_text}</span>{need.line ? ` · ${need.line}` : ''}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
      {more > 0 ? (
        <button type="button" onClick={() => setAll(true)} className="mt-1 min-h-[44px] px-1 text-sm font-semibold text-violet-700 dark:text-violet-300" data-testid="needs-you-more">Show {more} more</button>
      ) : null}
      {list.unread.length > 0 ? (
        <div role="status" className="mt-2 flex flex-wrap items-center gap-x-3 text-sm text-app-secondary" data-testid="needs-you-unread">
          <div>{list.unread.map((one) => <p key={one.key}>{one.line}</p>)}</div>
          <button type="button" onClick={onRetry} disabled={trying} className="min-h-[40px] font-semibold text-violet-700 disabled:opacity-60 dark:text-violet-300">{trying ? 'Checking…' : 'Try again'}</button>
        </div>
      ) : null}
    </section>
  );
}
