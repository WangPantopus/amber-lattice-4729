'use client';

// Co-located pins at one spot (e.g., multiple Posts sharing an approximate-area cell or a venue): lists every item
// in the stack so tapping a cluster that can't split by zooming opens all of them, never just the lead.

import { useEffect } from 'react';
import { Play, X } from 'lucide-react';
import { colors } from '@/components/moments/momentState';
import { kindOf } from './kindNames';
import { ticketWhen } from './listApi';
import type { Pin } from './pins';

function relativeTime(iso: string | null | undefined, now: number): string {
  const at = Date.parse(iso || '');
  if (!Number.isFinite(at)) return '';
  const mins = Math.max(0, Math.round((now - at) / 60_000));
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  return `${days}d ago`;
}

function pinThumb(pin: Pin): { src: string | null; bg: string | null; initials: string } {
  if (pin.type === 'ring') {
    const r = pin.ring;
    if (r.preview?.thumb_url) return { src: r.preview.thumb_url, bg: null, initials: r.author.initials || '' };
    if (r.preview?.kind === 'text') return { src: null, bg: colors[r.preview.background || 'teal'], initials: '' };
    return { src: r.author.avatar_url || null, bg: null, initials: r.author.initials || '' };
  }
  if (pin.type === 'kept' || pin.type === 'explore') {
    const m = pin.moment;
    if (pin.type === 'kept' && pin.others) {
      if (pin.preview?.thumb_url) return { src: pin.preview.thumb_url, bg: null, initials: m.author?.initials || '' };
      if (pin.preview?.kind === 'text') return { src: null, bg: colors[pin.preview.background || 'teal'], initials: '' };
      return { src: m.author?.avatar_url || null, bg: null, initials: m.author?.initials || '' };
    }
    const src = (pin.type === 'kept' ? pin.preview?.thumb_url : null) || (m.kind === 'video' ? m.poster_url : m.media_url) || null;
    if (src) return { src, bg: null, initials: m.author?.initials || '' };
    if (m.kind === 'text') return { src: null, bg: colors[m.background || 'teal'], initials: '' };
    return { src: m.author?.avatar_url || null, bg: null, initials: m.author?.initials || '' };
  }
  if (pin.type === 'mark') {
    const p = pin.mark.post;
    const thumbs = p.media_thumbnails || [];
    const urls = p.media_urls || [];
    const types = p.media_types || [];
    let src: string | null = null;
    for (let i = 0; i < urls.length; i += 1) {
      if (thumbs[i]) { src = thumbs[i]; break; }
      if (types[i] === 'image' || types[i] === 'live_photo') { src = urls[i] || null; break; }
    }
    const name = p.author?.displayName || p.creator?.name || '';
    const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
    return { src: src || p.author?.avatarUrl || p.creator?.profile_picture_url || null, bg: null, initials };
  }
  return { src: null, bg: null, initials: 'P' };
}

function pinSummary(pin: Pin, now: number): { kind: string; headsUp?: boolean; who: string; body: string; when: string } {
  if (pin.type === 'ring') {
    const r = pin.ring;
    const count = r.moments.length;
    return {
      kind: count > 1 ? `${count} Moments` : 'Moment',
      who: r.author.name,
      body: r.place_label || 'Live Moment',
      when: relativeTime(r.newest_at, now),
    };
  }
  if (pin.type === 'kept' || pin.type === 'explore') {
    const m = pin.moment;
    return {
      kind: m.state === 'live' ? 'Moment' : 'Kept Moment',
      who: m.author?.name || 'Someone',
      body: m.text || m.caption || m.place_label || 'Moment',
      when: relativeTime(m.created_at, now),
    };
  }
  if (pin.type === 'mark') {
    const p = pin.mark.post;
    return {
      kind: kindOf(p),
      headsUp: pin.mark.heads_up,
      who: p.author?.displayName || p.creator?.name || 'Neighbor',
      body: p.title || p.content || p.location_name || 'Post',
      when: relativeTime(p.created_at, now),
    };
  }
  return {
    kind: 'Plan',
    who: pin.ticket.title,
    body: pin.ticket.area_label || 'Local plan',
    when: ticketWhen(pin.ticket, now),
  };
}

export default function SpotStack({
  pins,
  now,
  framed = false,
  momentRunCount = 0,
  onWatchMoments,
  onSelect,
  onClose,
}: {
  pins: Pin[];
  now: number;
  framed?: boolean;
  momentRunCount?: number;
  onWatchMoments?(): void;
  onSelect(pin: Pin): void;
  onClose(): void;
}) {
  useEffect(() => {
    if (framed) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [framed, onClose]);

  return (
    <div
      className={framed ? 'rp-spot rp-spot-framed' : 'rp-spot-overlay'}
      role={framed ? undefined : 'dialog'}
      aria-modal={framed ? undefined : 'true'}
      aria-label="At this spot"
      onClick={framed ? undefined : (e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className={framed ? 'rp-spot-inner' : 'rp-spot-sheet'}>
        <div className="rp-spot-head">
          <div>
            <h2 className="rp-spot-title">{pins.length} at this spot</h2>
            <p className="rp-spot-sub">Pick one to open</p>
          </div>
          {!framed && (
            <button type="button" className="rp-icon-btn" onClick={onClose} aria-label="Close">
              <X size={18} />
            </button>
          )}
        </div>
        {momentRunCount >= 2 && onWatchMoments && (
          <button type="button" className="rp-spot-watch" onClick={onWatchMoments}>
            <Play size={14} />
            <span>Watch all {momentRunCount} Moments</span>
          </button>
        )}
        <ul className="rp-spot-list">
          {pins.map((pin) => {
            const thumb = pinThumb(pin);
            const info = pinSummary(pin, now);
            return (
              <li key={pin.key}>
                <button type="button" className="rp-spot-row" onClick={() => onSelect(pin)}>
                  <span
                    className="rp-spot-thumb"
                    style={thumb.bg ? { background: thumb.bg, color: '#fff' } : undefined}
                  >
                    {thumb.src ? (
                      // eslint-disable-next-line @next/next/no-img-element -- dynamic signed media or avatar thumbnail
                      <img src={thumb.src} alt="" decoding="async" />
                    ) : (
                      <span>{thumb.initials}</span>
                    )}
                  </span>
                  <span className="rp-spot-meta">
                    <span className="rp-spot-top">
                      <span className={info.headsUp ? 'rp-spot-badge rp-spot-badge-alert' : 'rp-spot-badge'}>{info.kind}</span>
                      <span className="rp-spot-who">{info.who}</span>
                      {info.when && <span className="rp-spot-when">{info.when}</span>}
                    </span>
                    <span className="rp-spot-body">{info.body}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
