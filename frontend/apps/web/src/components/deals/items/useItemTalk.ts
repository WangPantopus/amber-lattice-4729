'use client';

// One discussion about an item (docs/product/deal-agent/07-items-contract.md, section 9): read when it opens, when the window comes back,
// after every step and once the time to answer has passed. Its steps go out as a task's do (useStepOf).

import { useCallback, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { dealItems, getAuthToken } from '@pantopus/api';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import { DEAL_KEY } from '../keys';
import { useStepOf } from '../useTalk';
import { statusOf } from '../words';
import { INBOX_KEY } from './useItems';

const TALK = ['items', 'talk'] as const;
const TALKS = ['items', 'talks'] as const;
const again = (count: number, error: unknown) => count < 1 && (statusOf(error) ?? 500) >= 500;
const signedIn = () => typeof window !== 'undefined' && !!getAuthToken();

export function useItemTalk(listingId: string, talkId: string | null, enabled = true) {
  const client = useQueryClient();
  const query = useQuery({ queryKey: [...TALK, listingId, talkId], queryFn: () => dealItems.getItemTalk(listingId, String(talkId)), enabled: enabled && !!talkId && signedIn(), staleTime: 0, refetchOnWindowFocus: true, refetchInterval: 60_000, retry: again });
  const by = query.data?.answer_by ? Date.parse(query.data.answer_by) : null;
  useEffect(() => {
    if (!by || by <= Date.now()) return undefined;
    const timer = setTimeout(() => { void client.invalidateQueries({ queryKey: [...TALK, listingId, talkId] }); }, Math.min(by - Date.now() + 1000, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [by, client, listingId, talkId]);
  return query;
}
/** A buyer's own discussion on an item, and whether one can begin. */
export function useItemTalks(listingId: string, enabled: boolean) {
  return useQuery({ queryKey: [...TALKS, listingId], queryFn: () => dealItems.getItemTalks(listingId), enabled: enabled && signedIn(), staleTime: 0, refetchOnWindowFocus: true, retry: again });
}
export function useItemTalkChanged(listingId: string) {
  const client = useQueryClient();
  return useCallback(async (talk: dealItems.ItemTalk | null) => {
    if (talk) {
      // An answer that was on its way before this one is older.
      await client.cancelQueries({ queryKey: [...TALK, listingId, talk.id] });
      client.setQueryData([...TALK, listingId, talk.id], talk);
    }
    for (const queryKey of [[...TALKS, listingId], [...INBOX_KEY, listingId], DEAL_KEY]) void client.invalidateQueries({ queryKey });
    needsYouChanged(client);
  }, [client, listingId]);
}
export const useItemTalkStep = (listingId: string) => useStepOf<dealItems.ItemTalk>(useItemTalkChanged(listingId));
