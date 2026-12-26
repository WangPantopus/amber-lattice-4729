'use client';

import { useQuery } from '@tanstack/react-query';
import { deals } from '@pantopus/api';
import { COMPARE_KEY } from './keys';

/** Whom a booking is for, when, and what it includes, above the payment step that Compare bids opened. In the server's words. */
export default function BookingSummary({ gigId, bidId }: { gigId: string; bidId: string }) {
  const bid = useQuery({ queryKey: [...COMPARE_KEY, gigId], queryFn: () => deals.compareBids(gigId) }).data?.bids.find((one) => one.id === bidId);
  if (!bid) return null;
  // The time stands on a line of its own already.
  const hours = `${bid.time_line?.split(' · ').pop() ?? ''} · `;
  const scope = bid.time_line && bid.scope_line?.startsWith(hours) ? bid.scope_line.slice(hours.length) : bid.scope_line;
  return (
    <div className="rounded-xl bg-app-surface-sunken px-3.5 py-3 dark:bg-app-surface-raised" data-testid="bookingSummary">
      <p className="text-[16px] font-bold leading-6 text-app-text">{bid.person.name}</p>
      {bid.time_line ? <p className="text-[15px] leading-6 text-app-text">{bid.time_line}</p> : null}
      {scope ? <p className="text-[14px] leading-5 text-app-text-secondary">{scope}</p> : null}
    </div>
  );
}
