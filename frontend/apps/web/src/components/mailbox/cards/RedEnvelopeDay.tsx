'use client';

// ============================================================
// The page a red envelope's link opens (December 23, 2026; docs/product/red-envelope-2026-12-23). It is taken with both hands, as
// one is given: two thumbs, or one tap. Before New Year's morning it then lies under the pillow, and the page says when; that
// morning it's opened, by its reader alone: nobody is told. Until then the server sends nothing of what's inside. The same page
// for everyone, signed in or not: it is read here and isn't saved to a mailbox. `sample`: the same story from evening to
// morning, on the page one is made on.
// ============================================================

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { Hand, Loader2 } from 'lucide-react';
import type { CardSignature, EscrowedMailView } from '@pantopus/api';
import { firstNameOf, longDay, looseName } from './cardArt';
import { CardStripContext } from './cardKind';
import { cardOpensHour, dayColor } from './cardOccasions';
import { PaperBack } from './CardPaper';
import { playCardSound, preloadCardSounds } from './cardSounds';
import { some, timeLeft, useStale, useTimeLeft } from './dayClock';
import { preloadRed, RedCloth, RedMeaning, RedPacket, RedSlip } from './RedEnvelope';
import { blessingOf, faceOf, moonAge, moonPath, redArt, wishOf } from './redEnvelopes';
import { useDarkPage } from './useDarkPage';
import day from './CardDay.module.css';
import styles from './RedEnvelopeDay.module.css';

type Letter = EscrowedMailView['mail'];
/** What is in it, once it can be read. */
export type OpenedRed = { note: string; fromName: string; signature?: CardSignature | null; blessing: string | null; paper: string; year: number; strip: string | null };
type Act = 'idle' | 'taking' | 'opening' | 'rising' | 'open';
const TABLE = '#5e3330';

const calm = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
/** A tap you can feel, where the browser allows it. */
const tick = (ms = 10) => { try { navigator.vibrate?.(ms); } catch { /* None here. */ } };
// Taken already, on this device: coming back finds it under the pillow.
const TAKEN = 'pantopus.redEnvelope.taken.';
const wasTaken = (id: string) => { try { return window.localStorage.getItem(TAKEN + id) === '1'; } catch { return false; } };
const rememberTaken = (id: string) => { try { window.localStorage.setItem(TAKEN + id, '1'); } catch { /* It is taken again next time. */ } };

/** Two circles to press at once, a thumb on each; a keyboard, a mouse or one hand has the button under them. */
function BothHands({ onTaken, busy, onGrip }: { onTaken: () => void; busy: boolean; onGrip: (sides: { left: boolean; right: boolean }) => void }) {
  const [held, setHeld] = useState({ left: false, right: false });
  const timer = useRef(0);
  const now = useRef(onTaken);
  now.current = onTaken;
  const grip = useRef(onGrip);
  grip.current = onGrip;
  useEffect(() => {
    grip.current(held);
    window.clearTimeout(timer.current);
    // Both, and for a moment: a thumb brushing past the other isn't taking it.
    if (held.left && held.right) timer.current = window.setTimeout(() => { tick(18); now.current(); }, 260);
    return () => window.clearTimeout(timer.current);
  }, [held]);
  const side = (which: 'left' | 'right') => (
    <button type="button" tabIndex={-1} aria-hidden="true" className={styles.hand} data-side={which} data-held={held[which] || undefined} data-wanted={(held.left !== held.right && !held[which]) || undefined} disabled={busy} data-testid={`redHand.${which}`}
      onPointerDown={(event) => { event.currentTarget.setPointerCapture?.(event.pointerId); tick(); setHeld((was) => ({ ...was, [which]: true })); }}
      onPointerUp={() => setHeld((was) => ({ ...was, [which]: false }))} onPointerCancel={() => setHeld((was) => ({ ...was, [which]: false }))} onContextMenu={(event) => event.preventDefault()}>
      <Hand aria-hidden="true" />
    </button>
  );
  return <>{side('left')}{side('right')}</>;
}

