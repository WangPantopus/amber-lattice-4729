'use strict';

/**
 * "What needs you" for a business (GET /api/businesses/:businessId/needs-you), on its Home on the web: everything with a deadline, or with a
 * customer who can't go on, in one list, the nearest deadline first. Each row says what it is, whose turn it is, until when, and where it opens.
 *
 * Nothing is stored and no model is asked. Every source is the list its own screen shows; a row is there only for a member who may act on
 * it, by the permissions as they are at this read. A source that can't be read is one line of its own, for the members it would be for:
 * never "nothing".
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { getBusinessMemberIdsByRole, BUSINESS_ROLE_RANK } = require('../utils/businessPermissions');
const { inZone, iso, daysFrom, dayAndTime, fullClock } = require('./ai/plainTimes');
const { clip } = require('./ai/assistantKit');
const { businessClock, money, personNames } = require('./businessMoney/shared');

const SOURCE_MS = 5000;
const MOST = 50;
const DAY_MS = 24 * 60 * 60 * 1000;
// A visit further off than this has time; it comes here when it is near.
const VISITS_WITHIN_MS = 14 * DAY_MS;

const joined = (...parts) => parts.filter(Boolean).join(' · ');
const tab = (businessId, key, more = '') => `/app/businesses/${businessId}/dashboard?tab=${key}${more}`;

function inTime(promise) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), SOURCE_MS); timer.unref?.(); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** One row. `turn`: "you", or "pantopus" for what the business only has to know. */
const item = (id, type, { title, line = null, deadline = null, turn = 'you', late = false, link }) => ({
  id, type, title, line, turn, turn_text: turn === 'you' ? 'Your turn' : 'Pantopus is on it', deadline: iso(deadline), late, link,
});

/** "by 3:20 PM", "by tomorrow at 9:00 AM". */
function by(at, read, zone = read.now.zoneName) {
  const [then, now] = [inZone(at, zone), read.now.setZone(zone)];
  return `by ${daysFrom(then, now) === 0 ? fullClock(then) : dayAndTime(then, now)}`;
}

// ─── Orders ────────────────────────────────────────────────────────────────

/** New orders, each until it has to be answered. One whose time is over waits for its job, and no answer helps it any more. */
async function orders(read) {
  const { data, error } = await supabaseAdmin.from('BusinessOrder').select('id, order_number, customer_user_id, guest_name, total_cents, accept_deadline_at')
    .eq('business_user_id', read.businessId).eq('status', 'placed').or(`accept_deadline_at.is.null,accept_deadline_at.gt."${read.now.toUTC().toISO()}"`)
    .order('accept_deadline_at', { ascending: true, nullsFirst: false }).order('placed_at', { ascending: true }).limit(MOST);
  if (error) throw new Error(error.message);
  const names = await personNames(data.map((order) => order.customer_user_id));
  return data.map((order) => item(`order:${order.id}`, 'order', {
    title: `New order from ${names.get(String(order.customer_user_id))?.short || clip(order.guest_name, 40)?.split(/\s+/)[0] || 'a customer'}, ${money(order.total_cents)}`,
    line: joined(order.order_number ? `Order ${order.order_number}` : null, order.accept_deadline_at ? `Accept or decline ${by(order.accept_deadline_at, read)}` : 'Accept or decline it'),
    deadline: order.accept_deadline_at, link: tab(read.businessId, 'orders', `&order=${order.id}`),
  }));
}

/** What is to be handed over today: one row, as it was on Home before. */
async function pickups(read) {
  const found = await require('./businessCommerce/orders').pickupsWaiting(read.businessId, read.now.toMillis());
  if (!found) return [];
  return [item(`pickups:${read.businessId}`, 'pickups', {
    title: found.line, late: found.late > 0, deadline: found.until,
    line: found.late ? 'A customer may be waiting' : found.until ? `The first pickup time ends at ${fullClock(inZone(found.until, read.now.zoneName))}` : 'Hand them over when the customers come',
    link: tab(read.businessId, 'orders'),
  })];
}

