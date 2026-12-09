// ============================================================
// REVIEWS OF A BUSINESS (Wave C): written by someone who paid it (an invoice, a quote) or kept a booking, marked
// "Paid customer" by the server. backend/routes/reviews.js. Clients never work out who may review, the source or the
// rating. Reviews after a task stay in endpoints/reviews.ts.
// ============================================================

import { get, post } from '../client';

/** Something this person can review at a business now. `post` is sent back as it is. */
export interface ReviewOpening {
  source: string;
  post: Record<string, string>;
  /** "How was Marlow & Co.?" */
  prompt: string;
  /** "You paid $320.00 on Dec 3" */
  detail_text: string | null;
  happened_at: string;
  closes_at: string;
  paid_customer: boolean;
}

export interface MyBusinessReview {
  id: string;
  rating: number;
  comment: string | null;
  created_at: string;
  paid_customer: boolean;
  owner_response: string | null;
}

export interface ReviewEligibility {
  business_id: string;
  eligible: ReviewOpening[];
  my_review: MyBusinessReview | null;
}

export const getEligible = (businessId: string) =>
  get<ReviewEligibility>('/api/reviews/eligible', { business_id: businessId });

export interface SavedBusinessReview extends MyBusinessReview {
  source: string;
  reviewer_id: string;
  reviewee_id: string;
  media_urls: string[];
  owner_responded_at: string | null;
}

/** Safe to retry: the same review sent again answers the saved one. */
export const postReview = (opening: Pick<ReviewOpening, 'post'>, data: { rating: number; comment?: string }) =>
  post<{ review: SavedBusinessReview; business: { id: string; average_rating: number; review_count: number }; already_saved?: boolean }>(
    '/api/reviews', { ...opening.post, ...data });

export const reportReview = (reviewId: string, reason: string, details?: string) =>
  post<{ message: string; already_reported?: boolean }>(`/api/reviews/${encodeURIComponent(reviewId)}/report`, { reason, ...(details ? { details } : {}) });

/** One review in a business's public list. Task reviews are in it too. */
export interface BusinessReviewItem {
  id: string;
  rating: number;
  comment: string | null;
  owner_response?: string | null;
  created_at: string;
  reviewer_id: string;
  reviewer_name: string;
  reviewer_avatar: string | null;
  reviewer_username: string | null;
  reviewer?: { id: string; username: string | null; name?: string | null; profile_picture_url?: string | null; city?: string | null; state?: string | null } | null;
  media_urls?: string[];
  source?: string;
  /** Absent from older servers: no mark. */
  paid_customer?: boolean;
}

export interface BusinessReviewList {
  reviews: BusinessReviewItem[];
  total: number;
  average_rating: number;
  paid_customer_count?: number;
  distribution?: Record<string, number>;
  has_more?: boolean;
  page: number;
  limit: number;
}

export const listReviews = (businessId: string, params?: { page?: number; limit?: number }) =>
  get<BusinessReviewList>(`/api/reviews/user/${encodeURIComponent(businessId)}`, params);
