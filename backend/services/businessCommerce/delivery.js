'use strict';

/**
 * A shop's own delivery, as the shop sets it (docs/product/buying-journey): `delivery` in commerce_settings.
 *
 *   { enabled, fee_cents, free_from_cents, min_order_cents, max_miles,
 *     times: [{ day: 0 (Sunday) to 6, from: '11:00', to: '13:00' }], notice_minutes, seal }
 *
 *  - `seal`: nothing leaves without a photo of what was packed and the number of its seal (deliverySeal.js). Off until the shop turns it on.
 *
 *  - What it costs is worked out in fulfillmentPrice.js alone, for an order and for the example on the settings screen.
 *  - A stored value that isn't right is never guessed at: the shop then doesn't deliver, and is asked to look at it.
 *  - Nobody can turn it on yet (`stillMissing`), and no customer sees anything of it: no public view reads this.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const addressConfig = require('../../config/addressVerification');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');
const { haversineMiles } = require('../../utils/geo');
const shared = require('../businessMoney/shared');
const fulfillmentPrice = require('./fulfillmentPrice');

/** What the screen starts with for a shop that never set it. Nothing is stored until the shop saves. */
const START = Object.freeze({ enabled: false, fee_cents: 500, free_from_cents: 5000, min_order_cents: 1500, max_miles: 10, times: Object.freeze([]), notice_minutes: 1440, seal: false });
const FEE_MAX = 10000;
const LINE_MAX = 1000000;
const MILES_MAX = 50;
// A shop needs an hour at least, and a week at most.
const NOTICE = [60, 7 * 24 * 60];
/** What decides what somebody is charged (finance.manage), as tax and card payments do. */
const MONEY_KEYS = ['enabled', 'fee_cents', 'free_from_cents', 'min_order_cents'];
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

const wholeIn = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const isTimes = (value) => Array.isArray(value) && new Set(value.map((one) => one?.day)).size === value.length
  && value.every((one) => wholeIn(one?.day, 0, 6) && CLOCK.test(one.from) && CLOCK.test(one.to) && one.from < one.to);

const CHECKS = {
  enabled: (v) => typeof v === 'boolean' || 'Choose on or off.',
  fee_cents: (v) => wholeIn(v, 0, FEE_MAX) || `A delivery can cost ${shared.money(0)} to ${shared.money(FEE_MAX)}.`,
  free_from_cents: (v) => v === null || wholeIn(v, 1, LINE_MAX) || `Free delivery can start from ${shared.money(1)} to ${shared.money(LINE_MAX)}, or never.`,
  min_order_cents: (v) => v === null || wholeIn(v, 1, LINE_MAX) || `The smallest order can be ${shared.money(1)} to ${shared.money(LINE_MAX)}, or none.`,
  max_miles: (v) => wholeIn(v, 1, MILES_MAX) || `You can deliver 1 to ${MILES_MAX} miles away.`,
  times: (v) => isTimes(v) || 'Choose each day once, and let it end later than it starts.',
  notice_minutes: (v) => wholeIn(v, ...NOTICE) || 'The notice you need can be 1 hour to 7 days.',
  seal: (v) => typeof v === 'boolean' || 'Choose on or off.',
};
const KEYS = Object.keys(CHECKS);
/** What a shop has to have chosen itself before it can deliver. The notice is a day unless it says otherwise. */
const missing = ({ unset }) => unset.filter((key) => key !== 'notice_minutes');

const invalid = (key, error) => Object.assign(new Error(error), { statusCode: 400, code: 'VALIDATION', field: key ? `delivery.${key}` : 'delivery' });

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const storedOf = (stored) => (isObject(stored?.delivery) ? stored.delivery : null);

/**
 * The stored delivery as it can be trusted: every key with its value; one that was never set with what the screen starts with (`unset`), one
 * that isn't right as null (`wrong`).
 */
function resolve(stored) {
  const raw = storedOf(stored);
  const out = { unset: [], wrong: stored?.delivery !== undefined && stored.delivery !== null && !raw ? [...KEYS] : [] };
  for (const key of KEYS) {
    const value = raw?.[key];
    // Whether it seals is no question a shop has to answer: it doesn't unless it says so.
    if (value === undefined) { if (key !== 'seal') out.unset.push(key); }
    else if (CHECKS[key](value) !== true) out.wrong.push(key);
    out[key] = out.wrong.includes(key) ? null : value === undefined ? START[key] : value;
  }
  return out;
}

/**
 * Whether sales tax on a shop's delivery fee is answered for the state the shop is in. It differs by state and nobody has answered it yet
 * (pricing.md, "Still open", 3), so no fee can be charged anywhere.
 */
const taxOnFeeKnown = () => false;

/** What Pantopus itself still has to set up before anything can be delivered. */
const stillMissing = () => [...(addressConfig.isProviderAvailable('google') ? [] : ['the address check']), ...(taxOnFeeKnown() ? [] : ['sales tax on delivery fees'])];

