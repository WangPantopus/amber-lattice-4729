'use strict';
/**
 * Funnel events — minimal instrumentation for the wedge ladder (T0 → T4).
 *
 * Only the pre-account steps need an event table: T3 (claim) and T4
 * (verified) are already durable state transitions (Home rows /
 * AddressVerificationAttempt.status) and are derived by query, not
 * double-written here.
 *
 * Event vocabulary (CHECK-constrained in the FunnelEvent migration):
 *   t0_preview_viewed  client-side, T0 preview rendered (the preview route
 *                      itself persists nothing — see CLIENT_POSTABLE note)
 *   t0_aha_viewed      client-side, the aha card rendered (meta: section_id,
 *                      tone, grade) — the "aha rate" of Wedge v2 D1
 *   t0_share_clicked   client-side, "Share this address" tapped (meta:
 *                      method share|copy) — the share rate of D5
 *   t0_wall_viewed     client-side, when the soft wall is shown/tapped
 *   t0_record_opened   client-side, "See this home's full record" tapped on the lookup
 *   t0_ask_opened      client-side, the Ask Pantopus row opened on the lookup
 *   t0_end_reached     client-side, the lookup's closed group came into view
 *                      (every t0_* beacon from the web carries meta.layout v1 | v2:
 *                      the order the lookup was drawn in)
 *   register_started   client-side, register form mounted
 *   t1_account_created server-side, on successful registration
 *
 * Writes are fire-and-forget: recordFunnelEvent never throws and never
 * blocks the request path that calls it.
 *
 * @module services/funnelEvents
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');

const FUNNEL_EVENT_TYPES = Object.freeze([
  't0_preview_viewed',
  't0_aha_viewed',
  't0_share_clicked',
  't0_wall_viewed',
  'register_started',
  't1_account_created',
  'session_open',
  'reminder_sent',
  'reminder_action',
  'suggestion_decision',
  // Someone opened another person's task: once a person, written by record_gig_look (services/insights/taskPages).
  'gig_viewed',
  // Nearby Plans, all recorded by the backend's Plans routes (meta: plan_id, kind).
  'plan_viewed',
  'plan_created',
  'plan_requested',
  'plan_accepted',
  'plan_attended',
  'plan_hosted_again',
  'plan_share_opened',
  // Plans invitations (meta: plan_id, kind, channel account | email | link).
  'plan_invited',
  'plan_invite_joined',
  // Plans for the holidays (meta: plan_id, kind; plan_guest_answered adds via open | email | link and answer).
  'plan_open_link_made',
  'plan_guest_answered',
  'plan_guest_let_in',
  'plan_bring_claimed',
  'plan_occasion_started',
  // Plans for the holidays, the business track (meta: plan_id, kind).
  'plan_deal_set',
  'plan_deal_unlocked',
  'plan_deal_short',
  'plan_paid',
  'plan_check_sent',
  'plan_check_paid',
  'plan_tip_paid',
  // Recorded atomically by pulse_record_helpful_mark, not by a client event.
  'pulse_helpful_marked',
  'pulse_follow',
  // Christmas cards (December card push), all recorded by routes/mailbox.js, never posted by a browser or an app.
  // Counts only: no name, address, note, or id of a card or of the person it went to.
  'card_sent', //       user: the sender; meta via person | email | link, list_size, stamp free | paid | none, travels, guest (made without an account: no user, the browser's anonymous id)
  'card_taken_back', // user: the sender; meta via
  'card_page_seen', //  no user (a card's link page, signed out; at most one a minute per card); meta via, sealed, web_server
  'card_code_sent', //  no user; meta via
  'card_claimed', //    user: the claimer; meta via, new_account, after lt_1h | lt_1d | lt_7d | later
  'card_reply_sent', // user: the replier
  'card_passed_on', //  user: the passer; meta place 1 | 2 (which of the card's two places), via
  // Before a card is sent (December 21, 2026), so "nobody sent one" can be read: did anyone look, write, share? The
  // first four are browser beacons from the public card pages, with the anonymous id and no words, names or picture.
  'card_door_viewed', //   meta page all (/cards, every occasion) | occasion | christmas | collection | card; or page search, with
  //                       `wanted`, an occasion of services/cardSheet or 'other', and no anonymous id
  'card_write_started', // the first letter typed on a card's page
  'card_table_reached', // a written card laid on the table to be sealed
  'card_link_shared', //   the link handed on: meta how share | copy
  'card_opened', //        a card opened from its link or email without signing in (server; meta via, guest)
  'card_reported', //      a card made without an account, reported from its link (server; meta via)
  // Around you (Today's second half), recorded by services/aroundYouService.js on a read that returns sections, at
  // most once an hour per person. Counts only: no place, region or item.
  'around_you_opened', // user: the reader; meta sections, rows, hand_made (the region was set up by hand)
  // The lookup's new order (LOOKUPORDER), browser and app beacons. Counts only; meta layout v1 | v2 and the ?r= code.
  't0_record_opened',
  't0_ask_opened',
  't0_end_reached',
  // Pulse, the way in (founder, 2026-12-21), beacons from the signed-in apps and website. Counts only, in the values of
  // PULSE_EVENT_VALUES: no words, place or id of a post.
  'pulse_list_opened', //  the list was opened; meta trigger, platform
  'pulse_post_started', // a Moment or Post was chosen from Pulse's +; meta kind, trigger, platform
  'pulse_post_refused', // Post was pressed and something was missing; meta kind, action (where), decision (what), platform
  'pulse_post_left', //    closed without posting; meta kind, action (at which step), platform
  'pulse_post_sent', //    posted; meta kind, action, platform
  // A business's booking page with no time for somebody (services/scheduling/noTimes.js; never posted by a browser or an
  // app). No user and no anonymous id; meta business_id, event_type_id, day, again.
  'booking_no_times',
]);

// What each Pulse event may say. Any other value is dropped, so nothing a person wrote can be kept by mistake.
const PLATFORMS = ['ios', 'android', 'web'];
const MADE = ['post', 'moment'];
const MADE_IN = ['form', 'studio'];
const PULSE_EVENT_VALUES = Object.freeze({
  pulse_list_opened: { platform: PLATFORMS, trigger: ['swipe', 'header', 'remembered'] },
  pulse_post_started: { platform: PLATFORMS, kind: MADE, trigger: ['chooser', 'hold', 'switch', 'several'] },
  pulse_post_refused: {
    platform: PLATFORMS, kind: MADE, action: MADE_IN, decision: ['kind', 'place', 'title', 'words', 'details', 'server'],
  },
  pulse_post_left: { platform: PLATFORMS, kind: MADE, action: ['where', 'what_for', ...MADE_IN] },
  pulse_post_sent: { platform: PLATFORMS, kind: MADE, action: MADE_IN },
});

// Only these pilot events are accepted from an authenticated app. Delivery
// remains server-owned; the anonymous beacon vocabulary stays unchanged.
const APP_POSTABLE_EVENT_TYPES = Object.freeze([
  'session_open',
  'reminder_action',
  'suggestion_decision',
  ...Object.keys(PULSE_EVENT_VALUES),
]);

// The subset a browser may post directly. All T0-stage events are
// client beacons: the /api/public/place route deliberately persists
// NOTHING (the preview's anti-leak/no-storage contract, asserted by
// tests/publicPlace.test.js), so even its funnel event is client-posted.
// Server-owned events (t1_account_created) are recorded by their own
// routes and cannot be spoofed here.
const CLIENT_POSTABLE_EVENT_TYPES = Object.freeze([
  't0_preview_viewed',
  't0_aha_viewed',
  't0_share_clicked',
  't0_wall_viewed',
  'register_started',
  't0_record_opened',
  't0_ask_opened',
  't0_end_reached',
  'card_door_viewed',
  'card_write_started',
  'card_table_reached',
  'card_link_shared',
]);

/**
 * Record one funnel event. Fire-and-forget: returns a promise that always
 * resolves; failures are logged and swallowed.
 *
 * @param {string} eventType  one of FUNNEL_EVENT_TYPES
 * @param {object} [opts]
 * @param {string|null} [opts.userId]  authenticated user id, when known
 * @param {string|null} [opts.anonId]  client-generated anonymous id (joins T0 → T1)
 * @param {object} [opts.meta]         small JSON payload; keep it non-identifying
 */
async function recordFunnelEvent(eventType, { userId = null, anonId = null, meta = {} } = {}) {
  if (!FUNNEL_EVENT_TYPES.includes(eventType)) {
    logger.warn('funnelEvents: unknown event type dropped', { eventType });
    return;
  }
  try {
    const { error } = await supabaseAdmin.from('FunnelEvent').insert({
      event_type: eventType,
      user_id: userId || null,
      anon_id: anonId ? String(anonId).slice(0, 64) : null,
      meta: meta && typeof meta === 'object' ? meta : {},
    });
    if (error) {
      logger.warn('funnelEvents: insert failed', { eventType, error: error.message });
    }
  } catch (err) {
    logger.warn('funnelEvents: insert threw', { eventType, error: err.message });
  }
}

module.exports = {
  recordFunnelEvent,
  FUNNEL_EVENT_TYPES,
  CLIENT_POSTABLE_EVENT_TYPES,
  APP_POSTABLE_EVENT_TYPES,
  PULSE_EVENT_VALUES,
};
