'use client';

// Under "This link isn't available" and "isn't taking bookings": what the business still offers for this service, when it chose more than
// booking. Read here and not on the server, so that somebody's own block counts. Without an answer the page stays as it is.

import { useEffect, useState } from 'react';
import Link from 'next/link';
import * as api from '@pantopus/api';
import type { OtherServiceWays } from '@pantopus/types';
import { ServiceWayList, shownWays } from '@/components/business/public/ServiceAction';

const DAY_MS = 86_400_000;

export default function OtherWays({ slug, eventType }: { slug: string; eventType: string }) {
  const [read, setRead] = useState<{ other: OtherServiceWays; signedIn: boolean } | null>(null);
  useEffect(() => {
    let current = true;
    const now = Date.now();
    const keep = (answer: unknown) => {
      const other = (answer as { other_ways?: OtherServiceWays } | null)?.other_ways;
      if (current && other?.ways?.length) setRead({ other, signedIn: !!api.getAuthToken() });
    };
    // Switched off is a 404 and paused an answer without times: both can carry it.
    api.publicBooking.getPublicSlots(slug, eventType, { from: new Date(now).toISOString(), to: new Date(now + DAY_MS).toISOString() })
      .then(keep, (error) => keep((error as { data?: unknown } | null)?.data));
    return () => { current = false; };
  }, [slug, eventType]);

  if (!read) return null;
  const { other, signedIn } = read;
  const place = { name: other.business.name, locations: other.locations ?? [], hours: other.hours ?? [], specialHours: other.special_hours ?? [] };
  const ways = shownWays(other.ways, place);
  if (!ways.length) return null;
  const page = `/b/${encodeURIComponent(other.business.username)}`;
  return (
    <section className="rounded-xl border border-app-border bg-app-surface p-4 text-left text-app-text" data-testid="other-ways">
      <h2 className="break-words text-base font-semibold">{other.service}</h2>
      <p className="break-words text-sm text-app-text-secondary">What {other.business.name} still offers for it</p>
      <ServiceWayList service={other.service} itemId={other.item_id} ways={ways} place={place} businessId={other.item_id ? other.business.id : undefined}
        signedIn={signedIn} pageHref={page} />
      <Link href={page} className="mt-3 inline-flex min-h-11 items-center break-words text-sm font-semibold text-app-link hover:underline">See {other.business.name}</Link>
    </section>
  );
}
