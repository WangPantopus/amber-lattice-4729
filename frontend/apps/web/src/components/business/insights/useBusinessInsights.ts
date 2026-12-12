'use client';

import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { InsightsPeriod } from '@pantopus/api';

/** One cache entry per business and period, shared by Overview (7d) and Insights, so switching back is instant. */
export function businessInsightsKey(businessId: string, period: InsightsPeriod) {
  return ['business-insights', businessId, period] as const;
}

/**
 * The business's Insights for one window (GET /api/businesses/:id/insights). Read once per period and kept for a
 * minute, as long as the server keeps its own copy; `refresh` asks the server for fresh numbers (?refresh=1).
 */
export function useBusinessInsights(businessId: string, period: InsightsPeriod, enabled = true) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: businessInsightsKey(businessId, period),
    queryFn: () => api.businesses.getBusinessInsights(businessId, period),
    enabled: enabled && Boolean(businessId),
    staleTime: 60_000,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });
  const [refreshing, setRefreshing] = useState(false);
  /** True when fresh numbers arrived; on a failure what is on screen stays. */
  const refresh = useCallback(async (): Promise<boolean> => {
    setRefreshing(true);
    try {
      const fresh = await api.businesses.getBusinessInsights(businessId, period, { refresh: true });
      queryClient.setQueryData(businessInsightsKey(businessId, period), fresh);
      return true;
    } catch {
      return false;
    } finally {
      setRefreshing(false);
    }
  }, [businessId, period, queryClient]);
  return { ...query, refresh, refreshing };
}
