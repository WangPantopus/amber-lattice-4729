'use strict';

/**
 * Pickup at a chosen later time (Phase C1): the times a business can be asked for, and what a chosen time means for
 * the order.
 *
 *  - A pickup time is a slot of the business's own length (15, 30 or 60 minutes) wholly inside one stretch of the
 *    pickup location's opening hours (scheduling/businessHours: weekly hours, special days, split shifts, hours that
 *    run past midnight), counted from that stretch's opening time. Hours are wall-clock where the location is, so
 *    9:00 stays 9:00 when the clocks change; a slot is a real instant, and its words are that instant's local time.
 *  - Slots run from now + the notice the business asks for, through as many days ahead as it allows (14 at most).
 *  - A slot is offered only when the business still has time to answer and to prepare: the order's accept deadline
 *    (PC-INV-2) starts when the shop is next open, never passes 5 days from now (a card hold lasts 7) and never
 *    passes the time preparing must start.
 *  - A bag with a batch in it (batch.js) has a window of its own: slots run inside it and the opening hours, until its last moment to order. They count from
 *    where the window starts; from the opening time, as all others, where the shop takes only so many orders at a time. The shop's notice, days ahead and
 *    choice of offering later times are for what else is in the bag. A shop that offers a batch can answer while it is closed too.
 *  - Whether a slot is full is the database's to say when the order is placed (place_scheduled_business_order, under
 *    a lock);
 *    the count read here only greys a full slot out.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const settingsOf = require('./settings');
const batches = require('./batch');
const { loadBusinessHours, openWindows } = require('../scheduling/businessHours');

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
/** A card hold lasts 7 days: an order must be accepted (and so charged) within 5. */
const ACCEPT_WITHIN_MS = 5 * DAY;
/** An order for a later day gets at least this long to be answered. */
const LATER_DAY_ACCEPT_MINUTES = 60;
/** The team is reminded this long before preparing must start. */
const PREP_ALERT_MINUTES = 30;
/** A prepaid scheduled order is paid out no sooner than this after its pickup window (PC-INV-1). */
const PAYOUT_AFTER_PICKUP_MS = 48 * 60 * MINUTE;
// The orders that hold a place in a pickup time (the database's own list: place_scheduled_business_order). One made
// ready early still holds its place until it is picked up.
const COUNTED = ['pending_payment', 'placed', 'accepted', 'preparing', 'ready'];

const UNAVAILABLE_WORDS = 'That pickup time is no longer available. Choose another time.';
const FULL_WORDS = 'That pickup time just filled up. Choose another time.';

const fail = (status, code, error, extra = {}) => Object.assign(new Error(error), { statusCode: status, code, ...extra });
const slotUnavailable = (reason) => ({ status: 409, code: 'SLOT_UNAVAILABLE', message: UNAVAILABLE_WORDS, details: { reason } });
const SLOT_FULL = Object.freeze({ status: 409, code: 'SLOT_FULL', message: FULL_WORDS });

const iso = (ms) => new Date(ms).toISOString();
const at = (ms, zone) => DateTime.fromMillis(ms, { zone, locale: 'en-US' });

/** "9:00 AM – 9:15 AM" where the location is. Across a clock change each end says which time it is in. */
function rangeText(startMs, endMs, zone) {
  const start = at(startMs, zone);
  const end = at(endMs, zone);
  const words = start.offset === end.offset ? 'h:mm a' : 'h:mm a ZZZZ';
  return `${start.toFormat(words)} – ${end.toFormat(words)}`;
}

/** "Sun, Dec 20 · 9:00 AM – 9:15 AM" where the location is (times as ISO text or ms); null without a time or a zone. */
function pickupText(startAt, endAt, zone) {
  const start = new Date(startAt).getTime();
  const end = new Date(endAt).getTime();
  if (!zone || Number.isNaN(start) || Number.isNaN(end)) return null;
  return `${at(start, zone).toFormat('ccc, LLL d')} · ${rangeText(start, end, zone)}`;
}

