'use strict';

/**
 * When somebody asks Pantopus about the address of an order (P35): what we keep of it, to have it removed sooner, or to keep it while a
 * delivery is in dispute or a court or an authority asks. For User.role 'admin' alone, on /app/admin/addresses (routes/adminAddresses.js).
 *
 *  - Whoever asks is told what is kept and until when. Nobody here has to read an address for that, and nobody can: the customer reads their
 *    own on the order.
 *  - An address is shown one at a time, and nobody decides that alone: only while the card payment is in dispute or the customer asked for
 *    money back because of the delivery, or when a second admin said yes to this person, this reason and this number, for a day. Keeping one
 *    longer doesn't open it.
 *  - Two reasons keep one longer, each with a hold of its own: a dispute, which also ends with the card's, and a legal request, which only
 *    staff lift.
 *  - Every look and every step is written down first, with who, why and the number of the request it is about: no line, no look. The line never
 *    has an address, a name or an email. The shop's own activity doesn't list it.
 *  - Removed is removed: nobody brings one back. An order that is still being brought, or is asked back or in dispute, keeps its address;
 *    one that nobody touched for 90 days doesn't have to.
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
/** Only these keep one past its day, each in its own way, and only these open one. */
const HOLD = { delivery_dispute: 'dispute', legal: 'legal' };
/** One form, so that no name, street or phone number fits: EM-4411 an email, CASE-4411 a case here, LEGAL-4411 a court's or an authority's. */
const REFERENCE = /^(EM|CASE|LEGAL)-\d{3,8}$/;
const YES_LASTS = DAY;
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
  const reference = String(body?.reference || '').trim().toUpperCase();
  if (!Object.hasOwn(WHY, why)) throw fail(422, 'VALIDATION', 'Choose why.', { field: 'why' });
  if (!REFERENCE.test(reference)) throw fail(422, 'VALIDATION', 'Enter the number as EM-, CASE- or LEGAL- with 3 to 8 digits, such as EM-4411.', { field: 'reference' });
  return { why, reference };
}

