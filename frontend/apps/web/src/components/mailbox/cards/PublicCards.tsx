'use client';

// ============================================================
// The public card pages (on with Christmas cards), where someone who came from a
// shared picture or an ad sees a card and can send one: the table in the picture's
// own colour, the card lying on it, and the way to send it. Never a person's name
// or note, except on a card its sender made public (`shared`, 2026-11-29): its words
// and their first name. Signing up from here credits whoever shared the link. On a phone the
// first way is the app, and getting it here carries the card through the install.
// ============================================================

import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import * as api from '@pantopus/api';
import { authPageHref } from '@/lib/auth-utils';
import StoreLink from '@/components/public-share/StoreLink';
import { cardPicture, isVerseReference, TABLE_ART, tableEdge, tableTint } from './cardArt';
import { cardHand } from './cardFont';
import { PaperFront } from './CardPaper';
import { openingPicks, Row, scrollToStart, useNearPicture } from './CardShelves';
import CardTable, { type TableCard } from './CardTable';
import CardAway from './CardAway';
import { backIn } from './cardSearch';
import { readPublicCardDraft, savePublicCardDraft } from './cardDraft';
import { withRef } from './cardLinks';
import GuestCardMaker, { CardsMadeHere } from './GuestCardMaker';
import { landHere } from './stampTravel';
import { stampEntryIntent } from '@/lib/entryIntent';
import { launchFeatures } from '@/lib/featureFlags';
import styles from './PublicCards.module.css';

const art = (name: string) => `${TABLE_ART}${name}`;
const SLATE = '#3b4c6e';
// Every picture on a public page prints the same postmark: there's no person's day to print.
const POSTMARK_DAY = '2026-12-25';
/** A thank-you card's page (Wave 5): a fixed postmark day too, never this browser's clock. */
const THANKS_POSTMARK_DAY = '2026-12-27';
const NOTE_MAX = 300;
const TO_NAME_MAX = 40;
const SAMPLE_CHRISTMAS_NOTE = 'Wishing you a warm, peaceful Christmas and a bright new year ahead.';
const SAMPLE_THANKS_NOTE = 'Thank you so much — it truly meant the world to us.';

export type PublicDesign = { id: string; number: number; slug: string; caption: string; paper: string; collection?: string | null; table: string;
  mood?: 'reverence' | 'santa' | 'nostalgia' | null; verse?: string | null; credit?: string | null;
  /** A thank-you card's design (Wave 5): its words, the cream envelope and "THANK YOU" under its picture. */
  kind?: 'thank_you' };
export type PublicCollection = {
  id: string; name: string; designs: string[];
  /** The shelves' facts (card shelves SPEC A3): the short name, the public name in a link, the line, the opening card, the parts. */
  short?: string; slug?: string; line?: string; pick?: string; parts?: { name: string; designs: string[] }[];
};

/**
 * A phone's store button that carries the sending flow through the install (`getStoreDownloadCta`): Google Play
 * hands it to the Android app on its first launch; on an iPhone the tap copies it for the app's Paste button.
 * `joins`: the page's `ref` is a creator's code, and it carries that code's join link instead (`cardsStoreLink`), so the
 * creator is credited when the account is made; the cards are then in the side menu's "Send a Christmas card".
 */
export type PublicCardsStore = { href: string; copyPath: string | null; platform: 'ios' | 'android'; joins?: boolean };

/** Quiet phone app link: keeps web sending effortless inside in-app browsers while preserving app attribution. */
function PreferTheApp({ store, label, testId }: { store: PublicCardsStore; label: string; testId: string }) {
  return (
    <StoreLink href={store.href} copyPath={store.copyPath} className={`${styles.link} ${styles.appLink}`} data-testid={testId}>
      {label}
    </StoreLink>
  );
}

function tableCardFor(design: PublicDesign, year: number): TableCard {
  const thanks = design.kind === 'thank_you';
  return {
    design: design.id,
    number: design.number,
    caption: design.caption,
    paper: design.paper,
    table: design.table,
    mood: design.mood ?? null,
    year,
    sealed: false,
    verse: design.verse ?? null,
    credit: design.credit ?? null,
    ...(thanks ? { kind: 'thank_you' as const, name: 'thank-you card', strip: 'THANK YOU', envelope: 'cream' as const } : {}),
  };
}

/** Interactive sample / preview card on the real Pantopus table — zero login, zero server writes. */
function SampleCardTable({
  design,
  year,
  note,
  fromName,
  toName,
  improved,
  sendLabel,
  onSend,
  onClose,
}: {
  design: PublicDesign;
  year: number;
  note: string;
  fromName: string;
  toName: string;
  improved: boolean;
  sendLabel?: string | null;
  onSend?: () => void;
  onClose: () => void;
}) {
  const thanks = design.kind === 'thank_you';
  return (
    <CardTable
      card={tableCardFor(design, year)}
      note={note}
      fromName={fromName}
      toName={toName}
      mailedOn={thanks ? THANKS_POSTMARK_DAY : POSTMARK_DAY}
      startOnTable={false}
      closeLabel="Back to the card"
      improved={improved}
      sendBack={sendLabel && onSend ? { label: sendLabel, short: 'Send — free', spoken: sendLabel, onSelect: onSend } : null}
      onClose={onClose}
    />
  );
}

