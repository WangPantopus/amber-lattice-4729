'use strict';

// ============================================================
// Extras a customer can add to a business's service when they book it: a beard trim with a haircut, each with its own minutes
// and price. The business keeps the list in the service's own private details. A booking keeps what was chosen, as it was that
// moment, in its policy_snapshot.add_ons.
//
// There is one sum and it is worked out here: `withAddOns` answers the same service, longer and dearer. Everything after it
// (the times, the deposit, the coupon, the card, the bill, a refund) reads that service, so nothing adds twice.
// Off until BOOKING_ADD_ONS=1. A booking made with add-ons keeps showing them after it is switched off.
// ============================================================

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { money } = require('../businessMoney/shared');
const { schedulingOn } = require('./schedulingShared');

/** Where the list is kept in the service's details (businessCommerce/batch.js ownDetails keeps it through every other save). */
const DETAIL = 'add_ons';
// A class's price is for a seat and its start is shared, so it has none.
const KINDS = new Set(['service', 'rental']);
const MOST = 12;
const MOST_MINUTES = 480;
const MOST_CENTS = 1000000;
// The longest booking there is (EventType.durations).
const LONGEST = 1440;

const addOnsOn = (env = process.env) => String(env.BOOKING_ADD_ONS || '').trim() === '1' && schedulingOn();
const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code, safe: true });
const whole = (value, most) => Number.isSafeInteger(value) && value >= 0 && value <= most;
const sameName = (one, other) => one.trim().toLowerCase() === other.trim().toLowerCase();

/** The add-ons a list holds that can be used; anything odd in it is left out. */
const clean = (list) => (Array.isArray(list) ? list : []).filter((one) => one && typeof one.id === 'string' && one.id
  && typeof one.name === 'string' && one.name.trim() && whole(one.minutes, MOST_MINUTES) && whole(one.price_cents, MOST_CENTS));

/** What the business keeps for a service, those it has paused included. */
const listOf = (item) => clean(item?.details?.[DETAIL]);
/** What a booking was made with. */
const chosenOf = (booking) => clean(booking?.policy_snapshot?.add_ons);

// ── Words ────────────────────────────────────────────────────

/** "Haircut + Beard trim", or "Haircut + 3 add-ons": short enough for a notice's title. */
function withNames(name, list) {
  const names = clean(list).map((one) => one.name);
  if (!name || !names.length) return name;
  return `${name} + ${names.length === 1 ? names[0] : `${names.length} add-ons`}`;
}

