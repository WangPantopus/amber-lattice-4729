'use client';

import Link from 'next/link';
import { Bookmark, ChevronRight, Search, Sparkles, Wrench } from 'lucide-react';
import { FIND_ITEM_PATH, FIND_WORK_PATH } from '@/components/deals/paths';
import { MEMORY_PATH, TAKEN_CARE_OF_PATH, useDealAgent, useItemDeals, useNegotiation, useTakenCareOf } from '@/lib/takenCareOf';

const ROWS = [
  { href: TAKEN_CARE_OF_PATH, icon: Sparkles, title: 'What Pantopus does for you', line: 'What’s coming up, what’s done and what’s off', testId: 'settings-taken-care-of' },
  { href: MEMORY_PATH, icon: Bookmark, title: 'What Pantopus remembers', line: 'Only you see it. Change or forget anything', testId: 'settings-memory' },
];
/** With `deal_agent` on: what it may do for them now, and where to stop it. */
const DEAL_ROW = { ...ROWS[0], line: 'Searches, comparisons, plans and reminders: see, change, pause or stop them' };
const WORK_ROWS = [
  { href: FIND_WORK_PATH, icon: Wrench, title: 'Find work with Pantopus', line: 'Pantopus looks for jobs that fit. You choose what it may do. Only you see your minimum', testId: 'settings-find-work' },
];
const ITEM_ROWS = [
  { href: FIND_ITEM_PATH, icon: Search, title: 'Buy with Pantopus', line: 'Pantopus looks for one item that fits. It never buys. Only you see your limit', testId: 'settings-find-item' },
];

/** Settings' way to the assistant's two pages, by the names the phone apps' Settings use. */
export default function AssistantSettings() {
  const { on } = useTakenCareOf();
  const [gigDeals, itemDeals] = [useDealAgent().on, useItemDeals().on];
  const deals = gigDeals || itemDeals;
  const negotiation = useNegotiation().on;
  if (!on) return null;
  return (
    <div className="bg-surface rounded-xl border border-app p-6">
      <h2 className="text-lg font-semibold text-app mb-4">Help from Pantopus</h2>
      <div className="space-y-2">
        {(deals ? [DEAL_ROW, ...(gigDeals ? WORK_ROWS : []), ...(itemDeals ? ITEM_ROWS : []), ROWS[1]] : ROWS).map(({ href, icon: Icon, title, line, testId }) => (
          <Link key={href} href={href} data-testid={testId} className="flex w-full items-center gap-3 rounded-lg border border-app px-4 py-3 transition hover-bg-app group">
            <Icon aria-hidden className="h-5 w-5 shrink-0 text-violet-700 dark:text-violet-300" />
            <span className="min-w-0 flex-1">
              <span className="block font-medium text-app group-hover:text-primary-600">{title}</span>
              <span className="block text-xs text-app-secondary">{line}</span>
            </span>
            <ChevronRight aria-hidden className="h-5 w-5 shrink-0 text-app-muted" />
          </Link>
        ))}
      </div>
      {deals ? <p className="mt-4 text-sm text-app-secondary">Pantopus compares bids, looks for work and drafts replies only when you ask it to. {negotiation ? 'If you choose “Negotiate for me”, it also makes offers for discussion and answers them, inside the terms you set. ' : ''}It says yes for you only if you choose “Handle everything”, where that’s offered, and allow it. It never pays.</p> : null}
    </div>
  );
}
