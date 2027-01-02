'use strict';

/**
 * Which of the things an item search found can be picked up by the time, or on the day, that was asked for (askedTime.js), when, and until when
 * it can be ordered for then. By what the
 * shop's own page and its checkout go by: whether it takes orders now, its opening hours, how long the thing takes to make, how
 * long the shop has to answer, and the pickup times it offers. It is a promise of nobody's: the shop still has to say yes.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const settingsOf = require('../businessCommerce/settings');
const pickupSlots = require('../businessCommerce/pickupSlots');
const batches = require('../businessCommerce/batch');
const { looksFirst } = require('../businessCommerce/storefront');
const { payoutAccountReady, readByIds } = require('../businessMoney/shared');
const { loadBusinessHours } = require('../scheduling/businessHours');
const { dayWords, fullClock, inZone } = require('../ai/plainTimes');

const MINUTE = 60 * 1000;
// Looked at in the search's own order, so many shops at a time, and no longer than this.
const AT_ONCE = 8;
const LOOK_MS = 4000;
// To choose and to pay in, and on the way there.
const SPARE_MS = 10 * MINUTE;

/** Of these pickup times the first one of the day it is wanted, else the first of the last day before it. */
function slotFor(slots, zone) {
  const dayOf = (slot) => inZone(slot.start_at, zone).toISODate();
  const last = slots.length ? dayOf(slots[slots.length - 1]) : null;
  return slots.find((slot) => dayOf(slot) === last) || null;
}

/** "Order before 3:45 PM on Saturday": until when the last of these pickup times can be ordered. */
function orderBefore(slots, now) {
  const at = inZone(slots[slots.length - 1].order_by, now.zoneName);
  const day = dayWords(at, now);
  return { order_by: at.toUTC().toISO(), order_by_text: `Order before ${fullClock(at)} ${/^to/.test(day) ? day : `on ${day}`}` };
}

/**
 * When it could be picked up at this place: { text, day, order_by?, order_by_text?, slot? }, or null when not by then, or not `from` then on. Throws when the
 * shop's times can't be read. `slot`: the pickup time itself. `timed`: only such a time will do, not "ready in a while" (then `cards` and `hoursOf` aren't needed).
 */
async function readyAt({ item, settings, cards, place, from: earliest, by, now, hoursOf, timed = false }) {
  const prep = item.prep_minutes || settings.default_prep_minutes;
  const nowMs = now.toMillis();
  // Over, a batch has no time at all, not the shop's ordinary ones.
  if (batches.isOver(item, nowMs)) return null;
  const window = batches.sharedWindow([item], nowMs);
  const { days } = await pickupSlots.list({
    businessUserId: item.business_user_id, settings, location: { id: place.id, timezone: place.timezone },
    days: Math.max(1, Math.ceil(by.diff(now, 'days').days)), prepMinutes: Math.max(prep, settings.default_prep_minutes), last: true, nowMs, window,
  });
  const slots = days.flatMap((day) => day.slots).filter((one) => one.available && Date.parse(one.end_at) <= by.toMillis()
    && Date.parse(one.start_at) >= Math.max(nowMs + SPARE_MS, earliest ? earliest.toMillis() : 0));
  // Wanted on a day, or on one of two: the first there is.
  const slot = earliest ? slots[0] : slotFor(slots, now.zoneName);
  const from = slot && inZone(slot.start_at, now.zoneName);
  const later = from && !from.hasSame(now, 'day');
  const until = () => orderBefore(slots.filter((one) => inZone(one.start_at, now.zoneName).hasSame(from, 'day')), now);
  // Wanted another day, a pickup time of that day is nearer to it than one today.
  if (later) return { text: `Pickup ${dayWords(from, now)} from ${fullClock(from)}`, day: from.toISODate(), ...until(), slot };
  // A batch has no other time than its own.
  if (window || timed) return from ? { text: `Pickup today from ${fullClock(from)}`, day: from.toISODate(), ...until(), slot } : null;

  const answer = settings.auto_accept_prepaid && cards && !looksFirst(item) ? 0 : settings.accept_timeout_minutes;
  const ready = now.plus({ minutes: prep + answer });
  if (ready.toMillis() + SPARE_MS <= by.toMillis() && (!earliest || ready >= earliest)) {
    const hours = await hoursOf(item.business_user_id, place.id);
    // Lazily: ideas/places.js reads the business map.
    const open = hours && hours.location_id === place.id ? require('../ideas/places').openStretch(hours, now) : null;
    if (open && (!open.until || open.until >= ready)) return { text: `Ready by about ${ready.hasSame(now, 'day') ? '' : `${dayWords(ready, now)} at `}${fullClock(ready)}`, day: ready.toISODate() };
  }
  return from ? { text: `Pickup today from ${fullClock(from)}`, day: from.toISODate(), ...until() } : null;
}

