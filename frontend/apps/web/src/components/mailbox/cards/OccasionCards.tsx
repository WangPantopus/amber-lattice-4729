'use client';

// ============================================================
// The page to make another day's card on (/cards/birthday, /cards/new-year…, December 22, 2026): its pictures to choose
// from, the card on the table, and the maker every card without an account is made with (GuestCardMaker), signed in or
// not. The card is handed on by its link, and may stay sealed until its day where its reader is. The pictures, days and
// strip are the server's (lib/publicShare `occasions`); the words are cardOccasions'. And the stamps that lead here.
// ============================================================

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { ImagePlus } from 'lucide-react';
import * as api from '@pantopus/api';
import type { CardKind, EscrowedMailView } from '@pantopus/api';
import type { PublicOccasion, SheetKind } from '@/lib/publicShare';
import { cardPicture, longDay } from './cardArt';
import CardDay from './CardDay';
import { cardHand } from './cardFont';
import { PaperFront } from './CardPaper';
import { dayOpensHere, dayWords, occasionAnswers, occasionWords, QUIET_CARD } from './cardOccasions';
import CardAway from './CardAway';
import { backIn } from './cardSearch';
import CardTable, { preloadTable, type TableCard } from './CardTable';
import GuestCardMaker, { CardsMadeHere, LyingEnvelope } from './GuestCardMaker';
import { FRAME_NAMES, PhotoFrontContext, type PhotoFront } from './PhotoCardFront';
import PhotoCardStudio, { type PhotoCardMade } from './PhotoCardStudio';
import { readPublicCardDraft } from './cardDraft';
import { cardWordsHere, quietCardHere, rememberCardWords } from './guestCards';
import { CardTop, Foot, MoreThankYouCards, TablePage, type PublicDesign } from './PublicCards';
import { landHere } from './stampTravel';
import styles from './PublicCards.module.css';

type OccasionDesign = PublicOccasion['designs'][number];
/** The sender's own picture as they framed it, and its address on this device. */
type OwnPicture = PhotoCardMade & { url: string };
/** On a card for any day of the year, its third frame is no winter's. */
const FRAMES = { ...FRAME_NAMES, arch: 'Soft Arch' };

const tableCardOf = (occasion: PublicOccasion, design: OccasionDesign): TableCard => ({
  design: design.id, number: design.number, caption: design.caption, paper: design.paper, table: design.table, mood: design.mood ?? null,
  year: occasion.year, sealed: false, credit: design.credit ?? null,
  kind: occasion.kind as CardKind, name: occasion.name, strip: occasion.strip, ...(occasion.envelope ? { envelope: occasion.envelope } : {}),
});

/** Whether its day hasn't come by this browser's clock; what the server took it to be until the page is up. */
function useBeforeDay(day: string | null, hour: number, server: boolean): boolean {
  const [before, setBefore] = useState(server);
  useEffect(() => { setBefore(day !== null && Date.now() < dayOpensHere(day, hour)); }, [day, hour]);
  return before;
}

/** "See how it opens": the page its reader gets, with someone else's card in it, then the card on the table. */
function OccasionSample({ occasion, table, mailedOn, onWrite, onClose }: { occasion: PublicOccasion; table: TableCard; mailedOn: string; onWrite: () => void; onClose: () => void }) {
  const [opened, setOpened] = useState(false);
  const [shown, setShown] = useState(false);
  const words = occasionWords(occasion.kind);
  if (!words) return null;
  const { sample } = words;
  const night = occasion.kind === 'new_year';
  const page = night ? null : (() => {
    const letter = { senderName: sample.from, createdAt: mailedOn, card: { kind: occasion.kind, name: occasion.name, envelope: occasion.envelope ?? undefined, sealed: false } } as unknown as EscrowedMailView['mail'];
    return <CardDay sample kind={occasion.kind} letter={letter} covered={opened} hidden={shown} onOpen={(played) => { void Promise.all([played, preloadTable(occasion.envelope, table.design)]).then(() => setOpened(true)); }} onClose={onClose} />;
  })();
  const onTable = (
    <CardTable
      card={{ ...table, ...(sample.address ? { new_address: sample.address } : {}) }}
      note={sample.note}
      fromName={sample.from}
      toName="You"
      mailedOn={mailedOn}
      startOnTable={!night}
      over={!night}
      onShown={() => setShown(true)}
      closeLabel="Back to the card"
      improved
      sendBack={{ label: 'Write on this card', short: 'Write on it', onSelect: onWrite }}
      onClose={onClose}
    />
  );
  return <>{page}{opened || night ? onTable : null}</>;
}