/** Who did what and why, before it is done. Throws when it can't be written, and then nothing happens. */
async function note(rows, { userId, did, why, reference, more = {} }) {
  const { error } = await supabaseAdmin.from('BusinessAuditLog').insert(rows.map((row) => ({ business_user_id: row.business_user_id, actor_user_id: userId,
    action: `support.order_address_${did}`, target_type: 'BusinessOrder', target_id: row.id, metadata: { why, reference, ...more } })));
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

/** Of the last day: who asked to open an address, and who said yes to whom. By order id, the newest first. */
async function yeses(rows, now = Date.now()) {
  const lines = await read(supabaseAdmin.from('BusinessAuditLog').select('id, actor_user_id, action, target_id, metadata, created_at').eq('target_type', 'BusinessOrder')
    .in('target_id', rows.map((row) => row.id)).in('action', ['support.order_address_asked_to_show', 'support.order_address_allowed_to_show'])
    .gte('created_at', new Date(now - YES_LASTS).toISOString()).order('created_at', { ascending: false }).limit(500));
  const of = (id, did) => lines.filter((line) => line.target_id === id && line.action === `support.order_address_${did}`);
  return new Map(rows.map((row) => [row.id, { asked: of(row.id, 'asked_to_show'), allowed: of(row.id, 'allowed_to_show') }]));
}

/**
 * One order as staff read it: whether an address is kept, why, until when, and what this person can do for this reason. Nothing of the address itself.
 * `asked`: the ones who wait for a second admin's yes, or this person alone.
 */
function view(row, { kept, inDispute, problems, untouched, lines, names, userId, about: { why, reference } }) {
  const holds = row.address_holds || [];
  const open = OPEN.includes(row.status);
  const money = inDispute.get(row.id);
  const byCard = money === 'dispute';
  const held = holds.length > 0 || Boolean(money);
  const quiet = untouched.get(row.id) || null;
  const real = why === 'delivery_dispute' && (byCard || problems.has(row.id));
  const { asked, allowed } = lines.get(row.id);
  const yes = allowed.some((line) => line.metadata.for === userId && line.actor_user_id !== userId && line.metadata.why === why && line.metadata.reference === reference);
  const waiting = asked.filter((line) => !allowed.some((one) => one.metadata.ask === line.id));
  const mine = waiting.some((line) => line.actor_user_id === userId && line.metadata.why === why && line.metadata.reference === reference);
  const words = [holds.includes('dispute') || byCard ? 'The delivery or its payment is in dispute.' : null, holds.includes('legal') ? 'A court or an authority asks for it.' : null,
    holds.includes('return') ? 'The customer asked for money back.' : null, money === 'refund' ? 'A refund is on its way.' : null,
    !open ? null : quiet ? `The order isn’t over, but nobody has touched it for over 90 days.${quiet.paid ? ' It is paid for, so somebody has to bring it or give the money back.' : ''}` : 'The order isn’t over yet.'].filter(Boolean);
  const has = kept.has(row.id);
  const may = has && Object.hasOwn(HOLD, why);
  return {
    id: row.id, number: row.order_number, shop: names.get(String(row.business_user_id))?.first || 'A shop', placed_at: row.placed_at || row.created_at, status: row.status,
    sent: row.fulfillment_mode === 'shipping', kept: has, removed_at: row.address_cleared_at,
    goes_at: has && !held ? row.address_clear_after : null, why_kept: has ? words : [],
    asks: has ? waiting.filter((line) => line.actor_user_id !== userId).map((line) => ({ id: line.id, who: names.get(String(line.actor_user_id))?.short || 'An admin', why: WHY[line.metadata.why], reference: line.metadata.reference, at: line.created_at })) : [],
    waits: may && mine && !real && !yes,
    can: { show: may && (real || yes), ask: may && !real && !yes && !mine, remove: has && !held && (!open || Boolean(quiet)), keep: may && !holds.includes(HOLD[why]),
      let_go: has && holds.includes('dispute') && !byCard, let_go_legal: has && holds.includes('legal') },
  };
}

async function views(rows, { userId, about: asking }) {
  if (!rows.length) return [];
  // Asked apart, so that no sealed text is read for a list.
  const ids = rows.map((row) => row.id);
  const kept = new Set((await read(supabaseAdmin.from('BusinessOrder').select('id').in('id', ids).not('address_sealed', 'is', null))).map((row) => row.id));
  const [inDispute, problems, quiet, lines] = await Promise.all([disputed(rows), require('./orderHelp').deliveryDisputes(rows).catch(() => { throw unavailable(); }),
    read(supabaseAdmin.rpc('untouched_order_addresses', { p_ids: ids })), yeses(rows)]);
  const people = [...lines.values()].flatMap(({ asked }) => asked.map((line) => line.actor_user_id));
  const names = await shared.personNames([...new Set([...rows.map((row) => row.business_user_id), ...people].filter(Boolean).map(String))]);
  const untouched = new Map(quiet.map((one) => [one.id, one]));
  return rows.map((row) => view(row, { kept, inDispute, problems, untouched, lines, names, userId, about: asking }));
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
  return { orders: await views(rows, { userId, about: { why, reference } }), notes, more: rows.length === MOST };
}

async function one(orderId, who) {
  const rows = UUID.test(String(orderId || '')) ? await read(ordersBy().eq('id', orderId).limit(1)) : [];
  if (!rows.length) throw fail(404, 'NOT_FOUND', 'Not found');
  return { row: rows[0], now: (await views(rows, who))[0] };
}

const GONE = 'We don’t keep this address any more.';
/** Opening or keeping one needs one of these reasons. */
function forHolding(why) {
  if (!Object.hasOwn(HOLD, why)) throw fail(422, 'VALIDATION', 'An address is opened or kept longer only for a dispute, or when a court or an authority asks.', { field: 'why' });
}

const STEPS = {
  /** The address: in a real dispute, or with a second admin's yes. */
  async show({ row, now, why, write }) {
    if (!now.kept) throw fail(409, 'GONE', GONE);
    forHolding(why);
    if (!now.can.show) throw fail(409, 'NEEDS_A_YES', 'A second admin has to say yes first, unless the card payment or the delivery is in dispute.');
    const address = await orderAddress.forSupport(await orderAddress.fresh(row.id), { note: () => write('shown') });
    if (!address) throw fail(409, 'GONE', GONE);
    return { address };
  },
  /** Asks a second admin. Asked again within the day: it waits already. */
  async ask({ now, why, write }) {
    if (!now.kept) throw fail(409, 'GONE', GONE);
    forHolding(why);
    if (now.can.ask) await write('asked_to_show');
    return {};
  },
  /** The second admin's yes: to the one who asked, for what they asked it for, and never to oneself. */
  async allow({ row, now, body, userId }) {
    if (!now.kept) throw fail(409, 'GONE', GONE);
    const line = (await yeses([row])).get(row.id).asked.find((each) => each.id === String(body?.ask || ''));
    if (!line) throw fail(409, 'NOT_ASKED', 'This was asked more than a day ago, or not at all. Look again.');
    if (!line.actor_user_id || line.actor_user_id === userId) throw fail(403, 'NOT_YOURSELF', 'Another admin has to say yes.');
    if (now.asks.some((each) => each.id === line.id)) await note([row], { userId, did: 'allowed_to_show', why: line.metadata.why, reference: line.metadata.reference, more: { for: line.actor_user_id, ask: line.id } });
    return {};
  },
  /** Removed before its time. Asked again once it is gone: done. */
  async remove({ row, now, who, write }) {
    if (!now.kept) return {};
    if (!now.can.remove) throw fail(409, 'STILL_NEEDED', `It can’t be removed yet. ${now.why_kept.join(' ')}`);
    await write('removed');
    if (!(await orderAddress.remove(row.id)) && (await one(row.id, who)).now.kept) throw fail(409, 'STILL_NEEDED', 'This just changed. Look again.');
    return {};
  },
  /** Kept past its time, until let go: each reason has its own hold, and each asking its own line, also when it is kept for that already. */
  async keep({ row, now, why, write }) {
    if (!now.kept) throw fail(409, 'GONE', GONE);
    forHolding(why);
    await write(why === 'legal' ? 'kept_legal' : 'kept');
    await orderAddress.hold(row.id, HOLD[why], true);
    return {};
  },
  /** The dispute is over. Once nothing else keeps it, it goes 30 days from now. */
  async let_go({ row, now, write }) {
    if (!now.kept || !(row.address_holds || []).includes('dispute')) return {};
    if (!now.can.let_go) throw fail(409, 'CARD_DISPUTE', 'The card payment itself is still in dispute. It is let go when that ends.');
    await write('let_go');
    await orderAddress.hold(row.id, 'dispute', false);
    return {};
  },
  /** The court or the authority needs it no more. */
  async let_go_legal({ row, now, write }) {
    if (!now.can.let_go_legal) return {};
    await write('let_go_legal');
    await orderAddress.hold(row.id, 'legal', false);
    return {};
  },
};

/** One step for one order, a name of STEPS. Answers the order as it is then. */
async function act({ userId, orderId, body }) {
  const step = String(body?.action || '');
  if (!Object.hasOwn(STEPS, step)) throw fail(422, 'VALIDATION', 'Choose what to do.');
  const { why, reference } = about(body);
  const who = { userId, about: { why, reference } };
  const found = await one(orderId, who);
  const more = await STEPS[step]({ ...found, why, body, userId, who, write: (did) => note([found.row], { userId, did, why, reference }) });
  return { order: (await one(orderId, who)).now, ...more };
}

/**
 * How it stands as a whole, in numbers. `late` and `notes_late` want somebody to look: the clearing doesn't keep up. `waiting`: paid orders that
 * nobody touched for 90 days, the oldest first. Their addresses never go by themselves, and somebody has to bring them or give the money back.
 */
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
  const { data: waiting, error, count: waitingCount } = await supabaseAdmin.rpc('untouched_order_addresses', { p_paid: true }, { count: 'exact' }).limit(MOST);
  if (error) throw unavailable();
  const names = waiting.length ? await shared.personNames([...new Set(waiting.map((one) => String(one.business_user_id)))]) : new Map();
  return { waiting_count: waitingCount, waiting: waiting.map((order) => ({ id: order.id, number: order.order_number, shop: names.get(String(order.business_user_id))?.first || 'A shop', since: order.since })),
    kept, held, late, long, removed, notes: notesKept, notes_late: notesLate, can_keep: orderAddress.configured() };
}

/** Which key each kind of text is sealed with, for changing one (scripts/reseal-addresses.js). Counts only. */
async function keys() {
  const sealedTexts = require('../sealedTexts');
  const found = await sealedTexts.look();
  return { kinds: found.map(({ kind, name, key, current, older, unopened }) => ({ kind, name, key, current, older, unopened, old_key_may_go: key.older !== 'none' && sealedTexts.oldKeyMayGo(found, key.name) })) };
}

module.exports = { WHY, find, act, overview, keys };
