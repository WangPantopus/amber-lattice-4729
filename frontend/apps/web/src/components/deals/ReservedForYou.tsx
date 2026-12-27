'use client';

// A helper Pantopus reserved for a poster, on a task that says nothing about what it includes: the same words as in ScopedBid (drawing 81B), beside today's own
// panels. Every sentence and row is the server's; nothing here may read like a booking.

import { useQuery } from '@tanstack/react-query';
import { deals } from '@pantopus/api';
import { useGigScope } from '@/lib/takenCareOf';
import Badge from './Badge';
import { InfoCard, Lines } from './parts';
import { statusOf } from './words';

export default function ReservedForYou({ reservation, ended }: { reservation?: deals.ReservedForMe | null; ended?: deals.EndedReservation | null }) {
  if (!reservation) return ended ? <InfoCard tone="plain" title={ended.title} line={ended.line} status testId="bid.wasReserved" /> : null;
  return (
    <div className="space-y-2.5" data-testid="bid.reservedForYou">
      <InfoCard tone="warn" title={reservation.title} line={reservation.line} status testId="bid.reserved" />
      {reservation.badge ? <Badge badge={reservation.badge} /> : null}
      {reservation.rows?.length ? <Lines rows={reservation.rows} testId="bid.reservedRows" /> : null}
    </div>
  );
}

/** For a panel that reads its bid from a list, which doesn't say it. `asOf`: read again when the bid changes. */
export function MyReservation({ gigId, asOf }: { gigId: string; asOf: string }) {
  const { on } = useGigScope();
  const read = useQuery({
    queryKey: ['deals', 'my-reservation', gigId, asOf], queryFn: () => deals.getMyBid(gigId), enabled: on, staleTime: 0, refetchOnWindowFocus: true,
    retry: (count, error) => count < 1 && (statusOf(error) ?? 500) >= 500,
    // Once more when it ends.
    refetchInterval: (state) => { const left = Date.parse(state.state.data?.reservation?.until ?? '') - Date.now(); return left > 0 ? Math.min(left + 1000, 60 * 60_000) : false; },
  });
  return on && read.data ? <ReservedForYou reservation={read.data.reservation} ended={read.data.ended_reservation} /> : null;
}
