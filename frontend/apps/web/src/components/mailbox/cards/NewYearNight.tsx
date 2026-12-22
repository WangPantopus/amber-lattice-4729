'use client';

// ============================================================
// The page a New Year card's link opens (December 22, 2026): the night of December 31 over a street with its windows
// lit, the sealed envelope, and the time left until midnight where its reader is. At midnight the fireworks start and
// it opens, on the table every card opens on (OpenLetterView, CardTable). Until then the page has nothing of the card
// to show: the server sends none of it. The same page for everyone, signed in or not: the card is read here and isn't
// saved to a mailbox.
// ============================================================

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import type { EscrowedMailView } from '@pantopus/api';
import { firstNameOf, TABLE_ART } from './cardArt';
import { startFireworks } from './fireworks';
import { useDarkPage } from './useDarkPage';
import styles from './NewYearNight.module.css';

type Letter = EscrowedMailView['mail'];
/** Read again when someone comes back to the page after this long: the card may have been taken back. */
const STALE_MS = 10 * 60_000;

/** This device's time until `until`, second by second; null when there's nothing to wait for. `drift`: how far the
 *  server's clock is ahead of this one, so a phone set a few minutes wrong still opens it on time. */
function useTimeLeft(until: string | null, drift: number): number | null {
  const target = until ? Date.parse(until) - drift : null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (target === null) return undefined;
    let timer = 0;
    const tick = () => {
      window.clearTimeout(timer);
      const at = Date.now();
      setNow(at);
      if (target > at) timer = window.setTimeout(tick, (target - at) % 1000 || 1000);
    };
    // A phone that slept through the ticks catches up as it wakes.
    const wake = () => { if (document.visibilityState === 'visible') tick(); };
    tick();
    document.addEventListener('visibilitychange', wake);
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', wake); };
  }, [target]);
  return target === null ? null : Math.max(0, target - now);
}

const some = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function TimeLeft({ left }: { left: number }) {
  const total = Math.ceil(left / 1000);
  // The last minute, as a crowd counts it.
  if (total <= 60) return <span key={total} className={styles.last} data-ten={total <= 10 || undefined} data-testid="newYearLast" aria-hidden="true">{total}</span>;
  const [days, hours, minutes, seconds] = [Math.floor(total / 86_400), Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60];
  const parts: [number, string][] = days ? [[days, 'day'], [hours, 'hour'], [minutes, 'minute']] : [[hours, 'hour'], [minutes, 'minute'], [seconds, 'second']];
  return (
    <div className={styles.count} aria-hidden="true" data-testid="newYearCount">
      {parts.map(([n, unit]) => <span key={unit}><b>{n}</b><i>{unit}{n === 1 ? '' : 's'}</i></span>)}
    </div>
  );
}

/** When it opens, where they are: "at midnight tonight", or "at midnight where you are, on the night of Thursday, December 31". */
function opensWhen(until: string, now: number): string {
  const eve = new Date(Date.parse(until) - 60_000);
  return eve.toDateString() === new Date(now).toDateString() ? 'at midnight tonight'
    : `at midnight where you are, on the night of ${eve.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}`;
}