/** The place the shop delivers from, its main one: { id, point } with `point` null when it isn't on the map; null without one. Never leaves the server. */
async function placeOf(businessUserId) {
  const [{ data: rows, error }, { data: profile, error: profileError }] = await Promise.all([
    supabaseAdmin.from('BusinessLocation').select('id, is_primary, location').eq('business_user_id', businessUserId).eq('is_active', true).limit(50),
    supabaseAdmin.from('BusinessProfile').select('primary_location_id').eq('business_user_id', businessUserId).maybeSingle(),
  ]);
  if (error || profileError) throw Object.assign(new Error("We couldn't load this business. Please try again."), { statusCode: 503, code: 'UNAVAILABLE' });
  const all = rows || [];
  const place = all.find((one) => one.id === profile?.primary_location_id) || all.find((one) => one.is_primary) || all[0];
  return place ? { id: place.id, point: parsePostGISPoint(place.location) } : null;
}

/** Why this shop can't turn it on, in its words, or null. */
async function cannotTurnOn(businessUserId) {
  const ours = stillMissing();
  if (ours.length) {
    return `You can’t turn delivery on yet. Pantopus still has to set up ${ours.join(' and ')}. There’s nothing you need to do for that. You can fill this in and save it; customers don’t see it.`;
  }
  return (await placeOf(businessUserId))?.point ? null : 'Add your shop’s address in Locations & Hours first: how far you deliver is counted from there.';
}

/** Whether what the shop saved stands: it is on, and every part of it is there and right. */
function stands(stored) {
  const now = resolve(stored);
  return now.enabled === true && !now.wrong.length && !missing(now).length && now.times.length > 0 && fulfillmentPrice.waysOf(stored).local_delivery !== null;
}

/** Whether customers can have something delivered by this shop: what it saved stands, Pantopus can do its part, the shop is on the map and takes orders. */
async function delivers(businessUserId, stored) {
  return stands(stored) && stored.ordering_enabled === true && await cannotTurnOn(businessUserId) === null;
}

/** What the shop's team sees and can change. `items`: how many of those people can order it brings
 * (orderableItems.brought); `mayChoose`: whether this person may choose them. */
async function teamView(businessUserId, stored, { items = null, mayChoose = false } = {}) {
  const { unset, wrong, ...now } = resolve(stored);
  const cannot = await cannotTurnOn(businessUserId);
  const on = now.enabled === true;
  const works = await delivers(businessUserId, stored);
  // On, and still nobody can have anything delivered: said, never silent.
  const waits = !on || works ? null
    : cannot ? 'Delivery is on, but customers can’t get it right now. '
      + (stillMissing().length ? 'Pantopus has to set something up again; there’s nothing you need to do.' : 'Add your shop’s address in Locations & Hours: how far you deliver is counted from there.')
      : stands(stored) ? 'Delivery is on. It starts when you take orders.' : 'Delivery is on, but customers can’t get it: something below isn’t right.';
  const nothing = works && items && !items.brought ? 'Delivery is on, but you haven’t chosen any item that you bring.' : null;
  return {
    ...now, enabled: on, ...(items ? { items } : {}), can_choose_items: mayChoose,
    // Never saved: numbers to start with. Not right as saved: null.
    unset, wrong, delivers: works, can_turn_on: cannot === null, why_not: on ? waits || nothing : cannot,
  };
}

/** What's wrong with a change, or true: settings.CHECKS asks it as it asks each of its own. Throws with the key it is about. */
function check(change) {
  if (!isObject(change) || !Object.keys(change).length) return 'Nothing to change.';
  for (const key of Object.keys(change)) {
    if (!KEYS.includes(key)) throw invalid(key, "That setting can't be changed here.");
    const ok = CHECKS[key](change[key]);
    if (ok !== true) throw invalid(key, ok);
  }
  return true;
}

/** The first key of a change that needs finance.manage, or null. */
const moneyKey = (change) => Object.keys(change).find((key) => MONEY_KEYS.includes(key)) || null;

/** `delivery` as it is stored after a change: what was there, with the change over it. Only the keys the shop set are kept. */
const merged = (stored, change) => Object.fromEntries(Object.entries({ ...(storedOf(stored) || {}), ...change }).filter(([key]) => KEYS.includes(key)));

/** Refuses a change that would leave it on without everything it needs. */
async function mayStand(businessUserId, stored, change) {
  const next = resolve({ delivery: merged(stored, change) });
  if (next.enabled !== true) return;
  if (change.enabled === true) {
    const why = await cannotTurnOn(businessUserId);
    if (why) throw invalid('enabled', why);
  }
  const names = { fee_cents: 'what you charge', free_from_cents: 'when delivery is free', min_order_cents: 'your smallest order', max_miles: 'how far you deliver', times: 'the days you deliver', notice_minutes: 'the notice you need' };
  const open = Object.keys(names).find((key) => missing(next).includes(key) || next.wrong.includes(key)) || (next.times.length ? null : 'times');
  if (open) throw invalid(open, `Choose ${names[open]} first.`);
}