function dayLabel(dateIso, todayIso, zone) {
  const day = DateTime.fromISO(dateIso, { zone, locale: 'en-US' });
  const ahead = Math.round(day.diff(DateTime.fromISO(todayIso, { zone }), 'days').days);
  const words = day.toFormat('ccc LLL d');
  if (ahead === 0) return `Today · ${words}`;
  return ahead === 1 ? `Tomorrow · ${words}` : words;
}

/**
 * The location's open stretches that touch [fromMs, toMs], whole (never cut at the edges, so a slot grid always starts
 * at the real opening time), in order, with stretches that run into each other joined.
 * For deliveries, consecutive shifts give the shop one uninterrupted time to answer. The hours editor's
 * 23:59 ends at midnight. Pickups still start a new slot grid at the next opening.
 */
function stretches(hours, fromMs, toMs, { joinTouching = false } = {}) {
  // A stretch is under two days long, so one that touches the range starts after fromMs - 2 days.
  const found = openWindows(hours, fromMs - 2 * DAY, toMs + 2 * DAY)
    .filter((w) => w.end > fromMs && w.start <= toMs).sort((a, b) => a.start - b.start);
  const out = [];
  for (const w of found) {
    const last = out[out.length - 1];
    if (last && (w.start < last.end || (joinTouching && w.start === last.end))) last.end = Math.max(last.end, w.end);
    else out.push({ start: w.start, end: w.end });
  }
  return out;
}

/** These open stretches as far as they lie in a batch's window; the same ones without a window. `grid`: they start only where a slot of the shop's own does. */
function within(open, window, step, grid) {
  if (!window) return open;
  const [from, until] = [Date.parse(window.from), Date.parse(window.until)];
  return open.map((w) => {
    const start = Math.max(w.start, from);
    return { start: grid ? w.start + Math.ceil((start - w.start) / step) * step : start, end: Math.min(w.end, until) };
  }).filter((w) => w.end > w.start);
}
/** Whether what else is in a bag beside a batch can't be ordered for later at all. */
const onlyNow = (settings, window) => Boolean(window?.others.length) && !settingsOf.scheduleView(settings).scheduled_pickup_enabled;

/** When the business can next answer an order: now if it is open, else its next opening; null when it never opens. */
function answerFrom(open, nowMs) {
  for (const w of open) {
    if (w.end <= nowMs) continue;
    return Math.max(w.start, nowMs);
  }
  return null;
}

/**
 * The accept deadline of an order for `scheduledMs` (PC-INV-2), or null when the business would have no time to answer:
 * from when it can next answer, plus its accept time (an hour at least for a later day), cut to 5 days from now and to
 * the time preparing must start. `open`: stretches() from now.
 */
function deadlineIn({ open, settings, zone, scheduledMs, prepMinutes, nowMs }) {
  const from = answerFrom(open, nowMs);
  if (from === null) return null;
  const cap = Math.min(nowMs + ACCEPT_WITHIN_MS, scheduledMs - prepMinutes * MINUTE);
  // The business's own accept time must fit; the longer wait for a later day is given only where there is room.
  if (from + settings.accept_timeout_minutes * MINUTE > cap) return null;
  const laterDay = at(scheduledMs, zone).toISODate() > at(nowMs, zone).toISODate();
  const minutes = Math.max(settings.accept_timeout_minutes, laterDay ? LATER_DAY_ACCEPT_MINUTES : 0);
  return Math.min(from + minutes * MINUTE, cap);
}

/**
 * Until when an order for `scheduledMs` can be placed, in ms: before then check() says yes, from then on no. The shop's notice, and its time to
 * answer and to prepare: one that is closed by then has to be asked before it closed. `open`: stretches() from now. Null when it never could.
 */
function lastMoment({ open, settings, scheduledMs, prepMinutes }) {
  const takes = (settings.accept_timeout_minutes + prepMinutes) * MINUTE;
  const answers = open.filter((w) => w.start + takes <= scheduledMs).pop();
  return answers ? Math.min(answers.end, scheduledMs - takes, scheduledMs - settings.min_schedule_lead_minutes * MINUTE) : null;
}

// ── A delivery ───────────────────────────────────────────────
//
// The shop answers an order it brings within 24 hours, and two hours before its window at the latest, whichever comes first (V2.4, M45): the
// buyer waits at home for it, and the card is held meanwhile. Pickup, at the counter or at the car, keeps its own rule above.

