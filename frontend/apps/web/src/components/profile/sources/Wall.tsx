/* eslint-disable @next/next/no-img-element */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import type { ProfileInk, ProfileRings, ProfileWallBlock, ProfileWallFrame } from '@pantopus/api';
import { howText, inkOf, type Target } from './ink';
import { PRINT_SIZE, ringsPrintShapes, type RingShape } from './rings';
import styles from './wall.module.css';

/*
 * "On Maria's wall" (2026-12-23): what a person has made and what people wrote about them, hung at the front of their
 * page. The server hangs it from what this viewer may see anyway; this file draws the frames. A picture keeps its own
 * shape, so nothing is cropped to fit a pattern; one that doesn't load takes its frame down with it.
 */

const LIGHTS: Record<string, string> = { dawn: styles.dawn, day: styles.day, evening: styles.evening, night: styles.night };
const GLYPHS: Record<ProfileInk, string> = { seen: styles.glyphSeen, signed: styles.glyphSigned, said: styles.glyphSaid };
// Ink on paper: the rings' light colours in both themes.
const PAPER: Record<string, string> = { home: '#15803d', work: '#7c3aed', others: '#0369a1', guide: '#e8e2d4' };

/** A picture's box from its own proportions (3:4 to 8:5): every one covers about the same wall, the first a little more. */
export function pictureBox(ratio: number, first: boolean): { width: number; height: number } {
  const shape = Math.min(1.6, Math.max(0.75, Number.isFinite(ratio) && ratio > 0 ? ratio : 4 / 3));
  const area = first ? 26500 : 22000;
  const height = Math.min(162, Math.sqrt(area / shape));
  return { width: Math.round(height * shape), height: Math.round(height) };
}

const people = (who: ProfileWallFrame['who']): string => [who?.name, who?.did].filter(Boolean).join(', ');

/** What a screen reader says for a frame: its title and year, a letter's words, then how we know. */
export function spokenFrame(frame: ProfileWallFrame): string {
  const words = frame.kind === 'letter' ? [`“${frame.text}”`, people(frame.who)]
    : [[frame.title, frame.when].filter(Boolean).join(', '), frame.kind === 'certificate' ? frame.text : null];
  return [...words, howText(inkOf(frame.ink), frame.how)].filter(Boolean).join('. ');
}

/** The two wires from the rail to the frame's upper corners. */
function Wire() {
  return (
    <svg aria-hidden="true" className={styles.wire} viewBox="0 0 100 100" preserveAspectRatio="none">
      <path d="M50 0L20 60M50 0L80 60" stroke="currentColor" strokeWidth="0.8" vectorEffect="non-scaling-stroke" fill="none" />
    </svg>
  );
}

function RingsPrint({ rings, words }: { rings: ProfileRings; words: string | null }) {
  const paint = (value?: string) => (value ? PAPER[value] ?? value : 'none');
  return (
    <span className={styles.rings}>
      <svg aria-hidden="true" viewBox={`0 0 ${PRINT_SIZE} ${PRINT_SIZE}`}>
        {ringsPrintShapes(rings).map((s: RingShape, i) => (s.type === 'circle'
          ? <circle key={i} cx={s.cx} cy={s.cy} r={s.r} fill="none" stroke={paint(s.stroke)} strokeWidth={s.strokeWidth} />
          : s.type === 'path'
            ? <path key={i} d={s.d} fill="none" stroke={paint(s.stroke)} strokeWidth={s.strokeWidth} strokeLinecap={s.cap} strokeDasharray={s.dash} />
            : null))}
      </svg>
      {words ? <span>{words}</span> : null}
    </span>
  );
}

