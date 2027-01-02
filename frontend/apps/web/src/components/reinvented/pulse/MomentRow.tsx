'use client';

// A Moment that fades, in the one Pulse list (the founder's design of November 29, 2026): a bare 3:4 picture with its tap
// cues, and its words under it (a tile, two to a row) or beside it (the odd one of a run, one Moment alone, and a kept
// Moment inside its card). No time left on the picture: it shows once the Moment is open (founder, 2026-12-01). A picture
// with no border fades; a card with a border stays. The picture is cut around its stamps, so the stamps its author placed
// stay on the part one sees.

import { memo, useState, type KeyboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import { BarChart3, Compass, HelpCircle, Layers, MapPin, MessageCircle, Mic, Play, SlidersHorizontal, Sparkles, Volume2 } from 'lucide-react';
import { MomentFace } from '@/components/moments/MomentFace';
import { momentAuthorPath, opensProfile } from '@/components/moments/momentAuthor';
import { colors } from '@/components/moments/momentState';
import StampLayer from '../stamps/StampLayer';
import BeforeAfter, { beforeAfterOf } from '../play/BeforeAfter';
import type { PlayItem } from '../play/playTypes';
import { withMentions, type MentionPerson } from '../mentions/Mentions';
import { repliesOf } from '../replies/Replies';
import type { StampKind } from '../stamps/stampTypes';
import { isSignal, SIGNAL_WORDS, SignalIcon } from '../viewer/signals';
import { isLiveHere, timeLeft, type ListMoment, type Point } from './listApi';
import { distinctCaption } from './tileLooks';

interface Props {
  moment: ListMoment;
  /** Half the list wide with its words under it, or a row to itself with its words beside it. */
  look: 'tile' | 'lead';
  now: number;
  onOpen(id: string): void;
  onPlace(point: Point): void;
  /** Where the person's device is, when it said: "380 ft away" beside a Moment with a row to itself. */
  from?: Point | null;
  /** Kept by its author ("Keep this?"): it stays, so no time left is drawn. */
  kept?: boolean;
  /** The first of a step deck's steps in the list: how many steps the deck has (§7g). */
  steps?: number;
  /** A word over the picture's corner, such as "Retake · 3 frames" (§8e). */
  tag?: string;
  /** Same-author burst stacked into this tile: > 1 renders the layered edge and count badge. */
  stackCount?: number;
  /**
   * In a kept card, where nothing opens: a video plays in the picture's own box on a press, with the browser's controls.
   * (Its still stood under a play mark that did nothing, and a kept video could be watched nowhere once it had ended.)
   */
  playable?: boolean;
}

/** The tile's width over its height. */
const TILE = 3 / 4;
const EARTH_FEET = 20_902_231;
const FEET_IN_MILE = 5280;

type LayeredMoment = ListMoment & {
  play?: PlayItem[];
  mentions?: MentionPerson[];
  sound?: { kind?: 'voice' | 'place' } | null;
  dots?: { kind?: string }[];
  guess?: unknown;
};

type CueKind = 'voice' | 'sound' | 'poll' | 'guess' | 'slider' | 'question' | 'before_after' | 'board' | 'dots' | 'guess_spot';

function interactiveCue(m: LayeredMoment): { kind: CueKind; label: string } | null {
  if (m.sound?.kind) {
    return m.sound.kind === 'voice' ? { kind: 'voice', label: 'Voice' } : { kind: 'sound', label: 'Sound' };
  }
  const play = (m.play || []).find((p) => ['poll', 'slider', 'board', 'question', 'guess', 'before_after'].includes(p.kind));
  if (play) {
    switch (play.kind) {
      case 'poll':
        return { kind: 'poll', label: 'Poll' };
      case 'guess':
        return { kind: 'guess', label: 'Guess' };
      case 'slider':
        return { kind: 'slider', label: 'Rate' };
      case 'question':
        return { kind: 'question', label: 'Question' };
      case 'before_after':
        return { kind: 'before_after', label: 'Before / After' };
      default:
        return { kind: 'board', label: 'Join in' };
    }
  }
  if (m.dots?.length) {
    const hasThing = m.dots.some((d) => d.kind === 'thing');
    return { kind: 'dots', label: hasThing ? 'Field card' : `${m.dots.length} ${m.dots.length === 1 ? 'note' : 'notes'}` };
  }
  if (m.guess) return { kind: 'guess_spot', label: 'Guess spot' };
  return null;
}

function CueIcon({ kind }: { kind: CueKind }) {
  switch (kind) {
    case 'voice':
      return <Mic size={11} aria-hidden />;
    case 'sound':
      return <Volume2 size={11} aria-hidden />;
    case 'poll':
      return <BarChart3 size={11} aria-hidden />;
    case 'guess':
      return <HelpCircle size={11} aria-hidden />;
    case 'slider':
      return <SlidersHorizontal size={11} aria-hidden />;
    case 'before_after':
      return <Layers size={11} aria-hidden />;
    case 'guess_spot':
      return <Compass size={11} aria-hidden />;
    default:
      return <Sparkles size={11} aria-hidden />;
  }
}

/** Width over height of the picture as the server sized it (one half of a before and after); 9:16 when unknown. */
function aspectOf(m: ListMoment, paired: boolean): number {
  if (m.kind === 'text') return 9 / 16;
  return m.width && m.height && m.width > 0 && m.height > 0 ? m.width / m.height / (paired ? 2 : 1) : 9 / 16;
}

/** "450 ft away" under a tenth of a mile, "0.3 mi away" beyond: as the phones say it. */
function away(from: Point, to: Point): string {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((to.latitude - from.latitude) * rad) / 2) ** 2 +
    Math.cos(from.latitude * rad) * Math.cos(to.latitude * rad) * Math.sin(((to.longitude - from.longitude) * rad) / 2) ** 2;
  const feet = 2 * EARTH_FEET * Math.asin(Math.min(1, Math.sqrt(a)));
  return feet < FEET_IN_MILE / 10 ? `${Math.round(feet)} ft away` : `${(feet / FEET_IN_MILE).toFixed(1)} mi away`;
}

