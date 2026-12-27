'use client';

import { useQuery } from '@tanstack/react-query';
import { Clock } from 'lucide-react';
import { billInReview, myClaimsQuery } from '@/lib/myHomes';

/** "Sent today", "Sent yesterday", then "Sent Dec 25". */
function sentText(iso: string | null | undefined): string {
  const at = iso ? new Date(iso) : null;
  if (!at || !Number.isFinite(at.getTime())) return 'Sent';
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(new Date()) - day(at)) / 86400000);
  return days <= 0 ? 'Sent today' : days === 1 ? 'Sent yesterday' : `Sent ${at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}

/**
 * The bill or lease a person sent to prove they live at this Home, while a person at Pantopus reads it: the same words on
 * Place, its verify sheet, the document page, My Homes and Residency status, so none of them starts again from nothing.
 * Nothing when there is none, when it couldn't be read, or when Pantopus asked for something more (that has its own words).
 */
export default function DocumentInReviewNote({ homeId, className = '' }: { homeId: string; className?: string }) {
  const claim = billInReview(useQuery(myClaimsQuery()).data, homeId);
  if (!claim) return null;
  return (
    <div role="status" data-testid="document-in-review" className={`flex items-start gap-2.5 rounded-xl border border-app-border bg-app-surface-sunken px-4 py-3 text-sm ${className}`}>
      <Clock className="mt-0.5 h-4 w-4 shrink-0 text-app-text-secondary" aria-hidden="true" />
      <p className="min-w-0"><span className="block font-semibold text-app-text">We&apos;re reading your document</span>
        <span className="text-app-text-secondary">{sentText(claim.updated_at || claim.created_at)}. A person at Pantopus checks it, and we&apos;ll let you know. You don&apos;t need to send it again.</span></p>
    </div>
  );
}
