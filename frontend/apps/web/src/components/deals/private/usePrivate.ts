'use client';

import { useQuery } from '@tanstack/react-query';
import { getAuthToken, privateItems } from '@pantopus/api';
import { useDealPrivate } from '@/lib/takenCareOf';
import { statusOf } from '../words';

const signedIn = () => typeof window !== 'undefined' && !!getAuthToken();
const again = (count: number, error: unknown) => count < 1 && (statusOf(error) ?? 500) >= 500;
/** Everything that is read about private things, for reading it again. */
export const PRIVATE_KEY = ['items', 'private'] as const;
export const SELLING_KEY = [...PRIVATE_KEY, 'selling'] as const;

/** What a private thing says about itself, for whoever may see it. Nothing without the switch. */
export function usePrivateItem(id: string, enabled = true) {
  const { on } = useDealPrivate(enabled);
  return useQuery({ queryKey: [...PRIVATE_KEY, 'item', id], queryFn: () => privateItems.getPrivateItem(id), enabled: enabled && on && signedIn(), staleTime: 0, refetchOnWindowFocus: true, retry: again });
}
/** What waits for its owner. */
export function useOwnerQuestions(id: string, enabled: boolean) {
  const { on } = useDealPrivate(enabled);
  return useQuery({ queryKey: [...PRIVATE_KEY, 'ask', id], queryFn: () => privateItems.getOwnerQuestions(id), enabled: enabled && on && signedIn(), staleTime: 0, refetchOnWindowFocus: true, retry: again });
}
/** Everything they sell, in one list. */
export function useSelling(enabled: boolean) {
  return useQuery({ queryKey: SELLING_KEY, queryFn: () => privateItems.getSelling(), enabled: enabled && signedIn(), staleTime: 0, gcTime: 0, refetchOnWindowFocus: true, refetchInterval: 60_000, retry: again });
}
/** Who can see it, for this kind of thing: read again when the category or "free" changes. */
export function useAudiences(category: string | null, free: boolean, enabled: boolean) {
  return useQuery({ queryKey: [...PRIVATE_KEY, 'audiences', category, free], queryFn: () => privateItems.getAudiences(category, free), enabled: enabled && signedIn(), staleTime: 30_000, retry: again });
}
