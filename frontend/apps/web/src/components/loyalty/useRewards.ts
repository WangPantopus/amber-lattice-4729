'use client';

import { useQuery } from '@tanstack/react-query';
import { getAuthToken, giftCards, loyalty } from '@pantopus/api';
import type { GiftCard, MyGiftCards } from '@pantopus/api/endpoints/giftCards';
import type { LoyaltyCard } from '@pantopus/api/endpoints/loyalty';

export const MY_CARDS_KEY = ['loyalty', 'mine'] as const;
export const MY_GIFT_CARDS_KEY = ['gift-cards', 'mine'] as const;

/** Null on a 404: this server has none of it (or not for this person), and nothing of it is drawn. Any other failure is one. */
const orNone = async <T>(read: () => Promise<T>): Promise<T | null> => {
  try {
    return await read();
  } catch (error) {
    if ((error as { statusCode?: number } | null)?.statusCode === 404) return null;
    throw error;
  }
};

/** The loyalty cards of the person signed in; `data` null from a server that has no loyalty. */
export function useMyLoyaltyCards(options: { enabled?: boolean; staleTime?: number } = {}) {
  return useQuery<LoyaltyCard[] | null>({
    queryKey: MY_CARDS_KEY,
    queryFn: async () => (await orNone(loyalty.listMyCards))?.cards ?? null,
    enabled: (options.enabled ?? true) && Boolean(getAuthToken()),
    staleTime: options.staleTime ?? 0,
    retry: 1,
  });
}

/** Their gift cards; `data` null while gift cards are off for them. */
export function useMyGiftCards(options: { enabled?: boolean } = {}) {
  return useQuery<MyGiftCards | null, Error, GiftCard[] | null>({ ...giftCardsQuery(options), select: cardsOf });
}

/** The same answer with what stands beside the cards: where they work, and the reminder when one gets low. */
export const useMyGiftCardList = (options: { enabled?: boolean } = {}) => useQuery<MyGiftCards | null>(giftCardsQuery(options));

const cardsOf = (answer: MyGiftCards | null) => answer?.gift_cards ?? null;
const giftCardsQuery = ({ enabled = true }: { enabled?: boolean }) => ({
  queryKey: MY_GIFT_CARDS_KEY,
  queryFn: () => orNone(giftCards.listMyGiftCards),
  enabled: enabled && Boolean(getAuthToken()),
  staleTime: 0,
  retry: 1,
});

/** "Rewards" in the menu: there once the server has loyalty, with how many rewards are ready. */
export function useRewardsRow(enabled = true): { known: boolean; ready: number } {
  const { data } = useMyLoyaltyCards({ enabled, staleTime: 5 * 60_000 });
  return { known: Array.isArray(data), ready: (data ?? []).reduce((sum, card) => sum + (card.program.is_active ? card.rewards_available : 0), 0) };
}
