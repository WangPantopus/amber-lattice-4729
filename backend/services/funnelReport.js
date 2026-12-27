'use strict';
// ============================================================
// FUNNEL REPORT — the founder's read-out of the wedge ladder.
//
// Everything before an account is a FunnelEvent row (services/funnelEvents);
// this turns a window of those rows into the handful of numbers the
// wedge is judged by:
//
//   aha rate      previews whose aha card was NOT the calm fallback
//   share rate    "Share this address" taps per preview
//   wall / register / account rates   the ladder itself
//   by route      the same ladder split by the `?r=` route stamped on
//                 every beacon (EDDM cards, invite postcards) → CAC per route
//   lookup steps  the lookup's record taps, Ask opens and visitors who
//                 reached its end (LOOKUPORDER), per lookup, in the ladder
//                 and in every route's ladder
//   by layout     the same ladder split by the order the web drew the
//                 lookup in (meta.layout v1 | v2), for the side-by-side
//   plans         Nearby Plans: hosted → viewed → asked → in → went well,
//                 repeat hosts, auto-rule accepts, the same per plan kind
//   plan_venues   plans and guests per public place a host chose from the
//                 picker (Plan.place_ref), busiest first
//   cards         Christmas cards (December card push): who looked, wrote,
//                 sealed and handed a link on before that, sent, taken back,
//                 link pages seen, codes, claimed, joined, replies,
//                 pass-ons, joiners who sent their own, stamp books sold,
//                 and the loop number; for the window and per UTC day
//   pulse         Pulse, the way in: how the list gets opened, and Moments and
//                 posts begun, refused (for what), left (at which step) and
//                 sent, by kind and platform
//   around_you    Around you (Today's second half): people who opened it
//                 in the last 7 and 30 days, and the reactions, replies,
//                 saves and reposts its posts got in those days
//
// Rates are per DISTINCT visitor (anon_id) when the beacons carried one,
// so a visitor who reloads five times is one preview. Event totals are
// returned alongside. Nothing here identifies a person: anon ids are
// counted, never returned.
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { FUNNEL_EVENT_TYPES, PULSE_EVENT_VALUES } = require('./funnelEvents');
const { OCCASIONS: CARD_OCCASIONS } = require('./cardOccasions');
const { KINDS: CARD_KINDS } = require('./cardSheet');
const { currentOccupancy, resolveHomeRole, NON_RESIDENT_ROLES } = require('../utils/homeAccessPolicy');

const MAX_ROWS = 50000;
const PAGE_SIZE = 1000;
const ID_BATCH_SIZE = 200;
const MAX_ACTIVATION_CHECKS = 1000;
const PILOT_EVENT_TYPES = ['session_open', 'reminder_sent', 'reminder_action', 'suggestion_decision'];
const PILOT_DIMENSIONS = ['kind', 'action', 'decision', 'trigger'];
const MAX_VENUES = 50;
const WEEK_MS = 7 * 86400000;
const NO_ROUTE = '(direct)';
const LAYOUTS = ['v1', 'v2'];
// Nearby Plans as one ladder (the event → its step). `attended` is a guest
// saying it went great or ok, the first time they answer.
const PLAN_STEPS = Object.freeze({
  plan_created: 'created',
  plan_viewed: 'viewed',
  plan_share_opened: 'share_opened',
  plan_requested: 'requested',
  plan_accepted: 'accepted',
  plan_attended: 'attended',
  plan_hosted_again: 'hosted_again',
  plan_invited: 'invited',
  plan_invite_joined: 'invite_joined',
});

/**
 * Pure: the Pulse block, for the report's window: events and distinct people (counted, never listed) per step, what
 * opened the list, what a refused post still needed, where one was left, and how many of the Moments and Posts begun were
 * sent, by platform.
 */
function summarizePulse(rows) {
  const steps = Object.keys(PULSE_EVENT_VALUES);
  const nameOf = (type) => type.replace(/^pulse_(post_)?/, '');
  const none = () => Object.fromEntries(steps.map((type) => [nameOf(type), 0]));
  const counts = (type, key) => Object.fromEntries(PULSE_EVENT_VALUES[type][key].map((value) => [value, 0]));
  const events = none();
  const people = Object.fromEntries(steps.map((type) => [nameOf(type), new Set()]));
  const openedBy = counts('pulse_list_opened', 'trigger');
  const refusedFor = counts('pulse_post_refused', 'decision');
  const leftAt = counts('pulse_post_left', 'action');
  const made = new Map();
  for (const row of rows || []) {
    if (!steps.includes(row.event_type)) continue;
    const meta = row.meta && typeof row.meta === 'object' ? row.meta : {};
    const step = nameOf(row.event_type);
    events[step] += 1;
    if (row.user_id) people[step].add(String(row.user_id));
    if (step === 'list_opened' && meta.trigger in openedBy) openedBy[meta.trigger] += 1;
    if (step === 'refused' && meta.decision in refusedFor) refusedFor[meta.decision] += 1;
    if (step === 'left' && meta.action in leftAt) leftAt[meta.action] += 1;
    if (step !== 'started' && step !== 'sent') continue;
    // By what was chosen from the +. A post opens the full form and a Moment the Studio, so what was sent counts for the
    // screen it was made on: "+ Ask / Kind" sends a post from the Studio, which was begun as a Moment.
    const begunAs = step === 'sent' ? { form: 'post', studio: 'moment' }[meta.action] : null;
    const [kind, platform] = [begunAs || shortLabel(meta.kind), shortLabel(meta.platform)];
    const key = `${kind}|${platform}`;
    if (!made.has(key)) made.set(key, { kind, platform, started: 0, sent: 0 });
    made.get(key)[step] += 1;
  }
  return {
    events,
    people: Object.fromEntries(Object.entries(people).map(([step, set]) => [step, set.size])),
    opened_by: openedBy,
    refused_for: refusedFor,
    left_at: leftAt,
    made: [...made.values()].map((row) => ({ ...row, rate: rate(row.sent, row.started) }))
      .sort((a, b) => b.started - a.started || a.kind.localeCompare(b.kind) || a.platform.localeCompare(b.platform)),
  };
}