/** The way back to the sheet, at the top of every page a stamp there opens. */
export function AllTheCards({ inviteCode, className = '' }: { inviteCode: string | null; className?: string }) {
  return <Link href={withRef('/cards', inviteCode)} className={`${styles.back} ${className}`} data-web-only data-testid="publicCardsAll"><ChevronLeft aria-hidden="true" />All the cards</Link>;
}

/** The top of a card's page: the way back, and its stamp in the corner, where the one tapped on the sheet lands (stampTravel). */
export function CardTop({ slug, stamp, inviteCode }: { slug: string; stamp: string; inviteCode: string | null }) {
  const corner = useRef<HTMLImageElement>(null);
  useEffect(() => { landHere('stamp', slug, corner.current); }, [slug]);
  return (
    <div className={styles.cardTop}>
      <AllTheCards inviteCode={inviteCode} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img ref={corner} src={art(stamp)} alt="" width={242} height={300} />
    </div>
  );
}

/** Where a card's page leads up to: all the Christmas cards, or the thank-you cards. */
export type CardsUp = { path: string; label: string };
const UP: CardsUp = { path: '/cards', label: 'All the cards' };

export function TablePage({ table, children }: { table?: string | null; children: ReactNode }) {
  const edge = tableEdge(table ?? SLATE);
  return (
    <main className={styles.page} style={{ backgroundColor: edge, '--edge': edge } as CSSProperties} data-testid="publicCards">
      {/* Dark from the first paint, so the browser's own bars take the table's colour (over the site's own class on the body). */}
      <style>{`:root,:root body{background:${edge}}`}</style>
      <div className={styles.layers} aria-hidden="true" style={{ backgroundColor: edge }}>
        <div className={styles.table} style={{ backgroundImage: `url(${art('table-cloth.webp')})`, backgroundColor: tableTint(table ?? SLATE) }} />
        <div className={styles.light} style={{ backgroundImage: `url(${art('light.webp')})` }} />
        <div className={styles.vignette} />
        <div className={styles.grain} style={{ backgroundImage: `url(${art('grain.png')})` }} />
      </div>
      {children}
    </main>
  );
}

/** The page a card is chosen on: cream paper, where the card is then written and sealed on the dark table. */
const PAPER = '#f6f1e7';
export function PaperPage({ children }: { children: ReactNode }) {
  return (
    <main className={`${styles.page} ${styles.paper}`} data-testid="publicCards">
      <style>{`:root,:root body{background:${PAPER}}`}</style>
      {children}
    </main>
  );
}

// Under it, the way on from a card to the rest of Pantopus: the guide to sending one, what it costs, the app and help.
export function Foot({ className = '', guide = true }: { className?: string; /** The guide is to Christmas cards: another day's page leaves it out. */ guide?: boolean }) {
  return (
    <div className={`${styles.foot} ${className}`} data-web-only>
      <p>Pantopus — your household, organized. <Link href="/start">What is Pantopus?</Link></p>
      <nav className={styles.footLinks} aria-label="More of Pantopus">
        {guide ? <Link href="/guides/how-to-send-a-christmas-card-online">How to send a Christmas card online</Link> : null}
        <Link href="/mail">Mail</Link>
        <Link href="/pricing">Pricing</Link>
        <Link href="/download">Get the app</Link>
        <Link href="/help">Help</Link>
      </nav>
    </div>
  );
}

/** Signed in, straight to the sending flow with this picture chosen; otherwise through sign-up, which keeps whoever shared the link. */
function sendCardHref(designId: string | null, inviteCode: string | null, signedIn: boolean): string {
  const flow = designId ? `/app/mailbox/cards?design=${encodeURIComponent(designId)}` : '/app/mailbox/cards';
  return signedIn ? flow : authPageHref('/register', flow, inviteCode ? { invite_code: inviteCode } : {});
}

