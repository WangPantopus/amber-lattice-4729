'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useReviewEligibility } from '@/components/reviews/useReviewOpening';

const ReviewSheet = dynamic(() => import('@/components/reviews/ReviewSheet'), { ssr: false });

/** "Write a review" on a business's page, for someone the server says may; `openNow` (?review=1) opens it at once. */
export default function WriteReview({ businessId, viewerId, openNow = false, onShown, onRated }: {
  businessId: string;
  viewerId?: string | null;
  openNow?: boolean;
  /** The sheet has opened: whoever asked for it (`openNow`) needn't ask again. */
  onShown?: () => void;
  onRated?: (rating: { average_rating: number; review_count: number }) => void;
}) {
  const { data: eligibility, isFetching } = useReviewEligibility(businessId, Boolean(viewerId));
  const opening = eligibility?.eligible[0];
  const [open, setOpen] = useState(openNow);
  useEffect(() => { if (openNow) setOpen(true); }, [openNow]);
  const shown = open && Boolean(opening);
  useEffect(() => { if (shown) onShown?.(); }, [shown, onShown]);
  // Asked to open with nothing to review, once the server has said so: the ask is over. Left standing, the sheet
  // would open by itself the day there is something (a bill paid in another tab), with nobody having tapped.
  const nothingToOpen = open && !opening && Boolean(eligibility) && !isFetching;
  useEffect(() => {
    if (!nothingToOpen) return;
    setOpen(false);
    onShown?.();
  }, [nothingToOpen, onShown]);
  if (!opening) {
    const mine = eligibility?.my_review;
    return mine ? <p className="mt-2 text-xs text-app-text-secondary">You reviewed this on {new Date(mine.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}.</p> : null;
  }
  return (
    <>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        {opening.detail_text && <p className="text-sm text-app-text-secondary">{opening.detail_text}</p>}
        <button type="button" onClick={() => setOpen(true)} data-testid="write-review"
          className="h-10 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700">Write a review</button>
      </div>
      {open && <ReviewSheet businessId={businessId} opening={opening} onClose={() => setOpen(false)} onPosted={(result) => onRated?.(result.business)} />}
    </>
  );
}