function emptyLadder() {
  return {
    events: Object.fromEntries(FUNNEL_EVENT_TYPES.map((t) => [t, 0])),
    visitors: Object.fromEntries(FUNNEL_EVENT_TYPES.map((t) => [t, new Set()])),
    aha: { non_calm: 0, calm: 0, by_tone: {}, by_section: {} },
    share: { by_method: {} },
    pilot: Object.fromEntries(PILOT_EVENT_TYPES.map(type => [type, Object.fromEntries(
      PILOT_DIMENSIONS.map(dimension => [`by_${dimension}`, Object.create(null)]),
    )])),
  };
}

function bump(map, key) {
  const k = key || '(none)';
  map[k] = (map[k] || 0) + 1;
}

function ingest(ladder, row) {
  const t = row.event_type;
  if (!(t in ladder.events)) return;
  ladder.events[t] += 1;
  if (row.anon_id) ladder.visitors[t].add(String(row.anon_id));
  const meta = row.meta && typeof row.meta === 'object' ? row.meta : {};
  if (t === 't0_aha_viewed') {
    const tone = typeof meta.tone === 'string' ? meta.tone : '(none)';
    if (tone === 'calm') ladder.aha.calm += 1; else ladder.aha.non_calm += 1;
    bump(ladder.aha.by_tone, tone);
    bump(ladder.aha.by_section, typeof meta.section_id === 'string' ? meta.section_id : (tone === 'calm' ? 'calm' : '(none)'));
  }
  if (t === 't0_share_clicked') bump(ladder.share.by_method, typeof meta.method === 'string' ? meta.method : '(none)');
  if (ladder.pilot[t]) {
    for (const dimension of PILOT_DIMENSIONS) {
      const value = meta[dimension];
      bump(ladder.pilot[t][`by_${dimension}`], typeof value === 'string' && value.length <= 40 ? value : '(none)');
    }
  }
}

// Visitor-based when the beacons carried anon ids; event-based otherwise
// (server-owned t1_account_created carries a user id, not an anon id, so
// it always counts by event).
function size(ladder, t) {
  const v = ladder.visitors[t].size;
  return v > 0 ? v : ladder.events[t];
}

function rate(num, den) {
  return den > 0 ? Math.round((num / den) * 1000) / 1000 : null;
}

function finish(ladder) {
  const previews = size(ladder, 't0_preview_viewed');
  const ahaViews = size(ladder, 't0_aha_viewed');
  const shares = size(ladder, 't0_share_clicked');
  const walls = size(ladder, 't0_wall_viewed');
  const registers = size(ladder, 'register_started');
  const accounts = ladder.events.t1_account_created;
  const recordOpens = size(ladder, 't0_record_opened');
  const askOpens = size(ladder, 't0_ask_opened');
  const endsReached = size(ladder, 't0_end_reached');
  const nonCalmVisitors = ahaViews > 0 && ladder.aha.non_calm + ladder.aha.calm > 0
    ? Math.round(ahaViews * (ladder.aha.non_calm / (ladder.aha.non_calm + ladder.aha.calm)))
    : 0;
  return {
    events: ladder.events,
    visitors: Object.fromEntries(FUNNEL_EVENT_TYPES.map((t) => [t, ladder.visitors[t].size])),
    ladder: {
      previews, aha_views: ahaViews, shares, walls, registers, accounts,
      record_opens: recordOpens, ask_opens: askOpens, ends_reached: endsReached,
    },
    rates: {
      aha: rate(nonCalmVisitors, previews),
      share: rate(shares, previews),
      wall: rate(walls, previews),
      register: rate(registers, previews),
      account: rate(accounts, previews),
      record: rate(recordOpens, previews),
      ask: rate(askOpens, previews),
      end: rate(endsReached, previews),
    },
    aha: { non_calm: ladder.aha.non_calm, calm: ladder.aha.calm, by_tone: ladder.aha.by_tone, by_section: ladder.aha.by_section },
    share: { by_method: ladder.share.by_method },
    pilot: Object.fromEntries(PILOT_EVENT_TYPES.map(type => [type, { count: ladder.events[type], ...ladder.pilot[type] }])),
  };
}

function emptyPlanSteps() {
  return Object.fromEntries(Object.values(PLAN_STEPS).map((step) => [step, 0]));
}

