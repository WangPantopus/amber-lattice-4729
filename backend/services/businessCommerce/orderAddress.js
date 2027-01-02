'use strict';

/**
 * Where an order goes: the address of a delivery, kept with the order and nowhere else (M43, P35; the founder, December 30, 2026).
 *
 *  - It is sealed for its one order before it is stored (dispatch/sealing.js, purpose `order_address`), and never in the clear in the
 *    database, a log, an error, a notice, an email, an address bar, a receipt, a search, an export or anything a model reads.
 *  - The buyer sees it while it is kept. The shop sees it only while it is bringing the order, on a tap, and each look is written down
 *    first: without that line nothing is shown. Before it accepts, it hears the state only. Support sees it for a real dispute, or with
 *    a second admin's yes (addressRequests.js, which also answers who asks what is kept, or to have it removed sooner).
 *  - It goes by itself: at once when the order ends before the shop accepted it, 7 days after it was called off, 30 days after it was
 *    completed. One that nobody touched for 90 days starts the same 30, unless somebody paid and still waits. An open return or dispute stops
 *    that clock (hold), and so does a court's or an authority's request, which only staff set and lift. What was cleared never comes back; the database sees to all of this.
 *  - It is never sent to Square or Shopify.
 *
 * Without its key nothing is stored. What is stored already goes at its time all the same: clearing needs no key.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { checkBusinessPermission } = require('../../utils/businessPermissions');

const sealed = () => require('../dispatch/sealing').forPurpose('order_address');
const fail = (status, code, message, extra = {}) => Object.assign(new Error(message), { statusCode: status, code, ...extra });
const unavailable = () => fail(503, 'UNAVAILABLE', "We couldn't open the address right now. Please try again in a moment.");
const COLUMNS = ['address_sealed', 'address_state', 'address_clear_after', 'address_cleared_at', 'address_holds'];
// While the shop has something to bring. A delivered, called-off or refused order shows it no address.
const BRINGING = new Set(['accepted', 'preparing', 'ready']);
// Paid for, or about to be, and not yet there: nobody takes its address away.
const UNDER_WAY = '(pending_payment,placed,accepted,preparing,ready)';
const STATES = new Set(('AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR VI GU AS MP').split(' '));

/** An order without anything of its address, for whatever passes orders on. */
function without(order) {
  if (!order) return order;
  const rest = { ...order };
  for (const column of COLUMNS) delete rest[column];
  return rest;
}

// ── Taking one ───────────────────────────────────────────────

/** Whether an address can be kept here at all. Without its key nothing is, and only pickup is offered. */
const configured = () => { try { return sealed().configured(); } catch { return false; } };

/** What somebody typed, checked and cut to what is needed. Throws 422 with the field, never with what was typed. */
function checked(body) {
  // eslint-disable-next-line no-control-regex
  const text = (value, most) => String(value ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, most);
  const wrong = (field, message) => fail(422, 'VALIDATION', message, { field });
  if (!body || typeof body !== 'object') throw wrong('address', 'Enter the address.');
  const out = { recipient: text(body.recipient, 80), street: text(body.street, 120), unit: text(body.unit, 40), city: text(body.city, 80),
    state: text(body.state, 2).toUpperCase(), zip: text(body.zip, 10), phone: String(body.phone ?? '').replace(/[^\d+]/g, '').slice(0, 16), way_in: text(body.way_in, 300) };
  if (!out.recipient) throw wrong('recipient', 'Enter who it is for.');
  if (!out.street) throw wrong('street', 'Enter the street and number.');
  if (!out.city) throw wrong('city', 'Enter the city.');
  if (!STATES.has(out.state)) throw wrong('state', 'Choose the state.');
  if (!/^\d{5}(-\d{4})?$/.test(out.zip)) throw wrong('zip', 'Enter the ZIP code.');
  if (out.phone && !/^\+?\d{10,15}$/.test(out.phone)) throw wrong('phone', 'Check the phone number, or leave it out.');
  return Object.fromEntries(Object.entries(out).filter(([, value]) => value));
}

