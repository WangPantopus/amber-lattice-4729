'use client';

// ============================================================
// The page the link of a card for another day opens (birthday, valentine, thank-you, "We've moved"; a New Year card has
// its own, NewYearNight): who made it and what it is, over the one small thing its reader does to open it (DayScenes).
// Then the card is on the table every card lies on (OpenLetterView, CardTable). One that waits for its day is a shut
// envelope that says when: until then the server sends nothing of the card. The same page for everyone, signed in or
// not: the card is read here and isn't saved to a mailbox. `sample`: the same, on the page it's made on.
// ============================================================

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import type { EscrowedMailView } from '@pantopus/api';
import { firstNameOf, looseName, TABLE_ART, tableTint } from './cardArt';
import { dayColor, occasionWords } from './cardOccasions';
import { timeLeft, useStale, useTimeLeft } from './dayClock';
import { AddressedEnvelope, DayScene, momentMs, opensPlainly, type Moment } from './DayScenes';
import { preloadTable } from './CardTable';
import { useDarkPage } from './useDarkPage';
import styles from './CardDay.module.css';

type Letter = EscrowedMailView['mail'];

/** The table's cloth under an envelope, by the kind of card in it. */
const CLOTHS: Record<string, string> = { birthday: '#704b51', valentines: '#7d3f4b', thanks: '#6e4b30', any_occasion: '#3b4c6e', sympathy: '#434e5c' };

/** "Saturday, January 16, at 7 a.m.", by this browser's clock: the end of a sentence, with its period. */
function opensAt(until: string): string {
  const at = new Date(until);
  const hour = at.toLocaleTimeString('en-US', { hour: 'numeric', minute: at.getMinutes() ? '2-digit' : undefined }).replace(' AM', ' a.m.').replace(' PM', ' p.m.');
  return `${at.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}, at ${hour}`;
}

