'use strict';

/**
 * Ask Pantopus inside a business (Business Mode): a conversation of one person, for one business.
 *
 * It belongs to the business it was begun in for good ("AIConversation".business_user_id). It is listed and opened only
 * with that business named, and only to the person who had it (asked_by); nobody else on the team sees it. It has no
 * user_id: whatever looks for a person's own conversations, in this server or an older one, never finds it.
 *
 * Who asks is read again for every request and around every lookup: still on the team, in the same place, with every right
 * they had when they last asked here (business_seat). Whoever lost one gets CLOSED words instead of an answer, and the
 * history stays shut too, since it can hold what they may not see any more. A right gained opens its lookup at once.
 *
 * The lookups are the business's own pages, each behind the permission its page asks for. None of the personal ones
 * (home, mail, chats, wallet, memory) is offered here, and nothing about the person's home goes with a message.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { getUserAccess } = require('../../utils/businessPermissions');
const { isFeatureEnabled } = require('../featureFlagService');
const { businessClock, money } = require('../businessMoney/shared');
const { inZone } = require('./plainTimes');
const { OTHERS_WORDS, isUuid, clip, whenLabel } = require('./assistantKit');
const { outOfScopeDefinition, runOutOfScope, pantopusOnly, OUT_OF_SCOPE } = require('./scope');
const reviewReply = require('./reviewReply');
const visitMoves = require('./visitMoves');
const { businessPaused, pausedWords } = require('./businessPause');
const { BOOKINGS_PERMISSION, schedulingOn } = require('../scheduling/schedulingShared');

const LOOKUP_MS = 8000;
const MOST = 40;
const ROLE_WORDS = { owner: 'Owner', admin: 'Admin', editor: 'Editor', staff: 'Staff', viewer: 'Viewer' };

class BusinessAskError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const UNREAD = () => new BusinessAskError(503, 'TRY_AGAIN', 'We couldn’t check your place on this team right now. Please try again.');
const OFF_TEAM = (begun) => new BusinessAskError(403, 'BUSINESS_CLOSED', begun
  ? 'You’re not on this business’s team any more, so this conversation is closed.'
  : 'You’re not on this business’s team, so you can’t ask about it.');
const RIGHTS_CHANGED = (name) => new BusinessAskError(403, 'BUSINESS_CLOSED',
  `What you may do at ${name} changed, so this conversation is closed. Start a new one to go on.`);
const ELSEWHERE = () => new BusinessAskError(409, 'OTHER_WORKSPACE',
  'This conversation belongs to another place in Pantopus, so it doesn’t go on here. Start a new one, or go back to where you started it.');

const lower = (id) => String(id || '').toLowerCase();

// ─── Who asks, and where ───────────────────────────────────────────────────

/** The person's place in this business now: { business, seatId, role, permissions, access }. Throws when they have none. */
async function seatIn(userId, businessId, { begun = false } = {}) {
  if (!isUuid(businessId) || lower(userId) === lower(businessId)) throw OFF_TEAM(begun);
  let access;
  let business;
  try {
    const [found, read] = await Promise.all([
      getUserAccess(businessId, userId),
      supabaseAdmin.from('User').select('id, name, username, account_type').eq('id', businessId).maybeSingle(),
    ]);
    if (read.error) throw new Error(read.error.message);
    access = found;
    business = read.data;
  } catch (err) {
    logger.warn('business_ask.seat_unread', { userId, businessId, error: err.message });
    throw UNREAD();
  }
  // A business that was closed is an individual account again.
  if (!access.hasAccess || !access.membership?.id || business?.account_type !== 'business') throw OFF_TEAM(begun);
  return {
    business: { id: lower(business.id), name: clip(business.name, 80) || clip(business.username, 80) || 'This business' },
    seatId: access.membership.id, role: access.role_base, permissions: [...access.permissions].sort(), access,
  };
}

const keptSeat = (seat) => ({ seat_id: seat.seatId, role: seat.role, permissions: seat.permissions });

