'use client';

// ============================================================
// Sharing a Christmas card (launch key card_table): a sheet over the table with
// a picture, its size, the switch that puts the note in it, and what to do with
// it. Pictures are drawn on the device, so nothing private leaves it, and each
// is drawn before its button is pressed: phones only open their share sheet
// straight from a press. The note and name stay off until the person asks for
// them, an address never shows, and a sealed card shares as the sealed envelope.
// A card that isn't sealed can also go as a video of it arriving (launch key
// card_share_video): one film per picture, made ahead, with no note or name in it.
// ============================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { SentPieceDetail } from '@pantopus/api';
import { APP_WEB_URL } from '@pantopus/utils';
import { mailboxKeys } from '@/lib/mailbox-queries';
import { firstNameOf } from './cardArt';
import { cardKindName, isThankYouCard } from './cardKind';
import { drawSharePicture, drawShareSet, type ShareDetails, type ShareFormat } from './sharePicture';
import styles from './CardShareSheet.module.css';

type Picture = { url: string; file: File };
type Mode = 'picture' | 'video';
/** The picture's video: where it plays from, and the file once it has been fetched for sharing. */
type Film = { src: string; file: File | null; url: string | null; failed: boolean };
type Action = 'instagram' | 'facebook' | 'email' | 'link' | 'save' | 'more' | 'all';

const SIZES: { format: ShareFormat; label: string }[] = [
  { format: 'story', label: 'Story' },
  { format: 'post', label: 'Post' },
  // The card lying open, picture and note side by side (design plan 11.2).
  { format: 'open', label: 'Open card' },
  { format: 'link', label: 'Link preview' },
];

const ICONS: Record<Action, React.ReactNode> = {
  instagram: <><rect x="4" y="4" width="16" height="16" rx="4.5" /><circle cx="12" cy="12" r="3.6" /><path d="M16.8 7.2h.01" strokeWidth="2.2" /></>,
  facebook: <path d="M14.5 20v-7h2.4l.5-3h-2.9V8.4c0-.9.3-1.4 1.5-1.4h1.5V4.3C16.9 4.2 16.2 4 15.2 4c-2.3 0-3.8 1.4-3.8 3.9V10H9v3h2.4v7" />,
  email: <><rect x="3.5" y="5.5" width="17" height="13" rx="2" /><path d="M4 7l8 6 8-6" /></>,
  link: <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  save: <path d="M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 19.5h14" />,
  more: <path d="M12 15V4M8 7.5L12 3.5l4 4M5.5 12.5V19a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5v-6.5" />,
  all: <><rect x="7.5" y="3.5" width="12" height="13" rx="1.5" /><path d="M4.5 7.5v11a2 2 0 0 0 2 2h9" /></>,
};

const ACTION_LABELS: Record<Action, string> = { instagram: 'Instagram', facebook: 'Facebook', email: 'Email', link: 'Copy link', save: 'Save', more: 'More', all: 'Share all' };

/** The public page a shared card leads to. A sealed card leads to all the cards: its link mustn't give its picture away. */
export function cardPageLink(slug: string | null | undefined, sealed: boolean, inviteCode: string | null): string {
  const path = sealed || !slug ? '/cards' : `/cards/${encodeURIComponent(slug)}`;
  return `${APP_WEB_URL}${path}${inviteCode ? `?ref=${encodeURIComponent(inviteCode)}` : ''}`;
}

/** A phone or tablet in the hand: its share sheet is the way to Instagram and mail. A computer saves the picture instead. */
function inTheHand(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(hover: none)').matches;
}

function clickLink(attributes: Partial<HTMLAnchorElement>) {
  const a = document.createElement('a');
  Object.assign(a, attributes);
  document.body.append(a);
  a.click();
  a.remove();
}

