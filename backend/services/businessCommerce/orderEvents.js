'use strict';

/**
 * What a storefront order tells people as it moves (wire contract section 7, addendum O11 and O12).
 *
 *  - The business's order screen: sockets in the room `business:<id>:orders`, joined by staff with orders.manage
 *    (checked when they join, and again before every order: a role that ended ends it). The order sent to a room is
 *    built for the room, not for one person: no refund flags.
 *  - The buyer: `order:status` on each of their own sockets, and a notice (with its push) at each step.
 *  - The team: a notice when an order arrives, a reminder two minutes later, and (where the business asked for it and
 *    this server can send it) one text to the number it gave. That number is never logged.
 *  - A guest has no account to notify: an email when the order is sent, accepted, ready, or couldn't be taken, each
 *    with the link back to their order.
 *  - An order for a later pickup time (Phase C1) says that time in each notice, and the team is reminded once, 30
 *    minutes before preparing must start.
 * Nothing here fails an order: every send is caught.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { endedText } = require('./endedWords');
const endNotice = require('./endNotice');
const logger = require('../../utils/logger');
const { pickupNames } = require('./soldAt');
const shared = require('../businessMoney/shared');
const views = require('./orderViews');

const delivery = () => require('./deliverySteps');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ROOMS_PER_SOCKET = 5;
const SMS_TIMEOUT_MS = 8000;

let io = null;
let connectedUsers = null;

function init(server, users) {
  io = server;
  connectedUsers = users;
}

const roomOf = (businessUserId) => `business:${businessUserId}:orders`;

async function pendingCount(businessUserId) {
  const { data, error } = await supabaseAdmin.rpc('business_order_action_count', { p_business_user_id: businessUserId });
  if (error) {
    logger.warn('businessCommerce.pending_count_unread', { businessUserId, error: error.message });
    return 0;
  }
  return Number(data) || 0;
}

/** The socket events a member of a business's team sends to follow its order queue. Called once per connection. */
function registerSocketHandlers(socket, on, userId) {
  on('business:orders:join', async ({ businessId }, ack) => {
    if (typeof businessId !== 'string' || !UUID.test(businessId)) return ack({ ok: false, code: 'NOT_FOUND' });
    const acting = await require('../businessActing').actingForBusiness({ businessUserId: businessId, actorUserId: userId, permission: 'orders.manage' });
    if (!acting.ok) {
      return ack({ ok: false, code: acting.status === 503 ? 'UNAVAILABLE' : acting.status === 404 ? 'NOT_FOUND' : 'FORBIDDEN' });
    }
    const room = roomOf(businessId);
    if (!socket.rooms.has(room)) {
      const mine = [...socket.rooms].filter((name) => /^business:.*:orders$/.test(name));
      if (mine.length >= MAX_ROOMS_PER_SOCKET) socket.leave(mine[0]);
    }
    socket.join(room);
    return ack({ ok: true, room, pending_orders_count: await pendingCount(businessId) });
  });
  on('business:orders:leave', ({ businessId }, ack) => {
    if (typeof businessId === 'string' && UUID.test(businessId)) socket.leave(roomOf(businessId));
    return ack({ ok: true });
  });
}

/**
 * The sockets in the business's room of people who handle its orders as of now. Anybody else there leaves it and is told
 * (`business:orders:ended`), so that their open screen empties: they were removed, or their role or permission changed.
 * While that can't be read nobody unsure is sent anything; they stay, and their screen reads the queue by itself.
 */
async function listenersOf(businessUserId) {
  const room = roomOf(businessUserId);
  const here = [...(io?.sockets.adapter.rooms.get(room) || [])].map((id) => io.sockets.sockets.get(id)).filter(Boolean);
  const { actingForBusiness } = require('../businessActing');
  const people = [...new Set(here.map((socket) => socket.userId))];
  const answers = new Map(await Promise.all(people.map(async (userId) => [userId,
    await actingForBusiness({ businessUserId, actorUserId: userId, permission: 'orders.manage' })])));
  return here.filter((socket) => {
    const acting = answers.get(socket.userId);
    if (!acting.ok && acting.status !== 503) {
      socket.leave(room);
      socket.emit('business:orders:ended', { business_id: businessUserId });
    }
    return acting.ok;
  });
}

/** Somebody's place on the business's team changed: whoever may not see its orders any more stops hearing them now. */
async function teamChanged(businessUserId) {
  try {
    await listenersOf(businessUserId);
  } catch (err) {
    logger.warn('businessCommerce.listeners_unchecked', { businessUserId, error: err.message });
  }
}

/** The order to the business's open order screens. `event`: 'business:order:new' or 'business:order:updated'. */
async function toQueue(order, event = 'business:order:updated') {
  try {
    if (!io) return;
    const room = roomOf(order.business_user_id);
    if (!(io.sockets.adapter.rooms.get(room)?.size > 0)) return;
    const [[view], count] = await Promise.all([
      views.businessViews(order.business_user_id, [order], { perms: { manage: true, refund: false, finance: false } }),
      pendingCount(order.business_user_id),
    ]);
    // Last, so that a role that ended while the order was read counts too.
    for (const socket of await listenersOf(order.business_user_id)) socket.emit(event, { order: view, pending_orders_count: count });
  } catch (err) {
    logger.warn('businessCommerce.queue_event_skipped', { orderId: order.id, error: err.message });
  }
}

