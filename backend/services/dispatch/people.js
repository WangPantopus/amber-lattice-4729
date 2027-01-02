'use strict';

/**
 * Asking people (Real-World Dispatch, Stage 2, Sub-Wave 2B): Pool A, small free favors and lending ($0), and Pool B,
 * paid individual help. A request is privately sent to at most five people who chose to be asked ("Ways I Can Help",
 * helpers.js); the first to accept has it (`claim_first_accept_invite`, the database's, under the dispatch's lock).
 *
 * What never happens here:
 *  - a requester choosing, seeing, counting or being told about who was asked. They read one number before sending
 *    (`eligible_count`, only when it is 3 or more, capped at 10) and, once someone accepts, that person.
 *  - work a licence covers reaching a person: the category must be on the pool's fixed allow-list, the words must name
 *    no regulated work, and the category must not have come from a model (trades.js, rule C). The database refuses it too.
 *  - paid help that isn't funded: the requester's card hold is authorized before anyone is asked, and the home is
 *    unlocked for nobody until someone has accepted.
 *
 * Who is eligible is decided by the database function `dispatch_helpers_near` (opted in to the pool and the category,
 * not paused, under the month's cap, a verified resident within their own radius of the requester's home, no block
 * either way, not of the requester's household) and then checked again here person by person: an adult, still a
 * verified resident, and for paid help a verified phone, payouts ready and a rate no higher than the offer.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { money } = require('../businessMoney/shared');
const flag = require('./flag');
const trades = require('./trades');
const helpers = require('./helpers');
const payments = require('./payments');
const store = require('./store');
const notices = require('./notices');
const candidates = require('./candidates');
const scope = require('./scope');
const { fail, notFound, unavailable, validation, notAvailable, same } = require('./errors');

const MAX_ASKED = 5;
const COUNT_FLOOR = 3;
const COUNT_CAP = 10;
const READ_NEAR = 40;
// Whom to ask is chosen from as many as the database answers at once: the rate, the hours and each person's standing
// are checked after its limit, so a short read would stop at people who can't take it while others in range could.
const READ_PICK = 200;
const CHECKS_AT_ONCE = 8;
const HOUR = 60 * 60 * 1000;
const FAVOR_ROUTING_MS = 24 * HOUR;
const PAID_ROUTING_MS = 48 * HOUR;
const MIN_OFFER_CENTS = 500;
const MAX_OFFER_CENTS = 50_000;
const PAID_WINDOW_DAYS = 5;     // a card hold lasts seven days: the work must start within five
const FAVOR_WINDOW_DAYS = 14;
const POOLS = { favor: { mode: 'favor', list: trades.FAVOR_CATEGORIES }, paid: { mode: 'individual_paid', list: trades.PAID_HELP_CATEGORIES } };

const poolOfMode = (mode) => (mode === 'favor' ? 'favor' : mode === 'individual_paid' ? 'paid' : null);

/**
 * Whether a request may be put to people of this pool at all (the firewall's rule C): the category is on the pool's
 * allow-list, it came from the words or the requester (never a model), and no wording names regulated work.
 */
function poolAllows(pool, packet) {
  const spec = POOLS[pool];
  if (!spec || !spec.list.includes(packet?.category)) return false;
  if (packet.category_source === 'model') return false;
  return !trades.licenseRequiredFor(packet.category, packet.prompt, packet.summary);
}

/** The people the database says are near enough and opted in, nearest first. */
async function near({ homeId, pool, category, requesterId, limit = READ_NEAR }) {
  const { data, error } = await supabaseAdmin.rpc('dispatch_helpers_near', {
    p_home_id: homeId, p_pool: pool, p_category: category, p_requester_id: requesterId, p_limit: limit,
  });
  if (error) {
    logger.warn('dispatch.helpers_unread', { error: error.message, code: error.code });
    throw unavailable();
  }
  return data || [];
}