function shortLabel(value) {
  return typeof value === 'string' && value && value.length <= 40 ? value : '(none)';
}

/**
 * Pure: the Plans block. Per step: events, distinct plans and distinct people
 * (counted, never listed), the ladder's rates, how people got in, how it went,
 * and the same steps per plan kind.
 */
function summarizePlans(rows) {
  const events = emptyPlanSteps();
  const plans = Object.fromEntries(Object.values(PLAN_STEPS).map((step) => [step, new Set()]));
  const people = Object.fromEntries(Object.values(PLAN_STEPS).map((step) => [step, new Set()]));
  const byKind = Object.create(null);
  const acceptedBy = Object.create(null);
  const howItWent = Object.create(null);
  const invitedBy = Object.create(null);
  for (const row of rows || []) {
    const step = PLAN_STEPS[row.event_type];
    if (!step) continue;
    const meta = row.meta && typeof row.meta === 'object' ? row.meta : {};
    events[step] += 1;
    if (typeof meta.plan_id === 'string' && meta.plan_id) plans[step].add(meta.plan_id);
    if (row.user_id) people[step].add(String(row.user_id));
    const kind = shortLabel(meta.kind);
    if (!byKind[kind]) byKind[kind] = emptyPlanSteps();
    byKind[kind][step] += 1;
    if (step === 'accepted') bump(acceptedBy, meta.by === 'rule' ? 'rule' : 'host');
    if (step === 'attended') bump(howItWent, shortLabel(meta.answer));
    if (step === 'invited') bump(invitedBy, shortLabel(meta.channel));
  }
  const sizes = (sets) => Object.fromEntries(Object.entries(sets).map(([step, set]) => [step, set.size]));
  return {
    events,
    plans: sizes(plans),
    people: sizes(people),
    rates: {
      asks_per_plan: rate(events.requested, events.created),
      accept: rate(events.accepted, events.requested),
      went_well: rate(events.attended, events.accepted),
      hosted_again: rate(events.hosted_again, events.created),
      invite_joined: rate(events.invite_joined, events.invited),
    },
    accepted_by: acceptedBy,
    how_it_went: howItWent,
    invited_by: invitedBy,
    by_kind: byKind,
  };
}

const CARD_EVENTS = Object.freeze(['card_sent', 'card_taken_back', 'card_page_seen', 'card_code_sent', 'card_claimed',
  'card_reply_sent', 'card_passed_on', 'card_door_viewed', 'card_write_started', 'card_table_reached', 'card_link_shared',
  'card_opened', 'card_reported']);
// The steps before a card is sent, each counted by distinct visitor (the browser's anonymous id): looked at a public card
// page, wrote on a card, laid it on the table, handed its link on.
const CARD_STEPS = Object.freeze({ card_door_viewed: 'looked', card_write_started: 'wrote', card_table_reached: 'on_table', card_link_shared: 'handed_on' });
const CARD_VIAS = Object.freeze(['person', 'email', 'link']);
const BOOK_SIZES = Object.freeze([5, 20, 50]);

function emptyCardCounts() {
  return {
    senders: new Set(), sent: 0, by_via: Object.fromEntries(CARD_VIAS.map((v) => [v, 0])), by_stamp: { free: 0, paid: 0, none: 0 },
    travels: 0, taken_back: 0, pages_seen: 0, page_server_reads: 0, codes_sent: 0, claimed: 0, joined: 0, replies: 0, passed_on: 0,
    passers: new Set(), joiners_who_sent: new Set(),
    steps: Object.fromEntries(Object.values(CARD_STEPS).map((step) => [step, new Set()])), guest_sent: 0, opened: 0, reported: 0,
    books: Object.fromEntries(BOOK_SIZES.map((n) => [n, 0])), refunded: Object.fromEntries(BOOK_SIZES.map((n) => [n, 0])), sales_cents: 0,
  };
}

function finishCardCounts(c) {
  const senders = c.senders.size;
  const joinersWhoSent = c.joiners_who_sent.size;
  return {
    // A card made without an account has no sender to count, so it is left out of cards per sender.
    senders, cards_sent: c.sent, cards_per_sender: senders > 0 ? Math.round(((c.sent - c.guest_sent) / senders) * 100) / 100 : null,
    ...Object.fromEntries(Object.entries(c.steps).map(([step, people]) => [step, people.size])),
    guest_sent: c.guest_sent, opened: c.opened, reported: c.reported,
    by_via: c.by_via, by_stamp: c.by_stamp, travels: c.travels, taken_back: c.taken_back, pages_seen: c.pages_seen,
    page_server_reads: c.page_server_reads,
    codes_sent: c.codes_sent, claimed: c.claimed, joined: c.joined, replies: c.replies, passed_on: c.passed_on,
    passers: c.passers.size, joiners_who_sent: joinersWhoSent, books: c.books, refunded: c.refunded, sales_cents: c.sales_cents,
    loop: rate(joinersWhoSent, senders),
  };
}

const utcDay = (value) => new Date(value).toISOString().slice(0, 10);

