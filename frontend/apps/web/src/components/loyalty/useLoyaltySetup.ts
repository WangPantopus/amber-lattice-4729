'use client';

import { useQuery } from '@tanstack/react-query';
import { loyalty } from '@pantopus/api';

export const loyaltySetupKey = (businessId: string) => ['business-loyalty', businessId] as const;

// How each business's last failed read ended: true for "there is no such thing" (404, an older server). A read that is
// tried again has no error while it is out, so the query alone can't say which it was.
const lastWasNone = new Map<string, boolean>();

/**
 * Whether the server has loyalty cards for this business: it answered, or its last read failed in some way other than a
 * 404. A read that only failed keeps its tab, which says so and offers to try again, and keeps it while it is read again
 * (a tab that came and went with every try would read for ever).
 */
export const loyaltyThere = (businessId: string, setup: { isSuccess: boolean; errorUpdateCount: number }) =>
  setup.isSuccess || (setup.errorUpdateCount > 0 && lastWasNone.get(businessId) === false);

/** A business's loyalty card as its team sees it. Its tab is there once this has an answer: an older server has none. */
export function useLoyaltySetup(businessId: string, enabled = true) {
  return useQuery({
    queryKey: loyaltySetupKey(businessId),
    queryFn: async () => {
      try {
        const answer = await loyalty.getLoyalty(businessId);
        lastWasNone.delete(businessId);
        return answer;
      } catch (error) {
        lastWasNone.set(businessId, (error as { statusCode?: number } | null)?.statusCode === 404);
        throw error;
      }
    },
    enabled: enabled && Boolean(businessId),
    staleTime: 60_000,
    retry: false,
  });
}