/**
 * The people a chained pickup is never put to (Sub-Wave 2C: a dispatch with `parent_dispatch_id` is a favor to carry
 * the parent's item): the item's owner, and anyone with a block either way with that owner. The asker's own blocks
 * are the database's (dispatch_helpers_near). A read that fails is an error, never "nobody is left out".
 * @returns {Promise<Set<string>>} lower-case user ids; empty for a dispatch with no parent
 */
async function neverAskedFor(parentDispatchId) {
  if (!parentDispatchId) return new Set();
  const { data, error } = await supabaseAdmin.from('Dispatch').select('origin_user_id').eq('id', parentDispatchId).maybeSingle();
  if (error || !data?.origin_user_id) throw unavailable();
  const out = new Set([String(data.origin_user_id).toLowerCase()]);
  for (const id of await require('../blockService').blockedUserIds(data.origin_user_id)) out.add(String(id).toLowerCase());
  return out;
}

/** Checked again, one person at a time: an adult and a verified resident; for paid help a phone and payouts. */
async function stillEligible(row, pool) {
  try {
    const stand = await helpers.standing(row.user_id);
    if (!stand.adult || !stand.verifiedHome) return false;
    return pool !== 'paid' || (await helpers.paidNeeds(row.user_id)).length === 0;
  } catch {
    return false;
  }
}

// The people near a home who may be asked, as last checked, kept for half a minute: a draft's count and its price
// range are one walk between them, and a reload of the draft is none. Whom to ask is always checked afresh (pick).
const CHECKED_MS = 30 * 1000;
const checked = new Map();
async function eligibleNear({ homeId, pool, category, requesterId }) {
  const key = [homeId, pool, category, requesterId].join('|').toLowerCase();
  const held = checked.get(key);
  if (held && Date.now() - held.at < CHECKED_MS) return held.rows;
  const found = await near({ homeId, pool, category, requesterId });
  const ok = await store.inTurns(found, CHECKS_AT_ONCE, (row) => stillEligible(row, pool));
  const rows = found.filter((row, index) => ok[index]);
  if (checked.size >= 500) checked.clear();
  checked.set(key, { at: Date.now(), rows });
  return rows;
}

/** A rate a person gave for the category is no higher than a flat offer (an hourly rate is read against one hour). */
const rateAllows = (row, offerCents) => !row.rate || !Number.isInteger(row.rate.cents) || row.rate.cents <= offerCents;

/**
 * How many people could be asked, for the draft's one number: null under the floor (nothing is said about people at
 * all), else at most the cap. The offer plays no part, so the number can't be used to probe what anyone charges.
 */
async function eligibleCount({ user, home, pool, packet, parentDispatchId = null }) {
  if (!poolAllows(pool, packet)) return null;
  if (pool === 'paid' && !(await flag.paidHelpFor(user))) return null;
  const never = await neverAskedFor(parentDispatchId);
  const rows = await eligibleNear({ homeId: home.id, pool, category: packet.category, requesterId: user.id });
  const count = Math.min(COUNT_CAP, rows.filter((row) => !never.has(String(row.user_id).toLowerCase())).length);
  return count >= COUNT_FLOOR ? count : null;
}

/** A range of what people nearby ask for this kind of help: only from five or more rates, never one person's. */
async function priceHint({ user, home, packet }) {
  // Only people who could really be asked count toward the five: the same check the router makes of each.
  const rows = (await eligibleNear({ homeId: home.id, pool: 'paid', category: packet.category, requesterId: user.id }))
    .filter((row) => Number.isInteger(row.rate?.cents));
  const rates = rows.map((row) => row.rate.cents).sort((a, b) => a - b);
  if (rates.length < 5) return null;
  const low = Math.round(rates[Math.floor(rates.length * 0.25)] / 500) * 500;
  const high = Math.round(rates[Math.floor(rates.length * 0.75)] / 500) * 500;
  return { low_cents: low, high_cents: Math.max(low, high), text: low === high ? `around ${money(low)}` : `${money(low)} to ${money(Math.max(low, high))}` };
}

// ── When a person said they can help ─────────────────────────