export default function CardDay({ kind, letter, readAt = 0, reminderHref, opening = false, openedOnce: opened = false, problem = null, reporting = false, sample = false, covered = false, hidden = false, onOpen, onReport, onSend, onStale, onClose, onKeep }: {
  /** What the link said it is before the card was read, so its own room is there from the first paint. */
  kind: string;
  /** What the server says of the card; null while it's being read. */
  letter: Letter | null;
  /** When that was read, by this device's clock (ms). */
  readAt?: number;
  /** Its day as an event for their calendar. */
  reminderHref?: string;
  opening?: boolean;
  openedOnce?: boolean;
  problem?: string | null;
  reporting?: boolean;
  sample?: boolean;
  /** The card's table is coming over it: it stays as it is, out of reach. */
  covered?: boolean;
  /** The table hides it. */
  hidden?: boolean;
  /** Reads the card, and shows it once `played` settles: the candle is out, the door is open. */
  onOpen?: (played: Promise<void>) => void;
  onReport?: () => void;
  /** Makes one for its sender; absent when there is none to send back. */
  onSend?: () => void;
  /** Reads the card again. */
  onStale?: () => void;
  /** Closes the sample. */
  onClose?: () => void;
  /** Saves or prints it (CardKeep), once it's been opened. */
  onKeep?: () => void;
}) {
  const words = occasionWords(kind);
  const card = letter?.card ?? null;
  const until = card?.sealed ? card.sealed_until ?? null : null;
  const drift = card?.now && readAt ? Date.parse(card.now) - readAt : 0;
  const left = useTimeLeft(until, drift);
  const waiting = left !== null && left > 0;
  useStale(waiting, readAt, until, drift, onStale);

  const [moment, setMoment] = useState<Moment>(opened ? 'past' : 'still');
  // What it says once it's been opened, and the smoke clearing, wait until nobody sees them change.
  useEffect(() => { if (hidden) setMoment('past'); }, [hidden]);
  const openedOnce = opened && (!covered || hidden);
  // The lights a blown-out candle turns on reach the browser's own bar.
  const [lit, setLit] = useState(false);
  useEffect(() => {
    if (kind !== 'birthday' || moment !== 'playing') { setLit(kind === 'birthday' && moment !== 'still'); return undefined; }
    const timer = window.setTimeout(() => setLit(true), 1050);
    return () => window.clearTimeout(timer);
  }, [kind, moment]);
  useDarkPage(true, lit ? '#e07a56' : dayColor(kind));
  const [nudge, setNudge] = useState(0);
  // The card didn't come, or was asked for a breath too soon: the candle is lit again, the door is shut.
  const played = useRef(0);
  const wasOpened = useRef(opened);
  wasOpened.current = opened;
  useEffect(() => {
    if (!problem && !waiting) return;
    played.current += 1;
    setMoment(wasOpened.current ? 'past' : 'still');
  }, [problem, waiting]);
  // The table's own pictures come while the reader is here, so it's ready when the card is.
  useEffect(() => { if (letter) preloadTable(card?.envelope); }, [letter, card?.envelope]);
  const open = (straight = false) => {
    if (!onOpen || opening || moment === 'playing') return;
    if (openedOnce) { onOpen(Promise.resolve()); return; }
    const calm = straight || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setMoment('playing');
    // What waits for it is always told, even when a message on the page has put the scene back meanwhile.
    played.current += 1;
    const time = played.current;
    onOpen(new Promise((settle) => { window.setTimeout(() => { if (played.current === time) setMoment('done'); settle(); }, calm ? 0 : momentMs(kind)); }));
  };

  // A phone gives a button that is held no click, and a kiss asks to be held: resting on the button counts too.
  const resting = useRef(0);
  const openNow = useRef(open);
  openNow.current = open;
  const rest = () => { window.clearTimeout(resting.current); resting.current = window.setTimeout(() => openNow.current(), 700); };
  const lift = () => window.clearTimeout(resting.current);
  useEffect(() => () => window.clearTimeout(resting.current), []);

  const sender = looseName(letter?.senderName);
  const first = looseName(firstNameOf(letter?.senderName));
  const to = card?.to_name?.trim() || null;
  const name = card?.name ?? 'card';
  const ready = Boolean(card) && !waiting;
  const cheering = ready && moment !== 'still' && Boolean(words?.cheer);
  const busy = opening && moment === 'done';
  const plain = opensPlainly(kind);
  const onTable = waiting || plain || kind === 'valentines';
  const back = onSend && words?.back ? words.back(first) : null;

  // The sample lies over the page it's on, as a dialog does: it takes the keys, and gives them back as it goes.
  const root = useRef<HTMLElement>(null);
  const closeNow = useRef(onClose);
  closeNow.current = onClose;
  useEffect(() => {
    if (!sample) return undefined;
    const before = document.activeElement as HTMLElement | null;
    root.current?.focus({ preventScroll: true });
    return () => before?.focus({ preventScroll: true });
  }, [sample]);
  useEffect(() => {
    if (!sample || covered) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); closeNow.current?.(); return; }
      const all = [...(root.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]') ?? [])];
      if (event.key !== 'Tab' || !all.length) return;
      const at = all.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey ? at <= 0 : at === all.length - 1 || at < 0) { event.preventDefault(); (event.shiftKey ? all[all.length - 1] : all[0]).focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [sample, covered]);

  const page = (
    <main ref={root} {...(sample ? { role: 'dialog', 'aria-modal': true, 'aria-label': 'How it opens', tabIndex: -1 } : {})} className={styles.day} data-testid="cardDay" data-kind={waiting ? 'waiting' : kind} data-plain={(plain && !waiting) || undefined} data-moment={moment} data-state={!card ? 'reading' : waiting ? 'waiting' : openedOnce ? 'opened' : 'ready'}
      data-sample={sample || undefined} inert={covered || undefined} style={{ '--edge': dayColor(kind), ...(hidden ? { visibility: 'hidden' } : {}) } as CSSProperties}>
      {onTable ? (
        <div className={styles.cloth} aria-hidden="true">
          <div style={{ backgroundImage: `url(${TABLE_ART}table-cloth.webp)`, backgroundColor: tableTint(CLOTHS[kind]) }} />
          <div style={{ backgroundImage: `url(${TABLE_ART}light.webp)` }} />
        </div>
      ) : (
        <>
          <div className={styles.room} aria-hidden="true">{kind === 'birthday' ? <div className={styles.bunting} /> : null}</div>
          {covered ? null : <div className={styles.ledge} aria-hidden="true" />}
        </>
      )}
      {onClose ? <button type="button" className={styles.close} onClick={onClose} aria-label="Back to the card" data-testid="cardDayClose"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button> : null}
      <div className={styles.words}>
        {letter ? (
          <>
            <h1>{cheering && words?.cheer ? words.cheer(to) : words?.title ? words.title(to) : `A ${name} for ${to || 'you'}`}</h1>
            <p>From {sender}</p>
          </>
        ) : null}
      </div>
      <div className={styles.stage}>
        {!letter ? <p role="status" className={styles.status}><Loader2 size={17} className="animate-spin" /> Opening your card…</p>
          : waiting && until ? (
            <AddressedEnvelope kind={kind} envelope={card?.envelope} from={first} to={to || 'You'} mailedOn={letter.createdAt} mark={card?.opens_day && words?.seal ? words.seal.stamp(card.opens_day) : null}
              label={`Not yet. It opens ${opensAt(until)}`} onOpen={() => setNudge((n) => n + 1)} nudge={nudge} />
          ) : (
            <DayScene kind={kind} moment={moment} onOpen={!openedOnce && moment === 'still' ? () => open() : null} from={letter.senderName} to={to} mailedOn={letter.createdAt} envelope={card?.envelope} />
          )}
      </div>
      <div className={styles.foot}>
        {letter && waiting && until ? (
          <>
            <p className={styles.line} aria-live="polite">{nudge ? 'Not yet. ' : ''}It opens {opensAt(until)} {timeLeft(left)} to go.</p>
            {reminderHref ? <a href={reminderHref} className={styles.primary} data-testid="cardDayRemind">Put it in my calendar</a> : null}
            {back && kind !== 'birthday' ? <button type="button" className={styles.secondary} onClick={onSend} data-testid="cardLinkSendBack">Send {first} one too, free</button> : null}
          </>
        ) : letter ? (
          <>
            {!openedOnce && words?.open.hint ? <p className={styles.line} style={moment === 'still' ? undefined : { visibility: 'hidden' }}>{words.open.hint}</p> : null}
            {openedOnce && back ? <button type="button" className={styles.primary} onClick={onSend} data-testid="cardLinkSendBack">{back}</button> : null}
            <button type="button" className={openedOnce && back ? styles.secondary : styles.primary} disabled={opening || moment === 'playing'} onClick={() => open()} data-testid="cardLinkGuestOpen"
              onPointerDown={rest} onPointerUp={lift} onPointerLeave={lift} onPointerCancel={lift}>
              {busy ? <Loader2 size={18} className="animate-spin" /> : null}
              {openedOnce ? 'Open it again' : words?.open.button ?? 'Open your card'}
            </button>
            {!openedOnce && (kind === 'birthday' || kind === 'moved')
              ? <button type="button" className={styles.textButton} disabled={opening || moment === 'playing'} onClick={() => open(true)} data-testid="cardLinkStraight">Just open it</button> : null}
          </>
        ) : null}
        {problem ? <div role="alert" className={styles.alert}>{problem}</div> : null}
        {letter && !sample ? (
          <div className={styles.small}>
            <p data-testid="cardLinkUnsigned">
              Its sender signed it {sender}. We haven’t checked who that is. If you don’t know them,{' '}
              <button type="button" className={styles.textButton} onClick={onReport} disabled={reporting} data-testid="cardLinkReport">report this card</button>.
            </p>
            <p>
              {openedOnce && letter.expiresAt
                ? <>You can read it here again until {new Date(letter.expiresAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}.{onKeep ? <>{' '}<button type="button" className={styles.textButton} onClick={onKeep} data-testid="cardDayKeep">Save or print it</button></> : null}</>
                : 'Opening a card here never takes a password or a code.'}
              {' '}<Link href="/start">What is Pantopus?</Link>
            </p>
          </div>
        ) : null}
      </div>
    </main>
  );
  return sample ? createPortal(page, document.body) : page;
}
