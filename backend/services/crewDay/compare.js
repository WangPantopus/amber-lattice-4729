'use strict';

/**
 * The same work by itself, or with the street (docs/product/crew-day/README.md).
 *
 *  - A saving is said only when all of it is true at that moment: the crew confirmed that its catalog service is the same work and
 *    whether tax is in that price, the service is published with one fixed price, both totals are what a home would pay, the day's is
 *    lower, and the day still takes homes. Otherwise a home reads no saving and not why; the crew reads why (`usualOf`).
 *  - Where the crew's word is that sales tax comes on top of its catalog price, no total by itself is known yet (`totalKnown`): homes read no
 *    saving, and the crew reads that. The way there stays.
 *  - It is conditional until everybody may know that the day goes ahead (./publicly.js).
 *  - By itself stays possible, whatever becomes of the day: the crew's own booking page for the service, or a message that nobody
 *    has sent yet. Neither books, holds or tells anything, and neither names a home, a street or how the day is doing.
 *
 * What the crew confirmed stands on the price option as `same`, with a mark over everything it was confirmed for: when any of it
 * changes, the mark no longer fits and the crew is asked again.
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const blockService = require('../blockService');
const serviceBooking = require('../scheduling/serviceBooking');
const { schedulingOn } = require('../scheduling/schedulingShared');
const rules = require('./rules');
const store = require('./store');
const publicly = require('./publicly');

const { CrewDayError } = rules;
const UUID = /^[0-9a-f-]{36}$/i;
// `none`: the crew's word that its work isn't taxed. It holds only while the day says so too.
const TAXES = ['inside', 'added', 'none'];
// One amount for the visit: "per hour" or "per foot" multiplies it. The same units as a booking takes.
const ONE_AMOUNT = /^(flat( rate| fee)?|fixed|each|total|((per )?(visit|session|service|class|job|appointment|rental)))?$/i;
const m = rules.formatReceipt;
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, { field });

// ── What the crew confirms ─────────────────────────────────────

/** From the form: what a price option carries of the comparison. `before`: the stored option of the same id. Left out, what was confirmed stays. */
function kept(raw, before, field) {
  if (!raw?.usual_item_id) return {};
  const itemId = String(raw.usual_item_id);
  if (raw.same_work === undefined) return before?.same && before.usual_item_id === itemId ? { same: before.same } : {};
  if (raw.same_work === null) return {};
  const { price_cents: price, tax } = raw.same_work;
  if (!Number.isInteger(price) || !TAXES.includes(tax)) throw invalid('Say whether sales tax is in your catalog price.', field);
  return { same_work: { price_cents: price, tax } };
}

/** Everything the crew looked at when it said "the same work". The database keeps an object's keys in an order of its own. */
function markOf(option, day, item) {
  const takes = Object.entries(option.takes || {}).sort(([a], [b]) => a.localeCompare(b));
  return crypto.createHash('sha256').update(JSON.stringify([option.label, option.price_cents, takes, day.service, day.included || [], day.excluded || [], day.outside_only !== false, day.tax_rate_bp || 0,
    item.id, item.name, item.description || '', item.price_cents, item.price_unit || '', item.currency || 'USD'])).digest('hex').slice(0, 24);
}

async function itemsOf(ids) {
  if (!ids.length) return new Map();
  const { data, error } = await store.inParts(ids, 100, (some) => supabaseAdmin.from('BusinessCatalogItem')
    .select('id, business_user_id, name, description, kind, status, price_cents, price_max_cents, price_unit, currency').in('id', some));
  if (error) throw store.unavailable('usual_prices', error);
  return new Map((data || []).map((item) => [String(item.id), item]));
}

const isFixed = (item) => item.price_cents > 0 && !(item.price_max_cents > item.price_cents) && String(item.currency || 'USD').toUpperCase() === 'USD' && ONE_AMOUNT.test(String(item.price_unit || '').trim());
const isPublished = (item, businessUserId) => Boolean(item) && item.kind === 'service' && item.status === 'active' && String(item.business_user_id) === String(businessUserId);

/**
 * Before price options are written: each keeps its catalog service, and what the crew just confirmed gets its mark, for `day` (a
 * day, a form or an offer as one; a template has none and keeps no confirmation). No price is stored: it is read anew. Only a
 * request that carries `same_work` can be refused: opening a day never fails on a catalog price that moved.
 */