const ZONE = 'America/Los_Angeles';
/** The weekday (0 = Sunday) and the "HH:MM" of a time on the clock of a zone. */
const clockFormats = new Map();
function localClock(time, zone) {
  const tz = zone || ZONE;
  let parts;
  try {
    if (!clockFormats.has(tz)) clockFormats.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
    parts = clockFormats.get(tz).formatToParts(new Date(time));
  } catch (_) {
    return tz === ZONE ? { day: 0, clock: '00:00' } : localClock(time, ZONE);
  }
  const of = (type) => parts.find((part) => part.type === type)?.value;
  return { day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(of('weekday')), clock: `${of('hour')}:${of('minute')}` };
}

/**
 * The weekday and the clock of each quarter hour of a request's window that is still to come, on the home's own clock
 * (a week of them at most: after that every weekday has come round). A window with no end is its start alone; null
 * with no start. A request for "this week" is its whole week, never the midnight it begins at.
 */
function clocksOf(startAt, endAt, zone, now = Date.now()) {
  const start = Date.parse(startAt);
  const end = Date.parse(endAt);
  if (!Number.isFinite(start)) return null;
  if (!Number.isFinite(end) || end <= start) return [localClock(start, zone)];
  const from = Math.max(start, Math.min(now, end));
  const until = Math.min(end, from + 7 * 24 * HOUR);
  if (from >= until) return [localClock(Math.max(start, end - 1), zone)];
  const out = [];
  // Half-open [from, until): a window ending at 12:00 does not overlap a helper whose hours begin at 12:00.
  for (let at = from; at < until; at += 15 * 60 * 1000) out.push(localClock(at, zone));
  return out;
}

/**
 * Whether any part of a request's window (`clocks`: clocksOf) falls inside the times a person said they can help
 * ("Ways I Can Help", `availability_windows`: days of the week and hours, on the home's own clock). Someone who set
 * none can be asked any time.
 */
function availableAt(windows, clocks) {
  if (!Array.isArray(windows) || !windows.length || !clocks) return true;
  return clocks.some(({ day, clock }) => windows.some((window) => Array.isArray(window?.days) && window.days.map(Number).includes(day)
    && String(window.start_local) <= clock && clock < String(window.end_local)));
}

/** The times each of these people said they can help: `Map<user id, windows>`. Unread is "any time" for nobody: it throws. */
async function availabilityOf(userIds) {
  if (!userIds.length) return new Map();
  const { data, error } = await supabaseAdmin.from('HelperPreference').select('user_id, availability_windows').in('user_id', userIds);
  if (error) throw unavailable();
  return new Map((data || []).map((row) => [String(row.user_id).toLowerCase(), row.availability_windows]));
}

/** Up to five people to ask: fewest favors done this month first among those about as near, then nearer. */
async function pick({ dispatch, pool, offerCents = null }) {
  const packet = dispatch.scope_packet || {};
  const out = [];
  const found = await near({ homeId: dispatch.home_id, pool, category: packet.category, requesterId: dispatch.origin_user_id, limit: READ_PICK });
  // Only people whose own hours take in some part of the window (the home's clock; a person who set none: any time).
  const hours = await availabilityOf(found.map((row) => row.user_id));
  const clocks = clocksOf(dispatch.scheduled_start_at || packet.preferred_window?.start_at || null,
    dispatch.scheduled_end_at || packet.preferred_window?.end_at || null, scope.zoneOf(packet));
  // A pickup of someone's item is never put to that owner, or to anyone the owner has a block with.
  const never = await neverAskedFor(dispatch.parent_dispatch_id);
  const rows = found
    .filter((row) => !never.has(String(row.user_id).toLowerCase()))
    .filter((row) => availableAt(hours.get(String(row.user_id).toLowerCase()), clocks))
    .filter((row) => pool !== 'paid' || rateAllows(row, offerCents))
    .sort((a, b) => (candidates.distanceOf(a.distance_meters).miles - candidates.distanceOf(b.distance_meters).miles) || (a.month_count - b.month_count));
  // Checked a few at a time, in their order, until five are found.
  for (let i = 0; i < rows.length && out.length < MAX_ASKED; i += CHECKS_AT_ONCE) {
    const some = rows.slice(i, i + CHECKS_AT_ONCE);
    const ok = await Promise.all(some.map((row) => stillEligible(row, pool)));
    some.forEach((row, index) => { if (ok[index] && out.length < MAX_ASKED) out.push(row); });
  }
  return out;
}

