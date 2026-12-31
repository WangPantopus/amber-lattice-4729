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
const { openLocations, isShown, pickupAt } = require('./soldAt');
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

/** "3:15 PM" today, "Mon, Dec 28, 3:15 PM" on another day, with its year when that isn't this one, by the clock where it is picked up. */
function clockAt(at, zone, now) {
  const here = DateTime.fromISO(at, { zone: zone || HOME_ZONE, locale: 'en-US' });
  const today = DateTime.fromMillis(now, { zone: here.zoneName });
  return here.toFormat(here.hasSame(today, 'day') ? 'h:mm a' : here.year === today.year ? 'ccc, LLL d, h:mm a' : 'LLL d, yyyy, h:mm a');
}

/** When it is picked up or ready, or until when the shop answers; null when there is nothing to say. */
function whenLine(view, zone, now) {
  if (!views.OPEN.includes(view.status)) return null;
  const pickup = view.scheduled_pickup_text ? `${view.delivery ? 'Delivery' : 'Pickup'} ${view.scheduled_pickup_text}` : null;
  if (view.status === 'placed') {
    const open = view.accept_deadline_at && Date.parse(view.accept_deadline_at) > now;
    return [pickup, open ? `They have until ${clockAt(view.accept_deadline_at, zone, now)} to answer` : null].filter(Boolean).join('. ') || null;
  }
  // One the shop brings: when it left or why it came back. When it was packed says nothing about when it comes.
  if (view.delivery?.state === 'out') return `It left the shop at ${clockAt(view.delivery.left_at, zone, now)}`;
  if (view.delivery) return view.delivery.state === 'back' ? view.delivery.why_text : pickup;
  if (view.status === 'ready') return pickup || (view.ready_at ? `Ready since ${clockAt(view.ready_at, zone, now)}` : null);
  // Accepted for a time, with more to do than fits before it.
  if (pickup && Date.parse(view.ready_by_at) > Date.parse(view.pickup_window_end_at)) return `${pickup}. The shop said it would be ready around ${clockAt(view.ready_by_at, zone, now)}`;
  if (pickup || !view.ready_by_at) return pickup;
  return Date.parse(view.ready_by_at) > now ? `Ready around ${clockAt(view.ready_by_at, zone, now)}` : `It was to be ready around ${clockAt(view.ready_by_at, zone, now)}`;
}