export function PublicCardPage({
  design,
  year,
  inviteCode,
  store = null,
  shared = null,
  sendable = true,
  improved = false,
  mediaFreeLimit = null,
  guestSend = false,
  closed = false,
  up = UP,
}: {
  design: PublicDesign;
  up?: CardsUp;
  /** Christmas cards are over for this year: the card is shown, and the way on is to the ones that can be sent. */
  closed?: boolean;
  year: number;
  inviteCode: string | null;
  store?: PublicCardsStore | null;
  /** A card its sender made public: its words and their first name, shown beside the picture. */
  shared?: { note: string; from: string | null } | null;
  /** False for a picture taken out of Pantopus (founder, 2026-11-30), shown only as a card someone sent: no "Send this card". */
  sendable?: boolean;
  /** True while the Nov 28 card improvements (`CARD_IMPROVEMENTS`) are on: recipients open without an account. */
  improved?: boolean;
  /** How many cards with a photo or voice greeting are free (while `improved` is on). */
  mediaFreeLimit?: number | null;
  /** Someone signed out makes the card right here and gets its link, with no account (server switch CARD_GUEST_SEND). */
  guestSend?: boolean;
}) {
  const router = useRouter();
  // A thank-you card (Wave 5): the cream linen envelope, "THANK YOU" under its picture (one page serves every year it
  // is open, so no year), and its own words.
  const thanks = design.kind === 'thank_you';
  const env = (name: string) => art(thanks ? `cream-${name}` : name);
  const canCompose = sendable && !shared && !closed;
  const [signedIn, setSignedIn] = useState(false);
  const [note, setNote] = useState('');
  const [toName, setToName] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  // "Write on this card" pressed on the sample: the maker starts.
  const [begin, setBegin] = useState(0);

  useEffect(() => { api.recordFunnelEvent('card_door_viewed', { page: 'card' }); }, []);
  useEffect(() => {
    setSignedIn(api.hasActiveSession());
    stampEntryIntent('card');
    if (!canCompose) return;
    const saved = readPublicCardDraft(design.id);
    if (saved) {
      setNote(saved.message);
      setToName(saved.toName);
    }
  }, [canCompose, design.id]);

  const hasCustomNote = canCompose && note.trim().length > 0;
  const openPreview = () => {
    if (canCompose && (note.trim() || toName.trim())) {
      savePublicCardDraft({ designId: design.id, message: note, toName });
    }
    setPreviewOpen(true);
  };
  const goSend = () => {
    if (canCompose) savePublicCardDraft({ designId: design.id, message: note, toName });
    router.push(sendCardHref(sendable ? design.id : null, inviteCode, signedIn));
  };

  // Never put fake sample words under a real sender's name on a publicly shared card.
  const previewNote = shared
    ? shared.note.trim()
    : hasCustomNote
      ? note.trim()
      : (thanks ? SAMPLE_THANKS_NOTE : SAMPLE_CHRISTMAS_NOTE);
  const previewFrom = shared ? (shared.from || 'A friend') : hasCustomNote ? 'You' : 'Clara';
  const previewTo = shared ? 'You' : hasCustomNote ? (toName.trim() || 'Someone special') : 'You';
  const helperCopy = improved
    ? `Free to send by link or email. They open it right in their browser — no account needed.${
        mediaFreeLimit ? ` Your first ${mediaFreeLimit} with a photo or voice greeting are free too.` : ''
      }`
    : 'It arrives with their morning mail, and they open it like real mail.';

  // Signed out, with cards that can be made without an account (GuestCardMaker, below).
  const guestHere = guestSend && canCompose && !signedIn && launchFeatures.cardTable;
  const words = (
    <div className={styles.words}>
      <h1 className={`${styles.caption} ${isVerseReference(design.caption) ? styles.verse : cardHand.className}`}>{design.caption}</h1>
      {/* A museum painting's artist, date and museum, quietly, under its caption; never on the card itself. */}
      {design.credit ? <p className={styles.credit} data-testid="publicCardCredit">{design.credit}</p> : null}
      {/* The whole verse printed on the picture, in readable type (design plan 6.2): here beside the card on a wide
          screen; under the first button when the words are under the card, so that button stays on the first
          screen beside a card as wide as the phone (SPEC E3). */}
      {design.verse ? <blockquote className={`${styles.verseText} ${styles.verseBeside}`} data-testid="publicCardVerse">{design.verse}</blockquote> : null}
      {shared && (shared.note.trim() || shared.from) ? (
        <div className={styles.shared} data-testid="publicCardShared">
          {shared.note.trim() ? <p className={`${styles.sharedNote} ${cardHand.className}`}>{shared.note.trim()}</p> : null}
          {shared.from ? <p className={`${styles.sharedFrom} ${cardHand.className}`}>— {shared.from}</p> : null}
        </div>
      ) : null}
      <p className={styles.line}>{closed ? 'Christmas cards are put away until next winter' : !sendable ? 'A Christmas card sent on Pantopus' : thanks ? 'A thank-you card you can send on Pantopus' : 'A Christmas card you can send on Pantopus'}</p>
    </div>
  );
  const preview = previewOpen ? (
    <SampleCardTable
      design={design}
      year={year}
      note={previewNote}
      fromName={previewFrom}
      toName={previewTo}
      improved={improved}
      sendLabel={closed ? null : guestHere ? 'Write on this card' : sendable ? 'Send this card — free' : 'Send a Christmas card — free'}
      onSend={() => {
        setPreviewOpen(false);
        if (guestHere) setBegin((n) => n + 1);
        else goSend();
      }}
      onClose={() => setPreviewOpen(false)}
    />
  ) : null;
  // Signed out, the card is written on, sealed and handed on right here (GuestCardMaker). Signed in, it goes on in the app.
  if (guestHere) {
    return (
      <TablePage table={design.table}>
        <div className={styles.one}>
          <GuestCardMaker
            design={design}
            table={tableCardFor(design, year)}
            year={year}
            mailedOn={thanks ? THANKS_POSTMARK_DAY : POSTMARK_DAY}
            words={words}
            onPreview={() => setPreviewOpen(true)}
            begin={begin}
            after={(
              <>
                <Link href={authPageHref('/login', sendCardHref(design.id, null, true))} className={`${styles.link} ${styles.appLink}`} data-testid="publicCardSignIn">
                  Have an account? Sign in to add a photo or your voice
                </Link>
                {store ? <PreferTheApp store={store} label="Prefer the Pantopus app?" testId="publicCardGetApp" /> : null}
                <Link href={withRef(up.path, inviteCode)} className={styles.link} data-web-only data-testid="publicCardsAll">{up.label}</Link>
                <Foot />
              </>
            )}
          />
        </div>
        {preview}
      </TablePage>
    );
  }

  return (
    <TablePage table={design.table}>
      <div className={styles.one}>
        <div className={styles.lying}>
          <button
            type="button"
            className={styles.lyingButton}
            onClick={openPreview}
            aria-label={`Open ${thanks ? 'thank-you card' : 'Christmas card'} preview: ${design.caption}`}
            data-testid="publicCardLyingPreview"
          >
            <div className={styles.envelope}>
              {/* eslint-disable @next/next/no-img-element */}
              <img src={env('env-flap-in.webp')} alt="" className={styles.flapIn} />
              <img src={env('env-inside.webp')} alt="" />
              <img src={env('env-pocket-shadow.webp')} alt="" />
              <img src={env('env-pocket.webp')} alt="" />
              {/* eslint-enable @next/next/no-img-element */}
            </div>
            <div className={styles.card}>
              <PaperFront design={design.id} caption={design.caption} paper={design.paper} year={year} mailedOn={thanks ? THANKS_POSTMARK_DAY : POSTMARK_DAY} strip={thanks ? 'THANK YOU' : null} />
            </div>
          </button>
          <p className={styles.tapHint}>Tap the card to open it on the table</p>
        </div>
        {/* Beside the card on a wide screen, under it on a phone (`display: contents` there). */}
        <div className={styles.side}>
        {words}
        <div className={styles.actions}>
          {canCompose ? (
            <form
              className={styles.compose}
              data-testid="publicCardCompose"
              onSubmit={(event) => {
                event.preventDefault();
                goSend();
              }}
            >
              <label className={styles.composeField}>
                <span className={styles.composeLabel}>For (optional)</span>
                <input
                  type="text"
                  maxLength={TO_NAME_MAX}
                  value={toName}
                  onChange={(event) => setToName(event.target.value)}
                  placeholder="Mom, Sam, The Patel family…"
                  className={styles.composeInput}
                  data-testid="publicCardToName"
                />
              </label>
              <label className={styles.composeField}>
                <span className={styles.composeLabel}>
                  <span>Write on the back (optional)</span>
                  {note.length > 220 ? <span>{NOTE_MAX - note.length} left</span> : null}
                </span>
                <textarea
                  rows={3}
                  maxLength={NOTE_MAX}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  placeholder={improved ? 'Write a short note now — you can add a photo or voice greeting next…' : 'Write a short note now…'}
                  className={styles.composeArea}
                  data-testid="publicCardNote"
                />
              </label>
              <button type="submit" className={styles.primary} data-testid="publicCardSend">
                Send this card — free
              </button>
              <button
                type="button"
                className={styles.secondary}
                onClick={openPreview}
                data-testid="publicCardTryOpen"
              >
                {hasCustomNote ? 'Preview your card on the table' : 'Try opening this card'}
              </button>
            </form>
          ) : closed ? (
            <>
              <Link href={withRef('/cards', inviteCode)} className={styles.primary} data-testid="publicCardOthers">See the cards you can send now</Link>
              <button type="button" className={styles.secondary} onClick={openPreview} data-testid="publicCardTryOpen">Open it on the table</button>
            </>
          ) : (
            <>
              <button type="button" className={styles.primary} onClick={goSend} data-testid="publicCardSend">
                {sendable ? 'Send this card — free' : 'Send a Christmas card — free'}
              </button>
              <button
                type="button"
                className={styles.secondary}
                onClick={openPreview}
                data-testid="publicCardTryOpen"
              >
                Open it on the table
              </button>
            </>
          )}
          {closed ? null : <p className={styles.small}>{helperCopy}</p>}
          {store && !closed ? (
            <PreferTheApp
              store={store}
              label={sendable ? 'Prefer the Pantopus app?' : 'Get the Pantopus app'}
              testId="publicCardGetApp"
            />
          ) : null}
          {design.verse ? <blockquote className={`${styles.verseText} ${styles.verseUnder}`} data-testid="publicCardVerseUnder">{design.verse}</blockquote> : null}
          {closed ? null : <Link href={withRef(up.path, inviteCode)} className={styles.link} data-testid="publicCardsAll">{up.label}</Link>}
          <Foot guide={!closed} />
        </div>
        </div>
      </div>
      {preview}
    </TablePage>
  );
}