/** "Your own picture" on the sheet, before there is one: the frame it goes in waits on the table. */
function FrameWaits({ table, mailedOn, onChoose }: { table: TableCard; mailedOn: string; onChoose: () => void }) {
  return (
    <>
      <div className={styles.lying} data-testid="occasionFrame">
        <LyingEnvelope table={table} />
        <div className={styles.card} data-lands>
          <button type="button" className={styles.lyingButton} onClick={onChoose} aria-label="Choose your photo">
            <PaperFront design={table.design} caption={table.caption} paper={table.paper} year={table.year} mailedOn={mailedOn} strip={table.strip} />
          </button>
        </div>
      </div>
      <div className={styles.side}>
        <div className={styles.makerBar}>
          <button type="button" className={styles.primary} onClick={onChoose} data-testid="occasionFrameChoose">Choose your photo</button>
        </div>
        <div className={styles.actions}>
          <p className={styles.small}>It stays on this device until you seal the card. Then only people with its link can see it.</p>
          <CardsMadeHere />
        </div>
      </div>
    </>
  );
}

export function OccasionCardPage({ occasion, inviteCode, before: server, today, more = [] }: {
  occasion: PublicOccasion;
  inviteCode: string | null;
  /** Its day hasn't come, by the server's clock (beforeDayPacific). */
  before: boolean;
  /** The day the server draws the page for, for a postmark that is the same in the browser. */
  today: string;
  /** Other cards of this kind, each with a page of its own (the thank-you collections). */
  more?: PublicDesign[];
}) {
  const words = occasionWords(occasion.kind);
  const before = useBeforeDay(occasion.sealed_day, occasion.sealed_hour ?? 0, server);
  const [picked, setPicked] = useState(occasion.designs[0].id);
  // Their own picture on the front, while the server offers it: nothing of it leaves this device before the card is sealed.
  const { photo } = occasion;
  const [own, setOwn] = useState<OwnPicture | null>(null);
  const [framing, setFraming] = useState<ComponentProps<typeof PhotoCardStudio>['initial']>(null);
  const chooser = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (own) URL.revokeObjectURL(own.url); }, [own]);
  // The real card they tapped on the sheet, by the end of the address: that picture, or a frame for their own ("#yours").
  const [asked, setAsked] = useState(false);
  useLayoutEffect(() => {
    const tapped = window.location.hash.slice(1);
    if (tapped === 'yours') setAsked(true);
    else if (occasion.designs.some((one) => one.id === tapped)) setPicked(tapped);
  }, [occasion.designs]);
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The frame comes up a moment after the page does.
    if (photo && !asked && window.location.hash === '#yours') return;
    landHere('card', occasion.slug, page.current?.querySelector<HTMLElement>('[data-lands]') ?? null);
  }, [occasion.slug, photo, asked]);
  // A card for any occasion says what it's for, as they put it here or where they came from (rememberCardWords): the line
  // under its picture, their own picture's too.
  const [said, setSaid] = useState('');
  // They came for a hard day (CardSheet): a quiet picture to begin with, and quiet words around it.
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    if (!occasion.own_words) return;
    setSaid(cardWordsHere() || readPublicCardDraft(`occasion-${occasion.kind}`)?.words || '');
    if (quietCardHere()) { setQuiet(true); setPicked(QUIET_CARD.design); }
  }, [occasion.own_words, occasion.kind]);
  const say = (text: string) => { setSaid(text); rememberCardWords(text, quiet); };
  const line = occasion.own_words ? said.replace(/\s+/g, ' ').trim() : '';
  // The same one until something of it changes: the maker takes another as another card.
  const framed = useMemo(() => (own && occasion.own_words ? { ...own, caption: line } : own), [own, occasion.own_words, line]);
  const [sampleOpen, setSampleOpen] = useState(false);
  const [begin, setBegin] = useState(0);
  useEffect(() => { api.recordFunnelEvent('card_door_viewed', { page: 'occasion', occasion: occasion.kind }); }, [occasion.kind]);
  if (!words) return null;
  const mine = photo && picked === photo.design ? framed : null;
  const waits = Boolean(photo) && asked && !own;
  const picture: OccasionDesign = (mine || waits) && photo ? { id: photo.design, number: null, caption: mine?.caption ?? '', paper: photo.paper, table: photo.table, mood: photo.mood }
    : occasion.designs.find((one) => one.id === picked) ?? occasion.designs[0];
  const design = line ? { ...picture, caption: line } : picture;
  const front: PhotoFront | null = mine ? { design: design.id, frame: mine.frame, caption: mine.caption || null, aspect: mine.aspect, src: mine.url }
    : waits && photo ? { design: design.id, frame: photo.default_frame, caption: line || null, aspect: null, src: null, crop: <span className={styles.frameWaits}><ImagePlus aria-hidden="true" />Your photo here</span> } : null;
  const table = tableCardOf(occasion, design);
  const day = dayWords(words, before);
  const mailedOn = words.postmark ?? today;
  return (
    <TablePage table={design.table}>
      <div ref={page} className={`${styles.one} ${styles.occasion}`} data-testid={`occasionCards.${occasion.slug}`} data-quiet={quiet || undefined}>
        <CardTop slug={occasion.slug} stamp={words.art.stamp} inviteCode={inviteCode} />
        <header className={styles.occasionHead}>
          <h1>{quiet ? QUIET_CARD.heading : day.heading}</h1>
          <p>{quiet ? QUIET_CARD.lead : day.lead}</p>
          {occasion.own_words ? (
            <label className={`${styles.composeField} ${styles.saidField}`}>
              <span className={styles.composeLabel}>{quiet ? QUIET_CARD.field : 'What’s it for?'}</span>
              <input type="text" value={said} maxLength={occasion.own_words} autoComplete="off" enterKeyHint="done" placeholder={quiet ? QUIET_CARD.placeholder : 'Good luck, new job, quinceañera…'} className={styles.composeInput}
                onChange={(event) => say(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} data-testid="occasionOwnWords" />
            </label>
          ) : null}
          <fieldset className={styles.picker}>
            <legend className="sr-only">Pick a picture</legend>
            {photo && own ? (
              <label>
                <input type="radio" name="occasion-picture" value={photo.design} checked={Boolean(mine)} onChange={() => setPicked(photo.design)} data-testid="occasionOwn" />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={own.url} alt="Your picture" width={360} height={384} />
              </label>
            ) : photo ? (
              <button type="button" className={styles.pickOwn} onClick={() => chooser.current?.click()} aria-label="Use your own picture" data-picked={waits || undefined} data-testid="occasionOwn">
                <ImagePlus aria-hidden="true" />
                <span aria-hidden="true">Yours</span>
              </button>
            ) : null}
            {occasion.designs.map((one) => (
              <label key={one.id}>
                <input type="radio" name="occasion-picture" value={one.id} checked={one.id === design.id} onChange={() => { setPicked(one.id); setAsked(false); }} />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={cardPicture(one.id, 'thumb')} alt={one.caption} width={360} height={384} />
              </label>
            ))}
          </fieldset>
          {photo ? <input ref={chooser} type="file" accept="image/*" hidden data-testid="occasionOwnFile" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) setFraming({ file }); }} /> : null}
        </header>
        <PhotoFrontContext.Provider value={front}>
        {waits ? <FrameWaits table={table} mailedOn={mailedOn} onChoose={() => chooser.current?.click()} /> : (
        <GuestCardMaker
          occasion={occasion}
          own={mine}
          ownWords={said}
          onDone={() => say('')}
          beforeDay={before}
          design={{ ...design, number: design.number ?? 0, slug: occasion.slug }}
          table={table}
          year={occasion.year}
          mailedOn={mailedOn}
          words={(
            <div className={styles.words}>
              <h2 className={`${styles.caption} ${cardHand.className}`}>{design.caption || (mine ? 'Your picture' : '')}</h2>
              {design.credit ? <p className={styles.credit} data-testid="publicCardCredit">{design.credit}</p> : null}
              {mine ? (
                <p className={styles.ownLinks}>
                  <button type="button" className={styles.link} onClick={() => setFraming({ file: mine.cut.from, crop: mine.cut.crop, shape: mine.shape, frame: mine.frame, caption: mine.caption })} data-testid="occasionOwnAdjust">Move or reframe it</button>
                  <button type="button" className={styles.link} onClick={() => chooser.current?.click()} data-testid="occasionOwnChange">Use another photo</button>
                </p>
              ) : null}
            </div>
          )}
          onPreview={() => setSampleOpen(true)}
          begin={begin}
          openers={quiet ? QUIET_CARD.openers : undefined}
          after={null}
        />
        )}
        </PhotoFrontContext.Provider>
      </div>
      <MoreThankYouCards designs={more} inviteCode={inviteCode} />
      <section className={styles.questions} aria-labelledby="occasion-questions">
        <h2 id="occasion-questions">Questions people ask</h2>
        <dl>
          {occasionAnswers(words, before, Boolean(photo)).map(({ q, a }) => (
            <div key={q}><dt>{q}</dt><dd>{a}</dd></div>
          ))}
        </dl>
        <Foot guide={false} />
      </section>
      {sampleOpen ? (
        <PhotoFrontContext.Provider value={front}>
          <OccasionSample occasion={occasion} table={table} mailedOn={mailedOn}
            onWrite={() => { setSampleOpen(false); setBegin((n) => n + 1); }} onClose={() => setSampleOpen(false)} />
        </PhotoFrontContext.Provider>
      ) : null}
      {framing && photo ? (
        <PhotoCardStudio key={`${framing.file.name}-${framing.file.lastModified}`} config={occasion.own_words ? { ...photo, caption_limit: occasion.own_words } : photo} year={occasion.year} strip={occasion.strip} title="Your picture on the front" action="Use this picture"
          frameNames={FRAMES} initial={line ? { ...framing, caption: line } : framing} onClose={() => setFraming(null)}
          onUse={(made) => { setOwn({ ...made, url: URL.createObjectURL(made.file) }); setPicked(photo.design); setFraming(null); if (occasion.own_words) say(made.caption); }} />
      ) : null}
    </TablePage>
  );
}

