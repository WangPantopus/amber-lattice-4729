'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import type { businessReviews } from '@pantopus/api';
import StarPicker from './StarPicker';
import { useReviewOpeningFor } from './useReviewOpening';

const ReviewSheet = dynamic(() => import('./ReviewSheet'), { ssr: false });

/** "How was it?" and five stars, where something was paid, while the server says it can still be reviewed. */
export default function HowWasIt({ businessId, invoiceId, quoteId, bookingId, className = '', onOpen, expected = false }: {
  businessId: string;
  invoiceId?: string;
  quoteId?: string;
  bookingId?: string;
  className?: string;
  /** Where the sheet is drawn by someone else (a conversation, whose rows come and go). */
  onOpen?: (opening: businessReviews.ReviewOpening, stars: number) => void;
  /** The server already says this can be reviewed now (a quote's card): what was read before that is read again. */
  expected?: boolean;
}) {
  const opening = useReviewOpeningFor(businessId, { invoice_id: invoiceId, quote_id: quoteId, booking_id: bookingId }, true, expected);
  const [sheet, setSheet] = useState<{ opening: businessReviews.ReviewOpening; stars: number } | null>(null);
  if (!opening && !sheet) return null;
  return (
    <div className={className} data-testid="how-was-it">
      <p className="text-sm font-semibold text-app-text">How was it?</p>
      <StarPicker value={0} size={26} label="How was it?"
        onChange={(stars) => { if (!opening) return; if (onOpen) onOpen(opening, stars); else setSheet({ opening, stars }); }} />
      {sheet && <ReviewSheet businessId={businessId} opening={sheet.opening} stars={sheet.stars} onClose={() => setSheet(null)} />}
    </div>
  );
}