const DELIVERY_ANSWER_MS = DAY;
const DELIVERY_BEFORE_MS = 120 * MINUTE;
/** So long a checkout has for its card (orders.sweepUnpaid). The shop's time to answer begins only then. */
const CHECKOUT_MS = 15 * MINUTE;

/** The last moment to answer a delivery, whenever it was ordered: two hours before its window, or when preparing it must start. */
const deliveryLatest = (startMs, prepMinutes) => startMs - Math.max(DELIVERY_BEFORE_MS, prepMinutes * MINUTE);

/**
 * Until when the shop answers a delivery (ms). Its 24 hours run from when the buyer sent the order (`sentMs`), not from when their card was
 * authorized: the buyer read "within 24 hours" before that. A card that takes a while costs the shop those minutes, and nothing moves it later.
 */
const deliveryDeadline = (startMs, prepMinutes, sentMs) => Math.min(sentMs + DELIVERY_ANSWER_MS, deliveryLatest(startMs, prepMinutes));

/** When the buyer sent this order (ms); one that is only being looked at would be sent now. */
const sentAt = (order, nowMs) => { const at = msOf(order.created_at); return Number.isNaN(at) ? nowMs : at; };

/**
 * When a delivery for `startMs` can be ordered, in order: [{ from, until }], in ms. Only while the shop is open for its whole time to answer, in one
 * go, before the deadline an order would get then, also when its card took as long as a checkout has. So none runs out that nobody could
 * have seen. `open`: stretches() that reach to its window; null: always, for a shop that keeps no hours or accepts by itself.
 */
function deliveryAskable({ open, settings, startMs, prepMinutes }) {
  const answer = settings.accept_timeout_minutes * MINUTE;
  const latest = deliveryLatest(startMs, prepMinutes);
  if (!open) return [{ from: -Infinity, until: latest - answer - CHECKOUT_MS }];
  const out = [];
  for (const w of open) {
    const from = w.start + answer - DELIVERY_ANSWER_MS;
    const until = Math.min(w.end, latest) - answer - CHECKOUT_MS;
    // Before the shop's next opening is within the limit nobody can order; a stretch that is too short or too late answers nothing.
    if (until <= from || Math.min(w.end, latest) - w.start < answer) continue;
    const last = out[out.length - 1];
    if (last && from <= last.until) last.until = Math.max(last.until, until);
    else out.push({ from, until });
  }
  return out;
}

/** Whether the shop is open for its whole time to answer a delivery that reaches it at `nowMs` and was sent at `sentMs`. `open`: as for deliveryAskable. */
function deliveryAnswerable({ open, settings, startMs, prepMinutes, nowMs, sentMs = nowMs }) {
  const by = deliveryDeadline(startMs, prepMinutes, sentMs);
  const answer = settings.accept_timeout_minutes * MINUTE;
  return open ? open.some((w) => Math.min(w.end, by) - Math.max(w.start, nowMs) >= answer) : by - nowMs >= answer;
}

/** The place's open stretches for the next `days` days, for the deliveries that start there; null when it keeps no hours. Throws (503) when they can't be read. */
async function openAhead(businessUserId, location, { days, nowMs = Date.now() }) {
  let read;
  try {
    read = await hoursOf(businessUserId, location);
  } catch (_) {
    throw fail(503, 'UNAVAILABLE', "We couldn't load delivery times. Please try again.");
  }
  return read ? stretches(read.hours, nowMs, nowMs + days * DAY, { joinTouching: true }) : null;
}

/**
 * Whether a delivery whose card was authorized just now can still be answered in time. Where its hours can't be read only the clock says no:
 * it isn't ended on a guess. `byItself`: the shop accepts this one without a tap, whatever its hours.
 */
