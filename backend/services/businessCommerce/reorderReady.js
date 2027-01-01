'use strict';

/**
 * "Remind me to order this again" (V2.2 M30): whether a reminder about an order may be sent now. It only reads. Nothing is ordered, held,
 * paid or written, and no reward or gift card is looked at. Asked right before a reminder, by whoever keeps them (ai/followUps.js), and with
 * `setup` when one is chosen: that is for a later day, so a shop closed today is no reason against it. Everything else is asked as always.
 *
 *   go       it can be ordered there today, at least one thing of it. What is missing or costs more, the bag says when it opens.
 *   skip     not this time: the next date stands.
 *   end      never again: the reminder is over.
 *   unknown  it couldn't be read. Nothing is sent and nothing is claimed; it may be asked again.
 *
 * A reminder leads to the order's own page (`/order/<id>`), where "Order again" opens the bag and asks before it replaces one. Opening it
 * does nothing by itself.
 *
 * `why` is a word for the code, not for the person: it says something about them or the shop, so it goes into no notice.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { openWindows, isOpenNow, locationZone } = require('../scheduling/businessHours');
const settingsOf = require('./settings');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// An order that came to nothing is none.
const CAME_TO_NOTHING = ['pending_payment', 'declined', 'cancelled', 'expired', 'no_show'];
// These say how things are. A limit (429), a timeout or a fault says nothing (as in marketplace/exactWatches.js).
const ANSWERS = new Set([400, 403, 404, 409, 410, 422]);
const MOST_LINES = 50;

const go = (why = null) => ({ answer: 'go', why });
const skip = (why) => ({ answer: 'skip', why });
const end = (why) => ({ answer: 'end', why });

const read = async (query) => {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
};

/**
 * An order for pickup that was picked up, and is known to be: with the customer's code, or by the shop's own tap, which leaves who it was. One that the clock closed, or
 * from before that was kept, is not.
 */
const pickedUp = (order) => require('./carSide').isPickup(order) && order.status === 'completed' && order.pickup_proof !== 'unconfirmed'
  && (order.pickup_proof === 'code' || Boolean(order.handed_over_by_user_id));

/** Is the place open at some time from now until its day ends? Null: it keeps no hours, or nobody knows where its clock is. */
function opensToday(place, now) {
  const zone = locationZone(place);
  if (!zone) return null;
  const hours = { timezone: zone, weekly: place.hours || [], special: new Map((place.special || []).map((day) => [String(day.date).slice(0, 10), day])) };
  if (openWindows(hours, now, DateTime.fromMillis(now, { zone }).endOf('day').toMillis()).length) return true;
  return isOpenNow({ timezone: zone, weekly: hours.weekly, special: place.special || [] }, now) === null ? null : false;
}

/** One thing of the order in a bag of its own, as its buyer: can it be ordered? { yes } or { end, why }. Throws when it can't be read. */
async function askTheBag(order, line, userId) {
  try {
    const bag = await require('./orders').preview(order.business_user_id, {
      payment_mode: 'prepaid', location_id: order.location_id,
      items: [{ catalog_item_id: line.catalog_item_id, quantity: 1, modifier_option_ids: (line.selected_modifiers || []).map((option) => `${option.group_id}:${option.option_id}`) }],
    }, { id: userId });
    const said = new Set(bag.warnings.map((warning) => warning.code));
    // Blocked either way, or on the shop's team by now.
    if (said.has('BLOCKED') || said.has('OWN_BUSINESS')) return { end: true, why: 'NOT_FOR_THEM' };
    if (!bag.payment_modes_available.prepaid && !bag.payment_modes_available.pay_at_pickup) return { yes: false, why: 'NOT_TAKING_ORDERS' };
    return { yes: !said.has('OUT_OF_STOCK'), why: 'SOLD_OUT' };
  } catch (err) {
    // The thing or a choice isn't there as it was: that is an answer. Anything else is unread.
    if (ANSWERS.has(err?.statusCode)) return { yes: false, why: 'SOLD_OUT' };
    throw err;
  }
}