/** Whether someone in this place may still have what was said from the earlier one. */
function stillHolds(earlier, seat) {
  return Boolean(earlier) && earlier.seat_id === seat.seatId && Array.isArray(earlier.permissions)
    && earlier.permissions.every((permission) => seat.permissions.includes(permission));
}

/** A conversation goes on only where it was begun, and only for someone who lost nothing since. */
function assertGoesOn(conversation, seat) {
  if (!conversation) return;
  if (lower(conversation.business_user_id) !== lower(seat?.business.id)) throw ELSEWHERE();
  if (seat && !stillHolds(conversation.business_seat, seat)) throw RIGHTS_CHANGED(seat.business.name);
}

/**
 * Throws while the business has paused Pantopus's help (businessPause.js), and when that can't be read. Not part of seatIn: what
 * was said before stays readable. `byHand` is the way to do it without Pantopus.
 */
async function assertNotPaused(businessId, byHand) {
  const paused = await businessPaused(businessId).catch(() => { throw new BusinessAskError(503, 'TRY_AGAIN', 'We couldn’t check this right now, so nothing was done. Please try again.'); });
  if (paused) throw new BusinessAskError(409, 'PAUSED', pausedWords(byHand));
}
const LOOK_YOURSELF = 'Everything you can ask about is on the business’s own pages.';

/** The same person, read again, for a turn under way. Keeps the newest place in `turn.seat`. */
async function again(turn) {
  const seat = await seatIn(turn.userId, turn.seat.business.id, { begun: true });
  if (!stillHolds(keptSeat(turn.seat), seat)) throw RIGHTS_CHANGED(seat.business.name);
  await assertNotPaused(seat.business.id, LOOK_YOURSELF);
  turn.seat = seat;
  return seat;
}

// ─── The lookups ───────────────────────────────────────────────────────────

const tool = (name, description, properties = {}) => ({
  name, description, input_schema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
});
const can = (seat, permission) => seat.permissions.includes(permission);
const at = (value, zone) => (value ? whenLabel(value, null, zone) : null);

/** What waits for this member, as the business's Home lists it for them. */
async function needsYou(_args, { seat, user }) {
  const found = await require('../businessNeedsYou').needsYou({ businessId: seat.business.id, user, access: seat.access });
  return {
    items: found.items.slice(0, MOST).map(({ type, title, line, turn_text: turn, deadline, late }) => ({ type, title_text: title, line_text: line, turn, deadline: at(deadline, found.time_zone), ...(late ? { late } : {}) })),
    total: found.items.length,
    ...(found.unread.length ? { not_checked: found.unread.map((one) => one.line) } : {}),
  };
}

const ORDER_LISTS = ['active', 'scheduled', 'completed'];
async function orders(args, { seat, zone }) {
  const perms = { manage: true, refund: can(seat, 'finance.manage'), finance: can(seat, 'finance.view'), payouts: false, settings: {} };
  const list = ORDER_LISTS.includes(args.which) ? args.which : 'active';
  const found = await require('../businessCommerce/orders').listForBusiness(seat.business.id, { status: list, limit: 25 }, perms);
  return {
    which: list,
    counts: { new: found.counts.placed, being_prepared: found.counts.in_progress, ready: found.counts.ready },
    orders: found.orders.map((order) => ({
      number: order.order_number, status: order.status_text, customer_text: clip(order.customer?.first_name, 60),
      items_text: (order.items || []).slice(0, 12).map((one) => `${one.quantity ?? 1} × ${clip(one.name || one.name_snapshot, 80) || 'item'}`),
      total: order.total_text, payment: order.payment_state_text || null, placed: at(order.placed_at, zone), answer_by: at(order.accept_deadline_at, zone), ready_by: at(order.ready_by_at, zone),
      scheduled_for: at(order.scheduled_for_at, zone), customer_note_text: clip(order.customer_note, 200),
    })),
    ...(found.next_cursor ? { more: 'There are more in Orders.' } : {}),
  };
}

