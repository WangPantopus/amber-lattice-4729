'use client';

/** Shared Pulse and Beacon viewer for images, Live Photos, videos, and PDFs. */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import FeedMediaImage from './FeedMediaImage';
import LivePhotoTile from './LivePhotoTile';
import { resolvePostMediaSlots } from './PostMediaGrid';

interface PostMediaLightboxProps {
  urls: string[];
  /** Parallel array of media types ('image' | 'video' | 'live_photo' | 'document'). */
  mediaTypes?: string[];
  /** Parallel array of Live Photo companion clips (`media_live_urls`). */
  liveUrls?: string[];
  /** Slot to show; `null` keeps the viewer closed. */
  index: number | null;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  /**
   * The slots to page through, as indexes into `urls` (`useShownMedia`: an outside source's pictures that couldn't
   * load are left out). Every slot when absent.
   */
  shown?: number[];
  /**
   * Pulse, reinvented: only the post page passes this, while the switch is on. For the slot it is asked about it may
   * draw that picture itself (whole, with what was placed on it in the Studio); null keeps today's picture.
   */
  over?: (index: number) => ReactNode;
}

export default function PostMediaLightbox({
  urls,
  mediaTypes,
  liveUrls,
  index,
  onIndexChange,
  onClose,
  shown,
  over,
}: PostMediaLightboxProps) {
  const [imageAttempt, setImageAttempt] = useState(0);
  const order = useMemo(() => shown ?? urls.map((_, i) => i), [shown, urls]);
  const count = order.length;
  const position = index === null ? -1 : order.indexOf(index);
  const isOpen = position >= 0;
  // The picture on screen was left out (it couldn't load): close rather than show a hole.
  const left = index !== null && !isOpen && index >= 0 && index < urls.length;

  const step = useCallback(
    (delta: number) => {
      if (position < 0 || count === 0) return;
      onIndexChange(order[(position + delta + count) % count]);
    },
    [count, position, order, onIndexChange],
  );

  useEffect(() => {
    if (left) onClose();
  }, [left, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (count < 2) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        step(-1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        step(1);
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [isOpen, count, onClose, step]);

  // Pulse, reinvented: a picture drawn with what was placed on it (`over`) keeps its keys inside its layers (a dot, a
  // poll), so Escape is caught on its way down and closes the viewer from anywhere in it. Today's viewer is unchanged.
  const layered = !!over;
  useEffect(() => {
    if (!isOpen || !layered) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    document.addEventListener('keydown', handler, true);
    return () => document.removeEventListener('keydown', handler, true);
  }, [isOpen, layered, onClose]);

  // This viewer owns the lock. A second lock in its parent can restore
  // "hidden" after this one closes, leaving the feed unable to scroll.
  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [isOpen]);

  if (!isOpen || index === null || typeof document === 'undefined') return null;

  const slot = resolvePostMediaSlots(urls, mediaTypes, liveUrls)[index];
  const drawn = slot.kind === 'image' || slot.kind === 'live' ? over?.(index) : null;

  // Rendered into document.body: inside the app's <main> (its own stacking
  // context) the viewer stayed under the header and sidebar.
  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Full size media"
      data-testid="post-media-lightbox"
      onClick={onClose}
    >
      <button
        type="button"
        onClick={onClose}
        className="absolute right-4 top-4 z-[102] rounded-full bg-white/10 p-2 text-white transition hover:bg-white/20"
        aria-label="Close"
      >
        <X className="h-6 w-6" />
      </button>

      {count > 1 && (
        <>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); step(-1); }}
            className="absolute left-2 top-1/2 z-[102] -translate-y-1/2 rounded-full bg-white/10 p-3 text-white transition hover:bg-white/20 md:left-4"
            aria-label="Previous media"
          >
            <ChevronLeft className="h-7 w-7" />
          </button>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); step(1); }}
            className="absolute right-2 top-1/2 z-[102] -translate-y-1/2 rounded-full bg-white/10 p-3 text-white transition hover:bg-white/20 md:right-4"
            aria-label="Next media"
          >
            <ChevronRight className="h-7 w-7" />
          </button>
        </>
      )}

      <div
        className="relative max-h-[min(92vh,1080px)] max-w-[min(96vw,1920px)]"
        onClick={(e) => e.stopPropagation()}
      >
        {drawn ? (
          drawn
        ) : slot.kind === 'live' ? (
          // `key` forces a fresh tile per slot so a clip that was mid-play
          // does not survive a prev/next step. The tile needs a sized box:
          // its layers are `absolute inset-0`, and `object-contain`
          // letterboxes the still inside it.
          <LivePhotoTile
            key={index}
            stillUrl={urls[index]}
            videoUrl={slot.liveUrl}
            fit="contain"
            showsDot={false}
            showsReplayPill
            className="h-[min(92vh,1080px)] w-[min(96vw,1920px)]"
          />
        ) : slot.kind === 'document' ? (
          <object key={index} data={urls[index]} type="application/pdf" aria-label="PDF document"
            className="h-[85vh] w-[min(90vw,1100px)] bg-white rounded-lg">
            <p className="p-6 text-gray-900">This browser cannot display the PDF. <a className="underline" href={urls[index]} target="_blank" rel="noopener noreferrer">Open PDF</a></p>
          </object>
        ) : slot.kind === 'video' ? (
          <video
            key={index}
            src={urls[index]}
            controls
            autoPlay
            playsInline
            className="max-h-[min(92vh,1080px)] w-auto max-w-full rounded-lg"
          />
        ) : (
          <FeedMediaImage
            key={`${index}:${imageAttempt}`}
            src={urls[index]}
            alt=""
            // Full size is the photo itself at its own size, capped by the screen.
            unoptimized
            className="max-h-[min(92vh,1080px)] w-auto max-w-full object-contain"
            errorFallback={
              <div role="alert" className="rounded-lg bg-white/10 p-6 text-center text-white">
                <p>This image couldn&apos;t load.</p>
                <button
                  type="button"
                  onClick={() => setImageAttempt((attempt) => attempt + 1)}
                  className="mt-4 rounded-lg border border-white/40 px-4 py-2 hover:bg-white/10"
                >
                  Try again
                </button>
              </div>
            }
          />
        )}
      </div>

      {count > 1 && (
        <div className="pointer-events-none absolute bottom-6 left-1/2 z-[102] -translate-x-1/2 rounded-full bg-black/50 px-3 py-1 text-xs text-white">
          {position + 1} / {count}
        </div>
      )}
    </div>,
    document.body,
  );
}
