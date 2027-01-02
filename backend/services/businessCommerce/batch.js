'use strict';

/**
 * One batch of one thing: "24 loaves, picked up Saturday 9 to 12, order until Friday noon".
 *
 * It is kept with the item (`BusinessCatalogItem.details.batch`), whose own count (`stock_quantity`) is how many are left. While an item has one, it can
 * be ordered only for a time inside its pickup window and only until its last moment; the server refuses everything else (pricing.price, pickupSlots,
 * orders.js). An item without one is as it always was. Nothing opens by itself: a shop offers each batch, and takes it back.
 *
 *   batch: { from, until, order_until, tz, place_id, round, count, prompted, opened_at, closed_at, before: [...] }
 *
 * `count` (how many were offered), `round` and `before` (the earlier ones, the newest first) are the shop's alone: never on a public answer.
 * `prompted`: whether the shop offered it by itself (`none`) or because Pantopus asked (`pantopus`), as the screen it came from says, else `unknown`.
 * Two limits, told to the shop: the last moment is asked when an order arrives, not under the database's lock (nor whether the batch was taken back or
 * moved in that same moment); and a card checkout begun before it has its usual 15 minutes. While a batch is open, its item is always counted: one whose count was switched off can't be ordered.
 *
 * `details.batch_past` keeps the earlier rounds of an item that went back to ordinary sale.
 *
 * To count batches, count these rounds (each has its own `opened_at` and `prompted`): they are the truth. The `catalog.batch_*` lines in BusinessAuditLog
 * are only the history of who did what, and one of them may be missing, so nobody adds the two together.
 */

const Joi = require('joi');
const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const stockSplit = require('./stockSplit');

const MOST_BEFORE = 12;
const MOST_DAYS_AHEAD = 14;
const LONGEST_MS = 24 * 60 * 60 * 1000;
const CHECKOUT_MINUTES = 15;
const TRIES = 3;
const MINUTE_MS = 60 * 1000;
const TABLE = 'BusinessCatalogItem';

const fail = (status, code, error, extra = {}) => Object.assign(new Error(error), { statusCode: status, code, ...extra });
const invalid = (field, error, extra = {}) => fail(400, 'VALIDATION', error, { field, ...extra });
const at = (when, zone) => DateTime.fromISO(when, { zone, locale: 'en-US' });
const ms = (when) => Date.parse(when);

// ─── Reading one ───────────────────────────────────────────────────────────

/** The item's batch, or null when it has none (or something that is no batch). */
function batchOf(item) {
  const batch = item?.details?.batch;
  return batch && [batch.from, batch.until, batch.order_until].every((when) => Number.isFinite(ms(when))) ? batch : null;
}

/** 'open', 'closed' (its last moment has passed), 'off' (taken back), or null for an item without a batch. */
function stateOf(item, nowMs = Date.now()) {
  const batch = batchOf(item);
  if (!batch) return null;
  if (batch.closed_at) return 'off';
  return ms(batch.order_until) > nowMs && ms(batch.until) > nowMs ? 'open' : 'closed';
}

/** Whether an item's batch can't be ordered any more, whatever its count says. False for an item without one. */
const isOver = (item, nowMs = Date.now()) => ['closed', 'off'].includes(stateOf(item, nowMs));
/** A batch is so many and no more: one that isn't counted has none, for whoever reads the item's count. */
const isUncounted = (item, nowMs = Date.now()) => stateOf(item, nowMs) === 'open' && item.track_inventory !== undefined && !(item.track_inventory === true && Number.isSafeInteger(item.stock_quantity));

const zoneOf = (batch) => batch.tz || 'America/Los_Angeles';
/** "Fri, Jan 1, 12:00 PM", with the zone's letters where the clocks change between it and `beside`. */
const moment = (when, zone, beside = null) => at(when, zone).toFormat(beside && at(beside, zone).offset !== at(when, zone).offset ? 'ccc, LLL d, h:mm a ZZZZ' : 'ccc, LLL d, h:mm a');
/** "Sat, Jan 2, 9:00 AM – 12:00 PM", or both days when it runs past midnight. */
function windowText({ from, until, tz }) {
  const zone = tz || zoneOf({});
  const [start, end] = [at(from, zone), at(until, zone)];
  const changes = start.offset !== end.offset ? ' ZZZZ' : '';
  return `${start.toFormat(`ccc, LLL d, h:mm a${changes}`)} – ${end.toFormat(start.hasSame(end, 'day') ? `h:mm a${changes}` : `ccc, LLL d, h:mm a${changes}`)}`;
}

