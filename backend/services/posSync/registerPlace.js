'use strict';

/**
 * Which of the business's own places a register is at. Square counts stock for one of its locations, so what comes from it is there and nowhere
 * else: a business with several places says which one, in the connection's settings. The answer is kept in the connection's state as `place_id`:
 * a place, 'all' (one count for all of them, as it is without an answer), or nothing yet. One that can't be read is 'unknown', and
 * one given for another of Square's locations is 'again': neither is ever taken for "nothing yet", and nothing is sent until it is answered.
 *
 * With a place:
 *  - its items are sold there alone (available_at_location_ids is exactly that place), so every page, bag and price follows the rule there is;
 *  - only an order picked up there is handed to it, and only while all of that is certain (`takes`, asked twice by orderPush.js);
 *  - nobody can sell one of its items elsewhere by hand: the item's form and the change of many items refuse it (`refusal`, `bulkRefusal`).
 * When that place is closed its items are sold nowhere until another is chosen; never everywhere by themselves.
 *
 * Shopify tells one total for the whole shop and Stripe Products none, so neither is asked about.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const connections = require('./connections');
const soldAt = require('../businessCommerce/soldAt');
const { PosError } = require('./shared');

const PROVIDER = 'square';
const NAME = 'Square';
const ALL = 'all';
const { UNKNOWN_PLACE: UNKNOWN, ASK_AGAIN } = connections;
const TO_ANSWER = [UNKNOWN, ASK_AGAIN];
const ITEMS = 'BusinessCatalogItem';
// The buyer comes to that place for it: at the counter, or at the car outside.
const PICKED_UP = ['pickup', 'curbside'];
const QUESTION = 'Which of your places is this register’s?';

const things = (n) => `${n} ${n === 1 ? 'item' : 'items'}`;
const only = (id) => `{${id}}`;

/** What was answered: a place's id, 'all', one that is to be given again (TO_ANSWER), or null for nothing yet. */
const answerOf = (row) => (row?.provider === PROVIDER && connections.isLive(row) && connections.stateOf(row).place_id) || null;

/** The one place this register is at, or null where none was named. */
const placeOf = (row) => { const answer = answerOf(row); return answer === ALL || TO_ANSWER.includes(answer) ? null : answer; };

/** The answer for a connection that is at another of the provider's locations now. */
const movedAnswer = (answer) => (answer && answer !== ALL ? ASK_AGAIN : answer);

/** The business's places: { open: [{ id, name }] where people can pick up, isThere(id), nameOf(id) }. Throws when they can't be read. */
async function placesOf(businessUserId) {
  const { data, error } = await supabaseAdmin.from('BusinessLocation').select('id, label, address, city, is_active, location_type, is_primary')
    .eq('business_user_id', businessUserId).order('is_primary', { ascending: false }).order('created_at').limit(1000);
  if (error) throw new Error(error.message);
  const rows = data || [];
  const nameOf = (id) => { const row = rows.find((one) => one.id === id); return (row && soldAt.placeName(row)) || 'that place'; };
  return {
    open: rows.filter((row) => row.is_active && row.address && !soldAt.NOT_VISITED.has(row.location_type)).map((row) => ({ id: row.id, name: nameOf(row.id) })),
    isThere: (id) => rows.some((row) => row.id === id && row.is_active), nameOf,
  };
}

const itemsOf = (businessUserId, query) => query.eq('business_user_id', businessUserId).eq('external_provider', PROVIDER);

async function countOf(businessUserId) {
  const { count, error } = await itemsOf(businessUserId, supabaseAdmin.from(ITEMS).select('id', { count: 'exact', head: true })).neq('status', 'archived');
  if (error) throw new Error(error.message);
  return count || 0;
}

/**
 * Puts every item of this register at its place, archived ones too, as they can come back. One write for all that aren't there yet, so it can be
 * asked for at any time. Answers how many it moved. Without a place it changes nothing.
 */
async function settle(row) {
  const place = placeOf(row);
  if (!place) return 0;
  const { data, error } = await itemsOf(row.business_user_id, supabaseAdmin.from(ITEMS)
    .update({ available_at_location_ids: [place], updated_at: new Date().toISOString() }))
    .or(`available_at_location_ids.is.null,available_at_location_ids.neq.${only(place)}`).select('id');
  if (error) throw new Error(error.message);
  await follow(data);
  return (data || []).length;
}

