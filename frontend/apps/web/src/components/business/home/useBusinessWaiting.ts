'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { dispatchKeys, useDispatchOn } from '@/lib/dispatch';
import { useMe } from '@/lib/me';
import { isRefusal } from '@/lib/optionalRead';

/** Read again after a request has been answered (Approve, Decline). */
export const BOOKING_REQUESTS_KEY = ['business-booking-requests'] as const;

/** True once the page has drawn and the browser has a moment free: for reads that must never hold up what is on screen. */
function useAfterDrawn(drawn: boolean): boolean {
  const [free, setFree] = useState(false);
  useEffect(() => {
    if (!drawn || free) return undefined;
    // Safari has no idle callback; a short wait does the same there.
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(() => setFree(true), { timeout: 2000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(() => setFree(true), 300);
    return () => window.clearTimeout(id);
  }, [drawn, free]);
  return drawn && free;
}

/** A read that didn't answer. A refusal is an answer: there is nothing for this person. */
const lost = (read: { isError: boolean; error: unknown }) => read.isError && !isRefusal(read.error);

/**
 * What waits for this business's answer besides its new orders: booking requests and private quote requests, for Home's
 * lines and the counts on Orders & Work's sub-tabs. Both are read side by side after the page has drawn, each only for
 * someone who may open that list, and a read that fails counts nothing. [reading] and [failed] are for the room Home
 * keeps for its lines meanwhile.
 */
export function useBusinessWaiting(businessId: string, { drawn, bookings, quotes }: { drawn: boolean; bookings: boolean; quotes: boolean }) {
  const free = useAfterDrawn(drawn);
  const me = useMe({ enabled: free && quotes });
  const dispatchOn = useDispatchOn(free && quotes);
  const requests = useQuery({
    queryKey: [...BOOKING_REQUESTS_KEY, businessId],
    queryFn: () => api.scheduling.listBookings({ status: 'pending' }, { ownerType: 'business', ownerId: businessId }),
    enabled: free && bookings,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  // The same read, under the same key, as the Quotes tab's Private requests.
  const invites = useQuery({
    queryKey: dispatchKeys.invites(businessId),
    queryFn: () => api.dispatch.listMyInvites({ business_id: businessId }),
    enabled: free && quotes && dispatchOn,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  return {
    bookings: bookings ? requests.data?.bookings?.length ?? 0 : 0,
    // Asked and not answered yet: one already quoted waits for the customer.
    quotes: quotes && dispatchOn && me.isSuccess && invites.isSuccess && !invites.isPaused
      ? (invites.data.invites ?? []).filter((invite) => invite?.id && invite.dispatch_id && invite.status === 'sent').length : 0,
    reading: (bookings && (!free || requests.isPending)) || (quotes && (!free || me.isPending || (dispatchOn && invites.isPending))),
    failed: (bookings && lost(requests)) || (quotes && (lost(me) || (dispatchOn && lost(invites)))),
  };
}