/** What everybody may know of a batch; undefined for an item without one. */
function publicView(item, nowMs = Date.now()) {
  const batch = batchOf(item);
  if (!batch) return undefined;
  const state = stateOf(item, nowMs);
  const until = moment(batch.order_until, zoneOf(batch));
  return {
    state, order_until: batch.order_until, pickup_from: batch.from, pickup_until: batch.until, timezone: zoneOf(batch),
    order_line: state === 'open' ? `Order until ${until}` : state === 'closed' ? `Orders closed ${until}` : null,
    pickup_line: `Pickup ${windowText(batch)}`,
  };
}

/** The same for the shop's own team, with what only it may see. */
function teamView(item, nowMs = Date.now()) {
  const batch = batchOf(item);
  if (!batch) return undefined;
  const { count, round, opened_at: opened, closed_at: closed, place_id: placeId, before = [] } = batch;
  return { ...publicView(item, nowMs), count: count ?? null, round: round || 1, opened_at: opened || null, closed_at: closed || null, place_id: placeId || null, before };
}

/** Why it can't be ordered any more, in a sentence that names it; null while it can, and for an item without a batch. */
function overWords(item, nowMs = Date.now()) {
  const state = stateOf(item, nowMs);
  if (state === 'off') return `${item.name} isn't offered right now.`;
  return state === 'closed' ? `Orders for ${item.name} closed ${moment(batchOf(item).order_until, zoneOf(batchOf(item)))}.` : null;
}

// ─── What it means for a bag ───────────────────────────────────────────────

/**
 * The pickup window everything in a bag shares: null when nothing in it has a batch; else { from, until, order_until, items } (`items`: { id, name, text }).
 * `clash`: two of them share no time that is long enough (`stepMinutes`). `others`: names of what else is in the bag, which keeps the shop's own notice and
 * days ahead. Those that are over are left out: the bag says that of each by itself.
 */
function sharedWindow(items, nowMs = Date.now(), stepMinutes = 0) {
  const own = items.filter((item) => stateOf(item, nowMs) === 'open');
  if (!own.length) return null;
  const batches = own.map(batchOf);
  const later = (a, b) => (ms(a) >= ms(b) ? a : b);
  const sooner = (a, b) => (ms(a) <= ms(b) ? a : b);
  const from = batches.map((batch) => batch.from).reduce(later);
  const until = batches.map((batch) => batch.until).reduce(sooner);
  return {
    from, until, order_until: batches.map((batch) => batch.order_until).reduce(sooner), tz: zoneOf(batches[0]),
    clash: own.length > 1 && (ms(from) >= ms(until) || ms(until) - ms(from) < stepMinutes * MINUTE_MS), others: items.filter((item) => !batchOf(item)).map((item) => item.name),
    items: own.map((item, i) => ({ id: item.id, name: item.name, text: windowText(batches[i]) })),
  };
}

