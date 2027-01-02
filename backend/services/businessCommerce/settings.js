'use strict';

/**
 * A business's storefront ordering settings (Wave D): "BusinessProfile".commerce_settings, a JSON object read through
 * the defaults below, so a business that never opened the screen has every key.
 *
 *  - The public page gets only what a buyer needs (publicView): never the SMS alert keys.
 *  - The team gets the whole object (teamView); the alert phone only for staff who may change the settings.
 *  - A change is checked key by key (patch): what decides a charge (tax, prepaid, auto-accept) also needs
 *    finance.manage; pausing the queue needs only orders.manage.
 *  - The alert phone is never logged.
 *  - Pickup at a chosen later time (Phase C1) is the business's own choice: five keys, off until it turns it on.
 *  - A location can have its own words for where to come and where to park: one key, `location_words`, read and checked in placeWords.js.
 *  - Its own delivery is one key, `delivery`, read and checked in delivery.js, its shipping another, `shipping`, in shipping.js, and what it
 *    takes back a third, `returns`, in returnRules.js. Only the team's settings screen gets them.
 */

const { isDeepStrictEqual } = require('util');
const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const shared = require('../businessMoney/shared');
const delivery = require('./delivery');
const shipping = require('./shipping');
const returnRules = require('./returnRules');
const placeWords = require('./placeWords');
const { validTimezone } = require('../../utils/timezone');

const DEFAULTS = Object.freeze({
  ordering_enabled: false,
  prepaid_enabled: true,
  pay_at_pickup_enabled: true,
  pay_at_pickup_cap_cents: 5000,
  default_prep_minutes: 15,
  accept_timeout_minutes: 15,
  tax_rate_bps: 0,
  pickup_instructions: null,
  // The shop brings orders out to the car, and where to park (carSide.js).
  car_side_enabled: false,
  car_side_instructions: null,
  pause_orders_until: null,
  auto_accept_prepaid: false,
  sms_alert_enabled: false,
  sms_alert_phone_e164: null,
  scheduled_pickup_enabled: false,
  max_schedule_days: 7,
  min_schedule_lead_minutes: 60,
  slot_interval_minutes: 15,
  max_orders_per_slot: null,
});

const CAP_MIN = 1000;
const CAP_MAX = 20000;
/** Settings with a file of their own, which reads, checks and merges them. */
const OWN_FILES = ['delivery', 'shipping', 'returns', 'location_words'];
const MONEY_KEYS = ['tax_rate_bps', 'prepaid_enabled', 'auto_accept_prepaid'];
const PHONE = /^\+[1-9]\d{7,14}$/;
const SCHEDULE_DAYS_MAX = 14;
const DAY_MINUTES = 24 * 60;
// A shop that packs on Saturday can stop on Tuesday. Less than the 5 days a card hold is given (pickupSlots.js).
const NOTICE_MAX = 4 * DAY_MINUTES;
const SLOT_INTERVALS = [15, 30, 60];

const fail = (status, code, error, extra = {}) => Object.assign(new Error(error), { statusCode: status, code, ...extra });
const invalid = (field, error) => fail(400, 'VALIDATION', error, { field });

const wholeIn = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

