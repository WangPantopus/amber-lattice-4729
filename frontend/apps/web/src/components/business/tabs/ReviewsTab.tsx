import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import UserIdentityLink from '@/components/user/UserIdentityLink';
import PaidCustomerPill from '@/components/reviews/PaidCustomerPill';

interface ReviewsTabProps {
  businessId: string;
  businessName: string;
  /** reviews.respond: may answer a review, and change the answer. */
  canRespond: boolean;
}

const PAGE_SIZE = 20;
const MAX_RESPONSE = 2000;

export default function ReviewsTab({ businessId, businessName, canRespond }: ReviewsTabProps) {
  const [loading, setLoading] = useState(true);
  const [responding, setResponding] = useState<string | null>(null);
  const [responseText, setResponseText] = useState('');
  const [sending, setSending] = useState(false);
  const [ratingFilter, setRatingFilter] = useState<number | ''>('');
  const [reviews, setReviews] = useState<Record<string, any>[]>([]);
  const [summary, setSummary] = useState<{ total: number; average_rating: number }>({ total: 0, average_rating: 0 });
  // A failed read is not "No reviews yet": a role without review access gets a 403.
  const [loadFailure, setLoadFailure] = useState<'forbidden' | 'failed' | null>(null);

  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const [page, setPage] = useState(1);
  // A slow answer for an earlier filter never replaces the one on screen.
  const latest = useRef(0);

  const loadReviews = useCallback(async () => {
    const mine = ++latest.current;
    setLoading(true);
    setLoadingMore(false);
    setMoreFailed(false);
    try {
      const res = await api.businesses.getBusinessReviews(businessId, { limit: PAGE_SIZE, ...(ratingFilter ? { rating: ratingFilter } : {}) });
      if (mine !== latest.current) return;
      setReviews(res.reviews || []);
      setPage(1);
      setSummary({
        total: res.total || 0,
        average_rating: res.average_rating || 0,
      });
      setLoadFailure(null);
    } catch (e: unknown) {
      if (mine !== latest.current) return;
      setLoadFailure((e as { statusCode?: number } | null)?.statusCode === 403 ? 'forbidden' : 'failed');
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [businessId, ratingFilter]);

  useEffect(() => {
    void loadReviews();
  }, [loadReviews]);

  const hasMore = page * PAGE_SIZE < summary.total;
  const loadMore = async () => {
    const mine = latest.current;
    setLoadingMore(true);
    setMoreFailed(false);
    try {
      const res = await api.businesses.getBusinessReviews(businessId, { page: page + 1, limit: PAGE_SIZE, ...(ratingFilter ? { rating: ratingFilter } : {}) });
      if (mine !== latest.current) return;
      // A review written since the first page pushes the others down one: the last of it comes again here.
      setReviews((shown) => {
        const ids = new Set(shown.map((review) => review.id));
        return [...shown, ...(res.reviews || []).filter((review) => !ids.has(review.id))];
      });
      setPage((now) => now + 1);
      setSummary((now) => ({ ...now, total: res.total || 0 }));
    } catch {
      if (mine === latest.current) setMoreFailed(true);
    } finally {
      if (mine === latest.current) setLoadingMore(false);
    }
  };

  const submitResponse = async (reviewId: string) => {
    const text = responseText.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      // Changing a reply isn't told to the customer again; the first one is.
      if (reviews.find((review) => review.id === reviewId)?.owner_response) await api.businessReviews.editReply(businessId, reviewId, text);
      else await api.businesses.respondToReview(businessId, reviewId, { response: text });
      // Changed in place, so the pages read so far stay on screen.
      setReviews((shown) => shown.map((review) => (review.id === reviewId ? { ...review, owner_response: text } : review)));
      setResponding(null);
      setResponseText('');
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to save response';
      toast.error(msg);
    } finally {
      setSending(false);
    }
  };

  const removeResponse = async (reviewId: string) => {
    if (!(await confirmStore.open({
      title: 'Remove your response?', description: 'It leaves your page right away. The review stays.', confirmLabel: 'Remove', variant: 'destructive',
    }))) return;
    setSending(true);
    try {
      await api.businessReviews.removeReply(businessId, reviewId);
      setReviews((shown) => shown.map((review) => (review.id === reviewId ? { ...review, owner_response: null } : review)));
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to remove the response');
    } finally {
      setSending(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-xl border border-app bg-surface p-6 text-center text-app-secondary">
        Loading reviews...
      </div>
    );
  }

  if (loadFailure) {
    return (
      <div className="rounded-xl border border-app bg-surface p-6 text-center">
        <p className="text-sm font-medium text-app mb-1">
          {loadFailure === 'forbidden' ? "Your role can't see reviews" : "Couldn't load reviews"}
        </p>
        {loadFailure === 'forbidden' ? (
          <p className="text-xs text-app-secondary">The business owner can change your role.</p>
        ) : (
          <button onClick={() => void loadReviews()} className="text-sm text-violet-600 hover:underline">
            Try again
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-app bg-surface p-5 flex items-center justify-between gap-4">
        <div>
          <div className="text-sm font-semibold text-app">Reviews</div>
          <div className="text-xs text-app-secondary mt-0.5">
            {summary.total} total · {summary.average_rating ? summary.average_rating.toFixed(2) : '0.00'} avg
          </div>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={ratingFilter}
            onChange={(e) => setRatingFilter(e.target.value ? Number(e.target.value) : '')}
            aria-label="Filter by rating"
            className="rounded-lg border border-app-strong px-2 py-1.5 text-sm"
          >
            <option value="">All ratings</option>
            <option value="5">5 stars</option>
            <option value="4">4 stars</option>
            <option value="3">3 stars</option>
            <option value="2">2 stars</option>
            <option value="1">1 star</option>
          </select>
          <button onClick={() => void loadReviews()} className="px-3 py-1.5 rounded-lg border border-app-strong text-sm text-app-strong hover:bg-surface-raised">
            Refresh
          </button>
        </div>
      </div>

      {reviews.length === 0 ? (
        <div className="rounded-xl border border-app bg-surface p-6 text-center text-app-secondary">
          {ratingFilter ? `No ${ratingFilter}-star reviews.` : 'No reviews yet.'}
        </div>
      ) : (
        <div className="space-y-3">
          {reviews.map((review) => (
            <div key={review.id} className="rounded-xl border border-app bg-surface p-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <UserIdentityLink
                    userId={review.reviewer_id}
                    username={review.reviewer_username}
                    displayName={review.reviewer_name || 'Reviewer'}
                    avatarUrl={review.reviewer_avatar}
                    textClassName="text-sm font-semibold text-app hover:underline"
                  />
                  <div className="text-xs text-app-secondary">
                    {review.gig_title ? `${review.gig_title} · ` : ''}
                    {review.created_at ? new Date(review.created_at).toLocaleDateString() : ''}
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
                {review.paid_customer && <PaidCustomerPill />}
                <div className="text-yellow-500 text-sm">
                  {'★'.repeat(review.rating || 0)}
                  <span className="text-app-muted">{'★'.repeat(5 - (review.rating || 0))}</span>
                </div>
                </div>
              </div>

              {review.comment && (
                <p className="text-sm text-app-strong mt-2 whitespace-pre-wrap">{review.comment}</p>
              )}

              {responding === review.id ? (
                <div className="mt-3 space-y-2">
                  <textarea
                    rows={3}
                    value={responseText}
                    onChange={(e) => setResponseText(e.target.value)}
                    maxLength={MAX_RESPONSE}
                    aria-label="Your response"
                    autoFocus
                    className="w-full rounded-lg border border-app-strong px-3 py-2 text-sm resize-none"
                    placeholder="Write a response..."
                  />
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => void submitResponse(review.id)}
                      disabled={sending || !responseText.trim()}
                      className="px-3 py-1.5 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 disabled:opacity-50"
                    >
                      {sending ? 'Saving…' : review.owner_response ? 'Save response' : 'Send response'}
                    </button>
                    <button
                      onClick={() => { setResponding(null); setResponseText(''); }}
                      disabled={sending}
                      className="px-3 py-1.5 rounded-lg border border-app-strong text-sm text-app-strong hover:bg-surface-raised disabled:opacity-50"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : review.owner_response ? (
                <div className="mt-3 rounded-lg border border-violet-200 bg-violet-50 p-3">
                  <div className="text-[11px] font-semibold text-violet-700 mb-1">Response from {businessName}</div>
                  <div className="text-sm text-app-strong whitespace-pre-wrap">{review.owner_response}</div>
                  {canRespond && (
                    <div className="mt-2 flex gap-4">
                      <button
                        onClick={() => { setResponding(review.id); setResponseText(review.owner_response); }}
                        disabled={sending}
                        className="text-sm text-violet-600 hover:underline disabled:opacity-50"
                      >
                        Edit
                      </button>
                      <button
                        onClick={() => void removeResponse(review.id)}
                        disabled={sending}
                        aria-label="Remove your response"
                        className="text-sm text-red-600 hover:underline disabled:opacity-50"
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </div>
              ) : canRespond && (
                <button
                  onClick={() => { setResponding(review.id); setResponseText(''); }}
                  className="mt-3 text-sm text-violet-600 hover:underline"
                >
                  Respond
                </button>
              )}
            </div>
          ))}
          {moreFailed && <p role="alert" className="text-center text-sm text-app-secondary">We couldn&apos;t load more reviews.</p>}
          {hasMore && (
            <button onClick={() => void loadMore()} disabled={loadingMore} className="w-full py-3 text-sm font-medium text-violet-600 hover:underline disabled:opacity-50">
              {loadingMore ? 'Loading…' : moreFailed ? 'Try again' : 'Load more reviews'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