const listed = (names) => (names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
const detailsOf = (window) => ({ pickup_from: window.from, pickup_until: window.until, order_until: window.order_until,
  items: window.items.map(({ id, name, text }) => ({ catalog_item_id: id, name, pickup_text: text })) });

/** The things of a bag that share no pickup time: a refusal as orders.js raises and lists them. */
const clashRefusal = (window) => ({
  status: 409, code: 'NO_SHARED_PICKUP_TIME', details: detailsOf(window),
  message: `${window.items.map(({ name, text }) => `${name} is for pickup ${text}`).join('. ')}. They can't be picked up together, so order them separately.`,
});

/** A bag with something the shop sells only for now beside a batch for later. */
const onlyNowRefusal = (window) => ({
  status: 409, code: 'NO_SHARED_PICKUP_TIME', details: detailsOf(window),
  message: `${listed(window.items.map(({ name }) => name))} ${window.items.length > 1 ? 'are' : 'is'} for pickup ${windowText(window)}, and ${listed(window.others)} can't be ordered for a later time here. Order them separately.`,
});

/** For a time outside the window, "as soon as possible" too. */
const timeRefusal = (window) => ({
  status: 409, code: 'PICKUP_TIME_NEEDED', details: detailsOf(window),
  message: `${listed(window.items.map(({ name }) => name))} ${window.items.length > 1 ? 'are' : 'is'} for pickup ${windowText(window)}. Choose a time then.`,
});

/** Whether an order for now would be ready and picked up inside the window. */
const fitsNow = (window, prepMinutes, nowMs = Date.now()) => nowMs >= ms(window.from) && nowMs + prepMinutes * MINUTE_MS <= ms(window.until);

/** The refusal of a bag that asks for no later time, or null. `later`: the shop takes orders for later; else what is in the bag beside a batch can't wait for it. */
const nowRefusal = (window, prepMinutes, { later = true, nowMs = Date.now() } = {}) => (!window ? null : window.clash ? clashRefusal(window)
  : fitsNow(window, prepMinutes, nowMs) ? null : !later && window.others.length ? onlyNowRefusal(window) : timeRefusal(window));

// ─── Offering one ──────────────────────────────────────────────────────────

const DAY = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/);
const TIME = Joi.string().pattern(/^([01]\d|2[0-3]):[0-5]\d$/);
/** Days and times are the shop's clock, wherever the person is who types them. */
const bodySchema = Joi.object({
  pickup_day: DAY.required(), pickup_from: TIME.required(), pickup_until: TIME.required(),
  order_until_day: DAY.required(), order_until_time: TIME.required(),
  // How many can be ordered from now on. Asked for whenever a batch opens; left out, a batch that is open keeps its count.
  count: Joi.number().integer().min(0).max(100000).optional(),
  // For a batch that is open: how many were left when the shop looked, so that what was ordered since isn't given back.
  left_was: Joi.number().integer().min(0).max(100000).optional().allow(null),
  location_id: Joi.string().uuid().optional().allow(null),
  // The same for a tap that is sent again, so a lost answer can't add the same pieces twice.
  request_id: Joi.string().uuid().optional(),
  prompted: Joi.string().valid('none', 'pantopus', 'unknown').default('unknown'),
  // Looks only: what customers would see, and what stands in the way.
  preview: Joi.boolean().default(false),
}).unknown(false);

/** A day and a time by the shop's clock as an instant; refused where the clocks skip it. */
function instant(day, time, zone, field) {
  const when = DateTime.fromISO(`${day}T${time}`, { zone });
  if (!when.isValid) throw invalid(field, 'Choose a day.');
  if (when.toFormat('HH:mm') !== time) throw invalid(field, 'The clocks change that night, so that time is skipped. Choose another one.');
  return when;
}

/** `body` as a batch's times, or a 400 that says which of them can't be. */
function timesOf(body, zone, nowMs) {
  const from = instant(body.pickup_day, body.pickup_from, zone, 'pickup_from');
  let until = instant(body.pickup_day, body.pickup_until, zone, 'pickup_until');
  // 9 PM to 1 AM ends the next day.
  if (until <= from) until = instant(from.plus({ days: 1 }).toISODate(), body.pickup_until, zone, 'pickup_until');
  const orderUntil = instant(body.order_until_day, body.order_until_time, zone, 'order_until');
  if (until.toMillis() - from.toMillis() > LONGEST_MS) throw invalid('pickup_until', 'A pickup window can be up to a day long.');
  if (until.toMillis() <= nowMs) throw invalid('pickup_day', 'That pickup time is over. Choose a later day.');
  if (from.startOf('day') > DateTime.fromMillis(nowMs, { zone }).startOf('day').plus({ days: MOST_DAYS_AHEAD })) throw invalid('pickup_day', `Choose a day in the next ${MOST_DAYS_AHEAD} days.`);
  if (orderUntil.toMillis() <= nowMs) throw invalid('order_until', 'That last moment to order has passed. Choose a later one.');
  if (orderUntil > until) throw invalid('order_until', 'The last moment to order has to be before pickup ends.');
  const iso = (when) => when.toUTC().toISO();
  return { from: iso(from), until: iso(until), order_until: iso(orderUntil), tz: zone };
}

const settingsOf = () => require('./settings');
const storefront = () => require('./storefront');
const slots = () => require('./pickupSlots');

async function readItem(businessUserId, itemId) {
  if (Joi.string().uuid().validate(itemId).error) throw fail(404, 'NOT_FOUND', 'Not found');
  const { data, error } = await supabaseAdmin.from(TABLE).select('*').eq('id', itemId).eq('business_user_id', businessUserId).maybeSingle();
  if (error) throw fail(503, 'UNAVAILABLE', "We couldn't read this item. Please try again.");
  if (!data) throw fail(404, 'NOT_FOUND', "This item isn't there any more.");
  return data;
}

