'use client';

import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ImagePlus, X } from 'lucide-react';
import * as api from '@pantopus/api';
import type { businessReviews } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { toast } from '@/components/ui/toast-store';
import { apiError } from '@/components/money/money';
import StarPicker from './StarPicker';
import { refreshReviews } from './useReviewOpening';

const MAX_PHOTOS = 5;
const GONE = new Set(['OWN_BUSINESS', 'REVIEW_NOT_FOUND', 'REVIEW_NOT_ALLOWED']);

/** Writing a review of a business one paid: stars, and words and photos for those who want to add them. */
export default function ReviewSheet({ businessId, opening, stars = 0, onClose, onPosted }: {
  businessId: string;
  opening: businessReviews.ReviewOpening;
  /** The stars already picked where the sheet was opened from. */
  stars?: number;
  onClose: () => void;
  onPosted?: (result: Awaited<ReturnType<typeof api.businessReviews.postReview>>) => void;
}) {
  const queryClient = useQueryClient();
  const [rating, setRating] = useState(stars);
  const [comment, setComment] = useState('');
  const [photos, setPhotos] = useState<{ file: File; url: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const photosRef = useRef(photos);
  photosRef.current = photos;
  useEffect(() => () => photosRef.current.forEach((photo) => URL.revokeObjectURL(photo.url)), []);

  const post = async () => {
    if (!rating) { setProblem('Pick how many stars.'); return; }
    setBusy(true);
    setProblem('');
    try {
      const result = await api.businessReviews.postReview(opening, { rating, ...(comment.trim() ? { comment: comment.trim() } : {}) });
      let photosFailed = false;
      if (photos.length) {
        await api.upload.uploadReviewMedia(result.review.id, photos.map((photo) => photo.file)).catch(() => { photosFailed = true; });
      }
      refreshReviews(queryClient, businessId);
      onPosted?.(result);
      if (photosFailed) toast.error("Your review is posted, but its photos didn't upload.");
      else toast.success('Thanks for your review.');
      onClose();
    } catch (error) {
      const refused = apiError(error);
      // Not (or no longer) theirs to review: the offer goes away, with the server's reason. Anything else keeps the words.
      if (refused.status === 409 || GONE.has(refused.code || '')) {
        refreshReviews(queryClient, businessId);
        toast.error(refused.message);
        onClose();
        return;
      }
      setProblem(refused.message);
      setBusy(false);
    }
  };

  return (
    <BottomSheet open onClose={() => { if (!busy) onClose(); }} title={opening.prompt} subhead={opening.detail_text || undefined}
      footer={(
        <div className="space-y-2">
          {problem && <p role="alert" className="text-sm text-red-600">{problem}</p>}
          <button type="button" onClick={() => void post()} disabled={busy} data-testid="review-post"
            className="h-11 w-full rounded-lg bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
            {busy ? 'Posting…' : 'Post review'}
          </button>
        </div>
      )}>
      <div className="space-y-4" data-testid="review-sheet">
        <div className="flex justify-center"><StarPicker value={rating} onChange={(n) => { setRating(n); setProblem(''); }} /></div>
        <div>
          <label htmlFor="review-comment" className="mb-1 block text-xs text-app-text-secondary">Tell others how it went (optional)</label>
          <textarea id="review-comment" rows={4} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)}
            className="w-full resize-none rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text focus:outline-none focus:ring-1 focus:ring-violet-500 sm:text-sm" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {photos.map((photo, index) => (
            <div key={photo.url} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element -- a photo picked on this device */}
              <img src={photo.url} alt={`Photo ${index + 1}`} className="h-16 w-16 rounded-lg object-cover" />
              <button type="button" aria-label={`Remove photo ${index + 1}`} onClick={() => { URL.revokeObjectURL(photo.url); setPhotos(photos.filter((p) => p !== photo)); }}
                className="absolute -right-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white"><X className="h-3.5 w-3.5" aria-hidden /></button>
            </div>
          ))}
          {photos.length < MAX_PHOTOS && (
            <button type="button" onClick={() => picker.current?.click()}
              className="flex h-9 items-center gap-1.5 rounded-full border border-app-border px-3 text-sm font-medium text-app-text hover:bg-app-hover">
              <ImagePlus className="h-4 w-4" aria-hidden /> Add photos
            </button>
          )}
          <input ref={picker} type="file" accept="image/*" multiple className="hidden" onChange={(e) => {
            const added = Array.from(e.target.files || []).filter((file) => file.type.startsWith('image/') && file.size > 0 && file.size <= 10 * 1024 * 1024);
            e.target.value = '';
            setPhotos((now) => [...now, ...added.map((file) => ({ file, url: URL.createObjectURL(file) }))].slice(0, MAX_PHOTOS));
          }} />
        </div>
        <p className="text-xs text-app-text-muted">
          {opening.paid_customer ? 'Your review is public and marked “Paid customer”.' : 'Your review is public.'}
        </p>
      </div>
    </BottomSheet>
  );
}
