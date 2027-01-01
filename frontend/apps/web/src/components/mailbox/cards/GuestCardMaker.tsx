'use client';

// ============================================================
// Making a card on its public page without an account (server switch
// CARD_GUEST_SEND, December 21, 2026): the card turns over and is written on
// its own back, in the pen; signed with a name (or by hand); sealed on the
// table as every card is; and its maker gets a short link to send themselves.
// Pantopus contacts nobody. The link and the key that takes the card back are
// kept in this browser (guestCards), since there is no account to keep them.
// ============================================================

import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import * as api from '@pantopus/api';
import type { CardSignature } from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { cardPicture, TABLE_ART, WAX } from './cardArt';
import CardBack, { writingStyle } from './CardBack';
import CardFlip from './CardFlip';
import CardKeep, { type KeptCard } from './CardKeep';
import { PaperFront, useNoteFit } from './CardPaper';
import CardTable, { type TableCard } from './CardTable';
import { SignaturePad } from './cardSignature';
import { CardStripContext, envelopeArt } from './cardKind';
import { dayFromHere, nextBirthday, occasionShareWords, occasionWords } from './cardOccasions';
import { readPublicCardDraft, savePublicCardDraft } from './cardDraft';
import {
  cardToHere, cardWordsHere, cardsMadeHere, forgetMadeCard, forgetMadeCards, handOn, keepFromName, keepMadeCard, lastFromName, markHandedOn, onMadeCardsChange, plainLink, rememberCardTo, type MadeCard,
} from './guestCards';
import { downloadIcs } from '@/components/hub/around-you/calendar';
import type { PublicOccasion } from '@/lib/publicShare';
import { PhotoFrontContext } from './PhotoCardFront';
import type { PhotoCardMade } from './PhotoCardStudio';
import type { PublicDesign } from './PublicCards';
import styles from './PublicCards.module.css';

const NOTE_MAX = 300;
const NAME_MAX = 40;
// Beginnings, not whole notes: what follows can only come from the person writing.
const OPENERS = ['I still think about ', 'Thank you for ', 'This year I was glad ', 'I miss '];
const THANKS_OPENERS = ['Thank you for ', 'It meant a lot that ', 'Every time I use it, '];

const letters = (text: string) => [...text].length;
const clip = (text: string, most: number) => [...text].slice(0, most).join('');
/** A name short enough for a button. */
const brief = (name: string) => (letters(name) > 26 ? `${clip(name, 25).trimEnd()}…` : name);
/** The name as the card prints it: whole, as it was typed (firstNameOf leaves words joined this way alone). */
const asSigned = (name: string) => name.trim().replace(/\s+/g, '\u00a0');
const said = (error: unknown): string | null => {
  const answer = error as { message?: unknown; statusCode?: number; data?: { error?: unknown } } | null;
  return typeof answer?.data?.error === 'string' ? answer.data.error : null;
};
/** What goes with a card's link. One for another day, still sealed, also says when it opens. */
const opensLater = (card: MadeCard): string | null => {
  const seal = occasionWords(card.kind)?.seal;
  return card.opensAt && Date.parse(card.opensAt) > Date.now() && seal ? seal.opens(card.opensDay ?? '') : null;
};
const shareWords = (card: MadeCard) =>
  occasionShareWords(card.name ?? (card.design.startsWith('thank-you') ? 'thank-you card' : 'Christmas card'), card.to, opensLater(card), occasionWords(card.kind)?.share?.(card.address === true));
/** A new address as it's typed: up to five short lines (the server checks it again). */
const ADDRESS_MAX = 240;