async function stillAnswerable(order, settings, { byItself = false, nowMs = Date.now() } = {}) {
  const startMs = Date.parse(order.scheduled_for_at);
  const prepMinutes = order.prep_minutes || settings.default_prep_minutes;
  const sentMs = sentAt(order, nowMs);
  if (!deliveryAnswerable({ open: null, settings, startMs, prepMinutes, nowMs, sentMs })) return false;
  try {
    const read = byItself ? null : await hoursOf(order.business_user_id, { id: order.location_id });
    return deliveryAnswerable({ open: read ? stretches(read.hours, nowMs, startMs, { joinTouching: true }) : null, settings, startMs, prepMinutes, nowMs, sentMs });
  } catch (_) {
    return true;
  }
}

/**
 * When the team is reminded of a delivery nobody answered (ms): an hour before the end of the last time it is open before the deadline, so
 * that somebody is there; two minutes after that time began, where it is shorter. Throws when the hours can't be read. `known`: a Map that
 * keeps each place's hours for one run over many orders.
 */
async function deliveryReminderAt(order, known = new Map()) {
  const [placed, deadline] = [Date.parse(order.placed_at), Date.parse(order.accept_deadline_at)];
  const place = `${order.business_user_id}:${order.location_id}`;
  if (!known.has(place)) known.set(place, hoursOf(order.business_user_id, { id: order.location_id }));
  const read = await known.get(place);
  const last = read ? stretches(read.hours, placed, deadline, { joinTouching: true }).filter((w) => w.start < deadline).pop() : null;
  const [from, until] = last ? [Math.max(last.start, placed), Math.min(last.end, deadline)] : [placed, deadline];
  return Math.max(from + 2 * MINUTE, until - 60 * MINUTE);
}

/** The hours a location is scheduled by: { hours, zone }, or null when it keeps none (or nobody knows where it is). */
async function hoursOf(businessUserId, location) {
  if (!location?.id) return null;
  const hours = await loadBusinessHours(businessUserId, location.id);
  if (!hours || hours.location_id !== location.id || !hours.timezone) return null;
  return { hours, zone: hours.timezone };
}

/** The furthest instant a pickup may start: as many days ahead as the business allows, by its own calendar. */
const horizon = (settings, zone, nowMs) => at(nowMs, zone).plus({ days: settings.max_schedule_days }).toMillis();

/** How many orders hold each slot in [fromMs, toMs]: Map(start ms → count). Throws (503) when it can't be read. */
async function slotCounts(businessUserId, locationId, fromMs, toMs) {
  const { data, error } = await supabaseAdmin.rpc('business_pickup_slot_counts', {
    p_business_user_id: businessUserId, p_location_id: locationId, p_from: iso(fromMs), p_to: iso(toMs),
  });
  if (error) throw fail(503, 'UNAVAILABLE', "We couldn't load pickup times. Please try again.");
  return new Map((data || []).map((row) => [Date.parse(row.scheduled_for_at), Number(row.orders) || 0]));
}

/**
 * The pickup times a buyer can choose (wire contract 4.2). `settings`: the business's, resolved; `location`: its
 * pickup location ({ id, timezone }) or null; `days`: how many days to list (cut to the business's own);
 * `prepMinutes`: what the bag takes to prepare, where the caller knows it is longer than the business's usual (the
 * rule `check` holds a time to), so no time is listed that this bag could not have. `last`: with each time `order_by`, until when it can be ordered.
 * `window`: the one the batches in the bag share (batch.sharedWindow), or null. `none`: something in the bag can't be ordered, so there is no time for it.
 */
