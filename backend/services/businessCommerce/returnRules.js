'use strict';

/**
 * What a shop says about sending something back because the customer changed their mind (docs/product/buying-journey/returns): `returns` in
 * commerce_settings.
 *
 *   { days: 0 | 14 | 30, postage: customer | shop, by_mail, in_person, location_id }
 *
 *  - Until a shop has chosen, nothing about returns is said anywhere. 0 is "No returns", and is said.
 *  - Food can't be returned unless the shop says so on the item (`details.returnable`); the same rule stands in the database (order_item_returnable).
 *  - An order keeps the rules it was sold under (`return_terms`, and `returnable` on its lines). Where things go back to is read anew each time.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const batches = require('./batch');

const DAYS = [0, 14, 30];
const POSTAGE = ['customer', 'shop'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const CHECKS = {
  days: (v) => DAYS.includes(v) || 'Choose no returns, 14 days or 30 days.',
  postage: (v) => POSTAGE.includes(v) || 'Choose who pays the postage.',
  by_mail: (v) => typeof v === 'boolean' || 'Choose on or off.',
  in_person: (v) => typeof v === 'boolean' || 'Choose on or off.',
  location_id: (v) => v === null || (typeof v === 'string' && UUID.test(v)) || 'Choose one of your places.',
};
const KEYS = Object.keys(CHECKS);
const START = Object.freeze({ days: null, postage: 'customer', by_mail: false, in_person: true, location_id: null });
const invalid = (key, error) => Object.assign(new Error(error), { statusCode: 400, code: 'VALIDATION', field: key ? `returns.${key}` : 'returns' });

const storedOf = (stored) => (isObject(stored?.returns) ? stored.returns : null);
/** As the shop set it, a value that isn't right read as not set. `days` is null until it chose. */
function resolve(stored) {
  const raw = storedOf(stored) || {};
  return Object.fromEntries(KEYS.map((key) => [key, raw[key] !== undefined && CHECKS[key](raw[key]) === true ? raw[key] : START[key]]));
}

function check(change) {
  if (!isObject(change) || !Object.keys(change).length) return 'Nothing to change.';
  for (const key of Object.keys(change)) {
    if (!KEYS.includes(key)) throw invalid(key, "That setting can't be changed here.");
    const ok = CHECKS[key](change[key]);
    if (ok !== true) throw invalid(key, ok);
  }
  return true;
}

/** Everything is kept together, so that the database never reads half of it. */
const merged = (stored, change) => ({ ...resolve(stored), ...change });

/** A shop that takes things back needs a way for them to come, and a place. */
async function mayStand(businessUserId, stored, change) {
  const next = merged(stored, change);
  if (next.days === null) throw invalid('days', 'Choose no returns, 14 days or 30 days.');
  if (next.days === 0) return;
  if (!next.by_mail && !next.in_person) throw invalid('in_person', 'Choose how it comes back: by mail, to the shop, or both.');
  if (!next.location_id) throw invalid('location_id', 'Choose where it comes back to.');
  const { data, error } = await supabaseAdmin.from('BusinessLocation').select('id, zipcode').eq('business_user_id', businessUserId).eq('id', next.location_id).eq('is_active', true).maybeSingle();
  if (error) throw Object.assign(new Error("We couldn't save that. Please try again."), { statusCode: 503, code: 'UNAVAILABLE' });
  if (!data) throw invalid('location_id', "That place isn't open any more. Choose another one.");
  if (next.by_mail && !String(data.zipcode || '').trim()) throw invalid('location_id', 'Add the ZIP code to this place first, so that a parcel finds it.');
}

/** Whether an item can be returned where its shop takes things back. */
const returnable = (item) => !batches.batchOf(item) && (typeof item.details?.returnable === 'boolean' ? item.details.returnable : item.kind === 'product');

const WRONG = 'Broken or wrong? The shop makes it right.';
/** The rule in words, before anybody buys and on the order: { days, title, line }. `terms`: a shop's choice or an order's. Null where nothing was chosen. `sent`: it can be brought or shipped. */
function words(terms, { sent = false } = {}) {
  if (!terms || !DAYS.includes(terms.days)) return null;
  if (terms.days === 0) return { days: 0, title: 'No returns', line: WRONG };
  const byMail = terms.by_mail === true;
  const post = byMail ? (terms.postage === 'shop' ? 'The shop pays the postage.' : 'You pay the postage.') : null;
  return { days: terms.days, title: `${byMail ? 'Send it back' : 'Bring it back'} within ${terms.days} days`,
    line: ['Unused.', post, sent ? 'Delivery and shipping aren’t refunded.' : null, WRONG].filter(Boolean).join(' ') };
}

