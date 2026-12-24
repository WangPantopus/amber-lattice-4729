'use client';

import Link from 'next/link';
import { Bookmark, ChevronRight, Sparkles } from 'lucide-react';
import { MEMORY_PATH, TAKEN_CARE_OF_PATH, useTakenCareOf } from '@/lib/takenCareOf';

const ROWS = [
  { href: TAKEN_CARE_OF_PATH, icon: Sparkles, title: 'What Pantopus does for you', line: 'What’s coming up, what’s done and what’s off', testId: 'settings-taken-care-of' },
  { href: MEMORY_PATH, icon: Bookmark, title: 'What Pantopus remembers', line: 'Only you see it. Change or forget anything', testId: 'settings-memory' },
];

/** Settings' way to the assistant's two pages, by the names the phone apps' Settings use. */
export default function AssistantSettings() {
  const { on } = useTakenCareOf();
  if (!on) return null;
  return (
    <div className="bg-surface rounded-xl border border-app p-6">
      <h2 className="text-lg font-semibold text-app mb-4">Help from Pantopus</h2>
      <div className="space-y-2">
        {ROWS.map(({ href, icon: Icon, title, line, testId }) => (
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
    </div>
  );
}
