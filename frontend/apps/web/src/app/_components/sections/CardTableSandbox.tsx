'use client';

// ─────────────────────────────────────────────────────────────────────────────
// The card on the table, played on the homepage (MailCardsSection). A sealed envelope on a smoked-slate table under
// warm light: tap the gold wax seal and it cracks, the flap lifts, the card slides out of the pocket and lies on the
// table; "Turn it over" flips it to the handwritten note, a Live Photo and a voice greeting.
//
// Made of the real card table's pieces, not a video: the envelope, flap, pocket, wax and linen are its WebP art
// (TABLE_ART, /holiday-cards/table/), the fronts are designs from the card catalog, and the note is written in the
// table's pen, La Belle Aurore. The art and the pen load only once the table is within 600 px of the screen.
//
// The four occasion pills are the page's seasonal spotlight (seasonalSpotlight.ts): the season's own first, then
// Photo Card, Travelling Card and Birthday / Any Day, all year. Names, notes and towns are samples, no real person.
// With Reduce Motion every step is instant.
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { La_Belle_Aurore } from 'next/font/google';
import Link from 'next/link';
import type { CardOccasion, OccasionPillId, SeasonalSpotlight } from '@/app/_components/seasonalSpotlight';
import { TABLE_ART } from '@/components/mailbox/cards/cardArt';
import styles from './mailCards.module.css';

// The card table's pen (cardFont.ts cardPen), declared here so the homepage doesn't also load the caption hand that
// file declares. Not preloaded: it is fetched only when the table comes near.
const pen = La_Belle_Aurore({ weight: '400', subsets: ['latin'], display: 'swap', preload: false });

const art = (name: string) => `${TABLE_ART}${name}`;
const DESIGNS = '/holiday-cards/';

type Phase = 'sealed' | 'crack' | 'flap' | 'pull' | 'out' | 'flipped';
type CardKey = CardOccasion | Exclude<OccasionPillId, 'seasonal'>;

interface SampleCard {
  envelope: 'crimson' | 'cream';
  to: string;
  from: string;
  /** A design from the catalog: "<name>.jpg" and "<name>-thumb.jpg" under /holiday-cards/. */
  design: string;
  alt: string;
  /** A photo card: the design is the sender's photo, framed on paper. */
  photo?: boolean;
  postmark: string;
  note: string;
  /** A travelling card's towns on the way, and how far it came. */
  travel?: { towns: string[]; miles: string };
  /** The Live Photo lying beside the note; none on a photo card, whose front is the photo. */
  live?: string;
}

function sampleCards(mailTime: string): Record<CardKey, SampleCard> {
  return {
    christmas: {
      envelope: 'crimson',
      to: 'Maya & Sam',
      from: 'Alex',
      design: 'christmas-2026-01',
      alt: 'A father and child walking home through the snow to a house lit for Christmas',
      postmark: `Camas, WA · Dec 25 · ${mailTime}`,
      note: 'Wishing you both a warm, slow holiday week. Come over for cocoa when the snow clears!',
      live: 'christmas-2026-02',
    },
    new_year: {
      envelope: 'cream',
      to: 'The Parkers',
      from: 'Alex',
      design: 'thank-you-04',
      alt: 'Two mugs raised in a toast beside candles and pine',
      postmark: `Seattle, WA · Jan 1 · ${mailTime}`,
      note: 'So grateful for our dinners and long walks this year. January game night at ours?',
      live: 'thank-you-06',
    },
    valentine: {
      envelope: 'crimson',
      to: 'Jordan',
      from: 'Sam',
      design: 'thank-you-07',
      alt: 'A sealed envelope and a candle on a wooden desk by a snowy window',
      postmark: `Portland, OR · Feb 14 · ${mailTime}`,
      note: 'Ten years of Saturday pancakes, and I’d still pick you every time. Dinner’s on me.',
      live: 'thank-you-04',
    },
    thank_you: {
      envelope: 'cream',
      to: 'Lee',
      from: 'Sam & Maya',
      design: 'thank-you-02',
      alt: 'Tea and a slice of cake on a table by the window',
      postmark: `Vancouver, WA · ${mailTime}`,
      note: 'That lasagna saved our whole Tuesday after the hospital. We can’t thank you enough.',
      live: 'thank-you-08',
    },
    photo: {
      envelope: 'cream',
      to: 'Grandma Ruth',
      from: 'Alex',
      design: 'thank-you-08',
      alt: 'A ginger cat asleep on a blanket by the window',
      photo: true,
      postmark: `Camas, WA · ${mailTime}`,
      note: 'Biscuit has claimed the window seat for winter. Call us Sunday?',
    },
    travelling: {
      envelope: 'cream',
      to: 'Jess',
      from: 'Alex & Mom',
      design: 'thank-you-05',
      alt: 'A snowy window above a table with fresh greenery',
      postmark: 'Three postmarks · still travelling',
      note: 'Started in Camas, picked up Mom’s note in Denver, now it’s yours in Boston. Add a line and pass it on!',
      travel: { towns: ['Camas, WA', 'Denver, CO', 'Boston, MA'], miles: '2,745 mi' },
      live: 'thank-you-03',
    },
    any_day: {
      envelope: 'cream',
      to: 'Priya',
      from: 'Maya',
      design: 'thank-you-01',
      alt: 'A small gift tied with red ribbon on a table by the window',
      postmark: `Camas, WA · ${mailTime}`,
      note: 'Happy birthday! Thirty looks wonderful on you. Cake at ours Saturday—bring the good candles.',
      live: 'thank-you-06',
    },
  };
}

