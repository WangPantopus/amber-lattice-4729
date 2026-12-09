'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { useInfiniteQuery } from '@tanstack/react-query';
import { MoreHorizontal, ShieldCheck, Star } from 'lucide-react';
import * as api from '@pantopus/api';
import type { businessReviews } from '@pantopus/api';
import { chosenUsername } from '@pantopus/utils';
import ErrorState from '@/components/ui/ErrorState';
import ReportModal from '@/components/ui/ReportModal';
import { toast } from '@/components/ui/toast-store';
import UserAvatarLink from '@/components/user/UserAvatarLink';
import UserIdentityLink from '@/components/user/UserIdentityLink';
import { apiError } from '@/components/money/money';
import { safeHttpUrl } from '@/lib/safeHttpUrl';
import PaidCustomerPill from '@/components/reviews/PaidCustomerPill';
import { businessReviewsKey } from '@/components/reviews/useReviewOpening';
import WriteReview from './WriteReview';

const PAGE = 20;

/** The Reviews of a business's public page: the rating, a way to write one for someone who paid, and the reviews (P2). */
export default function BusinessReviews({ business, viewerId, openWrite = false, onWriteShown, onRated }: {
  business: { id: string; name: string; average_rating?: number | null; review_count?: number | null };
  viewerId?: string | null;
  /** Came here to write one (?review=1). */
  openWrite?: boolean;
  /** The review sheet has opened. */
  onWriteShown?: () => void;
  /** The business's rating after a review was posted, for the page's header. */
  onRated?: (rating: { average_rating: number; review_count: number }) => void;
}) {
  const query = useInfiniteQuery({
    queryKey: businessReviewsKey(business.id),
    queryFn: ({ pageParam }) => api.businessReviews.listReviews(business.id, { page: pageParam, limit: PAGE }),
    initialPageParam: 1,
    // An older server doesn't say: there is more while a page comes back full.
    getNextPageParam: (last, pages) => ((last.has_more ?? last.reviews.length >= PAGE) ? pages.length + 1 : undefined),
    // A return visit shows the last read at once while checking for replies the owner saved elsewhere.
    staleTime: 0,
    retry: false,
  });
  const [reporting, setReporting] = useState<string | null>(null);
  const first = query.data?.pages[0];
  const reviews = [...new Map((query.data?.pages || []).flatMap((page) => page.reviews).map((review) => [review.id, review])).values()];
  const rating = first?.average_rating ?? business.average_rating ?? 0;
  const count = first?.total ?? business.review_count ?? 0;
  const paid = first?.paid_customer_count || 0;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-app-border bg-app-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {count > 0 ? (
            <p className="text-sm text-app-text-secondary" data-testid="reviews-summary">
              <span className="text-2xl font-bold text-app-text">{rating.toFixed(1)}</span>{' '}
              from {count} {count === 1 ? 'review' : 'reviews'}{paid === 1 ? ' · 1 from a paid customer' : paid > 1 ? ` · ${paid} from paid customers` : ''}
            </p>
          ) : <p className="text-sm text-app-text-secondary">No reviews yet.</p>}
        </div>
        <WriteReview businessId={business.id} viewerId={viewerId} openNow={openWrite} onShown={onWriteShown} onRated={onRated} />
      </div>

      {query.isPending ? (
        <div className="space-y-4" role="status" aria-label="Loading reviews">
          {[0, 1, 2].map((i) => <div key={i} className="h-28 animate-pulse rounded-xl bg-app-surface-sunken" />)}
        </div>
      ) : query.isError && (
        <ErrorState title={query.data ? "Couldn't refresh reviews" : "Couldn't load reviews"} message="Check your connection and try again." onRetry={() => void query.refetch()} />
      )}

      {reviews.map((review) => (
        <ReviewCard key={review.id} review={review} businessName={business.name}
          onReport={viewerId && review.reviewer_id !== viewerId ? () => setReporting(review.id) : undefined} />
      ))}

      {query.data && reviews.length === 0 && (
        <p className="py-6 text-center text-sm text-app-text-muted">Be the first to hire {business.name}. Your review helps the next person decide.</p>
      )}
      {query.hasNextPage && (
        <button type="button" onClick={() => void query.fetchNextPage()} disabled={query.isFetchingNextPage}
          className="w-full py-2 text-sm font-semibold text-violet-700 hover:underline disabled:opacity-50">
          {query.isFetchingNextPage ? 'Loading…' : 'More reviews'}
        </button>
      )}
      {paid > 0 && (
        <p className="flex items-start gap-2 text-xs text-app-text-secondary">
          <ShieldCheck className="mt-px h-4 w-4 shrink-0" aria-hidden />
          <span>“Paid customer” means this person paid {business.name} through Pantopus before writing. A business can&apos;t add or remove it.</span>
        </p>
      )}

      <ReportModal open={reporting !== null} entityType="review" onClose={() => setReporting(null)}
        onSubmit={async (reason, details) => {
          try {
            await api.businessReviews.reportReview(reporting!, reason, details);
            toast.success('Thanks. We’ll take a look.');
          } catch (error) {
            toast.error(apiError(error).message);
            throw error;
          }
        }} />
    </div>
  );
}