// The Postal Service's last send-by day for First-Class mail to arrive by Christmas 2026 was December 17 (about.usps.com,
// September 22, 2026). From the day after until Christmas, by the visitor's own clock, the page says what that means.
const MAIL_IS_LATE = { from: '2026-12-18', to: '2026-12-25' };
function useMailIsLate(): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    setLate(day >= MAIL_IS_LATE.from && day <= MAIL_IS_LATE.to);
  }, []);
  return late;
}

/** The line under "Christmas cards", for all the cards' pages. */
function AllCardsLine({ improved, guestSend }: { improved: boolean; guestSend: boolean }) {
  const late = useMailIsLate();
  if (guestSend) {
    return (
      <>
        <p>Pick one, write on the back and seal it. You get a link to text them, and it opens in any browser.</p>
        {late ? <p className={styles.late} data-testid="publicCardsLate">A mailed card may not make it by Christmas now. This one gets there today.</p> : null}
      </>
    );
  }
  return (
    <p>
      {improved
        ? 'Pick a card, write a note, and share by link or email. They open it on a real table right in their browser — no account needed.'
        : 'Pick one and send it to someone. It arrives with their morning mail, and they open it like real mail.'}
    </p>
  );
}

/** Christmas cards between two seasons (/cards/christmas): the day they are for next, and how long before it they are back. */
export type ChristmasAway = { day: string; lead?: number };
function AwayLine({ away, inviteCode }: { away: ChristmasAway; inviteCode: string | null }) {
  return (
    <>
      <p>Put away until {backIn(away.day, away.lead)}. Have a look, or send a card for any day.</p>
      <CardAway plural="Christmas cards" slug="christmas" day={away.day} lead={away.lead} yearly inviteCode={inviteCode} />
    </>
  );
}