async function withUsualPrices(businessUserId, options, day = null) {
  const ids = [...new Set(options.map((o) => o.usual_item_id).filter(Boolean))];
  if (ids.some((id) => !UUID.test(id))) throw invalid('Pick the usual price from your catalog.', 'price_options');
  const items = await itemsOf(ids);
  return options.map(({ usual_price_cents: _old, same_work: said, ...option }, i) => {
    const item = items.get(option.usual_item_id);
    if (!item || String(item.business_user_id) !== String(businessUserId) || item.kind !== 'service') {
      const { usual_item_id: _gone, same: _same, ...plain } = option;
      return plain;
    }
    if (!said || !day) return option;
    const field = `price_options.${i}.same_work`;
    if (!isPublished(item, businessUserId) || !isFixed(item)) throw invalid('Only a published service with one fixed price can be compared.', field);
    if (item.price_cents !== said.price_cents) throw invalid(`Your catalog price is ${m(item.price_cents)} now. Open this page again and look at it once more.`, field);
    if (said.tax === 'none' && day.tax_rate_bp > 0) throw invalid('Say whether sales tax is in your catalog price.', field);
    return { ...option, same: { mark: markOf(option, day, item), tax: said.tax, at: new Date().toISOString() } };
  });
}

// ── Both totals ────────────────────────────────────────────────

/** Paid whole when it is booked online: exactly the catalog price is charged there, whatever was said of the tax. */
const paidOnline = (item) => item.booking?.pay_now_cents >= item.price_cents;
/** What a home pays for the visit by itself: { cents, with_tax }. */
function alone(item, tax, day) {
  const rate = day.tax_rate_bp || 0;
  const added = rate > 0 && tax === 'added';
  return added && !paidOnline(item) ? { cents: item.price_cents + Math.round((item.price_cents * rate) / 10000), with_tax: true } : { cents: item.price_cents, with_tax: rate > 0 && !added };
}

/**
 * Whether what a home pays by itself is known to the cent. Tax inside the price, no tax, and a price that is paid whole online are. Tax that is
 * added isn't: nobody has shown yet that this service has the day's own rate and rounding at that home.
 * THE ONE PLACE where a tax lookup for the home's address can say so later. What the crew answered is kept, so nobody is asked again then.
 */
const totalKnown = (item, tax, day) => !(day.tax_rate_bp > 0 && tax === 'added') || paidOnline(item);

/** Where the comparison of one price stands: { state, item, cents, with_tax }, or null when the crew picked no catalog service. */
function stateOf(option, day, items) {
  if (option.needs_look || !option.price_cents || !option.usual_item_id) return null;
  const item = items.get(String(option.usual_item_id));
  if (!isPublished(item, day.business_user_id)) return { state: 'gone' };
  if (!isFixed(item)) return { state: 'not_fixed', item };
  const most = alone(item, 'added', day).cents;
  if (most <= option.price_cents) return { state: 'not_lower', item };
  if (!require('./days').taxSaid(day)) return { state: 'tax', item };
  if (!option.same) return { state: 'confirm', item };
  if (option.same.mark !== markOf(option, day, item)) return { state: 'changed', item };
  if (!totalKnown(item, option.same.tax, day)) return { state: 'tax_added', item, tax: option.same.tax };
  const total = alone(item, option.same.tax, day);
  return { state: total.cents > option.price_cents ? 'shown' : 'not_lower', item, tax: option.same.tax, ...total };
}

/** Which of these services can be booked online now. Asked apart, because `attachBooking` answers none when it couldn't read. */
async function openOnline(ids) {
  if (!ids.length || !schedulingOn()) return new Set();
  const { data, error } = await store.inParts(ids, 100, (some) => supabaseAdmin.from('EventType').select('catalog_item_id, is_active, visibility, page:page_id(is_live, is_paused)').in('catalog_item_id', some).eq('is_active', true));
  if (error) throw store.unavailable('usual_booking', error);
  return new Set((data || []).filter((link) => link.visibility === 'public' && link.page?.is_live && !link.page.is_paused).map((link) => String(link.catalog_item_id)));
}