/** Each step, to the buyer's open apps, and to the live card on their phone's Lock Screen while the app is closed. */
function toBuyerSockets(order, businessName) {
  if (order.customer_user_id) void require('../liveCards').follow('order', order.id);
  try {
    if (!io || !connectedUsers || !order.customer_user_id) return;
    const entry = connectedUsers.get(order.customer_user_id);
    const sockets = !entry ? [] : entry instanceof Set ? [...entry] : [entry];
    const payload = { order_id: order.id, order_number: order.order_number, status: order.status, ready_by_at: views.iso(order.ready_by_at), business_name: businessName };
    for (const socketId of sockets) io.to(socketId).emit('order:status', payload);
  } catch (err) {
    logger.warn('businessCommerce.buyer_event_skipped', { orderId: order.id, error: err.message });
  }
}

async function businessOf(order) {
  const card = (await views.businessCards([order]).catch(() => new Map())).get(order.id);
  return card || { name: 'the business', username: null, timezone: null };
}

async function customerFirstName(order) {
  if (!order.customer_user_id) return views.guestFirstName(order.guest_name);
  return (await shared.personNames([order.customer_user_id]).catch(() => new Map())).get(String(order.customer_user_id))?.first || 'A customer';
}

const notify = (notice) => require('../notificationService').createNotification({ context: 'personal', ...notice })
  .catch((err) => logger.warn('businessCommerce.notice_skipped', { type: notice.type, error: err.message }));

/** The pickup time an order was placed for, in words ("Sun, Dec 20 · 9:00 AM – 9:15 AM"), or null for an order for now. */
const pickupText = (order, timeZone) => views.scheduleKeys(order, timeZone).scheduled_pickup_text;

/** Everyone on the team who runs the queue, and which of them to tell what of: people on several teams hear which business it is. */
async function teamOf(order) {
  const { getTeamMembersWithPermissions, onSeveralTeams } = require('../../utils/businessPermissions');
  const staff = await getTeamMembersWithPermissions(order.business_user_id, ['orders.manage']);
  const several = await onSeveralTeams(staff);
  const { name } = several.size ? await businessOf(order) : {};
  return staff.map((userId) => ({ userId, says: (body) => (several.has(String(userId)) ? [name, body].filter(Boolean).join('. ') : body) }));
}

/** A notice to everyone on the team who runs the queue. */
async function toTeam(order, { type, title, body, key, extra = {} }) {
  await Promise.all((await teamOf(order)).map(({ userId, says }) => notify({
    userId, type, title, body: says(body), icon: '🧾',
    link: `/app/businesses/${order.business_user_id}/orders/${order.id}`,
    metadata: { order_id: order.id, business_id: order.business_user_id, order_number: order.order_number, total_cents: order.total_cents,
      payment_mode: order.payment_mode, deep_link: `pantopus://business/${order.business_user_id}/orders/${order.id}`, ...extra },
    idempotencyKey: `${key}:${order.id}:${userId}`,
  })));
}

/**
 * Somebody answered the order, or it ended: "New order … Tap to accept" and its reminder say so and count as read, for
 * everyone on the team. One that was accepted by itself never asked.
 */
async function settleAsked(order, words) {
  try {
    await Promise.all((await teamOf(order)).map(({ userId, says }) => supabaseAdmin.from('Notification')
      .update({ body: says(words), is_read: true })
      .in('idempotency_key', [`order-new:${order.id}:${userId}`, `order-reminder:${order.id}:${userId}`])
      .or('body.ilike.%Tap to accept%,body.ilike.%Accept within%')));
  } catch (err) {
    logger.warn('businessCommerce.asked_unsettled', { orderId: order.id, error: err.message });
  }
}

/** "Tia is here for P-184" isn't so any more: it says so and counts as read, for everyone on the team, or somebody walks out with the order again. */
async function settleHere(order, words) {
  if (!require('./carSide').isCarSide(order)) return;
  const { error } = await supabaseAdmin.from('Notification').update({ title: `Order ${order.order_number}: ${words}`, body: null, is_read: true })
    .eq('type', 'business_order_here').eq('metadata->>order_id', order.id).like('title', '% is here for %');
  if (error) logger.warn('businessCommerce.here_unsettled', { orderId: order.id, error: error.message });
}

/** What a card and a gift card each pay of the order, in words (orderTender.partsOf). */
const partsOf = (order) => require('./orderTender').partsOf(order);