/** When each step starts after the seal is tapped, in ms (the CSS transitions run each step). */
const STEPS: [Phase, number][] = [
  ['crack', 0],
  ['flap', 260],
  ['pull', 880],
  ['out', 1600],
];
const SETTLED = 2350;
const VOICE_SECONDS = 12;

const SAY: Partial<Record<Phase, string>> = {
  crack: 'The wax seal cracks.',
  out: 'The card slides out onto the table.',
};

function Art({ src, className, alt = '' }: { src: string; className?: string; alt?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} className={className} draggable={false} decoding="async" />;
}

function reducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** The page to write each sample's kind of card on (/cards/<name>), while it's open; the rest start from all the cards. */
const WRITE_ON: Partial<Record<CardKey, string>> = { new_year: 'new-year', valentine: 'valentines-day', thank_you: 'thank-you', any_day: 'birthday' };

export default function CardTableSandbox({
  spotlight,
  mailDeliveryTime,
  cardPages = [],
  cardsOpen = true,
}: {
  spotlight: SeasonalSpotlight;
  mailDeliveryTime: string;
  cardPages?: string[];
  cardsOpen?: boolean;
}) {
  const cards = sampleCards(mailDeliveryTime);
  const [pill, setPill] = useState<OccasionPillId>('seasonal');
  const [phase, setPhase] = useState<Phase>('sealed');
  const [busy, setBusy] = useState(false);
  const [near, setNear] = useState(false);
  const [resets, setResets] = useState(0);
  const [voice, setVoice] = useState<number | null>(null);
  const [showTranscript, setShowTranscript] = useState(false);
  const [livePlaying, setLivePlaying] = useState(false);
  const [said, setSaid] = useState('');
  const stageRef = useRef<HTMLDivElement | null>(null);
  const timers = useRef<number[]>([]);
  const primaryRef = useRef<HTMLButtonElement | null>(null);

  const key: CardKey = pill === 'seasonal' ? spotlight.occasion : pill;
  const card = cards[key];
  const open = phase === 'out' || phase === 'flipped';

  // The art and the pen, once the table is within 600 px of the screen.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          io.disconnect();
          setNear(true);
        }
      },
      { rootMargin: '600px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const clearTimers = useCallback(() => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  }, []);
  useEffect(() => clearTimers, [clearTimers]);

  // The voice greeting's clock while it plays.
  useEffect(() => {
    if (voice === null) return;
    if (voice >= VOICE_SECONDS) {
      const stop = window.setTimeout(() => setVoice(null), 600);
      return () => window.clearTimeout(stop);
    }
    const tick = window.setTimeout(() => setVoice((s) => (s === null ? null : s + 1)), 1000);
    return () => window.clearTimeout(tick);
  }, [voice]);

  const openCard = useCallback(() => {
    if (phase !== 'sealed' || busy) return;
    if (reducedMotion()) {
      setPhase('out');
      setSaid(SAY.out ?? '');
      return;
    }
    setBusy(true);
    for (const [step, at] of STEPS) {
      timers.current.push(
        window.setTimeout(() => {
          setPhase(step);
          if (SAY[step]) setSaid(SAY[step]!);
        }, at),
      );
    }
    timers.current.push(window.setTimeout(() => setBusy(false), SETTLED));
  }, [phase, busy]);

  const openInstant = useCallback(() => {
    clearTimers();
    setBusy(false);
    setPhase('flipped');
    setSaid(`Opened directly to the note from ${card.from}: ${card.note}`);
  }, [clearTimers, card.from, card.note]);

  const turn = () => {
    if (busy) return;
    if (phase === 'out') {
      setPhase('flipped');
      setSaid(`The card is turned over: a handwritten note from ${card.from}.`);
    } else if (phase === 'flipped') {
      setPhase('out');
      setVoice(null);
      setSaid('The card is turned back to its front.');
    }
  };

  // Sealed again in one cut: the theatre is drawn afresh (its key), so nothing animates backwards, and fades in.
  const reseal = () => {
    clearTimers();
    setBusy(false);
    setVoice(null);
    setLivePlaying(false);
    setPhase('sealed');
    setResets((n) => n + 1);
    setSaid('The card is back in its envelope, sealed.');
    // "Seal it again" goes away with the card: the keyboard's focus moves to the button that opens it.
    requestAnimationFrame(() => primaryRef.current?.focus());
  };

  const pick = (id: OccasionPillId) => {
    if (busy || id === pill) return;
    setPill(id);
    setVoice(null);
    setLivePlaying(false);
    if (phase === 'flipped') setPhase('out');
  };

  const primary =
    phase === 'sealed' ? 'Break the seal & open' : busy ? 'Opening…' : phase === 'out' ? 'Turn it over' : 'Turn back to the front';
  const front = `${DESIGNS}${card.design}.jpg`;
  const frontSet = `${DESIGNS}${card.design}-thumb.jpg 360w, ${DESIGNS}${card.design}.jpg 960w`;
  const env = card.envelope === 'cream' ? 'cream-' : '';
  const stageStyle = {
    '--mc-pen': near ? `${pen.style.fontFamily}, cursive` : 'cursive',
    ...(near ? { '--mc-cloth': `url(${art('table-cloth.webp')})`, '--mc-light': `url(${art('light.webp')})` } : {}),
  } as CSSProperties;

  return (
    <div ref={stageRef} className={styles.table} style={stageStyle}>
      <p className={styles.tableHead}>{spotlight.headline}</p>

      <div className={styles.pills} role="group" aria-label="Card occasions">
        {spotlight.pills.map((p) => (
          <button
            key={p.id}
            type="button"
            className={styles.pill}
            aria-pressed={pill === p.id}
            aria-disabled={busy && pill !== p.id}
            onClick={() => pick(p.id)}
          >
            {p.label}
            {p.id === 'seasonal' && spotlight.window ? <span className={styles.pillTag}>Seasonal</span> : null}
          </button>
        ))}
      </div>

      <div
        key={resets}
        className={styles.theatre}
        data-phase={phase}
        data-envelope={card.envelope}
        data-reset={resets > 0 ? 'true' : undefined}
      >
        <div className={`${styles.env} ${styles.envInside}`} aria-hidden="true">
          {near ? <Art src={art(`${env}env-inside.webp`)} /> : null}
        </div>

        <div className={`${styles.env} ${styles.envFlap}`} aria-hidden="true">
          <div className={styles.hinge}>
            <div className={`${styles.flapFace} ${styles.flapOut}`}>
              {near ? <Art src={art(`${env}env-flap-out.webp`)} /> : null}
              <span className={styles.sealGlow} />
              {near ? <Art className={styles.seal} src={art(phase === 'sealed' ? 'wax-gold.webp' : 'wax-gold-cracked.webp')} /> : <span className={styles.sealPlain} />}
            </div>
            <div className={`${styles.flapFace} ${styles.flapIn}`}>{near ? <Art src={art(`${env}env-flap-in.webp`)} /> : null}</div>
          </div>
        </div>

        <div className={styles.card}>
          <div className={styles.flip}>
            <div className={`${styles.face} ${styles.front}`} data-photo={card.photo ? 'true' : undefined}>
              {near ? (
                card.photo ? (
                  <span className={styles.photoMat}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={front} srcSet={frontSet} sizes="(max-width: 600px) 240px, 280px" alt={card.alt} draggable={false} decoding="async" />
                  </span>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={front} srcSet={frontSet} sizes="(max-width: 600px) 262px, 300px" alt={card.alt} draggable={false} decoding="async" />
                )
              ) : null}
            </div>
            <div className={`${styles.face} ${styles.back}`} style={near ? { backgroundImage: `url(${art('paper.webp')})` } : undefined}>
              <span className={styles.postmark}>{card.postmark}</span>
              {card.travel ? (
                <span className={styles.travel} aria-label={`Postmarked in ${card.travel.towns.join(', then ')}: ${card.travel.miles}`}>
                  {card.travel.towns.map((town, i) => (
                    <span key={town} className={styles.stamp} style={{ '--mc-turn': `${[-6, 4, -3][i] ?? 0}deg` } as CSSProperties}>
                      {town}
                    </span>
                  ))}
                  <span className={styles.miles}>{card.travel.miles}</span>
                </span>
              ) : null}
              <p className={styles.note}>{card.note}</p>
              <p className={styles.signed}>—{card.from}</p>
              <div className={styles.extras}>
                {card.live && open ? (
                  <button
                    type="button"
                    className={styles.live}
                    aria-pressed={livePlaying}
                    aria-label="Play the Live Photo"
                    tabIndex={phase === 'flipped' ? 0 : -1}
                    onClick={() => {
                      setLivePlaying(true);
                      window.setTimeout(() => setLivePlaying(false), 2600);
                    }}
                  >
                    {near ? <Art src={`${DESIGNS}${card.live}-thumb.jpg`} /> : null}
                    <span className={styles.liveTag}>Live</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  className={styles.voice}
                  aria-label={voice !== null ? `Voice greeting playing, 0:${String(voice).padStart(2, '0')} of 0:${VOICE_SECONDS}` : `Play the ${VOICE_SECONDS}-second voice greeting`}
                  aria-pressed={voice !== null}
                  tabIndex={phase === 'flipped' ? 0 : -1}
                  onClick={() => {
                    setVoice((s) => (s === null ? 0 : null));
                    setShowTranscript(true);
                  }}
                >
                  <span className={styles.voiceIcon} aria-hidden="true">
                    {voice !== null ? '❚❚' : '▶'}
                  </span>
                  <span className={styles.waves} aria-hidden="true">
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className={styles.voiceText}>
                    {voice !== null ? `0:${String(voice).padStart(2, '0')} / 0:${VOICE_SECONDS}` : 'Hear their voice'}
                  </span>
                </button>
              </div>
              {showTranscript && phase === 'flipped' ? (
                <p className={styles.transcript} aria-live="polite">
                  <strong>Transcript:</strong> “{card.note}”
                </p>
              ) : null}
            </div>
          </div>
        </div>

        <div className={`${styles.env} ${styles.envPocket}`} aria-hidden="true">
          {near ? <Art src={art(`${env}env-pocket.webp`)} /> : null}
          <span className={styles.envTo}>For {card.to}</span>
        </div>

        {phase === 'sealed' ? (
          <button type="button" className={styles.envHit} tabIndex={-1} aria-hidden="true" onClick={openCard} />
        ) : null}
      </div>

      <p className={styles.hint} aria-hidden="true">
        {phase === 'sealed' ? 'Tap the gold seal' : phase === 'out' && !busy ? 'Turn it over to read the note' : phase === 'flipped' ? 'Play the voice greeting or the Live Photo' : '\u00a0'}
      </p>

      <div className={styles.actions}>
        {/* aria-disabled, not disabled, while it opens: a disabled button drops the keyboard's focus. */}
        <button ref={primaryRef} type="button" className={styles.btnGold} aria-disabled={busy} onClick={phase === 'sealed' ? openCard : turn}>
          {primary}
        </button>
        {phase === 'sealed' ? (
          <button type="button" className={styles.btnGhost} onClick={openInstant}>
            Open without animation
          </button>
        ) : null}
        {phase !== 'sealed' && !busy ? (
          <button type="button" className={styles.btnGhost} onClick={reseal}>
            Seal it again
          </button>
        ) : null}
      </div>
      {open && !busy && cardsOpen ? (
        <Link className={styles.writeOne} href={cardPages.includes(WRITE_ON[key] ?? '') ? `/cards/${WRITE_ON[key]}` : '/cards'} data-testid="homeWriteCard">
          Write one like this, free
        </Link>
      ) : null}

      <p className={styles.srOnly} aria-live="polite">
        {said}
      </p>
    </div>
  );
}

type MailStateKey = 'personal' | 'household' | 'offers';

/** Compact 3-state Mail panel beside the card table (Blueprint Ch. 04). */
export function MailStatesPanel({
  mailDeliveryTime,
  cardsCatalogDisplay,
  cardsOpen = true,
}: {
  mailDeliveryTime: string;
  cardsCatalogDisplay: string | null;
  cardsOpen?: boolean;
}) {
  const [tab, setTab] = useState<MailStateKey>('personal');
  const [offerExpired, setOfferExpired] = useState(false);
  const [senderMuted, setSenderMuted] = useState(false);
  const cardsPrefix = cardsCatalogDisplay ? `${cardsCatalogDisplay} keepsake cards` : 'Keepsake cards';

  return (
    <div className={`${styles.glass} ${styles.mailPanel}`}>
      <div className={styles.mailHead}>
        <span className={styles.infoTag}>One calm mailbox</span>
        <span className={styles.mailTime}>Morning delivery at {mailDeliveryTime} local</span>
      </div>

      <div className={styles.mailTabs} role="tablist" aria-label="Mailbox drawers">
        {(
          [
            ['personal', 'Personal'],
            ['household', 'Household'],
            ['offers', 'Offers I chose'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={styles.mailTabBtn}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className={styles.mailBody} role="tabpanel" aria-live="polite">
        {tab === 'personal' ? (
          <div className={styles.mailItem}>
            <span className={styles.mailMeta}>Personal drawer · From Maya · Example</span>
            <b>Thank-you note after Saturday’s dinner</b>
            <p>
              Private to you — open, read or prepare a reply.{' '}
              {cardsOpen
                ? `${cardsPrefix} are free to send by link and open in any browser with no upsell before opening.`
                : 'Personal notes, receipts and household notices open calmly without marketing clutter.'}
            </p>
          </div>
        ) : tab === 'household' ? (
          <div className={styles.mailItem}>
            <span className={styles.mailMeta}>Household drawer · City Water · Due Jan 15 · Example</span>
            <b>Monthly utility notice · $64.20</b>
            <p>
              Shows verified sender, date and permitted household recipient before opening. Separate drawers keep
              personal, home and business mail cleanly apart.
            </p>
          </div>
        ) : (
          <div className={styles.mailItem}>
            <span className={styles.mailMeta}>
              Offers I chose · Eastside Bakery · {offerExpired ? 'This offer ended' : 'Expires Fri 6:00 PM'}
            </span>
            <b>
              Saturday sourdough box · {offerExpired ? 'Regular price $18.00' : '$16.00 with chosen offer (example)'}
            </b>
            <p>
              {senderMuted
                ? 'Sender muted in one tap — future offers from this shop stay off while receipts and personal mail continue.'
                : offerExpired
                  ? 'Stale savings are removed automatically while keeping the seller and regular terms visible.'
                  : 'Opens the exact item and rechecks stock and eligibility before checkout. Stop any sender in one tap.'}
            </p>
            <div className={styles.mailItemBtns}>
              <Link href="/pickup" className={styles.mailChipGold}>
                {offerExpired ? 'Check live local pickups' : 'Check pickup availability'}
              </Link>
              <button type="button" className={styles.mailChip} onClick={() => setOfferExpired((v) => !v)}>
                {offerExpired ? 'Show active offer' : 'What if this offer ended?'}
              </button>
              <button type="button" className={styles.mailChip} onClick={() => setSenderMuted((v) => !v)}>
                {senderMuted ? 'Unmute sender' : 'Mute sender'}
              </button>
            </div>
          </div>
        )}
      </div>

      <p className={styles.mailFootnote}>
        A private letter, card or receipt never implies marketing consent.
      </p>
    </div>
  );
}