/** Everything these days' prices are compared with, read now: a function (option, day) → where it stands. */
async function read(days) {
  const items = await itemsOf([...new Set(days.flatMap((day) => (day.price_options || []).map((o) => o.usual_item_id)).filter(Boolean).map(String))]);
  // Who is looking matters for the way there, not for the price.
  const [booked, open] = await Promise.all([serviceBooking.attachBooking([...items.values()], {}), openOnline([...items.keys()])]);
  // Without its booking page a price that is paid whole online would get tax on top, and a saving that isn't there.
  if (booked.some((item) => open.has(String(item.id)) && !item.book_url)) throw store.unavailable('usual_booking', new Error('booking pages unread'));
  const known = new Map(booked.map((item) => [String(item.id), item]));
  return (option, day) => stateOf(option, day, known);
}

/** What a home reads beside a price while the day takes homes, or null. */
function saving(option, day, stand) {
  const now = stand(option, day);
  if (now?.state !== 'shown') return null;
  const certain = publicly.goesAhead(day, publicly.lastTime(day.timezone));
  return { by_itself_cents: now.cents, together_cents: option.price_cents, save_cents: now.cents - option.price_cents, certain,
    text: `${m(option.price_cents)} with the street${certain ? '' : ', if the day goes ahead'}. ${m(now.cents)} by itself.` };
}

// ── By itself ──────────────────────────────────────────────────

/** The visit by itself for one price option, or for the work as a whole. `listed` false: a home asked for more than the listed price, and nobody knows its total. */
function way(day, option, stand, crewName, listed = true) {
  const now = option && listed ? stand(option, day) : null;
  // The same work, and its total where that is known.
  const same = now && (now.state === 'tax_added' || (['shown', 'not_lower'].includes(now.state) && now.cents)) ? now : null;
  const ahead = day.service_date >= rules.todayIn(day.timezone);
  const dateText = ahead ? rules.formatDay(day.service_date) : null;
  const service = (rules.SERVICES[day.service] || rules.SERVICES.other).label;
  // Which kind of home a price is for, where the day has several.
  const kind = option && (day.price_options || []).length > 1 ? `${option.label}: ` : '';
  const path = same?.item.book_url ? `${new URL(same.item.book_url).pathname}${ahead ? `?preferredDay=${day.service_date}` : ''}` : null;
  // The booking page names the catalog price alone: said here how the two belong together.
  const plus = same && same.cents > same.item.price_cents ? `: ${m(same.item.price_cents)} and tax` : same?.with_tax ? ', tax included' : '';
  const price = same?.cents ? `${kind}${m(same.cents)} by itself${plus}. ` : '';
  return {
    kind: path ? 'book' : 'ask', label: path ? 'Book it by itself' : 'Ask about a visit by itself',
    text: `${price}${path ? `Pick a time with ${crewName}${dateText ? `, around ${dateText} if you like` : ''}.` : `Write to ${crewName}.`} Nothing is booked yet.`, total_cents: same?.cents || null, path,
    // Also beside a booking page: where that can't be opened, the question can. It travels in a link, so it has only what the day says
    // in public, the service and the date: never the kind of home, its extras or its quote. The person adds those.
    words: `Hi! Could you do this by itself, without the Crew Day? ${service}${dateText ? `, around ${dateText}` : ''}.`,
    business_user_id: day.business_user_id, item_id: same?.item.id || null, date: ahead ? day.service_date : null, date_text: dateText,
  };
}

/** Whether anything of the crew's own prices is said to this person: its page is on, and nobody blocked the other. */
async function maySee(day, facts, userId = null) {
  return Boolean(facts?.published) && !(userId && await blockService.isBlocked(userId, day.business_user_id));
}

// ── Whole pages ────────────────────────────────────────────────

/** A comparison that can't be read is left out: no page fails on it. */
async function quietly(what, day, work) {
  try { return await work(); } catch (err) {
    logger.warn('crewDay.compare_unread', { crewDayId: day.id, what, error: err.message });
    return null;
  }
}