/**
 * @param {object[]} items  in the order they are shown, each one that can be ordered
 * @param {{ from?: object|null, by: object, now: object, placesAt: (item: object) => object[] }} ask  luxon times where they look; `from`: not before then; `placesAt`: the places that sell it, the nearest first
 * @returns {Promise<Map<string, { text: string, order_by?: string, order_by_text?: string, place: object }>>} item id → when, and at which of them; without those that can't be ready
 * @throws when the shops couldn't be read, or not all in time while none had fitted: "nothing" would not be true
 */
async function readyBy(items, { from = null, by, now, placesAt }) {
  const until = Date.now() + LOOK_MS;
  const profiles = await readByIds([...new Set(items.map((item) => item.business_user_id))], (ids) => supabaseAdmin.from('BusinessProfile')
    .select('business_user_id, commerce_settings').in('business_user_id', ids));
  const settings = new Map(profiles.map((row) => [row.business_user_id, settingsOf.resolve(row.commerce_settings)]));
  const kept = new Map();
  const once = (key, read) => { if (!kept.has(key)) kept.set(key, read()); return kept.get(key); };
  const hoursOf = (shop, place) => once(`hours:${place}`, () => loadBusinessHours(shop, place));

  const shops = new Map();
  for (const item of items) shops.set(item.business_user_id, [...(shops.get(item.business_user_id) || []), item]);
  const found = new Map();
  let unread = null;
  const lookAt = async ([shopId, things]) => {
    const own = settings.get(shopId);
    if (!own?.ordering_enabled || settingsOf.pausedUntil(own, now.toMillis())) return;
    const { prepaid_available: cards, pay_at_pickup_available: counter, pay_at_pickup_cap_cents: most } = settingsOf.publicView(own, { payoutReady: await payoutAccountReady(shopId) });
    await Promise.all(things.map(async (item) => {
      // Not one that is only delivered, nor one there is no way to pay for.
      if ((item.fulfillment_modes?.length && !item.fulfillment_modes.includes('pickup')) || !(cards || (counter && item.price_cents <= most))) return;
      for (const place of placesAt(item)) {
        // The same for everything there that takes as long.
        // eslint-disable-next-line no-await-in-loop -- the next place only when this one can't
        const when = await once(`${place.id}:${item.prep_minutes || 0}:${batches.batchOf(item) ? item.id : ''}`, () => readyAt({ item, settings: own, cards, place, from, by, now, hoursOf }));
        if (when) { found.set(item.id, { ...when, place }); return; }
      }
    }));
  };
  const waiting = [...shops];
  while (waiting.length) {
    if (Date.now() > until) { unread = new Error('Out of time looking at when things could be ready'); break; }
    // One shop whose times can't be read takes nothing from the others.
    // eslint-disable-next-line no-await-in-loop -- a few shops at a time
    await Promise.all(waiting.splice(0, AT_ONCE).map((shop) => lookAt(shop).catch((err) => { unread = err; })));
  }
  if (unread && !found.size) throw unread;
  return found;
}

module.exports = { readyBy, readyAt, orderBefore };