async function list({ businessUserId, settings, location, days = null, prepMinutes = null, last = false, nowMs = Date.now(), window = null, none = false }) {
  const on = (window ? settings.ordering_enabled : settingsOf.scheduleView(settings).scheduled_pickup_enabled) && !settingsOf.pausedUntil(settings, nowMs);
  const read = on ? await hoursOf(businessUserId, location) : null;
  const zone = read?.zone || location?.timezone || null;
  const head = {
    scheduled_pickup_enabled: on,
    timezone: zone,
    max_schedule_days: settings.max_schedule_days,
    slot_interval_minutes: settings.slot_interval_minutes,
    min_schedule_lead_minutes: settings.min_schedule_lead_minutes,
    location_id: location?.id || null,
    server_time: iso(nowMs),
    ...(window ? { pickup_window: { from: window.from, until: window.until, order_until: window.order_until, no_shared_time: window.clash || onlyNow(settings, window) } } : {}),
  };
  if (none || !on || !read || (window && (window.clash || onlyNow(settings, window) || Date.parse(window.order_until) <= nowMs))) return { ...head, days: [] };

  const step = settings.slot_interval_minutes * MINUTE;
  const wanted = Number.isSafeInteger(days) && days >= 1 ? Math.min(days, settings.max_schedule_days) : settings.max_schedule_days;
  // What is in the bag beside a batch keeps the shop's own notice and days ahead.
  const byShop = !window || window.others.length > 0;
  const lastStart = !byShop ? Date.parse(window.until) : at(nowMs, zone).plus({ days: wanted }).toMillis();
  const open = stretches(read.hours, nowMs, lastStart + step);
  const from = window ? nowMs : answerFrom(open, nowMs);
  // No slot at all when the business cannot answer within the 5 days a card hold allows.
  if (from === null || from + settings.accept_timeout_minutes * MINUTE > nowMs + ACCEPT_WITHIN_MS) return { ...head, days: [] };
  const prep = Number.isSafeInteger(prepMinutes) && prepMinutes > 0 ? prepMinutes : settings.default_prep_minutes;
  const firstStart = Math.max(!byShop ? 0 : nowMs + settings.min_schedule_lead_minutes * MINUTE,
    from + (settings.accept_timeout_minutes + prep) * MINUTE);

  const starts = [];
  for (const w of within(open, window, step, Boolean(settings.max_orders_per_slot))) {
    for (let t = w.start; t + step <= w.end && t <= lastStart; t += step) if (t >= firstStart) starts.push(t);
  }
  if (!starts.length) return { ...head, days: [] };
  const limit = settings.max_orders_per_slot;
  const taken = limit ? await slotCounts(businessUserId, location.id, starts[0], starts[starts.length - 1]) : new Map();

  // A batch has its own last moment; a shop that is closed until then can answer all the same (check).
  const orderBy = (t) => {
    if (!window) return lastMoment({ open, settings, scheduledMs: t, prepMinutes: prep }) ?? nowMs;
    return Math.min(Date.parse(window.order_until), t - (settings.accept_timeout_minutes + prep) * MINUTE, byShop ? t - settings.min_schedule_lead_minutes * MINUTE : Infinity);
  };
  const today = at(nowMs, zone).toISODate();
  const byDay = new Map();
  for (const t of starts) {
    const date = at(t, zone).toISODate();
    if (!byDay.has(date)) byDay.set(date, { date, label: dayLabel(date, today, zone), slots: [] });
    byDay.get(date).slots.push({
      start_at: iso(t), end_at: iso(t + step), label: rangeText(t, t + step, zone), available: !limit || (taken.get(t) || 0) < limit,
      ...(last ? { order_by: iso(orderBy(t)) } : {}),
    });
  }
  return { ...head, days: [...byDay.values()] };
}

// The list as last worked out, for 30 seconds: it is the same for everyone who asks the same thing, and a busy shop's
// page asks once. Held by this server alone, so another server's copy is up to 30 seconds behind a change.
const KEPT_MS = 30 * 1000;
const KEPT_MOST = 500;
const kept = new Map();

/** `read()`'s answer for this business and `ask` (what else was asked, as text), read again once it is 30 seconds old. */
async function keptList(businessUserId, ask, read) {
  const key = `${String(businessUserId).toLowerCase()}:${ask}`;
  let held = kept.get(key);
  if (!held || Date.now() - held.at >= KEPT_MS) {
    held = { at: Date.now(), body: await read() };
    if (kept.size >= KEPT_MOST) kept.clear();
    kept.set(key, held);
  }
  return held.body;
}

/** The business changed what its pickup times are worked out from (its settings, its hours): its lists are read again. */
function forget(businessUserId) {
  const mine = `${String(businessUserId).toLowerCase()}:`;
  for (const key of kept.keys()) if (key.startsWith(mine)) kept.delete(key);
}

/** A time a request sent, in ms; null for none. Throws 400 for what is no time. */
function timeOf(value, field) {
  if (value === undefined || value === null || value === '') return null;
  const ms = typeof value === 'string' && value.length <= 40 ? Date.parse(value) : NaN;
  if (Number.isNaN(ms)) throw fail(400, 'VALIDATION', 'Choose a pickup time.', { field });
  return ms;
}

