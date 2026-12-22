'use client';

/**
 * A card's own photo as a print (memories plan step 4, launch key holiday_card_memories; wave 4 drawings 2, 3, 4, 5): a
 * white-bordered print lying a little askew, its bytes loaded only through the card's reader-checked routes (never a
 * storage link) into an object URL that is dropped when the print goes. A nostalgia card's print has the 1990s orange
 * date; a covered one (a photo from someone who isn't the reader's connection) shows "Photo from {name}. Tap to show."
 * and loads nothing until the tap. Where it `opens`, a tap on the photo opens it over the whole window
 * (CardPhotoViewer), from the same object URL.
 */
import { useEffect, useRef, useState } from 'react';
import { mailbox } from '@pantopus/api';
import { firstNameOf, SERIF } from './cardArt';
import CardPhotoViewer, { LiveMark, type PhotoOrigin } from './CardPhotoViewer';

export type PrintSource =
  | { own: string }
  | { sent: string; fileId: string }
  | { piece: string; fileId: string }
  | { claim: string; token: string; fileId: string; tz?: string };

/** The photo's bytes as an object URL (null while loading, or `failed`), for as long as the caller shows it. */
export function useCardMediaUrl(source: PrintSource | null): { url: string | null; failed: boolean } {
  const key = source ? JSON.stringify(source) : '';
  const [state, setState] = useState<{ key: string; url: string | null; failed: boolean }>({ key: '', url: null, failed: false });
  useEffect(() => {
    if (!source) return undefined;
    const controller = new AbortController();
    let url: string | null = null;
    mailbox.getHolidayCardMediaBlob(source, controller.signal)
      .then((blob) => { url = URL.createObjectURL(blob); setState({ key, url, failed: false }); })
      .catch(() => { if (!controller.signal.aborted) setState({ key, url: null, failed: true }); });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
    // `key` stands for `source`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state.key === key ? { url: state.url, failed: state.failed } : { url: null, failed: false };
}

/** "'26 11 10": the day, as a 1990s camera printed it. */
function printedDate(at: string | null | undefined): string | null {
  if (!at) return null;
  const day = new Date(at);
  if (Number.isNaN(day.getTime())) return null;
  const two = (n: number) => String(n).padStart(2, '0');
  return `'${two(day.getFullYear() % 100)} ${two(day.getMonth() + 1)} ${two(day.getDate())}`;
}

export default function CardPrint({
  source,
  localUrl = null,
  width,
  height,
  alt,
  datedOn = null,
  covered = false,
  fromName = '',
  onUncover,
  uploading = false,
  tilt = -3,
  className = '',
  opens = false,
  onViewing,
  live = null,
}: {
  /** Where its bytes come from; null while it uploads (the chosen file shows from `localUrl`). */
  source: PrintSource | null;
  localUrl?: string | null;
  width?: number | null;
  height?: number | null;
  /** The sender's description, read by screen readers. */
  alt?: string | null;
  /** A nostalgia card: the day printed in orange (the card's own date, never the photo's). */
  datedOn?: string | null;
  covered?: boolean;
  fromName?: string;
  onUncover?: () => void;
  /** Uploading: a bar runs along the print until it's stored. */
  uploading?: boolean;
  tilt?: number;
  className?: string;
  /** A tap on the photo opens it over the whole window. */
  opens?: boolean;
  /** Told when the photo opens over the window and when it's put back, so what is under it can rest. */
  onViewing?: (viewing: boolean) => void;
  /** A Live Photo: where its moving part loads from. The print wears a small LIVE mark, and the opened photo plays it. */
  live?: PrintSource | null;
}) {
  const { url, failed } = useCardMediaUrl(covered ? null : source);
  const shown = url || localUrl;
  const photoRef = useRef<HTMLImageElement | null>(null);
  const [origin, setOrigin] = useState<PhotoOrigin | null | undefined>(undefined);
  const viewing = origin !== undefined && Boolean(shown);
  const view = (next: boolean) => {
    if (next) {
      // Where the print's photo lies now, as it would lie unturned: the photo grows from there.
      const image = photoRef.current;
      const box = image?.getBoundingClientRect();
      const wide = image?.offsetWidth || 0;
      const high = image?.offsetHeight || 0;
      setOrigin(box && wide ? { left: box.left + (box.width - wide) / 2, top: box.top + (box.height - high) / 2, width: wide, height: high, tilt } : null);
    } else setOrigin(undefined);
    onViewing?.(next);
  };
  const ratio = width && height ? `${width} / ${height}` : '4 / 3';
  const date = printedDate(datedOn);
  const first = fromName.trim() ? firstNameOf(fromName) : 'them';
  return (
    <figure
      className={`relative m-0 inline-block bg-[#fbfaf6] p-[6%] pb-[14%] shadow-[0_14px_26px_rgba(4,3,2,0.45),0_2px_4px_rgba(4,3,2,0.25)] ${className}`}
      style={{ transform: `rotate(${tilt}deg)` }}
      data-testid="cardPrint"
    >
      {covered ? (
        <button
          type="button"
          onClick={onUncover}
          data-testid="cardPrintCover"
          className="flex w-full items-center justify-center px-4 text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8b1d1d]"
          // Inline, so a surface's own button styles (the table's) never fade the words.
          style={{ aspectRatio: ratio, background: '#e7dfcd', color: '#3a2f22', opacity: 1, fontFamily: SERIF, fontSize: 'clamp(13px, 7cqi, 18px)', lineHeight: 1.35 }}
        >
          Photo from {first}. Tap to show.
        </button>
      ) : (
        <div className="relative overflow-hidden bg-[#d9d4c8]" style={{ aspectRatio: ratio }}>
          {shown ? (
            // An object URL from the card's own route: next/image can't load it.
            // eslint-disable-next-line @next/next/no-img-element
            <img ref={photoRef} src={shown} alt={alt || `Photo from ${first}`} className="absolute inset-0 h-full w-full object-cover" draggable={false} />
          ) : (
            <span className="absolute inset-0 flex items-center justify-center px-3 text-center text-[12px] text-[#5b5346]">
              {failed ? 'This photo couldn’t be loaded.' : ''}
            </span>
          )}
          {/* A soft gloss across the print. */}
          <span aria-hidden className="pointer-events-none absolute inset-0 bg-[linear-gradient(125deg,rgba(255,255,255,0.22),rgba(255,255,255,0)_40%)]" />
          {date && shown ? (
            <span
              aria-hidden
              className="absolute bottom-[6%] right-[6%] font-mono font-bold tracking-[0.08em] text-[#ff8a1f]"
              style={{ fontSize: 'clamp(10px, 4cqi, 15px)', textShadow: '0 0 4px rgba(255,120,20,0.75)' }}
            >
              {date}
            </span>
          ) : null}
          {live && shown ? <LiveMark className="absolute left-[4%] top-[4%]" style={{ fontSize: 'clamp(7px, 5.5cqi, 11px)' }} /> : null}
          {opens && shown ? (
            // Over the whole print's photo, so a tap anywhere on it opens it.
            <button
              type="button"
              onClick={() => view(true)}
              aria-label={`Open the ${live ? 'Live Photo' : 'photo'}${alt ? `: ${alt}` : ''}`}
              data-testid="cardPrintOpen"
              className="absolute inset-0 cursor-zoom-in focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#8b1d1d]"
              // Inline, so a surface's own button styles (the table's) never draw over the photo.
              style={{ background: 'transparent', opacity: 1 }}
            />
          ) : null}
        </div>
      )}
      {viewing && shown ? (
        <CardPhotoViewer src={shown} alt={alt || `Photo from ${first}`} origin={origin ?? null} live={live} onClose={() => view(false)} />
      ) : null}
      {uploading ? (
        <span aria-hidden className="absolute bottom-0 left-0 h-[5px] w-full animate-pulse bg-[#8b1d1d] motion-reduce:animate-none" />
      ) : null}
    </figure>
  );
}