/** For the invitation: { seen, by_itself }. `seen(option)`: what stands beside each price. `taking`: whether the day takes homes. */
async function forInvitation(day, { facts, viewer = {}, taking, lowest }) {
  const none = { seen: () => ({ compare: null, by_itself: null }), by_itself: null };
  return await quietly('invitation', day, async () => {
    const [stand, goes] = await Promise.all([read([day]), maySee(day, facts, viewer.userId)]);
    // The crew itself needs no way to itself.
    const wayOf = (option) => (goes && !viewer.ofCrew ? way(day, option, stand, facts.name) : null);
    return {
      by_itself: wayOf(lowest),
      seen: (option) => {
        const both = taking && goes ? saving(option, day, stand) : null;
        return { compare: both, by_itself: wayOf(option), ...(both?.certain ? { usual_price_cents: both.by_itself_cents, save_cents: both.save_cents } : {}) };
      },
    };
  }) || none;
}

// A home that has no visit on this day: it waits, was turned down, or its day fell short or was called off.
const WITHOUT = ['waitlisted', 'declined', 'cancelled'];
/** For a home's own page: { compare, by_itself }. Beside a price that it hasn't accepted yet, and once it has no visit. The comparison only for the listed price while the day takes homes. */
async function forVisit(booking, day, { facts, taking }) {
  const none = { compare: null, by_itself: null };
  const items = booking.line_items || [];
  const listed = items.every((item) => item.kind === 'option') && !(booking.add_on_ids || []).length;
  const offered = booking.status === 'price_offered';
  const without = WITHOUT.includes(booking.status) && booking.cancelled_by !== 'household' && !rules.workDone(booking);
  if (!offered && !without) return none;
  const pricing = offered && taking && listed;
  return await quietly('visit', day, async () => {
    const option = (day.price_options || []).find((o) => o.id === booking.option_id) || null;
    const [stand, goes, rowsOf] = await Promise.all([read([day]), maySee(day, facts, booking.household_user_id), pricing ? store.bookingsByDay([day.id]) : null]);
    const rows = rowsOf?.get(String(day.id)) || [];
    // The price it was given may be older than the list's.
    const same = pricing && option?.price_cents === booking.price_cents && !publicly.isFull(day, rows) && publicly.forNew(day, rows).key !== 'closed';
    return { compare: same && goes ? saving(option, day, stand) : null, by_itself: goes ? way(day, option, stand, facts.name, listed) : null };
  }) || none;
}

// ── For the crew ───────────────────────────────────────────────

const TEXTS = {
  shown: (now, option) => `While the day takes homes, they see ${m(now.cents)} by itself beside your ${m(option.price_cents)}.`,
  confirm: (now) => `Is this the same work as ${now.item.name} in your catalog? Homes see no saving until you say so.`,
  changed: () => 'Something changed since you confirmed it. Homes see no saving until you look again.',
  tax_added: () => 'Homes can\'t compare yet, because tax is added to your catalog price. We show it once tax is looked up for each home.',
  not_lower: () => 'Your catalog price isn\'t higher than this one, so there is no saving to show.',
  not_fixed: () => 'That catalog price is a range or by the hour. Only one fixed price can be compared.',
  gone: () => 'That service isn\'t in your published catalog now.',
  tax: () => 'Say first how much sales tax is in this day\'s prices.',
};
/** The day's own price options for its crew, each with where its comparison stands. Without the right to see money, nothing of it. */
async function forCrew(day, { seesMoney = false } = {}) {
  const stand = seesMoney ? await quietly('crew', day, () => read([day])) : null;
  return (day.price_options || []).map(({ same, usual_price_cents: _old, ...option }) => {
    if (!stand) return option;
    const now = stand({ ...option, same }, day);
    const seen = saving({ ...option, same }, day, stand);
    return {
      ...option,
      // Phones from the stores draw a preview from this: only what a home would read there too.
      ...(seen?.certain ? { usual_price_cents: seen.by_itself_cents } : {}),
      usual: now && { state: now.state, text: TEXTS[now.state](now, option), name: now.item?.name || null, price_cents: now.item?.price_cents ?? null, total_cents: now.cents ?? null, tax: now.tax || null, item_id: option.usual_item_id },
    };
  });
}

module.exports = { kept, withUsualPrices, saving, way, forInvitation, forVisit, forCrew, markOf, stateOf, isFixed };