/** The pickup time a request asks for: { startMs, endMs (or null) }, or null for an order for now. Throws 400. */
function asked(body) {
  const startMs = timeOf(body?.scheduled_for_at, 'scheduled_for_at');
  const endMs = timeOf(body?.pickup_window_end_at, 'pickup_window_end_at');
  if (startMs === null && endMs !== null) throw fail(400, 'VALIDATION', 'Choose a pickup time.', { field: 'scheduled_for_at' });
  return startMs === null ? null : { startMs, endMs };
}

/**
 * Whether the time asked for is a slot this order can have now. Answers { slot } or { refusal } (a 409 the caller
 * raises, or lists as a preview warning). `slot`: { scheduled_for_at, pickup_window_end_at, timezone, text,
 * accept_deadline_at, accept_within_minutes: how long the shop has, where its time runs from the order }. `prepMinutes`: what this bag takes to prepare. Whether the slot is full is not asked here.
 * `window`: the one the batches in the bag share, or null.
 */
async function check({ businessUserId, settings, location, want, prepMinutes, nowMs = Date.now(), window = null }) {
  if (window?.clash) return { refusal: batches.clashRefusal(window) };
  if (onlyNow(settings, window)) return { refusal: batches.onlyNowRefusal(window) };
  if (!window && !settingsOf.scheduleView(settings).scheduled_pickup_enabled) return { refusal: slotUnavailable('scheduling_off') };
  const read = await hoursOf(businessUserId, location);
  if (!read) return { refusal: slotUnavailable('not_a_slot') };
  const { zone } = read;
  const step = settings.slot_interval_minutes * MINUTE;
  const { startMs } = want;
  if (want.endMs !== null && want.endMs !== startMs + step) return { refusal: slotUnavailable('not_a_slot') };
  if (window) {
    if (startMs < Date.parse(window.from) || startMs + step > Date.parse(window.until)) return { refusal: batches.timeRefusal(window) };
    if (startMs <= nowMs) return { refusal: slotUnavailable('too_soon') };
  }
  if (!window || window.others.length) {
    if (startMs < nowMs + settings.min_schedule_lead_minutes * MINUTE) return { refusal: slotUnavailable('too_soon') };
    if (startMs > horizon(settings, zone, nowMs)) return { refusal: slotUnavailable('too_far') };
  }
  const open = stretches(read.hours, nowMs, startMs + step);
  const inside = within(open, window, step, Boolean(settings.max_orders_per_slot)).find((w) => startMs >= w.start && startMs + step <= w.end);
  if (!inside || (startMs - inside.start) % step !== 0) return { refusal: slotUnavailable('not_a_slot') };
  const cap = Math.min(nowMs + ACCEPT_WITHIN_MS, startMs - prepMinutes * MINUTE);
  // For a batch, a shop that is closed until then has as long as any order may wait (as acceptDeadline gives it).
  const longest = window && cap - nowMs >= settings.accept_timeout_minutes * MINUTE ? cap : null;
  const deadline = deadlineIn({ open, settings, zone, scheduledMs: startMs, prepMinutes, nowMs }) ?? longest;
  if (deadline === null) return { refusal: slotUnavailable('too_soon') };
  // An open shop answers within so many minutes of the order; else by a time that stands still, from its next opening or before it is prepared.
  const later = nowMs + 5 * MINUTE;
  const stands = (deadlineIn({ open, settings, zone, scheduledMs: startMs, prepMinutes, nowMs: later }) ?? (window ? Math.min(later + ACCEPT_WITHIN_MS, startMs - prepMinutes * MINUTE) : null)) === deadline;
  return {
    slot: {
      scheduled_for_at: iso(startMs), pickup_window_end_at: iso(startMs + step), timezone: zone,
      text: pickupText(startMs, startMs + step, zone), accept_deadline_at: iso(deadline),
      accept_within_minutes: stands ? null : Math.round((deadline - nowMs) / MINUTE),
    },
  };
}