/** A notice to the buyer (an account; a guest gets none). `key`: for a notice an order can have more than one of. Answers it when this call stored it, else null. */
async function toBuyer(order, { type, title, body, key = null, notAfter = null }) {
  if (!order.customer_user_id) return null;
  return notify({
    userId: order.customer_user_id, type, title, body, icon: '🛍️',
    link: `/order/${order.id}`,
    metadata: { order_id: order.id, business_id: order.business_user_id, order_number: order.order_number, status: order.status,
      deep_link: `pantopus://order/${order.id}` },
    idempotencyKey: `${type}:${order.id}${key ? `:${key}` : ''}`, notAfter,
  });
}

// ── The steps ────────────────────────────────────────────────

/**
 * The order reached the business (a card was authorized, or a pay-at-pickup order was sent). `autoAccepted`: the
 * business accepts card orders without a tap, so the notice says it is accepted, not "tap to accept". `asksFirst`: it does, but not this one, whose
 * things were counted too long ago (stockCheck.js).
 */
async function placed(order, { autoAccepted = false, asksFirst = false } = {}) {
  const [first, business, places] = await Promise.all([customerFirstName(order), businessOf(order), pickupNames(order.business_user_id)]);
  const pickup = pickupText(order, business.timezone);
  // Which shop it is for, when the business has several.
  const at = places.get(order.location_id);
  const brought = delivery().isSent(order);
  const ships = brought && !delivery().isBrought(order);
  const said = pickup ? (autoAccepted ? `Accepted automatically. ${brought ? 'Delivery' : 'Pickup'} ${pickup}.` : `${brought ? 'Delivery' : 'Pickup'} ${pickup}. Tap to accept`)
    : ships ? (autoAccepted ? 'Accepted automatically. Pack it to ship.' : `To be shipped. Accept by ${momentWords(order.accept_deadline_at, business.timezone)}`)
    : brought && !autoAccepted ? 'To be delivered. Tap to accept'
    : autoAccepted ? 'Accepted automatically. Start preparing it.' : 'Tap to accept';
  const why = asksFirst ? ". It wasn't accepted automatically: check you still have it, because its count is old." : '';
  const body = `${at ? `${at}. ` : ''}${said}${why}`;
  await Promise.all([
    toQueue(order, 'business:order:new'),
    toTeam(order, { type: 'business_order_new', key: 'order-new', title: `New order ${order.order_number} (${shared.money(order.total_cents)}) from ${first}`,
      body, extra: pickup ? { scheduled_for_at: views.iso(order.scheduled_for_at) } : {} })
      .catch((err) => logger.warn('businessCommerce.team_notice_skipped', { orderId: order.id, error: err.message })),
  ]);
  toBuyerSockets(order, business.name);
  // A guest gets the link back to their order as soon as it is sent (an order accepted at once says so in one email).
  if (!autoAccepted) {
    const { card, gift, cardText, giftText } = partsOf(order);
    const held = card > 0 && gift > 0
      ? `Your card is authorized now for ${cardText} and charged only when ${business.name} accepts; ${giftText} of your gift card is set aside until then.`
      : gift > 0 ? `${giftText} of your gift card is set aside now and used only when ${business.name} accepts.`
        : `Your card is authorized now and charged only when ${business.name} accepts.`;
    await emailGuest(order, { subject: `Your order ${order.order_number} was sent to ${business.name}`,
      words: `Your order ${order.order_number} (${shared.money(order.total_cents)}) was sent to ${business.name}${pickup ? `, for ${brought ? 'delivery' : 'pickup'} ${pickup}` : ''}. ${held} We'll email you when they answer.` });
  }
}

