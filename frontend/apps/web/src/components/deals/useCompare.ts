'use client';

import { useCallback, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { deals, getAuthToken } from '@pantopus/api';
import { useBadges } from '@/contexts/BadgeContext';
import { COMPARE_KEY } from './keys';

/** The one Pantopus is booking at this moment. */
export const askedBid = (page: deals.Compare | undefined): string | null => (page?.before_booking ? page.bids.find((bid) => bid.badge?.key === 'checking')?.id ?? null : null);
/**
 * Compare bids for one task (contract, section 6): read when it opens, when the window comes back, when a bid changes, and
 * once the next time in it has passed. Both sides of a wide page are drawn from this one answer.
 * `join`: false on a page that listens to the task already.
 */
export function useCompare(gigId: string, enabled: boolean, join = true) {
  const client = useQueryClient();
  const { socket } = useBadges();
  const query = useQuery({
    queryKey: [...COMPARE_KEY, gigId],
    queryFn: () => deals.compareBids(gigId),
    enabled: enabled && typeof window !== 'undefined' && !!getAuthToken(),
    staleTime: 0,
    refetchOnWindowFocus: true,
    // While Pantopus asks the poster's bank for one of them: that takes seconds, and nothing else can be done meanwhile.
    refetchInterval: (now) => (now.state.data && askedBid(now.state.data) ? 5000 : false),
    retry: (count, error) => count < 1 && ((error as { statusCode?: number }).statusCode ?? 500) >= 500,
  });
  const again = useCallback(() => { void client.invalidateQueries({ queryKey: [...COMPARE_KEY, gigId] }); }, [client, gigId]);
  useEffect(() => {
    if (!enabled || !socket) return undefined;
    if (join) socket.emit('gig:join', { gigId });
    const events = ['gig:bid-update', 'gig:bid-accepted', 'gig:status-change'];
    for (const name of events) socket.on(name, again);
    return () => { if (join) socket.emit('gig:leave', { gigId }); for (const name of events) socket.off(name, again); };
  }, [enabled, socket, gigId, again, join]);
  // A bid lapses, or "Compare until" passes, while someone is looking: what they see is read again then.
  const ends = [query.data?.review_by, query.data?.reservation?.until].map((at) => Date.parse(at ?? '')).filter((at) => at > Date.now());
  const by = ends.length ? Math.min(...ends) : null;
  useEffect(() => {
    if (!by || by <= Date.now()) return undefined;
    const timer = setTimeout(again, Math.min(by - Date.now() + 1000, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [by, again]);
  return query;
}
