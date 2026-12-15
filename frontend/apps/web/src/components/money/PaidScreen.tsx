'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Star } from 'lucide-react';
import { businessReviews, type businessMoney } from '@pantopus/api';
import QuoteLines from './QuoteLines';
import { apiError } from './money';

/** C2, the green paid screen a customer shows the staff: what was paid, by whom, when, the receipt, and a 1-tap verified review. */
export default function PaidScreen({ paid, guest = false, invoiceId = paid.review?.invoice_id }: {
  paid: businessMoney.PaidScreen;
  /** What was paid, for its receipt as a PDF. */
  invoiceId?: string;
  /** Paid without an account: nothing here may lead to a page that needs one. */
  guest?: boolean;
}) {
  const refunded = paid.state === 'refunded';
  // Opens the payer's chat with the business, its first message already written with the payment's reference.
  const chat = `/app/chat/conversation/${encodeURIComponent(paid.problem.business_user_id)}?start=${encodeURIComponent(paid.problem.prefill)}`;

  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [reviewError, setReviewError] = useState('');
  const [submitted, setSubmitted] = useState(Boolean(paid.review?.already_reviewed));

  const canReview = !guest && !refunded && Boolean(paid.review?.eligible) && !submitted;

  const submitReview = async () => {
    const postPayload = paid.review?.post || (paid.review?.invoice_id ? { invoice_id: paid.review.invoice_id } : null);
    if (!postPayload || stars < 1 || submitting) return;
    setSubmitting(true);
    setReviewError('');
    try {
      await businessReviews.postReview(
        { post: postPayload },
        { rating: stars, comment: comment.trim() || undefined },
      );
      setSubmitted(true);
    } catch (err) {
      setReviewError(apiError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section aria-label="Payment" className={`overflow-hidden rounded-2xl border ${refunded ? 'border-app-border' : 'border-emerald-200'}`}>
      <div className={`flex flex-col items-center px-6 py-8 text-center ${refunded ? 'bg-app-surface' : 'bg-emerald-600 text-white'}`}>
        <CheckCircle2 className="h-16 w-16" aria-hidden />
        <p className="mt-3 text-3xl font-extrabold tabular-nums">{refunded ? 'Refunded' : paid.amount_text}</p>
        <p className="mt-1 text-lg font-semibold">{paid.payer}</p>
        <p className={`text-sm ${refunded ? 'text-app-text-secondary' : 'text-emerald-50'}`}>{paid.business_name} · {paid.paid_text}</p>
        {!refunded && <p className="mt-4 rounded-full bg-white/20 px-4 py-1.5 text-sm font-semibold">{paid.show_staff_text}</p>}
      </div>

      {canReview && (
        <div className="border-b border-app-border bg-app-surface px-5 py-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-app-text">{paid.review?.prompt || `How was ${paid.business_name}?`}</p>
            {paid.review?.paid_customer && (
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                ✓ Verified paying customer
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Star rating">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={stars === n}
                aria-label={`${n} ${n === 1 ? 'star' : 'stars'}`}
                onClick={() => { setStars(n); setReviewError(''); }}
                className="rounded-lg p-1 transition hover:scale-110"
              >
                <Star className={`h-7 w-7 ${n <= stars ? 'fill-amber-400 text-amber-400' : 'text-app-text-muted'}`} />
              </button>
            ))}
          </div>
          {stars > 0 && (
            <div className="space-y-2.5">
              <textarea
                rows={2}
                maxLength={2000}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Optional note for neighbors (on time, quality, price)…"
                className="w-full rounded-xl border border-app-border bg-app-surface-raised px-3 py-2 text-sm text-app-text outline-none focus:border-emerald-600"
              />
              {reviewError && <p role="alert" className="text-xs text-red-600">{reviewError}</p>}
              <button
                type="button"
                disabled={submitting}
                onClick={() => void submitReview()}
                className="h-10 w-full rounded-xl bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {submitting ? 'Posting…' : 'Post verified review'}
              </button>
            </div>
          )}
        </div>
      )}

      {!refunded && submitted && paid.review && (
        <div className="border-b border-app-border bg-emerald-50/60 px-5 py-3 text-sm font-medium text-emerald-800">
          ✓ Your verified paying-customer review is live on {paid.business_name}’s page.
        </div>
      )}

      <div className="space-y-3 bg-app-surface px-5 py-4">
        <QuoteLines lines={paid.lines} />
        <p className="text-xs text-app-text-secondary">Paid with {paid.method_text} · Ref {paid.reference}</p>
        {paid.refunded_text && <p className="text-sm text-app-text">{paid.refunded_text}</p>}
        {!guest && paid.receipt && (paid.receipt.link
          ? <Link href={paid.receipt.link} className="block text-sm font-medium text-emerald-700 hover:underline">{paid.receipt.text}</Link>
          : <p className="text-sm text-app-text-secondary">{paid.receipt.text}</p>)}
        {!guest && invoiceId && (
          <a href={`/api/invoices/${encodeURIComponent(invoiceId)}/receipt.pdf?download=1`} download className="block text-sm font-medium text-emerald-700 hover:underline" data-testid="receipt-pdf">
            Download receipt (PDF)
          </a>
        )}
        {/* A guest has no chat: the business's own address, where it has one. */}
        {paid.problem.mailto
          ? <a href={paid.problem.mailto} className="block text-sm text-app-text-secondary underline">{paid.problem.text}</a>
          : !guest && <Link href={chat} className="block text-sm text-app-text-secondary underline">{paid.problem.text}</Link>}
      </div>
    </section>
  );
}