const MAX_REFUSED_OFFERS = 3;
const today = () => new Date().toISOString().slice(0, 10);
/**
 * How many paid offers for this kind of help the requester has had refused today, over all their requests (the
 * server's own note in each packet: `offer_refusals { day, by: { <category>: n } }`). A read that fails is an error,
 * never a zero.
 */
async function refusalsToday(userId, category) {
  const { data, error } = await supabaseAdmin.from('Dispatch').select('scope_packet')
    .eq('origin_user_id', userId).eq('scope_packet->offer_refusals->>day', today()).limit(100);
  if (error) throw unavailable();
  return (data || []).reduce((sum, row) => sum + (Number(row.scope_packet?.offer_refusals?.by?.[category]) || 0), 0);
}
/** One more refused paid offer, kept on the draft it was tried on. Never throws: a count not kept refuses no less. */
async function noteRefusal(row, category) {
  try {
    const { data } = await supabaseAdmin.from('Dispatch').select('scope_packet').eq('id', row.id).eq('status', 'drafting').maybeSingle();
    if (!data) return;
    const note = data.scope_packet?.offer_refusals?.day === today() ? data.scope_packet.offer_refusals : { day: today(), by: {} };
    const by = { ...(note.by || {}), [category]: (Number(note.by?.[category]) || 0) + 1 };
    await supabaseAdmin.from('Dispatch').update({ scope_packet: { ...(data.scope_packet || {}), offer_refusals: { day: today(), by } } })
      .eq('id', row.id).eq('status', 'drafting');
  } catch (err) {
    logger.warn('dispatch.refusal_not_noted', { dispatchId: row.id, error: err.message });
  }
}

/** The one answer for "nobody can be asked", whatever the reason (too few opted in, caps, the offer under every rate). */
const nobody = (pool, dispatchId) => fail(409, 'NOBODY_AVAILABLE', pool === 'paid'
  ? "Nobody nearby can take this at that amount right now. You weren't charged. Try another amount, or ask a business."
  : 'Nobody nearby can take this right now. You can ask a business or post an ask.', { dispatchId });

// ── Telling a person they were asked ─────────────────────────

/** A person's quiet hours: their own from "Ways I Can Help" when set, else the ones their notifications use. */
async function quietUntil(row) {
  try {
    const plans = require('../plans/planNotifications');
    const quiet = await plans.quietHoursOf(row.user_id, 'America/Los_Angeles');
    const minutes = (time) => (time ? Number(String(time).slice(0, 2)) * 60 + Number(String(time).slice(3, 5)) : null);
    if (row.quiet_start && row.quiet_end) Object.assign(quiet, { start: minutes(row.quiet_start), end: minutes(row.quiet_end) });
    return plans.inQuietHours(quiet) ? plans.nextQuietEnd(quiet) : null;
  } catch {
    return null;
  }
}