/**
 * Pure: the Christmas cards block, for the whole window and per UTC day (oldest first, every day of the window).
 * Counts and distinct counts only; nobody is listed. `joined`: claims by an account made after the card was sealed.
 * `joiners_who_sent`: those joiners who sent a card of their own within 7 days of taking theirs, counted on the day
 * they took it. `loop`: joiners who sent their own per sender. Stamp books come from MailStampPurchase (bought in the
 * window, refunds apart, at list price), as creatorLinks.salesReport reads them. `occasions`: the same counts for each
 * other day's cards alone (services/cardOccasions), for the whole window; they are in the totals too. `sheet`: who came to
 * /cards (`visitors`) and went on to no card at all (`left`), and what was looked for there that has no card of its own
 * yet (`wanted`, most often first; `other`: an occasion we don't list). Those searches have no visitor to count.
 */
function summarizeCards(rows, purchases = [], { since, now = Date.now(), prices = {} } = {}) {
  const total = emptyCardCounts();
  const days = new Map();
  if (since) {
    for (let t = Date.parse(utcDay(since)); t <= now; t += 86400000) days.set(utcDay(t), emptyCardCounts());
  }
  const dayOf = (at) => {
    const key = utcDay(at);
    if (!days.has(key)) days.set(key, emptyCardCounts());
    return days.get(key);
  };
  const byOccasion = new Map(CARD_OCCASIONS.map((occasion) => [occasion.kind, emptyCardCounts()]));
  const allRows = (rows || []).filter((row) => CARD_EVENTS.includes(row.event_type) && Number.isFinite(Date.parse(row.created_at)));
  const wanted = new Map();
  const came = new Set();
  const wentOn = new Set();
  for (const row of allRows) {
    if (row.meta?.page === 'search') wanted.set(row.meta.wanted || 'other', (wanted.get(row.meta.wanted || 'other') || 0) + 1);
    else if (row.anon_id && CARD_STEPS[row.event_type]) (row.event_type === 'card_door_viewed' && row.meta?.page === 'all' ? came : wentOn).add(String(row.anon_id));
  }
  const cardRows = allRows.filter((row) => row.meta?.page !== 'search');
  const sentBy = new Map();
  for (const row of cardRows) {
    if (row.event_type === 'card_sent' && row.user_id) {
      if (!sentBy.has(row.user_id)) sentBy.set(row.user_id, []);
      sentBy.get(row.user_id).push(Date.parse(row.created_at));
    }
  }
  for (const row of cardRows) {
    const meta = row.meta && typeof row.meta === 'object' ? row.meta : {};
    const occasion = byOccasion.get(meta.occasion);
    for (const c of [total, dayOf(row.created_at), ...(occasion ? [occasion] : [])]) {
      const step = CARD_STEPS[row.event_type];
      if (step && row.anon_id) c.steps[step].add(String(row.anon_id));
      switch (row.event_type) {
        case 'card_opened': c.opened += 1; break;
        case 'card_reported': c.reported += 1; break;
        case 'card_sent':
          c.sent += 1;
          if (meta.guest === true) c.guest_sent += 1;
          if (row.user_id) c.senders.add(String(row.user_id));
          if (CARD_VIAS.includes(meta.via)) c.by_via[meta.via] += 1;
          c.by_stamp[['free', 'paid'].includes(meta.stamp) ? meta.stamp : 'none'] += 1;
          if (meta.travels === true) c.travels += 1;
          break;
        case 'card_taken_back': c.taken_back += 1; break;
        // The web page's own server read (meta.web_server) is apart: every web visit makes one, and so does a link preview.
        case 'card_page_seen': if (meta.web_server === true) c.page_server_reads += 1; else c.pages_seen += 1; break;
        case 'card_code_sent': c.codes_sent += 1; break;
        case 'card_claimed': {
          c.claimed += 1;
          if (meta.new_account !== true) break;
          c.joined += 1;
          const at = Date.parse(row.created_at);
          if (row.user_id && (sentBy.get(row.user_id) || []).some((t) => t >= at && t <= at + WEEK_MS)) {
            c.joiners_who_sent.add(String(row.user_id));
          }
          break;
        }
        case 'card_reply_sent': c.replies += 1; break;
        case 'card_passed_on':
          c.passed_on += 1;
          if (row.user_id) c.passers.add(String(row.user_id));
          break;
        default: break;
      }
    }
  }
  for (const p of purchases || []) {
    if (!BOOK_SIZES.includes(p.credits) || !Number.isFinite(Date.parse(p.created_at))) continue;
    for (const c of [total, dayOf(p.created_at)]) {
      if (p.revoked) c.refunded[p.credits] += 1;
      else {
        c.books[p.credits] += 1;
        c.sales_cents += prices[p.credits] || 0;
      }
    }
  }
  return {
    ...finishCardCounts(total),
    occasions: CARD_OCCASIONS.map(({ kind, plural }) => ({ kind, name: plural, ...finishCardCounts(byOccasion.get(kind)) })),
    sheet: {
      visitors: came.size,
      left: [...came].filter((id) => !wentOn.has(id)).length,
      wanted: [...wanted.entries()].sort((a, b) => b[1] - a[1])
        .map(([kind, count]) => ({ kind, name: CARD_KINDS.find((row) => row.kind === kind)?.name || 'Something we don’t list', count })),
    },
    days: [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, c]) => ({ day, ...finishCardCounts(c) })),
  };
}

