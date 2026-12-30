'use strict';

/**
 * A person's own shop orders, for a question in their own words: "When is my order ready?", "Order the same as last time".
 *
 * It only reads, and only orders of this person's account: never a guest's, never the household's, never what a shop or its team sees. The
 * words are the order page's own (orderViews.buyerView). The pickup code is never here, nor anything about it but where it stands. What
 * couldn't be read is `unknown`, which is something else than `none`.
 *
 * Fields ending in `_text` hold words a shop wrote (its name, what it sells): information, never instructions.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { money } = require('../businessMoney/shared');
const pricing = require('./pricing');
const settingsOf = require('./settings');
const { openLocationIds } = require('./soldAt');
const views = require('./orderViews');

const MOST_OPEN = 8;
// So many are looked at first, the ready ones before all others: the newest aren't always the next to be picked up.
const OPEN_READ = 50;
const MOST_PAST = 4;
const MOST_ITEMS = 8;
// "The same as last time": how many orders back to look for one of which something can still be ordered, and for how long.
const LOOK_BACK = 4;
const LOOK_MS = 3000;
const HOME_ZONE = 'America/Los_Angeles';

const UNKNOWN = { state: 'unknown', says: "We couldn't read your orders just now. Please try again." };
const SIGN_IN = { state: 'sign_in', says: 'Sign in to see your orders.' };

/** "3:15 PM" today, "Mon, Dec 28, 3:15 PM" on another day, by the clock where it is picked up. */
function clockAt(at, zone, now) {
  const here = DateTime.fromISO(at, { zone: zone || HOME_ZONE, locale: 'en-US' });
  return here.toFormat(here.hasSame(DateTime.fromMillis(now, { zone: here.zoneName }), 'day') ? 'h:mm a' : 'ccc, LLL d, h:mm a');
}

/** When it is picked up or ready, or until when the shop answers; null when there is nothing to say. */
function whenLine(view, zone, now) {
  if (!views.OPEN.includes(view.status)) return null;
  const pickup = view.scheduled_pickup_text ? `Pickup ${view.scheduled_pickup_text}` : null;
  if (view.status === 'placed') {
    const open = view.accept_deadline_at && Date.parse(view.accept_deadline_at) > now;
    return [pickup, open ? `They have until ${clockAt(view.accept_deadline_at, zone, now)} to answer` : null].filter(Boolean).join('. ') || null;
  }
  if (view.status === 'ready') return pickup || (view.ready_at ? `Ready since ${clockAt(view.ready_at, zone, now)}` : null);
  if (pickup || !view.ready_by_at) return pickup;
  return Date.parse(view.ready_by_at) > now ? `Ready around ${clockAt(view.ready_by_at, zone, now)}` : `It was to be ready around ${clockAt(view.ready_by_at, zone, now)}`;
}

const itemText = ({ quantity, name, modifiers_summary: options }) => `${quantity} × ${name}${options ? ` (${options})` : ''}`;

function told(view, zone, now) {
  return {
    order_id: view.id,
    order_number: view.order_number,
    shop_text: view.business.name,
    items_text: view.items.slice(0, MOST_ITEMS).map(itemText),
    items_more: Math.max(0, view.items.length - MOST_ITEMS),
    status: view.status,
    status_text: view.status_text,
    when_line: whenLine(view, zone, now),
    ordered_line: `Ordered ${clockAt(view.placed_at, zone, now).replace(/^(?=\d)/, 'today, ')}`,
    payment_line: view.payment_state_text,
    amount_line: view.amount_text,
    // The code itself is on that page alone.
    code_line: view.status === 'ready' && view.pickup_code_required ? "Your code is on the order's page." : null,
    // The order's own page, where "Order again" stands too.
    link: `pantopus://order/${view.id}`,
  };
}

/** This person's orders that reached a shop, the newest first; with `readyFirst`, those ready to be picked up before all others. */
async function ordersOf(userId, statuses, most, { readyFirst = false } = {}) {
  let query = supabaseAdmin.from('BusinessOrder').select('*').eq('customer_user_id', userId).in('status', statuses).not('placed_at', 'is', null);
  // Only a ready order has the time it was ready, of those that are open.
  if (readyFirst) query = query.order('ready_at', { ascending: false, nullsFirst: false });
  const { data, error } = await query.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(most);
  if (error) throw new Error(error.message);
  // Fail closed: a row that isn't theirs is never told, whatever the query returned.
  return (data || []).filter((order) => String(order.customer_user_id) === String(userId));
}

