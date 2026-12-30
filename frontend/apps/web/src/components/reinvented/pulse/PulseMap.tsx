'use client';

// The one map behind the Pulse list (phase 1, board B4, flat). It draws its own read for the box in view and the time
// row's choice (GET /api/reinvented/map, coord/CONTRACT.md §6b), each at the point everyone sees: a ring is a Moment,
// a mark on the ground is a post that stays, a ticket is a plan, and a Heads-up is red, pulsing and always on top.
// Before its first read it fits the list's first page, so one request still draws the first screen.
// The living map (phase 4, board B4; `float_on` and `heights_on` from the read, as on today's Moments map): a Moment with
// a height floats at it, with a sun-true shadow by day and as a lantern on a thread after sunset; a Moment shown as an
// area is a soft cloud; plans glow as beacons; night falls on the map when it falls there; live beams (CONTRACT 9h)
// cross where several people were looking.
// The map is a globe zoomed all the way out, as today's maps are (Mapbox GL, pulseMapEngine.ts), or the flat Leaflet map
// where the globe can't load. Leaflet touches `window` at import: this file is loaded with next/dynamic and `ssr: false` only.

import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { MAP_PUBLIC_TOKEN } from '@/components/map/constants';
import { colors } from '@/components/moments/momentState';
import type { Post } from '@pantopus/api';
import { kindOf } from './kindNames';
import { ticketWhen, type Box, type ListItem, type Point } from './listApi';
import type { Pin } from './pins';
import { liftOf, lightOf, nightOf, shadowOf, sunPosition, type Beam, type PlaceSound, type Sun } from './mapLight';
import { globePossible, openFlat, openGlobe, type Mark, type MapEngine, type Spot } from './pulseMapEngine';
import './sky.css';

export interface FlyTarget extends Point {
  serial: number;
  /** Pan without zooming in (the peek deck gliding from pin to pin). */
  keepZoom?: boolean;
  /** Only if the place is not in the clear part of the map once the covers have settled (a pin's first click). */
  ifCovered?: boolean;
}

interface Props {
  pins: Pin[];
  /** The list's first page, for the map's first view only. */
  listItems: ListItem[];
  /** Changes when the list is read afresh (reach, chip, place): the map fits the list once more. */
  fitKey: string;
  /**
   * The list has answered for this `fitKey` (or failed): the map's first view is made then. Until then home is shown,
   * without being the first view yet. With nothing to fit even then, the person's own first move makes the view theirs.
   */
  answered?: boolean;
  /** The page is still learning whether the browser shares where the person is (at most 1.5 s): no view is made meanwhile. */
  hold?: boolean;
  /** The person moved the map before that answer came: the fit for it leaves the map where they put it. */
  movedBefore?: boolean;
  /** Where to look when nothing in the list has a point: the person's home. */
  fallback: Point | null;
  /** Changes when the list's height or the layout changes: the map keeps what was in view centred in the part left open. */
  layoutKey: string;
  /** A list window moved, sized or put away (PHASE-6 M): the cover is read again and the list asked again, the map not moved. */
  coverKey?: string;
  flyTo: FlyTarget | null;
  selected: string | null;
  /** A Moment or Post just published by the viewer: kept standalone on top of clusters briefly so it never hides. */
  spotlight?: string | null;
  /** A newly uploaded Moment still in automatic picture check: drawn as a pulsing pin until it goes live. */
  checkingPin?: { id: string; latitude: number; longitude: number } | null;
  /** The box in view (the map's own reads) and the box of the part left open by the top line and the list (the list's). */
  onBox(box: Box, open: Box): void;
  /** A pin tapped. A group's tap that opens (one spot, or the closest zoom) also gives the group's pins, its lead first. */
  onPick(key: string, group?: string[]): void;
  /** Heights and floating are on for this reader (the read's `heights_on` and `float_on`). */
  float?: boolean;
  /** Live beams in the box (CONTRACT 9h). */
  beams?: Beam[];
  /** Ask the map (CONTRACT 9b): these pins light up with the words they matched; the rest dim. */
  lit?: { pins: Map<string, string[]> } | null;
  /** Listen to the town (CONTRACT 9g): the place sounds in view, heard by moving across the map. */
  sounds?: PlaceSound[] | null;
  /** The map started moving (true) and came to rest (false): the rail fades meanwhile (PHASE-6 A2). */
  onMoving?(moving: boolean): void;
  /**
   * Back from a page opened from here (PHASE-6 G): the view the person left. While it is given, the map shows it instead of
   * fitting the list, once.
   */
  restore?: MapView | null;
  /** Filled with a reader of the view now, so the page can keep it before it opens another page. */
  view?: MutableRefObject<(() => MapView | null) | null>;
  /** The person's own hand on the map (a press, a wheel, a key): a pan or zoom of theirs, never the map's own moves. */
  onTouched?(): void;
}

export interface MapView {
  center: Point;
  zoom: number;
  /** `center` is the middle of the map's open part (not covered by the top line, the sheet or the panel), not its own. */
  open?: boolean;
  /** Flown to with the map's fly (a place searched in the lens), not shown at once as a view come Back to is. */
  glide?: boolean;
  /** With `glide`: where Pulse opens. Flown to slowly when it is this map's first move, from the far-out view it was made on. */
  opening?: boolean;
  /** Flown to so this box fills the part left open (the wider first look); `center` and `zoom` then are only fallbacks. */
  box?: Box;
}

/** The zoom (Leaflet's scale) at which `box` fits `width` by `height` pixels, at most 14. */
function zoomToFit(box: Box, width: number, height: number): number {
  const y = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  const lngSpan = Math.max(box.east - box.west, 1e-6);
  const ySpan = Math.max(Math.abs(y(box.north) - y(box.south)), 1e-6);
  const byWidth = Math.log2((Math.max(width, 80) * 360) / (lngSpan * 256));
  const byHeight = Math.log2((Math.max(height, 80) * 2 * Math.PI) / (ySpan * 256));
  return Math.max(2, Math.min(14, Math.min(byWidth, byHeight)));
}

/** How far inside the map's open part (its edges, the top line, the rail, the sheet, the list window) a picked pin stays. */
const CLEAR_PX = 44;
/** How long after the map rests, or the list window stops moving, the box is reported: one read per stop, not one a frame. */
const BOX_WAIT_MS = 250;
/** The map's first move, from the far-out globe it is made on down to its first view: a glide, not a jump. */
const OPEN_GLIDE_MS = 1400;
/** A glide still in the air when the list's answer gives it somewhere else to land. */
const TURN_GLIDE_MS = 900;
/**
 * Starts a glide of the map's own with `flag` up. Starting one while another is in the air makes the globe end that one
 * with a rest of its own first, in the middle of nowhere, and with the flag up that rest reports no box and lands nothing.
 * A glide that was over as it started (the browser shows it at once where the person asked for less motion) is settled here.
 */
function starting(flag: MutableRefObject<boolean>, map: MapEngine, move: () => void) {
  flag.current = true;
  try {
    move();
  } finally {
    flag.current = false;
  }
  if (!map.moving()) map.settle();
}
/** The person asked their device for less motion: the first view is shown at once, as it always was. */
const stillMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
/**
 * The glide in from the globe is for the first time Pulse opens in this browser tab. Every later open (each return to the
 * page makes a new map) shows its first view at once, as it always did: a glide each time kept the pins, and the list
 * that follows the map, back by its length on every visit.
 */