// ── The example on the settings screen ───────────────────────

const EXAMPLE_ITEMS = 5100;
const EXAMPLE_OFFER = 400;

/**
 * "Try it on an order": one example order with these settings, before they are saved. Every number is the server's: the way's price from
 * fulfillmentPrice, Pantopus's part from priceSale as a real order takes it, card processing from the same estimate.
 * `taxBps`: the shop's sales tax on what it sells; `keeps`: whether this person may see what the shop keeps. `way`: 'delivery', or 'shipping'
 * (shipping.js), which has no smallest order.
 */
async function example({ businessUserId, settings, taxBps = 0, withOffer = true, keeps = false, way: which = 'delivery' }) {
  const { fee_cents: fee, free_from_cents: line, min_order_cents: least } = settings;
  for (const key of ['fee_cents', 'free_from_cents', 'min_order_cents']) {
    const ok = CHECKS[key](settings[key]);
    if (ok !== true) throw Object.assign(invalid(key, which === 'shipping' ? ok.replace('A delivery', 'Shipping').replace('Free delivery', 'Free shipping') : ok), { field: `${which}.${key}` });
  }
  const { money } = shared;
  const sale = EXAMPLE_ITEMS - (withOffer ? EXAMPLE_OFFER : 0);
  const [way] = fulfillmentPrice.options({
    stored: { [which]: { enabled: true, fee_cents: fee, free_from_cents: line, min_order_cents: least } }, pickup: false,
    lines: [{ catalog_item_id: 'example', name: 'Example', quantity: 1, line_total_cents: EXAMPLE_ITEMS }], saleCents: sale, taxCents: 0, tipCents: 0,
  });
  const offer = money(EXAMPLE_OFFER);
  const head = { offer_text: offer, with_offer: withOffer, counts_text: money(way.eligible_cents) };
  if (!way.available) {
    return { ...head, available: false, free: false, verdict: `${money(way.to_minimum_cents)} short of your smallest order`, note: 'Too small to deliver. This order can still be picked up.', rows: null };
  }
  const verdict = !way.is_free ? (line === null ? 'Never free' : `${way.remaining_text} short of free ${which}`) : fee === 0 ? 'Always free' : `Free ${which}`;
  const out = {
    ...head, available: true, free: way.is_free, verdict,
    note: line === null || fee === 0 ? null : withOffer ? `The ${offer} Local Offer doesn’t change this.` : 'A coupon wouldn’t change this either.',
    rows: { items_text: money(EXAMPLE_ITEMS), offer_text: withOffer ? money(-EXAMPLE_OFFER) : null, [`${which}_text`]: way.fee_text, customer_pays_text: way.total_text },
  };
  if (!keeps) return out;
  const stripe = require('../../stripe/stripeService');
  const [own, brought] = await Promise.all(['own', 'pantopus'].map((basis) => stripe.priceSale({ businessUserId, soldType: 'catalog_order', amountCents: sale, basis })));
  // Pantopus's part is of the sale alone; the card company's is of everything that is charged, the shop's sales tax too.
  const charged = way.total_cents + Math.round((sale * taxBps) / 10000);
  const card = stripe.estimateCardFeeCents(charged);
  const more = fee - (stripe.estimateCardFeeCents(charged + fee) - card);
  return {
    ...out,
    keeps: {
      pantopus_label: `Pantopus, ${own.feePct}% of ${money(sale)}`, pantopus_text: money(-own.platformFeeCents), card_text: money(-card),
      you_keep_text: money(way.total_cents - own.platformFeeCents - card),
      [`${which}_note`]: !way.is_free ? `The ${way.fee_text} goes to you, less its share of card processing. Pantopus takes nothing from it.`
        : more > 0 ? `You cover the ${which}. If you charged for it, you’d keep about ${money(more)} more on this order.` : `You cover the ${which}.`,
      brought_note: `These numbers are for your own customers. On an order from somebody Pantopus brought you, it takes ${brought.feePct}%, card processing included.`,
    },
  };
}

// ── How far ──────────────────────────────────────────────────

/**
 * Whether the shop delivers to a point, counted in a straight line from its own place: true or false; null when either isn't known, or the shop
 * never said how far, which is never "yes". `to`: { latitude, longitude }, from the check of the address, which is still to be built. The answer
 * is only that, never the miles or the place: a shop can keep its street private. (Enough addresses along its edge would still tell where the
 * middle is, so what asks this for customers needs a limit, and a rounded place for a private one.)
 */
async function reaches({ businessUserId, stored, to }) {
  const { max_miles: most, unset } = resolve(stored);
  if (!most || unset.includes('max_miles') || !Number.isFinite(to?.latitude) || !Number.isFinite(to?.longitude)) return null;
  const from = (await placeOf(businessUserId))?.point;
  return from ? haversineMiles(from.latitude, from.longitude, to.latitude, to.longitude) <= most : null;
}

module.exports = { MONEY_KEYS, resolve, check, moneyKey, merged, mayStand, delivers, teamView, example, reaches };