async function refunds(read) {
  const waiting = (await require('./businessCommerce/orderHelp').waitingAt([read.businessId], read.now.toMillis())).get(read.businessId) || [];
  const names = await personNames(waiting.map(({ order }) => order.customer_user_id));
  return waiting.map(({ order, request, m }) => item(`refund_ask:${order.id}`, 'refund_ask', {
    title: `${names.get(String(order.customer_user_id))?.short || 'A customer'} asked for ${money(m.left)} back`, line: `Answer ${by(request.due_at, read)}`,
    deadline: request.due_at, link: tab(read.businessId, 'orders', `&order=${order.id}`),
  }));
}

/** A return to answer, or one that was sent and may be there. */
async function returns(read) {
  const service = require('./businessCommerce/orderReturns');
  const waiting = (await service.waitingAt(read.businessId, read.now.toMillis())).filter(({ state }) => service.NEEDS_SHOP.includes(state));
  const names = await personNames(waiting.map(({ order }) => order.customer_user_id));
  return waiting.map(({ order, request, state }) => item(`order_return:${order.id}`, 'order_return', {
    title: `${names.get(String(order.customer_user_id))?.short || 'A customer'} ${state === 'asked' ? 'wants to send something back' : 'sent something back'}`,
    line: state === 'asked' ? `Answer ${by(request.due_at, read)}` : 'Say when you have it, then refund', deadline: state === 'asked' ? request.due_at : null, link: tab(read.businessId, 'orders', `&order=${order.id}`),
  }));
}

// ─── Tables, streets, quotes ───────────────────────────────────────────────

async function tables(read) {
  const service = require('./tables');
  const waiting = (await service.waitingAt([read.businessId], read.now.toMillis())).get(read.businessId) || [];
  return waiting.map((row) => item(`table:${row.id}`, 'table', {
    title: service.countWords([row], read.now.toMillis()), line: `Answer ${by(row.outcome.answer_by, read, row.outcome.zone)}`, deadline: row.outcome.answer_by,
    link: `/app/businesses/${read.businessId}/tables/${row.id}`,
  }));
}

async function streets(read) {
  const waiting = await require('./crewDay/requests').waitingLine(read.businessId);
  return waiting ? [item(`streets:${read.businessId}`, 'crew_day_request', { title: waiting.line, line: 'They wait for your answer', link: tab(read.businessId, 'crew-days') })] : [];
}

/** Quote requests nobody at the business has answered. The homes of one Crew Day are one thing. */
async function quotes(read) {
  const { v1 } = require('./dispatch');
  if (!(await v1.enabledFor(read.user.id))) return [];
  const { invites } = await v1.listInvites({ user: read.user, businessId: read.businessId, limit: MOST });
  const seen = new Set();
  return invites.filter((invite) => {
    const group = invite.crew_day?.group_id;
    if (invite.status !== 'sent' || (group && seen.has(group))) return false;
    if (group) seen.add(group);
    return true;
  }).map((invite) => item(`quote:${invite.id}`, 'quote_request', {
    title: `Quote request: ${clip(invite.category_label, 60) || 'a job near you'}`,
    line: joined(clip(invite.area_label, 60), invite.expires_at ? `Answer ${by(invite.expires_at, read)}` : 'They wait for your price'),
    deadline: invite.expires_at, link: invite.crew_day?.group_id ? `/app/businesses/${read.businessId}/crew-days/${invite.crew_day.group_id}` : invite.deep_link,
  }));
}

// ─── Appointments ──────────────────────────────────────────────────────────

const BOOKING = 'id, owner_type, owner_id, event_type_id, status, start_at, host_user_id, resource_id, cohost_of_booking_id, invitee_name, payment_id, package_credit_id, policy_snapshot, proposed_start_at';
const upcoming = (read, status) => supabaseAdmin.from('Booking').select(`${BOOKING}, payment:payment_id(authorization_expires_at)`)
  .eq('owner_type', 'business').eq('owner_id', read.businessId).eq('status', status).is('cohost_of_booking_id', null).gt('start_at', read.now.toUTC().toISO())
  .order('start_at', { ascending: true });

async function withService(rows) {
  const words = await require('./scheduling/bookingPlace').describeBookings(rows, { viewer: 'business' });
  return (row) => clip(words.get(row.id)?.service_name, 60) || 'an appointment';
}
const bookingLink = (row) => require('./scheduling/bookingNotifyService').hostBookingLink(row);

