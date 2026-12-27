'use client';

// ============================================================
// What a reader does to open a card for another day (CardDay): blow out the candle, turn the key, hold the kiss, or just
// tap the envelope. Each is drawn from the parts in /holiday-cards/day (scripts/draw-occasion-art.mjs) and moves with
// CSS alone. `moment`: still, playing once it's been asked for, done, and past for one opened before (the candle is out).
// ============================================================

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { firstNameOf, postmarkDay, postmarkYear, seededRandom, TABLE_ART } from './cardArt';
import { cardPen } from './cardFont';
import { occasionWords } from './cardOccasions';
import styles from './CardDay.module.css';

export type Moment = 'still' | 'playing' | 'done' | 'past';
/** How long each takes before the card is on the table, in ms; any other is its envelope, lifted. */
const MOMENT_MS: Record<string, number> = { birthday: 2300, moved: 1750, valentines: 900 };
export const momentMs = (kind: string): number => MOMENT_MS[kind] ?? 420;
/** Opened by a tap on its envelope and nothing else. */
export const opensPlainly = (kind: string): boolean => !(kind in MOMENT_MS);
/** A kiss held this long opens it. */
const HOLD_MS = 850;

const DAY_ART = '/holiday-cards/day/';
const PEN = `${cardPen.style.fontFamily}, ui-serif, Georgia, serif`;

function Part({ src, className }: { src: string; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" className={className} draggable={false} />;
}

/** The thing to tap: a real button until it's been opened, then a picture. */
function Target({ label, onOpen, className, children, ...rest }: {
  label: string; onOpen: (() => void) | null; className: string; children: ReactNode;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'className'>) {
  return onOpen
    ? <button type="button" className={`${className} ${styles.target}`} onClick={onOpen} aria-label={label} data-testid="cardDayTarget" {...rest}>{children}</button>
    : <div className={className} aria-hidden="true">{children}</div>;
}

const CONFETTI = (() => {
  const random = seededRandom(16);
  return Array.from({ length: 34 }, (_, i) => ({
    left: 2 + random() * 96, delay: random() * 0.7, seconds: 2.1 + random() * 1.3, turn: Math.round(random() * 720 - 360), drift: (random() - 0.5) * 7,
    wide: i % 3 === 0, color: ['#e4654a', '#f2c14b', '#5fb0b8', '#fff0d8', '#c95f86'][i % 5],
  }));
})();

function Candle({ moment, onOpen }: { moment: Moment; onOpen: (() => void) | null }) {
  return (
    <>
      {moment === 'playing' || moment === 'done' ? (
        <div className={styles.confetti} aria-hidden="true">
          {CONFETTI.map((c, i) => (
            <i key={i} style={{ left: `${c.left.toFixed(1)}%`, background: c.color, width: c.wide ? '0.75rem' : '0.4375rem', '--turn': `${c.turn}deg`, '--drift': `${c.drift.toFixed(1)}rem`,
              animationDelay: `${(0.75 + c.delay).toFixed(2)}s`, animationDuration: `${c.seconds.toFixed(2)}s` } as CSSProperties} />
          ))}
        </div>
      ) : null}
      <Target label="Blow out the candle" onOpen={onOpen} className={styles.cakeStand}>
        <span className={styles.glow} />
        <svg viewBox="1.4 -3 33.2 40" className={styles.flameBox} aria-hidden="true">
          <g className={styles.flame}>
            <path d="M18 4.2C20.7 7.2 20.3 9.6 18 9.6C15.7 9.6 15.3 7.2 18 4.2Z" fill="#f6b73c" />
            <path d="M18 6.5C19.3 8.1 19.1 9.6 18 9.6C16.9 9.6 16.7 8.1 18 6.5Z" fill="#fff0b8" />
          </g>
          <g className={styles.smoke} fill="none" stroke="#f6ecd9" strokeLinecap="round">
            <path d="M18 8.8C16.2 7 19.8 5.4 18.2 3.4C16.8 1.6 19.4 .2 18.4 -2.4" strokeWidth=".7" />
            <path d="M18.3 8.4C19.6 7 17.2 6 18.9 4.2C20 3 18.4 1.8 19.2 .2" strokeWidth=".42" />
          </g>
        </svg>
        <Part src={`${DAY_ART}cake.svg`} className={styles.cake} />
      </Target>
      <div className={styles.board} aria-hidden="true" />
    </>
  );
}

function FrontDoor({ onOpen }: { onOpen: (() => void) | null }) {
  return (
    <>
      <Target label="Turn the key" onOpen={onOpen} className={styles.porch}>
        <span className={styles.lamp} />
        <Part src={`${DAY_ART}porch.svg`} className={styles.porchArt} />
        <span className={styles.doorway}>
          <span className={styles.door}>
            <Part src={`${DAY_ART}door.svg`} />
            <span className={styles.keyBox}>
              <Part src={`${DAY_ART}key.svg`} className={styles.key} />
              <Part src={`${DAY_ART}tag.svg`} className={styles.tag} />
            </span>
          </span>
        </span>
        <span className={styles.spill} />
      </Target>
      <div className={styles.path} aria-hidden="true" />
    </>
  );
}

/** The envelope's back, sealed with a kiss: held for a moment it opens; its button, or a second quick tap, opens it too. */
function Kiss({ onOpen }: { onOpen: (() => void) | null }) {
  const [holding, setHolding] = useState(false);
  const timer = useRef(0);
  const taps = useRef(0);
  const opened = useRef(false);
  const open = () => { if (!opened.current) { opened.current = true; onOpen?.(); } };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // It can be tried again when the card didn't come.
  useEffect(() => { opened.current = false; }, [onOpen]);
  const down = (event: PointerEvent) => {
    if (event.button) return;
    setHolding(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { setHolding(false); try { navigator.vibrate?.(14); } catch { /* not offered */ } open(); }, HOLD_MS);
  };
  const up = () => { window.clearTimeout(timer.current); setHolding(false); };
  return (
    <Target
      label="Open your valentine"
      // A screen reader's or the keyboard's press opens it at once; a finger's quick tap says to hold, and the next opens it.
      onOpen={onOpen ? () => {} : null}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } }}
      onClickCapture={(event) => { taps.current += 1; if (event.detail === 0 || taps.current > 1) open(); }}
      onPointerDown={down} onPointerUp={up} onPointerLeave={up} onPointerCancel={up} onContextMenu={(event) => event.preventDefault()}
      className={`${styles.letter} ${holding ? styles.holding : ''}`}
    >
      <span className={styles.flapUp}><Part src={`${TABLE_ART}blush-env-flap-in.webp`} /></span>
      <Part src={`${TABLE_ART}blush-env-inside.webp`} />
      <span className={styles.peek} />
      <Part src={`${TABLE_ART}blush-env-pocket.webp`} />
      <span className={styles.flapDown}>
        <Part src={`${TABLE_ART}blush-env-flap-out.webp`} />
        <span className={styles.kiss}><Part src={`${DAY_ART}kiss.svg`} /></span>
      </span>
      {holding ? <span className={styles.hearts}>{[0, 1, 2, 3, 4, 5].map((i) => <i key={i} />)}</span> : null}
    </Target>
  );
}