/** The notice of an invite: in the app now; its push now, or when the person's quiet hours end (jobs: releaseHeld). */
async function tellInvited(dispatch, invite, row, pool) {
  try {
    const notifications = require('../notificationService');
    const heldPushes = require('../heldPushes');
    const until = await quietUntil(row);
    // What they would get, not what is paid for it: the fee comes off before.
    const priced = pool === 'paid' && dispatch.price_cents ? await payments.priceFor({ amountCents: dispatch.price_cents, payeeId: invite.candidate_id }).catch(() => null) : null;
    const offer = priced ? `. You’d get ${money(priced.payee_gets_cents)} of the ${money(dispatch.price_cents)}` : pool === 'paid' && dispatch.price_cents ? ` for ${money(dispatch.price_cents)}` : '';
    const when = scope.whenLabel(dispatch.scheduled_start_at, dispatch.scheduled_end_at, scope.zoneOf(dispatch.scope_packet));
    const made = await notifications.createNotification({
      userId: invite.candidate_id, type: 'dispatch_invite', icon: '🤝', context: 'personal',
      title: pool === 'paid' ? 'Paid help request' : 'Can you help?',
      body: `${notices.what(dispatch)}${notices.where(dispatch)}${when ? `, ${when}` : ''}${offer}. Say yes or pass: either is fine.`,
      link: notices.requesterLink(dispatch.id),
      metadata: { dispatch_id: dispatch.id, invite_id: invite.id, push_deferred_until: (until || new Date()).toISOString() },
      idempotencyKey: `dispatch-invite:${invite.id}`, sendPush: false,
    });
    if (!made || until) return;
    if (await heldPushes.claim(made, { push_sent_at: new Date().toISOString() })) await notifications.pushStoredNotification(made);
  } catch (err) {
    logger.warn('dispatch.person_invite_notice_skipped', { inviteId: invite.id, error: err.message });
  }
}

/** The pushes of invites held through quiet hours that are due now (jobs/index.js, every five minutes). */
async function releaseHeld() {
  const notifications = require('../notificationService');
  return require('../heldPushes').releaseHeldPushes({
    types: ['dispatch_invite'], send: (row) => notifications.pushStoredNotification(row),
    // No longer news once the invite is answered or closed.
    isDropped: async (row) => {
      const invite = row.metadata?.invite_id ? await store.readInvite(row.metadata.invite_id) : null;
      return !invite || invite.status !== 'sent';
    },
  });
}

// ── The requester sends it ───────────────────────────────────

const digestOf = (dispatch, offerCents, window) => require('crypto').createHash('sha256').update(JSON.stringify({
  v: 1, dispatch_id: String(dispatch.id).toLowerCase(), total_cents: offerCents, deposit_cents: 0,
  start_at: window?.start_at || null, end_at: window?.end_at || null,
})).digest('hex');

/**
 * POST /api/dispatch/:id/route for the two person pools. `row` is the requester's own drafting dispatch; `packet` and
 * `window` what it will be sent with. A favor is sent at once. Paid help needs its card hold first: the first call
 * answers the sheet (`pay`), and the same call again, once the hold is authorized, sends it.
 * @returns {Promise<{ row: object, pay: object|null }>}
 */