/** The stored object read through the defaults; a stored value of the wrong kind falls back to its default. */
function resolve(raw) {
  const stored = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const bool = (key) => (typeof stored[key] === 'boolean' ? stored[key] : DEFAULTS[key]);
  const whole = (key, min, max) => (wholeIn(stored[key], min, max) ? stored[key] : DEFAULTS[key]);
  // "Stop getting requests like this" (services/tables): null for a business that never said.
  const tablesOff = typeof stored.table_requests_off === 'boolean' ? stored.table_requests_off : null;
  const until = stored.pause_orders_until && !Number.isNaN(Date.parse(stored.pause_orders_until))
    ? new Date(stored.pause_orders_until).toISOString() : null;
  const words = (key) => (typeof stored[key] === 'string' && stored[key].trim() ? stored[key].trim().slice(0, 300) : null);
  return {
    table_requests_off: tablesOff,
    ordering_enabled: bool('ordering_enabled'),
    prepaid_enabled: bool('prepaid_enabled'),
    pay_at_pickup_enabled: bool('pay_at_pickup_enabled'),
    pay_at_pickup_cap_cents: whole('pay_at_pickup_cap_cents', CAP_MIN, CAP_MAX),
    default_prep_minutes: whole('default_prep_minutes', 1, 240),
    accept_timeout_minutes: whole('accept_timeout_minutes', 5, 60),
    tax_rate_bps: whole('tax_rate_bps', 0, 2000),
    pickup_instructions: words('pickup_instructions'),
    car_side_enabled: bool('car_side_enabled') && words('car_side_instructions') !== null,
    car_side_instructions: words('car_side_instructions'),
    location_words: placeWords.read(stored.location_words),
    pause_orders_until: until,
    auto_accept_prepaid: bool('auto_accept_prepaid'),
    sms_alert_enabled: bool('sms_alert_enabled'),
    sms_alert_phone_e164: typeof stored.sms_alert_phone_e164 === 'string' && PHONE.test(stored.sms_alert_phone_e164)
      ? stored.sms_alert_phone_e164 : null,
    scheduled_pickup_enabled: bool('scheduled_pickup_enabled'),
    max_schedule_days: whole('max_schedule_days', 1, SCHEDULE_DAYS_MAX),
    min_schedule_lead_minutes: whole('min_schedule_lead_minutes', 15, NOTICE_MAX),
    slot_interval_minutes: SLOT_INTERVALS.includes(stored.slot_interval_minutes) ? stored.slot_interval_minutes : DEFAULTS.slot_interval_minutes,
    max_orders_per_slot: wholeIn(stored.max_orders_per_slot, 1, 100) ? stored.max_orders_per_slot : null,
  };
}

/** The four keys of pickup at a later time that a buyer's side reads. On only while the business takes orders at all. */
function scheduleView(settings) {
  return {
    scheduled_pickup_enabled: settings.scheduled_pickup_enabled && settings.ordering_enabled,
    max_schedule_days: settings.max_schedule_days,
    min_schedule_lead_minutes: settings.min_schedule_lead_minutes,
    slot_interval_minutes: settings.slot_interval_minutes,
  };
}

/** The pause as it stands now: the time it ends, or null when the business is taking orders. */
function pausedUntil(settings, nowMs = Date.now()) {
  return settings.pause_orders_until && Date.parse(settings.pause_orders_until) > nowMs ? settings.pause_orders_until : null;
}

/** Whether this server can send the missed-order text at all (the founder sets the sender; off without it). */
function smsAvailable() {
  return ['TWILIO_ACCOUNT_SID', 'TWILIO_API_KEY_SID', 'TWILIO_API_KEY_SECRET', 'TWILIO_ORDER_ALERT_FROM']
    .every((key) => String(process.env[key] || '').trim());
}

/**
 * The business's settings and what they rest on: { settings, profile, payoutReady }. `profile` is null for an account
 * that is no business. Throws (503) when it can't be read.
 */
async function read(businessUserId) {
  const { data: profile, error } = await supabaseAdmin.from('BusinessProfile')
    .select('business_user_id, is_published, verification_status, primary_location_id, commerce_settings')
    .eq('business_user_id', businessUserId).maybeSingle();
  if (error) throw fail(503, 'UNAVAILABLE', "We couldn't load this business. Please try again.");
  const payoutReady = profile ? Boolean(await shared.payoutAccountReady(businessUserId)) : false;
  return { settings: resolve(profile?.commerce_settings), profile: profile || null, payoutReady };
}

