'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import * as api from '@pantopus/api';
import type { businessReviews } from '@pantopus/api';
import { useReviewEligibility } from '@/components/reviews/useReviewOpening';

const ReviewSheet = dynamic(() => import('@/components/reviews/ReviewSheet'), { ssr: false });

type ReviewOpening = businessReviews.ReviewOpening;
const same = (a: ReviewOpening, b: ReviewOpening) => a.source === b.source
  && Object.keys({ ...a.post, ...b.post }).every((key) => a.post[key] === b.post[key]);

/** Why the review being written can't be sent any more, or undefined: its job isn't offered now as it was when the sheet opened. */
function overNow({ opening, inPrivate }: { opening: ReviewOpening; inPrivate: boolean }, now?: businessReviews.ReviewEligibility) {
  if (!now) return undefined;
  const has = (list?: ReviewOpening[]) => Boolean(list?.some((one) => same(one, opening)));
  if (has(inPrivate ? now.answered : now.eligible)) return undefined;
  if (!inPrivate && has(now.answered)) return 'You answered this in private meanwhile, so this review can’t be sent. If you still want one for everybody, close this and press “Write a review”.';
  return 'This can’t be reviewed from here any more, so there is nothing to send. Your words stay here until you close this.';
}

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
  // What the sheet stands open for, as it was at that moment. It stays that until the sheet is closed, whatever the page reads meanwhile.
  const about = { businessId, viewerId };
  const [writing, setWriting] = useState<{ opening: ReviewOpening; inPrivate: boolean; about: typeof about } | null>(null);
  // Nobody but its writer ever finds it: signed out, or somebody else or another business here, and it is thrown away. While the page only reads once
  // more who is signed in it is kept out of sight. (A session that ends or changes also takes the whole page's state with it, lib/query-provider.tsx.)
  if (writing && (!api.getAuthToken() || writing.about.businessId !== businessId || (viewerId && writing.about.viewerId !== viewerId))) setWriting(null);
  // A link or a notice asks for the sheet: that opens what the server offers, and never what was answered in private.
  const [wanted, setWanted] = useState(openNow);
  useEffect(() => { if (openNow) setWanted(true); }, [openNow]);
  useEffect(() => {
    // With nothing to review, once the server has said so, the ask is over. Left standing, the sheet would open by itself the day there is something
    // (a bill paid in another tab), with nobody having tapped.
    if (!wanted || (!asked && (!eligibility || isFetching))) return;
    if (asked) setWriting((now) => now ?? { opening: asked, inPrivate: false, about: { businessId, viewerId } });
    setWanted(false);
    onShown?.();
  }, [wanted, asked, eligibility, isFetching, onShown, businessId, viewerId]);

  const mine = eligibility?.my_review;
  // The sheet keeps its place here, so that a draft and its photos outlive everything that changes above it.
  return (
    <>
      {opening ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          {answered ? <p className="text-sm text-app-text-secondary">A review here is for everybody to read. What you said in private doesn&apos;t go along.</p>
            : opening.detail_text && <p className="text-sm text-app-text-secondary">{opening.detail_text}</p>}
          <button type="button" onClick={() => { setWanted(false); setWriting({ opening, inPrivate: Boolean(answered), about }); }} data-testid="write-review"
            className={answered ? 'min-h-11 text-sm font-semibold text-app-link hover:underline' : 'h-10 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700'}>Write a review</button>
        </div>
      ) : mine && (
        <p className="mt-2 text-xs text-app-text-secondary">You reviewed this on {new Date(mine.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}.</p>
      )}
      {writing && <ReviewSheet businessId={businessId} opening={writing.opening} over={overNow(writing, eligibility)} hidden={writing.about.viewerId !== viewerId} onClose={() => setWriting(null)} onPosted={(result) => onRated?.(result.business)} />}
    </>
  );
}
