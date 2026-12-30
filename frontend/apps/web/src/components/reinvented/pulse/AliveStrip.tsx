'use client';

// Alive right now (Pulse, reinvented, phase 1, board B1): a strip of tall previews over the list. Live from here Moments
// with their weather, plans starting soon, and a ring for each person you know with a live Moment
// (GET /api/reinvented/strip, coord/CONTRACT.md §6c), with the reader's own Moments that share later first.

import type { Ring } from '@pantopus/api/endpoints/moments';
import { MomentFace } from '@/components/moments/MomentFace';
import { colors } from '@/components/moments/momentState';
import { startsIn, type ListMoment, type MapTicket, type StripData } from './listApi';
import { useMouseDragScroll } from './mouseDragScroll';

interface Props {
  strip: StripData;
  bandLabel(band: string | null): string | null;
  now: number;
  onMoments(ids: string[], start: string): void;
  onPlan(t: MapTicket): void;
}

function LiveCard({ moment: m, band, onOpen }: { moment: ListMoment; band: string | null; onOpen(): void }) {
  const picture = m.kind === 'video' ? m.poster_url : m.kind === 'photo' ? m.media_url : null;
  const temp = m.weather && typeof m.weather.temp_f === 'number' ? ` · ${Math.round(m.weather.temp_f)}°F` : '';
  const authorName = m.author?.name || 'Someone';
  return (
    <button
      type="button"
      className="rp-alive-card rp-alive-live"
      style={!picture ? { background: colors[m.background || 'teal'] } : undefined}
      onClick={onOpen}
      aria-label={`${authorName}, live from here${temp ? `, ${Math.round(m.weather!.temp_f)} degrees` : ''}${m.place_label ? `, ${m.place_label}` : ''}`}
    >
      {picture ? <img src={picture} alt="" loading="lazy" /> : m.kind === 'text' ? <span className="rp-alive-text">{m.text}</span> : null}
      <span className="rp-alive-pill">
        <span className="rp-live-dot" aria-hidden />
        Live{temp}
      </span>
      <span className="rp-alive-foot">
        <strong>{authorName}</strong>
        <span>{[m.place_label, band].filter(Boolean).join(' · ')}</span>
      </span>
    </button>
  );
}

function PlanCard({ ticket: t, now, onOpen }: { ticket: MapTicket; now: number; onOpen(): void }) {
  const when = startsIn(t, now);
  return (
    <button type="button" className="rp-alive-card rp-alive-plan" onClick={onOpen} aria-label={`Plan ${when}: ${t.title}`}>
      <span className="rp-alive-plan-when">Plan · {when}</span>
      <strong>{t.title}</strong>
      <span className="rp-alive-plan-line">
        {t.going_count ? `${t.going_count} going` : t.spots_left ? `${t.spots_left} spots left` : t.area_label || ''}
      </span>
    </button>
  );
}

/** The reader's own Moment that shares later; it opens in the viewer, which can delete it before its time. */
function ScheduledCard({ moment: m, now, onOpen }: { moment: ListMoment; now: number; onOpen(): void }) {
  const at = new Date(m.share_at!);
  const today = at.toDateString() === new Date(now).toDateString();
  const time = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const when = today ? time : `${at.toLocaleDateString([], { weekday: 'short' })} ${time}`;
  return (
    <button type="button" className="rp-alive-person rp-alive-later" onClick={onOpen} aria-label={`Your Moment shares at ${when}`}>
      <MomentFace author={m.author} fresh={false} segments={1} />
      <span>Shares {when}</span>
    </button>
  );
}

function PersonRing({ ring, onOpen }: { ring: Ring; onOpen(): void }) {
  const authorName = ring.author?.name || 'Someone';
  return (
    <button type="button" className="rp-alive-person" onClick={onOpen} aria-label={`${authorName}’s Moments${ring.unseen_count ? `, ${ring.unseen_count} new` : ''}`}>
      {ring.author && <MomentFace author={ring.author} fresh={ring.unseen_count > 0} segments={ring.moments.length} />}
      <span>{authorName.split(' ')[0]}</span>
    </button>
  );
}

export default function AliveStrip({ strip, bandLabel, now, onMoments, onPlan }: Props) {
  const { ref: rowRef, onPointerDown, onClickCapture } = useMouseDragScroll<HTMLDivElement>();
  const live = strip.live_here || [];
  const plans = strip.plans_soon || [];
  const people = strip.people || [];
  const waiting = (strip.scheduled || []).filter((m) => m.share_at && Date.parse(m.share_at) > now);
  if (!live.length && !plans.length && !people.length && !waiting.length) return null;
  const liveIds = live.map((l) => l.moment.id);
  return (
    <section className="rp-alive" aria-label="Alive right now">
      <h2 className="rp-alive-title">Alive right now</h2>
      <div className="rp-alive-row" ref={rowRef} onPointerDown={onPointerDown} onClickCapture={onClickCapture}>
        {waiting.map((m) => (
          <ScheduledCard key={`w:${m.id}`} moment={m} now={now} onOpen={() => onMoments([m.id], m.id)} />
        ))}
        {people.map((ring) => (
          <PersonRing
            key={`p:${ring.id}`}
            ring={ring}
            onOpen={() => {
              const ids = ring.moments.map((m) => m.id);
              if (ids.length) onMoments(ids, ring.moments.find((m) => !m.seen)?.id || ids[0]);
            }}
          />
        ))}
        {live.map((l) => (
          <LiveCard key={`l:${l.moment.id}`} moment={l.moment} band={bandLabel(l.band)} onOpen={() => onMoments(liveIds, l.moment.id)} />
        ))}
        {plans.map((t) => (
          <PlanCard key={`t:${t.id}`} ticket={t} now={now} onOpen={() => onPlan(t)} />
        ))}
      </div>
    </section>
  );
}