/** What the team sees. `perms`: { manage, money, pause } (catalog.manage, finance.manage, orders.manage). */
function teamView(settings, { payoutReady, perms = {} }) {
  const out = {
    ordering_enabled: settings.ordering_enabled,
    prepaid_enabled: settings.prepaid_enabled,
    pay_at_pickup_enabled: settings.pay_at_pickup_enabled,
    pay_at_pickup_cap_cents: settings.pay_at_pickup_cap_cents,
    pay_at_pickup_cap_text: shared.money(settings.pay_at_pickup_cap_cents),
    default_prep_minutes: settings.default_prep_minutes,
    accept_timeout_minutes: settings.accept_timeout_minutes,
    tax_rate_bps: settings.tax_rate_bps,
    pickup_instructions: settings.pickup_instructions,
    car_side_enabled: settings.car_side_enabled,
    car_side_instructions: settings.car_side_instructions,
    pause_orders_until: pausedUntil(settings),
    paused: Boolean(pausedUntil(settings)),
    auto_accept_prepaid: settings.auto_accept_prepaid,
    sms_alert_enabled: settings.sms_alert_enabled,
    sms_alert_available: smsAvailable(),
    scheduled_pickup_enabled: settings.scheduled_pickup_enabled,
    max_schedule_days: settings.max_schedule_days,
    min_schedule_lead_minutes: settings.min_schedule_lead_minutes,
    slot_interval_minutes: settings.slot_interval_minutes,
    max_orders_per_slot: settings.max_orders_per_slot,
    payout_ready: Boolean(payoutReady),
    prepaid_available: settings.prepaid_enabled && Boolean(payoutReady),
    pay_at_pickup_available: settings.pay_at_pickup_enabled,
    can_edit: Boolean(perms.manage),
    can_edit_money: Boolean(perms.manage && perms.money),
    can_pause: Boolean(perms.pause || perms.manage),
  };
  // By location id; orderableItems.withCounts makes the list of locations of it.
  out.location_words = settings.location_words;
  if (settings.table_requests_off !== null) out.table_requests_off = settings.table_requests_off;
  if (perms.manage) out.sms_alert_phone_e164 = settings.sms_alert_phone_e164;
  return out;
}

/** Whether this business takes card orders, which is what a gift card pays for: a pause or a closed door aside. `read`: read's answer. */
const takesCardOrders = ({ settings, profile, payoutReady }) => Boolean(profile?.is_published && settings.ordering_enabled && settings.prepaid_enabled && payoutReady);

/**
 * The public page's `commerce` object (wire contract 3.1). `openNow`: the pickup location's hours say open (or unknown). `locationId`: which one that
 * is, and `locations`: the ids of all it has. Where one has words of its own, `location_words` says them for each.
 */
function publicView(settings, { payoutReady, openNow = true, locationId = null, locations = [] }) {
  const { whereToPark } = require('./carSide');
  const wordsAt = (id) => ({ pickup_instructions: placeWords.at(settings, id).pickup_instructions, car_side_instructions: whereToPark(settings, id) });
  const paused = pausedUntil(settings);
  const prepaid = settings.prepaid_enabled && Boolean(payoutReady);
  const pickup = settings.pay_at_pickup_enabled;
  return {
    ordering_enabled: settings.ordering_enabled,
    paused_until: paused,
    open_for_orders_now: settings.ordering_enabled && !paused && (prepaid || pickup) && openNow !== false,
    prepaid_available: prepaid,
    pay_at_pickup_available: pickup,
    pay_at_pickup_cap_cents: settings.pay_at_pickup_cap_cents,
    pay_at_pickup_cap_text: shared.money(settings.pay_at_pickup_cap_cents),
    default_prep_minutes: settings.default_prep_minutes,
    tax_rate_bps: settings.tax_rate_bps,
    // Where to come, and where to park only while the shop brings orders out.
    ...wordsAt(locationId),
    ...(locations.some((id) => settings.location_words[id]) ? { location_words: locations.map((id) => ({ location_id: id, ...wordsAt(id) })) } : {}),
    // Until when an order can be called off is something to know before ordering.
    accepts_at_once: prepaid && settings.auto_accept_prepaid,
    ...scheduleView(settings),
  };
}