/** "Beard trim, Hot towel and Color", or null. */
function namesText(list) {
  const names = clean(list).map((one) => one.name);
  if (!names.length) return null;
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** "Haircut with Beard trim and Hot towel", for a bill. */
const inFull = (name, list) => (name && namesText(list) ? `${name} with ${namesText(list)}` : name);

/** What was added to a booking, for an answer about it: names and minutes. Prices are in its money, for whoever may read that. */
const named = (booking) => {
  const list = chosenOf(booking);
  return list.length ? { add_ons: list.map(({ name, minutes }) => ({ name, minutes })) } : {};
};

const view = (one) => ({ id: one.id, name: one.name, minutes: one.minutes, price_cents: one.price_cents,
  price_text: one.price_cents ? money(one.price_cents) : 'Free', minutes_text: one.minutes ? `+${one.minutes} min` : null });

/**
 * What a booking with add-ons costs, line by line: the service, each add-on, and the coupon taken off. They add up to its price.
 * Empty for any other booking, and for one whose lines would not add up.
 * @returns {{ key: string, label: string, cents: number, text: string }[]}
 */
function priceLines(policy, serviceName) {
  const list = clean(policy?.add_ons);
  const price = policy?.total_cents ?? policy?.price_cents;
  const off = policy?.coupon?.discount_cents || 0;
  if (!list.length || !Number.isSafeInteger(price)) return [];
  const service = price + off - list.reduce((sum, one) => sum + one.price_cents, 0);
  if (service < 0) return [];
  const line = (key, label, cents) => ({ key, label, cents, text: money(cents) });
  return [
    line('service', serviceName || 'Service', service),
    ...list.map((one) => line('add_on', one.name, one.price_cents)),
    ...(off ? [line('coupon', `Pantopus coupon${policy.coupon.label ? `, ${policy.coupon.label}` : ''}`, -off)] : []),
  ];
}

// ── Choosing them ────────────────────────────────────────────

const ITEM = 'id, kind, status, price_cents, details';

/** True for a service that can have add-ons: a business's own, for one person at a time, at one price, in dollars. */
const mayHave = (eventType) => eventType?.owner_type === 'business' && Boolean(eventType.catalog_item_id)
  && eventType.assignment_mode !== 'group' && eventType.price_cents > 0 && String(eventType.currency || 'USD').toUpperCase() === 'USD';

const offered = (item) => (KINDS.has(item?.kind) && item.status === 'active' ? listOf(item).filter((one) => !one.paused) : []);

/** What a customer can add to this service now; empty while the switch is off. Throws when it can't be read. */
async function offeredOn(eventType) {
  if (!addOnsOn() || !mayHave(eventType)) return [];
  const { data, error } = await supabaseAdmin.from('BusinessCatalogItem').select(ITEM)
    .eq('id', eventType.catalog_item_id).eq('business_user_id', eventType.owner_id).maybeSingle();
  if (error) throw fail(503, 'UNAVAILABLE', "We couldn't load this service. Please try again in a moment.");
  return offered(data);
}

const ownDurations = (eventType) => eventType.durations || [eventType.default_duration];

/**
 * The same service with what the customer added: every length it has is longer by theirs, and its price is the whole sum. Its
 * `added` ({ list, minutes }) says what is in it. Without any, the service itself. Throws when one isn't offered any more.
 * Call it before the coupon (pricedWithCoupon), which comes off the whole sum.
 * `late`: that refusal comes back as `added.gone` in place of being thrown, for who looks first for a booking they already
 * have with these same ones (asKept). Nothing may be booked from that answer.
 */
async function withAddOns(eventType, ids, { late = false } = {}) {
  const asked = [...new Set((ids || []).map(String))];
  if (!asked.length) return eventType;
  const there = await offeredOn(eventType);
  const chosen = there.filter((one) => asked.includes(one.id));
  if (chosen.length !== asked.length) {
    const gone = fail(409, 'ADD_ONS_CHANGED', "Something you added isn't offered any more. Look at the add-ons again before you book.");
    if (!late) throw gone;
    return { ...eventType, added: { list: asked.map((id) => ({ id, name: id, minutes: 0, price_cents: 0 })), minutes: 0, gone } };
  }
  const minutes = chosen.reduce((sum, one) => sum + one.minutes, 0);
  const durations = ownDurations(eventType).map((length) => length + minutes);
  if (Math.max(...durations, eventType.default_duration + minutes) > LONGEST) {
    throw fail(422, 'ADD_ONS_TOO_LONG', 'That is too long for one visit. Take an add-on off.');
  }
  return {
    ...eventType, durations, default_duration: eventType.default_duration + minutes,
    price_cents: eventType.price_cents + chosen.reduce((sum, one) => sum + one.price_cents, 0),
    added: { list: chosen.map(({ id, name, minutes: length, price_cents: cents }) => ({ id, name, minutes: length, price_cents: cents })), minutes },
  };
}

/** The visit's length for the service's own length that was asked for: a page sends that one, and the add-ons come on top here. */
const lengthWith = (eventType, minutes) => (Number.isFinite(minutes) ? minutes + (eventType.added?.minutes || 0) : undefined);

/** The service's own lengths, as its page says them. */
const ownLengths = (eventType) => (eventType.added ? {
  durations: ownDurations(eventType).map((length) => length - eventType.added.minutes),
  default_duration: eventType.default_duration - eventType.added.minutes,
  total_duration_min: eventType.default_duration,
} : {});

/** True when a booking was made with just the add-ons chosen now, whatever they cost by now. */
function sameAddOns(booking, eventType) {
  const ids = (list) => clean(list).map((one) => one.id).sort().join();
  return ids(booking?.policy_snapshot?.add_ons) === ids(eventType?.added?.list);
}

/**
 * The service at the price a booking with these same add-ons was made at, before its coupon: what to compare that booking
 * with when it is asked for again. The service itself for any other booking.
 */
function asAgreed(booking, eventType) {
  const policy = booking?.policy_snapshot;
  const price = policy?.coupon ? policy.coupon.list_price_cents : policy?.total_cents;
  if (!eventType?.added || !sameAddOns(booking, eventType) || !Number.isSafeInteger(price)) return eventType;
  return { ...eventType, price_cents: price, added: { ...eventType.added, list: policy.add_ons } };
}

/**
 * The service as their booking has it, when one of the add-ons asked for isn't offered any more (withAddOns' `late`): the
 * same ones, at their length and price of then. Throws the refusal when there is no such booking.
 */
function asKept(booking, eventType) {
  const { gone } = eventType.added;
  const policy = booking?.policy_snapshot;
  const price = policy?.coupon ? policy.coupon.list_price_cents : policy?.total_cents;
  if (!booking || !sameAddOns(booking, eventType) || !Number.isSafeInteger(price)) throw gone;
  const list = chosenOf(booking);
  const minutes = list.reduce((sum, one) => sum + one.minutes, 0);
  return { ...eventType, durations: ownDurations(eventType).map((length) => length + minutes),
    default_duration: eventType.default_duration + minutes, price_cents: price, added: { list, minutes } };
}

// ── The business's list ──────────────────────────────────────

const shape = (list) => list.map((one) => [one.id, one.name, one.minutes, one.price_cents, one.paused === true]);
const sameList = (one, other) => JSON.stringify(shape(one)) === JSON.stringify(shape(other));

/** The list in the "Book online" sheet, or null while the switch is off. `price`: the service's one price, or null. */
function inSheet(item, { link, price, canChange }) {
  if (!addOnsOn() || !KINDS.has(item.kind)) return null;
  const whyNot = link?.assignment_mode === 'group' ? "A class can't have add-ons."
    : !price ? (item.price_cents === 0 ? "A free service can't have add-ons yet." : 'Give this service one price first.') : null;
  return { can_change: canChange && !whyNot, why_not: whyNot, most: MOST, most_minutes: MOST_MINUTES,
    list: listOf(item).map((one) => ({ ...view(one), paused: one.paused === true })) };
}

/**
 * Saves the whole list. `seen`: the list the sheet opened with, so that two people don't write over each other. An add-on keeps
 * its id only while it keeps its name: a new one, and one that became something else, gets an id nobody ever had, so a page
 * opened earlier can't book another thing under it. Saving the same list twice changes nothing.
 */
async function setAddOns({ businessId, itemId, actorUserId, list, seen }) {
  if (!addOnsOn()) throw fail(403, 'ADD_ONS_UNAVAILABLE', "Add-ons aren't available yet.");
  const names = list.map((one) => one.name.trim().toLowerCase());
  if (new Set(names).size !== names.length) throw fail(422, 'ADD_ON_TWICE', 'Two add-ons have the same name.');
  const { data, error, unchanged } = await require('../businessCommerce/itemSaves').saveUnchanged({
    businessUserId: businessId, itemId, select: 'id', columns: 'kind, details',
    write: (item) => {
      if (!KINDS.has(item.kind)) throw fail(422, 'NOT_BOOKABLE', 'Only a service or a rental has add-ons.');
      const now = listOf(item);
      const next = list.map(({ id, name, minutes, price_cents: cents, paused }) => {
        const was = now.find((one) => one.id === id && sameName(one.name, name));
        return { id: was ? was.id : crypto.randomUUID(), name: name.trim(), minutes, price_cents: cents, ...(paused ? { paused: true } : {}) };
      });
      // Sent again after its answer was lost: a new one has its id by now.
      if (sameList(next.map((one) => ({ ...one, id: '' })), now.map((one) => ({ ...one, id: '' })))) return null;
      if (!sameList(clean(seen), now)) throw fail(409, 'ADD_ONS_CHANGED', 'Somebody else changed this. Look again before you save.');
      const { [DETAIL]: _before, ...rest } = item.details || {};
      return { details: next.length ? { ...rest, [DETAIL]: next } : rest };
    },
  });
  if (error?.code === 'ITEM_BUSY') throw fail(409, 'ITEM_BUSY', 'Somebody else is changing this service. Please try again.');
  if (error) throw error;
  if (!data) throw fail(404, 'ITEM_NOT_FOUND', "That service isn't in this business's catalog.");
  if (!unchanged) {
    void require('../businessActing').audit({ businessUserId: businessId, actorUserId, action: 'catalog.add_ons_changed', targetType: 'BusinessCatalogItem', targetId: itemId, metadata: { count: list.length } });
  }
}

module.exports = {
  DETAIL, MOST, MOST_MINUTES, MOST_CENTS, addOnsOn, chosenOf, withNames, namesText, inFull, named, view, priceLines,
  offeredOn, withAddOns, lengthWith, ownLengths, sameAddOns, asAgreed, asKept, inSheet, setAddOns,
};
