'use client';

import { useQuery } from '@tanstack/react-query';
import { loyalty } from '@pantopus/api';

export const loyaltySetupKey = (businessId: string) => ['business-loyalty', businessId] as const;

/** A business's loyalty card as its team sees it. Its tab is there once this has an answer: an older server has none. */
export function useLoyaltySetup(businessId: string, enabled = true) {
  return useQuery({
    queryKey: loyaltySetupKey(businessId),
    queryFn: () => loyalty.getLoyalty(businessId),
    enabled: enabled && Boolean(businessId),
    staleTime: 60_000,
    retry: false,
  });
}