/** The room it waits in: a window with tonight's moon, a bed, and the envelope's edge under the pillow. */
function Bedroom({ design, age, morning, nudge }: { design: string; age: number; morning: boolean; nudge: number }) {
  const moon = moonPath(age, 15);
  return (
    <div className={styles.room} data-morning={morning || undefined} aria-hidden="true">
      <svg viewBox="0 2 390 436" className={styles.bedroom}>
        <defs>
          <linearGradient id="redDawn" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#8fc4e6" /><stop offset=".62" stopColor="#ffe2ad" /><stop offset="1" stopColor="#ffbf7d" /></linearGradient>
          <clipPath id="redPane"><rect x="140" y="26" width="110" height="136" /></clipPath>
        </defs>
        <g>
          <rect x="132" y="18" width="126" height="152" rx="5" className={styles.frame} />
          <rect x="140" y="26" width="110" height="136" fill="#1c2a66" />
          <g clipPath="url(#redPane)">
            <g className={styles.stars}><circle cx="158" cy="52" r="1.5" /><circle cx="176" cy="104" r="1.2" /><circle cx="234" cy="122" r="1.5" /><circle cx="154" cy="138" r="1.1" /><circle cx="216" cy="44" r="1.1" /><circle cx="206" cy="38" r="1" /><circle cx="184" cy="68" r="1" /><circle cx="206" cy="142" r="1.3" /></g>
            <g transform="translate(222 68)"><circle r="15" fill="#f7e6b4" opacity=".07" />{moon ? <path d={moon} fill="#f7e6b4" /> : null}</g>
            <g className={styles.dawn}><rect x="140" y="26" width="110" height="136" fill="url(#redDawn)" /><circle cx="195" cy="150" r="24" fill="#fff3c4" /><path d="M140 150C164 134 186 144 206 140C226 136 240 142 250 138V162H140Z" fill="#6f9a72" /></g>
          </g>
          <path d="M195 26V162M140 94H250" className={styles.bars} />
          <rect x="124" y="166" width="142" height="9" rx="3" className={styles.frame} />
          {/* A mandarin on the sill. */}
          <g transform="translate(240 157)"><circle r="8.6" fill="#ee8a24" /><path d="M.8-8.6A8.6 8.6 0 0 1 .8 8.6A13 13 0 0 0 .8-8.6Z" fill="#cf6a14" /><path d="M0-7.4C2-12 7-12.6 9.6-11C7.6-7.6 3.6-6.4 0-7.4Z" fill="#54935a" /></g>
        </g>
        <path d="M-900 262Q195 214 1290 262V700H-900Z" className={styles.headboard} />
        <path d="M-900 330H1290V700H-900Z" className={styles.sheet} />
        <path d="M-900 330Q195 296 1290 330V356H-900Z" className={styles.fold} />
        <g className={styles.under} key={nudge} data-nudge={nudge ? '' : undefined}><image href={redArt(design)} x="148" y="268" width="92" height="171" transform="rotate(-5 194 354)" preserveAspectRatio="xMidYMid meet" /></g>
        <g className={styles.pillow}>
          <path d="M40 320C38 270 72 256 195 256C318 256 352 270 350 320C356 374 330 386 195 386C60 386 34 374 40 320Z" className={styles.pillowSide} />
          <path d="M40 318C38 270 72 256 195 256C318 256 352 270 350 318C322 342 258 350 195 350C132 350 68 342 40 318Z" className={styles.pillowTop} />
          <path d="M62 366Q124 378 195 378T328 366" fill="none" className={styles.seam} />
        </g>
        {/* A toy goat, for its year. */}
        <g transform="translate(308 262)"><ellipse cx="20" cy="62" rx="26" ry="5" fill="#000" opacity=".16" /><path d="M2 40C2 22 14 16 24 18C40 20 44 34 42 48C41 58 34 62 22 62C8 62 2 54 2 40Z" fill="#fff8ea" /><circle cx="16" cy="14" r="13" fill="#fff8ea" /><path d="M7 3C4-6-3-8-7-5C-4-3 0 1 3 8ZM22 3C25-6 32-8 36-5C33-3 29 1 26 8Z" fill="#7d5531" /><path d="M3 13C-4 11-8 15-7 19C-3 21 2 19 5 17ZM28 13C35 11 39 15 38 19C34 21 29 19 27 17Z" fill="#f1e2c8" /><circle cx="11" cy="13" r="1.7" fill="#33241c" /><circle cx="21" cy="13" r="1.7" fill="#33241c" /><path d="M13 19Q16 21.6 19 19" stroke="#b86a5a" strokeWidth="1.5" fill="none" strokeLinecap="round" /><path d="M4 25Q16 32 28 25L29 31Q16 38 4 31Z" fill="#c8232d" /><path d="M10 60V52M34 60V52" stroke="#e8d8bb" strokeWidth="5" strokeLinecap="round" /></g>
        <path d="M-900 448Q-300 414 60 430T390 418Q800 398 1290 430V2400H-900Z" className={styles.hem} />
        <path d="M-900 460Q-300 426 60 442T390 430Q800 410 1290 442V2400H-900Z" className={styles.blanket} />
      </svg>
    </div>
  );
}

