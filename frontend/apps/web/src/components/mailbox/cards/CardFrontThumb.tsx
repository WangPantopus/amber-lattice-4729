'use client';

// ============================================================
// A photo card's own photo, small, where the card shows in a list (the read's `front_thumb`, only while the card round is
// on; the founder's review of November 29): the Mailbox row of an opened card, the mantel and Sent rows.
//  - Shown: the sender's photo in its frame with its caption, drawn as the table draws it (PhotoCardFront).
//  - Covered (a stranger's photo the reader hasn't uncovered on the table): the stock frame, as before.
//  - Absent (a sealed card, a catalog card, the round off): as before.
// Its words read the card's own caption, never the stock design's "Merry Christmas".
// ============================================================

import { useEffect, useState } from 'react';
import { mailbox, type CardFrontThumb } from '@pantopus/api';
import PhotoCardFront from './PhotoCardFront';
import { CardStripContext } from './cardKind';

type ShownThumb = Extract<CardFrontThumb, { covered: false }>;
type ThumbCard = { design?: string | null; caption?: string | null; year?: number | null; front_thumb?: CardFrontThumb | null };

/** The photo to draw, when the read gives it uncovered. */
export function shownThumb(card: ThumbCard | null | undefined): ShownThumb | null {
  const thumb = card?.front_thumb;
  return thumb && !thumb.covered && thumb.url ? thumb : null;
}

/** What the card's front says, in words: a photo card's own caption (covered or not; none if it has none), else the design's. */
export function cardOwnCaption(card: ThumbCard | null | undefined): string | null {
  const thumb = card?.front_thumb;
  if (thumb) return thumb.caption?.trim() || null;
  return card?.caption ?? null;
}

// Small copies already read, by their address, so a row and the mantel share one read; the last 60 are kept.
const KEPT = 60;
const read = new Map<string, Promise<string>>();

function readThumb(path: string): Promise<string> {
  const known = read.get(path);
  if (known) return known;
  const made = mailbox.getHolidayCardThumbBlob(path).then((blob) => URL.createObjectURL(blob));
  // A failed read is tried again the next time the card is drawn.
  made.catch(() => { if (read.get(path) === made) read.delete(path); });
  read.set(path, made);
  if (read.size > KEPT) {
    const [oldest] = read.keys();
    const gone = read.get(oldest);
    read.delete(oldest);
    gone?.then((url) => URL.revokeObjectURL(url), () => {});
  }
  return made;
}

/** The small copy's address in this page, once read (null meanwhile, or if it couldn't be read). */
function useThumbUrl(path: string | null): string | null {
  const [state, setState] = useState<{ path: string | null; url: string | null }>({ path: null, url: null });
  useEffect(() => {
    if (!path) return undefined;
    let live = true;
    readThumb(path).then((url) => { if (live) setState({ path, url }); }, () => {});
    return () => { live = false; };
  }, [path]);
  return state.path === path ? state.url : null;
}

/**
 * The photo card's front, small: its photo in its frame with its caption, the face filling the width it is given (5:6).
 * Until the photo has come, the frame and caption with the photo's place empty.
 */
export function CardThumbFace({ design, year, thumb, mailedOn = null, strip = null, className = '' }: {
  design: string; year: number | null | undefined; thumb: ShownThumb; mailedOn?: string | null;
  /** What the card's read says to print under the photo (`strip`); none: "CHRISTMAS, {year}" as before. */
  strip?: string | null;
  className?: string;
}) {
  const src = useThumbUrl(thumb.url);
  return (
    <CardStripContext.Provider value={strip}>
    <PhotoCardFront
      front={{
        design,
        frame: thumb.frame,
        style: thumb.style ?? null,
        caption: thumb.caption,
        aspect: thumb.width && thumb.height ? thumb.width / thumb.height : null,
        src,
        // Decorative here: the row, the mantel's button and Sent's link say what the card is.
        alt: null,
        small: true,
      }}
      year={year ?? new Date().getFullYear()}
      mailedOn={mailedOn}
      className={className}
    />
    </CardStripContext.Provider>
  );
}
