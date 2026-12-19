'use client';

import { useQuery } from '@tanstack/react-query';
import type { PosConnection, PosConnectionSummary } from '@pantopus/api/endpoints/posSync';

export const posKey = (businessId: string) => ['business-pos', businessId] as const;

/** The registers as the panel last read them (it keeps them up to date while it is open), else as the dashboard said. */
export function useRegisters(businessId: string, said: PosConnectionSummary[] | null): PosConnectionSummary[] {
  const { data } = useQuery<PosConnection[]>({ queryKey: posKey(businessId), queryFn: () => Promise.reject(new Error('read by the panel')), enabled: false });
  if (!data) return said ?? [];
  return data.filter((row) => row.connected).map((row) => ({
    provider: row.provider, status: row.status ?? null, last_synced_at: row.last_synced_at ?? null, synced_items_count: row.synced_items_count ?? null,
  }));
}