/** Whether a slot already holds as many orders as the business takes (a read; the database decides at placing). */
async function isFull({ businessUserId, settings, location, slot }) {
  if (!settings.max_orders_per_slot) return false;
  const start = Date.parse(slot.scheduled_for_at);
  return ((await slotCounts(businessUserId, location.id, start, start)).get(start) || 0) >= settings.max_orders_per_slot;
}

/**
 * The accept deadline of a scheduled order that reaches the business now (its card was just authorized), as an ISO
 * time. Never null: where the hours can't be read, or leave no room for the business's whole accept time (its card took
 * a while), the order waits as long as any scheduled order may (5 days, or until preparing must start), never only
 * minutes at a closed shop. One with no time left at all gets a minute, and then expires like any other.
 * A delivery has a rule of its own (deliveryDeadline), and nothing makes it later: it can lie behind `nowMs`, and then the order is over.
 */
async function acceptDeadline(order, settings, nowMs = Date.now()) {
  const scheduledMs = Date.parse(order.scheduled_for_at);
  const prepMinutes = order.prep_minutes || settings.default_prep_minutes;
  if (order.fulfillment_mode === 'local_delivery') return iso(deliveryDeadline(scheduledMs, prepMinutes, sentAt(order, nowMs)));
  const cap = Math.min(nowMs + ACCEPT_WITHIN_MS, scheduledMs - prepMinutes * MINUTE);
  let deadline = null;
  try {
    const read = await hoursOf(order.business_user_id, { id: order.location_id });
    if (read) {
      deadline = deadlineIn({ open: stretches(read.hours, nowMs, scheduledMs), settings, zone: read.zone, scheduledMs, prepMinutes, nowMs });
    }
  } catch (_) { /* hours unread: the longest wait, below */ }
  return iso(Math.max(deadline === null ? cap : deadline, nowMs + MINUTE));
}

/**
 * From when the business could answer a scheduled order that reached it (ms): when it was placed if the shop was open
 * then, else its next opening after that. Null when its hours can't say. Throws when they can't be read.
 */
async function answerableFrom(order) {
  const placed = Date.parse(order.placed_at);
  const read = await hoursOf(order.business_user_id, { id: order.location_id });
  if (!read || Number.isNaN(placed)) return null;
  return answerFrom(stretches(read.hours, placed, placed + ACCEPT_WITHIN_MS), placed);
}

/** When preparing a scheduled order must start (ms), or null for an order for now. */
function prepStartMs(order) {
  const scheduled = order?.scheduled_for_at ? Date.parse(order.scheduled_for_at) : NaN;
  return Number.isNaN(scheduled) ? null : scheduled - (order.prep_minutes || 0) * MINUTE;
}

/** A time in ms, from its text or from a Date, which Date.parse would cut to the second; NaN for none and for "infinity". */
const msOf = (at) => (at instanceof Date ? at.getTime() : at ? Date.parse(at) : NaN);

/**
 * The earliest a prepaid scheduled order's money may be paid out (PC-INV-1): 48 hours after its pickup window ends,
 * and 48 hours after the charge when that is later. An ISO time; null for an order for now.
 */
function payoutAfter(order, capturedAt = null) {
  const end = msOf(order?.pickup_window_end_at);
  if (!order?.scheduled_for_at || Number.isNaN(end)) return null;
  const captured = msOf(capturedAt);
  return iso(Math.max(end, Number.isNaN(captured) ? end : captured) + PAYOUT_AFTER_PICKUP_MS);
}

module.exports = {
  list, keptList, forget, asked, check, isFull, acceptDeadline, answerableFrom, prepStartMs, msOf, payoutAfter, pickupText, slotCounts, SLOT_FULL, COUNTED, PREP_ALERT_MINUTES,
  LATER_DAY_ACCEPT_MINUTES, ACCEPT_WITHIN_MS, CHECKOUT_MS, DELIVERY_ANSWER_MS, deliveryAskable, openAhead, stillAnswerable, deliveryReminderAt,
  // For the checks of this module alone.
  _internals: { deliveryDeadline, deliveryAnswerable, stretches, answerFrom, deadlineIn, lastMoment, dayLabel, rangeText },
};