/** "Sat, Jan 2, 5:30 PM" where the shop is. */
const momentWords = (at, timeZone) => new Intl.DateTimeFormat('en-US', { timeZone: timeZone || 'America/Los_Angeles', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  .format(new Date(at)).replace(' at ', ', ');

/** Two minutes on and nobody has answered: the team is told again, and the business's phone gets one text if it asked. */
async function reminder(order, { smsPhone = null } = {}) {
  const left = Math.max(1, Math.round((Date.parse(order.accept_deadline_at) - Date.now()) / 60000));
  // A delivery can have hours left: then the time is said.
  const by = left > 90 ? `by ${momentWords(order.accept_deadline_at, (await businessOf(order)).timezone)}` : `within ${left} min`;
  await toTeam(order, { type: 'business_order_reminder', key: 'order-reminder', title: `Reminder: order ${order.order_number} is waiting`, body: `Accept ${by}` })
    .catch((err) => logger.warn('businessCommerce.team_notice_skipped', { orderId: order.id, error: err.message }));
  if (smsPhone) await sendSms(smsPhone, `Pantopus order ${order.order_number} (${shared.money(order.total_cents)}) is waiting. Open Pantopus to accept ${by}.`, order.id);
}

/**
 * Preparing an accepted order for a later pickup time starts within 30 minutes: the team is told, and its open order
 * screens hear of it (the order leaves "scheduled" for what to make now). Sent once: the sweeper marks the order first.
 */
async function scheduledPrep(order) {
  const [first, business] = await Promise.all([customerFirstName(order), businessOf(order)]);
  const start = require('./pickupSlots').prepStartMs(order);
  await toTeam(order, { type: 'business_order_scheduled_prep', key: 'order-scheduled-prep',
    title: `Order ${order.order_number} for ${first}: ${delivery().isSent(order) ? 'delivery from' : 'pickup at'} ${views.clock(order.scheduled_for_at, business.timezone)}`,
    body: start > Date.now() ? `Start preparing by ${views.clock(start, business.timezone)}` : 'Time to start preparing it',
    extra: { scheduled_for_at: views.iso(order.scheduled_for_at) } })
    .catch((err) => logger.warn('businessCommerce.team_notice_skipped', { orderId: order.id, error: err.message }));
  await toQueue(order);
}

/**
 * The customer is at the car. The open order screens show it, with what to look for; the notice says only that somebody is there. Taken back and
 * said again later, it is told again.
 */
async function atTheCar(order, { first, left = false }) {
  await toQueue(order);
  if (left) await settleHere(order, 'not there yet');
  if (!first) return;
  await toTeam(order, { type: 'business_order_here', key: `order-here-${order.car_arrival?.at || ''}`, title: `${await customerFirstName(order)} is here for ${order.order_number}`,
    body: 'Waiting in the car. What to look for is on the order at pantopus.com.' });
}

/** One text through Twilio. Answers whether it was sent. Never throws, and never logs the number. */
async function sendSms(to, text, orderId) {
  const env = (key) => String(process.env[key] || '').trim();
  if (!require('./settings').smsAvailable()) return false;
  try {
    const auth = Buffer.from(`${env('TWILIO_API_KEY_SID')}:${env('TWILIO_API_KEY_SECRET')}`).toString('base64');
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(env('TWILIO_ACCOUNT_SID'))}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: to, From: env('TWILIO_ORDER_ALERT_FROM'), Body: text }).toString(),
      signal: AbortSignal.timeout(SMS_TIMEOUT_MS),
    });
    if (!res.ok) logger.warn('businessCommerce.order_text_refused', { orderId, status: res.status });
    return res.ok;
  } catch (err) {
    logger.warn('businessCommerce.order_text_failed', { orderId, error: err.name });
    return false;
  }
}

async function accepted(order) {
  const business = await businessOf(order);
  await settleAsked(order, 'Accepted.');
  await toQueue(order);
  toBuyerSockets(order, business.name);
  const pickup = pickupText(order, business.timezone);
  const brought = delivery().isSent(order);
  // When it is ready says nothing about when it comes, so no time is said that the shop didn't promise.
  const later = delivery().isBrought(order) || !brought ? "We'll tell you when it is on its way." : "We'll tell you when it ships.";
  await toBuyer(order, { type: 'order_accepted', title: `${business.name} accepted ${order.order_number}`,
    body: brought ? (pickup ? `Delivery ${pickup}` : later) : pickup ? `Pickup ${pickup}` : order.ready_by_at ? `Ready around ${views.clock(order.ready_by_at, business.timezone)}` : null });
  const ready = brought ? `${pickup ? ` They will bring it ${pickup}.` : ''} ${later}` : pickup ? ` Pick it up ${pickup}.`
    : order.ready_by_at ? ` It should be ready around ${views.clock(order.ready_by_at, business.timezone)}.` : '';
  const { card, gift, cardText, giftText } = partsOf(order);
  const charged = [card > 0 ? `Your card was charged ${cardText}` : null, gift > 0 ? `${giftText} came off your gift card` : null].filter(Boolean).join(', and ');
  await emailGuest(order, { subject: `${business.name} accepted your order ${order.order_number}`,
    words: `${business.name} accepted your order ${order.order_number} (${shared.money(order.total_cents)}).${ready} ${charged}.` });
}

/**
 * The link a guest opens their order with: /order/<their receipt token>. The token is worked out again from the order
 * (it is never stored, only its hash), and used only when it is the one this order was placed with. It goes in the
 * guest's own email and nowhere else: never a log line.
 */
async function guestOrderLink(order) {
  if (!order.guest_token_hash || !order.client_request_id) return null;
  const made = await require('../guestCheckout').receiptTokenFor('order', order.business_user_id, order.client_request_id);
  if (made.hash !== order.guest_token_hash) return null;
  const base = String(process.env.PUBLIC_WEB_URL || process.env.APP_URL || 'https://pantopus.com').trim().replace(/\/+$/, '');
  return `${base}/order/${made.token}`;
}

/**
 * One email to a guest about their order: what happened, and the link back to it. A guest has no account to notify and
 * no socket to hear on, so each step that matters to them is an email: sent, accepted, ready, and when the business
 * couldn't take it. Saving it to an account is on the order's own page, once its email is proven (guestProof.js). Never throws.
 */
