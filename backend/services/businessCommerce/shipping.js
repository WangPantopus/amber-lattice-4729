'use strict';

/**
 * A shop's shipping, as the shop sets it (docs/product/buying-journey; M44): `shipping` in commerce_settings.
 *
 *   { enabled, fee_cents, free_from_cents, leaves_within_days }
 *
 *  - Its own delivery is delivery.js; the two are set, and can be had, each by itself.
 *  - What it costs is worked out in fulfillmentPrice.js alone. A big item's own charge stands on the item.
 *  - It ships within the state the shop is in, and nowhere else: no other state has been looked at yet.
 *  - A stored value that isn't right is never guessed at: the shop then doesn't ship, and is asked to look at it.
 *  - Nobody can turn it on yet (`stillMissing`), and no customer sees anything of it: no public view reads this.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const orderAddress = require('./orderAddress');
const shared = require('../businessMoney/shared');
const fulfillmentPrice = require('./fulfillmentPrice');

/** What the screen starts with for a shop that never set it. Nothing is stored until the shop saves. */
const START = Object.freeze({ enabled: false, fee_cents: 699, free_from_cents: 5000, leaves_within_days: 2 });
const FEE_MAX = 10000;
const LINE_MAX = 1000000;
const DAYS_MAX = 10;
/** What decides what somebody is charged (finance.manage), as for its delivery. */
const MONEY_KEYS = ['enabled', 'fee_cents', 'free_from_cents'];

const wholeIn = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const CHECKS = {
  enabled: (v) => typeof v === 'boolean' || 'Choose on or off.',
  fee_cents: (v) => wholeIn(v, 0, FEE_MAX) || `Shipping can cost ${shared.money(0)} to ${shared.money(FEE_MAX)}.`,
  free_from_cents: (v) => v === null || wholeIn(v, 1, LINE_MAX) || `Free shipping can start from ${shared.money(1)} to ${shared.money(LINE_MAX)}, or never.`,
  leaves_within_days: (v) => wholeIn(v, 1, DAYS_MAX) || `An order can leave within 1 to ${DAYS_MAX} business days.`,
};
const KEYS = Object.keys(CHECKS);

const invalid = (key, error) => Object.assign(new Error(error), { statusCode: 400, code: 'VALIDATION', field: key ? `shipping.${key}` : 'shipping' });
const storedOf = (stored) => (isObject(stored?.shipping) ? stored.shipping : null);

/** The stored shipping as it can be trusted: one never set has what the screen starts with (`unset`), one that isn't right is null (`wrong`). */
function resolve(stored) {
  const raw = storedOf(stored);
  const out = { unset: [], wrong: stored?.shipping !== undefined && stored.shipping !== null && !raw ? [...KEYS] : [] };
  for (const key of KEYS) {
    const value = raw?.[key];
    if (value === undefined) out.unset.push(key);
    else if (CHECKS[key](value) !== true) out.wrong.push(key);
    out[key] = out.wrong.includes(key) ? null : value === undefined ? START[key] : value;
  }
  return out;
}

/** Whether sales tax on what is shipped is answered. It follows the buyer's address, and nobody has answered it yet (pricing.md, "Still open", 3). */
const taxKnown = () => false;

/** What Pantopus itself still has to set up before anything can be shipped. */
const stillMissing = () => [...(orderAddress.configured() ? [] : ['a safe place for addresses']), ...(taxKnown() ? [] : ['sales tax on shipped orders'])];

/** The state the shop ships from and within ("WA"): its main place's. Null when that isn't known. */
async function homeState(businessUserId) {
  const [{ data: rows, error }, { data: profile, error: profileError }] = await Promise.all([
    supabaseAdmin.from('BusinessLocation').select('id, is_primary, state').eq('business_user_id', businessUserId).eq('is_active', true).limit(50),
    supabaseAdmin.from('BusinessProfile').select('primary_location_id').eq('business_user_id', businessUserId).maybeSingle(),
  ]);
  if (error || profileError) throw Object.assign(new Error("We couldn't load this business. Please try again."), { statusCode: 503, code: 'UNAVAILABLE' });
  const all = rows || [];
  const place = all.find((one) => one.id === profile?.primary_location_id) || all.find((one) => one.is_primary) || all[0];
  const state = String(place?.state || '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(state) ? state : null;
}

/** Why this shop can't turn it on, in its words, or null. */
function cannotTurnOn(state) {
  const ours = stillMissing();
  if (ours.length) {
    return `You can’t turn shipping on yet. Pantopus still has to set up ${ours.join(' and ')}. There’s nothing you need to do for that. You can fill this in and save it; customers don’t see it.`;
  }
  return state ? null : 'Add your shop’s address with its state in Locations & Hours first: you ship within that state.';
}

/** Whether what the shop saved stands: it is on, and every part of it is there and right. */
function stands(stored) {
  const now = resolve(stored);
  return now.enabled === true && !now.wrong.length && !now.unset.length && fulfillmentPrice.waysOf(stored).shipping !== null;
}

/** What the shop's team sees and can change. `items`: how many of those people can order it ships (orderableItems.shipped); `mayChoose`: whether this person may choose them. */
async function teamView(businessUserId, stored, { items = null, mayChoose = false } = {}) {
  const { unset, wrong, ...now } = resolve(stored);
  const state = await homeState(businessUserId);
  const cannot = cannotTurnOn(state);
  const on = now.enabled === true;
  const ships = stands(stored) && stored.ordering_enabled === true && cannot === null;
  // On, and still nobody can have anything shipped: said, never silent.
  const waits = !on || ships ? null
    : cannot ? 'Shipping is on, but customers can’t get it right now. '
      + (stillMissing().length ? 'Pantopus has to set something up again; there’s nothing you need to do.' : 'Add your shop’s state in Locations & Hours: you ship within it.')
      : stands(stored) ? 'Shipping is on. It starts when you take orders.' : 'Shipping is on, but customers can’t get it: something below isn’t right.';
  const nothing = ships && items && !items.shipped ? 'Shipping is on, but you haven’t chosen any item that you ship.' : null;
  // `unset`: never saved, numbers to start with. `wrong`: not right as saved.
  return { ...now, enabled: on, state, ...(items ? { items } : {}), can_choose_items: mayChoose, unset, wrong, ships, can_turn_on: cannot === null, why_not: on ? waits || nothing : cannot };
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

/** `shipping` as it is stored after a change: what was there, with the change over it. Only the keys the shop set are kept. */
const merged = (stored, change) => Object.fromEntries(Object.entries({ ...(storedOf(stored) || {}), ...change }).filter(([key]) => KEYS.includes(key)));

/** Refuses a change that would leave it on without everything it needs. */
async function mayStand(businessUserId, stored, change) {
  const next = resolve({ shipping: merged(stored, change) });
  if (next.enabled !== true) return;
  if (change.enabled === true) {
    const why = cannotTurnOn(await homeState(businessUserId));
    if (why) throw invalid('enabled', why);
  }
  const names = { fee_cents: 'what you charge', free_from_cents: 'when shipping is free', leaves_within_days: 'how soon an order leaves' };
  const open = Object.keys(names).find((key) => next.unset.includes(key) || next.wrong.includes(key));
  if (open) throw invalid(open, `Choose ${names[open]} first.`);
}

module.exports = { stands, resolve, check, moneyKey, merged, mayStand, homeState, stillMissing, teamView };