const CHECKS = {
  table_requests_off: (v) => typeof v === 'boolean' || 'Choose on or off.',
  ordering_enabled: (v) => typeof v === 'boolean' || 'Choose on or off.',
  prepaid_enabled: (v) => typeof v === 'boolean' || 'Choose on or off.',
  pay_at_pickup_enabled: (v) => typeof v === 'boolean' || 'Choose on or off.',
  auto_accept_prepaid: (v) => typeof v === 'boolean' || 'Choose on or off.',
  sms_alert_enabled: (v) => typeof v === 'boolean' || 'Choose on or off.',
  pay_at_pickup_cap_cents: (v) => wholeIn(v, CAP_MIN, CAP_MAX) || `The pay at pickup limit can be ${shared.money(CAP_MIN)} to ${shared.money(CAP_MAX)}.`,
  default_prep_minutes: (v) => wholeIn(v, 1, 240) || 'Prep time can be 1 to 240 minutes.',
  accept_timeout_minutes: (v) => wholeIn(v, 5, 60) || 'The time to accept can be 5 to 60 minutes.',
  tax_rate_bps: (v) => wholeIn(v, 0, 2000) || 'Sales tax can be 0% to 20%.',
  pickup_instructions: (v) => v === null || (typeof v === 'string' && v.length <= 300) || 'Pickup instructions can be up to 300 characters.',
  car_side_enabled: (v) => typeof v === 'boolean' || 'Choose on or off.',
  car_side_instructions: (v) => v === null || (typeof v === 'string' && v.length <= 300) || 'Where to park can be up to 300 characters.',
  sms_alert_phone_e164: (v) => v === null || (typeof v === 'string' && PHONE.test(v)) || 'Enter the phone number with its country code, like +13605550123.',
  scheduled_pickup_enabled: (v) => typeof v === 'boolean' || 'Choose on or off.',
  max_schedule_days: (v) => wholeIn(v, 1, SCHEDULE_DAYS_MAX) || `People can order 1 to ${SCHEDULE_DAYS_MAX} days ahead.`,
  min_schedule_lead_minutes: (v) => wholeIn(v, 15, NOTICE_MAX) || 'The notice you need can be 15 minutes to 4 days.',
  slot_interval_minutes: (v) => SLOT_INTERVALS.includes(v) || 'Pickup times can be 15, 30 or 60 minutes apart.',
  max_orders_per_slot: (v) => v === null || wholeIn(v, 1, 100) || 'Orders for one pickup time can be 1 to 100, or no limit.',
  delivery: (v) => delivery.check(v),
  shipping: (v) => shipping.check(v),
  returns: (v) => returnRules.check(v),
  location_words: (v) => placeWords.check(v, CHECKS),
  pause_minutes: (v) => [0, 30, 60, 'rest_of_day'].includes(v) || 'Pause for 30 minutes, an hour or the rest of the day.',
};

/** When a pause of `pauseMinutes` ends: an ISO time, or null to resume. `timeZone`: the business's own. */
function pauseEnd(pauseMinutes, timeZone, nowMs = Date.now()) {
  if (pauseMinutes === 0) return null;
  if (pauseMinutes === 'rest_of_day') {
    const zone = validTimezone(timeZone) || 'America/Los_Angeles';
    return DateTime.fromMillis(nowMs, { zone }).plus({ days: 1 }).startOf('day').toUTC().toISO();
  }
  return new Date(nowMs + pauseMinutes * 60 * 1000).toISOString();
}

/**
 * Writes only the keys a change touched, those within `delivery`, `shipping`, `returns` and `location_words` too, and only over what was just read: of two changes at once both stand.
 * Answers the whole object as it is stored now.
 */