async function route({ user, row, routeMode, packet, window, offerCents = null }) {
  const pool = poolOfMode(routeMode);
  if (!pool) throw notAvailable();
  if (pool === 'paid' && !(await flag.paidHelpFor(user))) throw notAvailable("Paid help isn't available yet.");
  if (!poolAllows(pool, packet)) {
    throw fail(422, trades.licenseRequiredFor(packet.category, packet.prompt, packet.summary) ? 'LICENSE_REQUIRED' : 'CATEGORY_NOT_ALLOWED',
      'This kind of work goes to a business. Ask businesses for it instead.');
  }
  const days = pool === 'paid' ? PAID_WINDOW_DAYS : FAVOR_WINDOW_DAYS;
  if (!window?.start_at || Date.parse(window.start_at) > Date.now() + days * 24 * HOUR) {
    throw validation('preferred_window', `Choose a day and a time within the next ${days} days.`);
  }
  const offer = pool === 'paid' ? Number(offerCents) : 0;
  if (pool === 'paid' && (!Number.isInteger(offer) || offer < MIN_OFFER_CENTS || offer > MAX_OFFER_CENTS)) {
    throw validation('offer_cents', `Offer ${money(MIN_OFFER_CENTS)} to ${money(MAX_OFFER_CENTS)}.`);
  }

  // Under the floor nobody is asked at all, and the answer is the same whether nobody, one or two people opted in: a
  // request can't be used to find out that the one person living near has opted in. For paid help it is asked before
  // any card is held, with the offer too (nobody whose rate it meets is the same answer).
  // After three refused paid offers on one draft in a day the answer is the same whatever the amount (BRIEF, 17:43):
  // nobody's lowest rate can be read off by trying. The count is the server's own note on the draft: no client writes
  // or reads it.
  // Counted over all of the requester's drafts for this kind of help today, so a fresh draft buys no more tries.
  const refused = pool === 'paid' ? await refusalsToday(user.id, packet.category) : 0;
  if (refused >= MAX_REFUSED_OFFERS) throw nobody(pool, row.id);
  const enough = await eligibleCount({ user, home: { id: row.home_id }, pool, packet, parentDispatchId: row.parent_dispatch_id });
  const takers = enough == null ? [] : await pick({
    dispatch: { ...row, scope_packet: packet, scheduled_start_at: window.start_at, scheduled_end_at: window.end_at }, pool, offerCents: offer,
  });
  if (!takers.length) {
    // A card hold an earlier try of this draft made is let go: "you weren't charged" is true.
    await payments.dropDraftHolds(row);
    if (pool === 'paid') await noteRefusal(row, packet.category);
    throw nobody(pool, row.id);
  }
  // A favor costs nothing: a hold this draft made when it was going to be paid help is let go and forgotten.
  if (pool !== 'paid') row = await payments.dropDraftHolds(row);

  // What will be sent is saved while still a draft (the database lets a draft's scope, price, mode and window be written).
  const digest = pool === 'paid' ? digestOf(row, offer, window) : null;
  const { data: saved, error } = await supabaseAdmin.from('Dispatch').update({
    scope_packet: packet, route_mode: POOLS[pool].mode, license_required: false, price_cents: offer, terms_digest: digest,
    scheduled_start_at: window.start_at, scheduled_end_at: window.end_at, rebook_source_business_id: null,
  }).eq('id', row.id).eq('origin_user_id', user.id).eq('status', 'drafting').select('*');
  if (error) throw unavailable();
  if (!saved?.length) {
    // Sent in the meantime (the same press twice, or its card hold went through and sent it): answered as it stands.
    const now = await store.readDispatch(row.id);
    if (now?.status === 'routing' && now.route_mode === POOLS[pool].mode && (pool !== 'paid' || now.terms_digest === digest)) return { row: now, pay: null };
    throw unavailable();
  }
  let dispatch = saved[0];

  if (pool === 'paid') {
    const held = await payments.hold({ dispatchId: dispatch.id, role: 'price', payerId: user.id, payeeId: null, amountCents: offer, termsDigest: digest });
    if (held.state !== 'authorized') return { row: await store.readDispatch(dispatch.id), pay: held.sheet };
    dispatch = await store.readDispatch(dispatch.id);
  }
  return { row: await send(dispatch, pool), pay: null };
}