/** Asked for and not answered. It ends when its own time comes, or earlier when the bank lets the card go (bookingService.js). */
async function appointments(read) {
  const { data, error } = await upcoming(read, 'pending').limit(MOST);
  if (error) throw new Error(error.message);
  // One that still waits for its customer's payment needs nobody's yes; one with a new time suggested waits for the customer.
  const unpaid = await require('./scheduling/bookingMoney').waitingToBePaid(data);
  const rows = data.filter((row) => !unpaid.has(row.id) && !(Date.parse(row.proposed_start_at) > read.now.toMillis()));
  const service = await withService(rows);
  return rows.map((row) => {
    const until = Math.min(Date.parse(row.start_at), Date.parse(row.payment?.authorization_expires_at) || Infinity);
    return item(`booking:${row.id}`, 'booking_request', {
      title: `${clip(row.invitee_name, 40) || 'A customer'} asked for ${service(row)}`, line: joined(`For ${dayAndTime(inZone(row.start_at, read.now.zoneName), read.now)}`, `Answer ${by(until, read)}`),
      deadline: until, link: bookingLink(row),
    });
  });
}

/** Confirmed, soon, and with nobody: whoever it was with is no longer on the team. Nobody is meant to be with a room or a tool. */
async function visits(read) {
  const { data, error } = await upcoming(read, 'confirmed').is('resource_id', null).lte('start_at', read.now.plus({ milliseconds: VISITS_WITHIN_MS }).toUTC().toISO()).limit(500);
  if (error) throw new Error(error.message);
  if (!data.length) return [];
  const team = new Set([String(read.businessId), ...await getBusinessMemberIdsByRole(read.businessId, Object.keys(BUSINESS_ROLE_RANK))]);
  const gone = (row) => !row.host_user_id || !team.has(String(row.host_user_id));
  let rows = data.filter(gone);
  if (!rows.length) return [];
  const copies = await supabaseAdmin.from('Booking').select('cohost_of_booking_id, host_user_id').in('cohost_of_booking_id', rows.slice(0, 100).map((row) => row.id)).eq('status', 'confirmed');
  if (copies.error) throw new Error(copies.error.message);
  const covered = new Set(copies.data.filter((copy) => !gone(copy)).map((copy) => copy.cohost_of_booking_id));
  // The seats of one class are one thing.
  const seen = new Set();
  rows = rows.filter((row) => {
    const key = `${row.event_type_id}:${row.start_at}`;
    if (covered.has(row.id) || (row.event_type_id && seen.has(key))) return false;
    seen.add(key);
    return true;
  }).slice(0, MOST);
  const service = await withService(rows);
  return rows.map((row) => item(`visit:${row.id}`, 'visit_without_worker', {
    title: `Nobody is set for ${service(row)}`, line: joined(dayAndTime(inZone(row.start_at, read.now.zoneName), read.now).replace(/^./, (c) => c.toUpperCase()), 'Choose who does it'),
    deadline: row.start_at, link: bookingLink(row),
  }));
}

// ─── Money ─────────────────────────────────────────────────────────────────

/** The newest payout, when the bank refused it. Only an owner can change the bank. */
async function payout(read) {
  const { data, error } = await supabaseAdmin.from('Payout').select('id, amount, payout_status').eq('user_id', read.businessId).order('created_at', { ascending: false }).limit(1);
  if (error) throw new Error(error.message);
  const [last] = data;
  return last?.payout_status === 'failed' ? [item(`payout:${last.id}`, 'payout_failed', { title: `Your bank didn’t accept a payout of ${money(last.amount)}`, line: 'Check your bank details', link: tab(read.businessId, 'payments') })] : [];
}

const itsPayments = (businessId) => `payee_id.eq.${businessId},metadata->>business_user_id.eq.${businessId}`;
const paymentLink = (read, id) => tab(read.businessId, 'money', `&payment=${id}`);

/** A disputed payment while the bank waits for an answer. Only its deadline is read of what staff keep about it. */
async function disputes(read) {
  const { data, error } = await supabaseAdmin.from('Payment').select('id, amount_total, payer_id, bank:dispute->>status, due_by:dispute->>due_by').or(itsPayments(read.businessId)).is('gig_id', null)
    .in('dispute->>status', ['needs_response', 'warning_needs_response']).limit(MOST);
  // A database that doesn't keep the bank's deadline yet: there is none to show.
  if (error && ['42703', 'PGRST204'].includes(error.code)) return [];
  if (error) throw new Error(error.message);
  return data.filter((row) => Date.parse(row.due_by) > read.now.toMillis()).map((row) => item(`dispute:${row.id}`, 'dispute', {
    title: `A customer’s bank is reviewing a payment of ${money(row.amount_total)}`, turn: 'pantopus', deadline: row.due_by,
    line: `Pantopus answers the bank ${by(row.due_by, read)}. The money waits until the bank decides`, link: paymentLink(read, row.id),
  }));
}