function MomentRow({
  moment: m,
  look,
  now,
  onOpen,
  onPlace,
  from = null,
  kept = false,
  steps,
  tag,
  stackCount = 1,
  playable = false,
}: Props) {
  const layered = m as LayeredMoment;
  // A before and after shows both halves, split in the middle; the viewer lets the reader move the curtain.
  const pair = m.kind === 'photo' && m.media_url ? beforeAfterOf(layered.play) : null;
  const aspect = aspectOf(m, !!pair);
  // A picture taller than the tile shows a part of its height; a wider one shows the middle of its width.
  const shown = Math.min(1, aspect / TILE);
  const wide = Math.max(1, aspect / TILE);
  const stamps = m.stamps || [];
  let centre = 0.5;
  if (stamps.length && shown < 1) {
    const ys = stamps.map((s) => s.y);
    centre = Math.min(1 - shown / 2, Math.max(shown / 2, (Math.min(...ys) + Math.max(...ys)) / 2));
  }
  const values = new Map<StampKind, unknown>(stamps.map((s) => [s.kind, s.value]));
  const live = isLiveHere(m, now);
  // Said to a screen reader only: the picture shows no time left (the viewer does).
  const spokenLeft = kept ? null : timeLeft(m.expires_at, now);
  const point = !m.no_location && m.latitude != null && m.longitude != null ? { latitude: m.latitude, longitude: m.longitude } : null;
  const distance = look === 'lead' && from && point && !m.show_area ? away(from, point) : null;
  const picture = m.kind === 'video' ? m.poster_url : m.media_url;
  const authorName = m.author?.name || 'Someone';
  const who = m.author?.first_name || authorName;
  const mine = isSignal(m.my_signal) ? m.my_signal : null;
  const mentions = layered.mentions;
  const replies = repliesOf(m);
  const replyCount = replies?.shown ? replies.count : 0;
  const counts = (m.signal_counts || []).filter((s) => isSignal(s.signal) && s.count > 0).slice(0, 3);
  const caption = distinctCaption(m.caption, m.place_label);
  const cue = !tag && !(steps && steps > 1) ? interactiveCue(layered) : null;
  const stacked = !kept && stackCount > 1;
  const video = playable && m.kind === 'video' && m.media_url ? m.media_url : null;
  const [playing, setPlaying] = useState(false);
  const open = () => (video ? setPlaying(true) : onOpen(m.id));
  // The face and the name open the author's profile, where their other posts and Moments are (founder, 2026-11-29).
  const router = useRouter();
  const [opening, setOpening] = useState(false);
  const openAuthor = async () => {
    if (opening) return;
    setOpening(true);
    try {
      router.push(await momentAuthorPath(m.author));
    } finally {
      setOpening(false);
    }
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      open();
    }
  };
  const byline = (
    <p className="rp-moment-by">
      {m.author && opensProfile(m.author) ? (
        <button
          type="button"
          className="rp-moment-author"
          onClick={() => void openAuthor()}
          aria-busy={opening || undefined}
          aria-label={`Open ${authorName}’s profile`}
        >
          <MomentFace author={m.author} fresh={!m.seen} />
          <strong>{who}</strong>
        </button>
      ) : (
        <>
          {m.author && <MomentFace author={m.author} fresh={!m.seen} />}
          <strong>{who}</strong>
        </>
      )}
      {look === 'tile' && m.place_label && <span>· {m.place_label}</span>}
    </p>
  );
  return (
    <article
      className="rp-moment"
      data-look={look}
      data-stack={stacked || undefined}
      aria-label={`${authorName}’s ${stacked ? `${stackCount} Moments` : 'Moment'}${spokenLeft ? `, ${spokenLeft}` : ''}`}
    >
      <div className="rp-moment-frame">
        <div className="rp-moment-window" role="button" tabIndex={0} onClick={open} onKeyDown={onKey}>
          <div
            className="rp-moment-picture"
            style={{
              aspectRatio: String(aspect),
              width: `${wide * 100}%`,
              marginLeft: `${-(wide - 1) * 50}%`,
              transform: `translateY(${-(centre - shown / 2) * 100}%)`,
              background: m.kind === 'text' ? colors[m.background || 'teal'] : undefined,
            }}
          >
            {m.kind === 'text' ? (
              <p className="rp-moment-text">{withMentions(m.text || '', mentions)}</p>
            ) : pair && picture ? (
              <BeforeAfter src={picture} item={pair} still />
            ) : picture ? (
              <img src={picture} alt={caption || `${authorName}’s ${m.kind === 'video' ? 'video' : 'photo'}`} loading="lazy" />
            ) : null}
            {stamps.length > 0 && (
              <div className="rp-moment-stamps">
                <StampLayer stamps={stamps} valueOf={(k) => values.get(k) ?? null} ink={live ? 'wet' : 'dry'} />
              </div>
            )}
          </div>
          {(m.kind === 'video' || live) && (
            <span className="rp-moment-marks">
              {m.kind === 'video' && (
                <span className="rp-moment-mark rp-moment-play" aria-hidden>
                  <Play size={11} fill="currentColor" />
                </span>
              )}
              {live && (
                <span className="rp-moment-mark">
                  <span className="rp-live-dot" aria-hidden />
                  Live
                </span>
              )}
            </span>
          )}
          {stacked && (
            <span className="rp-moment-top-right">
              <span className="rp-moment-mark rp-moment-stack-badge" aria-hidden>
                <Layers size={11} />
                {stackCount}
              </span>
            </span>
          )}
          {(tag || (steps && steps > 1) || cue || (look === 'tile' && replyCount > 0)) && (
            <span className="rp-moment-bottom">
              {tag ? (
                <span className="rp-moment-steps">{tag}</span>
              ) : steps && steps > 1 ? (
                <span className="rp-moment-steps">{steps} steps</span>
              ) : cue ? (
                <span className="rp-moment-cue" aria-hidden>
                  <CueIcon kind={cue.kind} />
                  {cue.label}
                </span>
              ) : (
                <span />
              )}
              {look === 'tile' && replyCount > 0 && (
                <span className="rp-moment-replies" aria-hidden>
                  <MessageCircle size={11} />
                  {replyCount}
                </span>
              )}
            </span>
          )}
          {video && playing && (
            <video
              src={video}
              poster={m.poster_url || undefined}
              controls
              autoPlay
              playsInline
              aria-label={caption || `${authorName}’s video`}
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', background: '#000' }}
            />
          )}
        </div>
      </div>
      <div className="rp-moment-words">
        {look === 'tile' && caption && <p className="rp-moment-caption">{withMentions(caption, mentions)}</p>}
        {byline}
        {look === 'lead' && m.place_label && <p className="rp-moment-place">{m.place_label}</p>}
        {distance && <p className="rp-moment-away">{distance}</p>}
        {look === 'lead' && caption && <p className="rp-moment-caption">{withMentions(caption, mentions)}</p>}
        {/* What others marked, the replies and the way to the map: where there is room for them. */}
        {look === 'lead' && (counts.length > 0 || replyCount > 0 || mine || point) && (
          <div className="rp-moment-actions">
            {counts.map((s) => (
              <span key={s.signal} className="rp-signal-count">
                <SignalIcon signal={s.signal as Parameters<typeof SignalIcon>[0]['signal']} />
                {SIGNAL_WORDS[s.signal as keyof typeof SIGNAL_WORDS]} {s.count}
              </span>
            ))}
            {replyCount > 0 && (
              <span className="rp-signal-count">
                <MessageCircle size={15} aria-hidden />
                {replyCount === 1 ? '1 reply' : `${replyCount} replies`}
              </span>
            )}
            {mine && (
              <span className="rp-signal-count rp-signal-mine">
                <SignalIcon signal={mine} />
                {SIGNAL_WORDS[mine]}
              </span>
            )}
            {point && (
              <button type="button" className="rp-place-button" onClick={() => onPlace(point)} aria-label={`Show ${m.place_label || 'this place'} on the map`}>
                <MapPin size={15} aria-hidden />
                On the map
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

// Drawn again only when what it shows changes: the page draws itself again at every map rest and each poll's answer.
export default memo(MomentRow);