async function merge(businessUserId, { delivery: deliveryChange, shipping: shippingChange, returns: returnsChange, words: wordsChange }, values) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const { data: now, error: readError } = await supabaseAdmin.from('BusinessProfile').select('commerce_settings, updated_at')
      .eq('business_user_id', businessUserId).maybeSingle();
    if (readError || !now) break;
    const stored = now.commerce_settings && typeof now.commerce_settings === 'object' ? now.commerce_settings : {};
    if (attempt && deliveryChange) await delivery.mayStand(businessUserId, stored, deliveryChange);
    if (attempt && shippingChange) await shipping.mayStand(businessUserId, stored, shippingChange);
    if (attempt && returnsChange) await returnRules.mayStand(businessUserId, stored, returnsChange);
    const after = { ...stored, ...values, ...(deliveryChange ? { delivery: delivery.merged(stored, deliveryChange) } : {}),
      ...(shippingChange ? { shipping: shipping.merged(stored, shippingChange) } : {}),
      ...(returnsChange ? { returns: returnRules.merged(stored, returnsChange) } : {}),
      ...(wordsChange ? { location_words: placeWords.merged(stored.location_words, wordsChange) } : {}) };
    const { data: written, error } = await supabaseAdmin.from('BusinessProfile').update({ commerce_settings: after })
      .eq('business_user_id', businessUserId).eq('updated_at', now.updated_at).select('business_user_id');
    if (error) break;
    if (written.length) return after;
  }
  throw fail(503, 'UNAVAILABLE', "We couldn't save that. Please try again.");
}

/**
 * Changes the settings. `body` is the partial object (plus `pause_minutes`); `perms` is { manage, money, pause }.
 * Throws 400 VALIDATION (with `field`) or 403 not_allowed (with `field`). Answers { settings, changed: string[], stored }.
 */