/** Invites up to five people and moves the dispatch to `routing`; with nobody to ask it is unfilled at once. */
async function send(dispatch, pool) {
  const offer = pool === 'paid' ? dispatch.price_cents : null;
  // Paid help goes out only over a card hold made for exactly this offer and these terms: a hold for an earlier
  // amount that turns up late never sends a request it doesn't cover.
  if (pool === 'paid' && !(await payments.holdCovers(dispatch))) throw fail(409, 'PAYMENT_NOT_AUTHORIZED', "The card hold for this isn't there yet.", { dispatchId: dispatch.id });
  const chosen = await pick({ dispatch, pool, offerCents: offer });
  // How long people have to answer: until the window ends (never its start: a window for "this week" starts at a
  // midnight that has passed), a day at most for a favor and two for paid help, and never less than an hour.
  const end = Date.parse(dispatch.scheduled_end_at) || Date.parse(dispatch.scheduled_start_at) || 0;
  const until = new Date(Math.min(Date.now() + (pool === 'paid' ? PAID_ROUTING_MS : FAVOR_ROUTING_MS), Math.max(end, Date.now() + HOUR))).toISOString();
  if (!chosen.length) {
    // Nobody can be asked after all (they paused, hit a cap, or the offer is under every rate): never an empty wait.
    const held = dispatch.payment_id || null;
    await payments.dropDraftHolds(dispatch);
    // The card had already gone through (this runs from the payment's own event too, with nobody waiting on an
    // answer): the requester is told, once, that nobody was asked and the hold was let go.
    if (pool === 'paid' && held) {
      await notices.toRequester(dispatch, {
        type: 'dispatch_status', title: 'Nobody could take this right now',
        body: "Nobody nearby can take this at that amount right now, so nobody was asked. The hold on your card was released. You can try another amount, or ask a business.",
        metadata: { dispatch_id: dispatch.id, status: 'drafting' }, idempotencyKey: `dispatch-nobody:${dispatch.id}:${held}`,
      }).catch((err) => logger.warn('dispatch.nobody_notice_skipped', { dispatchId: dispatch.id, error: err.message }));
    }
    throw nobody(pool, dispatch.id);
  }
  const moved = await store.transition(dispatch.id, ['drafting'], 'routing', {
    actor: 'origin', actor_id: dispatch.origin_user_id, routing_expires_at: until,
    invites: chosen.map((row) => ({ candidate_type: 'person', candidate_id: row.user_id, expires_at: until })),
  });
  const invites = (await store.invitesOf([dispatch.id])).filter((invite) => invite.status === 'sent');
  const byUser = new Map(chosen.map((row) => [String(row.user_id).toLowerCase(), row]));
  await Promise.all(invites.map((invite) => tellInvited(moved.dispatch, invite, byUser.get(String(invite.candidate_id).toLowerCase()) || { user_id: invite.candidate_id }, pool)));
  return moved.dispatch;
}

/**
 * A dispatch payment changed at Stripe. A paid-help draft whose hold was just authorized (the app closed after the
 * card went through) is sent now. Never throws.
 */
async function onPaymentEvent({ dispatch, payment, event }) {
  try {
    if (event !== 'authorized' || dispatch.status !== 'drafting' || dispatch.route_mode !== 'individual_paid' || !same(dispatch.payment_id, payment.id)) return;
    await send(dispatch, 'paid');
  } catch (err) {
    logger.warn('dispatch.paid_route_not_finished', { dispatchId: dispatch.id, error: err.message, code: err.code });
  }
}

// ── A person answers ─────────────────────────────────────────

const firstNameOf = (user) => {
  const parts = String(user?.name || user?.username || 'Someone').trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0];
};

/**
 * POST /api/dispatch/invites/:inviteId/respond { action: 'accept' }. The first accept wins, under the dispatch's lock;
 * the helper's month count goes up by one; for paid help they become the hold's payee in the same step.
 * @returns {Promise<{ dispatchId: string }>}
 */
async function accept({ user, inviteId }) {
  const invite = await store.readInvite(inviteId);
  if (!invite || invite.status === 'declined' || invite.candidate_type !== 'person' || !same(invite.candidate_id, user.id)) throw notFound();
  const dispatch = await store.readDispatch(invite.dispatch_id);
  if (!dispatch) throw notFound();
  const pool = poolOfMode(dispatch.route_mode);
  if (!pool) throw notAvailable();
  // The firewall and the person's own standing once more, at the moment they say yes.
  if (!poolAllows(pool, dispatch.scope_packet)) throw fail(422, 'LICENSE_REQUIRED', 'This kind of work goes to a business.');
  if (!(await stillEligible({ user_id: user.id }, pool))) {
    throw fail(409, 'INVITE_CLOSED', pool === 'paid' ? 'Check your phone and payouts are set up, then try again.' : "You can't take this one right now.");
  }
  if (pool === 'paid' && !(await flag.paidHelpFor(user))) throw notAvailable();
  // Paid help is taken only over a card hold that stands for exactly what is offered.
  if (pool === 'paid' && !(await payments.holdCovers(dispatch))) throw fail(409, 'INVITE_CLOSED', 'This request is no longer open.');

  const { data, error } = await supabaseAdmin.rpc('claim_first_accept_invite', { p_dispatch_id: dispatch.id, p_invite_id: invite.id, p_candidate_id: user.id });
  if (error) {
    logger.error('dispatch.claim_failed', { dispatchId: dispatch.id, error: error.message, code: error.code });
    throw unavailable();
  }
  if (!data?.ok) {
    if (data?.error === 'ALREADY_CLAIMED') throw fail(409, 'INVITE_CLOSED', 'Someone else already took this one. Thank you.');
    if (data?.error === 'BLOCKED') throw fail(409, 'INVITE_CLOSED', 'This request is no longer open.');
    if (data?.error === 'MONTHLY_CAP_REACHED') throw fail(409, 'MONTHLY_CAP_REACHED', "You've reached the number you set for this month.");
    if (['HELPER_NOT_OPTED_IN', 'HELPER_PAUSED'].includes(data?.error)) throw fail(409, 'INVITE_CLOSED', 'Turn this kind of help back on in "Ways I Can Help" to take it.');
    throw store.refusalOf(data, dispatch.id);
  }
  await afterAccepted(data.dispatch, user, pool, { replayed: Boolean(data.replayed) });
  return { dispatchId: dispatch.id };
}