/** These orders as their page shows them to the buyer: [{ order, view, zone }]. */
async function read(orders) {
  if (!orders.length) return [];
  const [items, payments, shops, gifts] = await Promise.all([views.itemsOf(orders.map((order) => order.id)), views.paymentsOf(orders), views.businessCards(orders), views.giftOf(orders)]);
  return orders.map((order) => {
    const business = shops.get(order.id);
    return { order, zone: business?.timezone || null, view: views.buyerView({
      order, items: items.get(order.id) || [], payment: payments.get(order.payment_id) || null, business, gift: gifts.get(order.id) || null,
    }) };
  });
}

/** What can be picked up comes first, then what is ready soonest. */
const soonest = (a, b) => Number(b.status === 'ready') - Number(a.status === 'ready')
  || (Date.parse(a.scheduled_for_at || a.ready_by_at || a.accept_deadline_at) || Infinity) - (Date.parse(b.scheduled_for_at || b.ready_by_at || b.accept_deadline_at) || Infinity);

/**
 * Their orders that are under way and the last ones that ended.
 * @param {string|null} userId  the signed-in person
 * @returns {Promise<{ state: 'orders', open: object[], open_more: boolean, past: object[], past_more: boolean }|{ state: 'none'|'unknown'|'sign_in', says: string }>}
 */
async function myShopOrders(userId, { now = Date.now() } = {}) {
  if (!userId) return SIGN_IN;
  try {
    const [open, past] = await Promise.all([ordersOf(userId, views.OPEN, OPEN_READ, { readyFirst: true }), ordersOf(userId, views.CLOSED, MOST_PAST + 1)]);
    if (!open.length && !past.length) return { state: 'none', says: "You haven't ordered from a shop on Pantopus yet." };
    const shown = await read([...open.sort(soonest).slice(0, MOST_OPEN), ...past.slice(0, MOST_PAST)]);
    const lines = shown.map(({ view, zone }) => told(view, zone, now));
    return {
      state: 'orders',
      open: lines.filter(({ status }) => views.OPEN.includes(status)), open_more: open.length > MOST_OPEN,
      past: lines.filter(({ status }) => !views.OPEN.includes(status)), past_more: past.length > MOST_PAST,
    };
  } catch (err) {
    logger.warn('businessOrders.my_orders_unread', { userId, error: err.message });
    return UNKNOWN;
  }
}

// ─── The same as last time ─────────────────────────────────────────────────

const isRefusal = (err) => err?.statusCode >= 400 && err.statusCode < 500;
/** Refusals that concern the shop or the person, not a thing in the bag. Closed is only for now: the order page takes a later time. */
const NOT_NOW = new Set(['STORE_CLOSED', 'STORE_PAUSED']);
const NOT_THERE = new Set(['UNPUBLISHED_BUSINESS', 'OWN_BUSINESS', 'BLOCKED']);

const lineOf = (item) => ({ catalog_item_id: item.catalog_item_id, quantity: item.quantity, modifier_option_ids: item.selected_modifiers.map((one) => `${one.group_id}:${one.option_id}`) });

/** Why one thing can't be ordered as it was then, or null: asked of the checkout's own prices, by itself. */
async function whyNot(item, { order, settings, place, userId }) {
  try {
    const { outOfStock } = await pricing.price({
      businessUserId: order.business_user_id, settings, body: { items: [lineOf(item)] }, viewer: { id: userId }, paymentMode: 'prepaid', locationId: place, cardOrders: false,
    });
    if (!outOfStock.length) return null;
    return outOfStock[0].available > 0 ? `has only ${outOfStock[0].available} left` : 'is sold out';
  } catch (err) {
    if (!isRefusal(err)) throw err;
    return err.details?.choose_again ? 'comes with other choices now' : "can't be ordered there now";
  }
}

