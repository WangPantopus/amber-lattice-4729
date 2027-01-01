'use client';

import { useQuery } from '@tanstack/react-query';
import { posSync } from '@pantopus/api';
import type { PosConnectionSummary } from '@pantopus/api/endpoints/posSync';

export const posKey = (businessId: string) => ['business-pos', businessId] as const;

/** One read for everyone who shows the registers: whichever of them asks again, it is the same answer. */
export const registersRead = (businessId: string) => ({
  queryKey: posKey(businessId),
  queryFn: async () => (await posSync.listConnections(businessId)).providers,
});

/** The registers as the panel last read them (it keeps them up to date while it is open), else as the dashboard said. */
export function useRegisters(businessId: string, said: PosConnectionSummary[] | null): PosConnectionSummary[] {
  const { data } = useQuery({ ...registersRead(businessId), enabled: false });
  if (!data) return said ?? [];
  return data.filter((row) => row.connected).map((row) => ({
    provider: row.provider, status: row.status ?? null, last_synced_at: row.last_synced_at ?? null, synced_items_count: row.synced_items_count ?? null,
    ...(row.place?.problem ? { place_problem: row.place.problem } : {}),
  }));
}