/** The Pantopus check, pressed into a certificate we verified. */
function Seal() {
  return (
    <svg aria-hidden="true" className={styles.seal} viewBox="0 0 28 28">
      <circle cx="14" cy="14" r="13" fill="#0369a1" />
      <circle cx="14" cy="14" r="10.4" fill="none" stroke="#fff" strokeWidth="0.9" strokeDasharray="1.4 1.6" />
      <path d="M9.2 14.4l3.2 3.2 6.4-6.8" fill="none" stroke="#fff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Hanging({ frame, first, rings, onGone }: { frame: ProfileWallFrame; first: boolean; rings: ProfileRings; onGone: () => void }) {
  const ink = inkOf(frame.ink);
  const [ratio, setRatio] = useState(4 / 3);
  // The picture may have loaded before React took the page over: its shape is read then too.
  const image = useCallback((node: HTMLImageElement | null) => {
    if (node?.complete && node.naturalWidth > 0) setRatio(node.naturalWidth / node.naturalHeight);
  }, []);
  let inside: ReactNode;
  if (frame.kind === 'letter') {
    inside = (
      <span className={`${styles.letter} ${(frame.text || '').length > 80 ? styles.long : ''}`}>
        <span className={styles.words}>“{frame.text}”</span>
        <span className={styles.by}>
          {frame.who?.portrait_url ? <img src={frame.who.portrait_url} alt="" referrerPolicy="no-referrer" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none'; }} /> : null}
          <span>{people(frame.who)}</span>
        </span>
      </span>
    );
  } else if (frame.kind === 'certificate') {
    inside = (
      <span className={styles.certificate}>
        <span className={styles.kicker}>Certificate</span>
        <span className={styles.name}>{frame.title}</span>
        {frame.text ? <span className={styles.until}>{frame.text}</span> : null}
        {ink === 'signed' ? <Seal /> : null}
      </span>
    );
  } else if (frame.kind === 'rings') {
    inside = <RingsPrint rings={rings} words={frame.text} />;
  } else {
    const box = pictureBox(ratio, first);
    const picture = (
      <span className={styles.picture} style={box}>
        <img
          ref={image}
          src={frame.picture_url!}
          alt=""
          referrerPolicy="no-referrer"
          loading={first ? 'eager' : 'lazy'}
          decoding="async"
          onLoad={(e) => { const { naturalWidth: w, naturalHeight: h } = e.currentTarget; if (w && h) setRatio(w / h); }}
          onError={onGone}
        />
      </span>
    );
    inside = ink === 'said' ? picture : <span className={styles.mat} style={{ display: 'block' }}>{picture}</span>;
  }
  return (
    <>
      {ink === 'said' ? null : <Wire />}
      <span aria-hidden="true" className={styles.pool} />
      <span className={`${styles.frame} ${ink === 'said' ? styles.pinned : ink === 'signed' ? styles.signed : styles.seen}`}>
        {ink === 'said' ? <span aria-hidden="true" className={styles.pin} /> : <span aria-hidden="true" className={styles.lamp} />}
        {inside}
      </span>
    </>
  );
}

function Opens({ target, label, children }: { target: Target | null; label: string; children: ReactNode }) {
  // The frame's own words are for the eye; a screen reader gets them once, in order, from the label.
  const inside = <span aria-hidden="true" className="contents">{children}</span>;
  if (!target) return <div role="img" aria-label={label} className={styles.open}>{inside}</div>;
  if ('onClick' in target) return <button type="button" onClick={target.onClick} aria-label={label} className={styles.open}>{inside}</button>;
  return <Link href={target.href} aria-label={label} className={styles.open}>{inside}</Link>;
}

const smooth = (): ScrollBehavior => (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

export default function Wall({ block, rings, target, onAdd, className = '' }: {
  block: ProfileWallBlock;
  rings: ProfileRings;
  target: (link: ProfileWallFrame['link']) => Target | null;
  /** The owner, not previewing: the empty place opens "Add a piece". */
  onAdd: (() => void) | null;
  className?: string;
}) {
  // Pictures that didn't load, until the page is read again.
  const [gone, setGone] = useState<string[]>([]);
  useEffect(() => { setGone((list) => (list.length ? [] : list)); }, [block]);
  const walk = useRef<HTMLUListElement>(null);
  const [ends, setEnds] = useState({ start: true, end: true });
  const frames = (block.frames || []).filter((f) => f?.id && f.title && !gone.includes(f.id)
    && (f.kind === 'picture' ? /^https?:\/\//i.test(f.picture_url || '') : f.kind === 'letter' ? Boolean(f.text?.trim()) : ['certificate', 'rings'].includes(f.kind)));
  const add = onAdd && block.add?.text ? block.add.text : null;

  // The arrow buttons know which way there is more wall.
  const look = useCallback(() => {
    const node = walk.current;
    if (!node) return;
    const start = node.scrollLeft < 8;
    const end = node.scrollLeft + node.clientWidth > node.scrollWidth - 8;
    setEnds((was) => (was.start === start && was.end === end ? was : { start, end }));
  }, []);
  useEffect(() => {
    look();
    const node = walk.current;
    if (!node || typeof ResizeObserver !== 'function') return;
    const watch = new ResizeObserver(look);
    watch.observe(node);
    return () => watch.disconnect();
  }, [look, frames.length]);
  const step = (way: 1 | -1) => walk.current?.scrollBy({ left: way * walk.current.clientWidth * 0.72, behavior: smooth() });

  // A picture hung from the empty place comes into view: its owner was past the last frame. Any other change (one that
  // fills the place of a picture taken down, one added on their phone) leaves the wall and the page where they are.
  const pictures = frames.filter((f) => f.kind === 'picture').map((f) => f.id).join(' ');
  const hung = useRef<string[] | null>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (!add) return;
    const was = hung.current;
    const now = pictures.split(' ').filter(Boolean);
    hung.current = now;
    const fresh = was ? now.find((id) => !was.includes(id)) : undefined;
    if (!was || !fresh || !asked.current || (fresh === now[now.length - 1] && was.some((id) => !now.includes(id)))) return;
    asked.current = false;
    [...(walk.current?.children ?? [])].find((spot) => (spot as HTMLElement).dataset.frame === fresh)
      ?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: smooth() });
  }, [add, pictures]);

  // The rings alone would only repeat the header (as when every picture failed to load).
  if (!add && !frames.some((f) => f.kind !== 'rings')) return null;
  const more = block.more?.text ? target(block.more.link) : null;
  const title = block.title || 'On the wall';
  return (
    <section aria-label={title} className={`${styles.wall} ${LIGHTS[block.light] ?? styles.day} ${className}`}>
      <div className={styles.top}>
        <h2 className={styles.title}>{title}</h2>
        <span className="flex items-center gap-2">
          {more && 'onClick' in more ? <button type="button" onClick={more.onClick} className={styles.more}>{block.more!.text}</button> : null}
          {ends.start && ends.end ? null : (
            <span className="hidden lg:flex items-center gap-1">
              <button type="button" className={styles.step} disabled={ends.start} onClick={() => step(-1)} aria-label="Back along the wall"><ChevronLeft aria-hidden="true" className="w-[1.125rem] h-[1.125rem]" /></button>
              <button type="button" className={styles.step} disabled={ends.end} onClick={() => step(1)} aria-label="Further along the wall"><ChevronRight aria-hidden="true" className="w-[1.125rem] h-[1.125rem]" /></button>
            </span>
          )}
        </span>
      </div>
      <div aria-hidden="true" className={styles.rail} />
      <ul ref={walk} onScroll={look} className={styles.walk}>
        {frames.map((frame, i) => {
          const ink = inkOf(frame.ink);
          return (
            <li key={frame.id} data-frame={frame.id} className={styles.spot} style={{ '--i': i, '--tilt': i % 2 ? '1deg' : '-1.1deg' } as CSSProperties}>
              <Opens target={target(frame.link)} label={spokenFrame(frame)}>
                <span className={styles.hang}>
                  <Hanging frame={frame} first={i === 0} rings={rings} onGone={() => setGone((list) => [...list, frame.id])} />
                </span>
                <span className={styles.label}>
                  <span className={styles.what}><span>{frame.title}{frame.when ? <i>, {frame.when}</i> : null}</span></span>
                  <span className={styles.how}><span className={`${styles.glyph} ${GLYPHS[ink]}`} /><span>{howText(ink, frame.how)}</span></span>
                </span>
              </Opens>
            </li>
          );
        })}
        {add ? (
          <li className={styles.spot} style={{ '--i': frames.length } as CSSProperties}>
            <span className={styles.hang}>
              <button type="button" onClick={() => { asked.current = true; onAdd!(); }} className={styles.ghost}>
                <Plus aria-hidden="true" className="w-6 h-6" strokeWidth={1.5} />
                {add}
              </button>
            </span>
          </li>
        ) : null}
        {add && frames.length === 0 && block.note ? <li className={styles.intro}>{block.note}</li> : null}
      </ul>
      {add && frames.length > 0 && block.note ? <p className={styles.note}>{block.note}</p> : null}
    </section>
  );
}
