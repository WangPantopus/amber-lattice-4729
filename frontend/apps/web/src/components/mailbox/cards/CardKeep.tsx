'use client';

// ============================================================
// Keeping a card made without an account, for whoever has it open: its sender once it's sealed, and the reader of one for
// another day (cardOccasions) from the table's menu or its page. As a picture, the card lying open with its note beside it (sharePicture
// drawKeepsake); or on paper, one sheet printed on one side that folds twice into a real card, for an ordinary card
// envelope (A2; drawPrintSheet). Both are drawn on this device, from what is on its screen: nothing is sent anywhere,
// and no address of anyone's is asked for. The sheet is a picture too, not a page of its own: an iPhone prints a page
// small, with its link and the date under it, so there it goes to the printer as a PDF, from the phone's own list.
// ============================================================

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2 } from 'lucide-react';
import type { CardSignature } from '@pantopus/api';
import { useCardMediaUrl, type PrintSource } from './CardPrint';
import type { TableCard } from './CardTable';
import { letterPdf } from './letterPdf';
import type { PhotoFront } from './PhotoCardFront';
import { drawRedKeepsake, drawRedSheet } from './redPicture';
import { drawKeepsake, drawPrintSheet, PRINT_SHEET, type ShareDetails } from './sharePicture';
import { useDarkPage } from './useDarkPage';
import styles from './CardKeep.module.css';

export type KeptCard = {
  card: TableCard;
  note: string;
  fromName: string;
  /** The name on a red envelope. */
  toName?: string | null;
  signature?: CardSignature | null;
  mailedOn?: string | null;
  address?: string | null;
  /** Its front is its sender's own picture, as their page draws it... */
  front?: PhotoFront | null;
  /** ...or where its reader's page reads it from. */
  photoFrom?: PrintSource | null;
};

/** An iPhone or iPad (which calls itself a Mac): its own list is where "Save Image" and "Print" are. Android's list has
 *  only apps to send to, and its browsers save a file and print a page as a computer's do. */
const isApplePhone = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** The sheet of paper, folded once and once more. */
function Folds() {
  return (
    <svg viewBox="0 0 176 56" className={styles.folds} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round">
      <rect x="4" y="3" width="38" height="50" rx="1.5" /><path d="M4 28h38" strokeDasharray="3 3" /><path d="M52 28h10m-4-4 4 4-4 4" />
      <rect x="72" y="16" width="38" height="25" rx="1.5" /><path d="M91 16v25" strokeDasharray="3 3" /><path d="M120 28h10m-4-4 4 4-4 4" />
      <path d="M140 16h20v25h-20z" /><path d="M160 16l5 2.5v25L160 41" /><path d="M150 32.5c-4-2.8-4.4-5-3.2-6.3 1.2-1.2 2.7-.6 3.2.7.5-1.3 2-1.9 3.2-.7 1.2 1.3.8 3.5-3.2 6.3z" />
    </svg>
  );
}

type KeepProps = {
  kept: KeptCard;
  /** The last day its link works ("March 22"), for its reader: after it, only what they kept is left. */
  until?: string | null;
  onClose: () => void;
};
/** Trying again starts over: its picture is asked for again, not only drawn. */
export default function CardKeep(props: KeepProps) {
  const [tries, setTries] = useState(0);
  return <Keep key={tries} {...props} onAgain={() => setTries((n) => n + 1)} />;
}