/** Keeps this address with an order that is still on its way to the shop. The order's own one is replaced; a cleared one never is. `only`: not where it has one (false then). */
async function keep(order, body, { only = false } = {}) {
  const address = checked(body);
  const text = configured() ? sealed().seal(JSON.stringify(address), order.id) : null;
  if (!text) throw fail(503, 'ADDRESS_UNAVAILABLE', "We can't keep an address safely right now. Choose pickup, or try again later.");
  let write = supabaseAdmin.from('BusinessOrder').update({ address_sealed: text, address_state: address.state })
    .eq('id', order.id).in('status', ['pending_payment', 'placed']).is('address_cleared_at', null);
  if (only) write = write.is('address_sealed', null);
  const { data, error } = await write.select('id').maybeSingle();
  if (error) {
    logger.warn('orderAddress.not_kept', { orderId: order.id, code: error.code });
    throw fail(503, 'ADDRESS_UNAVAILABLE', "We couldn't keep the address. Please try again in a moment.");
  }
  if (!data && only) return false;
  if (!data) throw fail(409, 'ORDER_MOVED_ON', 'This order has already moved on.');
  return true;
}

/**
 * Whether a repeated request names the address its order was placed for. One that was cleared, or never kept because the first try stopped
 * in between, can't be told apart any more: the state is all that is left to compare. Throws when it can't be opened: never a guess.
 */
function same(row, body) {
  const address = checked(body);
  if (!row.address_sealed) return !row.address_state || row.address_state === address.state;
  const kept = opened(row);
  const text = (one) => JSON.stringify(Object.keys(one).sort().map((key) => [key, String(one[key]).toLowerCase()]));
  return text(kept) === text(address);
}

/**
 * keep() for an order that has none yet, where two copies of one request may be at it at once: the first one's stands. Answers false when
 * the order already goes somewhere else.
 */
async function keepFirst(order, body) {
  const row = await fresh(order.id);
  if (!row) throw fail(404, 'NOT_FOUND', 'Not found');
  if (row.address_sealed) return same(row, body);
  if (await keep(order, body, { only: true })) return true;
  return same(await fresh(order.id), body);
}

const COMPARED = ['recipient', 'street', 'unit', 'city', 'state', 'zip', 'phone', 'way_in'];
/** The building itself: what the tax and the way there were settled for. Capitals and spaces don't make it another one. */
const placeOf = (address) => [address.street, address.city, address.state, address.zip.slice(0, 5)].map((part) => part.toLowerCase().replace(/\s+/g, ' ').trim()).join('|');

/**
 * Whether an order may go to another building: only when the shop still goes there and the tax comes out the same, asked anew for exactly this order
 * (orderDelivery.stillFits). Not known is no.
 */
async function mayMoveTo(order, address) {
  try {
    return (await require('./orderDelivery').stillFits(order, address)) === true;
  } catch (err) {
    logger.warn('orderAddress.place_not_checked', { orderId: order.id, code: err.code });
    return false;
  }
}

/**
 * The buyer puts it right before it leaves, or after it came back (deliverySteps.changeAddress). Who it is for, the apartment, the phone and the way in
 * are theirs to change. Another street, city or ZIP code can be another tax and too far for the shop: only where mayMoveTo says that nothing changes.
 * The database writes it over the very one that was read, and only while nobody is on the way with it. Answers the order then, or null when it is the
 * same address.
 */