async function patch(businessUserId, body, perms) {
  const keys = Object.keys(body && typeof body === 'object' && !Array.isArray(body) ? body : {});
  if (!keys.length) throw invalid(null, 'Nothing to change.');
  for (const key of keys) {
    if (!CHECKS[key]) throw invalid(key, "That setting can't be changed here.");
    const ok = CHECKS[key](body[key]);
    if (ok !== true) throw invalid(key === 'location_words' ? placeWords.wrongField(body[key], CHECKS) : key, ok);
  }
  const pauseOnly = keys.length === 1 && keys[0] === 'pause_minutes';
  const notAllowed = (field) => fail(403, 'not_allowed', "Your role on this business's team doesn't allow that.", { field });
  if (pauseOnly ? !(perms.pause || perms.manage) : !perms.manage) throw notAllowed(keys[0]);
  const moneyKey = keys.find((key) => MONEY_KEYS.includes(key));
  if (moneyKey && !perms.money) throw notAllowed(moneyKey);
  const deliveryMoney = keys.includes('delivery') ? delivery.moneyKey(body.delivery) : null;
  if (deliveryMoney && !perms.money) throw notAllowed(`delivery.${deliveryMoney}`);
  const shippingMoney = keys.includes('shipping') ? shipping.moneyKey(body.shipping) : null;
  if (shippingMoney && !perms.money) throw notAllowed(`shipping.${shippingMoney}`);
  // What the shop takes back is what it refunds.
  if (keys.includes('returns') && !perms.money) throw notAllowed(`returns.${Object.keys(body.returns)[0]}`);

  const { settings: before, profile, payoutReady } = await read(businessUserId);
  if (!profile) throw fail(404, 'NOT_FOUND', 'Not found');
  const next = { ...before };
  for (const key of keys) {
    if (['pause_minutes', ...OWN_FILES].includes(key)) continue;
    next[key] = ['pickup_instructions', 'car_side_instructions'].includes(key) && typeof body[key] === 'string' ? (body[key].trim() || null) : body[key];
  }
  if (keys.includes('pause_minutes')) {
    next.pause_orders_until = pauseEnd(body.pause_minutes, await shared.businessTimeZone(businessUserId));
  }
  // Turning requests for tables off has nothing to do with how orders are paid or announced.
  const orders = keys.some((key) => !['table_requests_off', ...OWN_FILES].includes(key));
  if (orders && next.sms_alert_enabled && !next.sms_alert_phone_e164) {
    throw invalid(keys.includes('sms_alert_phone_e164') ? 'sms_alert_phone_e164' : 'sms_alert_enabled', 'Add the phone number to text first.');
  }
  if (next.ordering_enabled && !before.ordering_enabled) {
    if (!profile.is_published) throw invalid('ordering_enabled', 'Publish your page before taking orders.');
  }
  if (orders && next.ordering_enabled && !((next.prepaid_enabled && payoutReady) || next.pay_at_pickup_enabled)) {
    const field = keys.find((key) => ['ordering_enabled', 'pay_at_pickup_enabled', 'prepaid_enabled'].includes(key)) || 'ordering_enabled';
    throw invalid(field, payoutReady ? 'Keep card payments or pay at pickup on to take orders.'
      : 'Keep pay at pickup on to take orders, or finish setting up payouts for card payments.');
  }
  if (next.car_side_enabled && !next.car_side_instructions && keys.some((key) => key.startsWith('car_side_'))) {
    throw invalid('car_side_instructions', 'Say where to park first, so that you find each other.');
  }
  // With more notice than people may order ahead there would be no pickup time left to choose, and no word of why.
  if (next.scheduled_pickup_enabled && ['scheduled_pickup_enabled', 'max_schedule_days', 'min_schedule_lead_minutes'].some((key) => keys.includes(key))
    && next.min_schedule_lead_minutes >= next.max_schedule_days * DAY_MINUTES) {
    throw invalid(keys.includes('max_schedule_days') ? 'max_schedule_days' : 'min_schedule_lead_minutes',
      'Let people order more days ahead than the notice you need, or no pickup time is left to choose.');
  }
  if (keys.includes('delivery')) await delivery.mayStand(businessUserId, profile.commerce_settings, body.delivery);
  if (keys.includes('shipping')) await shipping.mayStand(businessUserId, profile.commerce_settings, body.shipping);
  if (keys.includes('returns')) await returnRules.mayStand(businessUserId, profile.commerce_settings, body.returns);
  if (keys.includes('location_words')) {
    // One that was closed meanwhile takes no words any more.
    if (!(await placeWords.areOpen(businessUserId, Object.keys(body.location_words), before.location_words))) throw invalid('location_words', "One of those locations isn't open any more. Open the settings again.");
    const words = placeWords.merged(before.location_words, body.location_words);
    if (!isDeepStrictEqual(words, before.location_words)) next.location_words = words;
  }
  const changed = Object.keys(next).filter((key) => next[key] !== before[key]);
  if (keys.includes('delivery') && !isDeepStrictEqual(delivery.merged(profile.commerce_settings, body.delivery), profile.commerce_settings?.delivery)) changed.push('delivery');
  if (keys.includes('shipping') && !isDeepStrictEqual(shipping.merged(profile.commerce_settings, body.shipping), profile.commerce_settings?.shipping)) changed.push('shipping');
  if (keys.includes('returns') && !isDeepStrictEqual(returnRules.merged(profile.commerce_settings, body.returns), profile.commerce_settings?.returns)) changed.push('returns');
  let after = profile.commerce_settings;
  if (changed.length) after = await merge(businessUserId, { delivery: body.delivery, shipping: body.shipping, returns: body.returns, words: changed.includes('location_words') ? body.location_words : null },
    Object.fromEntries(changed.filter((key) => !OWN_FILES.includes(key)).map((key) => [key, next[key]])));
  // As it is kept now, with what somebody else saved in the same moment.
  return { settings: changed.length ? resolve(after) : next, payoutReady, changed, stored: after };
}

module.exports = {
  DEFAULTS, CAP_MIN, CAP_MAX, SCHEDULE_DAYS_MAX, SLOT_INTERVALS, resolve, read, takesCardOrders, teamView, publicView, scheduleView, patch, pausedUntil, pauseEnd,
  smsAvailable, fail,
};