function Keep({ kept, until = null, onClose, onAgain }: KeepProps & { onAgain: () => void }) {
  useDarkPage(true, '#1b1512');
  // The card as it was when this opened: drawn once, however often the page under it is drawn again.
  const [mine] = useState(kept);
  const { card, note, fromName, toName = null, signature = null, mailedOn = null, address = null, photoFrom = null } = mine;
  // A red envelope is kept as what it is, and prints as a real one (redPicture).
  const red = card.kind === 'lunar_new_year';
  const own = useCardMediaUrl(photoFrom);
  const front = useMemo<PhotoFront | null>(() => mine.front ?? (photoFrom && own.url && card.front ? {
    design: card.design, frame: card.front.frame, caption: card.front.caption, src: own.url,
    aspect: card.photo?.width && card.photo.height ? card.photo.width / card.photo.height : null,
  } : null), [mine, photoFrom, own.url, card]);
  const waiting = Boolean(photoFrom) && !front && !own.failed;

  const [picture, setPicture] = useState<{ url: string; file: File } | null>(null);
  const [sheet, setSheet] = useState<{ url: string; pdf: File } | null>(null);
  const [apple, setApple] = useState(false);
  useEffect(() => { setApple(isApplePhone()); }, []);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (waiting) return undefined;
    let gone = false;
    const urls: string[] = [];
    const shown = (blob: Blob) => { urls.push(URL.createObjectURL(blob)); return urls[urls.length - 1]; };
    const name = (card.name ?? 'card').replace(/[^a-z]+/gi, '-').toLowerCase();
    setFailed(false);
    const details: ShareDetails = {
      card: { ...card, sealed: false }, note, fromName, signature, mailedOn, address,
      front: front?.src ? { frame: front.frame, caption: front.caption, src: front.src, aspect: front.aspect } : null,
    };
    const draw = async () => {
      if (own.failed) throw new Error('its picture');
      const blob = red ? await drawRedKeepsake(details, card.blessing ?? null, toName) : await drawKeepsake(details);
      if (gone) return;
      setPicture({ url: shown(blob), file: new File([blob], `${name}.jpg`, { type: 'image/jpeg' }) });
      // Ready before it's asked for: a phone opens its own list only straight from a press.
      const page = red ? await drawRedSheet(details, card.blessing ?? null, toName) : await drawPrintSheet(details, card.credit ?? null);
      const pdf = await letterPdf(page, PRINT_SHEET.width, PRINT_SHEET.height);
      if (!gone) setSheet({ url: shown(page), pdf: new File([pdf], `${name}-to-print.pdf`, { type: 'application/pdf' }) });
    };
    draw().catch(() => { if (!gone) setFailed(true); });
    return () => { gone = true; urls.forEach((url) => URL.revokeObjectURL(url)); };
  }, [waiting, own.failed, front, card, red, note, fromName, toName, signature, mailedOn, address]);

  const root = useRef<HTMLDivElement>(null);
  const closeNow = useRef(onClose);
  closeNow.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    root.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeNow.current(); return; }
      const all = [...(root.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
      if (event.key !== 'Tab' || !all.length) return;
      const at = all.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey ? at <= 0 : at === all.length - 1 || at < 0) { event.preventDefault(); (event.shiftKey ? all[all.length - 1] : all[0]).focus(); }
    };
    // Before whatever lies under it hears them.
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('keydown', onKey, true); before?.focus?.({ preventScroll: true }); };
  }, []);

  const save = async () => {
    if (!picture) return;
    if (apple && navigator.canShare?.({ files: [picture.file] })) {
      try { await navigator.share({ files: [picture.file] }); return; } catch (error) { if ((error as Error | null)?.name === 'AbortError') return; }
    }
    const link = Object.assign(document.createElement('a'), { href: picture.url, download: picture.file.name });
    document.body.append(link);
    link.click();
    link.remove();
  };

  const print = async () => {
    if (!sheet) return;
    if (!apple) { window.print(); return; }
    if (navigator.canShare?.({ files: [sheet.pdf] })) {
      try { await navigator.share({ files: [sheet.pdf] }); return; } catch (error) { if ((error as Error | null)?.name === 'AbortError') return; }
    }
    window.location.assign(URL.createObjectURL(sheet.pdf));
  };

  return (
    <>
      {createPortal(
        <div ref={root} role="dialog" aria-modal="true" aria-labelledby="card-keep-title" tabIndex={-1} className={styles.keep} data-testid="cardKeep">
          <div className={styles.inner}>
            <div className={styles.head}>
              <button type="button" className={styles.close} onClick={onClose} aria-label="Close" data-testid="cardKeepClose"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
              <h2 id="card-keep-title">{red ? 'Keep this envelope' : 'Keep this card'}</h2>
            </div>
            <div className={styles.picture} data-tall={address ? '1' : undefined}>
              {picture ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={picture.url} alt={red ? 'The envelope, and its slip beside it' : 'The card lying open: its picture, and the note beside it'} data-testid="cardKeepPicture" />
              ) : failed ? (
                <p role="alert">Couldn’t draw it just now. <button type="button" className={styles.again} onClick={onAgain}>Try again</button></p>
              ) : <p role="status"><Loader2 size={17} className="animate-spin" /> Laying it open…</p>}
            </div>
            <button type="button" className={styles.primary} disabled={!picture} onClick={() => { void save(); }} data-testid="cardKeepSave">Save the picture</button>
            <p className={styles.small}>{until ? `Its link works until ${until}. A picture or a print is yours to keep.` : red ? 'It shows what’s inside, so mind who you show it to.' : 'It has everything on the card, so mind who you show it to.'}</p>
            <div className={styles.paper}>
              {red ? null : <Folds />}
              <button type="button" className={styles.secondary} disabled={!sheet} onClick={() => { void print(); }} data-testid="cardKeepPrint">Print it at home</button>
              <p className={styles.small}>{apple ? 'Choose Print in the list that opens. ' : ''}{red ? 'One sheet makes a real envelope and the slip inside it: cut them out, fold on the lines and glue the two tabs. Then put in whatever you like.' : 'One sheet, printed on one side. With the printing outside, fold the top half back, then the left half back. It fits an ordinary card envelope (A2, 4⅜ by 5¾ inches).'}</p>
            </div>
          </div>
        </div>,
        document.body,
      )}
      {createPortal(
        // What a computer's printer gets, and the screen never shows. The page is this sheet's alone while it's open.
        <div className={styles.sheet} aria-hidden="true" data-testid="cardKeepSheet">
          <style>{'@page { size: letter portrait; margin: 0; }'}</style>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {sheet ? <img src={sheet.url} alt="" /> : null}
        </div>,
        document.body,
      )}
    </>
  );
}
