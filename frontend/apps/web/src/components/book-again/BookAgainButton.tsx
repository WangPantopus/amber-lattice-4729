'use client';

import { useQuery } from '@tanstack/react-query';
import { CalendarPlus } from 'lucide-react';
import { gigRequests } from '@pantopus/api';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON } from '@/components/takenCareOf/parts';
import { useGigListSession } from '@/hooks/useGigListSession';
import { firstName } from './words';

/** On a finished task, for its poster: there only once the server says that this helper can be asked from it. */
export default function BookAgainButton({ gigId }: { gigId: string }) {
  const session = useGigListSession();
  const { data: page } = useQuery({
    queryKey: ['book-again', gigId, session.key], queryFn: () => gigRequests.getBookAgain(gigId), enabled: session.active, retry: false, gcTime: 0, staleTime: 60_000,
  });
  if (!page || (!page.can_ask && !page.request_id)) return null;
  const name = firstName(page.helper);
  return (
    <section className="rounded-xl border border-app-border bg-app-surface p-4" data-testid="book-again-card">
      <p className="text-[15px] font-semibold text-app-text">{page.request_id ? `You asked ${name} for another visit` : `Want ${name} again?`}</p>
      <p className="mt-0.5 text-[14px] leading-5 text-app-text-secondary">{page.request_id ? 'Nobody else can see it.' : `Ask ${name} for one more visit. Nobody else sees it.`}</p>
      <Link href={page.request_id ? `/app/gigs/requests/${page.request_id}` : `/app/gigs/${gigId}/book-again`} className={`mt-3 w-full gap-2 sm:w-auto ${FILLED_BUTTON}`}>
        <CalendarPlus aria-hidden className="h-4 w-4" />{page.request_id ? 'Open your request' : `Book ${name} again`}
      </Link>
    </section>
  );
}
