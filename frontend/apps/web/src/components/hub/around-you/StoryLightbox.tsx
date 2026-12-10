'use client';

// Full-screen swipeable photo lightbox for Around you stories (reader & public story pages):
// opens from any hero photo or inline mid-article photo, supports Esc / Arrow keys / touch swipe,
// and keeps the outlet's photo credit and "View at <Outlet>" link prominent.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, ExternalLink, X } from 'lucide-react';
import { safeHttpUrl } from '@/lib/safeHttpUrl';

export interface LightboxPhoto {
  url: string;
  alt: string;
  credit: string;
  license?: string;
  link?: string | null;
}

function outletLabel(credit: string, license?: string): string {
  const fromCredit = credit.replace(/^Photo:\s*/i, '').trim();
  if (fromCredit) return fromCredit;
  const fromLicense = (license ?? '').replace(/^Shown from\s*/i, '').trim();
  return fromLicense || 'source';
}

export default function StoryLightbox({
  items,
  initialIndex,
  onClose,
}: {
  items: LightboxPhoto[];
  initialIndex: number;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(() => Math.min(Math.max(0, initialIndex), Math.max(0, items.length - 1)));
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const closeRef = useRef<HTMLButtonElement>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    setIndex(Math.min(Math.max(0, initialIndex), Math.max(0, items.length - 1)));
  }, [initialIndex, items.length]);

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
      } else if (event.key === 'ArrowRight' && items.length > 1) {
        event.preventDefault();
        setIndex((was) => (was + 1) % items.length);
      } else if (event.key === 'ArrowLeft' && items.length > 1) {
        event.preventDefault();
        setIndex((was) => (was - 1 + items.length) % items.length);
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = prevOverflow;
      previousFocus?.focus?.({ preventScroll: true });
    };
  }, [items.length]);

  if (!items.length) return null;
  const at = Math.min(index, items.length - 1);
  const item = items[at];
  const href = safeHttpUrl(item.link);
  const credit = `${item.credit}${item.license ? ` · ${item.license}` : ''}`;
  const outlet = outletLabel(item.credit, item.license);
  const broken = failed.has(item.url);

  const step = (delta: number) => {
    if (items.length <= 1) return;
    setIndex((was) => (was + delta + items.length) % items.length);
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Story photo ${at + 1} of ${items.length}`}
      data-testid="storyLightbox"
      data-no-swipe="true"
      className="fixed inset-0 z-[100] flex flex-col bg-[#060B13] text-white"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {/* Top chrome */}
      <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3 sm:px-6">
        <span className="text-xs font-semibold tracking-wide text-slate-300" aria-live="polite">
          {items.length > 1 ? `Photo ${at + 1} of ${items.length}` : 'Story photo'}
        </span>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Close photo gallery"
          data-testid="storyLightboxClose"
          className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white transition hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Main image stage */}
      <div
        className="relative flex min-h-0 flex-1 items-center justify-center px-4 py-4 sm:px-14"
        onTouchStart={(event) => {
          const point = event.touches[0];
          touchStart.current = point ? { x: point.clientX, y: point.clientY } : null;
        }}
        onTouchEnd={(event) => {
          const start = touchStart.current;
          touchStart.current = null;
          const point = event.changedTouches[0];
          if (!start || !point || items.length <= 1) return;
          const dx = point.clientX - start.x;
          const dy = point.clientY - start.y;
          if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
            step(dx < 0 ? 1 : -1);
          }
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        {broken ? (
          <div className="rounded-2xl border border-white/15 bg-white/5 px-6 py-8 text-center">
            <p className="m-0 text-sm font-semibold text-slate-200">This photo couldn’t be loaded from the outlet.</p>
            {href ? (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-500"
              >
                View at {outlet} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            ) : null}
          </div>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={item.url}
            src={item.url}
            alt={item.alt}
            referrerPolicy="no-referrer"
            onError={() => setFailed((prev) => new Set(prev).add(item.url))}
            className="max-h-full max-w-full rounded-xl object-contain shadow-2xl"
          />
        )}

        {items.length > 1 ? (
          <>
            <button
              type="button"
              onClick={() => step(-1)}
              aria-label="Previous photo"
              data-testid="storyLightboxPrev"
              className="absolute left-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-slate-900/75 text-white transition hover:bg-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 sm:left-5"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => step(1)}
              aria-label="Next photo"
              data-testid="storyLightboxNext"
              className="absolute right-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-slate-900/75 text-white transition hover:bg-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 sm:right-5"
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
          </>
        ) : null}
      </div>

      {/* Caption, credit & filmstrip */}
      <div className="border-t border-white/10 bg-slate-950/90 px-4 py-3.5 sm:px-6">
        <div className="mx-auto max-w-3xl space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0 flex-1">
              {item.alt ? <p className="m-0 text-sm font-medium leading-snug text-slate-100">{item.alt}</p> : null}
              <p className="m-0 mt-1 text-xs text-slate-400">{credit}</p>
            </div>
            {href ? (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="storyLightboxSourceLink"
                className="inline-flex h-9 flex-shrink-0 items-center justify-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3.5 text-xs font-bold text-white transition hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              >
                View at {outlet} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            ) : null}
          </div>

          {items.length > 1 ? (
            <div className="aym-no-scrollbar flex items-center gap-2 overflow-x-auto pt-0.5" role="tablist" aria-label="Choose photo">
              {items.map((thumb, idx) => (
                <button
                  key={`${thumb.url}-${idx}`}
                  type="button"
                  role="tab"
                  aria-selected={idx === at}
                  aria-label={`Show photo ${idx + 1}`}
                  onClick={() => setIndex(idx)}
                  className={`relative h-12 w-16 flex-shrink-0 overflow-hidden rounded-lg border-2 transition ${
                    idx === at ? 'border-sky-400 opacity-100' : 'border-transparent opacity-55 hover:opacity-85'
                  }`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={thumb.url}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