/** What putting a card away needs: what's on it, how to send it, and what to show once it's there to hand on. */
export type Sealing = {
  note: string; fromName: string; toName: string; signature: CardSignature | null;
  onSeal: () => Promise<{ ok: true } | { ok: false; message: string | null }>;
  onClose: () => void; closeLabel: string;
  /** It's made; `gone`, its link and what can be done with it; `went`, shared from here. */
  made: boolean; gone: ReactNode; goneWords: string; went: boolean;
  /** Something lies over it. */
  paused: boolean;
};
/** One that doesn't lie on the table as every card does (the red envelope): how it's shown, how it's put away, and its words. */
export type CardLook = {
  className: string;
  words: { begin: string; seal: string; back: string; another: string; note: string };
  /** `box`: the box to write in, which has to be on the page before it's asked for. */
  lying: (parts: { writing: boolean; start: () => void; box: ReactNode; fromName: string; toName: string; signature: CardSignature | null }) => ReactNode;
  sealing: (sealing: Sealing) => ReactNode;
};

/** The open envelope a card lies on while it's chosen. */
export function LyingEnvelope({ table }: { table: TableCard }) {
  return (
    <div className={styles.envelope} aria-hidden="true">
      {['env-flap-in.webp', 'env-inside.webp', 'env-pocket-shadow.webp', 'env-pocket.webp'].map((name, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={name} src={`/holiday-cards/table/${envelopeArt(table)}${name}`} alt="" className={i === 0 ? styles.flapIn : undefined} />
      ))}
    </div>
  );
}