export default function CardShareSheet({
  details,
  slug,
  mine = false,
  publicCard = null,
  onClose,
}: {
  details: ShareDetails;
  /** The picture's public page. */
  slug?: string | null;
  /** A card you sent: the words talk about your own note. */
  mine?: boolean;
  /**
   * A card you sent, from Sent: its id and its public link's id (null while private). With it the sheet offers "Public
   * link" (founder, 2026-11-29: Christmas cards can be public, private by default): on, anyone with the link reads the
   * card's words and your first name on its page; off, the link stops working.
   */
  publicCard?: { mailId: string; publicId: string | null } | null;
  onClose: () => void;
}) {
  const { card, note } = details;
  const [format, setFormat] = useState<ShareFormat>('story');
  const [withNote, setWithNote] = useState(false);
  const [picture, setPicture] = useState<Picture | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [said, setSaid] = useState('');
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('picture');
  const [film, setFilm] = useState<Film | null>(null);
  const pictures = useRef(new Map<string, Picture>());
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  const hasNote = !card.sealed && Boolean(note.trim());
  const noteInPicture = hasNote && withNote && format !== 'link';
  const key = `${format}-${noteInPicture ? 'note' : 'card'}`;
  const from = firstNameOf(details.fromName);
  // A travelling card's link is its journey's page (travelling card Part 7).
  const journey = !card.sealed ? details.travel?.journey ?? null : null;
  const [publicId, setPublicId] = useState<string | null>(publicCard?.publicId ?? null);
  const [publicBusy, setPublicBusy] = useState(false);
  const queryClient = useQueryClient();
  // A public card's link is its own page, with its words (never while sealed: the server shows it once its seal lifts).
  const publicLink = publicId && slug && !card.sealed
    ? `${APP_WEB_URL}/cards/${encodeURIComponent(slug)}?card=${publicId}${inviteCode ? `&ref=${encodeURIComponent(inviteCode)}` : ''}`
    : null;
  const link = publicLink ?? (journey ? `${APP_WEB_URL}/cards/journey/${journey}` : cardPageLink(slug, card.sealed, inviteCode));
  const setPublic = async (on: boolean) => {
    if (!publicCard || publicBusy) return;
    setPublicBusy(true);
    try {
      const answer = await api.mailbox.setHolidayCardPublic(publicCard.mailId, on);
      setPublicId(answer.public_id);
      // Sent's read of this card too: the sheet opens again from it, and showed the switch as it was before.
      queryClient.setQueryData<SentPieceDetail>(mailboxKeys.sentCard(publicCard.mailId), (was) =>
        was?.card ? { ...was, card: { ...was.card, public_id: answer.public_id } } : was,
      );
      // A card still on its way (Christmas morning, tomorrow's mail): the link shows its words once it has arrived.
      setSaid(!on ? 'Your card is private again. Its link stopped working.'
        : answer.shows_now === false ? 'Anyone with the link can read your card once it has arrived.'
          : 'Anyone with the link can read your card now.');
    } catch {
      setSaid('Couldn’t change who can see your card. Try again.');
    } finally {
      setPublicBusy(false);
    }
  };
  // A thank-you card (Wave 5) is called one; a Christmas card's words are as they were.
  const kind = cardKindName(card);
  const words = mine
    ? { subject: `A ${kind} I sent`, body: `I sent this ${kind} on Pantopus. You can send one too: ${link}` }
    : { subject: 'Look what came in the mail', body: `I got this ${kind} on Pantopus. You can send one too: ${link}` };

  // Shared links credit the person who shared them; without a code the link still works.
  useEffect(() => {
    let live = true;
    api.users.getInviteCode().then((answer) => { if (live) setInviteCode(answer.invite_code || null); }).catch(() => {});
    return () => { live = false; };
  }, []);

  useEffect(() => {
    let live = true;
    const known = pictures.current.get(key);
    setFailed(false);
    setPicture(known ?? null);
    if (known) return undefined;
    const making = format === 'link'
      ? fetch(journey ? `/api/og/journey?id=${encodeURIComponent(journey)}` : `/holiday-cards/share/${card.sealed ? 'sealed' : card.design}-link.jpg`).then((answer) => {
        if (!answer.ok) throw new Error(`Couldn't load the link picture: ${answer.status}`);
        return answer.blob();
      })
      : drawSharePicture(details, format, noteInPicture);
    making.then((blob) => {
      // A journey's link preview comes as a PNG (its picture is drawn by the server); the rest are JPEGs.
      const png = blob.type === 'image/png';
      const made = { url: URL.createObjectURL(blob), file: new File([blob], `pantopus-christmas-card-${format}.${png ? 'png' : 'jpg'}`, { type: png ? 'image/png' : 'image/jpeg' }) };
      pictures.current.set(key, made);
      if (live) setPicture(made);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
    // A picture depends only on the card (fixed for this sheet) and its key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);

  useEffect(() => {
    const made = pictures.current;
    return () => { made.forEach((item) => URL.revokeObjectURL(item.url)); };
  }, []);

  // Whether this picture has a video (the server says so only while card_share_video is on). A sealed card never does,
  // nor a thank-you card (Wave 5).
  const thanks = isThankYouCard(card);
  useEffect(() => {
    if (card.sealed || thanks) return undefined;
    let live = true;
    api.mailbox.getHolidayCardShareVideo(card.design)
      .then((answer) => { if (live && answer.url) setFilm({ src: answer.url, file: null, url: null, failed: false }); })
      .catch(() => {});
    return () => { live = false; };
  }, [card.design, card.sealed, thanks]);

  // The file is fetched once Video is chosen, so a button can hand it to the phone's share sheet straight from the press.
  const filmSrc = film?.src;
  const filmReady = Boolean(film?.file) || Boolean(film?.failed);
  useEffect(() => {
    if (mode !== 'video' || !filmSrc || filmReady) return undefined;
    let live = true;
    fetch(filmSrc).then((answer) => {
      if (!answer.ok) throw new Error(`Couldn't load the video: ${answer.status}`);
      return answer.blob();
    }).then((blob) => {
      const file = new File([blob], `pantopus-christmas-card-${card.design}.mp4`, { type: 'video/mp4' });
      if (live) setFilm((was) => (was ? { ...was, file, url: URL.createObjectURL(file) } : was));
    }).catch(() => { if (live) setFilm((was) => (was ? { ...was, failed: true } : was)); });
    return () => { live = false; };
  }, [mode, filmSrc, filmReady, card.design]);
  const filmUrl = film?.url;
  useEffect(() => () => { if (filmUrl) URL.revokeObjectURL(filmUrl); }, [filmUrl]);

  // Focus stays in the sheet while it's open, and goes back where it was when it closes. Escape closes it.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (event.key === 'Tab' && sheetRef.current) {
        const focusable = [...sheetRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), input')].filter((el) => el.offsetParent !== null);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;
        if (!sheetRef.current.contains(active)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
        else if (event.shiftKey && active === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  // The founder's count knows Story, Post and Link and six kinds (no server change in Part 11): an Open card counts as
  // a Post, and Share all as the share sheet (More) or Save.
  const count = useCallback((kind: Action, sharedAll = false) => {
    const counted = kind === 'all' ? (sharedAll ? 'more' : 'save') : kind;
    const shared = mode === 'video' ? 'video' : format === 'open' ? 'post' : format;
    api.mailbox.recordHolidayCardShare({ design: card.design, kind: counted, format: shared, with_note: mode === 'video' ? false : noteInPicture }).catch(() => {});
  }, [card.design, format, mode, noteInPicture]);

  const canSheet = Boolean(picture) && inTheHand() && Boolean(picture && navigator.canShare?.({ files: [picture.file] }));

  const saveFile = (made: Picture) => clickLink({ href: made.url, download: made.file.name });

  /** The phone's share sheet. Backing out of it isn't a failure, so nothing is said or counted. */
  const shareSheet = async (made: Picture, kind: Action, extras: ShareData = {}): Promise<void> => {
    try {
      await navigator.share({ files: [made.file], ...extras });
      count(kind);
    } catch (error) {
      if ((error as { name?: string } | null)?.name === 'AbortError') return;
      saveFile(made);
      count('save');
      setSaid('Couldn\'t open the share sheet, so the picture went to your downloads. Post it from there.');
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      count('link');
      setSaid('Link copied');
    } catch {
      setSaid(`Couldn't copy it from here. Select the link and copy it: ${link}`);
    }
  };

  /**
   * Share all (design plan 11.3): the envelope, the card and (only with the note on) the note page, together where the
   * browser's share takes several files, else saved one by one. A sealed card is its sealed picture only.
   */
  const shareAll = async () => {
    setSaid('Drawing the pictures…');
    let blobs: Blob[];
    try {
      blobs = await drawShareSet(details, hasNote && withNote);
    } catch {
      setSaid('Couldn\'t draw the pictures. Check your connection and try again.');
      return;
    }
    const files = blobs.map((blob, i) => new File([blob], `pantopus-christmas-card-${i + 1}.jpg`, { type: 'image/jpeg' }));
    if (inTheHand() && navigator.canShare?.({ files })) {
      try {
        await navigator.share({ files, title: words.subject, text: words.body });
        count('all', true);
        setSaid('');
        return;
      } catch (error) {
        if ((error as { name?: string } | null)?.name === 'AbortError') { setSaid(''); return; }
      }
    }
    for (const [i, file] of files.entries()) {
      const url = URL.createObjectURL(file);
      clickLink({ href: url, download: file.name });
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      if (i < files.length - 1) await new Promise((done) => { window.setTimeout(done, 400); });
    }
    count('all');
    setSaid(files.length === 1 ? 'Saved to your downloads.' : `Saved ${files.length} pictures to your downloads.`);
  };

  /** The video's buttons: the phone's share sheet with the file where it takes one, else the file saved. */
  const actVideo = async (action: Action) => {
    if (action === 'link') { void copyLink(); return; }
    const file = film?.file;
    if (!file || !film?.url) {
      // It couldn't be fetched here: open it, where it can be saved from the browser.
      if (film?.src) clickLink({ href: film.src, target: '_blank', rel: 'noopener noreferrer' });
      count(action === 'more' ? 'save' : action);
      setSaid('The video opened in a new tab. Save it from there.');
      return;
    }
    const sheetTakesIt = inTheHand() && Boolean(navigator.canShare?.({ files: [file] }));
    if (action !== 'save' && sheetTakesIt) {
      try {
        await navigator.share({ files: [file], ...(action === 'more' ? { title: words.subject, text: words.body } : {}) });
        count(action);
      } catch (error) {
        if ((error as { name?: string } | null)?.name === 'AbortError') return;
        clickLink({ href: film.url, download: file.name });
        count('save');
        setSaid('Couldn\'t open the share sheet, so the video went to your downloads. Post it from there.');
      }
      return;
    }
    clickLink({ href: film.url, download: file.name });
    count(action === 'more' ? 'save' : action);
    setSaid(action === 'save' ? 'Saved to your downloads.' : `Saved to your downloads. Post it on ${action === 'instagram' ? 'Instagram' : 'Facebook'} from there.`);
  };

  const act = (action: Action) => {
    setSaid('');
    if (mode === 'video') { void actVideo(action); return; }
    if (action === 'all') { void shareAll(); return; }
    if (action === 'link') { void copyLink(); return; }
    if (action === 'facebook' && format === 'link') {
      count('facebook');
      clickLink({ href: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(link)}`, target: '_blank', rel: 'noopener noreferrer' });
      return;
    }
    if (!picture) return;
    if (action === 'save') {
      saveFile(picture);
      count('save');
      setSaid('Saved to your downloads.');
      return;
    }
    if (action === 'more') { void shareSheet(picture, 'more', { title: words.subject, text: words.body }); return; }
    if (action === 'email') {
      if (canSheet) { void shareSheet(picture, 'email', { title: words.subject, text: words.body }); return; }
      saveFile(picture);
      count('email');
      setSaid('Your mail app opens with the words in place. The picture is in your downloads, so attach it from there.');
      // The download goes first; some browsers drop it if the mail app takes over in the same moment.
      window.setTimeout(() => clickLink({ href: `mailto:?subject=${encodeURIComponent(words.subject)}&body=${encodeURIComponent(words.body)}` }), 300);
      return;
    }
    // Instagram, and Facebook with a Story or Post picture.
    if (canSheet) { void shareSheet(picture, action); return; }
    saveFile(picture);
    count(action);
    setSaid(`Saved to your downloads. Post it on ${action === 'instagram' ? 'Instagram' : 'Facebook'} from there.`);
  };

  const needsPicture = (action: Action) => action !== 'link' && action !== 'all' && !(action === 'facebook' && format === 'link');
  const actions: Action[] = ['instagram', 'facebook', 'email', 'link', 'save'];
  if (canSheet) actions.push('more');
  actions.push('all');
  const shown = failed ? actions.filter((action) => !needsPicture(action)) : actions;
  const videoActions: Action[] = ['instagram', 'facebook', 'save', 'link'];
  if (film?.file && inTheHand() && navigator.canShare?.({ files: [film.file] })) videoActions.splice(3, 0, 'more');
  const videoBusy = !film?.file && !film?.failed;
  const showVideo = mode === 'video' && Boolean(film);

  return createPortal(
    <div className={styles.wrap} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={sheetRef} className={styles.sheet} role="dialog" aria-modal="true" aria-labelledby="cardShareTitle" data-testid="cardShareSheet">
        <div className={styles.head}>
          <h2 id="cardShareTitle">{card.sealed ? 'Share the sealed card' : 'Share this card'}</h2>
          <button ref={closeRef} type="button" className={styles.round} aria-label="Close" onClick={onClose}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        {film ? (
          <div className={styles.seg} role="group" aria-label="Share as" data-testid="cardShareMode">
            {(['picture', 'video'] as Mode[]).map((each) => (
              <button key={each} type="button" aria-pressed={mode === each} data-testid={`cardShareMode.${each}`} onClick={() => { setMode(each); setSaid(''); }}>
                {each === 'picture' ? 'Picture' : 'Video'}
              </button>
            ))}
          </div>
        ) : null}
        {showVideo && film ? (
          <div className={styles.preview}>
            <video
              className={styles.film}
              src={film.url ?? film.src}
              autoPlay
              muted
              loop
              playsInline
              aria-label="The video that would be shared: the card arriving and opening, with no note or name in it"
              data-testid="cardShareVideoPreview"
            />
          </div>
        ) : null}
        <div className={styles.preview} hidden={showVideo}>
          {picture ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={picture.url} alt="The picture that would be shared" data-testid="cardSharePicture" />
          ) : failed ? (
            <div className={styles.failed} role="alert">
              <span>Couldn&apos;t draw this picture. Check your connection and try again, or copy the link instead.</span>
              <button type="button" className={styles.retry} onClick={() => setAttempt((n) => n + 1)}>Try again</button>
            </div>
          ) : <div className={styles.drawing} data-format={format} role="status" aria-label="Drawing the picture" />}
        </div>
        {showVideo ? <p className={styles.filmNote}>The card arriving and opening, with the paper sounds. Nobody&apos;s note or name is in it.</p> : null}
        <div className={styles.seg} role="group" aria-label="Size" hidden={showVideo}>
          {SIZES.map((size) => (
            <button key={size.format} type="button" aria-pressed={format === size.format} onClick={() => { setFormat(size.format); setSaid(''); }}>{size.label}</button>
          ))}
        </div>
        {hasNote && format !== 'link' && !showVideo ? (
          <div className={styles.noteRow}>
            <label htmlFor="cardShareNote">
              <b>Show the note</b>
              <small>
                {mine
                  ? (withNote ? 'This picture shows your words and first name.' : 'Your words and name stay private. Your address never shows.')
                  : (withNote ? `This picture shows ${from}'s words and first name. Only share them if ${from} wouldn't mind.` : `${from}'s words and name stay private. Your address never shows.`)}
              </small>
            </label>
            <input id="cardShareNote" className={styles.switch} type="checkbox" role="switch" checked={withNote} onChange={(event) => setWithNote(event.target.checked)} />
          </div>
        ) : null}
        {publicCard && hasNote && slug && !card.sealed ? (
          <div className={styles.noteRow} data-testid="cardSharePublic">
            <label htmlFor="cardSharePublic">
              <b>Public link</b>
              <small>
                {publicId
                  ? 'Anyone with the link can read your words and first name. Your address never shows.'
                  : 'Only the person you sent it to can read your words. The link shows the picture.'}
              </small>
            </label>
            <input id="cardSharePublic" className={styles.switch} type="checkbox" role="switch" checked={Boolean(publicId)} disabled={publicBusy} onChange={(event) => void setPublic(event.target.checked)} />
          </div>
        ) : null}
        <div className={styles.acts}>
          {(showVideo ? videoActions : shown).map((action) => (
            <button key={action} type="button" data-action={action} disabled={showVideo ? action !== 'link' && videoBusy : needsPicture(action) && !picture} onClick={() => act(action)}>
              <span className={styles.ic}><svg viewBox="0 0 24 24" aria-hidden="true">{ICONS[action]}</svg></span>
              {ACTION_LABELS[action]}
            </button>
          ))}
        </div>
        <div className={styles.say} aria-live="polite" data-testid="cardShareSay">{said}</div>
      </div>
    </div>,
    document.body,
  );
}