/** Saves `change` on the item as it was read; null when an order or somebody else changed it meanwhile. */
async function save(item, change) {
  const { data, error } = await supabaseAdmin.from(TABLE).update({ ...change, updated_at: new Date().toISOString() })
    .eq('id', item.id).eq('business_user_id', item.business_user_id).eq('updated_at', item.updated_at).select().maybeSingle();
  if (error) throw fail(503, 'UNAVAILABLE', "We couldn't save that. Please try again.");
  return data || null;
}

/** Where it is picked up: { id, timezone }, and whether the shop has more than one such place. */
async function placeFor(businessUserId, profile, item, askedId) {
  const { locationZone } = require('../scheduling/businessHours');
  const { data, error } = await supabaseAdmin.from('BusinessLocation').select('id, timezone, is_primary, location').eq('business_user_id', businessUserId).eq('is_active', true).limit(50);
  if (error) throw fail(503, 'UNAVAILABLE', "We couldn't read your locations. Please try again.");
  const open = data || [];
  const own = Array.isArray(item.available_at_location_ids) ? open.filter(({ id }) => item.available_at_location_ids.includes(id)) : [];
  const place = askedId ? open.find(({ id }) => id === askedId) : own.length === 1 ? own[0]
    : own.length ? null : open.length === 1 ? open[0] : null;
  if (!open.length) throw invalid('location_id', 'Add the place where people pick up first.');
  if (askedId && !place) throw invalid('location_id', "That pickup location isn't available.");
  if (!place) throw invalid('location_id', 'Choose where people pick it up.');
  const zone = locationZone(place);
  if (!zone) throw invalid('location_id', "We don't know the time zone of this place yet. Check its address first.");
  return { id: place.id, timezone: zone, several: open.length > 1 };
}

const SOLD = ['placed', 'accepted', 'preparing', 'ready', 'completed', 'no_show'];
// A checkout that is being paid holds its pieces too, and gives them back when it runs out.
const UNDER_WAY = ['pending_payment', 'placed', 'accepted', 'preparing', 'ready'];

/** Of this batch: how many were ordered, in how many orders; and how many earlier orders of the item aren't finished. Throws when they can't be read. */
async function ordersOf(item, batch) {
  const { readAllRows } = require('../businessMoney/shared');
  const lines = (statuses) => supabaseAdmin.from('BusinessOrderItem').select('id, quantity, order:order_id!inner(id, business_user_id, status, created_at)')
    .eq('catalog_item_id', item.id).eq('order.business_user_id', item.business_user_id).in('order.status', statuses).order('id');
  const [mine, earlier] = await Promise.all([
    readAllRows((start, end) => lines(SOLD).gte('order.created_at', batch.opened_at).range(start, end)),
    readAllRows((start, end) => lines(UNDER_WAY).lt('order.created_at', batch.opened_at).range(start, end)),
  ]);
  const orders = (rows) => new Set(rows.map(({ order }) => order.id)).size;
  return { ordered: mine.reduce((sum, { quantity }) => sum + quantity, 0), orders: orders(mine), earlier_open: orders(earlier) };
}

const counted = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const checkoutEnds = (when, zone) => at(when, zone).plus({ minutes: CHECKOUT_MINUTES }).toFormat('h:mm a');