export default function GuestCardMaker({ design, table, year, mailedOn, words, after, onPreview, begin = 0, occasion = null, beforeDay = false, own = null, ownWords = '', onDone, openers, look = null, blessing = null, sealedDay }: {
  design: PublicDesign;
  /** The card as the table draws it (its cloth, strip and envelope). */
  table: TableCard;
  year: number;
  /** The day on a public page's postmark. */
  mailedOn: string;
  /** Its caption and lines, shown until it's being written on. */
  words: ReactNode;
  /** What follows on the page: the app, all the cards, the foot. */
  after: ReactNode;
  /** "See how it opens": a sample of this card, opened as its reader would. */
  onPreview: () => void;
  /** Counts up when they chose to write from the sample. */
  begin?: number;
  /** A card for another day (cardOccasions): its words, and whether it stays sealed until that day begins. */
  occasion?: PublicOccasion | null;
  beforeDay?: boolean;
  /** Its front is their own picture (the page draws it, PhotoFrontContext): the file goes with the card as it's sealed. */
  own?: Pick<PhotoCardMade, 'file' | 'frame' | 'caption'> | null;
  /** What a card for any occasion is for, in their words (the page asks; `design` has them as its line). */
  ownWords?: string;
  /** Beginnings for the note, in place of its occasion's own. */
  openers?: string[];
  /** Its card is sealed and put away: the page starts clean too. */
  onDone?: () => void;
  look?: CardLook | null;
  /** A red envelope's blessing, by its id. */
  blessing?: string | null;
  /** The day this one stays sealed until, where its picture has one of its own. */
  sealedDay?: string;
}) {
  const thanks = design.kind === 'thank_you';
  const day = occasionWords(occasion?.kind);
  const strip = table.strip ?? null;
  // One draft for all of an occasion's pictures, so choosing another keeps what was written.
  const draftKey = occasion ? `occasion-${occasion.kind}` : design.id;
  // Before its day comes here (the server decides again as the card is made), or a day of its sender's choosing.
  const picksDay = occasion?.pick_days ?? 0;
  const canSeal = Boolean(day?.seal) && (beforeDay || picksDay > 0);
  const [sealWanted, setSealWanted] = useState(!picksDay);
  const [chosen, setChosen] = useState('');
  const seals = canSeal && sealWanted;
  const sealedTo = seals ? (picksDay ? chosen : sealedDay ?? occasion?.sealed_day ?? '') : '';
  const [address, setAddress] = useState('');
  const [writing, setWriting] = useState(false);
  const [showBack, setShowBack] = useState(true);
  const [note, setNote] = useState('');
  const [to, setTo] = useState('');
  const [from, setFrom] = useState('');
  const [signature, setSignature] = useState<CardSignature | null>(null);
  const [signing, setSigning] = useState(false);
  const [problem, setProblem] = useState<{ field: 'note' | 'from' | 'day' | null; text: string } | null>(null);
  const [sealing, setSealing] = useState(false);
  /** The birthday being asked for, for a reminder; null when it isn't. */
  const [birthday, setBirthday] = useState<string | null>(null);
  const [made, setMade] = useState<MadeCard | null>(null);
  const [handed, setHanded] = useState<string | null>(null);
  // Shared from the last screen (a copied link may never be pasted): the envelope leaves the table.
  const [went, setWent] = useState(false);
  // One per card: every try to seal this card carries it, so a lost answer never makes two.
  const requestId = useRef<string | null>(null);
  const counted = useRef(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const fromBox = useRef<HTMLInputElement>(null);
  const dayBox = useRef<HTMLInputElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const noteStyle = writingStyle(useNoteFit(note));

  useEffect(() => {
    const kept = readPublicCardDraft(draftKey);
    // What it's for was said again since, and differently: that is another card, so the note kept for the last one stays out of it.
    const draft = kept?.words && cardWordsHere() && kept.words !== cardWordsHere().trim() ? null : kept;
    if (draft) setNote(clip(draft.message, NOTE_MAX));
    if (draft?.address) setAddress(draft.address);
    setTo(draft?.toName || cardToHere());
    setFrom((typed) => typed || lastFromName());
  }, [draftKey]);
  // Kept on this device as it's written, so leaving the page (or the app the link opened in) doesn't lose it.
  useEffect(() => {
    if (writing && !made) savePublicCardDraft({ designId: draftKey, message: note, toName: to, address, words: ownWords });
  }, [writing, made, draftKey, note, to, address, ownWords]);
  // Another picture, or what it's for, is another card to the server, whatever the note.
  useEffect(() => { requestId.current = null; }, [design.id, own, ownWords, blessing]);

  // For counting: the day it's for. Nothing of what they wrote.
  const counting: Record<string, string> = occasion ? { occasion: occasion.kind } : {};

  const write = (text: string) => {
    if (!counted.current && text.trim()) { counted.current = true; api.recordFunnelEvent('card_write_started', counting); }
    requestId.current = null;
    setProblem(null);
    setNote(clip(text, NOTE_MAX));
  };
  const start = (opener?: string) => {
    setWriting(true);
    setShowBack(true);
    if (opener) write(opener);
    // The focus must be asked for inside the tap, or a phone doesn't bring its keyboard up.
    box.current?.focus({ preventScroll: true });
    window.requestAnimationFrame(() => {
      top.current?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      const end = box.current?.value.length ?? 0;
      box.current?.setSelectionRange(end, end);
    });
  };
  const startNow = useRef(start);
  startNow.current = start;
  useEffect(() => { if (begin) startNow.current(); }, [begin]);
  const turnBack = () => { setWriting(false); setProblem(null); };

  const seal = () => {
    if (!note.trim()) {
      setShowBack(true);
      setProblem({ field: 'note', text: 'Write a few words first.' });
      box.current?.focus();
      return;
    }
    if (!from.trim()) {
      setProblem({ field: 'from', text: 'Add your name, so they know who it’s from.' });
      fromBox.current?.focus();
      return;
    }
    // An iPhone's own calendar offers every day there is, whatever the box allows.
    const dayWrong = !seals || !picksDay ? null
      : !chosen ? 'Pick the day it opens.'
        : chosen < dayFromHere(1) ? 'Pick a day after today. To send it today, turn that off.'
          : chosen > dayFromHere(picksDay) ? `Pick a day in the next ${picksDay} days.` : null;
    if (dayWrong) {
      setProblem({ field: 'day', text: dayWrong });
      dayBox.current?.focus();
      return;
    }
    keepFromName(from.trim());
    api.recordFunnelEvent('card_table_reached', counting);
    setHanded(null);
    setWent(false);
    setBirthday(null);
    setSealing(true);
  };

  const send = async (): Promise<{ ok: true } | { ok: false; message: string | null }> => {
    requestId.current ??= crypto.randomUUID();
    try {
      const answer = await api.mailCompose.makeGuestCard({
        design: design.id, message: note.trim(), from_name: from.trim(), to_name: to.trim() || null, signature,
        time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone, request_id: requestId.current,
        ...(occasion ? { occasion: occasion.kind, seal: seals } : {}),
        ...(picksDay && sealedTo ? { opens_day: sealedTo } : {}),
        ...(occasion?.address && address.trim() ? { new_address: address } : {}),
        ...(occasion?.own_words && ownWords.trim() ? { own_words: ownWords.trim() } : {}),
        ...(blessing ? { blessing } : {}),
        ...(own ? { front: { frame: own.frame, caption: own.caption || null } } : {}),
      }, own?.file);
      const card: MadeCard = { id: answer.card.id, link: answer.link, keep: answer.keep, design: design.id, to: to.trim(), at: Date.now(),
        ...(occasion?.address && address.trim() ? { address: true } : {}),
        ...(occasion ? { kind: occasion.kind, name: occasion.name, ...(answer.card.opens_at ? { opensAt: answer.card.opens_at, opensDay: sealedTo } : {}) } : {}) };
      keepMadeCard(card);
      savePublicCardDraft({ designId: draftKey, message: '', toName: '' });
      rememberCardTo('');
      setMade(card);
      return { ok: true };
    } catch (error) {
      return { ok: false, message: said(error) ?? 'Your card didn’t go. Check your connection and try again.' };
    }
  };

  const pass = async (copyOnly: boolean) => {
    if (!made) return;
    const how = await handOn(made.link, shareWords(made), copyOnly);
    if (how === 'shared' || how === 'copied') {
      markHandedOn(made.id, how);
      api.recordFunnelEvent('card_link_shared', { how: how === 'shared' ? 'share' : 'copy', ...counting });
    }
    if (how === 'shared') setWent(true);
    if (how === 'copied') setHanded(`Link copied. Paste it in a message${made.to ? ` to ${made.to}` : ''}.`);
    else if (how === 'shared') setHanded(opensLater(made) ? `It opens ${opensLater(made)}, in any browser.` : 'They can open it right away, in any browser.');
    else if (how === 'failed') setHanded('Couldn’t copy it from here. Press and hold the link to copy it.');
  };

  /** The same card for someone else: its picture, note and signature stay; the name on the envelope goes. */
  const another = () => {
    setSealing(false);
    setMade(null);
    setTo('');
    requestId.current = null;
    start();
  };
  const takeBack = async () => {
    if (!made || !(await takeBackMade(made))) return;
    setSealing(false);
    setMade(null);
    requestId.current = null;
  };

  // What they made, to save or print: from what is on this screen.
  const [keeping, setKeeping] = useState(false);
  const pageFront = useContext(PhotoFrontContext);
  const kept = useMemo<KeptCard>(() => ({
    card: table, note: note.trim(), fromName: asSigned(from), toName: to.trim() || null, signature, mailedOn: new Date().toISOString(),
    address: occasion?.address ? address.split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 5).join('\n') || null : null, front: own ? pageFront : null,
  }), [table, note, from, to, signature, address, occasion, own, pageFront]);
  /**
   * A birthday comes back: next year's in their own calendar, made here, so whose it is stays on this device. The day is
   * the one the card opens on; without one it's asked for, since a card is often made a few days before.
   */
  const nextYear = (day: string | null | undefined) => {
    if (!made) return;
    if (!day) { setBirthday(dayFromHere(0)); return; }
    downloadIcs({ title: made.to ? `${made.to}’s birthday` : 'A birthday card to write', detail: 'Write them a card.', url: `${window.location.origin}/cards/birthday`,
      starts_at: `${nextBirthday(day)}T12:00:00Z`, ends_at: null, all_day: true, timezone: 'UTC', yearly: true }, `birthday-${made.id}`);
    setBirthday(null);
  };

  const count = letters(note);
  const share = typeof navigator !== 'undefined' && 'share' in navigator;
  const who = to.trim();

  const noteBox = (
    <>
      <label htmlFor="guest-card-note" className="sr-only">{look?.words.note ?? 'Your note on the back of the card'}</label>
      <textarea
        ref={box}
        id="guest-card-note"
        value={note}
        onChange={(event) => write(event.target.value)}
        placeholder={who ? `Dear ${who},` : 'Write here…'}
        aria-invalid={problem?.field === 'note' || undefined}
        className="h-full w-full resize-none border-0 bg-transparent p-0 placeholder:text-[#2c4a8a]/45 focus:outline-none focus:ring-0"
        style={noteStyle}
        tabIndex={writing && showBack ? 0 : -1}
        data-testid="guestCardNote"
      />
    </>
  );
  const gone = made ? (
    <>
      <p data-testid="guestCardNext">{handed ?? `Now send it${made.to ? ` to ${made.to}` : ''}. It isn’t on its way until you do.`}</p>
      <div data-row>
        {went ? <button type="button" data-strong onClick={another} data-testid="guestCardAnother">{look?.words.another ?? 'Same card for someone else'}</button> : null}
        {share ? <button type="button" data-strong={went ? undefined : true} onClick={() => { void pass(false); }} data-testid="guestCardShare">{went ? 'Send it again' : made.to ? `Send it to ${brief(made.to)}` : 'Send the link'}</button> : null}
        <button type="button" data-strong={share || went ? undefined : true} onClick={() => { void pass(true); }} data-testid="guestCardCopy">Copy link</button>
      </div>
      <p data-testid="guestCardLink" style={{ userSelect: 'text', WebkitUserSelect: 'text' }}>{plainLink(made.link)}</p>
      {birthday !== null ? (
        <div data-row>
          <label>Their birthday <input type="date" autoFocus value={birthday} onChange={(event) => setBirthday(event.target.value)} data-testid="guestCardBirthday" /></label>
          <button type="button" disabled={!birthday} onClick={() => nextYear(birthday)} data-testid="guestCardBirthdayAdd">Add to my calendar</button>
          <button type="button" onClick={() => setBirthday(null)}>Not now</button>
        </div>
      ) : (
      <div data-row>
        <a href={made.link} target="_blank" rel="noreferrer" data-testid="guestCardSee">See it as they will</a>
        <button type="button" onClick={() => setKeeping(true)} data-testid="guestCardKeep">Save or print</button>
        {went ? null : <button type="button" onClick={another} data-testid="guestCardAnother">{look?.words.another ?? 'Same card for someone else'}</button>}
        <button type="button" onClick={() => { void takeBack(); }} data-testid="guestCardTakeBack">Take it back</button>
        {occasion?.kind === 'birthday' ? <button type="button" onClick={() => nextYear(made.opensDay)} data-testid="guestCardNextYear">Remind me next year</button> : null}
      </div>
      )}
    </>
  ) : null;
  const closeTable = () => { setSealing(false); if (made) { setMade(null); setWriting(false); setNote(''); setTo(''); setAddress(''); setChosen(''); setSignature(null); requestId.current = null; onDone?.(); } };
  const closeLabel = made ? 'Done' : 'Back to writing';
  const goneWords = went ? `On its way${made?.to ? ` to ${made.to}` : ''}.` : look ? 'It’s ready.' : 'Your card is ready.';

  return (
    <>
      {look ? (
        <div ref={top} className={look.className} data-writing={writing || undefined} data-testid="guestCard">
          <CardStripContext.Provider value={strip}>{look.lying({ writing, start: () => start(), box: noteBox, fromName: asSigned(from) || '…', toName: who, signature })}</CardStripContext.Provider>
        </div>
      ) : (
      <div ref={top} className={`${styles.lying} ${writing ? styles.writing : ''}`} data-testid="guestCard">
        <LyingEnvelope table={table} />
        <div className={styles.card} data-lands>
          <CardFlip
            showBack={writing && showBack}
            front={(
              <button type="button" className={styles.lyingButton} onClick={() => start()} tabIndex={writing && showBack ? -1 : 0}
                aria-label={`Write on this card: ${design.caption || 'your picture'}`} data-testid="guestCardFront">
                <PaperFront design={design.id} caption={design.caption} paper={design.paper} year={year} mailedOn={mailedOn} strip={strip} />
              </button>
            )}
            back={(
              <CardStripContext.Provider value={strip}>
              <CardBack number={design.number} paper={design.paper} fromName={asSigned(from) || '…'} year={year} signature={signature}>
                {noteBox}
              </CardBack>
              </CardStripContext.Provider>
            )}
          />
        </div>
      </div>
      )}
      <div className={styles.side}>
        {writing ? (
          <div className={styles.maker} data-testid="guestCardMaker">
            <div className={styles.makerRow}>
              {look ? <span /> : (
              <button type="button" className={styles.ghost} aria-pressed={!showBack} onClick={() => setShowBack((back) => !back)} data-testid="guestCardTurn">
                {showBack ? 'Turn it over' : 'Back to writing'}
              </button>
              )}
              <span aria-live="polite" className={styles.count} data-full={count >= NOTE_MAX || undefined}>{count} of {NOTE_MAX} letters</span>
            </div>
            {count === 0 ? (
              <div className={styles.openers}>
                <span id="guest-openers">Not sure how to start?</span>
                <div role="group" aria-labelledby="guest-openers">
                  {(openers ?? day?.openers ?? (thanks ? THANKS_OPENERS : OPENERS)).map((opener) => (
                    <button key={opener} type="button" className={styles.ghost} onClick={() => start(opener)}>{opener.trim()}…</button>
                  ))}
                </div>
              </div>
            ) : null}
            {occasion?.address ? (
              <label className={styles.addressSlip}>
                <span>Our new address</span>
                <textarea value={address} rows={3} maxLength={ADDRESS_MAX} autoComplete="street-address" placeholder={'214 Marigold Way\nTampa, FL 33600'}
                  onChange={(event) => { requestId.current = null; setProblem(null); setAddress(event.target.value); }} data-testid="guestCardAddress" />
                <small>They see it once they open the card. Leave it out if you’d rather they ask.</small>
              </label>
            ) : null}
            <div className={styles.names}>
              <label className={styles.composeField}>
                <span className={styles.composeLabel}>To</span>
                <input type="text" value={to} maxLength={NAME_MAX} autoComplete="off" placeholder={day?.toWhom ?? 'Mom'} className={styles.composeInput}
                  onChange={(event) => { requestId.current = null; setTo(event.target.value); }} data-testid="guestCardTo" />
              </label>
              <label className={styles.composeField}>
                <span className={styles.composeLabel}>From</span>
                <input ref={fromBox} type="text" value={from} maxLength={NAME_MAX} autoComplete="given-name" placeholder="Your name" className={styles.composeInput}
                  aria-invalid={problem?.field === 'from' || undefined}
                  onChange={(event) => { requestId.current = null; setProblem(null); setFrom(event.target.value); }} data-testid="guestCardFrom" />
              </label>
            </div>
            {canSeal && day?.seal ? (
              <div className={styles.sealBox}>
                <label className={styles.sealRow}>
                  <span>
                    <b>{day.seal.label}</b>
                    <span>{sealWanted ? day.seal.line : day.seal.off}</span>
                  </span>
                  <input type="checkbox" role="switch" checked={sealWanted} data-testid="guestCardSeal"
                    onChange={(event) => {
                      requestId.current = null; setProblem(null); setSealWanted(event.target.checked);
                      // The day to pick opens under it, and may be behind the button at the foot of the screen.
                      if (event.target.checked) requestAnimationFrame(() => dayBox.current?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
                    }} />
                </label>
                {picksDay && sealWanted ? (
                  <label className={styles.dayRow}>
                    <span>{day.seal.pick}</span>
                    <span className={styles.dayBox} data-empty={!chosen || undefined}>
                      <input ref={dayBox} type="date" value={chosen} min={dayFromHere(1)} max={dayFromHere(picksDay)} aria-invalid={problem?.field === 'day' || undefined} className={styles.composeInput}
                        onChange={(event) => { requestId.current = null; setProblem(null); setChosen(event.target.value); }} data-testid="guestCardDay" />
                    </span>
                  </label>
                ) : null}
              </div>
            ) : null}
            <div className={styles.makerRow}>
              <button type="button" className={styles.ghost} onClick={() => { setShowBack(true); setSigning(true); }} data-testid="guestCardSign">
                {signature ? 'Sign again' : 'Sign it by hand'}
              </button>
              {signature ? <button type="button" className={styles.ghost} onClick={() => { requestId.current = null; setSignature(null); }}>Use my typed name</button> : null}
            </div>
          </div>
        ) : words}
        <div className={styles.makerBar}>
          {problem ? <p role="alert" className={styles.problem} data-testid="guestCardProblem">{problem.text}</p> : null}
          <button type="button" className={styles.primary} onClick={() => (writing ? seal() : start())} data-testid="guestCardGo">
            {writing ? look?.words.seal ?? 'Seal it' : look?.words.begin ?? 'Write on this card'}
          </button>
        </div>
        <div className={styles.actions}>
          {writing ? (
            <p className={styles.small}>
              Next you get a link to send{who ? ` to ${who}` : ''}. We don’t contact anyone. {address.trim() ? 'Anyone with the link can read your address, so send it only to people you’d give it to.' : own ? 'Only people with the link can read it and see your picture.' : 'Only people with the link can read it.'}
              {' '}By making a card you agree to the <Link href="/terms">Terms</Link>.
            </p>
          ) : (
            <p className={styles.small}>Free, with no account and no app. You get a link to text them, and it opens in any browser.</p>
          )}
          {writing
            ? <button type="button" className={styles.link} onClick={turnBack} data-testid="guestCardBack">{look?.words.back ?? 'Back to the picture'}</button>
            : <button type="button" className={styles.secondary} onClick={onPreview} data-testid="publicCardTryOpen">See how it opens</button>}
          <CardsMadeHere />
          {after}
        </div>
      </div>
      {signing ? (
        <SignaturePad initial={signature} wax={WAX} onClose={() => setSigning(false)}
          onTyped={() => { setSignature(null); setSigning(false); }}
          onDone={(signed) => { requestId.current = null; setSignature(signed); setSigning(false); }} />
      ) : null}
      {sealing && made && keeping ? <CardKeep kept={kept} onClose={() => setKeeping(false)} /> : null}
      {sealing ? (look ? look.sealing({ note: note.trim(), fromName: asSigned(from), toName: who || 'Someone special', signature, onSeal: send, onClose: closeTable, closeLabel, made: made !== null, gone, goneWords, went, paused: keeping }) : (
        <CardTable
          paused={keeping}
          card={{ ...table, signature, ...(sealedTo && day?.seal ? { sealed: true, sealed_mark: day.seal.stamp(sealedTo) } : {}) }}
          note={note.trim()}
          fromName={asSigned(from)}
          toName={who || 'Someone special'}
          improved
          closeLabel={closeLabel}
          onClose={closeTable}
          sendMoment={{
            firstName: who || 'whoever opens your link',
            onSeal: send,
            stays: !went,
            goneWords,
            gone,
          }}
        />
      )) : null}
    </>
  );
}

/** Asks, takes the card back and forgets it here. Answers whether it's gone. */
async function takeBackMade(card: MadeCard): Promise<boolean> {
  const yes = await confirmStore.open({
    title: 'Take this card back?',
    description: `Its link stops working${card.to ? `, and ${card.to} can’t open it` : ''}. This can’t be undone.`,
    confirmLabel: 'Take it back',
    givesUp: true,
  });
  if (!yes) return false;
  try {
    await api.mailCompose.takeBackGuestCard(card.id, card.keep);
  } catch (error) {
    // 404: the server has no such card any more, so there is nothing here to keep. Anything else is said in its words
    // (someone saved it to their mailbox: it's theirs now), and the card stays in the list.
    if ((error as { statusCode?: number } | null)?.statusCode !== 404) {
      await confirmStore.open({ title: 'It wasn’t taken back', description: said(error) ?? 'Check your connection and try again.', confirmLabel: 'OK' });
      return false;
    }
  }
  forgetMadeCard(card.id);
  return true;
}

/** Its picture, or its stamp where the front was their own: that isn't kept here. */
const thumbOf = (card: MadeCard) => {
  const stamp = card.design === 'photo-card' ? occasionWords(card.kind)?.art.stamp : null;
  return stamp ? `${TABLE_ART}${stamp}` : cardPicture(card.design, 'thumb');
};
const HANDED = { shared: 'Link sent', copied: 'Link copied' } as const;
/** Asks before the links and take-back keys go: nothing else holds them. */
async function forgetAll(): Promise<void> {
  const yes = await confirmStore.open({
    title: 'Forget these cards on this device?',
    description: 'Links you’ve sent keep working. You won’t be able to send them again or take a card back.',
    confirmLabel: 'Forget them',
  });
  if (yes) forgetMadeCards();
}

/** The cards made on this device, each with its link again. Until there is one nothing shows, or `empty` on a page of their own. */
export function CardsMadeHere({ empty }: { empty?: string }) {
  const [cards, setCards] = useState<MadeCard[] | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    const read = () => setCards(cardsMadeHere());
    read();
    return onMadeCardsChange(read);
  }, []);
  if (!cards?.length) return cards && empty ? <p className={styles.small}>{empty}</p> : null;
  const pass = async (card: MadeCard) => {
    const how = await handOn(card.link, shareWords(card));
    if (how !== 'shared' && how !== 'copied') return;
    markHandedOn(card.id, how);
    setCopied(how === 'copied' ? card.id : null);
    api.recordFunnelEvent('card_link_shared', { how: how === 'shared' ? 'share' : 'copy', ...(card.kind ? { occasion: card.kind } : {}) });
  };
  return (
    <section className={styles.made} aria-labelledby="cards-made-here" data-testid="cardsMadeHere">
      <h2 id="cards-made-here">Cards you made here</h2>
      <ul>
        {(all ? cards : cards.slice(0, 3)).map((card) => (
          <li key={card.id}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={thumbOf(card)} alt="" loading="lazy" />
            <span className={styles.madeWords}>
              <b>{card.to ? `For ${card.to}` : 'A card'}</b>
              <span>{card.handedOn ? HANDED[card.handedOn] : 'Not sent yet'}</span>
            </span>
            <button type="button" className={styles.ghost} onClick={() => { void pass(card); }}>{copied === card.id ? 'Copied' : card.handedOn === 'shared' ? 'Send again' : 'Send it'}</button>
            <button type="button" className={styles.ghost} onClick={() => { void takeBackMade(card); }} aria-label={`Take back the card${card.to ? ` for ${card.to}` : ''}`}>Take back</button>
          </li>
        ))}
      </ul>
      <p>
        {cards.length > 3 && !all ? <button type="button" onClick={() => setAll(true)}>See all {cards.length}</button> : null}
        <button type="button" onClick={() => { void forgetAll(); }}>Forget these on this device</button>
      </p>
    </section>
  );
}
