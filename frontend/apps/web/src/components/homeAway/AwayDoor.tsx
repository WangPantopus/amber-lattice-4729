'use client';

import Link from 'next/link';
import { ChevronRight, House } from 'lucide-react';
import { FOCUS } from '@/components/takenCareOf/parts';
import { AWAY_PATH, useHomeWhileAway } from '@/lib/takenCareOf';

/** Under the travel dates: the way to what falls in those days at home. */
export default function AwayDoor() {
  const { on, known } = useHomeWhileAway();
  if (!on || !known) return null;
  return (
    <Link href={AWAY_PATH} data-testid="travel.away" className={`mt-4 flex min-h-[56px] items-center gap-3 rounded-2xl border border-app-border bg-app-surface px-4 py-3 text-[15px] font-semibold text-app-text transition hover:bg-app-hover ${FOCUS}`}>
      <House aria-hidden className="h-5 w-5 shrink-0 text-app-home" />
      <span className="min-w-0 flex-1">See what’s happening at home while you’re away</span>
      <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-app-text-muted" />
    </Link>
  );
}
