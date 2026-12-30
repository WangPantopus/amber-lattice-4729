'use client';

import { FileText, Home, ShieldCheck } from 'lucide-react';

interface BidderHistory {
  paid_task_count?: number | null;
  gigs_completed?: number | null;
  review_count?: number | null;
  average_rating?: number | null;
}

// Both offer lists get their evidence from the same bidder. Older responses
// derived "new" from an account counter and cannot prove paid work.
export function hasPaidHistory(bidder: BidderHistory | null | undefined, isNew?: boolean | null) {
  const paid = bidder?.paid_task_count;
  return typeof paid === 'number' && Number.isSafeInteger(paid) && paid >= 0
    && bidder?.gigs_completed === paid && isNew === (paid === 0);
}

export function offerHistory(bidder: BidderHistory | null | undefined, isNew?: boolean | null) {
  const paid = hasPaidHistory(bidder, isNew) ? bidder?.paid_task_count : null;
  const count = bidder?.review_count;
  const rating = bidder?.average_rating;
  return {
    work: paid == null ? null : paid === 0 ? 'New here' : `${paid} completed ${paid === 1 ? 'job' : 'jobs'}`,
    reviews: typeof count === 'number' && Number.isSafeInteger(count) && count > 0
      && typeof rating === 'number' && rating >= 1 && rating <= 5
      ? `★ ${rating.toFixed(1)} · ${count} ${count === 1 ? 'review' : 'reviews'}`
      : null,
  };
}

// A verified sign-in is not proof that the bidder lives at a verified home.
export function VerifiedHomeBadge({ verifiedHome }: { verifiedHome?: boolean }) {
  if (verifiedHome !== true) return null;
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-800">
      <Home className="h-3.5 w-3.5" aria-hidden />
      Verified home
    </span>
  );
}

interface TrustCapsuleProps {
  verifiedHome?: boolean;
  bidder?: BidderHistory | null;
  isNew?: boolean | null;
  distanceMiles?: number;
  isRecommended?: boolean;
  isLicensed?: boolean;
  isInsured?: boolean;
}

export default function TrustCapsule({
  verifiedHome,
  bidder,
  isNew,
  distanceMiles,
  isRecommended,
  isLicensed,
  isInsured,
}: TrustCapsuleProps) {
  const { work, reviews } = offerHistory(bidder, isNew);
  if (!verifiedHome && !work && !reviews && distanceMiles == null && !isRecommended && !isLicensed && !isInsured) return null;
  return (
    <div className="relative bg-app-surface-sunken rounded-lg px-3 py-2">
      {isRecommended && (
        <span className="absolute -top-2 right-2 bg-green-700 text-white text-[10px] font-bold px-2 py-0.5 rounded-full">
          Best Match
        </span>
      )}
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <VerifiedHomeBadge verifiedHome={verifiedHome} />
        {work && <span className="font-medium text-app-text-strong">{work}</span>}
        {reviews && <span className="font-medium text-app-text-strong">{reviews}</span>}
        {distanceMiles != null && (
          <span className="font-medium text-app-text-strong">
            {distanceMiles.toFixed(1)} mi away
          </span>
        )}
        {isLicensed && (
          <span className="flex items-center gap-1 text-blue-600 font-semibold">
            <FileText className="w-3.5 h-3.5" />
            Licensed
          </span>
        )}
        {isInsured && (
          <span className="flex items-center gap-1 text-purple-600 font-semibold">
            <ShieldCheck className="w-3.5 h-3.5" />
            Insured
          </span>
        )}
      </div>
    </div>
  );
}
