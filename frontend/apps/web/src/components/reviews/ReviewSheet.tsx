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
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
// The pictures the server takes (its upload refuses the rest, an SVG among them, after the review is posted).
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/heic', 'image/heif']);
const GONE = new Set(['OWN_BUSINESS', 'REVIEW_NOT_FOUND', 'REVIEW_NOT_ALLOWED']);

type Posted = Awaited<ReturnType<typeof api.businessReviews.postReview>>;

/** Writing a review of a business one paid: stars, and words and photos for those who want to add them. */
export default function ReviewSheet({ businessId, opening, over, hidden = false, stars = 0, onClose, onPosted }: {
  businessId: string;
  opening: businessReviews.ReviewOpening;
  /** Why this opening can't be reviewed any more, once that is known. The words stay, and nothing is sent. */
  over?: string;
  /** Shows nothing and sends nothing, and keeps what was written: while the page doesn't know who is looking. */
  hidden?: boolean;
  /** The stars already picked where the sheet was opened from. */
  stars?: number;
  onClose: () => void;
  onPosted?: (result: Posted) => void;
}) {
  const queryClient = useQueryClient();
  // What is written here is this session's alone. After a sign-out or a switch, here or in another tab, nothing more goes out and nothing is said.
  const [session] = useState(() => api.authSessionMarker());
  const isTheirs = () => api.authSessionMarker() === session;
  const [rating, setRating] = useState(stars);
  const [comment, setComment] = useState('');
  const [photos, setPhotos] = useState<{ file: File; url: string }[]>([]);
  // Why some of what was picked isn't among the photos.
  const [leftOut, setLeftOut] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  // The saved review, once it is posted. Its photos go up after it: if they don't, the sheet stays for another try,
  // since a posted review is offered nowhere again.
  const [posted, setPosted] = useState<Posted | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const photosRef = useRef(photos);
  photosRef.current = photos;
  useEffect(() => () => photosRef.current.forEach((photo) => URL.revokeObjectURL(photo.url)), []);

  // The offers and the lists are read again only on the way out: whatever opened this sheet may draw it from them.
  // Leaving the page with the review posted and the sheet still up (its photos didn't go) is a way out too, or the
  // offer kept from before would still be drawn for a review that is already posted.
  const unread = useRef(false);
  useEffect(() => () => { if (unread.current) refreshReviews(queryClient, businessId); }, [queryClient, businessId]);
  const finish = (result: Posted, photosSent: boolean) => {
    unread.current = false;
    refreshReviews(queryClient, businessId);
    onPosted?.(result);
    toast.success(photosSent ? 'Thanks for your review.' : 'Your review is posted, without its photos.');
    onClose();
  };

  // Once it is posted, or while it is on its way, it isn't offered any more because of this very review.
  const stopped = !posted && !busy ? over : undefined;

  const post = async () => {
    if (stopped || hidden || !isTheirs()) return;
    if (!posted && !rating) { setProblem('Pick how many stars.'); return; }
    setBusy(true);
    setProblem('');
    let result = posted;
    if (!result) {
      try {
        result = await api.businessReviews.postReview(opening, { rating, ...(comment.trim() ? { comment: comment.trim() } : {}) });
        if (!isTheirs()) return;
        setPosted(result);
        unread.current = true;
      } catch (error) {
        if (!isTheirs()) return;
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
        return;
      }
    }
    if (photos.length) {
      try {
        // The same files again are safe: the server keeps the ones it already has.
        await api.upload.uploadReviewMedia(result.review.id, photos.map((photo) => photo.file));
      } catch (error) {
        if (!isTheirs()) return;
        const refused = apiError(error);
        setProblem(refused.status && refused.status < 500 ? `Your review is posted. ${refused.message}`
          : 'Your review is posted, but its photos didn’t upload. Check your connection and try again.');
        setBusy(false);
        return;
      }
    }
    if (isTheirs()) finish(result, true);
  };

  const close = () => {
    if (busy) return;
    if (posted) finish(posted, photos.length === 0);
    else onClose();
  };

  const addPhotos = (picked: File[]) => {
    const fine = picked.filter((file) => PHOTO_TYPES.has(file.type) && file.size > 0 && file.size <= MAX_PHOTO_BYTES);
    const taken = fine.slice(0, Math.max(0, MAX_PHOTOS - photos.length));
    const refused = picked.length - fine.length;
    const over = fine.length - taken.length;
    setLeftOut([
      refused > 0 ? `${refused === 1 ? 'One file was' : `${refused} files were`} left out: photos only, up to 10 MB each.` : '',
      over > 0 ? `A review takes up to ${MAX_PHOTOS} photos: ${over === 1 ? 'one was' : `${over} were`} left out.` : '',
    ].filter(Boolean).join(' '));
    if (taken.length) setPhotos([...photos, ...taken.map((file) => ({ file, url: URL.createObjectURL(file) }))]);
  };

  if (hidden) return null;
  return (
    <BottomSheet open onClose={close} title={opening.prompt} subhead={opening.detail_text || undefined}
      footer={(
        <div className="space-y-2">
          {(stopped || problem) && <p role="alert" className="text-sm text-red-600" data-testid={stopped ? 'review-over' : undefined}>{stopped || problem}</p>}
          <button type="button" onClick={() => void post()} disabled={busy || Boolean(stopped)} data-testid="review-post"
            className="h-11 w-full rounded-lg bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
            {!posted ? (busy ? 'Posting…' : 'Post review') : busy ? 'Sending…' : photos.length ? 'Send the photos again' : 'Done'}
          </button>
          {posted && photos.length > 0 && (
            <button type="button" onClick={close} disabled={busy} data-testid="review-without-photos"
              className="h-10 w-full rounded-lg border border-app-border text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">
              Finish without photos
            </button>
          )}
        </div>
      )}>
      <div className="space-y-4" data-testid="review-sheet">
        <div className="flex justify-center"><StarPicker value={rating} onChange={(n) => { if (posted) return; setRating(n); setProblem(''); }} /></div>
        <div>
          <label htmlFor="review-comment" className="mb-1 block text-xs text-app-text-secondary">Tell others how it went (optional)</label>
          <textarea id="review-comment" rows={4} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} readOnly={Boolean(posted)}
            className="w-full resize-none rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text focus:outline-none focus:ring-1 focus:ring-violet-500 sm:text-sm" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {photos.map((photo, index) => (
            <div key={photo.url} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element -- a photo picked on this device */}
              <img src={photo.url} alt={`Photo ${index + 1}`} className="h-16 w-16 rounded-lg object-cover" />
              <button type="button" aria-label={`Remove photo ${index + 1}`} disabled={busy} onClick={() => { URL.revokeObjectURL(photo.url); setPhotos(photos.filter((p) => p !== photo)); setLeftOut(''); }}
                className="absolute -right-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white"><X className="h-3.5 w-3.5" aria-hidden /></button>
            </div>
          ))}
          {photos.length < MAX_PHOTOS && !posted && (
            <button type="button" onClick={() => picker.current?.click()}
              className="flex h-9 items-center gap-1.5 rounded-full border border-app-border px-3 text-sm font-medium text-app-text hover:bg-app-hover">
              <ImagePlus className="h-4 w-4" aria-hidden /> Add photos
            </button>
          )}
          <input ref={picker} type="file" accept="image/*" multiple className="hidden" onChange={(e) => {
            const picked = Array.from(e.target.files || []);
            e.target.value = '';
            addPhotos(picked);
          }} />
        </div>
        {leftOut && <p role="status" className="text-xs text-app-text-secondary" data-testid="review-photos-left-out">{leftOut}</p>}
        <p className="text-xs text-app-text-muted">
          {opening.paid_customer ? 'Your review is public and marked “Paid customer”.' : 'Your review is public.'}
        </p>
      </div>
    </BottomSheet>
  );
}
