'use strict';

/**
 * A pickup time asked for in `build_order_handoff` (`scheduled_for_at`), checked by the rules an order is checked by
 * (services/businessCommerce/pickupSlots.js): a slot the business offers now, with time left to answer and prepare.
 * Nothing is held: the person confirms the time in their bag, and it is checked again when they order.
 *
 * Answers { slot } for a time that can be had, else { warning } saying why not, with the nearest times that can, since
 * an assistant has no other way to see them.
 */

const { DateTime } = require('luxon');
const pickupSlots = require('../services/businessCommerce/pickupSlots');
const batches = require('../services/businessCommerce/batch');
const { hasOpenTimes, locationZone } = require('../services/scheduling/businessHours');
const settingsOf = require('../services/businessCommerce/settings');
const { toolError } = require('./results');

const SUGGESTIONS = 3;
// A date and time that says its time zone. Without one, "10:00" would be read as the server's own.
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})$/i;

/** A time as links and answers write it: UTC, to the second, with Z. */
const instant = (value) => new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z');

const WHY = {
  scheduling_off: "This business doesn't take orders for a later pickup time.",
  too_soon: 'That pickup time is too soon for this business.',
  too_far: 'That pickup time is further ahead than this business takes orders for.',
  not_a_slot: "That isn't one of this business's pickup times.",
};

/**
 * How many days ahead a pickup can be chosen at this business, or null where it can't be (`scheduled_pickup_days`).
 * A time is a slot inside the pickup location's opening hours, in its time zone: a business that turned later pickups
 * on but keeps no hours has no time to offer, and is not said to. `place`: business.mainLocation's answer.
 */
function daysAhead(store, place) {
  if (store?.scheduled_pickup_enabled !== true || !place?.row) return null;
  // The two things pickupSlots needs of a location (scheduling/businessHours.js loadBusinessHours).
  const offers = hasOpenTimes({ hours: place.hours, special: place.special }) && Boolean(locationZone(place.row));
  return offers ? store.max_schedule_days : null;
}

/** The offered times nearest to the one asked for, soonest first, that this bag can have. None when they can't be read. */
async function nearest({ businessUserId, settings, location, startMs, prepMinutes, window }) {
  try {
    const listed = await pickupSlots.list({ businessUserId, settings, location, prepMinutes, window });
    return listed.days.flatMap((day) => day.slots).filter((slot) => slot.available)
      .map((slot) => ({ ms: Date.parse(slot.start_at), away: Math.abs(Date.parse(slot.start_at) - startMs) }))
      .sort((a, b) => a.away - b.away || a.ms - b.ms).slice(0, SUGGESTIONS)
      .sort((a, b) => a.ms - b.ms)
      .map(({ ms }) => ({
        start_at: instant(ms), local_label: DateTime.fromMillis(ms, { zone: listed.timezone, locale: 'en-US' }).toFormat('ccc LLL d, h:mm a'),
      }));
  } catch {
    return [];
  }
}

/**
 * @param {{ value?: string, businessUserId: string, settings: object, location: { id: string, timezone: string }|null,
 *   prepMinutes: number, window?: object|null }} asked
 * @returns {Promise<{ slot: { startAt: string, text: string } } | { warning: object } | null>}
 * @throws the tool error VALIDATION for a value that is no time, and whatever reading the hours throws
 */
async function checkTime({ value, businessUserId, settings, location, prepMinutes, window = null }) {
  const immediate = value === undefined;
  if (immediate && !window) return null;
  // Date.parse alone can silently carry a nonexistent February date into March.
  const startMs = immediate ? Date.now() : Date.parse(value);
  if (!immediate && (!INSTANT.test(value) || !Number.isFinite(startMs) || !DateTime.fromISO(value, { setZone: true }).isValid)) {
    throw toolError('VALIDATION', "scheduled_for_at must be a date and time with its time zone, like '2026-12-20T17:00:00Z' or '2026-12-20T09:00:00-08:00'.");
  }
  // A paused business takes no order at all, for now or for later; the tool says that in a warning of its own.
  const refuse = async (code, message, suggest) => {
    const times = suggest ? await nearest({ businessUserId, settings, location, startMs, prepMinutes, window }) : [];
    return { warning: { code,
      message: `${message}${times.length ? ' Ask the person to choose one of the available times.' : ''}`,
      ...(times.length ? { available_times: times } : {}) } };
  };
  if (settingsOf.pausedUntil(settings)) return immediate ? null : refuse('SCHEDULED_TIME_UNAVAILABLE', 'No pickup time can be chosen while this business has paused orders.', false);
  // A batch can have its own hours even when the shop does not normally schedule pickups.
  // Mixed bags must also fit the other items. Check the same window as the order preview.
  const { slot, refusal } = immediate
    ? { refusal: batches.nowRefusal(window, prepMinutes, { later: settingsOf.scheduleView(settings).scheduled_pickup_enabled }) }
    : await pickupSlots.check({ businessUserId, settings, location, want: { startMs, endMs: null }, prepMinutes, window });
  if (refusal) {
    if (refusal.code === 'NO_SHARED_PICKUP_TIME') return refuse(refusal.code, "These items can't be picked up together. Order them separately.", false);
    if (refusal.code === 'PICKUP_TIME_NEEDED') return refuse(refusal.code, 'Choose a pickup time that works for every item in the bag.', true);
    const reason = refusal.details?.reason;
    if (reason === 'scheduling_off') return refuse('SCHEDULED_PICKUP_UNAVAILABLE', WHY.scheduling_off, false);
    return refuse('SCHEDULED_TIME_UNAVAILABLE', WHY[reason] || WHY.not_a_slot, true);
  }
  if (immediate) return null;
  if (await pickupSlots.isFull({ businessUserId, settings, location, slot })) {
    return refuse('SCHEDULED_TIME_UNAVAILABLE', 'That pickup time is full.', true);
  }
  return { slot: { startAt: instant(slot.scheduled_for_at), text: slot.text } };
}

module.exports = { daysAhead, checkTime };