/**
 * The stamp books bought in the window (MailStampPurchase), for the cards block. A failed read leaves the books
 * out (null) and the rest of the report standing.
 */
async function loadStampBooks(since, now) {
  try {
    const { BOOKS } = require('./mailStamps');
    const read = await readPages(() => supabaseAdmin.from('MailStampPurchase').select('credits, revoked, created_at')
      .gte('created_at', since).lte('created_at', new Date(now).toISOString())
      .order('created_at', { ascending: false }).order('id'));
    return { rows: read.rows, prices: Object.fromEntries(BOOKS.map((b) => [b.credits, b.price_cents])) };
  } catch (err) {
    logger.warn('funnelReport: stamp books unavailable', { error: err.message });
    return null;
  }
}

/**
 * Pure: summarize a window of FunnelEvent rows.
 * @param {Array<{event_type:string, anon_id?:string|null, user_id?:string|null, meta?:object}>} rows
 */
function routeOf(row) {
  const meta = row.meta && typeof row.meta === 'object' ? row.meta : {};
  return typeof meta.route === 'string' && meta.route.trim() ? meta.route.trim().slice(0, 64) : NO_ROUTE;
}

// The order the web drew the lookup in, stamped on its t0_* beacons; null for
// anything else (the phones' beacons, older web builds, other events).
function layoutOf(row) {
  const meta = row.meta && typeof row.meta === 'object' ? row.meta : {};
  return LAYOUTS.includes(meta.layout) ? meta.layout : null;
}

/**
 * The server records a new account (t1_account_created) with the browser's anonymous id but not the code it arrived
 * with. Such an account counts under the code that same anonymous id last carried on an earlier beacon in the window
 * (the lookup, the wall, the sign-up form). No earlier coded beacon, or no anonymous id (a card joiner's code sign-in):
 * it stays under (direct). Only the split by route changes; the overall ladder doesn't.
 */
function accountRouteFinder(rows, keyOf = routeOf, none = NO_ROUTE) {
  const coded = new Map();
  for (const row of rows || []) {
    if (row.event_type === 't1_account_created' || !row.anon_id) continue;
    const route = keyOf(row);
    if (route === none) continue;
    const anon = String(row.anon_id);
    if (!coded.has(anon)) coded.set(anon, []);
    coded.get(anon).push({ at: timestamp(row.created_at), route });
  }
  return (row) => {
    if (row.event_type !== 't1_account_created' || !row.anon_id) return null;
    const at = timestamp(row.created_at);
    let best = null;
    for (const beacon of coded.get(String(row.anon_id)) || []) {
      // Undated rows (none come from the database) count as earlier.
      if (Number.isFinite(at) && Number.isFinite(beacon.at) && beacon.at > at) continue;
      const when = Number.isFinite(beacon.at) ? beacon.at : -Infinity;
      if (!best || when >= best.when) best = { when, route: beacon.route };
    }
    return best ? best.route : null;
  };
}

/**
 * Pure: the ladder for each order the web drew the lookup in (v1, v2). Rows without a layout are left out; a new
 * account counts under the layout its anonymous id last carried, as with routes. Only the layouts seen are listed.
 */
function summarizeLayouts(rows) {
  const layouts = new Map(LAYOUTS.map((layout) => [layout, emptyLadder()]));
  const accountLayout = accountRouteFinder(rows, layoutOf, null);
  const seen = new Set();
  for (const row of rows || []) {
    const layout = layoutOf(row) || accountLayout(row);
    if (!layout) continue;
    seen.add(layout);
    ingest(layouts.get(layout), row);
  }
  return LAYOUTS.filter((layout) => seen.has(layout)).map((layout) => ({ layout, ...finish(layouts.get(layout)) }));
}

function summarizeFunnel(rows) {
  const all = emptyLadder();
  const routes = new Map();
  const accountRoute = accountRouteFinder(rows);
  for (const row of rows || []) {
    ingest(all, row);
    let route = routeOf(row);
    if (route === NO_ROUTE) route = accountRoute(row) || NO_ROUTE;
    if (!routes.has(route)) routes.set(route, emptyLadder());
    ingest(routes.get(route), row);
  }
  const byRoute = [...routes.entries()]
    .map(([route, ladder]) => ({ route, ...finish(ladder) }))
    .sort((a, b) => b.ladder.previews - a.ladder.previews);
  return {
    ...finish(all),
    by_route: byRoute,
    by_layout: summarizeLayouts(rows),
    plans: summarizePlans(rows),
    pulse: summarizePulse(rows),
    rows: (rows || []).length,
    truncated: (rows || []).length >= MAX_ROWS,
  };
}