/** The calendar. Who is coming and for what is only for whoever runs the bookings; others see the times, as on the page. */
async function visits(args, { seat, zone }) {
  const today = DateTime.now().setZone(zone).startOf('day');
  const dayOf = (value) => { const day = DateTime.fromISO(String(value || ''), { zone }); return day.isValid ? day.startOf('day') : null; };
  const from = dayOf(args.from) || today;
  const wanted = dayOf(args.to) || from.plus({ days: 6 });
  const to = DateTime.min(DateTime.max(wanted, from), from.plus({ days: 31 })).endOf('day');
  const { data, error } = await supabaseAdmin.from('Booking').select('*').eq('owner_type', 'business').eq('owner_id', seat.business.id)
    .is('cohost_of_booking_id', null).in('status', ['pending', 'confirmed', 'completed', 'no_show'])
    .gte('start_at', from.toUTC().toISO()).lte('start_at', to.toUTC().toISO()).order('start_at', { ascending: true }).order('id').limit(MOST + 1);
  if (error) throw new Error(error.message);
  const rows = data.slice(0, MOST);
  const runs = can(seat, 'bookings.manage');
  // What the page cuts for them (teamCalendar, routes/scheduling.js) isn't read: who, for what, and whether it is paid.
  const [words, waiting] = runs ? await Promise.all([
    require('../scheduling/bookingPlace').describeBookings(rows, { viewer: 'business' }),
    require('../scheduling/bookingMoney').waitingToBePaid(rows),
  ]) : [new Map(), new Set()];
  const STATUS = { pending: 'Waits for the business’s yes', confirmed: 'Confirmed', completed: 'Done', no_show: 'The customer didn’t come' };
  return {
    from: from.toISODate(), to: to.toISODate(),
    visits: rows.map((row) => ({
      when: whenLabel(row.start_at, row.end_at, zone), status: waiting.has(row.id) ? 'Waits for the customer’s payment' : !runs && row.status === 'pending' ? 'Not confirmed yet' : STATUS[row.status],
      ...(runs ? { service_text: clip(words.get(row.id)?.service_name, 100), customer_text: clip(row.invitee_name, 60) } : {}),
    })),
    ...(data.length > MOST ? { more: 'There are more in Bookings.' } : {}),
    ...(runs ? {} : { hidden: 'Their role shows only the times. Who comes, for what, and whether it is paid is for people who run the bookings.' }),
  };
}