async function correct(order, body) {
  const address = checked(body);
  const row = await fresh(order.id);
  if (!row?.address_sealed) throw fail(409, 'ORDER_MOVED_ON', "This order's address can't be changed any more.");
  const before = opened(row);
  if (COMPARED.every((key) => (address[key] || '') === (before[key] || ''))) return null;
  if (placeOf(address) !== placeOf(before) && !(await mayMoveTo(order, address))) {
    throw fail(422, 'ANOTHER_PLACE', 'Another street can change the tax and the way there, so it needs a new order. Ask the shop to cancel this one: all of your money goes back.', { field: 'street' });
  }
  const { data, error } = await supabaseAdmin.rpc('correct_order_address', { p_order_id: order.id, p_sealed: sealed().seal(JSON.stringify(address), order.id), p_before: row.address_sealed });
  if (error || !data) {
    logger.warn('orderAddress.not_corrected', { orderId: order.id, code: error?.code });
    throw fail(503, 'ADDRESS_UNAVAILABLE', "We couldn't keep the address. Please try again in a moment.");
  }
  if (data.error === 'ON_ITS_WAY') throw fail(409, 'ON_ITS_WAY', 'It is on its way, so the address can’t be changed now. Ask the shop.');
  if (data.error === 'CHANGED_MEANWHILE') throw fail(409, 'CHANGED_MEANWHILE', 'The address was just changed. Open the order again.');
  // Kept for a court or an authority (addressRequests.js). Not said why: the customer learns what they can do instead.
  if (data.error === 'ADDRESS_STAYS') throw fail(409, 'ADDRESS_STAYS', 'The address of this order can’t be changed. If it’s wrong, ask the shop to cancel this order and place a new one, or write to Pantopus support.');
  if (!data.ok) throw fail(409, 'ORDER_MOVED_ON', "This order's address can't be changed any more.");
  return data.order;
}

// ── Who sees it ──────────────────────────────────────────────

/** The order's address row, read now: never from a list or an earlier answer. */
async function fresh(orderId) {
  const { data, error } = await supabaseAdmin.from('BusinessOrder')
    .select(`id, business_user_id, customer_user_id, status, payment_id, fulfillment_mode, delivery, ${COLUMNS.join(', ')}`).eq('id', orderId).maybeSingle();
  if (error) throw unavailable();
  return data;
}

function opened(row) {
  const text = sealed().open(row.address_sealed, row.id);
  if (!text) {
    // No key, or another one: nothing is guessed and nothing is cleared for it.
    logger.error('orderAddress.unopened', { orderId: row.id });
    throw unavailable();
  }
  return JSON.parse(text);
}

/** The line that somebody looked: who, which order, why. Never what. Throws when it can't be written, and then nothing is shown. */
async function noteLook(row, { userId }) {
  const { error } = await supabaseAdmin.from('BusinessAuditLog').insert({ business_user_id: row.business_user_id, actor_user_id: userId,
    action: 'order.address_shown', target_type: 'BusinessOrder', target_id: row.id, metadata: { as: 'shop' } });
  if (error) {
    logger.error('orderAddress.look_not_noted', { orderId: row.id, code: error.code });
    throw unavailable();
  }
}

/** What anybody on the order may know without the address: { kept, state, removed_at }. */
const outline = (row) => ({ kept: Boolean(row?.address_sealed), state: row?.address_state || null, removed_at: row?.address_cleared_at || null });

/**
 * The buyer's own. `mine`: the route has established now that this is the order's buyer: its account, or a guest whose email is proven
 * (guestProof.proven) for this very order. Anything else passes no `mine` and gets the outline.
 */
async function forBuyer(orderId, { mine = false } = {}) {
  const row = await fresh(orderId);
  if (!row) throw fail(404, 'NOT_FOUND', 'Not found');
  return { ...outline(row), address: mine === true && row.address_sealed ? opened(row) : null };
}

/** The shop's, on its tap: only somebody who may run its orders at this moment, and only while it is bringing this one. */
async function forShop(orderId, { businessUserId, userId }) {
  const row = await fresh(orderId);
  if (!row || row.business_user_id !== businessUserId) throw fail(404, 'NOT_FOUND', 'Not found');
  const may = await checkBusinessPermission(businessUserId, userId, 'orders.manage', { throwOnError: true }).catch(() => { throw unavailable(); });
  if (!may?.hasAccess) throw fail(403, 'NOT_ALLOWED', "You can't see this order's address.");
  // A parcel on its way needs it no more; one that came back or was lost does, until it is shipped again.
  if (!row.address_sealed || !BRINGING.has(row.status) || (row.fulfillment_mode === 'shipping' && row.delivery?.state === 'out')) return { ...outline(row), address: null };
  const address = opened(row);
  await noteLook(row, { userId });
  return { ...outline(row), address };
}

