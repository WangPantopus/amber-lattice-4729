'use client';

import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { InsightsPeriod } from '@pantopus/api';
import { useFeatureFlagState } from '@/hooks/useFeatureFlag';
import { isWaveF } from './insightsFormat';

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

/**
 * Whether Wave F (business_insights_v2) is on here, as the server decides it: on for the business or for the person.
 * Read from the shared 7-day Insights answer (its Wave F shape), so the workspace's tabs and Overview follow the
 * server; the person's own switch stands in while that answer can't be read. `pending` while neither is known yet.
 */
export function useInsightsV2(businessId: string, access: { hasAccess: boolean; isOwner: boolean; permissions: string[] } | null | undefined) {
  const has = access?.hasAccess === true;
  const canInsights = has && (access!.isOwner || access!.permissions.includes('insights.view'));
  const week = useBusinessInsights(businessId, '7d', canInsights);
  const flag = useFeatureFlagState('business_insights_v2', { enabled: has });
  const payloadKnown = Boolean(week.data);
  const on = payloadKnown ? isWaveF(week.data) : flag.enabled;
  const pending = canInsights ? week.isLoading : has && flag.isLoading;
  return { on, pending };
}