/**
 * An occasion's page between its seasons, at the address it has all year: when its cards are back, a reminder for the
 * person's own calendar, and the way to a card for any day. `kind`: its row on the sheet, with its next day.
 */
export function OccasionAwayPage({ occasion, kind, inviteCode }: { occasion: PublicOccasion; kind: SheetKind; inviteCode: string | null }) {
  const words = occasionWords(occasion.kind);
  const day = kind.days?.[0];
  if (!words || !day) return null;
  const [design] = occasion.designs;
  const plural = occasion.plural.charAt(0).toUpperCase() + occasion.plural.slice(1);
  return (
    <TablePage table={design.table}>
      <div className={`${styles.one} ${styles.away}`} data-testid={`occasionAway.${occasion.slug}`}>
        <CardTop slug={occasion.slug} stamp={words.art.stamp} inviteCode={inviteCode} />
        <header className={styles.occasionHead}>
          <h1>{plural}</h1>
          <p>Put away until {backIn(day, kind.lead)}. {kind.name} is {longDay(day)}, {day.slice(0, 4)}.</p>
        </header>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={cardPicture(design.id)} alt={design.caption} width={960} height={1024} className={styles.awayPicture} />
        <p className={styles.credit}>{design.credit}</p>
        <CardAway plural={occasion.plural} slug={occasion.slug} day={day} lead={kind.lead} yearly={kind.days?.[1]?.slice(5) === day.slice(5)} inviteCode={inviteCode} />
        <Foot guide={false} />
      </div>
    </TablePage>
  );
}
