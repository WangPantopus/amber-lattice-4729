'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useReviewEligibility } from '@/components/reviews/useReviewOpening';

const ReviewSheet = dynamic(() => import('@/components/reviews/ReviewSheet'), { ssr: false });

/**
 * "Write a review" on a business's page, for someone the server says may; `openNow` (?review=1) opens it at once. Somebody who answered as a guest already, in private, isn't
 * asked again: for them it stands there quietly, and only their own press on it opens anything.
 */
export default function WriteReview({ businessId, viewerId, openNow = false, onShown, onRated }: {
  businessId: string;
  viewerId?: string | null;
  openNow?: boolean;
  /** The sheet has opened: whoever asked for it (`openNow`) needn't ask again. */
  onShown?: () => void;
  onRated?: (rating: { average_rating: number; review_count: number }) => void;
}) {
  const { data: eligibility, isFetching } = useReviewEligibility(businessId, Boolean(viewerId));
  const asked = eligibility?.eligible[0];
  const answered = asked ? undefined : eligibility?.answered?.[0];
  const opening = asked ?? answered;
  const [open, setOpen] = useState(openNow);
  // By hand, and not by a link or a notice.
  const [pressed, setPressed] = useState(false);
  useEffect(() => { if (openNow) setOpen(true); }, [openNow]);
  const shown = open && Boolean(asked || (pressed && answered));
  useEffect(() => { if (shown) onShown?.(); }, [shown, onShown]);
  // Asked to open with nothing to review, once the server has said so: the ask is over. Left standing, the sheet
  // would open by itself the day there is something (a bill paid in another tab), with nobody having tapped.
  const nothingToOpen = open && !shown && Boolean(eligibility) && !isFetching;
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
        {answered ? <p className="text-sm text-app-text-secondary">A review here is for everybody to read. What you said in private doesn&apos;t go along.</p>
          : opening.detail_text && <p className="text-sm text-app-text-secondary">{opening.detail_text}</p>}
        <button type="button" onClick={() => { setPressed(true); setOpen(true); }} data-testid="write-review"
          className={answered ? 'min-h-11 text-sm font-semibold text-app-link hover:underline' : 'h-10 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700'}>Write a review</button>
      </div>
      {shown && <ReviewSheet businessId={businessId} opening={opening} onClose={() => { setOpen(false); setPressed(false); }} onPosted={(result) => onRated?.(result.business)} />}
    </>
  );
}