/**
 * What sending costs and how the card gets there, which the page didn't say. `freeCards`: with digital stamps on, the
 * free cards an account starts with (the server's `free_cards`); a sender also gets one for each person their card
 * brings in. Without stamps a card is simply free.
 */
export function HowSendingWorks({
  freeCards,
  improved = false,
  mediaFreeLimit = null,
  guestSend = false,
  media = true,
  ownPicture = false,
  className = '',
}: {
  freeCards: number | null;
  improved?: boolean;
  mediaFreeLimit?: number | null;
  guestSend?: boolean;
  /** A photo or voice needs an account, and a card that can carry one now. */
  media?: boolean;
  /** A card for another day can have the sender's own picture on its front, with no account. */
  ownPicture?: boolean;
  className?: string;
}) {
  if (guestSend) {
    return (
      <ul className={`${styles.how} ${className}`} data-testid="publicCardsHow">
        <li>Free, with no account and no app, for you or for them.</li>
        <li>You send the link yourself, so it comes from you. We don’t contact anyone.</li>
        <li>Or print it at home: one sheet of paper folds twice into a card.</li>
        {ownPicture ? <li>Pick one of our pictures, or put your own on the front.</li> : null}
        {media ? <li>To put your own photo or voice in a card, sign in.{mediaFreeLimit ? ` Your first ${mediaFreeLimit} are free.` : ''}</li> : null}
      </ul>
    );
  }
  const firstLine = improved && mediaFreeLimit
    ? (freeCards
      ? `Your first ${freeCards} cards are free — including ${mediaFreeLimit} with your own photo or voice greeting.`
      : `Sending a card is free — including ${mediaFreeLimit} with your own photo or voice greeting.`)
    : (freeCards
      ? `Your first ${freeCards} cards are free, plus one more each time someone joins from your card.`
      : 'Sending a card is free.');
  const secondLine = improved
    ? 'Share by link or email. They break the seal and read it right in their browser — no account needed.'
    : 'It arrives in their Pantopus mailbox. If they aren’t on Pantopus yet, they get an email from you.';
  return (
    <ul className={`${styles.how} ${className}`} data-testid="publicCardsHow">
      <li>{firstLine}</li>
      <li>{secondLine}</li>
    </ul>
  );
}