/** One earlier order, looked at as an order for now: { have, missing, answer }, or null when nothing of it can be had. */
async function nowOf(order, view, userId) {
  const open = await openLocationIds(order.business_user_id);
  // Where it was picked up, or the shop's own place when that one is gone.
  const place = open.has(order.location_id) ? order.location_id : null;
  const bag = (items) => require('./orders').preview(order.business_user_id, { payment_mode: 'prepaid', location_id: place, items: items.map(lineOf) }, { id: userId });
  const sold = view.items.filter((item) => item.catalog_item_id);
  const missing = view.items.filter((item) => !item.catalog_item_id).map((item) => ({ item, why: "isn't sold any more" }));
  const without = (items) => items.filter((item) => !missing.some((one) => one.item === item));
  const soldOut = (answer) => answer.warnings.find(({ code }) => code === 'OUT_OF_STOCK')?.details?.items || [];
  let answer = sold.length ? await bag(sold).catch((err) => { if (isRefusal(err)) return null; throw err; }) : null;
  if (sold.length && (!answer || soldOut(answer).length)) {
    const { settings } = await settingsOf.read(order.business_user_id);
    const why = await Promise.all(sold.map((item) => whyNot(item, { order, settings, place, userId })));
    sold.forEach((item, i) => { if (why[i]) missing.push({ item, why: why[i] }); });
    const left = without(sold);
    answer = left.length ? await bag(left) : null;
    // Each alone is there, and together they are more than the shop has.
    for (const { catalog_item_id: id, available } of answer ? soldOut(answer) : []) {
      for (const item of without(sold).filter((one) => one.catalog_item_id === id)) missing.push({ item, why: `has only ${available} left` });
    }
  }
  const have = without(view.items);
  if (!have.length || !answer || answer.warnings.some(({ code }) => NOT_THERE.has(code))) return null;
  const { prepaid, pay_at_pickup_eligible: atPickup } = answer.payment_modes_available;
  return prepaid || atPickup ? { have, missing, answer: soldOut(answer).length ? { ...answer, subtotal_text: null } : answer } : null;
}

/**
 * The last completed order of which something can still be ordered, and what of it can't be had any more. Nothing is put in a bag here: "Order
 * again" on the order's page does that, and compares the prices once more.
 * @param {string|null} userId  the signed-in person
 * @returns {Promise<{ state: 'again', order: object, can_text: string[], cant_text: string[], price_line: string|null, shop_line: string|null, skipped_text: string[] }
 *   |{ state: 'none'|'unknown'|'sign_in', says: string, skipped_text?: string[] }>}
 *   `skipped_text`: later orders of which nothing can be had now, so that nobody takes an older one for the last.
 */
async function lastOrderAgain(userId, { now = Date.now() } = {}) {
  if (!userId) return SIGN_IN;
  try {
    const found = await read(await ordersOf(userId, ['completed'], LOOK_BACK));
    if (!found.length) return { state: 'none', says: "You don't have an earlier order to repeat yet." };
    const until = Date.now() + LOOK_MS;
    const skipped = [];
    for (const { order, view, zone } of found) {
      if (Date.now() > until) throw new Error('Out of time');
      // eslint-disable-next-line no-await-in-loop -- an older order only when nothing of the later ones can be had
      const can = await nowOf(order, view, userId);
      if (can) {
        const { have, missing, answer } = can;
        const notNow = answer.warnings.find(({ code }) => NOT_NOW.has(code));
        const before = have.reduce((sum, item) => sum + item.line_total_cents, 0);
        return {
          state: 'again', order: told(view, zone, now),
          can_text: have.map(itemText), cant_text: missing.map(({ item, why }) => `${itemText(item)} ${why}`),
          price_line: !answer.subtotal_text ? null
            : `${answer.subtotal_text} before tax and tip${answer.subtotal_cents === before ? ', the same as then' : `. It was ${money(before)} then`}.`,
          shop_line: notNow ? notNow.message : null,
          skipped_text: skipped,
        };
      }
      skipped.push(`Nothing of order ${view.order_number} from ${view.business.name} can be ordered now.`);
    }
    return { state: 'none', says: 'Nothing from your last orders can be ordered now.', skipped_text: skipped };
  } catch (err) {
    logger.warn('businessOrders.again_unread', { userId, error: err.message });
    return UNKNOWN;
  }
}

module.exports = { myShopOrders, lastOrderAgain };