/** Where the code is, never what it is. An order without one says nothing of it. */
function codeLine(view) {
  if (!view.pickup_code_required || !views.OPEN.includes(view.status)) return null;
  return view.status === 'ready' ? "Your code is on the order's page." : "Your code will be on the order's page once it's ready.";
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
    // Nobody recorded whether it was paid at the counter: then what it cost, not "Not charged".
    amount_line: view.pickup_proof === 'unconfirmed' && view.payment_state === 'not_collected' ? view.total_text : view.amount_text,
    code_line: codeLine(view),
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
  // giftOf leaves out what it couldn't read, and a refund onto a gift card would then look as if it never came.
  if (orders.some((order) => order.gift_card_id && order.gift_card_applied_cents > 0 && !gifts.has(order.id))) throw new Error('Gift cards unread');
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
    if (!open.length && !past.length) return { state: 'none', says: "There are no shop orders on your account. One you made without signing in isn't shown here." };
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
const refusedIsNull = (promise) => promise.catch((err) => { if (isRefusal(err)) return null; throw err; });
// So many things are asked about at a time.
const AT_ONCE = 8;

const lineOf = ({ item, quantity }) => ({ catalog_item_id: item.catalog_item_id, quantity, modifier_option_ids: item.selected_modifiers.map((one) => `${one.group_id}:${one.option_id}`) });
const soldOut = (answer) => answer.warnings.find(({ code }) => code === 'OUT_OF_STOCK')?.details?.items || [];

/** Where an earlier order would be picked up now: { id, moved }, as the checkout chooses it when the place it was is gone. */
async function placeNow(order, profile) {
  const open = await openLocations(order.business_user_id);
  const was = open.find(({ id }) => id === order.location_id);
  const next = pickupAt(open, profile.primary_location_id);
  // It went to the shop's own home once: the bag wouldn't go there now.
  if (was && (isShown(was) || was.id === next.id)) return { id: was.id, moved: false };
  return { id: next?.id || null, moved: Boolean(order.location_id && next) };
}

/** What somebody has to do before paying at the counter, at a shop that takes no cards: the checkout's own words offer a card as well. */
function counterOnly({ code, message, details }) {
  if (code === 'PAY_AT_PICKUP_LIMIT_REACHED') return 'You already have two orders to pay for at pickup. Pick those up first.';
  if (code === 'PAY_AT_PICKUP_CAP_EXCEEDED') return `This shop takes up to ${details.cap_text} at pickup, and no cards here. Order less of it.`;
  return message;
}

/**
 * One earlier order, looked at as an order for now, by the checkout's own prices: { lines, answer, place, pay }, or null when nothing of it can be
 * had. `lines`: [{ item, quantity, why }], `quantity` being how many can be had now, 0 for none. `pay`: what stands in the way of paying at the counter.
 */
async function nowOf(order, view, userId, until) {
  const { settings, profile } = await settingsOf.read(order.business_user_id);
  if (!profile?.is_published || !settings.ordering_enabled) return null;
  const place = await placeNow(order, profile);
  const lines = view.items.map((item) => (item.catalog_item_id ? { item, quantity: item.quantity, why: null } : { item, quantity: 0, why: "isn't sold any more" }));
  const left = () => lines.filter(({ quantity }) => quantity > 0);
  const bag = async (mode = 'prepaid') => (left().length ? refusedIsNull(require('./orders').preview(order.business_user_id, {
    payment_mode: mode, location_id: place.id, items: left().map(lineOf),
  }, { id: userId })) : null);

  let answer = await bag();
  if (!answer) {
    // Something in it can never be ordered as it was. Which, each says by itself.
    const asked = left();
    for (let i = 0; i < asked.length; i += AT_ONCE) {
      if (Date.now() > until) throw new Error('Out of time');
      // eslint-disable-next-line no-await-in-loop -- a few at a time
      await Promise.all(asked.slice(i, i + AT_ONCE).map((line) => pricing.price({
        businessUserId: order.business_user_id, settings, body: { items: [lineOf(line)] }, viewer: { id: userId }, paymentMode: 'prepaid', locationId: place.id, cardOrders: false,
      }).catch((err) => {
        if (!isRefusal(err)) throw err;
        Object.assign(line, { quantity: 0, why: err.details?.option_sold_out ? `${err.details.option_sold_out} is sold out` : err.details?.choose_again ? 'comes with other choices now' : "can't be ordered there now" });
      })));
    }
    answer = await bag();
  }
  if (answer && soldOut(answer).length) {
    // Two of the three croissants are still something. A thing on two lines shares what is left.
    for (const { catalog_item_id: id, available, closed } of soldOut(answer)) {
      let rest = available || 0;
      for (const line of left().filter(({ item }) => item.catalog_item_id === id)) {
        const quantity = Math.min(line.quantity, rest);
        if (quantity < line.quantity) Object.assign(line, { quantity, why: closed ? "isn't offered right now" : available > 0 ? `only ${available} left` : 'sold out' });
        rest -= quantity;
      }
    }
    answer = await bag();
    if (answer && soldOut(answer).length) throw new Error('The stock changed while it was read');
  }
  if (!answer || answer.warnings.some(({ code }) => ['OWN_BUSINESS', 'BLOCKED', 'UNPUBLISHED_BUSINESS'].includes(code))) return null;
  const ways = answer.payment_modes_available;
  if (ways.prepaid) return { lines, answer, place, pay: null };
  if (!ways.pay_at_pickup) return null;
  // Paid at the counter only, where this person may be held to something first; a limit that can't be read is an error here.
  const counter = await bag('pay_at_pickup');
  const limit = counter?.warnings.find(({ code }) => code.startsWith('PAY_AT_PICKUP'));
  // Held to paying by card, which this shop doesn't take.
  if (!counter || limit?.code === 'PAY_AT_PICKUP_RESTRICTED') return null;
  return { lines, answer: counter, place, pay: limit ? counterOnly(limit) : null };
}

/** What stands in the way just now, the most lasting first: a batch's own pickup time (batch.js) tells more than that the shop is shut tonight. */
function shopLine(warnings) {
  for (const code of ['NO_SHARED_PICKUP_TIME', 'PICKUP_TIME_NEEDED', 'STORE_PAUSED', 'STORE_CLOSED']) {
    const found = warnings.find((warning) => warning.code === code);
    if (found) return found.message;
  }
  return null;
}

/**
 * The last completed order of which something can still be ordered, and what of it can't be had any more. Nothing is put in a bag here: "Order
 * again" on the order's page does that, and compares the prices once more.
 * @param {string|null} userId  the signed-in person
 * @returns {Promise<{ state: 'again', order: object, can_text: string[], cant_text: string[], price_line: string, place_line: string|null, shop_line: string|null,
 *   pay_line: string|null, skipped_text: string[] }|{ state: 'none'|'unknown'|'sign_in', says: string, skipped_text?: string[] }>}
 *   `can_text`: as the shop calls it now. `place_line`: only when it would be picked up somewhere else. `skipped_text`: later orders of which nothing can
 *   be had now, so that nobody takes an older one for the last.
 */
async function lastOrderAgain(userId, { now = Date.now() } = {}) {
  if (!userId) return SIGN_IN;
  try {
    const found = await read(await ordersOf(userId, ['completed'], LOOK_BACK));
    if (!found.length) return { state: 'none', says: 'There is no completed shop order on your account to repeat.' };
    const until = Date.now() + LOOK_MS;
    const skipped = [];
    for (const { order, view, zone } of found) {
      if (Date.now() > until) throw new Error('Out of time');
      // eslint-disable-next-line no-await-in-loop -- an older order only when nothing of the later ones can be had
      const can = await nowOf(order, view, userId, until);
      if (can) {
        const { lines, answer, place, pay } = can;
        const had = lines.filter(({ quantity }) => quantity > 0);
        const before = had.reduce((sum, { item, quantity }) => sum + (item.unit_price_cents + item.modifiers_cents) * quantity, 0);
        return {
          state: 'again', order: told(view, zone, now),
          can_text: answer.items.map((item, i) => `${itemText({ ...item, modifiers_summary: item.selected_modifiers.map((one) => one.option_name).join(', ') })}${had[i].why ? `, instead of ${had[i].item.quantity}` : ''}`),
          cant_text: lines.filter(({ why }) => why).map(({ item, why }) => `${itemText(item)}: ${why}`),
          price_line: `${answer.subtotal_text} before tax and tip${answer.subtotal_cents === before ? ', the same as then' : `. It was ${money(before)} then`}.`,
          // Not which: a shop may hide its address, and the bag says where.
          place_line: place.moved ? "It can't be picked up at the same place any more. The bag shows where." : null,
          shop_line: shopLine(answer.warnings),
          pay_line: pay, skipped_text: skipped,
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