const OPENED_KEY = 'pantopus.pulse.opened';
const openedBefore = () => {
  try {
    return window.sessionStorage.getItem(OPENED_KEY) === '1';
  } catch {
    return true;
  }
};
const noteOpened = () => {
  try {
    window.sessionStorage.setItem(OPENED_KEY, '1');
  } catch {
    // Storage is off: every open shows its view at once.
  }
};
/** The first view is shown at once: less motion asked for, or not this tab's first open. */
const showsAtOnce = () => stillMotion() || openedBefore();
/** The band the server puts Explore's items under after a thin Around me (2026-11-30). */
export const ELSEWHERE_BAND = 'elsewhere';
// How near, in pixels, the pointer must come to a place sound to hear it; it is louder nearer.
const HEAR_PX = 80;

/** What the sky does to a ring: its height, zoom threshold for low-elevation tags, and the sun over the map. */
interface Sky {
  float: boolean;
  sun: Sun | null;
  /** True when zoomed in close enough (zoom >= 12) that local low-elevation tags clarify instead of cluttering. */
  showHeight: boolean;
}

/** A ring with a height floats at it; one shown as an area is a cloud over it. Shadows by day, lanterns by night. */
function floatRing(
  el: HTMLElement,
  ring: { altitude_ft?: number | null; flying?: boolean; floating?: boolean },
  sky: Sky,
  clustered = false,
) {
  if (!sky.float || clustered) return;
  if (ring.floating) el.classList.add('rp-ring-cloud');
  const height = ring.altitude_ft;
  if (height == null || !Number.isFinite(height)) return;
  const lift = liftOf(height, !!ring.flying);
  const day = (sky.sun?.elevation_deg ?? 30) > 0;
  el.classList.add(day ? 'rp-ring-float' : 'rp-ring-lantern');
  el.style.setProperty('--rp-lift', `${Math.round(6 + 26 * lift)}px`);
  if (day && sky.sun) {
    const shadow = shadowOf(sky.sun, lift);
    el.style.setProperty('--rp-sun-x', `${shadow.x.toFixed(1)}px`);
    el.style.setProperty('--rp-sun-y', `${shadow.y.toFixed(1)}px`);
  }
  const ground = document.createElement('span');
  ground.className = 'rp-ring-ground';
  ground.setAttribute('aria-hidden', 'true');
  el.prepend(ground);
  if (sky.showHeight || ring.flying || height >= 2500) {
    const meter = document.createElement('span');
    meter.className = 'rp-ring-height';
    meter.textContent = `${ring.floating ? '≈ ' : ''}${ring.flying ? '✈ ' : ''}${Math.round(height).toLocaleString('en-US')} ft`;
    el.appendChild(meter);
  }
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

/** The point everyone sees, as the list sent it; null for a Moment with no place. */
export function itemPoint(item: ListItem): Point | null {
  if (item.type === 'moment') {
    const m = item.moment;
    if (m.no_location) return null;
    const lat = num(m.latitude), lng = num(m.longitude);
    return lat === null || lng === null ? null : { latitude: lat, longitude: lng };
  }
  const p = item.post as unknown as Record<string, unknown>;
  const lat = num(p.effective_latitude) ?? num(p.latitude), lng = num(p.effective_longitude) ?? num(p.longitude);
  return lat === null || lng === null ? null : { latitude: lat, longitude: lng };
}

const TICKET_PATH = 'M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4z';

/** How many pins draw their picture at once: the ones nearest the map's middle; the rest stay faces (PHASE-6 L6). */
export const PICTURED_PINS = 40;

const initialsOf = (name: string | null | undefined) =>
  (name || '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

/** A face filling `into`: the author's picture, else their initials (also when the picture fails). */
function putFace(into: HTMLElement, url: string | null | undefined, initials: string) {
  into.textContent = '';
  if (!url) {
    into.textContent = initials;
    return;
  }
  const img = document.createElement('img');
  img.alt = '';
  img.decoding = 'async';
  // Never the browser's own image drag: it ate drags of the sheet's head and of the map that began on a pin (the last walk).
  img.draggable = false;
  img.src = url;
  img.onerror = () => {
    img.remove();
    into.textContent = initials;
  };
  into.appendChild(img);
}

/**
 * Picture first (PHASE-6 L): the pin's circle is the post's small picture, with its author's face in a small circle at the
 * bottom left. A picture that fails to load falls back to the face alone, as the pin was before.
 */
function putPicture(
  el: HTMLElement,
  inner: HTMLElement,
  src: string,
  face: { url: string | null | undefined; initials: string },
  showBadge = true,
) {
  const img = document.createElement('img');
  img.alt = '';
  img.decoding = 'async';
  // Never the browser's own image drag: it ate drags of the sheet's head and of the map that began on a pin (the last walk).
  img.draggable = false;
  img.src = src;
  let badge: HTMLElement | null = null;
  if (showBadge) {
    badge = document.createElement('span');
    badge.className = 'rp-pin-face';
    badge.setAttribute('aria-hidden', 'true');
    putFace(badge, face.url, face.initials);
  }
  img.onerror = () => {
    badge?.remove();
    el.classList.remove('rp-ring-pictured');
    putFace(inner, face.url, face.initials);
  };
  inner.appendChild(img);
  el.classList.add('rp-ring-pictured');
  if (badge) el.appendChild(badge);
}

/** A post's small picture the reader may see (its first image or a video's still), or null. */
function postPicture(post: Post): string | null {
  const types = post.media_types || [],
    urls = post.media_urls || [],
    thumbs = post.media_thumbnails || [];
  for (let i = 0; i < urls.length; i++) {
    if (thumbs[i]) return thumbs[i];
    if (types[i] === 'image' || types[i] === 'live_photo') return urls[i] || null;
  }
  return null;
}

function pinElement(pin: Pin, now: number, sky: Sky, pictured = false, clustered = false): { el: HTMLElement; size: [number, number] | null } {
  if (pin.type === 'ring') {
    const r = pin.ring;
    const el = document.createElement('span');
    const live = Date.parse(r.live_until || '') > now;
    el.className = 'rp-ring' + (live ? ' rp-ring-live' : r.unseen_count > 0 ? '' : ' rp-ring-seen');
    const inner = document.createElement('span');
    inner.className = 'rp-ring-face';
    // The server's preview is the ring's newest Moment that the reader may see; none, or a text card's colour.
    const preview = pictured ? r.preview : null;
    if (preview?.thumb_url) putPicture(el, inner, preview.thumb_url, { url: r.author.avatar_url, initials: r.author.initials || '' }, !clustered);
    else if (preview?.kind === 'text') {
      inner.style.background = colors[preview.background || 'teal'];
      if (!clustered) {
        const badge = document.createElement('span');
        badge.className = 'rp-pin-face';
        badge.setAttribute('aria-hidden', 'true');
        putFace(badge, r.author.avatar_url, r.author.initials || '');
        el.appendChild(badge);
      }
      el.classList.add('rp-ring-pictured');
    } else putFace(inner, r.author.avatar_url, r.author.initials || '');
    el.appendChild(inner);
    if (live && !clustered) {
      const tag = document.createElement('span');
      tag.className = 'rp-ring-tag';
      tag.textContent = 'Live';
      el.appendChild(tag);
    }
    floatRing(el, r, sky, clustered);
    return { el, size: [44, 44] };
  }
  if (pin.type === 'kept' || pin.type === 'explore') {
    const m = pin.moment;
    const el = document.createElement('span');
    el.className = 'rp-ring rp-ring-kept';
    const inner = document.createElement('span');
    inner.className = 'rp-ring-face';
    // A kept Moment from the map's answer draws its small preview (11c); My Atlas's own draw the Moment's picture.
    const own = m.kind === 'video' ? m.poster_url : m.kind === 'photo' ? m.media_url : null;
    const others = pin.type === 'kept' && !!pin.others;
    const src = others ? (pictured && pin.preview ? pin.preview.thumb_url : null) : own;
    const face = { url: m.author?.avatar_url, initials: m.author?.initials || initialsOf(m.author?.name) };
    if (src) putPicture(el, inner, src, face, !clustered);
    // Someone's kept Moment with no picture for this reader (held back, beyond the 40) is the face alone (L4, L6).
    else if (others && !(pictured && pin.type === 'kept' && pin.preview?.kind === 'text')) putFace(inner, face.url, face.initials);
    else {
      inner.style.background = colors[(others && pin.type === 'kept' ? pin.preview?.background : null) || m.background || 'teal'];
      if (!clustered) {
        const badge = document.createElement('span');
        badge.className = 'rp-pin-face';
        badge.setAttribute('aria-hidden', 'true');
        putFace(badge, face.url, face.initials);
        el.appendChild(badge);
      }
      el.classList.add('rp-ring-pictured');
    }
    el.appendChild(inner);
    return { el, size: [44, 44] };
  }
  if (pin.type === 'mark') {
    const headsUp = pin.mark.heads_up;
    const post = pin.mark.post;
    const areaPost =
      Boolean(pin.mark.area) ||
      Boolean((post as unknown as Record<string, unknown>).area) ||
      (!post.locationUnlocked && Boolean(post.location_precision) && post.location_precision !== 'exact_place');
    const src = pictured ? postPicture(post) : null;
    if (src) {
      // A post with a picture the reader may see: the picture, its author's face, and the kind's own small mark (L5).
      const el = document.createElement('span');
      el.className = 'rp-ring rp-ring-post' + (headsUp ? ' rp-ring-heads-up' : '') + (areaPost && !clustered ? ' rp-ring-cloud' : '');
      el.dataset.kind = String(post.post_type || 'general');
      const inner = document.createElement('span');
      inner.className = 'rp-ring-face';
      const who = post.author;
      putPicture(
        el,
        inner,
        src,
        {
          url: who?.avatarUrl ?? post.creator?.profile_picture_url,
          initials: initialsOf(who?.displayName || post.creator?.name),
        },
        !clustered,
      );
      el.appendChild(inner);
      if (!clustered) {
        const kind = document.createElement('span');
        kind.className = 'rp-pin-kind';
        kind.setAttribute('aria-hidden', 'true');
        kind.textContent = headsUp ? '!' : '';
        el.appendChild(kind);
      }
      return { el, size: [44, 44] };
    }
    const el = document.createElement('span');
    el.className = 'rp-mark' + (headsUp ? ' rp-mark-heads-up' : '') + (areaPost && !clustered ? ' rp-mark-area' : '');
    el.dataset.kind = String(pin.mark.post.post_type || 'general');
    el.textContent = headsUp ? '!' : '';
    return { el, size: headsUp ? [34, 34] : [18, 18] };
  }
  const t = pin.ticket;
  const el = document.createElement('span');
  el.className = 'rp-ticket' + (sky.float ? ' rp-ticket-beacon' : '');
  el.innerHTML = `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="${TICKET_PATH}"/></svg>`;
  const words = document.createElement('span');
  const going = t.going_count ? ` · ${t.going_count} going` : '';
  words.textContent = `${ticketWhen(t, now)}${going}`;
  el.appendChild(words);
  return { el, size: null };
}

/** Pins whose middles are nearer than this on screen are drawn as one group (PHASE-6 L2); keeps 44 px pins + badges clear. */
const GROUP_PX = 64;
/** A group whose pins lie closer together than this (degrees) is one spot: a tap opens it instead of zooming in. */
const ONE_SPOT = 0.0003;

const timeOf = (p: Pin) =>
  Date.parse(
    p.type === 'ring' ? p.ring.newest_at : p.type === 'mark' ? String(p.mark.post.created_at || '') : p.type === 'ticket' ? '' : p.moment.created_at,
  ) || 0;
/** A fresh post/Moment by the viewer (last 15 min) stays visible at the front of its cluster. */
const FRESH_OWN_MS = 15 * 60_000;
const FRESH_SKEW_MS = 60_000;
const isSpotlightPin = (p: Pin, spotlight: string | null | undefined): boolean => {
  if (!spotlight) return false;
  if (p.key === spotlight) return true;
  if (p.type === 'ring') return p.ring.moments.some((m) => m.id === spotlight);
  if (p.type === 'mark') return p.mark.post.id === spotlight;
  if (p.type === 'kept' || p.type === 'explore') return p.moment.id === spotlight;
  return false;
};
const isOwnPin = (p: Pin): boolean => {
  if (p.type === 'ring') return Boolean(p.ring.mine);
  if (p.type === 'mark') return Boolean((p.mark.post as { viewer_is_author?: boolean }).viewer_is_author);
  return false;
};
const unseenPin = (p: Pin) => p.type === 'ring' && p.ring.unseen_count > 0;
/** A group's pins in the order it shows them: spotlight/fresh-own first, then unseen, then newest; the first is drawn. */
function leadFirst(members: Pin[], now = Date.now(), spotlight?: string | null): Pin[] {
  const keyed = members.map((pin) => {
    const ms = timeOf(pin);
    const age = now - ms;
    const freshOwn = isOwnPin(pin) && age >= -FRESH_SKEW_MS && age <= FRESH_OWN_MS;
    return {
      pin,
      spot: isSpotlightPin(pin, spotlight) ? 1 : 0,
      freshOwn: freshOwn ? 1 : 0,
      unseen: unseenPin(pin) ? 1 : 0,
      ms,
    };
  });
  keyed.sort((a, b) => b.spot - a.spot || b.freshOwn - a.freshOwn || b.unseen - a.unseen || b.ms - a.ms);
  return keyed.map((k) => k.pin);
}
/** Rings, kept and Explore Moments and plain posts gather into groups; Heads-ups, tickets and a spotlighted pin stand alone. */
const groupable = (p: Pin, spotlight?: string | null) =>
  !isSpotlightPin(p, spotlight) && (p.type === 'ring' || p.type === 'kept' || p.type === 'explore' || (p.type === 'mark' && !p.mark.heads_up));

/**
 * A group (PHASE-6 L2): its highest-priority pin's clean picture and count pill at the top right, with no single-person
 * initials or colliding elevation tag.
 */
function groupElement(
  members: Pin[],
  now: number,
  sky: Sky,
  pictured: boolean,
  spotlight?: string | null,
): { el: HTMLElement; lead: Pin; ordered: Pin[] } {
  const ordered = leadFirst(members, now, spotlight);
  const lead = ordered[0];
  let { el } = pinElement(lead, now, sky, pictured, true);
  if (!el.classList.contains('rp-ring')) {
    // A post with no picture leads: the group is a circle in its kind's colour.
    const ring = document.createElement('span');
    ring.className = 'rp-ring rp-ring-post';
    ring.dataset.kind = el.dataset.kind || 'general';
    const inner = document.createElement('span');
    inner.className = 'rp-ring-face';
    ring.appendChild(inner);
    el = ring;
  }
  el.classList.add('rp-pin-group');
  if (members.length >= 50) el.dataset.tier = 'mega';
  else if (members.length >= 10) el.dataset.tier = 'hot';
  const count = document.createElement('span');
  count.className = 'rp-pin-count';
  count.setAttribute('aria-hidden', 'true');
  count.textContent = members.length > 99 ? '99+' : String(members.length);
  el.appendChild(count);
  return { el, lead, ordered };
}

function pinTitle(pin: Pin): string {
  if (pin.type === 'kept') return pin.others ? `${pin.moment.author?.name || 'Someone'}’s Moment` : 'Your Moment';
  if (pin.type === 'explore') return `${pin.moment.author.name}’s Moment`;
  if (pin.type === 'ring') return `${pin.ring.author.name}’s Moments`;
  if (pin.type === 'mark') return pin.mark.heads_up ? 'Heads-up' : pin.mark.post.title || kindOf(pin.mark.post);
  return `Plan: ${pin.ticket.title}`;
}

interface Cover {
  top: number;
  bottom: number;
  left: number;
  /** A list window moved to the right (PHASE-6 M, the web from 1,024 px). */
  right: number;
}

/** Half a pin (pins are 44 px, drawn on their middle). */
const HALF_PIN = 22;

/**
 * The cover less half a pin each way, for the part of the map the list follows: every pin whose picture shows counts, its
 * point just under the sheet's edge too (founder, 2026-11-30: a pin plainly on the map while the list said nothing was there).
 */
function reachingPins(c: Cover): Cover {
  const less = (n: number) => Math.max(0, n - HALF_PIN);
  return { top: less(c.top), bottom: less(c.bottom), left: less(c.left), right: less(c.right) };
}

/**
 * How far the top line over the map, the sheet over its bottom (a phone's width) and the floating panel over its left (a
 * wide screen, PHASE-6 E) reach into it, in pixels: the map counts only the part left open.
 */
/** The phone sheet's top at the rest it is sliding to: its rect, less the slide's transform now, plus the one it is heading to.
 * Open, it leaves only a strip of the map: what counts then is what it leaves once it is small again. A first view made
 * behind an open list (Pulse opens at the size kept from last time) was fitted into that strip, several times too far out. */
function settledTop(sheet: HTMLElement, r: DOMRect): number {
  const half = sheet.dataset.rest === 'full' ? sheet.dataset.half : undefined;
  const to = half ?? /translate3d\(\s*0(?:px)?,\s*(-?[\d.]+)px/.exec(sheet.style.transform)?.[1];
  if (to === undefined) return r.top;
  const now = getComputedStyle(sheet).transform;
  const at = now && now !== 'none' ? new DOMMatrixReadOnly(now).m42 : 0;
  return r.top - at + parseFloat(to);
}

function coveredInsets(mapEl: HTMLElement | null): Cover {
  const board = mapEl?.closest('.rp-board');
  if (!mapEl || !board) return { top: 0, bottom: 0, left: 0, right: 0 };
  const m = mapEl.getBoundingClientRect();
  const overlaps = (r: DOMRect) => r.width > 0 && r.left < m.right - 1 && r.right > m.left + 1;
  let top = 0, bottom = 0, left = 0, right = 0;
  const above = board.querySelector('.rp-top');
  if (above) {
    const r = above.getBoundingClientRect();
    if (overlaps(r)) top = Math.max(0, Math.min(m.height, r.bottom - m.top));
  }
  const sheet = board.querySelector<HTMLElement>('.rp-sheet');
  if (sheet) {
    const r = sheet.getBoundingClientRect();
    if (sheet.dataset.float !== undefined) {
      // A list window anywhere on the map (PHASE-6 M): the map left open is the wider side beside it; put away, none.
      if (sheet.dataset.folded === undefined && overlaps(r)) {
        if (m.right - r.right >= r.left - m.left) left = Math.max(0, Math.min(m.width, r.right - m.left));
        else right = Math.max(0, Math.min(m.width, m.right - r.left));
      }
    } else if (sheet.dataset.wide !== undefined) {
      if (overlaps(r)) left = Math.max(0, Math.min(m.width, r.right - m.left));
    } else {
      // Where the sheet is going, not where its slide has got to (round 16: a first view worked out mid-slide was 171 px off).
      const top = settledTop(sheet, r);
      if (overlaps(r) && top < m.bottom) bottom = Math.max(0, Math.min(m.height, m.bottom - top));
    }
  }
  return { top, bottom, left, right };
}

export default function PulseMap({ pins, listItems, fitKey, answered = false, hold = false, movedBefore = false, fallback, layoutKey, coverKey, flyTo, selected, spotlight = null, checkingPin = null, onBox, onPick, float = false, beams, lit = null, sounds = null, onMoving, restore = null, view, onTouched }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  // The globe where it can load, else the flat map (also when the globe's basemap errors or is slow).
  const [flat, setFlat] = useState(() => !globePossible());
  const [map, setMap] = useState<MapEngine | null>(null);
  const mapNow = useRef<MapEngine | null>(null);
  mapNow.current = map;
  // The sun over the map's centre, read again as the map moves and every minute.
  const [sun, setSun] = useState<Sun | null>(null);
  // Each time the map comes to rest: the groups and the 40 pictures are worked out again then, never while it moves.
  const [rested, setRested] = useState(0);
  const elements = useRef(new Map<string, HTMLElement>());
  const fitted = useRef<string | null>(null);
  // The map the fit above was made on.
  const fittedOn = useRef<unknown>(null);
  // The map that has been given a view, or touched: one that hasn't is still on the far-out view it was made on, and its
  // first move is a glide.
  const viewedOn = useRef<unknown>(null);
  // The map home was shown on before its list had answered (not the first view yet), and where, while it is still there.
  const homeOn = useRef<unknown>(null);
  const homeNow = useRef<Point | null>(null);
  // The first view was marked with nothing to show (no home yet, only far-away items): a home that comes later is shown.
  const blind = useRef(false);
  // The opening glide is in the air: the covers' re-centre waits for it to land (a pan would stop it part of the way).
  const flying = useRef(false);
  const recentre = useRef<() => void>(() => {});
  // A glide of the map's own is being started (`starting`).
  const turning = useRef(false);
  const latest = useRef({ onPick, onBox, selected, onMoving, onTouched, fitKey, answered });
  latest.current = { onPick, onBox, selected, onMoving, onTouched, fitKey, answered };
  // The person's hand on the map: a press (a finger or the mouse), the wheel or a key. The map's own moves (a fit, a fly)
  // never pass through here.
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const touched = () => {
      // The list has answered and there was nothing to fit (no home, nothing listed), so the map has no first view and
      // says nothing of what it shows: the person's own move makes the view theirs, and from its rest on the map is read
      // for it. Left unmarked, their pans and zooms found no pins and no list.
      // The same before the answer once home is shown: their pans from there are read, as they were when showing home
      // was already the first view.
      const now = mapNow.current;
      if (now && !fitted.current && (latest.current.answered || homeOn.current === now)) {
        fitted.current = latest.current.fitKey;
        fittedOn.current = now;
      }
      if (now) viewedOn.current = now;
      homeNow.current = null;
      blind.current = false;
      latest.current.onTouched?.();
    };
    const kinds = ['pointerdown', 'wheel', 'keydown'] as const;
    kinds.forEach((k) => el.addEventListener(k, touched, { passive: true }));
    return () => kinds.forEach((k) => el.removeEventListener(k, touched));
  }, []);
  const insets = useRef<Cover>({ top: 0, bottom: 0, left: 0, right: 0 });
  // The view to come Back to (round 14): the middle of the map's open part at its last rest while that part was open, so it
  // is never taken mid-move, never while the sheet covers the map, and never shifted by the sheet's height.
  const lastView = useRef<MapView | null>(null);
  const keepView = useRef<(() => void) | null>(null);
  const viewNow = useRef<(() => MapView | null) | null>(null);
  const [tilesMissing, setTilesMissing] = useState(!MAP_PUBLIC_TOKEN);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    let active = true,
      engine: MapEngine | null = null,
      clock = 0,
      timer = 0,
      relight: (() => void) | null = null;
    const resize = new ResizeObserver(() => engine?.resize());
    // PHASE-5 D: the map is dark while the browser is set to dark, or where it is night where the map is looking; bright
    // otherwise. It turns at once when the browser's setting changes.
    const dark = window.matchMedia('(prefers-color-scheme: dark)');
    const onDark = () => relight?.();
    dark.addEventListener('change', onDark);
    const start = (m: MapEngine) => {
      engine = m;
      const light = () => {
        const c = m.center();
        const next = sunPosition(c.latitude, c.longitude);
        // The globe takes the basemap's own light; the flat map's tiles are dimmed (fully while the browser is dark).
        el.style.setProperty('--rp-night', (dark.matches ? 1 : nightOf(next)).toFixed(2));
        m.light(lightOf(next, dark.matches));
        // A new sun only when it moved enough to change a shadow, so the pins aren't drawn again each minute.
        setSun((prev) =>
          prev && Math.abs(prev.azimuth_deg - next.azimuth_deg) < 3 && Math.abs(prev.elevation_deg - next.elevation_deg) < 1.5 && prev.elevation_deg > 0 === next.elevation_deg > 0
            ? prev
            : next,
        );
      };
      m.onSettled(light);
      clock = window.setInterval(light, 60_000);
      relight = light;
      light();
      // The box in view, once the map has its first view; the map reads it again after each move.
      m.onMoveStart(() => latest.current.onMoving?.(true));
      // The middle of the part left open, by the same whole-pixel offset the way back pans by (a half pixel lost each trip
      // crept the kept view about 1 px south per trip: round 16).
      // The middle as the map draws it (the container's middle), never the engine's centre: a fresh open's centre is the
      // fitted, unrounded one while the view is drawn on whole pixels, so the first Back landed 1 px east (round 19).
      const openMiddle = (cover: Cover): Point | null =>
        m.pointAt(el.clientWidth / 2 - Math.round((cover.right - cover.left) / 2), el.clientHeight / 2 - Math.round((cover.bottom - cover.top) / 2));
      const drawnMiddle = (): Point => m.pointAt(el.clientWidth / 2, el.clientHeight / 2);
      // Leaving before any rest qualified (a slow first load, the sheet still sliding in): the view now, for the sheet's
      // settled cover, rather than none (round 16: `view: null` brought the list back at its top).
      // With the map covered (the sheet at full), the map's own middle: Back shows it as it was (round 18: `view: null` at full).
      viewNow.current = () => {
        const cover = coveredInsets(el),
          r = el.getBoundingClientRect();
        if (r.width - cover.left - cover.right < 80 || r.height - cover.top - cover.bottom < 80) return { center: drawnMiddle(), zoom: m.zoom(), open: false };
        const p = openMiddle(cover);
        return p ? { center: p, zoom: m.zoom(), open: true } : null;
      };
      const keep = () => {
        const cover = coveredInsets(el),
          r = el.getBoundingClientRect(),
          was = insets.current;
        // Only once the sheet or panel has stopped sliding and the map has been re-centred for it (round 15: the first view
        // after a fresh open was kept while the sheet slid in, 171 px south).
        const sheet = el.closest('.rp-board')?.querySelector<HTMLElement>('.rp-sheet');
        if (sheet?.getAnimations?.().some((a) => a.playState === 'running')) return;
        if (
          Math.abs(cover.top - was.top) > 2 ||
          Math.abs(cover.bottom - was.bottom) > 2 ||
          Math.abs(cover.left - was.left) > 2 ||
          Math.abs(cover.right - was.right) > 2
        )
          return;
        if (r.width - cover.left - cover.right >= 80 && r.height - cover.top - cover.bottom >= 80) {
          const p = openMiddle(cover);
          if (p) lastView.current = { center: p, zoom: m.zoom(), open: true };
        } else if (!lastView.current?.open) {
          // The map under the sheet at full from the start (a fresh open there): its settled view counts, as the map's own
          // middle, until a view with the map open replaces it (round 18: no view kept at full on five trips).
          lastView.current = { center: drawnMiddle(), zoom: m.zoom(), open: false };
        }
      };
      keepView.current = keep;
      m.onSettled(keep);
      m.onSettled(() => {
        latest.current.onMoving?.(false);
        setRested((n) => n + 1);
        if (!fitted.current) return;
        window.clearTimeout(timer);
        if (turning.current) return;
        timer = window.setTimeout(() => latest.current.onBox(m.box(), m.openBox(reachingPins(coveredInsets(el)))), BOX_WAIT_MS);
      });
      // The opening glide has landed (or the person's hand stopped it): the covers that moved meanwhile are re-centred for now.
      m.onSettled(() => {
        if (!flying.current || turning.current) return;
        flying.current = false;
        recentre.current();
      });
      resize.observe(el);
      // A fresh map fits the list again.
      fitted.current = null;
      flying.current = false;
      setMap(m);
    };
    if (flat) start(openFlat(el, setTilesMissing));
    else
      // Its first light from the sun where it opens (the first fit then moves it and the light follows).
      openGlobe(el, () => active && setFlat(true), lightOf(sunPosition(39.5, -98.35), dark.matches))
        .then((m) => {
          if (!active) m?.remove();
          else if (m) start(m);
          else setFlat(true);
        })
        .catch(() => active && setFlat(true));
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.clearInterval(clock);
      resize.disconnect();
      dark.removeEventListener('change', onDark);
      engine?.remove();
      setMap(null);
    };
  }, [flat]);

  // The page can read the view now (to come Back to it).
  useEffect(() => {
    if (!view) return undefined;
    view.current = () => lastView.current ?? viewNow.current?.() ?? null;
    return () => {
      view.current = null;
    };
  }, [view]);

  // Back to a view the person left: shown once each time one is given (Back, or leaving Explore), and no fit while it is.
  // Once per map too: when the 3D map can't start and the flat one takes over, that one is a new map still on its first
  // view (the whole country), so the kept view is shown on it as well.
  const restored = useRef<MapView | null>(null);
  const restoredOn = useRef<unknown>(null);
  useEffect(() => {
    if (!map || !restore) return;
    fitted.current = fitKey;
    fittedOn.current = map;
    if (restored.current === restore && restoredOn.current === map) return;
    restored.current = restore;
    restoredOn.current = map;
    const first = viewedOn.current !== map;
    viewedOn.current = map;
    homeNow.current = null;
    blind.current = false;
    const cover = (insets.current = coveredInsets(ref.current));
    // A place searched in the lens: the map flies there, its point in the middle of the part left open. (Where Pulse opens
    // is shown at once, below, for a person who asked their device for less motion.)
    if (restore.glide && !(restore.opening && showsAtOnce())) {
      const el = ref.current;
      const fit = restore.box && el ? restore.box : null;
      const center = fit ? { latitude: (fit.south + fit.north) / 2, longitude: (fit.west + fit.east) / 2 } : restore.center;
      // The part left open, less 40 px of air each way; a part not laid out yet (a cover over all of it) reads as the whole map.
      const open = (whole: number, covered: number) => (whole - covered >= 160 ? whole - covered : whole) - 80;
      const zoom = fit && el
        ? zoomToFit(fit, open(el.clientWidth, cover.left + cover.right), open(el.clientHeight, cover.top + cover.bottom))
        : restore.zoom;
      // Where Pulse opens (the place the browser already shares): this map's first move is the slow glide in from far out.
      const slow = !!restore.opening && first;
      if (slow) {
        flying.current = true;
        noteOpened();
      }
      starting(turning, map, () => map.flyTo(center, zoom, (cover.bottom - cover.top) / 2, false, (cover.left - cover.right) / 2, slow ? OPEN_GLIDE_MS : undefined));
      return;
    }
    // The kept point back in the middle of the part left open now; the re-centre after the sheet settles pans only what changes.
    // The map's middle is worked out from the kept point in the map's own world pixels and shown once, so neither the view's
    // whole-pixel rounding nor a pan's comes between (rounds 18 and 19: the kept middle stepped 1 px east on two trips).
    map.show(
      restore.open
        ? map.beside(restore.center, restore.zoom, Math.round((cover.right - cover.left) / 2), Math.round((cover.bottom - cover.top) / 2))
        : restore.center,
      restore.zoom,
    );
    map.settle();
  }, [map, restore, fitKey]);

  // The first view: the list's points (or home), once per fresh list.
  useEffect(() => {
    if (!map || restore || hold) return;
    // Fitted once per list on this map: the flat map that takes over from a failed 3D one is fitted again. A first view
    // marked with nothing to show (the home list had not answered, the list held only far-away items) is made after all
    // once a home is there: the map stayed on the whole country, and the list followed that view, until a reload.
    const done = fitted.current === fitKey && fittedOn.current === map;
    if (done && !(blind.current && fallback)) return;
    // Never the far-away items a thin Around me ends with: they fitted a world view, and the list that follows the map was
    // read for it. With none of the reader's own, home is shown (or the view stays), and the map counts as fitted all the same.
    const points = listItems.filter((it) => it.band !== ELSEWHERE_BAND).map(itemPoint).filter((p): p is Point => !!p);
    // This map's first move, from the far-out globe it was made on, is a glide; every later one is shown at once, as before.
    const glideMs = viewedOn.current !== map && !showsAtOnce() ? OPEN_GLIDE_MS : 0;
    const toHome = (home: Point, cover: Cover) => {
      viewedOn.current = map;
      if (!glideMs) {
        map.show(home, 12);
        map.panBy((cover.right - cover.left) / 2, (cover.bottom - cover.top) / 2);
        return;
      }
      flying.current = true;
      noteOpened();
      starting(turning, map, () => map.flyTo(home, 12, (cover.bottom - cover.top) / 2, false, (cover.left - cover.right) / 2, glideMs));
    };
    if (!answered) {
      // Before the list has answered, home is shown without being the first view yet: no box is reported for it. Marked as
      // the first view, its box changed the list's key, the list's first read was dropped for one of home's box, and that
      // answer fitted the map a second time (a third list read, a map read thrown away, a second jump). Once per map.
      if (!points.length && fallback && homeOn.current !== map && fittedOn.current !== map) {
        homeOn.current = map;
        homeNow.current = fallback;
        toHome(fallback, (insets.current = coveredInsets(ref.current)));
      }
      return;
    }
    if (!points.length && !fallback && !listItems.length) return;
    // The list's first answer makes the first view. A person who moved the map meanwhile keeps their view: that fit
    // threw the map back home when the answer held nothing, or zoomed in on what it held under their hand. Only on a map
    // that had a view already (never the flat map taking over, still on the whole country).
    const keep = movedBefore && ((!!fitted.current && fittedOn.current === map) || homeOn.current === map);
    fitted.current = fitKey;
    fittedOn.current = map;
    blind.current = !points.length && !fallback;
    const cover = (insets.current = coveredInsets(ref.current));
    // Home is where the map already is, or is gliding to: nothing more to show.
    const there = homeNow.current;
    const atHome = !!fallback && !!there && there.latitude === fallback.latitude && there.longitude === fallback.longitude;
    homeNow.current = null;
    if (!keep && points.length) {
      // A glide to home still in the air turns toward the list's own view instead of being cut short.
      const ms = glideMs || (flying.current ? TURN_GLIDE_MS : 0);
      viewedOn.current = map;
      const pad = { top: 40 + Math.round(cover.top), bottom: 40 + Math.round(cover.bottom), side: 40, left: Math.round(cover.left), right: Math.round(cover.right) };
      if (ms) {
        flying.current = true;
        noteOpened();
        starting(turning, map, () => map.fit(points, pad, 14, ms));
      } else map.fit(points, pad, 14);
    } else if (!keep && fallback && !atHome) {
      toHome(fallback, cover);
    }
    // A view shown at once is settled now; a glide's own landing reports it.
    if (!flying.current) map.settle();
  }, [map, listItems, fitKey, fallback, restore, movedBefore, answered, hold]);

  // The pins: tickets under marks under rings, and Heads-ups over everything.
  useEffect(() => {
    if (!map) return;
    const marks: Mark[] = [];
    elements.current.clear();
    const now = Date.now();
    const sky: Sky = { float, sun, showHeight: map.zoom() >= 12 };
    // Ask the map: dim the rest only when something drawn is lit.
    const lighting = !!lit && pins.some((p) => lit.pins.has(p.key));
    // Picture first (PHASE-6 L6): the 40 pins nearest the map's middle draw their pictures; the rest stay faces until the
    // map rests nearer them (the pins are drawn again for each new area, never while the map moves).
    const middle = map.center();
    const far = (p: Pin) => (p.point.latitude - middle.latitude) ** 2 + ((p.point.longitude - middle.longitude) * Math.cos((middle.latitude * Math.PI) / 180)) ** 2;
    // Groups (PHASE-6 L2): O(N) spatial-grid clustering in screen pixels when the map rests so 300+ pins never stall.
    const spots = new Map<string, Spot>();
    for (const p of pins)
      if (groupable(p, spotlight)) {
        const at = map.spot(p.point);
        if (at) spots.set(p.key, at);
      }
    const near = [...pins].filter((p) => spots.has(p.key)).sort((a, b) => far(a) - far(b));
    const grid = new Map<string, number[]>();
    const cellOf = (at: Spot) => [Math.floor(at.x / GROUP_PX), Math.floor(at.y / GROUP_PX)] as const;
    for (let i = 0; i < near.length; i += 1) {
      const [cx, cy] = cellOf(spots.get(near[i].key)!);
      const cellKey = `${cx},${cy}`;
      const bucket = grid.get(cellKey);
      if (bucket) bucket.push(i);
      else grid.set(cellKey, [i]);
    }
    const taken = new Set<string>();
    const units: Pin[][] = [];
    for (let i = 0; i < near.length; i += 1) {
      const p = near[i];
      if (taken.has(p.key)) continue;
      const at = spots.get(p.key)!;
      const [cx, cy] = cellOf(at);
      const unit = [p];
      taken.add(p.key);
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          const bucket = grid.get(`${cx + dx},${cy + dy}`);
          if (!bucket) continue;
          for (const j of bucket) {
            const q = near[j];
            if (taken.has(q.key)) continue;
            const there = spots.get(q.key)!;
            if (Math.hypot(at.x - there.x, at.y - there.y) < GROUP_PX) {
              unit.push(q);
              taken.add(q.key);
            }
          }
        }
      }
      units.push(unit);
    }
    for (const p of pins) if (!taken.has(p.key)) units.push([p]);
    // Picture first (PHASE-6 L6): the 40 pins (a group counts once) nearest the map's middle draw their pictures.
    const pictured = new Set(
      [...units]
        .sort((a, b) => far(a[0]) - far(b[0]))
        .slice(0, PICTURED_PINS)
        .map((u) => u[0].key),
    );
    const unitByMarkId = new Map<string, Pin[]>();
    const sunSig = sun ? `${Math.round(sun.azimuth_deg)}:${Math.round(sun.elevation_deg)}:${sun.elevation_deg > 0 ? 1 : 0}` : 'none';
    const pinVisualSig = (pin: Pin, isPictured: boolean, isGrouped: boolean): string => {
      if (pin.type === 'ring') {
        const r = pin.ring;
        const live = Date.parse(r.live_until || '') > now ? 1 : 0;
        const preview = isPictured ? r.preview : null;
        return `ring|${r.id}|${live}|${r.unseen_count > 0 ? 1 : 0}|${preview?.thumb_url ?? ''}|${preview?.kind ?? ''}|${preview?.background ?? ''}|${r.author.avatar_url ?? ''}|${r.author.initials ?? ''}|${sky.float ? `${r.altitude_ft ?? ''}:${r.flying ? 1 : 0}:${r.floating ? 1 : 0}:${sky.showHeight ? 1 : 0}:${sunSig}` : 0}|${isGrouped ? 1 : 0}`;
      }
      if (pin.type === 'kept' || pin.type === 'explore') {
        const m = pin.moment;
        const own = m.kind === 'video' ? m.poster_url : m.kind === 'photo' ? m.media_url : null;
        const others = pin.type === 'kept' && !!pin.others;
        const src = others ? (isPictured && pin.preview ? pin.preview.thumb_url : null) : own;
        return `${pin.type}|${m.id}|${src ?? ''}|${others ? 1 : 0}|${isPictured ? 1 : 0}|${m.background ?? ''}|${m.author?.avatar_url ?? ''}|${isGrouped ? 1 : 0}`;
      }
      if (pin.type === 'mark') {
        const p = pin.mark.post;
        const src = isPictured ? postPicture(p) : null;
        return `mark|${p.id}|${pin.mark.heads_up ? 1 : 0}|${p.post_type ?? ''}|${src ?? ''}|${pin.mark.area ? 1 : 0}|${p.locationUnlocked ? 1 : 0}|${p.location_precision ?? ''}|${isGrouped ? 1 : 0}`;
      }
      const t = pin.ticket;
      return `ticket|${t.id}|${ticketWhen(t, now)}|${t.going_count ?? 0}|${sky.float ? 1 : 0}`;
    };
    const pinSizeOf = (pin: Pin, isPictured: boolean, isGrouped: boolean): [number, number] | null => {
      if (isGrouped || pin.type === 'ring' || pin.type === 'kept' || pin.type === 'explore') return [44, 44];
      if (pin.type === 'mark') {
        if (isPictured && postPicture(pin.mark.post)) return [44, 44];
        return pin.mark.heads_up ? [34, 34] : [18, 18];
      }
      return null;
    };
    for (const unit of units) {
      const grouped = unit.length > 1;
      const ordered = grouped ? leadFirst(unit, now, spotlight) : unit;
      const pin = ordered[0];
      const isPictured = pictured.has(unit[0].key);
      const size = pinSizeOf(pin, isPictured, grouped);
      const litPost = isSpotlightPin(pin, spotlight);
      const words = unit.map((u) => lit?.pins.get(u.key)).find(Boolean);
      const wordsKey = words?.length ? words.slice(0, 2).join(', ') : '';
      const markId = grouped ? `group:${unit.map((u) => u.key).sort().join('|')}` : pin.key;
      const sig = `${pinVisualSig(pin, isPictured, grouped)}|g:${grouped ? unit.length : 0}|sp:${litPost ? 1 : 0}|lt:${lighting ? (words ? 1 : 0) : -1}|w:${wordsKey}`;
      unitByMarkId.set(markId, unit);
      const headsUp = pin.type === 'mark' && pin.mark.heads_up;
      const point = grouped
        ? {
            latitude: unit.reduce((t, u) => t + u.point.latitude, 0) / unit.length,
            longitude: unit.reduce((t, u) => t + u.point.longitude, 0) / unit.length,
          }
        : pin.point;
      marks.push({
        id: markId,
        sig,
        point,
        build: () => {
          const el = grouped
            ? groupElement(unit, now, sky, isPictured, spotlight).el
            : pinElement(pin, now, sky, isPictured).el;
          el.dataset.pin = pin.key;
          if (litPost) el.dataset.spotlight = '1';
          if (unit.some((u) => u.key === latest.current.selected) || litPost) el.classList.add('rp-pin-selected');
          if (lighting) el.classList.add(words ? 'rp-pin-lit' : 'rp-pin-dim');
          if (wordsKey) {
            const label = document.createElement('span');
            label.className = 'rp-pin-words';
            label.textContent = wordsKey;
            el.appendChild(label);
          }
          return el;
        },
        size,
        className: 'rp-leaflet-icon' + (size ? '' : ' rp-leaflet-free'),
        z: litPost
          ? 4500
          : unit.some((u) => lit?.pins.has(u.key))
            ? 4000
            : headsUp
              ? 3000
              : grouped || pin.type === 'ring' || pin.type === 'kept' || pin.type === 'explore'
                ? 2000
                : pin.type === 'mark'
                  ? 1000
                  : 0,
        title: grouped ? `${unit.length} here: ${pinTitle(pin)} and more` : pinTitle(pin),
        onClick: () => {
          if (!grouped) return latest.current.onPick(pin.key);
          // A tap zooms in until the group splits; one spot (or the closest zoom) opens its newest in the list, as a pin does.
          const lats = unit.map((u) => u.point.latitude),
            lngs = unit.map((u) => u.point.longitude);
          const oneSpot = Math.max(...lats) - Math.min(...lats) < ONE_SPOT && Math.max(...lngs) - Math.min(...lngs) < ONE_SPOT;
          // The whole group goes with it, so the viewer can go through all of it (the count it showed), not only the lead.
          if (oneSpot || map.zoom() >= 17) return latest.current.onPick(pin.key, ordered.map((u) => u.key));
          const cover = coveredInsets(ref.current);
          map.fit(
            unit.map((u) => u.point),
            { top: cover.top + 48, bottom: cover.bottom + 48, side: 48, left: cover.left, right: cover.right },
            18,
          );
        },
      });
    }
    if (checkingPin && !pins.some((p) => isSpotlightPin(p, checkingPin.id))) {
      marks.push({
        id: `checking:${checkingPin.id}`,
        sig: `checking:${checkingPin.id}`,
        point: { latitude: checkingPin.latitude, longitude: checkingPin.longitude },
        build: () => {
          const el = document.createElement('span');
          el.className = 'rp-ring rp-ring-checking';
          const inner = document.createElement('span');
          inner.className = 'rp-ring-face';
          inner.textContent = '…';
          const tag = document.createElement('span');
          tag.className = 'rp-ring-tag';
          tag.textContent = 'Checking';
          el.appendChild(inner);
          el.appendChild(tag);
          return el;
        },
        size: [44, 44],
        className: 'rp-leaflet-icon',
        z: 4600,
        title: 'Your Moment is being checked',
        onClick: () => {},
      });
    }
    const mountedEls = map.draw('pins', marks);
    for (const [markId, unit] of unitByMarkId) {
      const el = mountedEls.get(markId);
      if (!el) continue;
      for (const u of unit) elements.current.set(u.key, el);
    }
    // Sync selection state on reused marker DOM nodes too.
    const selectedEl = latest.current.selected ? elements.current.get(latest.current.selected) : undefined;
    elements.current.forEach((el) => el.classList.toggle('rp-pin-selected', el === selectedEl || el.dataset.spotlight === '1'));
  }, [map, pins, float, sun, lit, rested, spotlight, checkingPin]);

  // Listen to the town: a small mark at each place sound; moving across the map plays the nearest one, louder nearer,
  // one at a time, and stops when the pointer leaves it. On a phone, where nothing moves without a finger down, a tap on
  // a mark (drawn as a badge at the top right of its Moment's pin, above the pins) or near it plays that sound once, and
  // a second tap stops it. Nothing plays until the reader turned Listen on.
  useEffect(() => {
    if (!map) return undefined;
    map.draw('sounds', []);
    if (!sounds?.length) return undefined;
    let playing: { id: string; audio: HTMLAudioElement; tapped?: boolean } | null = null;
    const stop = () => {
      playing?.audio.pause();
      playing = null;
      ref.current?.removeAttribute('data-hearing');
    };
    const play = (s: PlaceSound, tapped: boolean, volume = 1) => {
      stop();
      const audio = new Audio(s.url);
      audio.volume = volume;
      audio.loop = !tapped;
      playing = { id: s.moment_id, audio, tapped };
      if (tapped) audio.addEventListener('ended', () => playing?.audio === audio && stop());
      ref.current?.setAttribute('data-hearing', s.moment_id);
      // A sound refused, or cut off by the next one starting, stops only itself.
      void audio.play().catch(() => playing?.audio === audio && stop());
    };
    const tapOn = (s: PlaceSound) => (playing?.tapped && playing.id === s.moment_id ? stop() : play(s, true));
    map.draw(
      'sounds',
      sounds.map((s) => ({
        id: `sound:${s.moment_id}`,
        sig: `sound:${s.moment_id}`,
        point: { latitude: s.latitude, longitude: s.longitude },
        build: () => {
          const el = document.createElement('span');
          el.className = 'rp-sound';
          el.setAttribute('aria-hidden', 'true');
          el.textContent = '♪';
          return el;
        },
        size: [26, 26] as [number, number],
        anchor: [-6, 32] as [number, number],
        className: 'rp-leaflet-icon',
        // Above every pin, lit ones included (they go up to 4000), so a tap on the badge always reaches it.
        z: 5000,
        title: 'Hear this place',
        onClick: () => tapOn(s),
      })),
    );
    const nearest = (at: Spot) => {
      let best: { s: PlaceSound; d: number } | null = null;
      for (const s of sounds) {
        const p = map.spot({ latitude: s.latitude, longitude: s.longitude });
        if (!p) continue;
        const d = Math.hypot(p.x - at.x, p.y - at.y);
        if (d <= HEAR_PX && (!best || d < best.d)) best = { s, d };
      }
      return best;
    };
    const hear = (at: Spot) => {
      const best = nearest(at);
      if (!best) return stop();
      const volume = Math.max(0.15, 1 - best.d / HEAR_PX);
      if (playing?.id === best.s.moment_id) {
        playing.audio.volume = volume;
        return undefined;
      }
      play(best.s, false, volume);
      return undefined;
    };
    const tap = (at: Spot) => {
      const best = nearest(at);
      return best ? tapOn(best.s) : stop();
    };
    // Once a frame at most: every pixel the mouse crossed measured the way to every sound on the map again.
    let waiting: Spot | null = null,
      frame = 0;
    const hearSoon = (at: Spot) => {
      waiting = at;
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          if (waiting) hear(waiting);
        });
      return undefined;
    };
    const leave = () => {
      waiting = null;
      return stop();
    };
    const off = map.onPointer(hearSoon, leave, tap);
    return () => {
      cancelAnimationFrame(frame);
      off();
      stop();
    };
  }, [map, sounds]);

  // Live beams: a faint line from each capture to where they all looked, and a glow there. Not tappable.
  useEffect(() => {
    if (!map) return;
    const night = (sun?.elevation_deg ?? 30) <= 0;
    map.beams(beams || [], night ? '#fde68a' : '#38bdf8');
  }, [map, beams, sun]);

  useEffect(() => {
    // A group holds several pins: it is chosen when any of them is. Keep spotlight highlight active until it expires.
    const on = new Set<HTMLElement>();
    elements.current.forEach((el, key) => key === selected && on.add(el));
    elements.current.forEach((el) => el.classList.toggle('rp-pin-selected', on.has(el) || el.dataset.spotlight === '1'));
  }, [selected]);

  // The list moved to another height (or the window to another layout): what was in the middle of the open part of the
  // map stays in the middle of the open part, once the list has finished moving.
  // Read again when the sheet or the panel ends its slide, so a slow frame never leaves the map a step behind (LEAD-8's look,
  // 10:3x: a fold re-centred the wrong way when the panel had not moved yet at 300 ms); each reading pans only what changed.
  recentre.current = () => {
    const map = mapNow.current;
    // While the opening glide is in the air nothing is panned (a pan would end the glide where it had got to): its landing
    // comes back here.
    if (!map || !fitted.current || flying.current) return;
    const before = insets.current, after = coveredInsets(ref.current);
    insets.current = after;
    const dy = (after.bottom - after.top - (before.bottom - before.top)) / 2;
    const dx = -(after.left - after.right - (before.left - before.right)) / 2;
    if (Math.abs(dy) > 2 || Math.abs(dx) > 2) map.panBy(dx, dy);
    // A pan ends in a rest that keeps the view; without one, keep it now that the covers have settled.
    else keepView.current?.();
  };
  useEffect(() => {
    const settle = () => recentre.current();
    const timer = window.setTimeout(settle, 300);
    const sheet = ref.current?.closest('.rp-board')?.querySelector<HTMLElement>('.rp-sheet') ?? null;
    const ended = (e: TransitionEvent) => {
      if (e.target === sheet) settle();
    };
    sheet?.addEventListener('transitionend', ended);
    const stop = window.setTimeout(() => sheet?.removeEventListener('transitionend', ended), 3000);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(stop);
      sheet?.removeEventListener('transitionend', ended);
    };
  }, [layoutKey]);

  // The list window was let go somewhere else, sized or put away (PHASE-6 M): what is "on the map" is read again and the list
  // asked again for it; the map itself stays where the person left it.
  useEffect(() => {
    const map = mapNow.current,
      el = ref.current;
    if (!coverKey || !map || !el || !fitted.current) return undefined;
    insets.current = coveredInsets(el);
    // Asked once the window has stopped, as after the map's own rest: sizing the browser window moves the list window on
    // every frame, and each was a new list, map and beams read.
    const timer = window.setTimeout(() => {
      const now = mapNow.current;
      if (now && fitted.current) latest.current.onBox(now.box(), now.openBox(reachingPins(insets.current)));
    }, BOX_WAIT_MS);
    keepView.current?.();
    return () => window.clearTimeout(timer);
  }, [coverKey]);

  useEffect(() => {
    const map = mapNow.current;
    if (!flyTo || !map) return undefined;
    // Centre the place in the part of the map left open.
    const fly = () => {
      const cover = coveredInsets(ref.current);
      starting(turning, map, () => map.flyTo(flyTo, Math.max(map.zoom(), 15), (cover.bottom - cover.top) / 2, !!flyTo.keepZoom, (cover.left - cover.right) / 2));
    };
    if (!flyTo.ifCovered) {
      fly();
      return undefined;
    }
    // After the sheet or the panel has settled (and the map's re-centre for it): only if the place is not in the clear.
    const timer = window.setTimeout(() => {
      const el = ref.current;
      if (!el) return;
      const at = map.spot(flyTo);
      const cover = coveredInsets(el);
      const m = el.getBoundingClientRect();
      const rail = el.closest('.rp-board')?.querySelector<HTMLElement>('.rp-rail')?.getBoundingClientRect();
      const railLeft = rail && rail.width > 0 && rail.left < m.right ? rail.left - m.left : m.width;
      const clear =
        !!at &&
        at.x >= cover.left + CLEAR_PX &&
        at.x <= Math.min(m.width - cover.right, railLeft) - CLEAR_PX &&
        at.y >= cover.top + CLEAR_PX &&
        at.y <= m.height - cover.bottom - CLEAR_PX;
      if (!clear) fly();
    }, 450);
    return () => window.clearTimeout(timer);
  }, [flyTo]);

  return (
    <div className="rp-map" aria-label="Map">
      <div ref={ref} className="rp-leaflet" role="application" aria-label="Map" />
      {tilesMissing && <p className="rp-map-note">Map pictures can’t load here</p>}
    </div>
  );
}