/**
 * Support's. Whether somebody may see it is decided in addressRequests.js, right before: a real dispute, or a second admin's yes. `note` writes
 * down who looked and why before anything is shown, and throws when it can't.
 */
async function forSupport(row, { note }) {
  if (!row?.address_sealed) return null;
  const address = opened(row);
  await note();
  return address;
}

// ── Holding and clearing ─────────────────────────────────────

/**
 * An open return (`return`, set by orderHelp.js), card dispute (`dispute`, set by the dispute's own code) or legal request (`legal`, by staff alone) keeps the address past its
 * time; lifted, 30 days start again. Safe to repeat. Throws when it couldn't be set, so that the caller tries again.
 */
async function hold(orderId, kind, on) {
  const { data, error } = await supabaseAdmin.rpc('hold_order_address', { p_order_id: orderId, p_kind: kind, p_on: on });
  if (error || !data?.ok) throw fail(503, 'UNAVAILABLE', `The address hold wasn't ${on ? 'set' : 'lifted'}.`, { cause: error?.message || data?.error });
  return data.changed;
}

/** Clears what is due, in small steps, for the hourly worker: { cleared, kept, late }. `late` above 0 wants an alert, with the number only. */
async function sweep({ steps = 20, size = 200 } = {}) {
  const sum = { cleared: 0, kept: 0, late: 0 };
  for (let i = 0; i < steps; i += 1) {
    const { data, error } = await supabaseAdmin.rpc('clear_order_addresses', { p_limit: size }); // eslint-disable-line no-await-in-loop -- one after another
    if (error) throw new Error(`clear_order_addresses: ${error.message}`);
    sum.cleared += data.cleared; sum.kept += data.kept; sum.late = data.late;
    if (data.cleared + data.kept < size) break;
  }
  if (sum.late) logger.error('orderAddress.overdue', { late: sum.late });
  // The photo of the delivery goes with its address (deliveryProof.js).
  sum.photos = await require('./deliveryProof').sweep().catch((err) => { logger.error('deliveryProof.sweep_failed', { error: err.message }); return 0; });
  return sum;
}

/** One order's address goes now, before its time. Never one that is held or still being brought, unless nobody touched that order for 90 days: false then, and nothing is changed. */
async function remove(orderId) {
  const { data, error } = await supabaseAdmin.from('BusinessOrder').update({ address_sealed: null }).eq('id', orderId)
    .not('address_sealed', 'is', null).eq('address_holds', '{}').not('status', 'in', UNDER_WAY).select('id');
  if (error) throw unavailable();
  if (data.length > 0) return true;
  const { data: gone, error: failed } = await supabaseAdmin.rpc('remove_untouched_order_address', { p_order_id: orderId });
  if (failed) throw unavailable();
  return gone === true;
}

/**
 * Somebody deletes their account: theirs go now, but for an order that is being paid or on its way, or one held; those go by the rule above
 * (one never paid goes when its checkout runs out).
 */
async function forget(userId) {
  const { data, error } = await supabaseAdmin.from('BusinessOrder').update({ address_sealed: null }).eq('customer_user_id', userId)
    .not('address_sealed', 'is', null).eq('address_holds', '{}').not('status', 'in', UNDER_WAY).select('id');
  if (error) throw new Error(error.message);
  return (data || []).length;
}

module.exports = { COLUMNS, configured, checked, keep, keepFirst, same, correct, without, outline, fresh, forBuyer, forShop, forSupport, hold, remove, sweep, forget };
