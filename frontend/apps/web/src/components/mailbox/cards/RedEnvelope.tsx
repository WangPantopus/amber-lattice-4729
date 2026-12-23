'use client';

// ============================================================
// A red envelope and the slip inside it (December 23, 2026; docs/product/red-envelope-2026-12-23). The envelope is tall, open at
// its top under a flap that a coin holds shut. The slip is the back of a card, ruled and written in the pen like every other,
// with a blessing in gold over it. How they look while one is made and put away is `redLook`, for the maker every card
// without an account is made with (GuestCardMaker); the page a reader takes one on is RedEnvelopeDay.
// ============================================================

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { CardSignature } from '@pantopus/api';
import CardBack from './CardBack';
import { TABLE_ART, tableEdge, tableTint } from './cardArt';
import { cardPen } from './cardFont';
import { PaperBack } from './CardPaper';
import { playCardSound } from './cardSounds';
import type { CardLook, Sealing } from './GuestCardMaker';
import { faceOf, redArt, sayingArt, type Blessing } from './redEnvelopes';
import { useDarkPage } from './useDarkPage';
import table from './CardTable.module.css';
import styles from './RedEnvelope.module.css';

// A name in Chinese or Korean is written as a brush would, where the device has such letters.
const NAME = `${cardPen.style.fontFamily}, 'Kaiti SC', 'Kaiti TC', STKaiti, BiauKai, GungSeo, ui-serif, Georgia, serif`;
const calm = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
const wait = (ms: number) => new Promise<void>((done) => { window.setTimeout(done, ms); });

