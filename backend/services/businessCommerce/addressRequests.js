'use strict';

/**
 * When somebody asks Pantopus about the address of an order (P35): what we keep of it, to have it removed sooner, or to keep it while a
 * delivery is in dispute. For User.role 'admin' alone, on /app/admin/addresses (routes/adminAddresses.js).
 *
 *  - Whoever asks is told what is kept and until when. Nobody here has to read an address for that, and nobody can: the customer reads their
 *    own on the order.
 *  - An address is shown only while its order is in dispute, one at a time.
 *  - Every look and every step is written down first, with who, why and the number of the request it is about: no line, no look. The line never
 *    has an address, a name or an email. The shop's own activity doesn't list it.
 *  - Removed is removed: nobody brings one back. An order that is still being brought, or is asked back or in dispute, keeps its address.
 *
 * Access notes of requests (a gate code) are never shown to anybody here. They go when the work ends or their time is over, and whoever
 * wrote one takes it back on the request.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const orderAddress = require('./orderAddress');
const shared = require('../businessMoney/shared');

const fail = (status, code, message, extra = {}) => Object.assign(new Error(message), { statusCode: status, code, ...extra });
const unavailable = () => fail(503, 'UNAVAILABLE', 'We couldn’t read this. Please try again.');
const DAY = 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MOST = 50;
const OPEN = ['pending_payment', 'placed', 'accepted', 'preparing', 'ready'];
/** Why somebody looks or changes something: chosen, never typed, so that nothing personal gets into the record. */
const WHY = { asked_what_we_keep: 'They ask what we keep', asked_to_remove: 'They ask to have it removed', delivery_dispute: 'The delivery is in dispute', legal: 'A court or an authority asks' };
/** Only these keep one past its day. */
const MAY_KEEP = new Set(['delivery_dispute', 'legal']);
const REFERENCE = /^[A-Za-z0-9][A-Za-z0-9_#-]{1,59}$/;
/** The same ends of a card dispute as in clear_order_addresses. */
const OVER = ['won', 'lost', 'warning_closed', 'charge_refunded', 'prevented'];
const FIELDS = 'id, order_number, business_user_id, customer_user_id, status, fulfillment_mode, placed_at, created_at, payment_id, address_cleared_at, address_clear_after, address_holds';

async function read(query) {
  const { data, error, count } = await query;
  if (error) {
    logger.error('addressRequests.unread', { code: error.code });
    throw unavailable();
  }
  return count ?? data;
}

/** { why, reference }, checked. */
function about(body) {
  const why = String(body?.why || '');
  const reference = String(body?.reference || '').trim();
  if (!Object.hasOwn(WHY, why)) throw fail(422, 'VALIDATION', 'Choose why.', { field: 'why' });
  if (!REFERENCE.test(reference)) throw fail(422, 'VALIDATION', 'Enter the number of the email or case, without spaces.', { field: 'reference' });
  return { why, reference };
}

/** Who did what and why, before it is done. Throws when it can't be written, and then nothing happens. */
async function note(rows, { userId, did, why, reference }) {
  const { error } = await supabaseAdmin.from('BusinessAuditLog').insert(rows.map((row) => ({ business_user_id: row.business_user_id, actor_user_id: userId,
    action: `support.order_address_${did}`, target_type: 'BusinessOrder', target_id: row.id, metadata: { why, reference } })));
  if (error) {
    logger.error('addressRequests.not_noted', { did, code: error.code });
    throw fail(503, 'UNAVAILABLE', 'This couldn’t be written down, so nothing was done. Please try again.');
  }
}

/** Orders whose card payment is in dispute ('dispute') or on its way back ('refund'): they keep their address, whatever their holds say. */
async function disputed(rows) {
  const ids = [...new Set(rows.map((row) => row.payment_id).filter(Boolean))];
  const payments = ids.length ? await read(supabaseAdmin.from('Payment').select('id, payment_status, dispute_id, dispute_status').in('id', ids)) : [];
  const what = (p) => (p.payment_status === 'disputed' || (p.dispute_id && !OVER.includes(p.dispute_status)) ? 'dispute' : p.payment_status === 'refund_pending' ? 'refund' : null);
  const open = new Map(payments.map((p) => [p.id, what(p)]));
  return new Map(rows.map((row) => [row.id, open.get(row.payment_id) || null]));
}

/** One order as staff read it: whether an address is kept, why, until when, and what can be done. Nothing of the address itself. */
function view(row, { kept, inDispute, names }) {
  const holds = row.address_holds || [];
  const open = OPEN.includes(row.status);
  const money = inDispute.get(row.id);
  const byCard = money === 'dispute';
  const held = holds.length > 0 || Boolean(money);
  const why = [holds.includes('dispute') || byCard ? 'The delivery or its payment is in dispute.' : null, holds.includes('return') ? 'The customer asked for money back.' : null, money === 'refund' ? 'A refund is on its way.' : null, open ? 'The order isn’t over yet.' : null].filter(Boolean);
  return {
    id: row.id, number: row.order_number, shop: names.get(String(row.business_user_id))?.name || 'A shop', placed_at: row.placed_at || row.created_at, status: row.status,
    sent: row.fulfillment_mode === 'shipping', kept: kept.has(row.id), removed_at: row.address_cleared_at,
    goes_at: kept.has(row.id) && !held ? row.address_clear_after : null, why_kept: kept.has(row.id) ? why : [],
    can: kept.has(row.id) ? { show: holds.includes('dispute'), remove: !held && !open, keep: !holds.includes('dispute'), let_go: holds.includes('dispute') && !byCard } : { show: false, remove: false, keep: false, let_go: false },
  };
}

async function views(rows) {
  if (!rows.length) return [];
  // Asked apart, so that no sealed text is read for a list.
  const kept = new Set((await read(supabaseAdmin.from('BusinessOrder').select('id').in('id', rows.map((row) => row.id)).not('address_sealed', 'is', null))).map((row) => row.id));
  const [inDispute, names] = await Promise.all([disputed(rows), shared.personNames([...new Set(rows.map((row) => String(row.business_user_id)))])]);
  return rows.map((row) => view(row, { kept, inDispute, names }));
}

const withAddress = (query) => query.or('address_sealed.not.is.null,address_cleared_at.not.is.null').order('created_at', { ascending: false }).limit(MOST);
const ordersBy = () => supabaseAdmin.from('BusinessOrder').select(FIELDS);

/**
 * The orders somebody asks about, by an order's number or id, or by the email of the account or the guest: only those that keep an address, or
 * did. { orders, notes, more }. `notes`: how many access notes the account's requests have at the moment. Each order found is written down.
 */
async function find({ userId, body }) {
  const { why, reference } = about(body);
  const text = String(body?.find || '').trim();
  if (text.length < 3 || text.length > 320) throw fail(422, 'VALIDATION', 'Enter the order’s number or the email.', { field: 'find' });
  let rows; let notes = 0;
  if (text.includes('@')) {
    const exactly = text.replace(/[\\%_]/g, (ch) => `\\${ch}`).replace(/\*/g, '_');
    const people = (await read(supabaseAdmin.from('User').select('id, email').ilike('email', exactly).limit(5))).filter((one) => String(one.email).toLowerCase() === text.toLowerCase()).map((one) => one.id);
    const [own, guest, waiting] = await Promise.all([
      people.length ? read(withAddress(ordersBy().in('customer_user_id', people))) : [],
      read(withAddress(ordersBy().ilike('guest_email', exactly))),
      people.length ? read(supabaseAdmin.from('Dispatch').select('id', { count: 'exact', head: true }).in('origin_user_id', people).not('access_grant_encrypted', 'is', null)) : 0,
    ]);
    rows = [...own, ...guest].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, MOST);
    notes = typeof waiting === 'number' ? waiting : 0;
  } else rows = await read(withAddress(UUID.test(text) ? ordersBy().eq('id', text) : ordersBy().eq('order_number', text.toUpperCase().replace(/^#/, ''))));
  // Nothing found has no order to write it on: then the log says that somebody looked, never for whom.
  if (rows.length) await note(rows, { userId, did: 'looked_up', why, reference });
  else logger.warn('[AUDIT] order-address', { action: 'looked_up_none', admin_user_id: userId, why, reference, timestamp: new Date().toISOString() });
  return { orders: await views(rows), notes, more: rows.length === MOST };
}

async function one(orderId) {
  const rows = UUID.test(String(orderId || '')) ? await read(ordersBy().eq('id', orderId).limit(1)) : [];
  if (!rows.length) throw fail(404, 'NOT_FOUND', 'Not found');
  return { row: rows[0], now: (await views(rows))[0] };
}

const STEPS = {
  /** The address, while the order is in dispute. */
  async show({ row, now, write }) {
    if (!now.can.show) throw fail(409, 'NOT_IN_DISPUTE', now.kept ? 'An address is shown only while its order is in dispute.' : 'We don’t keep this address any more.');
    const address = await orderAddress.forSupport(await orderAddress.fresh(row.id), { note: () => write('shown') });
    if (!address) throw fail(409, 'NOT_IN_DISPUTE', 'This just changed. Look again.');
    return { address };
  },
  /** Removed before its time. Asked again once it is gone: done. */
  async remove({ row, now, write }) {
    if (!now.kept) return {};
    if (!now.can.remove) throw fail(409, 'STILL_NEEDED', `It can’t be removed yet. ${now.why_kept.join(' ')}`);
    await write('removed');
    if (!(await orderAddress.remove(row.id)) && (await one(row.id)).now.kept) throw fail(409, 'STILL_NEEDED', 'This just changed. Look again.');
    return {};
  },
  /** Kept past its time, until let go. */
  async keep({ row, now, why, write }) {
    if (!now.kept) throw fail(409, 'GONE', 'We don’t keep this address any more.');
    if (!now.can.keep) return {};
    if (!MAY_KEEP.has(why)) throw fail(422, 'VALIDATION', 'An address is kept longer only for a dispute, or when a court or an authority asks.', { field: 'why' });
    await write('kept');
    await orderAddress.hold(row.id, 'dispute', true);
    return {};
  },
  /** The dispute is over: it goes 30 days from now. */
  async let_go({ row, now, write }) {
    if (!now.kept || (!now.can.let_go && now.can.keep)) return {};
    if (!now.can.let_go) throw fail(409, 'CARD_DISPUTE', 'The card payment itself is still in dispute. It is let go when that ends.');
    await write('let_go');
    await orderAddress.hold(row.id, 'dispute', false);
    return {};
  },
};

/** One step for one order: 'show', 'remove', 'keep' or 'let_go'. Answers the order as it is then. */
async function act({ userId, orderId, body }) {
  const step = String(body?.action || '');
  if (!Object.hasOwn(STEPS, step)) throw fail(422, 'VALIDATION', 'Choose what to do.');
  const { why, reference } = about(body);
  const found = await one(orderId);
  const more = await STEPS[step]({ ...found, why, write: (did) => note([found.row], { userId, did, why, reference }) });
  return { order: (await one(orderId)).now, ...more };
}

/** How it stands as a whole, in numbers only. `late` and `notes_late` want somebody to look: the clearing doesn't keep up. */
async function overview(now = Date.now()) {
  const ago = (ms) => new Date(now - ms).toISOString();
  const orders = () => supabaseAdmin.from('BusinessOrder').select('id', { count: 'exact', head: true });
  const keeping = () => orders().not('address_sealed', 'is', null);
  const notes = () => supabaseAdmin.from('Dispatch').select('id', { count: 'exact', head: true }).not('access_grant_encrypted', 'is', null);
  const [kept, held, late, long, removed, notesKept, notesLate] = await Promise.all([
    keeping(), keeping().neq('address_holds', '{}'), keeping().eq('address_holds', '{}').lt('address_clear_after', ago(DAY)),
    keeping().in('status', OPEN).lt('created_at', ago(30 * DAY)), orders().gte('address_cleared_at', ago(30 * DAY)),
    notes(), notes().neq('status', 'changed').lt('access_expires_at', ago(DAY)),
  ].map(read));
  return { kept, held, late, long, removed, notes: notesKept, notes_late: notesLate, can_keep: orderAddress.configured() };
}

/** Which key each kind of text is sealed with, for changing one (scripts/reseal-addresses.js). Counts only. */
async function keys() {
  const sealedTexts = require('../sealedTexts');
  const found = await sealedTexts.look();
  return { kinds: found.map(({ kind, name, key, current, older, unopened }) => ({ kind, name, key, current, older, unopened, old_key_may_go: key.older !== 'none' && sealedTexts.oldKeyMayGo(found, key.name) })) };
}

module.exports = { WHY, find, act, overview, keys };