async function emailGuest(order, { subject, words }) {
  if (order.customer_user_id || !order.guest_email) return;
  try {
    const guestCheckout = require('../guestCheckout');
    const link = await guestOrderLink(order).catch(() => null);
    const style = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:15px;";
    const html = [
      `<p style="${style}color:#374151;">${guestCheckout.escapeText(words)}</p>`,
      link ? `<p style="${style}"><a href="${guestCheckout.escapeText(link)}">See your order ${guestCheckout.escapeText(order.order_number)}</a></p>` : '',
    ].join('');
    const text = [words, link ? `See your order: ${link}` : null].filter(Boolean).join('\n\n');
    const sent = await require('../emailService').sendEmail({ to: order.guest_email, subject, text, html });
    if (sent?.success === false) throw new Error(sent.error || 'not sent');
  } catch (err) {
    logger.warn('businessCommerce.guest_email_skipped', { orderId: order.id, error: err.message });
  }
}

/** preparing, ready or completed. `quiet`: no notice to the buyer (a step passed through on the way to the next). */
async function moved(order, { quiet = false } = {}) {
  const business = await businessOf(order);
  await toQueue(order);
  toBuyerSockets(order, business.name);
  if (order.closed_at) await settleHere(order, order.status === 'completed' ? 'handed over' : 'closed');
  // Packed isn't news to somebody it is brought to: they hear when it leaves (deliveryStep).
  if (quiet || delivery().isSent(order)) return;
  if (order.status === 'ready') {
    // Brought out to the car (carSide.js).
    const toCar = require('./carSide').isCarSide(order);
    await toBuyer(order, { type: 'order_ready', title: `Order ${order.order_number} is ready for pickup`,
      body: `At ${business.name}${toCar ? '. They bring it out: when you’re there, open the order on pantopus.com and tap “I’m here”' : order.pickup_code_required ? '. Open the order for your pickup code' : ''}` });
    // Where to go stays on the order's page until somebody has shown they read this address.
    const where = toCar ? business.car_side_instructions && `Where to park: ${business.car_side_instructions}` : business.pickup_instructions;
    const how = where && require('../guestProof').emailProven(order) ? ` ${where}` : '';
    await emailGuest(order, { subject: `Your order ${order.order_number} is ready for pickup`,
      words: `Your order ${order.order_number} is ready for pickup at ${business.name}.${how}${toCar ? ' When you’re there, open your order and tap “I’m here”.' : ''}${order.pickup_code_required ? ' Open your order for the code to say at pickup.' : ''}` });
  } else if (order.status === 'completed') {
    await toBuyer(order, { type: 'order_completed', title: `Thanks for picking up from ${business.name}!`, body: 'How was it?' });
  }
}

const BACK = {
  nobody_there: ['Nobody was there. Message them about another time, or ask for your money back.', 'Nobody was there. Ask the shop about another time, or for your money back.'],
  wrong_address: ["They couldn't find the address. Check it on your order.", "They couldn't find the address. Open your order to check it."],
};
const NOT_BROUGHT = ['Message them about another time, or ask for your money back.', 'Ask the shop about another time, or for your money back.'];

/**
 * The step a delivery has just taken (deliverySteps.tell: once for each). The buyer hears that it left, that it was delivered, and that it couldn't
 * be: never where to, and no time nobody promised. Whoever is to bring it hears that it is theirs, or theirs no longer.
 */
async function deliveryStep(order) {
  if (!delivery().isBrought(order)) return shippingStep(order);
  const business = await businessOf(order);
  const { last: { step, actor, on }, rev, by, from, trips, how, why, state } = order.delivery;
  await toQueue(order);
  toBuyerSockets(order, business.name);
  const tell = async ({ type, title, body, email }) => {
    await toBuyer(order, { type, title, body, key: String(rev) });
    await emailGuest(order, { subject: title, words: email });
  };
  if (step === 'address') {
    // Before they accept, nobody at the shop has seen where it goes.
    if (order.status === 'placed') return;
    await toTeam(order, { type: 'business_order_address', key: `order-address:${rev}`, title: `Order ${order.order_number}: the address changed`, body: 'Open the order before you leave.' });
    return;
  }
  if (step === 'call_off') {
    if (state !== 'out') return;
    await toCarrier(order, by, on ? { type: 'business_delivery_yours', key: 'delivery-called-off', title: `Don't deliver order ${order.order_number}`, body: 'It was cancelled. Please bring it back to the shop.' }
      : { type: 'business_delivery_yours', key: 'delivery-after-all', title: `Order ${order.order_number} is to be delivered after all`, body: "Its money couldn't go back, so it wasn't cancelled." });
    return;
  }
  if (['leave', 'hand_on'].includes(step) && String(by) !== String(actor)) {
    const giver = (await shared.personNames([actor]).catch(() => new Map())).get(String(actor))?.first;
    await toCarrier(order, by, { type: 'business_delivery_yours', key: 'delivery-yours', title: `Order ${order.order_number} is yours to deliver`, body: `${giver ? `From ${giver}. ` : ''}Open it for the address.` });
  }
  if (step === 'hand_on') {
    if (from && ![String(actor), String(by)].includes(String(from))) {
      await toCarrier(order, from, { type: 'business_delivery_yours', key: 'delivery-not-yours', title: `Order ${order.order_number} went to somebody else`, body: "You don't have to deliver it any more." });
    }
  } else if (step === 'leave') {
    const again = trips > 1 ? ' again' : '';
    await tell({ type: 'order_on_its_way', title: `Order ${order.order_number} is on its way${again}`, body: `From ${business.name}`, email: `${business.name} is bringing your order ${order.order_number}. It is on its way${again}.` });
  } else if (step === 'done' && how === 'collected') {
    await toBuyer(order, { type: 'order_completed', title: `Thanks for coming to ${business.name}!`, body: 'How was it?' });
  } else if (step === 'done') {
    const door = how === 'at_door';
    await tell({ type: 'order_delivered', title: `Order ${order.order_number} was delivered`, body: door ? `${business.name} left it at the door. How was it?` : 'How was it?',
      email: door ? `${business.name} left your order ${order.order_number} at the door.` : `${business.name} delivered your order ${order.order_number}.` });
  } else if (step === 'back' && order.delivery.called_off_at) {
    // It came back because it is being called off: they hear of that when it is.
  } else if (step === 'back' && state === 'back') {
    const [body, email] = BACK[why] || NOT_BROUGHT;
    await tell({ type: 'order_not_delivered', title: `${business.name} couldn't deliver order ${order.order_number}`, body, email: `${business.name} couldn't deliver your order ${order.order_number}. ${email}` });
  } else if (step === 'back') {
    // They heard that it was on its way, and it isn't.
    await tell({ type: 'order_not_delivered', title: `Order ${order.order_number} hasn't left yet`, body: "We'll tell you when it is on its way.", email: `Your order ${order.order_number} hasn't left ${business.name} yet. We'll tell you when it is on its way.` });
  }
}