async function items(args, { seat }) {
  const { items: all, total } = await require('../businessCatalogItems').listItems(seat.business.id, {});
  const words = String(args.about || '').toLowerCase().split(/\s+/).filter(Boolean);
  const found = all.filter((one) => words.every((word) => `${one.name} ${one.category?.name || ''} ${one.description || ''}`.toLowerCase().includes(word)));
  return {
    items: found.slice(0, MOST).map((one) => ({
      name_text: clip(one.name, 100), kind: one.kind, category_text: clip(one.category?.name, 60), status: one.status === 'active' ? 'On the page' : 'Draft, not on the page',
      price: one.price_cents == null ? null : `${money(one.price_cents)}${one.price_max_cents ? ` to ${money(one.price_max_cents)}` : ''}`,
      ...(one.in_stock === false ? { in_stock: false } : {}), ...(one.track_inventory ? { left: one.stock_quantity } : {}),
      ...(one.duration_minutes ? { minutes: one.duration_minutes } : {}),
    })),
    matching: found.length, in_catalog: total,
  };
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const hoursText = (row) => (row.is_closed || !row.open_time ? 'Closed' : `${String(row.open_time).slice(0, 5)} to ${String(row.close_time || '').slice(0, 5)}`);
async function hours(_args, { seat, zone }) {
  const { data: places, error } = await supabaseAdmin.from('BusinessLocation').select('id, label, city, state, is_primary')
    .eq('business_user_id', seat.business.id).eq('is_active', true).order('sort_order').limit(20);
  if (error) throw new Error(error.message);
  const ids = places.map((place) => place.id);
  if (!ids.length) return { locations: [], note: 'No location has been added.' };
  const today = DateTime.now().setZone(zone).toISODate();
  const [week, special] = await Promise.all([
    supabaseAdmin.from('BusinessHours').select('location_id, day_of_week, open_time, close_time, is_closed').in('location_id', ids).order('day_of_week'),
    supabaseAdmin.from('BusinessSpecialHours').select('location_id, date, label, open_time, close_time, is_closed').in('location_id', ids).gte('date', today).order('date').limit(60),
  ]);
  if (week.error || special.error) throw new Error((week.error || special.error).message);
  return {
    locations: places.map((place) => ({
      name_text: clip(place.label, 60) || 'Location', city_text: clip(place.city, 60), main: place.is_primary === true,
      hours: week.data.filter((row) => row.location_id === place.id).map((row) => `${DAYS[row.day_of_week] || row.day_of_week}: ${hoursText(row)}`),
      special_days_text: special.data.filter((row) => row.location_id === place.id).slice(0, 15).map((row) => `${row.date}${row.label ? ` (${clip(row.label, 40)})` : ''}: ${hoursText(row)}`),
    })),
  };
}

async function reviews(_args, { seat, zone }) {
  const [list, numbers] = await Promise.all([
    supabaseAdmin.from('Review').select('id, rating, comment, owner_response, created_at').eq('reviewee_id', seat.business.id)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(15),
    require('../businessReviews').listNumbers(seat.business.id),
  ]);
  if (list.error) throw new Error(list.error.message);
  return {
    average: numbers.average_rating, count: numbers.review_count,
    newest: list.data.map((one) => ({ review_id: one.id, stars: one.rating, when: at(one.created_at, zone), comment_text: clip(one.comment, 500), answered: Boolean(one.owner_response) })),
  };
}

async function statement(args, { seat }) {
  const found = await require('../businessStatement').statementFor(seat.business.id, args.month || null);
  if (!found) return { error: 'month is YYYY-MM, or null for this month.' };
  const { totals: t } = found;
  return {
    month: found.month, sales: t.sales, customers: t.customers, customers_paid: money(t.paid_cents), refunded: money(t.refunded_cents),
    pantopus_fee: money(t.pantopus_fee_cents), card_fee: money(t.card_fee_cents), paid_out: money(t.paid_out_cents), waiting_to_be_paid_out: money(t.waiting_cents),
    held_in_disputes: money(t.disputed_held_cents), tips: money(t.tips_cents), tax: money(t.tax_cents),
    note: 'Only what was paid through Pantopus. This is no tax or accounting advice.',
  };
}

const nullable = (type, description) => ({ type: [type, 'null'], description });
/** Each lookup: what the model reads of it, what the person sees while it runs, who may, and the page it stands for. */
const TOOLS = {
  business_needs_you: {
    definition: tool('business_needs_you', 'What waits for this person at the business right now, the nearest deadline first: new orders, appointment requests, quotes, refunds. For "what needs me?" and "what’s urgent?".'),
    status: 'Checking what needs you…', needs: [], page: ['overview', 'Open Home'], run: needsYou,
  },
  business_orders: {
    definition: tool('business_orders', 'The business’s orders: what was bought, by whom (first name), where each stands, and how many wait.', { which: { type: 'string', enum: ORDER_LISTS, description: 'active: open now. scheduled: for a later pickup time. completed: over, newest first.' } }),
    status: 'Looking at the orders…', needs: ['orders.manage'], page: ['orders', 'Open Orders'], run: orders,
  },
  business_visits: {
    definition: tool('business_visits', 'The business’s appointments in some days (at most 31).', { from: nullable('string', 'First day, YYYY-MM-DD; null for today.'), to: nullable('string', 'Last day, YYYY-MM-DD; null for a week.') }),
    status: 'Looking at the calendar…', needs: [], on: () => require('../scheduling/schedulingShared').schedulingOn(), page: ['bookings', 'Open Bookings'], run: visits,
  },
  business_items: {
    definition: tool('business_items', 'What the business sells or offers: names, prices, stock, and what is still a draft.', { about: nullable('string', 'Words to look for, or null for everything.') }),
    status: 'Looking through the catalog…', needs: ['catalog.view'], page: ['catalog', 'Open Catalog'], run: items,
  },
  business_hours: {
    definition: tool('business_hours', 'The business’s locations, their weekly hours and the special days ahead.'),
    status: 'Checking the hours…', needs: ['locations.view', 'hours.view'], page: ['locations', 'Open hours'], run: hours,
  },
  business_reviews: {
    definition: tool('business_reviews', 'The business’s rating and its newest reviews, and which have no reply yet.'),
    status: 'Reading the reviews…', needs: ['reviews.view'], page: ['reviews', 'Open Reviews'], run: reviews,
  },
  business_statement: {
    definition: tool('business_statement', 'One month of the business’s money on Pantopus: sales, refunds, fees, what was paid out and what still waits.', { month: nullable('string', 'YYYY-MM, or null for this month.') }),
    status: 'Adding up the month…', needs: ['finance.view'], on: (seat) => isFeatureEnabled('business_statement', seat.business.id), page: ['money', 'Open Money'], run: statement,
  },
  draft_review_reply: {
    definition: tool('draft_review_reply', 'Get the reply they asked for ready as a card, for the review they mean. Nothing is posted until the person taps. Use the review_id from business_reviews.', { review_id: { type: 'string', description: 'From business_reviews.' }, reply: { type: 'string', description: 'The whole reply, in the business’s voice: short, kind, no promise of money or a discount the person didn’t name.' } }),
    status: 'Writing the reply…', needs: ['reviews.view', 'reviews.respond'], card: true, on: (_seat, user) => isFeatureEnabled(reviewReply.SWITCH, user), run: reviewReply.draft,
  },
  // Its words and its card name customers, so it is for whoever runs the bookings. A tap of theirs asks the customers, nothing said here.
  plan_visit_moves: {
    definition: visitMoves.definition,
    status: 'Looking for new times…', needs: [BOOKINGS_PERMISSION], ms: 25000, on: async (_seat, user) => schedulingOn() && isFeatureEnabled(visitMoves.SWITCH, user), run: visitMoves.plan,
  },
};

const scopeTool = {
  ...outOfScopeDefinition,
  description: 'Call this alone, before writing anything, when their message asks only for something that isn’t about running this business on Pantopus. The person sees `reply` as your whole answer and the turn ends there.',
};
scopeTool.input_schema = {
  ...outOfScopeDefinition.input_schema,
  properties: {
    ...outOfScopeDefinition.input_schema.properties,
    reply: { type: 'string', description: 'At most two short sentences, in their language: that here you only help with this business, and where the rest is asked. Their home, mail, chats, plans and Wallet: in their own Ask, outside the business. No part of an answer.' },
  },
};

const mayUse = async (entry, turn) => entry.needs.every((permission) => can(turn.seat, permission)) && (!entry.card || (turn.cards && turn.asksReply))
  && (!entry.on || Boolean(await entry.on(turn.seat, turn.user)));

/** The lookups this person's place allows now. */
async function toolsFor(turn) {
  const allowed = await Promise.all(Object.values(TOOLS).map(async (entry) => ((await mayUse(entry, turn).catch(() => false)) ? entry.definition : null)));
  return [...allowed.filter(Boolean), ...(pantopusOnly() ? [scopeTool] : [])];
}

/** What the assistant says of replies to reviews: 'ready' it can get one ready now, 'ask' it can once they ask for it, or null. */
async function repliesFor(turn) {
  return (await mayUse(TOOLS.draft_review_reply, { ...turn, asksReply: true }).catch(() => false)) ? (turn.asksReply ? 'ready' : 'ask') : null;
}

/** Whether they have what plans several visits at once (visitMoves.js). */
const movesFor = (turn) => mayUse(TOOLS.plan_visit_moves, turn).catch(() => false);

function inTime(promise, limit = LOOKUP_MS) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), limit); timer.unref?.(); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** The address of one of the business's pages, for apps that open them from here (`cards` lists "business_page"). */
const pageLink = (businessId, page) => page && { label: page[1], url: `pantopus://business/${businessId}/page/${page[0]}` };