/** A refund the customer's bank sent back, until Pantopus has settled it: so that nobody refunds it a second time. */
async function returned(read) {
  const service = require('./returnedRefunds');
  const { data, error } = await supabaseAdmin.from('Refund').select('id, payment_id, amount, metadata, payment:payment_id!inner(payer_id, gig_id)').not('metadata->>returned', 'is', null)
    .or(itsPayments(read.businessId), { referencedTable: 'payment' }).is('payment.gig_id', null).order('created_at', { ascending: false }).limit(200);
  if (error) throw new Error(error.message);
  const byPayment = new Map();
  for (const row of data) byPayment.set(row.payment_id, [...(byPayment.get(row.payment_id) || []), row]);
  const open = [...byPayment].map(([id, rows]) => ({ id, payer: rows[0].payment.payer_id, stand: service.standOfAll(rows) })).filter(({ stand }) => stand?.owed > 0);
  const names = await personNames(open.map((one) => one.payer));
  return open.map(({ id, payer, stand }) => item(`refund_back:${id}`, 'refund_returned', {
    title: 'A refund came back', turn: 'pantopus', line: service.shopNote(stand, names.get(String(payer))?.first || 'the customer').replace(/\.$/, '').replace(/'/g, '’'), link: paymentLink(read, id),
  }));
}

// ─── The list ──────────────────────────────────────────────────────────────

/** Each source: its name in "We couldn't check …", who may act on it, and how it is read. */
const SOURCES = [
  ['new orders', (can) => can('orders.manage'), orders],
  ['pickups', (can) => can('orders.manage'), pickups],
  ['refund requests', (can) => can('orders.manage') && can('finance.manage'), refunds],
  ['returns', (can) => can('orders.manage') && can('finance.manage'), returns],
  ['table requests', (can) => can('orders.manage') || can('bookings.manage'), tables],
  ['Crew Day requests', (can) => can('profile.edit'), streets],
  ['appointment requests', (can) => can('bookings.manage'), appointments, 'bookings'],
  ['upcoming visits', (can) => can('bookings.manage'), visits, 'bookings'],
  ['quote requests', (can) => can('quotes.manage'), quotes],
  ['payouts', (_can, access) => access.isOwner, payout],
  ['disputed payments', (can) => can('finance.manage'), disputes],
  ['returned refunds', (can) => can('finance.manage'), returned],
];

const byDeadline = (a, b) => (Date.parse(a.deadline) || Infinity) - (Date.parse(b.deadline) || Infinity) || 0;

/**
 * @param {{ businessId: string, user: { id: string, role: string|null }, access: object, now?: Date }} ctx
 *   `access`: utils/businessPermissions.getUserAccess, read for this request.
 */
async function needsYou({ businessId, user, access, now: at = new Date() }) {
  const can = (permission) => access.isOwner || (access.permissions || []).includes(permission);
  const zone = await businessClock(businessId);
  const read = { businessId, user, now: DateTime.fromJSDate(at, { zone }) };
  const { schedulingOn } = require('./scheduling/schedulingShared');
  const sources = SOURCES.filter(([, may, , needs]) => may(can, access) && (needs !== 'bookings' || schedulingOn()));
  const results = await Promise.allSettled(sources.map(([, , run]) => inTime(run(read))));
  const items = [];
  const unread = [];
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') { items.push(...result.value); return; }
    logger.warn('business_needs_you.source_failed', { businessId, source: sources[i][2].name, error: result.reason?.message });
    unread.push({ key: sources[i][2].name, line: `We couldn’t check your ${sources[i][0]} just now.` });
  });
  // Later without a deadline, and last what Pantopus is doing by itself.
  const yours = (one) => (one.turn === 'you' || one.deadline ? 0 : 1);
  return { as_of: at.toISOString(), time_zone: zone, items: items.sort((a, b) => yours(a) - yours(b) || byDeadline(a, b)), unread };
}

module.exports = { needsYou };