/** "All of my places" after one of them: what was sold only there because of that answer is sold everywhere again. */
async function release(row, was) {
  const { data, error } = await itemsOf(row.business_user_id, supabaseAdmin.from(ITEMS)
    .update({ available_at_location_ids: [], updated_at: new Date().toISOString() })).eq('available_at_location_ids', only(was)).select('id');
  if (error) throw new Error(error.message);
  await follow(data);
}

/** What customers book is booked where its service is offered. */
const follow = (rows) => (rows?.length ? require('./syncEngine').followBookings(rows.map(({ id }) => id)) : null);

/** The items of this register that somebody set to other places than `place`: { count, names (three at most) }. `was`: the answer before, whose places weren't set by hand. */
async function setElsewhere(row, place, was) {
  let asked = itemsOf(row.business_user_id, supabaseAdmin.from(ITEMS).select('name', { count: 'exact' })).neq('status', 'archived')
    .neq('available_at_location_ids', '{}').neq('available_at_location_ids', only(place));
  if (was) asked = asked.neq('available_at_location_ids', only(was));
  const { data, count, error } = await asked.order('sort_order').order('id').limit(3);
  if (error) throw new Error(error.message);
  return { count: count || 0, names: (data || []).map(({ name }) => name) };
}

/**
 * Whether `asked` can be this register's answer: throws the refusal when it can't. Places set by hand are replaced only after the shop has read how
 * many there are: `seen` is the number it said yes to.
 */
async function check(row, asked, seen) {
  if (row.provider !== PROVIDER) throw new PosError('VALIDATION', 'Only Square is at one of your places.', { status: 400, field: 'place_id' });
  // Which place its items are tied to isn't kept any more: naming one puts them all right, "all" would leave them where they are.
  if (asked === ALL && TO_ANSWER.includes(answerOf(row))) throw new PosError('VALIDATION', 'Choose one of your places first.', { status: 400, field: 'place_id' });
  if (asked === ALL) return;
  const places = await placesOf(row.business_user_id);
  if (typeof asked !== 'string' || !places.open.some(({ id }) => id === asked)) throw new PosError('VALIDATION', 'Choose one of your places.', { status: 400, field: 'place_id' });
  const { count, names } = await setElsewhere(row, asked, placeOf(row));
  if (!count || (Number.isSafeInteger(seen) && seen >= count)) return;
  const name = places.nameOf(asked);
  const which = names.length === count ? `: ${names.join(', ')}` : `, among them ${names.join(', ')}`;
  throw new PosError('POS_PLACES_SET', `${things(count)} from ${NAME} ${count === 1 ? 'is' : 'are'} set to other places${which}. From now on ${count === 1 ? 'it is' : 'they are'} sold at ${name} only.`,
    { field: 'place_id', details: { count, names, place: name } });
}

/** After the answer was saved on `row`: its items follow. `was`: the place before. */
const follows = (row, was) => (placeOf(row) ? settle(row) : was && answerOf(row) === ALL ? release(row, was) : null);

/**
 * What the settings show: { question, places, chosen, text, problem }, or null for a business it isn't asked of: one place, no Square, or its
 * places can't be read now. `problem`: the chosen place is closed, and nothing is sold until another is chosen.
 */
async function view(row) {
  if (row?.provider !== PROVIDER || !connections.isLive(row)) return null;
  try {
    const [places, chosen] = [await placesOf(row.business_user_id), answerOf(row)];
    const place = placeOf(row);
    const open = TO_ANSWER.includes(chosen);
    if (places.open.length < 2 && !open && !(place && !places.open.some(({ id }) => id === place))) return null;
    const closed = Boolean(place) && !places.isThere(place);
    const count = closed ? await countOf(row.business_user_id) : 0;
    return {
      question: QUESTION, places: places.open, chosen: open ? null : chosen,
      text: closed || open ? null : place ? `Its items are sold at ${places.nameOf(place)} only${row.push_orders === true ? ', and only orders picked up there are sent to it' : ''}.`
        : chosen === ALL ? `Its items are sold at all of your places, with one count for all of them.`
          : 'Until you say, its items are offered at all of your places, with this one register’s stock.',
      problem: chosen === UNKNOWN ? 'We couldn’t read which place this register is at, so no orders are sent to it. Choose its place again.'
        : chosen === ASK_AGAIN ? 'This is another Square location now. Choose which of your places it is at. Until then no orders are sent to it.'
        : closed ? `${places.nameOf(place)} is closed, so ${count ? `the ${things(count)} from ${NAME} ${count === 1 ? 'is' : 'are'}` : `what comes from ${NAME} is`} sold nowhere. Choose which place this register is at now.` : null,
    };
  } catch (err) {
    logger.warn('posSync.places_unread', { businessUserId: row.business_user_id, error: err.message });
    return null;
  }
}