// PostgREST pages every report read, including servers with smaller row caps.
async function readPages(query, maxRows = MAX_ROWS) {
  const rows = [];
  while (rows.length < maxRows) {
    const start = rows.length;
    const end = Math.min(start + PAGE_SIZE, maxRows) - 1;
    const { data, error } = await query().range(start, end);
    if (error || !Array.isArray(data)) {
      logger.warn('funnelReport: read failed', { errorCode: error?.code || 'INVALID_RESULT' });
      throw new Error('Could not load the funnel report');
    }
    rows.push(...data);
    // A configured server cap can be smaller than PAGE_SIZE. A short page is
    // not proof of completion; advance by the returned count until empty.
    if (data.length === 0) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

function timestamp(value) {
  return value == null ? NaN : new Date(value).getTime();
}

function groupBy(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const value = key(row);
    if (!groups.has(value)) groups.set(value, []);
    groups.get(value).push(row);
  }
  return groups;
}

async function checkedRpc(name, args) {
  const { data, error } = await supabaseAdmin.rpc(name, args);
  if (error || data == null) throw new Error('Could not load activation authority');
  return data;
}

// Current records cannot reconstruct removed places/tasks or previous access
// states. A household resource can predate joining: acquisition is the later
// association/resource date. Unstamped legacy verification is not dated proof.
async function summarizeActivation({ users, savedPlaces, homes, occupancies, rules, tasks }, now) {
  const cohort = users.filter(user => user.account_type !== 'curator' && Number.isFinite(timestamp(user.created_at)));
  const homeById = new Map(homes.map(home => [home.id, home]));
  const savedByUser = groupBy(savedPlaces, row => row.user_id);
  const createdByUser = groupBy(homes, row => row.created_by_user_id);
  const ownedByUser = groupBy(homes, row => row.owner_id);
  const occupiedByUser = groupBy(occupancies, row => row.user_id);
  const rulesByHome = groupBy(rules, row => row.scope_key);
  const tasksByHome = groupBy(tasks, row => row.home_id);
  const usable = home => home && !['archived', 'merged'].includes(home.home_status)
    && !['frozen', 'frozen_silent', 'disputed'].includes(home.security_state);
  let activated = 0;
  let matured = 0;
  let activatedMatured = 0;
  let checks = 0;
  let truncated = false;
  for (const user of cohort) {
    const created = timestamp(user.created_at);
    const deadline = Math.min(created + WEEK_MS, now);
    const inWeek = time => Number.isFinite(time) && time >= created && time <= deadline;
    const associations = new Map();
    for (const home of [...(createdByUser.get(user.id) || []), ...(ownedByUser.get(user.id) || [])]) {
      // A legacy owner pointer has no separate acquisition timestamp. Count
      // it only when the Home itself was created during the first week.
      if (usable(home) && (home.created_by_user_id === user.id || home.owner_id === user.id)
        && inWeek(timestamp(home.created_at))) associations.set(home.id, timestamp(home.created_at));
    }
    for (const occupancy of occupiedByUser.get(user.id) || []) {
      if (occupancy.user_id !== user.id || !usable(homeById.get(occupancy.home_id))
        || !currentOccupancy(occupancy, now) || occupancy.verification_status !== 'verified'
        || occupancy.verified_at == null
        || !resolveHomeRole(occupancy) || NON_RESIDENT_ROLES.has(resolveHomeRole(occupancy))) continue;
      const acquired = Math.max(created, timestamp(occupancy.created_at),
        ...['start_at', 'access_start_at', 'verified_at'].map(key => occupancy[key] == null ? created : timestamp(occupancy[key])));
      if (inWeek(acquired)) associations.set(occupancy.home_id, Math.min(associations.get(occupancy.home_id) ?? Infinity, acquired));
    }
    const hasPlace = associations.size > 0 || (savedByUser.get(user.id) || []).some(place => inWeek(timestamp(place.created_at)));
    const acquiredInWeek = (homeId, resource) => associations.has(homeId)
      && inWeek(Math.max(associations.get(homeId), timestamp(resource.created_at)));
    let active = false;
    for (const homeId of associations.keys()) {
      const pickups = (rulesByHome.get(homeId) || []).filter(rule => rule.scope_type === 'home' && rule.kind === 'garbage'
        && rule.confidence === 'official' && rule.source === 'Set by your household'
        && rule.created_by != null && acquiredInWeek(homeId, rule));
      const radon = (tasksByHome.get(homeId) || []).filter(task => task.task_type === 'reminder' && task.details?.suggestion === 'radon_test'
        && !task.details.sourceMailId && !task.details.source_mail_id
        && ['open', 'in_progress', 'done'].includes(task.status) && acquiredInWeek(homeId, task));
      if (!hasPlace || (!pickups.length && !radon.length)) continue;
      if (checks >= MAX_ACTIVATION_CHECKS) { truncated = true; break; }
      checks += 1;
      // Reuse the existing mounted collection authority, including private
      // creator setup, owner revocations and permission overrides. Metadata
      // alone must not turn a denied Home or hidden task into activation.
      const context = await checkedRpc('home_record_context', { p_home_id: homeId, p_user_id: user.id });
      if (typeof context.allowed !== 'boolean' || typeof context.private !== 'boolean' || !Array.isArray(context.permissions)) {
        throw new Error('Invalid activation authority');
      }
      if (!context.allowed) continue;
      if (context.user_id !== user.id) throw new Error('Invalid activation actor');
      if (pickups.length && context.permissions.includes('calendar.view')) { active = true; break; }
      for (const task of radon) {
        if (checks >= MAX_ACTIVATION_CHECKS) { truncated = true; break; }
        checks += 1;
        const visible = await checkedRpc('home_record_visible', {
          p_context: context, p_kind: 'task', p_created_by: task.created_by, p_visibility: task.visibility,
        });
        if (typeof visible !== 'boolean') throw new Error('Invalid activation visibility');
        if (visible) { active = true; break; }
      }
      if (active) break;
    }
    if (active) activated += 1;
    if (created + WEEK_MS <= now) {
      matured += 1;
      if (active) activatedMatured += 1;
    }
  }
  return {
    window_days: 7, basis: 'current_records', cohort_users: cohort.length,
    activated_users: activated, matured_users: matured, activated_matured_users: activatedMatured,
    pending_users: cohort.length - matured, matured_rate: truncated ? null : rate(activatedMatured, matured), truncated,
  };
}

async function readForIds(ids, query) {
  const rows = new Map();
  let truncated = false;
  for (let start = 0; start < ids.length && rows.size < MAX_ROWS; start += ID_BATCH_SIZE) {
    const result = await readPages(() => query(ids.slice(start, start + ID_BATCH_SIZE)).order('id'), MAX_ROWS - rows.size);
    result.rows.forEach(row => rows.set(row.id, row));
    truncated ||= result.truncated;
  }
  return { rows: [...rows.values()], truncated: truncated || rows.size >= MAX_ROWS };
}

async function loadActivation(since, now) {
  const cohort = await readPages(() => supabaseAdmin.from('User').select('id, created_at, account_type')
    .gte('created_at', since).lte('created_at', new Date(now).toISOString())
    .or('account_type.is.null,account_type.neq.curator').order('id'));
  const ids = cohort.rows.map(user => user.id);
  const homeColumns = 'id, owner_id, created_by_user_id, created_at, home_status, security_state';
  const [saved, created, owned, occupied] = await Promise.all([
    readForIds(ids, batch => supabaseAdmin.from('SavedPlace').select('id, user_id, created_at').in('user_id', batch)),
    readForIds(ids, batch => supabaseAdmin.from('Home').select(homeColumns).in('created_by_user_id', batch)),
    readForIds(ids, batch => supabaseAdmin.from('Home').select(homeColumns).in('owner_id', batch)),
    readForIds(ids, batch => supabaseAdmin.from('HomeOccupancy').select('id, user_id, home_id, created_at, role, role_base, is_active, verification_status, start_at, end_at, access_start_at, access_end_at, verified_at')
      .in('user_id', batch).eq('is_active', true)),
  ]);
  const homes = new Map([...created.rows, ...owned.rows].map(home => [home.id, home]));
  const joined = await readForIds([...new Set(occupied.rows.map(row => row.home_id))].filter(id => !homes.has(id)),
    batch => supabaseAdmin.from('Home').select(homeColumns).in('id', batch));
  joined.rows.forEach(home => homes.set(home.id, home));
  const homeIds = [...homes.keys()];
  const [rules, tasks] = await Promise.all([
    readForIds(homeIds, batch => supabaseAdmin.from('AddressCalendarRule').select('id, scope_type, scope_key, kind, source, confidence, created_by, created_at')
      .in('scope_key', batch).eq('scope_type', 'home').eq('kind', 'garbage').eq('confidence', 'official').eq('source', 'Set by your household')),
    readForIds(homeIds, batch => supabaseAdmin.from('HomeTask').select('id, home_id, task_type, status, details, created_at, created_by, visibility')
      .in('home_id', batch).eq('task_type', 'reminder').is('source_mail_id', null).contains('details', { suggestion: 'radon_test' })),
  ]);
  const summary = await summarizeActivation({ users: cohort.rows, savedPlaces: saved.rows, homes: [...homes.values()],
    occupancies: occupied.rows, rules: rules.rows, tasks: tasks.rows }, now);
  const truncated = summary.truncated || [cohort, saved, created, owned, occupied, joined, rules, tasks].some(result => result.truncated);
  return { ...summary, truncated, matured_rate: truncated ? null : summary.matured_rate };
}

/**
 * Pure: plans and guests per venue. A venue is a public place a host chose from the picker (Plan.place_ref);
 * a guest is a seat someone holds at a plan there (party sizes; one per family at a playdate). Busiest first.
 * A venue is a public place, so its name is returned; no person is.
 */
function summarizePlanVenues(plans, requests) {
  const seats = new Map();
  const kinds = new Map((plans || []).map((plan) => [plan.post_id, plan.kind]));
  for (const request of requests || []) {
    if (request.status !== 'accepted' || !kinds.has(request.post_id)) continue;
    const size = kinds.get(request.post_id) === 'playdate' ? 1 : Math.min(Math.max(Number(request.party_size) || 1, 1), 4);
    seats.set(request.post_id, (seats.get(request.post_id) || 0) + size);
  }
  const venues = new Map();
  for (const plan of plans || []) {
    if (!plan.place_ref) continue;
    if (!venues.has(plan.place_ref)) {
      venues.set(plan.place_ref, { place_ref: plan.place_ref, name: plan.place_name || null, city: plan.city || null, plans: 0, guests: 0 });
    }
    const venue = venues.get(plan.place_ref);
    venue.plans += 1;
    venue.guests += seats.get(plan.post_id) || 0;
  }
  return [...venues.values()]
    .sort((a, b) => b.guests - a.guests || b.plans - a.plans || a.place_ref.localeCompare(b.place_ref))
    .slice(0, MAX_VENUES);
}

/**
 * The venues of plans posted in the window that weren't cancelled. A failed read leaves the block empty and
 * the rest of the report standing: the ladder is what the report is for.
 */
async function loadPlanVenues(since, now) {
  try {
    const plans = await readPages(() => supabaseAdmin.from('Plan').select('post_id, kind, place_ref, place_name, city, status, created_at')
      .not('place_ref', 'is', null).neq('status', 'cancelled')
      .gte('created_at', since).lte('created_at', new Date(now).toISOString())
      .order('created_at', { ascending: false }).order('post_id'));
    const ids = plans.rows.map((plan) => plan.post_id);
    const requests = ids.length === 0 ? { rows: [] } : await readForIds(ids, (batch) => supabaseAdmin.from('PlanRequest')
      .select('id, post_id, party_size, status').in('post_id', batch).eq('status', 'accepted'));
    return summarizePlanVenues(plans.rows, requests.rows);
  } catch (err) {
    logger.warn('funnelReport: plan venues unavailable', { error: err.message });
    return [];
  }
}

/**
 * Pure: the Around you block. `opens` are around_you_opened rows; `actions` maps reactions | replies | saves | reposts
 * to their rows' created_at on Around you posts. Counts for the last 7 and 30 days, whatever the report's window;
 * distinct people for opens. Nobody is listed.
 */
function summarizeAroundYou(opens, actions, now = Date.now()) {
  const within = (at, days) => Number.isFinite(at) && at <= now && now - at <= days * 86400000;
  const block = {};
  for (const days of [7, 30]) {
    const rows = (opens || []).filter((row) => within(Date.parse(row.created_at), days));
    block[`last_${days}_days`] = {
      people: new Set(rows.map((row) => row.user_id).filter(Boolean).map(String)).size,
      opens: rows.length,
      ...Object.fromEntries(['reactions', 'replies', 'saves', 'reposts'].map((kind) => [kind,
        (actions?.[kind] || []).filter((row) => within(Date.parse(row.created_at), days)).length])),
    };
  }
  return block;
}

// Around you's opens and what its posts got, for the last 30 days. A failed read leaves the block out (null) and the
// rest of the report standing.
async function loadAroundYou(now) {
  try {
    const since = new Date(now - 30 * 86400000).toISOString();
    const until = new Date(now).toISOString();
    const [opens, posts] = await Promise.all([
      readPages(() => supabaseAdmin.from('FunnelEvent').select('user_id, created_at').eq('event_type', 'around_you_opened')
        .gte('created_at', since).lte('created_at', until).order('created_at', { ascending: false }).order('id')),
      // Posts made in the last 38 days: an older one gets almost nothing in a 30-day window.
      readPages(() => supabaseAdmin.from('Post').select('id').eq('origin', 'curator')
        .not('post_metadata->around_you', 'is', null)
        .gte('created_at', new Date(now - 38 * 86400000).toISOString()).order('id')),
    ]);
    const ids = posts.rows.map((post) => post.id);
    const read = (table, extra = (q) => q, column = 'post_id') => (ids.length === 0 ? { rows: [] }
      : readForIds(ids, (batch) => extra(supabaseAdmin.from(table).select('id, created_at').in(column, batch)
        .gte('created_at', since).lte('created_at', until))));
    const [reactions, replies, saves, reposts, quotes] = await Promise.all([
      read('PostLike'),
      read('PostComment', (q) => q.eq('is_deleted', false)),
      read('PostSave'),
      read('PostShare', (q) => q.eq('share_type', 'repost')),
      read('Post', (q) => q, 'quoted_post_id'),
    ]);
    return summarizeAroundYou(opens.rows, {
      reactions: reactions.rows, replies: replies.rows, saves: saves.rows, reposts: [...reposts.rows, ...quotes.rows],
    }, now);
  } catch (err) {
    logger.warn('funnelReport: around you unavailable', { error: err.message });
    return null;
  }
}

async function loadFunnelSummary({ days = 30 } = {}) {
  const d = Math.min(365, Math.max(1, Number(days) || 30));
  const now = Date.now();
  const since = new Date(now - d * 86400000).toISOString();
  const [events, activation, planVenues, books, aroundYou] = await Promise.all([
    readPages(() => supabaseAdmin.from('FunnelEvent').select('event_type, anon_id, user_id, meta, created_at')
      .gte('created_at', since).lte('created_at', new Date(now).toISOString())
      .order('created_at', { ascending: false }).order('id')),
    loadActivation(since, now),
    loadPlanVenues(since, now),
    loadStampBooks(since, now),
    loadAroundYou(now),
  ]);
  const cards = summarizeCards(events.rows, books?.rows || [], { since, now, prices: books?.prices || {} });
  if (!books) for (const block of [cards, ...cards.days]) Object.assign(block, { books: null, refunded: null, sales_cents: null });
  return { days: d, since, ...summarizeFunnel(events.rows), truncated: events.truncated, activation, plan_venues: planVenues, cards,
    around_you: aroundYou };
}

module.exports = {
  summarizeFunnel, summarizeLayouts, summarizeActivation, summarizePlanVenues, summarizeCards, summarizeAroundYou, loadFunnelSummary, MAX_ROWS,
  NO_ROUTE,
};