/**
 * The step a shipped order has just taken: once for each. The buyer hears that it shipped, that the shop says it was delivered, that it came back or
 * was lost, and that it is there. Never the tracking number: that is on the order, for whoever may open it.
 */
async function shippingStep(order) {
  const business = await businessOf(order);
  const { last: { step }, rev, trips, how, why } = order.delivery;
  const number = order.order_number;
  await toQueue(order);
  toBuyerSockets(order, business.name);
  const tell = async ({ type, title, body, email }) => {
    await toBuyer(order, { type, title, body, key: String(rev) });
    await emailGuest(order, { subject: title, words: email });
  };
  const ask = order.customer_user_id ? 'Message them, or ask for your money back.' : 'Ask the shop, or ask for your money back.';
  if (step === 'address') {
    if (order.status !== 'placed') await toTeam(order, { type: 'business_order_address', key: `order-address:${rev}`, title: `Order ${number}: the address changed`, body: 'Open the order before you make the label.' });
  } else if (step === 'ship') {
    const again = trips > 1 ? ' again' : '';
    const see = order.delivery.number ? ' Open your order to track it.' : '';
    await tell({ type: 'order_on_its_way', title: `Order ${number} shipped${again}`, body: `From ${business.name}.${see}`, email: `${business.name} shipped your order ${number}${again}.${see}` });
  } else if (step === 'said') {
    await tell({ type: 'order_on_its_way', title: `Did order ${number} arrive?`, body: `${business.name} says it was delivered. Open your order to say so.`,
      email: `${business.name} says your order ${number} was delivered. Did it arrive? Open your order to say so, or to get help.` });
  } else if (step === 'lost') {
    await tell({ type: 'order_not_delivered', title: `Order ${number} was lost on the way`, body: ask, email: `${business.name} says your order ${number} was lost on the way. ${ask}` });
  } else if (step === 'back' && order.delivery.called_off_at) {
    // It is being called off: they hear of that when it is.
  } else if (step === 'back' && why === 'not_sent') {
    await tell({ type: 'order_not_delivered', title: `Order ${number} hasn't shipped yet`, body: "We'll tell you when it does.", email: `Your order ${number} hasn't shipped yet. We'll tell you when it does.` });
  } else if (step === 'back') {
    const words = why === 'wrong_address' ? 'The address wasn’t right. Check it on your order.' : ask;
    await tell({ type: 'order_not_delivered', title: `Order ${number} came back to ${business.name}`, body: words, email: `Your order ${number} came back to ${business.name}. ${words}` });
  } else if (step === 'arrived') {
    // Whoever said it themselves needs no notice; what staff read is news to both.
    if (how === 'staff') await tell({ type: 'order_delivered', title: `Order ${number} was delivered`, body: 'The carrier says so. Is something wrong? Open your order.', email: `The carrier says your order ${number} was delivered. Is something wrong? Open your order.` });
    await toTeam(order, { type: 'business_order_address', key: `order-arrived:${rev}`, title: `Order ${number} arrived`, body: how === 'staff' ? 'The carrier says so.' : 'Your customer says so.' });
  }
}

/** It should have left by now. `day`: which day of being late. */
async function shippingLate(order, day) {
  await toTeam(order, { type: 'business_delivery_late', key: `shipping-late:${day}`, title: `Order ${order.order_number} should have shipped by now`, body: 'Ship it, tell your customer, or cancel it.' });
}