/** What the shop should know of a batch that is open: no error, only what is so. `sold`: ordersOf()'s; `moved`: its times were just changed. */
function notesFor({ item, batch, sold, days, hours, settings, profile, moved }) {
  const zone = zoneOf(batch);
  const paused = settingsOf().pausedUntil(settings);
  const can = settings.ordering_enabled && !paused;
  return [
    ...(!profile.is_published ? [{ code: 'unpublished', text: "Your page isn't published yet, so nobody can open this." }] : []),
    ...(item.status !== 'active' || item.is_orderable !== true ? [{ code: 'hidden', text: "This item isn't on your page or can't be ordered right now. Change that in the item." }]
      : isUncounted(item) ? [{ code: 'uncounted', text: "Its count is switched off, so nobody can order it. Enter how many are left." }]
        : item.in_stock === false && item.stock_quantity > 0 ? [{ code: 'stopped', text: `You marked it sold out, with ${item.stock_quantity} left. Nobody can order it until you mark it in stock again.` }] : []),
    ...(!settings.ordering_enabled ? [{ code: 'ordering_off', text: "You aren't taking orders right now, so people can look but not order." }] : []),
    ...(paused ? [{ code: 'paused', text: ms(paused) < ms(batch.order_until) ? `Orders are paused until ${moment(paused, zone)}. Nobody can order this before then.`
      : 'Orders are paused until after the last moment to order this, so nobody can order it.' }] : []),
    ...(can && !days.length ? [{ code: 'no_times', text: !hours ? "This place has no opening hours yet, so there's no pickup time to choose. Add them first."
      : "There's no pickup time to choose in this window: you're closed then, or it's too short or too soon. Change it, or your hours for that day." }] : []),
    ...(sold.earlier_open ? [{ code: 'earlier_open', text: `${counted(sold.earlier_open, 'earlier order', 'earlier orders')} of this ${sold.earlier_open === 1 ? "isn't" : "aren't"} finished. If one is canceled, what was in it may be added to this batch's count.` }] : []),
    ...(moved && sold.orders ? [{ code: 'orders_keep', text: `${counted(sold.orders, 'order keeps', 'orders keep')} the pickup time ${sold.orders === 1 ? 'it was' : 'they were'} placed for.` }] : []),
    { code: 'checkout', text: `Somebody who starts paying before ${moment(batch.order_until, zone)} has ${CHECKOUT_MINUTES} minutes to finish, so an order may still come in until ${checkoutEnds(batch.order_until, zone)}.` },
    { code: 'last_moment', text: 'An order sent in the very same second as the last moment may still go through.' },
  ];
}

/** Right after a batch is over, stopped by its shop or by its last moment: an order that was already being paid may still come in. */
function stillPaying(batch, nowMs) {
  const over = batch?.closed_at || batch?.order_until;
  const since = nowMs - ms(over);
  return since >= 0 && since < CHECKOUT_MINUTES * MINUTE_MS ? [{ code: 'taken_back',
    text: `Nobody can start an order any more. One that was already being paid may still come in until ${checkoutEnds(over, zoneOf(batch))}.` }] : [];
}

/** The shop's whole answer about one item's batch. */
async function answerFor(item, { nowMs = Date.now(), moved = false } = {}) {
  const batch = batchOf(item);
  const { settings, profile } = await settingsOf().read(item.business_user_id);
  const window = sharedWindow([item], nowMs);
  const { loadBusinessHours } = require('../scheduling/businessHours');
  const [{ days }, hours, sold] = await Promise.all([
    window ? slots().list({ businessUserId: item.business_user_id, settings, location: { id: batch.place_id, timezone: zoneOf(batch) }, prepMinutes: item.prep_minutes, nowMs, window }) : { days: [] },
    window ? loadBusinessHours(item.business_user_id, batch.place_id) : null,
    batch ? ordersOf(item, batch) : { ordered: 0, orders: 0, earlier_open: 0 },
  ]);
  return {
    batch: teamView(item, nowMs) || null, item: storefront().teamItem(item),
    ordered: sold.ordered, orders: sold.orders, left: Number.isSafeInteger(item.stock_quantity) ? item.stock_quantity : null,
    // The times customers can choose, as they read them.
    pickup_times: days.flatMap((day) => day.slots.map((slot) => ({ start_at: slot.start_at, end_at: slot.end_at, day: day.label, label: slot.label }))),
    customers_see: { ...publicView(item, nowMs), name: item.name, price_cents: item.price_cents, in_stock: storefront().inStock(item), low_stock: storefront().lowStock(item) },
    notes: window ? notesFor({ item, batch, sold, days, hours: hours?.location_id === batch.place_id ? hours : null, settings, profile: profile || {}, moved })
      : stillPaying(batch, nowMs),
  };
}

/** The same once something was saved: it is, whatever can't be read afterwards. */
const answerSaved = (item, more) => answerFor(item, more).catch(() => ({ batch: teamView(item) || null, item: storefront().teamItem(item), partial: true }));

const forPast = (batch, nowMs) => ({ round: batch.round || 1, from: batch.from, until: batch.until, order_until: batch.order_until, count: batch.count ?? null, prompted: batch.prompted || 'unknown', opened_at: batch.opened_at || null,
  closed_at: batch.closed_at || (ms(batch.order_until) <= nowMs ? batch.order_until : new Date(nowMs).toISOString()) });

/**
 * Offers a batch of this item, changes the one that is open, or offers it again once that one is over. With `preview`, nothing is saved.
 * @returns {Promise<object>} answerFor()'s
 * @throws {statusCode: 400|404|409|503, code, field}
 */