async function look(userId, orderId, { since, now, setup }) {
  const order = await read(supabaseAdmin.from('BusinessOrder').select('*').eq('id', orderId).maybeSingle());
  if (!order || String(order.customer_user_id) !== String(userId)) return end('NOT_THEIRS');
  if (!pickedUp(order)) return end('NOT_PICKED_UP');

  const [person, shop, place, lines] = await Promise.all([
    read(supabaseAdmin.from('User').select('id').eq('id', userId).maybeSingle()),
    settingsOf.read(order.business_user_id),
    order.location_id ? read(supabaseAdmin.from('BusinessLocation').select('id, is_active, timezone, location, '
      + 'hours:BusinessHours(day_of_week, open_time, close_time, is_closed), special:BusinessSpecialHours(date, open_time, close_time, is_closed)')
      .eq('id', order.location_id).eq('business_user_id', order.business_user_id).maybeSingle()) : null,
    read(supabaseAdmin.from('BusinessOrderItem').select('catalog_item_id, selected_modifiers').eq('order_id', order.id).order('created_at').limit(MOST_LINES)),
  ]);
  if (!person) return end('NOT_THEIRS');
  if (!shop.profile) return end('SHOP_GONE');
  // The reminder was for this very place: another one of the shop's is another order.
  if (!place || !place.is_active) return end('PLACE_GONE');

  const ids = [...new Set((lines || []).map((line) => line.catalog_item_id).filter(Boolean))];
  const items = ids.length ? await read(supabaseAdmin.from('BusinessCatalogItem').select('id, status, is_orderable').in('id', ids).eq('business_user_id', order.business_user_id)) : [];
  const there = new Map(items.filter((item) => item.status !== 'archived').map((item) => [item.id, item]));
  if (!there.size) return end('NOTHING_LEFT');

  if (await require('./orderHelp').moneyIsOpen(order, now)) return skip('REFUND_OPEN');
  if (since) {
    const later = await read(supabaseAdmin.from('BusinessOrder').select('id').eq('business_user_id', order.business_user_id).eq('customer_user_id', userId)
      .neq('id', order.id).not('status', 'in', `(${CAME_TO_NOTHING.join(',')})`).gte('created_at', new Date(since).toISOString()).limit(1));
    if (later.length) return skip('ORDERED_SINCE');
  }

  if (!shop.profile.is_published || !shop.settings.ordering_enabled) return skip('NOT_TAKING_ORDERS');
  const paused = settingsOf.pausedUntil(shop.settings, now);
  const zone = locationZone(place) || 'America/Los_Angeles';
  if (paused && Date.parse(paused) >= DateTime.fromMillis(now, { zone }).endOf('day').toMillis()) return skip('NOT_TAKING_ORDERS');
  if (!setup && opensToday(place, now) === false) return skip('CLOSED_TODAY');

  let why = 'SOLD_OUT';
  for (const line of lines) {
    const item = there.get(line.catalog_item_id);
    if (!item || item.status !== 'active' || item.is_orderable !== true) continue;
    const came = await askTheBag(order, line, userId);
    if (came.end) return end(came.why);
    if (came.yes) return go();
    why = came.why;
  }
  return skip(why);
}

/**
 * @param {string} userId  whose reminder it is
 * @param {string} orderId  the order it is about
 * @param {{ since?: string|number|Date|null, now?: number, setup?: boolean }} [when]  `since`: the reminder before this one, or when it was set. An order of
 *   theirs at this shop after that makes this one needless. `setup`: one is only being chosen; today's hours don't count
 * @returns {Promise<{ answer: 'go'|'skip'|'end'|'unknown', why: string|null }>} never throws
 */
async function reorderReady(userId, orderId, { since = null, now = Date.now(), setup = false } = {}) {
  if (!UUID.test(String(userId || '')) || !UUID.test(String(orderId || ''))) return end('NOT_THEIRS');
  try {
    return await look(userId, orderId, { since, now, setup });
  } catch (err) {
    logger.warn('reorderReady.unread', { orderId, error: err.message });
    return { answer: 'unknown', why: 'UNREAD' };
  }
}

module.exports = { reorderReady, pickedUp };