/** The connection whose items are tied to a place, with that place: { row, place }, or null. Throws when it can't be read. */
async function tied(businessUserId) {
  const row = await connections.read(businessUserId, PROVIDER);
  const place = placeOf(row);
  return place ? { row, place } : null;
}

/**
 * Whether an item of this register can be sold at `asked` (its form's list; empty: everywhere). Answers { places } to write, or { refused } in words.
 * "Everywhere" is right for a business that has only that one place.
 */
async function forItem(businessUserId, asked) {
  const now = await tied(businessUserId);
  if (!now) return { places: asked };
  const list = asked || [];
  if (list.length === 1 && list[0] === now.place) return { places: list };
  const places = await placesOf(businessUserId);
  if (!list.length && places.open.length === 1 && places.open[0].id === now.place) return { places: [now.place] };
  return { refused: `This item’s stock comes from ${NAME} at ${places.nameOf(now.place)}, so it can’t be sold elsewhere.` };
}

/** The same for many items at once, as a 400's body; null when they can be changed. */
async function bulkProblem(businessUserId, itemIds, asked) {
  if (asked === undefined) return null;
  const now = await tied(businessUserId);
  if (!now || (asked.length === 1 && asked[0] === now.place)) return null;
  const rows = await require('../businessMoney/shared').readByIds(itemIds, (some) => itemsOf(businessUserId, supabaseAdmin.from(ITEMS).select('id, name')).in('id', some));
  if (!rows.length) return null;
  const places = await placesOf(businessUserId);
  const names = rows.slice(0, 3).map(({ name }) => name).join(', ');
  return { error: `The stock of ${things(rows.length)} comes from ${NAME} at ${places.nameOf(now.place)}, so ${rows.length === 1 ? 'it' : 'they'} can’t be sold elsewhere: ${names}${rows.length > 3 ? ' and more' : ''}. Leave ${rows.length === 1 ? 'it' : 'them'} out and try again.`,
    code: 'VALIDATION', field: 'available_at_location_ids' };
}

/**
 * Whether this register is to hear of an order. A shop that never answered: of every one, as before. Else only where all of it is certain: the
 * answer can be read, the order is picked up, at the place it names itself (one whose place was deleted since names none: no other is taken for
 * it), and that place is the register's and still there. Throws when that can't be read.
 */
async function takes(row, order) {
  const answer = answerOf(row);
  if (!answer) return true;
  if (TO_ANSWER.includes(answer) || !order.location_id || !PICKED_UP.includes(order.fulfillment_mode)) return false;
  return answer === ALL || (order.location_id === answer && (await placesOf(row.business_user_id)).isThere(answer));
}

/**
 * The same once more, right before the order is sent: the connection and the order are read again. False when the order was called off, or the
 * register was disconnected, takes no orders any more, is another of its account's locations now, or was given another place, also one the order would fit.
 */
async function stillTakes(row, order) {
  const [now, { data: same, error }] = await Promise.all([connections.read(row.business_user_id, row.provider),
    supabaseAdmin.from('BusinessOrder').select('id, status, location_id, fulfillment_mode').eq('id', order.id).maybeSingle()]);
  if (error) throw new Error(error.message);
  if (!same || ['declined', 'cancelled'].includes(same.status) || !connections.isLive(now) || now.status !== 'active' || now.push_orders !== true
    || now.external_location_id !== row.external_location_id
    || now.merchant_external_id !== row.merchant_external_id || answerOf(now) !== answerOf(row)) return false;
  return takes(now, same);
}

module.exports = { ALL, answerOf, placeOf, movedAnswer, settle, check, follows, view, forItem, bulkProblem, takes, stillTakes };
