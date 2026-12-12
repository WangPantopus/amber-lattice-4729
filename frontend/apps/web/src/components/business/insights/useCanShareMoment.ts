'use client';

import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { useMe } from '@/lib/me';

/**
 * Whether this person may share a Business Moment for the business: the server lists it among those they may post for
 * (verified, a public storefront, their role allowing it, Business Moments on).
 */
export function useCanShareMoment(businessId: string): { canShare: boolean; meId: string | null } {
  const meQuery = useMe();
  const meId = meQuery.data?.id ? String(meQuery.data.id) : null;
  const momentOptions = useQuery({
    queryKey: ['moments', 'business-options', meId || ''],
    queryFn: () => api.moments.businessOptions(),
    enabled: Boolean(meId),
    staleTime: 60000,
    retry: false,
  });
  const canShare = Boolean(
    momentOptions.data?.enabled && momentOptions.data.businesses.some((option) => option.id === businessId),
  );
  return { canShare, meId };
}
