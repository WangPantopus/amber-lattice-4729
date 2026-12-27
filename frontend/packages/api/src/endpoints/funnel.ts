// ============================================================
// FUNNEL — pre-account instrumentation for the wedge ladder (T0 → T1)
//
// Thin, fire-and-forget beacons over POST /api/public/funnel-events.
// The T0 stage is client-reported end to end because the public preview
// route persists nothing by contract; only t1_account_created is recorded
// server-side (by the register route).
//   t0_preview_viewed  the T0 preview rendered
//   t0_wall_viewed     the soft wall was shown/tapped
//   register_started   the register form mounted
//
// Continuity: a random anonymous id (localStorage) is stamped on every
// beacon and echoed on the register call, so T0 → T1 can be joined
// without cookies or PII. Everything here swallows errors — a beacon
// must never surface a failure to the funnel UI.
// ============================================================

import { post } from '../client';

export type ClientFunnelEventType =
  | 't0_preview_viewed'
  | 't0_aha_viewed'
  | 't0_share_clicked'
  | 't0_wall_viewed'
  | 'register_started'
  // The lookup's new order (LOOKUPORDER): the record button, the Ask row, the end of the page.
  | 't0_record_opened'
  | 't0_ask_opened'
  | 't0_end_reached'
  // Before a card is sent: a public card page seen, the first letter typed, the card on the table, its link handed on.
  | 'card_door_viewed'
  | 'card_write_started'
  | 'card_table_reached'
  | 'card_link_shared';

/**
 * The order the lookup was drawn in (`meta.layout` on the lookup page's t0_* beacons): v1 the order before
 * LOOKUPORDER, v2 the server's `layout`. The funnel report splits the ladder by it.
 */
export type FunnelLayout = 'v1' | 'v2';

const ANON_ID_KEY = 'pantopus_anon_id';
const ROUTE_KEY = 'pantopus_route';

/**
 * The acquisition route a visitor arrived on — `/start?r=<route>` printed
 * on an EDDM card or an invite postcard (Wedge v2 D5). Remembered per
 * browser so the wall and the register beacons carry it and route-level
 * CAC can be read straight from FunnelEvent.meta.
 */
export function rememberFunnelRoute(route: string | null | undefined): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const clean = String(route ?? '').trim().slice(0, 64);
    if (!clean) return;
    window.localStorage.setItem(ROUTE_KEY, clean);
  } catch {
    /* storage unavailable */
  }
}

export function getFunnelRoute(): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(ROUTE_KEY);
  } catch {
    return null;
  }
}

/**
 * The stable per-browser anonymous id. Generated once, kept in
 * localStorage; returns null where storage or crypto is unavailable
 * (SSR, blocked storage) — beacons still send, just unjoined.
 */
export function getFunnelAnonId(): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const existing = window.localStorage.getItem(ANON_ID_KEY);
    if (existing) return existing;
    const fresh =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
    window.localStorage.setItem(ANON_ID_KEY, fresh);
    return fresh;
  } catch {
    return null;
  }
}

/**
 * Someone looked on the cards page for an occasion there is no card of its own for: which of the sheet's own occasions
 * (`later`), or 'other'. Never the words, and sent without the visitor's id, so nobody can be told apart by it.
 */
export function recordCardWanted(wanted: string): void {
  try {
    void post('/api/public/funnel-events', { event_type: 'card_door_viewed', meta: { page: 'search', wanted } }).catch(() => {});
  } catch {
    // Beacons are best-effort by design.
  }
}

/**
 * Fire one funnel beacon. Never throws, never blocks — call it and move on.
 */
export function recordFunnelEvent(
  eventType: ClientFunnelEventType,
  meta?: Record<string, string | number | boolean>,
): void {
  try {
    void post('/api/public/funnel-events', {
      event_type: eventType,
      anon_id: getFunnelAnonId(),
      meta: { ...(getFunnelRoute() ? { route: getFunnelRoute() } : {}), ...(meta ?? {}) },
    }).catch(() => {});
  } catch {
    // Beacons are best-effort by design.
  }
}

// ── The new Pulse's own events (Pulse step 1): signed in, over POST /api/hub/funnel-events ──

type PulseMade = 'post' | 'moment';
type PulseMadeIn = 'form' | 'studio';

/** What each event may say, the only values the server keeps: no words, ids, places or names. */
export interface PulseEventMeta {
  /** The list was opened: once per visit for each way of opening it. */
  pulse_list_opened: { trigger: 'swipe' | 'header' | 'remembered' };
  /** A Moment or a Post was chosen from the new Pulse's "+". */
  pulse_post_started: { kind: PulseMade; trigger: 'chooser' | 'hold' | 'switch' | 'several' };
  /** Post was pressed and refused: `action` where, `decision` what was missing. */
  pulse_post_refused: { kind: PulseMade; action: PulseMadeIn; decision: 'kind' | 'place' | 'title' | 'words' | 'details' | 'server' };
  /** It was closed without posting: `action` at which step. */
  pulse_post_left: { kind: PulseMade; action: 'where' | 'what_for' | PulseMadeIn };
  pulse_post_sent: { kind: PulseMade; action: PulseMadeIn };
}

/**
 * Sent once and forgotten: never throws, never waits, never sent again. An older server answers 204 and keeps nothing.
 */
export function recordPulseEvent<T extends keyof PulseEventMeta>(eventType: T, meta: PulseEventMeta[T]): void {
  try {
    void post('/api/hub/funnel-events', { event_type: eventType, meta: { ...meta, platform: 'web' } }).catch(() => {});
  } catch {
    // Counting never gets in the way.
  }
}
