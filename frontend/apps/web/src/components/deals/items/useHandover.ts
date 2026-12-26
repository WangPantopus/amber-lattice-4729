'use client';

import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { dealItems, getAuthToken } from '@pantopus/api';
import { useBadges } from '@/contexts/BadgeContext';
import { statusOf } from '../words';

const KEY = ['items', 'handover'] as const;
const MINUTE = 60_000;
const SOON = 40 * MINUTE;

/** The one whose handover is under way, or ended a moment ago: the newest with something to say. */
export const handoverOf = (offers: dealItems.SeenOffer[]): dealItems.SeenOffer | null => offers.filter((offer) => offer.reservation?.now).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))[0] ?? null;

/**
 * The offers on one item as their two people read them, for how it changes hands: read when it opens, when the window comes back
 * and after every step, also the other one's, which comes with a notification; every few seconds while a payment is checked or somebody stands at the door; and once more when a button's
 * time comes.
 */
export function useHandover(listingId: string, enabled: boolean, offerId: string | null = null) {
  const client = useQueryClient();
  const one = (offers: dealItems.SeenOffer[] | undefined) => (offers ? (offerId ? offers.find((offer) => offer.id === offerId) ?? null : handoverOf(offers)) : null);
  const query = useQuery({
    queryKey: [...KEY, listingId], queryFn: () => dealItems.getSeenOffers(listingId), enabled: enabled && typeof window !== 'undefined' && !!getAuthToken(), staleTime: 0, refetchOnWindowFocus: true,
    retry: (count, error) => count < 1 && (statusOf(error) ?? 500) >= 500,
    refetchInterval: (state) => {
      const offer = one(state.state.data?.offers);
      const now = offer?.reservation?.now;
      if (now?.state === 'checking') return 4000;
      // From the handover time on, whatever was said meanwhile: somebody waits at the door for "Confirmed".
      const atTheDoor = [now?.handed_over?.enabled, now?.handed_over?.done, now?.code?.enabled, now?.problem?.enabled, offer?.checkout?.confirm?.enabled].some(Boolean) && now?.state !== 'paid';
      // The seller isn't told when their buttons begin: shortly before the agreed hour the page looks often enough not to be late for it.
      const start = Date.parse(offer?.view?.terms?.window?.start ?? '');
      const soon = start - Date.now() < SOON && start > Date.now();
      // Another time that is suggested can be answered, or taken back without a word to anybody.
      return !now ? false : atTheDoor ? 6000 : soon || now.time?.open ? 10_000 : MINUTE;
    },
  });
  const offer = one(query.data?.offers);
  const now = offer?.reservation?.now;
  const { socket } = useBadges();
  const waits = enabled && !!now;
  useEffect(() => {
    if (!waits || !socket) return undefined;
    const again = () => { void client.invalidateQueries({ queryKey: [...KEY, listingId] }); };
    socket.on('notification:new', again);
    return () => { socket.off('notification:new', again); };
  }, [waits, socket, client, listingId]);
  const times = [offer?.checkout?.confirm?.opens_at, now?.cancel?.free_until, now?.code?.show_from].map((at) => Date.parse(at ?? '')).filter((at) => at > Date.now());
  const next = times.length ? Math.min(...times) : null;
  useEffect(() => {
    if (!next) return undefined;
    const timer = setTimeout(() => { void client.invalidateQueries({ queryKey: [...KEY, listingId] }); }, Math.min(next - Date.now() + 500, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [next, client, listingId]);
  return { query, offer, again: () => client.fetchQuery({ queryKey: [...KEY, listingId], queryFn: () => dealItems.getSeenOffers(listingId), staleTime: 0 }).then((list) => one(list.offers), () => undefined) };
}