function Part({ src, className }: { src: string; className: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" className={className} draggable={false} />;
}

/** Fetches what one envelope is made of, so it opens in one go; a slow connection holds nobody up for more than 4 seconds. */
export function preloadRed(design: string, blessing: string | null = null): Promise<unknown> {
  const { paper } = faceOf(design);
  const all = [redArt(`${design}-front`), redArt(`${design}-flap`), redArt(`${paper}-lift`), redArt(`${paper}-lining`), redArt(`${paper}-slip`), ...(blessing ? [sayingArt(blessing)] : [])];
  return Promise.race([Promise.all(all.map((src) => { const image = new Image(); image.src = src; return image.decode().catch(() => {}); })), wait(4000)]);
}

/** The slip: the blessing at its head, then what's written, on the back of a card. */
export function RedSlip({ design, blessing, children }: { design: string; blessing: Blessing | null; children: ReactNode }) {
  const { paper } = faceOf(design);
  return (
    <div className={styles.slip} data-paper={paper}>
      <div className={styles.head} style={{ backgroundImage: `url(${redArt(`${paper}-slip`)})` }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {blessing ? <img key={blessing.id} src={sayingArt(blessing.id)} alt={blessing.words} lang={blessing.lang} data-testid="redBlessing" /> : null}
      </div>
      {children}
    </div>
  );
}

/** The envelope: `open`, its flap up; `out`, its slip drawn out of it by its head. `writing`: the name is being written on it. */
export function RedPacket({ design, name = null, open = false, out = false, writing = false, slip = null, className = '' }: {
  design: string; name?: string | null; open?: boolean; out?: boolean; writing?: boolean; slip?: ReactNode; className?: string;
}) {
  const { paper } = faceOf(design);
  const to = name?.trim() ?? '';
  // A long name is written smaller, so it stays on the envelope.
  const size = Math.min(13.5, 172 / Math.max(1, [...to].length));
  return (
    <div className={`${styles.packet} ${className}`} data-paper={paper} data-open={open || undefined} data-out={out || undefined}>
      <Part src={redArt(`${paper}-lift`)} className={styles.lift} />
      <Part src={redArt(`${paper}-lining`)} className={styles.lining} />
      {slip ? <div className={styles.inside}>{slip}</div> : null}
      <Part src={redArt(`${design}-front`)} className={styles.front} />
      {to ? <span className={styles.name} data-writing={writing || undefined} style={{ fontFamily: NAME, fontSize: `${size}cqw` }}>{to}</span> : null}
      <Part src={redArt(`${design}-flap`)} className={styles.flap} />
    </div>
  );
}

/** The table it lies on: the cloth every card lies on, in this one's colour, and the light from the window. */
export function RedCloth({ tint, className }: { tint: string; className: string }) {
  return (
    <div className={className} aria-hidden="true">
      <div style={{ backgroundImage: `url(${TABLE_ART}table-cloth.webp)`, backgroundColor: tableTint(tint) }} />
      <div style={{ backgroundImage: `url(${TABLE_ART}light.webp)` }} />
    </div>
  );
}

type Written = { design: string; paper: string; year: number; table: string; blessing: Blessing | null };

/** Putting it away: the slip goes in, the flap comes down, the name is written on it; then its link is there to send. */
function PutAway({ of, sealing }: { of: Written; sealing: Sealing }) {
  const { note, fromName, toName, signature, onSeal, onClose, closeLabel, made, gone, goneWords, went, paused } = sealing;
  const [step, setStep] = useState<'out' | 'in' | 'shut' | 'named'>('out');
  const [problem, setProblem] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const sealNow = useRef(onSeal);
  sealNow.current = onSeal;
  const closeNow = useRef(onClose);
  closeNow.current = onClose;
  useDarkPage(true, tableEdge(of.table));
  useEffect(() => {
    let left = false;
    const still = calm();
    setProblem(null);
    setStep('out');
    const answer = sealNow.current();
    void (async () => {
      await Promise.all([preloadRed(of.design, of.blessing?.id ?? null), wait(still ? 0 : 420)]);
      if (left) return;
      playCardSound('card-slide');
      setStep('in');
      await wait(still ? 0 : 860);
      if (left) return;
      setStep('shut');
      await wait(still ? 0 : 520);
      if (left) return;
      playCardSound('seal');
      setStep('named');
      const result = await answer;
      if (!left && !result.ok) { setProblem(result.message ?? 'It didn’t go. Try again.'); setStep('out'); }
    })();
    return () => { left = true; };
  }, [tries, of.design, of.blessing?.id]);

  // Over the page it was written on, as a dialog: it takes the keys, and gives them back as it goes.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    root.current?.focus({ preventScroll: true });
    return () => before?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (paused) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); closeNow.current(); return; }
      const all = [...(root.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input') ?? [])];
      if (event.key !== 'Tab' || !all.length) return;
      const at = all.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey ? at <= 0 : at === all.length - 1 || at < 0) { event.preventDefault(); (event.shiftKey ? all[all.length - 1] : all[0]).focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [paused]);

  const shut = step === 'shut' || step === 'named';
  const done = step === 'named' && made;
  return (
    <div ref={root} className={`${table.stage} ${styles.away}`} role="dialog" aria-modal="true" aria-label={`Your envelope for ${toName}`} tabIndex={-1} inert={paused || undefined}
      style={{ backgroundColor: tableEdge(of.table) }} data-testid="redPutAway" data-step={step} data-done={done || undefined}>
      <RedCloth tint={of.table} className={styles.cloth} />
      <div className={styles.awayTop}>
        <button type="button" className={table.round} onClick={onClose} aria-label={closeLabel}><X aria-hidden="true" /></button>
      </div>
      <p className={styles.awayWords} aria-live="polite">{done ? goneWords : ''}</p>
      <div className={styles.awayStage}>
        <RedPacket design={of.design} name={step === 'named' ? toName : null} writing open={!shut} out={step === 'out'} className={went ? styles.went : ''}
          slip={<RedSlip design={of.design} blessing={of.blessing}><PaperBack paper={of.paper} fromName={fromName} year={of.year} note={note} signature={signature} /></RedSlip>} />
      </div>
      <div className={styles.awayFoot}>
        {done ? <div className={table.gone}>{gone}</div> : problem ? (
          <div className={table.gone}>
            <p role="alert">{problem}</p>
            <div data-row><button type="button" data-strong onClick={() => setTries((n) => n + 1)} data-testid="redTryAgain">Try again</button><button type="button" onClick={onClose}>Back to writing</button></div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** How the maker shows a red envelope: standing open with its slip drawn out, then the slip to write on, then putting it away. */
export function redLook(of: Written): CardLook {
  return {
    className: styles.lying,
    words: { begin: 'Write inside', seal: 'Close it', back: 'Back to the envelope', another: 'The same for someone else', note: 'What you write inside' },
    lying: ({ writing, start, box, fromName, toName, signature }: { writing: boolean; start: () => void; box: ReactNode; fromName: string; toName: string; signature: CardSignature | null }) => (
      <>
        <button type="button" className={styles.standing} onClick={start} tabIndex={writing ? -1 : 0} aria-hidden={writing || undefined} aria-label={`Write inside this envelope${of.blessing ? `, under “${of.blessing.words}”` : ''}`} data-testid="guestCardFront" data-lands>
          <RedPacket design={of.design} name={toName} open out slip={<RedSlip design={of.design} blessing={of.blessing}><PaperBack paper={of.paper} fromName={fromName} year={of.year} note="" /></RedSlip>} />
        </button>
        {/* Always here, only unseen: a phone brings its keyboard up for a box that is there as it's asked for. */}
        <div className={styles.sheet} aria-hidden={!writing || undefined}>
          <RedSlip design={of.design} blessing={of.blessing}>
            <CardBack paper={of.paper} fromName={fromName} year={of.year} signature={signature}>{box}</CardBack>
          </RedSlip>
        </div>
      </>
    ),
    sealing: (sealing) => <PutAway of={of} sealing={sealing} />,
  };
}

/** What the slip says and how it's said, under it, for someone who can't read it. */
export function RedMeaning({ blessing, style }: { blessing: Blessing | null; style?: CSSProperties }) {
  if (!blessing?.means) return null;
  return (
    <p className={styles.meaning} style={style} data-testid="redMeaning">
      <b>{blessing.means}</b>
      {blessing.said ? <span>{blessing.said.map(({ name, text }) => (name ? `${name}: ${text}` : text)).join(' · ')}</span> : null}
    </p>
  );
}