function ReviewCard({ review, businessName, onReport }: { review: businessReviews.BusinessReviewItem; businessName: string; onReport?: () => void }) {
  const username = review.reviewer?.username || review.reviewer_username || null;
  const name = review.reviewer?.name || review.reviewer_name || chosenUsername(username) || 'Pantopus member';
  const avatar = review.reviewer?.profile_picture_url || review.reviewer_avatar || null;
  return (
    <article className="rounded-xl border border-app-border bg-app-surface p-5" data-testid={`review-${review.id}`}>
      <div className="flex items-start gap-3">
        <UserAvatarLink href={username ? `/${username}` : null}>
          {avatar ? <Image src={avatar} alt="" width={36} height={36} sizes="36px" quality={75} className="h-9 w-9 rounded-full object-cover" />
            : <span className="flex h-9 w-9 items-center justify-center rounded-full bg-app-surface-sunken text-sm font-semibold text-app-text-secondary">{name[0]?.toUpperCase()}</span>}
        </UserAvatarLink>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            {username ? (
              <UserIdentityLink userId={review.reviewer?.id || review.reviewer_id} username={username} displayName={name} avatarUrl={avatar}
                city={review.reviewer?.city || null} state={review.reviewer?.state || null} textClassName="text-sm font-semibold text-app-text hover:underline" />
            ) : <span className="text-sm font-semibold text-app-text">{name}</span>}
            {review.paid_customer && <PaidCustomerPill />}
          </div>
          <p className="text-xs text-app-text-secondary">{new Date(review.created_at).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</p>
        </div>
        {onReport && <ReviewMenu onReport={onReport} />}
      </div>
      <p className="mt-2 flex gap-0.5" role="img" aria-label={`${review.rating} out of 5 stars`}>
        {[1, 2, 3, 4, 5].map((n) => <Star key={n} size={15} aria-hidden className={n <= review.rating ? 'fill-amber-400 text-amber-500' : 'text-app-border-strong'} />)}
      </p>
      {review.comment && <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-app-text [overflow-wrap:anywhere]">{review.comment}</p>}
      {review.media_urls && review.media_urls.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {review.media_urls.map((url, index) => <ReviewPhoto key={url} url={url} alt={`Photo ${index + 1} with ${name}'s review`} />)}
        </div>
      )}
      {review.owner_response && (
        <div className="mt-3 rounded-lg border border-violet-200 bg-violet-50 p-3 [overflow-wrap:anywhere]">
          <p className="mb-1 text-xs font-semibold text-violet-700">Response from {businessName}</p>
          <p className="whitespace-pre-wrap text-sm text-app-text">{review.owner_response}</p>
        </div>
      )}
    </article>
  );
}

/** One of a review's files. Only what loads as a picture is drawn: a file there can be something else (a PDF). */
function ReviewPhoto({ url, alt }: { url: string; alt: string }) {
  const [unshown, setUnshown] = useState(false);
  // Like every stored link the page opens: a web address, or nothing.
  const href = safeHttpUrl(url, { sitePath: true });
  if (unshown || !href) return null;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      <Image src={url} alt={alt} width={80} height={80} sizes="80px" quality={75} className="h-20 w-20 rounded-lg object-cover" onError={() => setUnshown(true)} />
    </a>
  );
}

function ReviewMenu({ onReport }: { onReport: () => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const outside = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div className="relative -mr-2 -mt-1" ref={root}>
      <button type="button" aria-label="More about this review" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex h-8 w-8 items-center justify-center rounded-full text-app-text-secondary hover:bg-app-hover"><MoreHorizontal className="h-4 w-4" aria-hidden /></button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-10 w-36 overflow-hidden rounded-xl border border-app-border bg-app-surface shadow-lg">
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onReport(); }} className="w-full px-4 py-2.5 text-left text-sm text-app-text hover:bg-app-hover">Report</button>
        </div>
      )}
    </div>
  );
}
