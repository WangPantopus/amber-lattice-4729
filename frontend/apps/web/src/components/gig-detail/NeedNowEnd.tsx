'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';
import type { Gig } from '@pantopus/types';
import { hourText, momentText, toField } from '@/components/deals/times';

/** Reads again a moment after `at`, so that no page says "open" once the time is over. */
export function useReadAt(at: string | null | undefined, read: () => void) {
  const latest = useRef(read);
  useEffect(() => { latest.current = read; }, [read]);
  useEffect(() => {
    const wait = at ? Date.parse(at) - Date.now() : NaN;
    if (!(wait > 0) || wait > 24 * 60 * 60_000) return undefined;
    const timer = setTimeout(() => latest.current(), wait + 1000);
    return () => clearTimeout(timer);
  }, [at]);
}

/** "10:20 AM", with the day when that isn't today. */
export function untilText(at: string): string {
  const then = new Date(at);
  return toField(then).slice(0, 10) === toField(new Date()).slice(0, 10) ? hourText(then) : momentText(then);
}

/** Nobody took a Need now task in time: what its poster can do. The words come from the server, and nothing is posted again by itself. */
export function NobodyTook({ gigId, view }: { gigId: string; view: NonNullable<Gig['nobody_took']> }) {
  return (
    <section aria-label={view.title} data-testid="gig-nobody-took" className="rounded-xl border border-app-border bg-app-surface p-5 space-y-3">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold text-app-text">{view.title}</h2>
        <p className="text-sm text-app-text">{view.body}</p>
        <p className="text-sm text-app-text-secondary">{view.hint}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link href={`/app/gigs/new?again=${encodeURIComponent(gigId)}`} className="inline-flex min-h-[44px] items-center rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700">Schedule it for later</Link>
        <Link href="/app/my-gigs" className="inline-flex min-h-[44px] items-center rounded-lg border border-app-border px-4 py-2 text-sm font-medium text-app-text hover:bg-app-hover">Leave it closed</Link>
      </div>
    </section>
  );
}