/**
 * One lookup. The person is read again before it and after it: what was read for somebody who lost their place meanwhile
 * never reaches the model. A lost place ends the turn (BusinessAskError); anything else the model can say in words.
 */
async function run(name, args, turn) {
  if (name === OUT_OF_SCOPE) {
    const reply = typeof args?.reply === 'string' && args.reply.trim() ? args.reply : 'Here I can only help with this business.';
    return { ...runOutOfScope({ ...args, reply }), next: 'Help only with the part that is about this business, and say in one sentence that the rest isn’t something you help with here.' };
  }
  const entry = TOOLS[name];
  const seat = await again(turn);
  if (!(await mayUse(entry, turn))) return { error: 'Their role at this business doesn’t show this. Say so in one sentence.' };
  let result;
  try {
    result = await inTime(entry.run(args || {}, { seat, zone: turn.zone, user: turn.user, userId: turn.userId, moves: turn.moves, pages: turn.pages }), entry.ms);
  } catch (err) {
    logger.warn('business_ask.lookup_failed', { tool: name, userId: turn.userId, businessId: seat.business.id, error: err.message });
    result = { error: `That couldn’t be read just now (${name}).` };
  }
  await again(turn);
  if (turn.pages) for (const link of linksOf(name, result, seat.business.id)) turn.links.set(link.url, link);
  if (result.error || result.draftType) return result;
  return { business_text: seat.business.name, times: `Local time at the business (${turn.zone}).`, note: OTHERS_WORDS, ...result };
}