export function PublicCardsPage({
  designs,
  collections,
  inviteCode,
  store = null,
  freeCards = null,
  goal = null,
  year = 2026,
  improved = false,
  mediaFreeLimit = null,
  guestSend = false,
  sheet = false,
  away = null,
}: {
  /** There is a page of every occasion above this one. */
  sheet?: boolean;
  away?: ChristmasAway | null;
  designs: PublicDesign[];
  collections: PublicCollection[];
  inviteCode: string | null;
  store?: PublicCardsStore | null;
  freeCards?: number | null;
  /** All cards this Christmas (travelling card Part 8, D3): a small map and its line, drawn by the page; null while it's off. */
  goal?: ReactNode;
  year?: number;
  improved?: boolean;
  mediaFreeLimit?: number | null;
  /** Someone signed out can make a card and get its link with no account (server switch CARD_GUEST_SEND). */
  guestSend?: boolean;
}) {
  const router = useRouter();
  const [sampleOpen, setSampleOpen] = useState(false);
  useEffect(() => { api.recordFunnelEvent('card_door_viewed', { page: 'christmas' }); }, []);
  const byId = new Map(designs.map((design) => [design.id, design]));
  // A server with no collections shows them as one shelf.
  const shelves = collections.length
    ? collections.map((shelf) => ({ id: shelf.id, name: shelf.name, designs: shelf.designs.flatMap((id) => byId.get(id) ?? []) })).filter((shelf) => shelf.designs.length)
    : [{ id: 'all', name: 'Christmas cards', designs }];
  const sampleDesign = shelves[0]?.designs[0] ?? designs[0] ?? null;
  return (
    <TablePage>
      <div className={styles.all}>
        {sheet ? <CardTop slug="christmas" stamp="stamp-christmas.webp" inviteCode={inviteCode} /> : null}
        <header className={styles.allHead}>
          <h1>Christmas cards</h1>
          {away ? <AwayLine away={away} inviteCode={inviteCode} /> : <AllCardsLine improved={improved} guestSend={guestSend} />}
          <div className={styles.sampleRow}>
            {sampleDesign && !away ? (
              <button
                type="button"
                className={styles.sampleBtn}
                onClick={() => setSampleOpen(true)}
                data-testid="publicCardsSample"
              >
                Open a sample card
              </button>
            ) : null}
            {store && !away ? <PreferTheApp store={store} label="Prefer the app?" testId="publicCardsGetApp" /> : null}
          </div>
          {away ? null : <HowSendingWorks freeCards={freeCards} improved={improved} mediaFreeLimit={mediaFreeLimit} guestSend={guestSend} />}
          {goal}
        </header>
        {shelves.map((shelf) => (
          <section key={shelf.id} className={styles.shelf} aria-labelledby={`shelf-${shelf.id}`}>
            <h2 id={`shelf-${shelf.id}`}>{shelf.name}</h2>
            <ul className={styles.grid}>
              {shelf.designs.map((design) => (
                <li key={design.id}>
                  <Link href={withRef(`/cards/${design.slug}`, inviteCode)} className={styles.tile} data-testid={`publicCard.${design.slug}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={cardPicture(design.id, 'thumb')} alt="" loading="lazy" />
                    <span>{design.caption}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <Foot className={styles.allFoot} />
      </div>
      {sampleOpen && sampleDesign ? (
        <SampleCardTable
          design={sampleDesign}
          year={year}
          note={sampleDesign.kind === 'thank_you' ? SAMPLE_THANKS_NOTE : SAMPLE_CHRISTMAS_NOTE}
          fromName="Clara"
          toName="You"
          improved={improved}
          sendLabel={guestSend ? 'Write on this card' : 'Send this card — free'}
          onSend={() => {
            setSampleOpen(false);
            router.push(withRef(`/cards/${sampleDesign.slug}`, inviteCode));
          }}
          onClose={() => setSampleOpen(false)}
        />
      ) : null}
    </TablePage>
  );
}

/** Every thank-you picture there is now (Wave 5), under the page a thank-you card is made on: each has a page of its own. */
export function MoreThankYouCards({ designs, inviteCode }: { designs: PublicDesign[]; inviteCode: string | null }) {
  return designs.length ? (
    <section className={`${styles.all} ${styles.shelf}`} aria-labelledby="more-thank-you" data-testid="moreThankYou">
      <h2 id="more-thank-you">More thank-you cards</h2>
      <ul className={styles.grid}>{designs.map((card) => <li key={card.id}><PublicTile design={card} inviteCode={inviteCode} /></li>)}</ul>
    </section>
  ) : null;
}

type PublicShelf = PublicCollection & { slug: string; cards: PublicDesign[] };

function shelvesFrom(designs: PublicDesign[], collections: PublicCollection[]): PublicShelf[] {
  const byId = new Map(designs.map((design) => [design.id, design]));
  return collections
    .map((c) => ({ ...c, slug: c.slug as string, cards: c.designs.flatMap((id) => byId.get(id) ?? []) }))
    .filter((shelf) => shelf.cards.length);
}

/** A card on the shelves: its picture as it comes near (thumbnail, then sharp on screen), its caption, and its page. */
function PublicTile({ design, inviteCode, eager = false }: { design: PublicDesign; inviteCode: string | null; eager?: boolean }) {
  const picture = useNearPicture(design.id, eager);
  return (
    <Link href={withRef(`/cards/${design.slug}`, inviteCode)} className={styles.tile} data-testid={`publicCard.${design.slug}`}>
      {/* The first cards come in the page from the server and load at once, being on screen. loading="lazy" keeps React
          from adding a preload for them, which Safari fetches a second time. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img ref={picture.ref} src={picture.src} alt="" loading="lazy" decoding="async" />
      <span>{design.caption}</span>
    </Link>
  );
}

const shelfAnchor = (slug: string) => `shelf-${slug}`;

/** A tap on a collection's name (or the line under its large card) goes to its shelf, below the row of names. */
function goToShelf(event: MouseEvent<HTMLAnchorElement>, slug: string) {
  const shelf = document.getElementById(shelfAnchor(slug));
  if (!shelf) return;
  event.preventDefault();
  const index = document.querySelector<HTMLElement>('[data-testid="publicShelvesIndex"]');
  scrollToStart(shelf, (index?.offsetHeight ?? 0) + 12, true);
  window.history.replaceState(window.history.state, '', `#${shelfAnchor(slug)}`);
}

/**
 * pantopus.com/cards as shelves (card shelves SPEC Part D, server key card_shelves): the head, a row of the collections'
 * short names that stays at the top of the window (the shelf in view is the marked one), "One from each collection",
 * then a shelf per collection with its first 12 cards and "See all <N>", which opens the collection's own page.
 */
export function PublicShelvesPage({
  designs,
  collections,
  opening = null,
  inviteCode,
  store = null,
  freeCards = null,
  goal = null,
  year = 2026,
  improved = false,
  mediaFreeLimit = null,
  guestSend = false,
  sheet = false,
  away = null,
}: {
  /** There is a page of every occasion above this one. */
  sheet?: boolean;
  away?: ChristmasAway | null;
  designs: PublicDesign[];
  collections: PublicCollection[];
  /** The opening row's order of collections (the server's `opening`, SPEC E2). */
  opening?: string[] | null;
  inviteCode: string | null;
  store?: PublicCardsStore | null;
  freeCards?: number | null;
  goal?: ReactNode;
  year?: number;
  improved?: boolean;
  mediaFreeLimit?: number | null;
  /** Someone signed out can make a card and get its link with no account (server switch CARD_GUEST_SEND). */
  guestSend?: boolean;
}) {
  const router = useRouter();
  const [sampleOpen, setSampleOpen] = useState(false);
  useEffect(() => { api.recordFunnelEvent('card_door_viewed', { page: 'christmas' }); }, []);
  const shelves = shelvesFrom(designs, collections);
  const picks = openingPicks(shelves, opening);
  const sampleDesign = picks[0]?.card ?? shelves[0]?.cards[0] ?? designs[0] ?? null;
  const indexRef = useRef<HTMLElement>(null);
  const [inView, setInView] = useState<string | null>(null);
  useEffect(() => {
    const update = () => {
      const line = (indexRef.current?.getBoundingClientRect().bottom ?? 0) + 24;
      let now: string | null = null;
      for (const shelf of shelves) {
        const top = document.getElementById(shelfAnchor(shelf.slug))?.getBoundingClientRect().top;
        if (top !== undefined && top <= line) now = shelf.id;
      }
      setInView(now);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => { window.removeEventListener('scroll', update); window.removeEventListener('resize', update); };
    // The shelves don't change while the page is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The marked name stays in sight in its row.
  useEffect(() => {
    const row = indexRef.current;
    const name = row?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!row || !name) return;
    const box = row.getBoundingClientRect();
    const at = name.getBoundingClientRect();
    if (at.left < box.left + 16) row.scrollLeft -= box.left + 16 - at.left;
    else if (at.right > box.right - 16) row.scrollLeft += at.right - (box.right - 16);
  }, [inView]);
  return (
    <TablePage>
      <div className={`${styles.all} ${styles.shelves}`} data-testid="publicShelves">
        {sheet ? <CardTop slug="christmas" stamp="stamp-christmas.webp" inviteCode={inviteCode} /> : null}
        <header className={styles.shelvesHead}>
          <div>
            <h1>Christmas cards</h1>
            {away ? <AwayLine away={away} inviteCode={inviteCode} /> : <AllCardsLine improved={improved} guestSend={guestSend} />}
            <div className={styles.sampleRow}>
              {sampleDesign && !away ? (
                <button
                  type="button"
                  className={styles.sampleBtn}
                  onClick={() => setSampleOpen(true)}
                  data-testid="publicCardsSample"
                >
                  Open a sample card
                </button>
              ) : null}
              {store && !away ? <PreferTheApp store={store} label="Prefer the app?" testId="publicCardsGetApp" /> : null}
            </div>
          </div>
          {/* On a phone the cards come first: what sending costs and the goal follow "One from each collection". */}
          {away ? null : <HowSendingWorks freeCards={freeCards} improved={improved} mediaFreeLimit={mediaFreeLimit} guestSend={guestSend} className={styles.wideOnly} />}
          {goal ? <div className={`${styles.goalSlot} ${styles.wideOnly}`}>{goal}</div> : null}
        </header>
        <div className={styles.madeSlot}><CardsMadeHere /></div>
        <nav ref={indexRef} className={styles.index} aria-label="Collections" data-testid="publicShelvesIndex">
          {shelves.map((shelf) => (
            <a
              key={shelf.id}
              href={`#${shelfAnchor(shelf.slug)}`}
              aria-current={inView === shelf.id ? 'true' : undefined}
              onClick={(event) => goToShelf(event, shelf.slug)}
              data-testid={`publicShelvesIndex.${shelf.slug}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={cardPicture(shelf.pick || shelf.cards[0].id, 'thumb')} alt="" loading="lazy" />
              {shelf.short || shelf.name}
            </a>
          ))}
        </nav>
        {picks.length ? (
          <section aria-labelledby="public-picks">
            <p id="public-picks" className={styles.picksTitle}>One from each collection</p>
            <Row name="One from each collection" cardWidth="var(--open-w)" testId="publicPicks" rowClass={styles.row} dark>
              {picks.map(({ shelf, card }, i) => (
                <div key={shelf.id} className={styles.pick}>
                  <PublicTile design={card} inviteCode={inviteCode} eager={i < 2} />
                  <a href={`#${shelfAnchor(shelf.slug)}`} onClick={(event) => goToShelf(event, shelf.slug)} className={styles.pickLine} data-testid={`publicPickLine.${shelf.slug}`}>
                    {shelf.name} · {shelf.cards.length} cards
                  </a>
                </div>
              ))}
            </Row>
          </section>
        ) : null}
        <div className={`${styles.afterPicks} ${styles.phoneOnly}`}>
          {away ? null : <HowSendingWorks freeCards={freeCards} improved={improved} mediaFreeLimit={mediaFreeLimit} guestSend={guestSend} />}
          {goal}
        </div>
        {shelves.map((shelf) => (
          <section key={shelf.id} id={shelfAnchor(shelf.slug)} className={styles.shelfRow} aria-labelledby={`${shelfAnchor(shelf.slug)}-name`} data-testid={`publicShelf.${shelf.slug}`}>
            <div className={styles.shelfHead}>
              <h2 id={`${shelfAnchor(shelf.slug)}-name`}>{shelf.name}</h2>
              <p>{shelf.line}</p>
              <Link href={withRef(`/cards/collection/${shelf.slug}`, inviteCode)} aria-label={`See all ${shelf.cards.length}, ${shelf.name}`} data-testid={`publicSeeAll.${shelf.slug}`}>
                See all {shelf.cards.length}
              </Link>
            </div>
            <Row name={shelf.name} cardWidth="var(--shelf-w)" testId={`publicShelfRow.${shelf.slug}`} rowClass={styles.row} dark>
              {shelf.cards.slice(0, 12).map((card) => (
                <div key={card.id} className={styles.shelfCard}>
                  <PublicTile design={card} inviteCode={inviteCode} />
                </div>
              ))}
            </Row>
          </section>
        ))}
        <Foot className={styles.allFoot} />
      </div>
      {sampleOpen && sampleDesign ? (
        <SampleCardTable
          design={sampleDesign}
          year={year}
          note={sampleDesign.kind === 'thank_you' ? SAMPLE_THANKS_NOTE : SAMPLE_CHRISTMAS_NOTE}
          fromName="Clara"
          toName="You"
          improved={improved}
          sendLabel={guestSend ? 'Write on this card' : 'Send this card — free'}
          onSend={() => {
            setSampleOpen(false);
            router.push(withRef(`/cards/${sampleDesign.slug}`, inviteCode));
          }}
          onClose={() => setSampleOpen(false)}
        />
      ) : null}
    </TablePage>
  );
}

/**
 * A collection's own page, /cards/collection/<slug> (card shelves SPEC Part D): its name, its line, its parts where it
 * has them, and all its cards in today's grid; "All the cards" goes back to /cards.
 */
export function PublicCollectionPage({
  collection,
  designs,
  inviteCode,
  store = null,
  year = 2026,
  improved = false,
  guestSend = false,
  up = UP,
}: {
  collection: PublicCollection;
  up?: CardsUp;
  designs: PublicDesign[];
  inviteCode: string | null;
  store?: PublicCardsStore | null;
  year?: number;
  improved?: boolean;
  /** Someone signed out can make a card and get its link with no account (server switch CARD_GUEST_SEND). */
  guestSend?: boolean;
}) {
  const router = useRouter();
  const [sampleOpen, setSampleOpen] = useState(false);
  useEffect(() => { api.recordFunnelEvent('card_door_viewed', { page: 'collection' }); }, []);
  const [shelf] = shelvesFrom(designs, [collection]);
  const cards = shelf?.cards ?? [];
  const sampleDesign = (collection.pick ? cards.find((c) => c.id === collection.pick) : null) ?? cards[0] ?? null;
  const byId = new Map(cards.map((card) => [card.id, card]));
  const parts = (collection.parts ?? [])
    .map((part) => ({ name: part.name, cards: part.designs.flatMap((id) => byId.get(id) ?? []) }))
    .filter((part) => part.cards.length);
  const grid = (list: PublicDesign[], first = false) => (
    <ul className={styles.grid}>
      {list.map((card, i) => <li key={card.id}><PublicTile design={card} inviteCode={inviteCode} eager={first && i < 2} /></li>)}
    </ul>
  );
  return (
    <TablePage>
      <div className={`${styles.all} ${styles.collection}`} data-testid={`publicCollection.${collection.slug}`}>
        <Link href={withRef(up.path, inviteCode)} className={styles.back} data-testid="publicCollectionBack"><ChevronLeft aria-hidden="true" />{up.label}</Link>
        <h1>{collection.name}</h1>
        {collection.line ? <p>{collection.line}</p> : null}
        <div className={styles.sampleRow}>
          {sampleDesign ? (
            <button
              type="button"
              className={styles.sampleBtn}
              onClick={() => setSampleOpen(true)}
              data-testid="publicCardsSample"
            >
              Open a sample card
            </button>
          ) : null}
          {store ? <PreferTheApp store={store} label="Prefer the app?" testId="publicCardsGetApp" /> : null}
        </div>
        {parts.length ? parts.map((part, i) => (
          <section key={part.name} className={styles.part} aria-labelledby={`part-${i}`}>
            <h2 id={`part-${i}`}>{part.name} <span>· {part.cards.length} cards</span></h2>
            {grid(part.cards, i === 0)}
          </section>
        )) : <div className={styles.part}>{grid(cards, true)}</div>}
        <Foot className={styles.allFoot} />
      </div>
      {sampleOpen && sampleDesign ? (
        <SampleCardTable
          design={sampleDesign}
          year={year}
          note={sampleDesign.kind === 'thank_you' ? SAMPLE_THANKS_NOTE : SAMPLE_CHRISTMAS_NOTE}
          fromName="Clara"
          toName="You"
          improved={improved}
          sendLabel={guestSend ? 'Write on this card' : 'Send this card — free'}
          onSend={() => {
            setSampleOpen(false);
            router.push(withRef(`/cards/${sampleDesign.slug}`, inviteCode));
          }}
          onClose={() => setSampleOpen(false)}
        />
      ) : null}
    </TablePage>
  );
}

/** The server didn't answer: say so, and what to do. */
export function PublicCardsTrouble() {
  return (
    <TablePage>
      <div className={styles.trouble}>
        <h1>Couldn’t show the cards</h1>
        <p>Check your connection and try again in a moment.</p>
        <Link href="/cards" className={styles.link}>Try again</Link>
        <Foot />
      </div>
    </TablePage>
  );
}
