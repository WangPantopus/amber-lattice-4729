'use client';

import BusinessesMayAnswer from '@/components/gigs/BusinessesMayAnswer';
import { SeenTaskQuotes } from '@/components/quotes/TaskQuotes';
import { useLocalRequestsOn } from '@/lib/localRequests';

/** On a person's own open task: businesses may see it, and the quotes of those that did. Nothing while that is off. */
export default function SeenByBusinesses({ actorId, gigId }: { actorId: string; gigId: string }) {
  if (!useLocalRequestsOn()) return null;
  return (
    <section className="space-y-3 rounded-xl border border-app-border bg-app-surface p-4 sm:p-5" aria-label="Local businesses">
      <BusinessesMayAnswer />
      <SeenTaskQuotes actorId={actorId} gigId={gigId} />
    </section>
  );
}