/** What follows an accept: the payee, the access window, the conversation, and who hears. Safe to run again; never throws. */
async function afterAccepted(dispatch, helper, pool, { replayed = false } = {}) {
  // Naming the payee has its own try: a hiccup there (it is finished at capture, or by the next accept call) never
  // keeps the address window or the requester's notice from being written.
  if (pool === 'paid' && dispatch.payment_id) {
    await payments.assignPayee(dispatch.payment_id, helper.id)
      .catch((err) => logger.warn('dispatch.payee_not_named_yet', { dispatchId: dispatch.id, error: err.message }));
  }
  try {
    if (!dispatch.access_expires_at) {
      await supabaseAdmin.from('Dispatch').update(require('./quoteLink').accessWindow(dispatch)).eq('id', dispatch.id).in('status', ['scheduled', 'in_motion']);
    }
    if (replayed) return;
    const { data: person } = await supabaseAdmin.from('User').select('name, username').eq('id', helper.id).maybeSingle();
    await notices.toRequester(dispatch, {
      type: 'dispatch_scheduled', title: `${firstNameOf(person)} can help`,
      body: `${notices.what(dispatch)}: you can message them and say how to get in.`, idempotencyKey: `dispatch-accepted:${dispatch.id}`,
    });
    const others = (await store.invitesOf([dispatch.id])).filter((invite) => invite.status === 'released');
    await Promise.all(others.map((invite) => require('../notificationService').createNotification({
      userId: invite.candidate_id, type: 'dispatch_released', icon: '🤝', context: 'personal', title: 'Someone else is helping with this one',
      body: 'Thank you for being there. Nothing else is needed.', link: `/app/dispatch/${dispatch.id}`, metadata: { dispatch_id: dispatch.id },
      idempotencyKey: `dispatch-released:${invite.id}`, sendPush: false,
    }).catch(() => null)));
  } catch (err) {
    logger.warn('dispatch.after_accept_skipped', { dispatchId: dispatch.id, error: err.message });
  }
}

/** The direct conversation of a requester and the person helping them (made when first asked for). Null when it can't be. */
async function roomOf(dispatch) {
  if (dispatch.accepted_fulfiller_type !== 'person' || !dispatch.accepted_fulfiller_id) return null;
  const { data, error } = await supabaseAdmin.rpc('get_or_create_direct_chat', { p_user_id_1: dispatch.origin_user_id, p_user_id_2: dispatch.accepted_fulfiller_id });
  return error ? null : data || null;
}

module.exports = {
  POOLS, COUNT_FLOOR, COUNT_CAP, MAX_ASKED, MIN_OFFER_CENTS, MAX_OFFER_CENTS,
  poolOfMode, poolAllows, eligibleCount, priceHint, route, send, accept, afterAccepted, onPaymentEvent, releaseHeld, roomOf, firstNameOf,
  isAdult: (userId) => helpers.isAdult(userId),
  ageKnown: (userId) => helpers.ageKnown(userId),
};