/** The envelope as it came: the names in the pen, the stamp, the postmark, and what a sealed one is stamped. */
export function AddressedEnvelope({ kind, envelope, from, to, mailedOn, mark = null, label, onOpen, nudge = 0 }: {
  kind: string; envelope: string | null | undefined; from: string; to: string; mailedOn: string | null; mark?: string | null; label: string; onOpen: (() => void) | null;
  /** Counts up each time it's tapped before its day: it only wobbles. */
  nudge?: number;
}) {
  const art = occasionWords(kind)?.art;
  const [month, date] = postmarkDay(mailedOn || new Date().toISOString()).split(' ');
  // The names shrink to fit rather than run off the paper.
  const fit = (text: string, largest: number, room: number) => `calc(var(--stage) * ${Math.min(largest, room / Math.max(1, text.length * 0.42)).toFixed(4)})`;
  return (
    <Target label={label} onOpen={onOpen} className={`${styles.letter} ${styles.front}`} data-envelope={envelope ?? 'red'}>
      <span key={nudge} className={`${styles.paper} ${nudge ? styles.wobble : ''}`}>
        <Part src={`${TABLE_ART}${envelope ? `${envelope}-` : ''}env-front.webp`} />
        {art ? <Part src={`${TABLE_ART}${art.stamp}`} className={styles.stamp} /> : null}
        {art ? (
          <span className={styles.postmark}>
            <Part src={`${TABLE_ART}${art.postmark}`} />
            <svg viewBox="0 0 622 365" aria-hidden="true" fill="rgb(19, 13, 15)" fillOpacity="0.8" fontFamily="ui-serif, 'New York', Georgia, serif" fontWeight="700" textAnchor="middle">
              <text x="165" y="161.6" fontSize="39.8" letterSpacing="1.74" transform="rotate(7 165 161.6)">{month}{date ? ` ${date}` : ''}</text>
              <text x="160.3" y="199.6" fontSize="32.5" letterSpacing="1.49" transform="rotate(7 160.3 199.6)">{postmarkYear(mailedOn || new Date().toISOString(), new Date().getFullYear())}</text>
            </svg>
          </span>
        ) : null}
        <span className={styles.sender} style={{ fontFamily: PEN, fontSize: fit(from, 0.056, 0.28) }}>{from}</span>
        <span className={styles.addressee} style={{ fontFamily: PEN, fontSize: fit(to, 0.105, 0.72) }}>{to}</span>
        {mark ? <span className={styles.mark}>{mark}</span> : null}
      </span>
    </Target>
  );
}

/** The scene for this kind of card, ready to be opened (`onOpen`) or as it was left. */
export function DayScene({ kind, moment, onOpen, from, to, mailedOn, envelope }: {
  kind: string; moment: Moment; onOpen: (() => void) | null; from: string; to: string | null; mailedOn: string | null; envelope: string | null | undefined;
}) {
  if (kind === 'birthday') return <Candle moment={moment} onOpen={onOpen} />;
  if (kind === 'moved') return <FrontDoor onOpen={onOpen} />;
  if (kind === 'valentines') return <Kiss onOpen={onOpen} />;
  return <AddressedEnvelope kind={kind} envelope={envelope} from={firstNameOf(from)} to={to || 'You'} mailedOn={mailedOn} label="Open your card" onOpen={onOpen} />;
}
