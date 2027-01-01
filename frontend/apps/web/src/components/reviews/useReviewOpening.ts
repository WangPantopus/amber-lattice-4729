'use client';

import { useEffect, useRef } from 'react';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';

export const reviewEligibleKey = (businessId: string) => ['business-reviews', businessId, 'eligible'] as const;
export const businessReviewsKey = (businessId: string) => ['business-reviews', businessId, 'list'] as const;

/**
 * What the signed-in person can review at a business now. One read for the whole page or conversation, however many
 * places ask; any failure means nothing is offered.
 */
export function useReviewEligibility(businessId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: reviewEligibleKey(businessId || ''),
    queryFn: () => api.businessReviews.getEligible(businessId!),
    enabled: enabled && Boolean(businessId) && Boolean(api.getAuthToken()),
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** After a review is posted: the offers and the list are read again. */
export function refreshReviews(queryClient: QueryClient, businessId: string) {
  void queryClient.invalidateQueries({ queryKey: ['business-reviews', businessId] });
  // The list other profile screens keep.
  void queryClient.invalidateQueries({ queryKey: ['people', businessId, 'reviews'] });
}

/**
 * The opening for one bill, quote or booking, once the server offers it ({ invoice_id }, { quote_id } or { booking_id }). `expected`: the server
 * has already said this one can be reviewed (a quote's card says so the moment the job is done, over the socket), so an
 * answer kept from before that, which doesn't have it, is read once more.
 */
export function useReviewOpeningFor(businessId: string | null | undefined, wanted: { invoice_id?: string; quote_id?: string; booking_id?: string }, enabled = true, expected = false) {
  const { data, isSuccess, isFetching, refetch } = useReviewEligibility(businessId, enabled);
  const opening = data?.eligible.find((offered) => (wanted.quote_id && offered.post.quote_id === wanted.quote_id)
    || (wanted.booking_id && offered.post.booking_id === wanted.booking_id)
    || (wanted.invoice_id && offered.post.invoice_id === wanted.invoice_id)) || null;
  const askedAgain = useRef(false);
  useEffect(() => {
    if (!expected || opening || askedAgain.current || !isSuccess || isFetching) return;
    askedAgain.current = true;
    void refetch();
  }, [expected, opening, isSuccess, isFetching, refetch]);
  return opening;
}
