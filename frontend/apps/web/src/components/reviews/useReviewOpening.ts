'use client';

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

/** The opening for one bill or quote, once the server offers it ({ invoice_id } or { quote_id }). */
export function useReviewOpeningFor(businessId: string | null | undefined, wanted: { invoice_id?: string; quote_id?: string }, enabled = true) {
  const eligibility = useReviewEligibility(businessId, enabled);
  return eligibility.data?.eligible.find((opening) => (wanted.quote_id && opening.post.quote_id === wanted.quote_id)
    || (wanted.invoice_id && opening.post.invoice_id === wanted.invoice_id)) || null;
}