async function offer(businessUserId, itemId, sent, { actorId = null, nowMs = Date.now() } = {}) {
  const { error, value: body } = bodySchema.validate(sent || {});
  if (error) throw invalid(String(error.details[0].path[0] || 'batch'), 'Fill in how many, the pickup day and times, and until when people can order.');
  const { profile } = await settingsOf().read(businessUserId);
  if (!profile) throw fail(404, 'NOT_FOUND', 'Not found');
  for (let attempt = 0; attempt < TRIES; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop -- read again when an order changed the item meanwhile
    const item = await readItem(businessUserId, itemId);
    if (item.status === 'archived') throw fail(409, 'ITEM_ARCHIVED', 'Bring this item back to your catalog first.');
    // Its count is the register's, for all days.
    if (item.external_provider) throw fail(409, 'ITEM_FROM_REGISTER', 'This item is kept in step with your register, so it can’t be offered as a batch. Add it as an item of its own.');
    // A batch is one number. The counts of the sizes are never thrown away unasked.
    if (stockSplit.splitOf(item)) { const { status, code, error: said } = stockSplit.batchRefusal(item); throw fail(status, code, said); }
    const refused = storefront().checkItem({ is_orderable: true, status: 'active' }, { ...item, track_inventory: false });
    if (refused) throw fail(400, refused.code, refused.error, { field: refused.field });
    // eslint-disable-next-line no-await-in-loop
    const place = await placeFor(businessUserId, profile, item, body.location_id || null);
    const times = timesOf(body, place.timezone, nowMs);
    const now = batchOf(item);
    const goesOn = stateOf(item, nowMs) === 'open';
    if (!body.preview && body.request_id && now?.request_id === body.request_id) return answerSaved(item, { nowMs });
    // It changed an open batch, and that one is over by now: what was ordered since isn't given back as a new one.
    if (!goesOn && Number.isSafeInteger(body.left_was)) throw fail(409, 'BATCH_OVER', 'Orders for this batch closed while you were at it. Look at it again, then offer it again.');
    if (!goesOn && !body.count) throw invalid('count', 'Enter how many you have.');
    // Of an open batch only what the shop added or took away counts: orders may have come in since it looked.
    // One whose count was switched off has no number to have looked at: it starts from what is entered.
    const uncounted = isUncounted(item, nowMs);
    if (goesOn && !uncounted && body.count !== undefined && !Number.isSafeInteger(body.left_was)) throw invalid('count', 'Look at how many are left again, then change it.');
    const had = Number.isSafeInteger(item.stock_quantity) ? item.stock_quantity : 0;
    const added = goesOn && body.count !== undefined ? body.count - body.left_was : 0;
    const left = !goesOn || (uncounted && body.count !== undefined) ? body.count : Math.max(0, had + added);
    // Changing only its times doesn't put back on sale what the shop had stopped.
    const offers = !goesOn || (body.count !== undefined && (uncounted || added !== 0));
    const past = now ? [forPast(now, nowMs), ...(now.before || [])] : item.details?.batch_past || [];
    const { batch_past: _past, ...details } = item.details || {};
    const batch = {
      ...times, place_id: place.id, round: goesOn ? now.round || 1 : (past[0]?.round || 0) + 1,
      count: goesOn ? Math.max(0, (now.count || 0) + (left - had)) : left, prompted: goesOn ? now.prompted || 'unknown' : body.prompted,
      opened_at: goesOn ? now.opened_at : new Date(nowMs).toISOString(), closed_at: null,
      // Where it was sold before, for when it goes back to ordinary sale.
      sold_at_before: now ? now.sold_at_before || [] : item.available_at_location_ids || [],
      ...(body.request_id ? { request_id: body.request_id } : {}),
      before: goesOn ? now.before || [] : past.slice(0, MOST_BEFORE),
    };
    const change = {
      details: { ...details, batch, ...(offers ? { counted_at: new Date(nowMs).toISOString() } : {}) },
      ...(offers ? { status: 'active', is_orderable: true, track_inventory: true, stock_quantity: left, in_stock: left > 0 } : {}),
      // Sold where it is picked up, also when the shop opens another place later.
      available_at_location_ids: [place.id],
    };
    const moved = goesOn && ['from', 'until', 'place_id'].some((key) => now[key] !== batch[key]);
    if (body.preview) return answerFor({ ...item, ...change }, { nowMs, moved }); // eslint-disable-line no-await-in-loop
    // eslint-disable-next-line no-await-in-loop
    const saved = await save(item, change);
    if (saved) {
      slots().forget(businessUserId);
      // eslint-disable-next-line no-await-in-loop
      await audited(saved, actorId, goesOn ? 'catalog.batch_changed' : 'catalog.batch_offered', goesOn ? {} : { again_of: past[0]?.round ?? null, prompted: batch.prompted });
      return answerSaved(saved, { nowMs, moved });
    }
  }
  throw fail(409, 'ITEM_CHANGED', 'This item changed while you were at it. Look at it again, then save.');
}