/** A parcel nobody has said anything of for a week: its buyer is asked, once for each time it shipped. */
async function askArrived(order) {
  const business = await businessOf(order);
  const title = `Did order ${order.order_number} arrive?`;
  const key = `ask:${order.delivery.trips || 1}`;
  const told = await toBuyer(order, { type: 'order_on_its_way', title, body: `${business.name} shipped it a week ago. Open your order to say so, or to get help.`, key });
  return told;
}

/** A notice to the one person who has an order with them, or had. */
async function toCarrier(order, userId, { type, key, title, body }) {
  const mine = (await teamOf(order)).find((one) => String(one.userId) === String(userId));
  if (!mine) return;
  await notify({ userId, type, title, body: mine.says(body), icon: '🧾', link: `/app/businesses/${order.business_user_id}/orders/${order.id}`,
    metadata: { order_id: order.id, business_id: order.business_user_id, order_number: order.order_number, deep_link: `pantopus://business/${order.business_user_id}/orders/${order.id}` },
    idempotencyKey: `${key}:${order.id}:${order.delivery?.rev || 0}:${userId}` });
}

/** It was called off while somebody has it with them: they bring it back. Never throws. */
async function calledOffOnTheWay(order) {
  if (order?.delivery?.state !== 'out') return;
  await toCarrier(order, order.delivery.by, { type: 'business_delivery_yours', key: 'delivery-called-off', title: `Don't deliver order ${order.order_number}`, body: 'It was cancelled. Please bring it back to the shop.' })
    .catch((err) => logger.warn('businessCommerce.carrier_not_told', { orderId: order.id, error: err.message }));
}

/** It was to be called off, and its money isn't on its way after all: the team decides again. */
async function notCalledOff(order) {
  await toTeam(order, { type: 'business_delivery_late', key: `delivery-not-called-off:${order.delivery.rev}`, title: `Order ${order.order_number} wasn't cancelled`, body: "Its money couldn't go back. Cancel it again, or deliver it." });
}

/** It should be there by now. `day`: which day of being late. */
async function deliveryLate(order, day) {
  const out = order.delivery?.state === 'out';
  await toTeam(order, { type: 'business_delivery_late', key: `delivery-late:${day}`, title: `Order ${order.order_number} should be delivered by now`,
    body: out ? 'It is on its way. Say how it went, or tell your customer.' : 'It hasn’t been delivered. Bring it, tell your customer, or cancel it.' });
}

/** A refund was asked for on it, or that changed (orderHelp.js): both sides' open screens read the order again. Nobody is notified from here. */
async function helpChanged(order) {
  const business = await businessOf(order);
  await toQueue(order);
  toBuyerSockets(order, business.name);
}

/** What was refunded of an order's payment changed, or came back from the bank: the same, for those screens. Never throws. */
async function refundChanged(payment) {
  try {
    const orderId = payment?.sold_type === 'catalog_order' && payment.metadata?.order_id;
    if (!orderId) return;
    const { data: order, error } = await supabaseAdmin.from('BusinessOrder').select('*').eq('id', orderId).maybeSingle();
    if (error) throw new Error(error.message);
    if (order) await helpChanged(order);
  } catch (err) {
    logger.warn('businessCommerce.refund_event_skipped', { paymentId: payment?.id, error: err.message });
  }
}

// orderPayments.settleCard's answers.
const CARD_STATE = { released: 'released', refunded: 'refunded', pending: 'pending', none: 'released' };

/**
 * The order ended without being picked up. `by`: 'business' (declined, or cancelled after accepting), 'buyer' (they
 * cancelled), 'timeout' (nobody accepted in time), 'checkout' (the buyer never finished paying: nobody is told). `settled`:
 * what is known of its money (orderPayments.settleEnded); the words promise nothing that isn't confirmed. Answers whether this call stored the notice
 * of the buyer: not when they have it already, nor for a guest.
 */