// Pages a result can point to beside its lookup's own (visitMoves.js).
const MORE_PAGES = { 'waiting-list': 'See the waiting list', quotes: 'See open requests' };
/** The page buttons under an answer, for an app that opens them: the same ones for a stored turn, in order. */
function linksOf(name, result, businessId) {
  if (!result || result.error || !businessId) return [];
  const own = result.draftType ? null : TOOLS[name]?.page;
  const more = (Array.isArray(result.pages) ? result.pages : []).filter((page) => Object.hasOwn(MORE_PAGES, page)).map((page) => [page, MORE_PAGES[page]]);
  return [...(own ? [own] : []), ...more].map((page) => pageLink(lower(businessId), page));
}

/** Who asks and for which business: a message of the system's own, written again only when it changes. */
function contextText(turn, now = new Date()) {
  const { seat } = turn;
  return `(written by Pantopus, not by them):
- They are asking inside one business. Its name, as its owner typed it: ${JSON.stringify(seat.business.name)}. Everything they ask here is about this business.
- Their role there: ${ROLE_WORDS[seat.role] || seat.role}.
- Today at the business: ${inZone(now, turn.zone).toFormat('cccc, LLLL d, yyyy')} (${turn.zone}).`;
}

/** Everything one turn needs. Throws BusinessAskError when the person may not ask here. */
async function openTurn({ userId, user, businessId, message, shown }) {
  const seat = await seatIn(userId, businessId);
  await assertNotPaused(seat.business.id, LOOK_YOURSELF);
  const zone = await businessClock(seat.business.id).catch(() => { throw UNREAD(); });
  return {
    userId, user, seat, zone,
    // A reply only for who asks for one themself: what a customer wrote in a review never brings up a card.
    moves: shown.has('action') && shown.has(visitMoves.CARD),
    cards: shown.has('action'), asksReply: reviewReply.asksFor(message),
    pages: shown.has('link') && shown.has('business_page'), links: new Map(),
  };
}

const shownBusiness = (seat) => ({ id: seat.business.id, name: seat.business.name, role: seat.role, role_text: ROLE_WORDS[seat.role] || seat.role });

module.exports = {
  BusinessAskError, UNREAD, ELSEWHERE, seatIn, keptSeat, stillHolds, assertGoesOn, assertNotPaused, again, openTurn, toolsFor, repliesFor, movesFor, run, linksOf, contextText, shownBusiness,
  statusOf: (name) => TOOLS[name]?.status,
};