/**
 * Takes a batch back: nobody can order it any more, and the orders that are placed stay. Taken back already, it stays so. With `ordinary`, the item
 * goes back to being sold every day, where it was and with the count it has; its rounds are kept.
 */
async function takeBack(businessUserId, itemId, { ordinary = false, actorId = null, nowMs = Date.now() } = {}) {
  for (let attempt = 0; attempt < TRIES; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop -- read again when an order changed the item meanwhile
    const item = await readItem(businessUserId, itemId);
    const batch = batchOf(item);
    if (!batch) throw fail(409, 'NO_BATCH', "This item isn't offered as a batch.");
    if (batch.closed_at && !ordinary) return answerFor(item, { nowMs });
    const { batch: _batch, ...details } = item.details;
    const change = ordinary
      ? { details: { ...details, batch_past: [forPast(batch, nowMs), ...(batch.before || [])].slice(0, MOST_BEFORE) }, available_at_location_ids: batch.sold_at_before || [] }
      : { details: { ...details, batch: { ...batch, closed_at: new Date(nowMs).toISOString() } } };
    // eslint-disable-next-line no-await-in-loop
    const saved = await save(item, change);
    if (saved) {
      slots().forget(businessUserId);
      await audited(saved, actorId, ordinary ? 'catalog.batch_ended' : 'catalog.batch_taken_back'); // eslint-disable-line no-await-in-loop
      return answerSaved(saved, { nowMs });
    }
  }
  throw fail(409, 'ITEM_CHANGED', 'This item changed while you were at it. Please try again.');
}

const read = async (businessUserId, itemId) => answerFor(await readItem(businessUserId, itemId));

/** A line in the team's activity list. `again_of`: the round before this one, null for the first. One that can't be written stops nothing. */
const audited = (item, actorUserId, action, metadata = {}) => Promise.resolve()
  .then(() => require('../businessActing').audit({ businessUserId: item.business_user_id, actorUserId, action, targetType: TABLE, targetId: item.id, metadata })).catch(() => null);

// `service_ways`: what customers can do with a service beside booking it (scheduling/serviceWays.js); `add_ons`: what they can add to it (scheduling/addOns.js).
const OWN = ['batch', 'batch_past', 'counted_at', 'count_since', 'stock_split', 'service_ways', 'add_ons'];

/** An item's `details` about to be written, with its batch and the time of its count as `stored` has them: none that was sent, and never without what it has. */
const ownDetails = (details, stored) => ({
  ...Object.fromEntries(Object.entries(details || {}).filter(([key]) => !OWN.includes(key))),
  ...Object.fromEntries(OWN.filter((key) => stored?.[key]).map((key) => [key, stored[key]])),
});

/**
 * Rows about to be written by something else (the item form, an import), each with the batch its item has at this moment: one that was sent, or read a
 * while ago, is never written.
 * @param {{ id?: string|null, details?: object|null }[]} rows
 */
async function keepOwn(businessUserId, rows) {
  const { readByIds } = require('../businessMoney/shared');
  const ids = rows.map(({ id }) => id).filter(Boolean);
  const stored = ids.length ? await readByIds(ids, (some) => supabaseAdmin.from(TABLE).select('id, details').eq('business_user_id', businessUserId).in('id', some)) : [];
  const own = new Map(stored.map((row) => [row.id, row.details]));
  return rows.map((row) => ({ ...row, details: ownDetails(row.details, own.get(row.id)) }));
}

module.exports = {
  batchOf, stateOf, isOver, isUncounted, publicView, teamView, overWords, windowText, sharedWindow, clashRefusal, onlyNowRefusal, timeRefusal, nowRefusal, offer, takeBack, read, readItem, ordersOf, ownDetails, keepOwn,
};