const CANT = 'Can’t be returned';
/** What one item says of it, or null where the shop hasn't chosen. */
function itemWords(settings, item, rule) {
  if (!rule) return null;
  return settings.days > 0 && !returnable(item) ? { days: 0, title: CANT, line: WRONG } : rule;
}

/** The rule of a bag, above its total: with what in it can't be returned (`cant_line`). Null where the shop hasn't chosen. Never throws: unread, the bag says nothing of it. */
async function bagWords(businessUserId, stored, itemIds, { sent = false } = {}) {
  const now = resolve(stored);
  const rule = words(now, { sent });
  if (!rule || rule.days === 0) return rule;
  const { data, error } = await supabaseAdmin.from('BusinessCatalogItem').select('id, name, kind, details').eq('business_user_id', businessUserId).in('id', [...new Set(itemIds)].slice(0, 100));
  if (error) return null;
  return withoutThese(rule, data.length, data.filter((item) => !returnable(item)).map((item) => item.name));
}

/** The rule where some of `all` things can't be returned (`cant`: their names), or none of them can. */
const withoutThese = (rule, all, cant) => (cant.length && cant.length === all ? { days: 0, title: CANT, line: WRONG } : { ...rule, ...(cant.length ? { cant_line: `${CANT}: ${cant.join(', ')}` } : {}) });

/** The items people can order, each with whether it can be returned, for the shop's settings. */
async function itemsOf(businessUserId) {
  const { data, error } = await supabaseAdmin.from('BusinessCatalogItem').select('id, name, kind, details, fulfillment_modes').eq('business_user_id', businessUserId).eq('status', 'active')
    .eq('is_orderable', true).order('sort_order').order('id').limit(500);
  if (error) throw Object.assign(new Error("We couldn't load your items. Please try again."), { statusCode: 503, code: 'UNAVAILABLE' });
  return { sent: data.some((item) => (item.fulfillment_modes || []).some((way) => ['local_delivery', 'shipping'].includes(way))),
    items: data.map((item) => ({ id: item.id, name: item.name, returnable: returnable(item), can_change: !batches.batchOf(item) })) };
}

/** How customers read every choice, by its days and who pays the postage ("none" without mail): the settings show the one being picked. */
const readsOf = (sent) => ({ 0: words({ days: 0 }), ...Object.fromEntries([14, 30].flatMap((days) => ['customer', 'shop', 'none'].map((who) => [`${days}.${who}`, words({ days, by_mail: who !== 'none', postage: who }, { sent })]))) });

/** The team's view: what the shop set, whether it chose at all, its places, its items, and how customers read it. */
async function teamView(businessUserId, stored) {
  const now = resolve(stored);
  const [{ items, sent }, { data: places, error }] = await Promise.all([itemsOf(businessUserId),
    supabaseAdmin.from('BusinessLocation').select('id, label, address, city, state, zipcode, is_primary').eq('business_user_id', businessUserId).eq('is_active', true).order('is_primary', { ascending: false }).limit(50)]);
  if (error) throw Object.assign(new Error("We couldn't load your places. Please try again."), { statusCode: 503, code: 'UNAVAILABLE' });
  const open = places.filter((one) => one.address);
  return { ...now, chosen: now.days !== null, location_id: open.some((one) => one.id === now.location_id) ? now.location_id : null,
    places: open.map((one) => ({ id: one.id, name: one.label || null, address: [one.address, one.city, [one.state, one.zipcode].filter(Boolean).join(' ')].filter(Boolean).join(', ') })),
    items, customers_read: words(now, { sent }), customers_read_if: readsOf(sent) };
}

/** The shop says of these items whether they can be returned. Each is written only as it was read. Answers how many changed. */
async function setItems(businessUserId, itemIds, on) {
  let updated = 0;
  for (let attempt = 0, left = [...new Set(itemIds)]; left.length && attempt < 4; attempt += 1) {
    /* eslint-disable no-await-in-loop -- again only for what somebody else changed in between */
    const { data: rows, error } = await supabaseAdmin.from('BusinessCatalogItem').select('id, kind, details, updated_at').eq('business_user_id', businessUserId).in('id', left);
    if (error) throw new Error(error.message);
    left = [];
    for (const row of rows.filter((one) => !batches.batchOf(one) && one.details?.returnable !== on)) {
      const { data, error: failed } = await supabaseAdmin.from('BusinessCatalogItem').update({ details: { ...(row.details || {}), returnable: on }, updated_at: new Date().toISOString() })
        .eq('id', row.id).eq('business_user_id', businessUserId).eq('updated_at', row.updated_at).select('id');
      if (failed) throw new Error(failed.message);
      if (data.length) updated += 1; else left.push(row.id);
    }
    /* eslint-enable no-await-in-loop */
  }
  return updated;
}

module.exports = { CANT, resolve, check, merged, mayStand, returnable, words, itemWords, bagWords, withoutThese, teamView, setItems };