export default function NewYearNight({ letter, readAt = 0, reminderHref, opening = false, openedOnce = false, problem = null, reporting = false, onOpen, onReport, onSend, onStale }: {
  /** What the server says of the card; null while it's being read. */
  letter: Letter | null;
  /** When that was read, by this device's clock (ms). */
  readAt?: number;
  /** Midnight as an event for their calendar. */
  reminderHref?: string;
  opening?: boolean;
  openedOnce?: boolean;
  problem?: string | null;
  reporting?: boolean;
  onOpen?: () => void;
  onReport?: () => void;
  /** Makes one for its sender; absent when they can't be sent any more. */
  onSend?: () => void;
  /** Reads the card again. */
  onStale?: () => void;
}) {
  useDarkPage(true, '#11163c');
  const card = letter?.card ?? null;
  const until = card?.sealed ? card.sealed_until ?? null : null;
  const drift = card?.now && readAt ? Date.parse(card.now) - readAt : 0;
  const left = useTimeLeft(until, drift);
  const waiting = left !== null && left > 0;
  // It turned midnight while they were here.
  const struck = left !== null && left <= 0;
  const open = Boolean(card) && !waiting;
  // Until the card is opened, the number that was counting down is the new year.
  const cheering = struck && !openedOnce;

  const sky = useRef<HTMLCanvasElement>(null);
  useEffect(() => (open && sky.current ? startFireworks(sky.current, { welcome: struck }) : undefined), [open, struck]);

  const stale = useRef(onStale);
  stale.current = onStale;
  useEffect(() => {
    if (!waiting || !readAt || !until) return undefined;
    // Not once midnight has passed: then the page is about to say so, and opening the card asks the server anyway.
    const back = () => {
      if (document.visibilityState === 'visible' && Date.now() - readAt > STALE_MS && Date.parse(until) - drift > Date.now()) stale.current?.();
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [waiting, readAt, until, drift]);

  const first = firstNameOf(letter?.senderName);
  const to = card?.to_name?.trim() || 'you';
  const minutes = left === null ? 0 : Math.ceil(left / 60_000);
  const when = waiting && until ? opensWhen(until, Date.now() + drift) : '';
  const spoken = !waiting ? '' : `It opens ${when}, in ${
    minutes >= 1440 ? some(Math.floor(minutes / 1440), 'day') : minutes > 60 ? some(Math.round(minutes / 60), 'hour') : some(minutes, 'minute')}.`;
  const art = (name: string) => `${TABLE_ART}${name}`;
  const envelope = (
    <>
      {/* eslint-disable @next/next/no-img-element */}
      <img src={art('cream-env-pocket.webp')} alt="" />
      <img src={art('cream-env-flap-shadow.webp')} alt="" />
      <img src={art('cream-env-flap-out.webp')} alt="" className={styles.flap} />
      <img src={art('wax-gold.webp')} alt="" className={styles.wax} />
      {/* eslint-enable @next/next/no-img-element */}
      {waiting || struck ? <span className={styles.mark}>{'Do not open\nuntil midnight'}</span> : null}
    </>
  );

  return (
    <main className={`${styles.night} ${open ? styles.open : ''} ${struck ? styles.struck : ''}`} data-testid="newYearNight" data-state={!card ? 'reading' : waiting ? 'waiting' : 'open'}>
      <div className={styles.sky} aria-hidden="true"><canvas ref={sky} className={styles.fireworks} /></div>
      <div className={styles.column}>
        {letter ? (
          <div className={styles.words}>
            <h1>{cheering ? 'Happy New Year!' : `A New Year card for ${to}`}</h1>
            <p>From {letter.senderName}</p>
          </div>
        ) : null}
        {open && onOpen
          ? <button type="button" className={styles.envelope} onClick={onOpen} disabled={opening} aria-label={openedOnce ? 'Open it again' : 'Open your card'}>{envelope}</button>
          : <div className={styles.envelope} aria-hidden="true">{envelope}</div>}
        {!letter ? <p role="status" className={styles.status}><Loader2 size={17} className="animate-spin" /> Opening your card…</p> : null}
        {waiting && until ? (
          <>
            <div role="timer" aria-label={spoken}><TimeLeft left={left} /></div>
            <p className={styles.line} aria-hidden="true">It opens {when}.</p>
          </>
        ) : null}
        {cheering && card ? (
          <>
            <span className={`${styles.last} ${styles.year}`} aria-hidden="true" data-testid="newYearYear">{card.year}</span>
            <p role="status" className={styles.line}>It’s midnight. {first}’s card can be opened now.</p>
          </>
        ) : null}
        {letter ? (
          <div className={styles.actions}>
            {waiting ? (
              <>
                {reminderHref ? <a href={reminderHref} className={styles.primary} data-testid="newYearRemind">Remind me at midnight</a> : null}
                {onSend ? <button type="button" className={styles.secondary} onClick={onSend} data-testid="cardLinkSendBack">Send {first} one too, free</button> : null}
              </>
            ) : (
              <>
                {openedOnce && onSend ? <button type="button" className={styles.primary} onClick={onSend} data-testid="cardLinkSendBack">Send {first} one back</button> : null}
                <button type="button" className={openedOnce && onSend ? styles.secondary : styles.primary} disabled={opening} onClick={onOpen} data-testid="cardLinkGuestOpen">
                  {opening ? <Loader2 size={18} className="animate-spin" /> : null}
                  {openedOnce ? 'Open it again' : 'Open your card'}
                </button>
                {cheering && onSend ? <button type="button" className={styles.secondary} onClick={onSend} data-testid="cardLinkSendBack">Send {first} one too, free</button> : null}
              </>
            )}
            {problem ? <div role="alert" className={styles.alert}>{problem}</div> : null}
          </div>
        ) : null}
      </div>
      <div className={styles.street} aria-hidden="true" />
      <div className={styles.pavement}>
        {letter ? (
          <p data-testid="cardLinkUnsigned">
            Its sender signed it {letter.senderName}. We haven’t checked who that is. If you don’t know them,{' '}
            <button type="button" className={styles.textButton} onClick={onReport} disabled={reporting} data-testid="cardLinkReport">report this card</button>.
          </p>
        ) : null}
        <p>
          {openedOnce && letter?.expiresAt
            ? `You can read it here again until ${new Date(letter.expiresAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}.`
            : 'Opening a card here never takes a password or a code.'}
          {' '}<Link href="/start">What is Pantopus?</Link>
        </p>
      </div>
    </main>
  );
}