async function closed(order, { by, settled = {} }) {
  if (by === 'checkout') return false;
  const business = await businessOf(order);
  await toQueue(order);
  toBuyerSockets(order, business.name);
  await settleHere(order, 'closed');
  // What goes back where: the card, the gift card that paid part of it, the reward it used.
  // A gift card voided since it paid (its own purchase was refunded) gets nothing back, so nothing is said of it.
  const { card, gift: giftPart, cardText, giftText, reward } = partsOf(order);
  const tender = require('./orderTender');
  const gone = giftPart > 0 && await (order.accepted_at ? tender.cardVoided(order) : tender.cardEnded(order).catch(() => false));
  const gift = gone ? 0 : giftPart;
  const giftIsBack = settled.giftBack === true;
  // As the order's page says it (endedWords.js). The gift card on it can have been refunded to its buyer since: it gets nothing back then.
  // Paid by card at the counter or by its link, and given back before this (businessMoney/orderPayment.js).
  const appBack = (await require('../businessMoney/orderPayment').withPayments([order]))[0].app_payment?.state === 'back';
  const text = appBack ? endedText({ card: 'refunded' }) : endedText({ card: card > 0 ? CARD_STATE[settled.card] || 'pending' : null, gift: gone ? 'gone' : gift > 0 ? (giftIsBack ? 'back' : 'later') : null, giftText,
    reward: reward ? settled.reward || 'later' : null });
  const giftBack = giftIsBack ? `Your gift card has its ${giftText} back.` : `${giftText} is on its way back to your gift card.`;
  // Turned down or run out of time: the card was only held, unless its charge crossed the end.
  const cardBack = settled.card === 'released' ? 'Your card hold was released.' : settled.card === 'refunded' ? 'Your card had been charged, and all of it is being refunded.'
    : "We're still settling your card. Your order shows how it stands.";
  if (by === 'business' && order.status === 'declined') await settleAsked(order, 'Declined.');
  if (by === 'timeout') await settleAsked(order, 'Nobody accepted it in time.');
  if (by === 'buyer') {
    if (order.placed_at) {
      const first = await customerFirstName(order);
      await settleAsked(order, `Cancelled by ${first}.`);
      await toTeam(order, { type: 'business_order_cancelled', key: 'order-cancelled', title: `${first} cancelled order ${order.order_number}`, body: null })
        .catch(() => null);
    }
    return false;
  }
  if (by === 'timeout') {
    await toTeam(order, { type: 'business_order_expired', key: 'order-expired', title: `Order ${order.order_number} expired`,
      body: 'Nobody accepted it in time, so it was cancelled.' }).catch(() => null);
  }
  const notAfter = endNotice.notAfter(order);
  let told;
  if (order.status === 'cancelled') {
    told = await toBuyer(order, { type: 'order_cancelled', title: `${business.name} cancelled order ${order.order_number}`, body: text, notAfter });
    const refunded = [appBack ? text : null, card > 0 ? `Your payment of ${cardText} is being refunded to your card; your bank can take a few days to show it.` : null,
      gift > 0 ? `${giftText} is ${giftIsBack ? 'back on' : 'on its way back to'} your gift card.` : giftPart > 0 ? `The gift card that paid ${card > 0 ? 'the rest' : 'for it'} is no longer active, so nothing goes back to it.` : null].filter(Boolean).join(' ');
    await emailGuest(order, { subject: `${business.name} cancelled your order ${order.order_number}`,
      // "Refunded" isn't a reason, and the words about the money follow.
      words: `${business.name} cancelled your order ${order.order_number}${order.decline_reason && order.decline_reason !== 'Refunded' ? ` (${order.decline_reason})` : ''}. ${refunded}` });
  } else {
    told = await toBuyer(order, { type: order.status === 'expired' ? 'order_expired' : 'order_declined', title: `${business.name} couldn't take order ${order.order_number}`, body: text, notAfter });
    const released = [card > 0 ? (settled.card === 'released' ? 'Your card was not charged, and the hold on it has been released.' : cardBack) : null, gift > 0 ? giftBack : null]
      .filter(Boolean).join(' ');
    const why = order.status === 'expired' ? "didn't answer in time, so your order was cancelled" : `couldn't take your order ${order.order_number}${order.decline_reason ? ` (${order.decline_reason})` : ''}`;
    await emailGuest(order, { subject: `${business.name} couldn't take your order ${order.order_number}`,
      words: `${business.name} ${why}. ${released}` });
  }
  return Boolean(told);
}

/** The business put part or all of an order's money back on the gift card that paid it. `key`: the refund's own, once each. */
/** Whether the notice of that refund is stored. */
async function giftRefundStored(order, key) {
  const { data, error } = await supabaseAdmin.from('Notification').select('id').eq('idempotency_key', `payment_refunded:${order.id}:${key}`).limit(1);
  if (error) throw new Error(error.message);
  return Boolean(data?.length);
}

async function giftRefunded(order, { cents, key, more = '' }) {
  const business = await businessOf(order);
  const last4 = (await views.giftOf([order])).get(order.id)?.last4;
  const where = `on your gift card${last4 ? ` ending ${last4}` : ''}`;
  const title = `${business.name} refunded ${shared.money(cents)}`;
  await toBuyer(order, { type: 'payment_refunded', key, title, body: [`It is back ${where}.`, more].filter(Boolean).join(' ') });
  await emailGuest(order, { subject: title, words: `${business.name} refunded ${shared.money(cents)} of your order ${order.order_number}. It is back ${where}.` });
}

/** Support put a guest's mistyped address right: the link to their order goes to the new one. `order` as it is now. */
async function addressCorrected(order) {
  const business = await businessOf(order);
  await emailGuest(order, { subject: `Your order from ${business.name}`,
    words: `Pantopus support changed the email address on your order from ${business.name} to this one. Open it to confirm it's you.` });
}

module.exports = { deliveryStep, notCalledOff, calledOffOnTheWay, deliveryLate, addressCorrected, guestOrderLink, helpChanged, refundChanged, giftRefunded, giftRefundStored, init, registerSocketHandlers, roomOf, pendingCount, toQueue, placed, reminder, scheduledPrep, accepted, moved, closed, sendSms, atTheCar, teamChanged };