/** Gold leaf and plum petals, for a moment as it opens. */
const FALL = Array.from({ length: 22 }, (_, i) => ({ left: (i * 37 + 11) % 100, wait: ((i * 13) % 17) / 10, turn: (i * 53) % 360, size: 0.45 + ((i * 7) % 5) / 9, petal: i % 3 === 0 }));

export default function RedEnvelopeDay({ sample = null, letter, opened = null, readAt = 0, reminderHref, opening = false, openedOnce = false, problem = null, reporting = false, onOpen, onReport, onSend, onStale, onKeep, onClose, onWrite }: {
  /** What a sample has in it, and the day it opens. */
  sample?: { note: string; blessing: string; day: string; paper: string; year: number; strip: string } | null;
  /** What the server says of it; null while it's being read. */
  letter: Letter | null;
  /** What is in it, once it's been asked for; null while it's shut. */
  opened?: OpenedRed | null;
  readAt?: number;
  reminderHref?: string;
  opening?: boolean;
  openedOnce?: boolean;
  problem?: string | null;
  reporting?: boolean;
  onOpen?: () => void;
  onReport?: () => void;
  /** Thanks its sender with a card; absent when none can be sent. */
  onSend?: () => void;
  onStale?: () => void;
  /** Saves or prints it, once it's open. */
  onKeep?: () => void;
  /** Puts it back, or closes the sample. */
  onClose?: () => void;
  /** A sample: begins their own. */
  onWrite?: () => void;
}) {
  const card = letter?.card ?? null;
  const id = letter?.id ?? '';
  const design = card?.face ?? 'lunar-goat';
  const { newYear } = faceOf(design);
  const until = card?.sealed ? card.sealed_until ?? null : null;
  const drift = card?.now && readAt ? Date.parse(card.now) - readAt : 0;
  const left = useTimeLeft(until, drift);
  // A sample waits for its morning until it's told that has come.
  const [morningCame, setMorningCame] = useState(false);
  const waiting = sample ? !morningCame : left !== null && left > 0;
  useStale(!sample && waiting, readAt, until, drift, onStale);

  const before = useMemo(() => Boolean(id) && wasTaken(id), [id]);
  const [took, setTook] = useState(false);
  const taken = took || before;
  const [act, setAct] = useState<Act>('idle');
  const [inside, setInside] = useState<OpenedRed | null>(null);
  const shown = sample ? inside : opened;
  const [grip, setGrip] = useState({ left: false, right: false });
  const [nudge, setNudge] = useState(0);
  const timers = useRef<number[]>([]);
  const later = useCallback((then: () => void, ms: number) => { timers.current.push(window.setTimeout(then, calm() ? 0 : ms)); }, []);
  useEffect(() => { const all = timers.current; return () => all.forEach((timer) => window.clearTimeout(timer)); }, []);
  const waitingNow = useRef(waiting);
  waitingNow.current = waiting;

  useEffect(() => { if (letter) { void preloadRed(design, sample?.blessing ?? null); preloadCardSounds(); } }, [letter, design, sample?.blessing]);
  useEffect(() => { if (opened?.blessing) void preloadRed(design, opened.blessing); }, [opened, design]);

  const open = () => {
    if (act === 'opening' || act === 'rising') return;
    setAct('opening');
    if (sample) setInside({ note: sample.note, fromName: letter?.senderName ?? '', blessing: sample.blessing, paper: sample.paper, year: sample.year, strip: sample.strip });
    else onOpen?.();
  };
  const take = () => {
    if (act !== 'idle' || !card) return;
    setAct('taking');
    later(() => {
      if (!waitingNow.current) { open(); return; }
      if (id) rememberTaken(id);
      playCardSound('card-down');
      setTook(true);
      setAct('idle');
    }, 760);
  };
  // The flap is up by the time what's in it is here; then the slip comes out, and lies open.
  useEffect(() => {
    if (act !== 'opening' || !shown) return undefined;
    const up = window.setTimeout(() => { playCardSound('card-slide'); setAct('rising'); }, calm() ? 0 : 620);
    return () => window.clearTimeout(up);
  }, [act, shown]);
  useEffect(() => {
    if (act !== 'rising') return undefined;
    const out = window.setTimeout(() => setAct('open'), calm() ? 0 : 1050);
    return () => window.clearTimeout(out);
  }, [act]);
  // It didn't open, or it was put back.
  useEffect(() => { if (problem) setAct('idle'); }, [problem]);
  useEffect(() => { if (act === 'open' && !shown) setAct('idle'); }, [act, shown]);

  const done = openedOnce && act === 'idle';
  const scene = act === 'open' ? 'open' : act === 'opening' || act === 'rising' ? 'opening' : done ? 'after' : waiting ? (taken ? 'pillow' : 'take') : taken ? 'morning' : 'take';
  // From the pillow it is opened in the room; otherwise on the table.
  const room = scene === 'pillow' || scene === 'morning' || (scene === 'opening' && taken && !done);
  useDarkPage(true, room ? (scene === 'pillow' ? '#151c44' : '#f2c08c') : dayColor('lunar_new_year'));

  const sender = looseName(letter?.senderName);
  const first = looseName(firstNameOf(letter?.senderName));
  const to = card?.to_name?.trim() || null;
  const now = Date.now() + drift;
  const opensOn = sample?.day ?? card?.opens_day ?? null;
  const nights = opensOn ? Math.round((new Date(`${opensOn}T00:00:00`).getTime() - new Date(new Date(now).toDateString()).getTime()) / 86_400_000) : 0;
  // A sample's night is the one before; a real one's is tonight.
  const age = moonAge(sample && opensOn ? new Date(`${opensOn}T00:00:00`).getTime() - 5 * 86_400_000 : now);
  const evening = new Date(now).getHours() >= 19 || new Date(now).getHours() < 5;
  const name = card?.name ?? 'red envelope';
  const blessing = blessingOf(shown?.blessing);
  const thanks = onSend ? `Thank ${first}` : null;

  // The sample lies over the page it's on, as a dialog does: it takes the keys, and gives them back as it goes.
  const root = useRef<HTMLElement>(null);
  const closeNow = useRef(onClose);
  closeNow.current = onClose;
  const isSample = sample !== null;
  useEffect(() => {
    if (!isSample) return undefined;
    const was = document.activeElement as HTMLElement | null;
    root.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); closeNow.current?.(); return; }
      const all = [...(root.current?.querySelectorAll<HTMLElement>('button:not(:disabled):not([aria-hidden]), a[href]') ?? [])];
      if (event.key !== 'Tab' || !all.length) return;
      const at = all.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey ? at <= 0 : at === all.length - 1 || at < 0) { event.preventDefault(); (event.shiftKey ? all[all.length - 1] : all[0]).focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); was?.focus({ preventScroll: true }); };
  }, [isSample]);
  // Lying open it may be longer than the screen: from its head.
  useEffect(() => { if (scene === 'open') (isSample ? root.current : window)?.scrollTo({ top: 0 }); }, [scene, isSample]);

  const page = (
    <main ref={root} {...(isSample ? { role: 'dialog', 'aria-modal': true, 'aria-label': 'How it opens', tabIndex: -1 } : {})} className={`${day.day} ${styles.red}`} data-sample={isSample || undefined} data-testid="redEnvelopeDay"
      data-scene={letter ? scene : 'reading'} data-act={act} data-room={room || undefined} style={{ '--edge': room ? '#151c44' : dayColor('lunar_new_year') } as CSSProperties}>
      <RedCloth tint={TABLE} className={styles.cloth} />
      <div className={styles.walls} aria-hidden="true" data-morning={scene !== 'pillow' || undefined} />
      {room ? <div className={styles.ledge} aria-hidden="true" data-morning={scene !== 'pillow' || undefined} /> : null}
      {scene === 'open' ? (
        <div className={styles.fall} aria-hidden="true">{FALL.map((bit, i) => <i key={i} data-petal={bit.petal || undefined} style={{ left: `${bit.left}%`, animationDelay: `${bit.wait}s`, '--turn': `${bit.turn}deg`, '--s': `${bit.size}rem` } as CSSProperties} />)}</div>
      ) : null}
      {isSample ? <button type="button" className={day.close} onClick={onClose} aria-label="Back to the envelope" data-testid="cardDayClose"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button> : null}

      {scene === 'open' && shown ? (
        <div className={styles.lies}>
          <h1 className="sr-only">{`From ${looseName(shown.fromName)}`}</h1>
          <div className={styles.slip}>
            <CardStripContext.Provider value={shown.strip}>
              <RedSlip design={design} blessing={blessing}><PaperBack paper={shown.paper} fromName={shown.fromName} year={shown.year} note={shown.note} signature={shown.signature ?? null} /></RedSlip>
            </CardStripContext.Provider>
          </div>
        </div>
      ) : (
        <>
          <div className={`${day.words} ${styles.words}`}>
            {letter ? (
              <>
                <h1>{scene === 'pillow' ? 'Under your pillow,' : room ? `${wishOf(newYear)}${to ? `, ${to}` : ''}!` : `A ${name} for ${to ?? 'you'}`}</h1>
                <p>{scene === 'pillow' ? 'until New Year’s morning.' : `From ${sender}`}</p>
              </>
            ) : null}
          </div>
          <div className={`${day.stage} ${styles.stage}`}>
            {!letter ? <p role="status" className={day.status}><Loader2 size={17} className="animate-spin" /> One moment…</p> : (
              <>
                <Bedroom design={design} age={age} morning={scene !== 'pillow'} nudge={nudge} />
                <div className={styles.hold} data-left={grip.left || undefined} data-right={grip.right || undefined}>
                  <RedPacket design={design} name={to} open={act === 'opening' || act === 'rising'} out={act === 'rising'}
                    slip={act === 'opening' || act === 'rising' ? <CardStripContext.Provider value={shown?.strip ?? ''}><RedSlip design={design} blessing={blessing}><PaperBack paper={shown?.paper ?? '#fbf4e4'} fromName="" year={shown?.year ?? 0} note="" /></RedSlip></CardStripContext.Provider> : null} />
                </div>
                {scene === 'take' ? <BothHands onTaken={take} busy={act !== 'idle'} onGrip={setGrip} /> : null}
                {scene === 'pillow' ? <button type="button" className={styles.peek} onClick={() => { tick(); setNudge((n) => n + 1); }} aria-label="Look under the pillow" data-testid="redPeek" /> : null}
              </>
            )}
          </div>
        </>
      )}

      <div className={`${day.foot} ${styles.foot}`}>
        {scene === 'open' && shown ? (
          <>
            <RedMeaning blessing={blessing} />
            {onWrite ? <button type="button" className={day.primary} onClick={onWrite} data-testid="redWrite">Write inside yours</button> : null}
            {thanks ? <button type="button" className={day.primary} onClick={onSend} data-testid="cardLinkSendBack">{thanks}</button> : null}
            {onKeep ? <button type="button" className={thanks ? day.secondary : day.primary} onClick={onKeep} data-testid="cardDayKeep">Save or print it</button> : null}
            {isSample ? null : <button type="button" className={day.textButton} onClick={onClose} data-testid="redPutBack">Put it back</button>}
          </>
        ) : scene === 'take' && letter ? (
          <>
            <p className={day.line}>Take it with both hands.</p>
            <p className={`${styles.hint} ${styles.byTouch}`}>Press both circles at once.</p>
            <button type="button" className={`${day.textButton} ${styles.byTouch}`} disabled={act !== 'idle'} onClick={take} data-testid="redTakeTap">Or tap here</button>
            <button type="button" className={`${day.primary} ${styles.byMouse}`} disabled={act !== 'idle'} onClick={take} data-testid="cardLinkGuestOpen">Take it</button>
          </>
        ) : scene === 'pillow' ? (
          <>
            <p className={day.line} aria-live="polite">
              {nudge ? 'Not yet. ' : ''}{opensOn ? `It opens ${longDay(opensOn).replace(/ (\d+)$/, '\u00a0$1')}, at ${cardOpensHour('lunar_new_year')}\u00a0a.m. ` : ''}{isSample ? '' : nights > 1 ? `${some(nights, 'night')} to go.` : nights === 1 ? 'One more night.' : left ? `${timeLeft(left)} to go.` : ''}
            </p>
            <p className={styles.hint}>
              {/* In front of the giver it stays shut: so in Chinese and Vietnamese families; of Korean ones nobody could tell us. */}
              {newYear === 'seollal' ? `It’s from ${first}. ` : `You don’t open it in front of ${first}. `}{nights < 15 || isSample ? 'When the moon is gone, it’s New Year. ' : ''}{evening && !isSample ? `Good night${to ? `, ${to}` : ''}.` : ''}
            </p>
            {isSample ? <button type="button" className={day.primary} onClick={() => setMorningCame(true)} data-testid="redMorning">Skip to that morning</button>
              : reminderHref ? <a href={reminderHref} className={day.primary} data-testid="cardDayRemind">Remind me that morning</a> : null}
          </>
        ) : scene === 'morning' ? (
          <button type="button" className={day.primary} onClick={open} data-testid="cardLinkGuestOpen">Open it</button>
        ) : scene === 'opening' ? (
          <p className={day.line} role="status">{opening && !shown ? 'Opening it…' : ''}&nbsp;</p>
        ) : scene === 'after' ? (
          <>
            {thanks ? <button type="button" className={day.primary} onClick={onSend} data-testid="cardLinkSendBack">{thanks}</button> : null}
            <button type="button" className={thanks ? day.secondary : day.primary} onClick={open} data-testid="cardLinkGuestOpen">Open it again</button>
          </>
        ) : null}
        {problem ? <div role="alert" className={day.alert}>{problem}</div> : null}
        {letter && !isSample ? (
          <div className={day.small}>
            <p data-testid="cardLinkUnsigned">
              Its sender signed it {sender}. We haven’t checked who that is. If you don’t know them,{' '}
              <button type="button" className={day.textButton} onClick={onReport} disabled={reporting} data-testid="cardLinkReport">report this card</button>.
            </p>
            <p>
              {(openedOnce || scene === 'open') && letter.expiresAt
                ? <>You can read it here again until {new Date(letter.expiresAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}.{onKeep && scene === 'after' ? <>{' '}<button type="button" className={day.textButton} onClick={onKeep} data-testid="cardDayKeep">Save or print it</button></> : null}</>
                : 'Opening one here never takes a password or a code.'}
              {' '}<Link href="/start">What is Pantopus?</Link>
            </p>
          </div>
        ) : null}
      </div>
    </main>
  );
  return isSample ? createPortal(page, document.body) : page;
}
