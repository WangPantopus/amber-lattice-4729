'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ai, getAuthToken } from '@pantopus/api';
import { webPathForAppLink } from '@/lib/appLinks';
import { TAKEN_CARE_OF_KEY } from './keys';

/** A table has a page of its own, which says all of it: its row opens that one. */
export const tablePage = (row: ai.TakenCareRow): string | null => (row.kind === 'table' ? webPathForAppLink(row.controls.find((control) => control.kind === 'open')?.link)
  // A search of the home that this person joined has a page of its own (11-household-search-contract.md, section 5).
  : row.kind === 'deal_home' ? webPathForAppLink(row.link) : null);

const PAGE_KEY = [...TAKEN_CARE_OF_KEY, 'page'] as const;

/** Taken care of, as one read for its page, the page about each thing, the menu's number and Today's list. */
export function useTakingCare(enabled: boolean, staleTime = 0) {
  return useQuery({
    queryKey: PAGE_KEY,
    queryFn: () => ai.getTakenCareOf(),
    enabled: enabled && typeof window !== 'undefined' && !!getAuthToken(),
    staleTime,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}

/** Puts the whole page a pause or a resume answered with on the screen. */
export function useSetTakingCare() {
  const client = useQueryClient();
  return (page: ai.TakenCareOf) => client.setQueryData(PAGE_KEY, page);
}
