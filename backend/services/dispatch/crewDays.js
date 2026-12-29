'use strict';

/**
 * Crew Days (Real-World Dispatch, Stage 2, Sub-Wave 2B): one claimed crew, one date window, two to eight homes near
 * each other asking for the same kind of work. A Crew Day is only a shared `crew_day_group_id`: every home keeps its
 * own dispatch, its own quote and its own `terms_digest`, its own card hold and its own confirm, and reads nothing of
 * the other homes.
 *
 *  - A requester starts one (one business, a window) or joins one that is forming near them (the draft says a crew is
 *    already coming; never which homes or how many).
 *  - The crew answers each home with a price (bundled or not is its choice). The quote lives on the invite: there is
 *    no Wave C quote, and the money is the dispatch rail's (payments.js).
 *  - Each home approves its own quote: the card hold for its price is authorized before it is scheduled.
 *  - Weather: the crew moves the day for the whole group; every scheduled home's dispatch becomes `changed` with a
 *    new digest, and each home approves the new day again or calls it off (its hold is released).
 *  - After the work: the crew reports each home done with proof; that home's hold is captured a day later unless it
 *    confirmed sooner or said something is wrong (the sweep).
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');
const { money } = require('../businessMoney/shared');
const trades = require('./trades');
const scope = require('./scope');
const homes = require('./homes');
const candidates = require('./candidates');
const payments = require('./payments');
const store = require('./store');
const notices = require('./notices');
const { fail, notFound, unavailable, invalidState, validation, isUuid, same } = require('./errors');

const paidRoutes = () => require('../crewDay/paidRoutes');
/** Nothing new is paid for while Crew Days take no paid commitments (crewDay/paidRoutes.js); what is booked carries on. */
const mayCommit = (cents = 0) => paidRoutes().mustBeOpen('household', { cents }).catch((err) => { throw err.status ? fail(err.status, err.code, err.message) : err; });

const MAX_HOMES = 8;
const JOIN_METERS = 483;          // 0.3 mile between a joining home and a home already in the group
const HOUR = 60 * 60 * 1000;
// A home's card is held when it approves, and a card hold lasts seven days: the day must be within five, and one
// day's work, so the hold is still there a day after the proof. (A longer horizon needs a hold made nearer the day.)
const START_WITHIN_DAYS = 5;
const MAX_WINDOW_MS = 12 * HOUR;
// After the crew moves the day each home has until a day before the new start to approve it, and never less than
// this long after the move (a weather move is often to the next morning), and never past the start.
const ANSWER_MS = 12 * HOUR;
/** A Crew Day's window, wherever one is set (a new day, a price, a moved day): not started, within five days, one day long. */
function checkDay(window, field) {
  if (!window?.start_at) throw validation(field, 'Choose the day and time.');
  if (Date.parse(window.start_at) <= Date.now()) throw validation(field, "Choose a time that hasn't started.");
  if (Date.parse(window.start_at) > Date.now() + START_WITHIN_DAYS * 24 * HOUR) throw validation(field, `Choose a day within the next ${START_WITHIN_DAYS} days.`);
  if (Date.parse(window.end_at) - Date.parse(window.start_at) > MAX_WINDOW_MS) throw validation(field, 'A crew day is one day: choose a window of 12 hours or less.');
  return window;
}

/**
 * The day of a group as it stands now: read from a home that is still part of it (never one that left), the one that
 * changed last, so a day that was moved is the moved day for everyone who reads it.
 */
function groupWindow(rows) {
  const open = rows.filter((row) => FORMING.includes(row.status));
  const pool = open.length ? open : rows;
  if (!pool.length) return null;
  return windowOfRow([...pool].sort((a, b) => Date.parse(b.updated_at || 0) - Date.parse(a.updated_at || 0))[0]);
}

/** Whether the requester took their access back (the note wiped and the window ended on purpose): a move never reopens it. */
const accessRevoked = (dispatch) => !dispatch.access_kind && Boolean(dispatch.access_expires_at) && Date.parse(dispatch.access_expires_at) <= Date.now();
const windowUnlessRevoked = (dispatch) => (accessRevoked(dispatch) ? {} : require('./quoteLink').accessWindow(dispatch));

const approveBy = (startAt, movedAt = Date.now()) => new Date(Math.min(Date.parse(startAt), Math.max(Date.parse(startAt) - 24 * HOUR, movedAt + ANSWER_MS))).toISOString();
const FORMING = ['routing', 'offers_ready', 'scheduled', 'changed'];
// A day written about a Crew Day is the day at the homes it is for (their zone is kept in each packet), never the server's.
const dayOf = (time, row) => scope.dayLabel(time, scope.zoneOf(row?.scope_packet));

const digestOf = ({ dispatchId, inviteId, totalCents, window, notes }) => crypto.createHash('sha256').update(JSON.stringify({
  v: 1, dispatch_id: String(dispatchId).toLowerCase(), invite_id: String(inviteId).toLowerCase(), quote_id: null,
  total_cents: totalCents, deposit_cents: 0, start_at: window?.start_at || null, end_at: window?.end_at || null, scope_notes: notes || null,
})).digest('hex');

/** The dispatches of a group that are still part of it (not drafts, not called off). */
async function groupRows(groupId) {
  if (!isUuid(groupId)) return [];
  const { data, error } = await supabaseAdmin.from('Dispatch').select('*').eq('crew_day_group_id', groupId).in('status', [...FORMING, 'in_motion', 'reported_done', 'needs_attention', 'confirmed', 'recorded']);
  if (error) throw unavailable();
  return data || [];
}

/** The crew of a group: the business its dispatches invited. */
async function crewOf(rows) {
  const invites = await store.invitesOf(rows.map((row) => row.id));
  return invites.find((invite) => invite.candidate_type === 'business')?.candidate_id || null;
}

const windowOfRow = (row) => scope.labelled(row.scope_packet?.preferred_window?.start_at ? row.scope_packet.preferred_window
  : row.scheduled_start_at ? { start_at: row.scheduled_start_at, end_at: row.scheduled_end_at || row.scheduled_start_at, label: null } : null, scope.zoneOf(row.scope_packet));

async function pointsOf(homeIds) {
  const { data, error } = await supabaseAdmin.from('Home').select('id, location, map_center_lat, map_center_lng').in('id', homeIds);
  if (error) throw unavailable();
  return new Map((data || []).map((row) => {
    const point = parsePostGISPoint(row.location);
    return [String(row.id).toLowerCase(), point || (row.map_center_lat != null ? { latitude: Number(row.map_center_lat), longitude: Number(row.map_center_lng) } : null)];
  }));
}

function metersBetween(a, b) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

/**
 * A Crew Day forming near this home for this kind of work that it could join: fewer than eight homes, its day not
 * started, a home of it within 0.3 miles. What a draft may say of it: the crew and the day, never the homes.
 * @returns {Promise<{ group_id, business, window, text } | null>} never throws
 */
async function openNear({ user, home, category }) {
  try {
    if (!(await paidRoutes().view('household')).open) return null;
    if (!Number.isFinite(home?.lat) || !Number.isFinite(home?.lon)) return null;
    // Only homes around this one are read (a square a little wider than the 0.3 mile a joining home may be from one
    // of the group), newest move first: the limit then cuts among homes nearby, never among every city's.
    const dLat = 0.012;
    const dLng = dLat / Math.max(0.2, Math.cos((home.lat * Math.PI) / 180));
    const { data, error } = await supabaseAdmin.from('Dispatch')
      .select('id, crew_day_group_id, home_id, origin_user_id, scope_packet, scheduled_start_at, scheduled_end_at, status, updated_at, home:Home!inner(map_center_lat, map_center_lng)')
      .eq('route_mode', 'crew_day').not('crew_day_group_id', 'is', null).in('status', FORMING)
      .eq('scope_packet->>category', category).neq('origin_user_id', user.id)
      .gte('home.map_center_lat', home.lat - dLat).lte('home.map_center_lat', home.lat + dLat)
      .gte('home.map_center_lng', home.lon - dLng).lte('home.map_center_lng', home.lon + dLng)
      .order('updated_at', { ascending: false }).limit(200);
    if (error) {
      logger.warn('dispatch.crew_day_unread', { error: error.message, code: error.code });
      return null;
    }
    if (!data?.length) return null;
    const points = await pointsOf([...new Set(data.map((row) => row.home_id).filter(Boolean))]);
    const here = { latitude: home.lat, longitude: home.lon };
    const blocked = await require('../blockService').blockedUserIds(user.id);
    const groups = new Map();
    for (const row of data) groups.set(row.crew_day_group_id, [...(groups.get(row.crew_day_group_id) || []), row]);
    for (const [groupId, nearby] of groups) {
      if (!nearby.some((row) => { const point = points.get(String(row.home_id).toLowerCase()); return point && metersBetween(here, point) <= JOIN_METERS; })) continue;
      // The whole group, for its day and its room: only the homes around this one were read above.
      const all = await groupRows(groupId);
      if (all.some((row) => same(row.home_id, home.id))) continue;
      const rows = all.filter((row) => FORMING.includes(row.status));
      const window = groupWindow(rows);
      if (!window?.start_at || Date.parse(window.start_at) <= Date.now() || all.length >= MAX_HOMES) continue;
      const crewId = await crewOf(rows);
      if (!crewId || blocked.has(crewId)) continue;
      const { data: crew } = await supabaseAdmin.from('User').select('id, name, username, profile_picture_url').eq('id', crewId).maybeSingle();
      if (!crew) continue;
      return {
        group_id: groupId,
        business: { id: crew.id, name: crew.name || crew.username, username: crew.username, avatar_url: crew.profile_picture_url || null },
        window,
        text: `A crew is already coming near you on ${dayOf(window.start_at, rows[0])}.`,
      };
    }
    return null;
  } catch (err) {
    logger.warn('dispatch.crew_day_unread', { error: err.message });
    return null;
  }
}

/**
 * Route for a Crew Day: start one (one business, a window) or join one (`groupId`). The dispatch moves to `routing`
 * with one invite, to the crew.
 * @returns {Promise<object>} the Dispatch row
 */
async function route({ user, row, businessIds, scopeEdits, preferredWindow, groupId = null }) {
  if (row.status !== 'drafting') {
    if (row.status === 'routing' && row.route_mode === 'crew_day') return row;
    throw invalidState(row.id, 'This request was already sent.');
  }
  await mayCommit();
  row = await require('./requests').plainDraft(row);
  const packet = require('./requests').editedPacket(row, scopeEdits, groupId ? undefined : preferredWindow);
  const licenseRequired = trades.licenseRequiredFor(packet.category, packet.prompt, packet.summary);
  if (!row.home_id) throw fail(403, 'VERIFIED_HOME_REQUIRED', 'Add and verify your home first, so we know where the work is.');
  const home = await homes.resolve(user.id, row.home_id);
  let businessId;
  let group = groupId;
  if (groupId) {
    const rows = await groupRows(groupId);
    const open = rows.filter((one) => FORMING.includes(one.status));
    const window = open.length ? groupWindow(open) : null;
    if (!open.length || !window?.start_at || Date.parse(window.start_at) <= Date.now()) throw fail(409, 'CREW_DAY_CLOSED', 'That crew day has already started or is over.');
    if (rows.length >= MAX_HOMES) throw fail(409, 'CREW_DAY_FULL', 'That crew day is full. You can ask the crew for another day.');
    if (open[0].scope_packet?.category !== packet.category) throw fail(422, 'CANDIDATE_NOT_ELIGIBLE', 'That crew day is for another kind of work.');
    const points = await pointsOf(open.map((one) => one.home_id).filter(Boolean));
    const here = { latitude: home.lat, longitude: home.lon };
    if (![...points.values()].some((point) => point && metersBetween(here, point) <= JOIN_METERS)) throw fail(422, 'CANDIDATE_NOT_ELIGIBLE', "That crew day isn't near enough to your home.");
    businessId = await crewOf(open);
    packet.preferred_window = window;
  } else {
    if (businessIds.length !== 1) throw validation('selected_business_ids', 'Choose the one crew to ask.');
    [businessId] = businessIds;
    checkDay(packet.preferred_window, 'preferred_window');
    group = crypto.randomUUID();
  }
  const passed = businessId ? await candidates.eligible({ userId: user.id, home, category: packet.category, licenseRequired, businessIds: [businessId], words: [packet.prompt, packet.summary] }) : [];
  if (passed.length !== 1) throw fail(422, 'CANDIDATE_NOT_ELIGIBLE', "That crew can't be asked. Choose again.");

  const start = Date.parse(packet.preferred_window.start_at);
  const expires = new Date(Math.min(Date.now() + 72 * HOUR, start)).toISOString();
  const moved = await store.transition(row.id, ['drafting'], 'routing', {
    actor: 'origin', actor_id: user.id,
    invites: [{ candidate_type: 'business', candidate_id: businessId, expires_at: new Date(start).toISOString() }],
    routing_expires_at: expires, scope_packet: packet, route_mode: 'crew_day', license_required: licenseRequired, crew_day_group_id: group,
  });
  if (groupId && !moved.replayed) {
    // Two homes joining at the same moment both saw room: count every active home in the group (same set as the
    // pre-check above), keep the first MAX_HOMES by when the crew was asked, and cancel any home past the eighth.
    const homes = await groupRows(group);
    if (homes.length > MAX_HOMES) {
      const asked = (await store.invitesOf(homes.map((one) => one.id))).filter((one) => same(one.candidate_id, businessId))
        .sort((a, b) => (Date.parse(a.sent_at) - Date.parse(b.sent_at)) || String(a.dispatch_id).localeCompare(String(b.dispatch_id)));
      if (asked.findIndex((one) => same(one.dispatch_id, row.id)) >= MAX_HOMES) {
        await store.transition(row.id, ['routing'], 'cancelled', { actor: 'origin', actor_id: user.id });
        throw fail(409, 'CREW_DAY_FULL', 'That crew day is full. You can ask the crew for another day.');
      }
    }
  }
  const invite = (await store.invitesOf([row.id])).find((one) => one.status === 'sent');
  if (invite) await notices.inviteSent(moved.dispatch, invite);
  return moved.dispatch;
}

/**
 * The crew prices one home (respond `quote` on a Crew Day invite). The quote is the invite's own: no Wave C quote.
 * @returns {Promise<{ made: boolean, dispatchId: string, inviteId: string }>}
 */
async function quote({ dispatch, invite, body }) {
  const total = Number(body.quote_cents);
  if (!Number.isInteger(total) || total < payments.MIN_CENTS || total > payments.MAX_CENTS) {
    throw validation('quote_cents', `A price can be ${money(payments.MIN_CENTS)} to ${money(payments.MAX_CENTS)}.`);
  }
  if (Number(body.deposit_cents || 0) > 0) throw validation('deposit_cents', 'A crew day is paid in one hold: leave the deposit out.');
  // The crew is paid through the dispatch rail: it must be able to be paid out before any home is asked to hold a card.
  if (!(await payments.payeeReady(invite.candidate_id))) throw fail(409, 'PAYOUTS_NOT_READY', 'Set up payouts for this business before quoting a crew day.');
  const group = windowOfRow(dispatch);
  // The same limits as the day itself: a price never names a day the card hold could not reach.
  const window = checkDay(body.proposed_window == null ? group : scope.windowFrom(body.proposed_window, 'proposed_window'), 'proposed_window');
  const notes = String(body.quote_scope_notes || '').trim().slice(0, 1000) || null;
  const terms = {
    id: invite.id, quote_cents: total, deposit_cents: 0, quote_scope_notes: notes, proposed_window: { ...window, label: window.label || null },
    terms_digest: digestOf({ dispatchId: dispatch.id, inviteId: invite.id, totalCents: total, window, notes }),
    expires_at: window.start_at,
  };
  const moved = await store.transition(dispatch.id, ['routing', 'offers_ready'], 'offers_ready', { actor: 'candidate', actor_id: invite.candidate_id, invite: terms });
  // Keep routing_expires_at in step with the quoted start_at (after transition, so SQL's ROUTING_EXPIRED check still
  // runs against the original routing window on routing -> offers_ready): dispatchSweep reads crew_day offers_ready by it.
  try {
    const { error: expErr } = await supabaseAdmin.from('Dispatch').update({ routing_expires_at: window.start_at })
      .eq('id', dispatch.id).eq('status', 'offers_ready');
    if (expErr) logger.warn('dispatch.crew_expiry_not_synced', { dispatchId: dispatch.id, error: expErr.message });
  } catch (expErr) {
    logger.warn('dispatch.crew_expiry_not_synced', { dispatchId: dispatch.id, error: expErr.message });
  }
  // A new price undid the home's approval: the card hold made for the old one is let go at once, not left on the card
  // until the home comes back.
  // (The database may have emptied the dispatch's payment ids itself at the undo, and then answers them.)
  if (moved.unapproved) await letGoDetached(moved, dispatch.id);
  if (!moved.replayed) {
    await notices.toRequester(moved.dispatch, {
      type: 'dispatch_status', title: 'A price came in', body: `${notices.what(dispatch)}: ${money(total)}. Look and approve it if it works for you.`,
      metadata: { dispatch_id: dispatch.id, status: 'offers_ready' }, idempotencyKey: `dispatch-crew-quote:${invite.id}:${terms.terms_digest.slice(0, 12)}`,
    });
  }
  return { made: true, dispatchId: dispatch.id, inviteId: invite.id };
}

/** `offers_ready → scheduled` for an approved home whose hold is authorized. Safe to repeat; never throws. */
async function finish(dispatchId) {
  try {
    let dispatch = await store.readDispatch(dispatchId);
    if (!dispatch || dispatch.route_mode !== 'crew_day' || !dispatch.accepted_fulfiller_id || !dispatch.payment_id) return dispatch;
    // Only over a card hold made for exactly the approved price and terms: an earlier hold that turns up late books nothing.
    if (!(await payments.holdCovers(dispatch))) return dispatch;
    if (dispatch.status === 'changed') {
      // A moved day approved again with a new card: the approval is finished now that the hold stands.
      const moved = await store.transition(dispatch.id, ['changed'], 'scheduled', {
        actor: 'origin', actor_id: dispatch.origin_user_id, expected_terms_digest: dispatch.terms_digest, ...windowUnlessRevoked(dispatch),
      });
      return moved.dispatch;
    }
    if (dispatch.status === 'offers_ready') {
      const moved = await store.transition(dispatch.id, ['offers_ready'], 'scheduled', {
        actor: 'system', ...(dispatch.access_expires_at ? {} : require('./quoteLink').accessWindow(dispatch)),
      });
      dispatch = moved.dispatch;
      if (!moved.replayed) {
        await notices.toTeam(dispatch.accepted_fulfiller_id, {
          type: 'dispatch_scheduled', title: 'A home is booked for your crew day', body: `${notices.what(dispatch)}${notices.where(dispatch)}. The address is on the request.`,
          link: notices.businessLink(dispatch.accepted_fulfiller_id, dispatch.id), metadata: { dispatch_id: dispatch.id, business_id: dispatch.accepted_fulfiller_id },
          idempotencyKeyPrefix: `dispatch-scheduled:${dispatch.id}`,
        });
      }
    }
    return dispatch;
  } catch (err) {
    logger.warn('dispatch.crew_day_not_finished', { dispatchId, error: err.message, code: err.code });
    return null;
  }
}

/**
 * A home approves its quote: the database binds the digest, then the card hold for that price; scheduled once the
 * hold is authorized. Or (`changed`, no invite) approves a moved day again. Safe to repeat.
 * @returns {Promise<{ dispatchId: string, pay: object|null }>}
 */
async function approve({ user, dispatch, invite, termsDigest, access = null }) {
  // Approved and booked already on exactly these terms (a second tap, or the app asking again after the card): done.
  if (['scheduled', 'in_motion', 'reported_done'].includes(dispatch.status) && dispatch.terms_digest === termsDigest) return { dispatchId: dispatch.id, pay: null };
  if (dispatch.status === 'changed') {
    if (dispatch.terms_digest !== termsDigest) throw fail(409, 'TERMS_CHANGED', 'The day changed since you looked. Check it and approve again.', { dispatchId: dispatch.id });
    // The card hold already there is kept when it outlasts the new day and the day after it (when it is captured): the
    // card isn't asked for again. One that wouldn't last is let go and made again.
    const current = dispatch.payment_id ? await payments.readPayment(dispatch.payment_id) : null;
    const needed = Date.parse(dispatch.scheduled_end_at || dispatch.scheduled_start_at) + 36 * HOUR;
    const lasts = current?.payment_status === 'authorized' && current.amount_total === dispatch.price_cents
      && current.authorization_expires_at && Date.parse(current.authorization_expires_at) > needed;
    if (!(lasts && await payments.rebind(current.id, termsDigest))) {
      const held = await payments.hold({ dispatchId: dispatch.id, role: 'price', payerId: user.id, payeeId: dispatch.accepted_fulfiller_id, amountCents: dispatch.price_cents, termsDigest });
      if (held.state !== 'authorized') return { dispatchId: dispatch.id, pay: held.sheet };
    }
    await store.transition(dispatch.id, ['changed'], 'scheduled', { actor: 'origin', actor_id: user.id, expected_terms_digest: termsDigest, ...windowUnlessRevoked(dispatch) });
    return { dispatchId: dispatch.id, pay: null };
  }
  if (!invite || invite.terms_digest !== termsDigest) throw fail(409, 'TERMS_CHANGED', 'The terms changed since you looked. Check them and approve again.', { dispatchId: dispatch.id });
  await mayCommit(invite.quote_cents);
  const approved = await require('./quoteLink').approveInDatabase(dispatch, invite, termsDigest);
  let now = approved.dispatch;
  if (access && ['routing', 'offers_ready'].includes(now.status) && (!approved.replayed || !now.access_expires_at)) {
    await supabaseAdmin.from('Dispatch').update({ ...access, ...require('./quoteLink').accessWindow(now) })
      .eq('id', now.id).eq('origin_user_id', user.id).in('status', ['routing', 'offers_ready']);
  }
  const held = await payments.hold({ dispatchId: now.id, role: 'price', payerId: user.id, payeeId: invite.candidate_id, amountCents: invite.quote_cents, termsDigest });
  if (held.state !== 'authorized') return { dispatchId: now.id, pay: held.sheet };
  now = await finish(now.id);
  return { dispatchId: dispatch.id, pay: null };
}

/** A Crew Day home's card hold changed at Stripe: an approved home whose hold is there is scheduled. Never throws. */
async function onPaymentEvent({ dispatch, event }) {
  // `finish` books only over a hold made for the terms as they stand. For a moved day that is the hold its own
  // approval asked for (or bound to the new day): the hold from before the move carries the old terms and books nothing.
  if (event === 'authorized' && ['offers_ready', 'changed'].includes(dispatch.status)) await finish(dispatch.id);
}

/** The group, for someone acting for its crew; the 404 otherwise. */
async function forCrew(user, groupId, businessId) {
  // Acting for a business: settle team permission before reading the group so a wrong role cannot probe group ids.
  const actingAs = businessId ? await require('./views').candidateIdFor(user, businessId) : null;
  const rows = await groupRows(groupId);
  const crewId = rows.length ? await crewOf(rows) : null;
  if (!crewId || (businessId && !same(actingAs, crewId))) throw notFound();
  const acting = actingAs || await require('./views').candidateIdFor(user, crewId);
  if (!same(acting, crewId)) throw notFound();
  return { rows, crewId };
}

/** GET /api/dispatch/crew-days/:groupId: the crew's own list of the homes of its day (an address only by each dispatch's own rule). */
async function read({ user, groupId, businessId = null }) {
  const { rows, crewId } = await forCrew(user, groupId, businessId);
  const [distances, invites] = await Promise.all([
    require('./serializer').distancesFor(rows.map((dispatch) => ({ dispatch, businessId: crewId }))),
    store.invitesOf(rows.map((row) => row.id)),
  ]);
  // The crew's own price for each home (its invite): read from there until the home is booked, so a home the crew
  // has priced reads as priced, with its price, and not as one still waiting for it.
  const priced = new Map(invites.filter((invite) => same(invite.candidate_id, crewId) && invite.quote_cents != null)
    .map((invite) => [String(invite.dispatch_id).toLowerCase(), invite.quote_cents]));
  const window = groupWindow(rows);
  return {
    crew_day: {
      group_id: groupId,
      window,
      category_label: rows[0]?.scope_packet?.category_label || null,
      homes: rows.map((row) => {
        const cents = row.price_cents || priced.get(String(row.id).toLowerCase()) || null;
        return {
          dispatch_id: row.id, area_label: row.area_label || null,
          status: same(row.accepted_fulfiller_id, crewId) || FORMING.includes(row.status) ? row.status : 'routing',
          price_text: cents ? money(cents) : null,
          distance_text: distances.get(`${String(row.id).toLowerCase()}|${String(crewId).toLowerCase()}`)?.text || null,
        };
      }),
    },
  };
}

/**
 * POST /api/dispatch/crew-days/:groupId/reschedule: the crew moves the day (weather). Every scheduled home's dispatch
 * becomes `changed` with the new window and a new digest, and each home is asked to approve it again.
 */
async function reschedule({ user, groupId, businessId = null, window, reason = null }) {
  const { rows, crewId } = await forCrew(user, groupId, businessId);
  const moved = checkDay(scope.windowFrom(window, 'window'), 'window');
  let changed = 0;
  for (const row of rows) {
    const invite = await store.inviteFor(row.id, crewId);
    if (!invite) continue;
    // A home that has not approved a price yet moves with the day too, so nobody joins or approves the old one.
    if (['routing', 'offers_ready'].includes(row.status)) {
      await moveOpenHome(row, invite, crewId, moved);
      continue;
    }
    if (!same(row.accepted_fulfiller_id, crewId) || !['scheduled', 'changed'].includes(row.status)) continue;
    const digest = digestOf({ dispatchId: row.id, inviteId: invite.id, totalCents: row.price_cents, window: moved, notes: invite.quote_scope_notes });
    // Asked again with the same day (a retry, or a second tap): this home is already waiting on exactly that.
    if (row.status === 'changed' && row.terms_digest === digest) {
      changed += 1;
      continue;
    }
    // How long this home has to approve the new day, written in the same move as the day itself (the sweep reads it,
    // and it is answered as `crew_day.approve_by`): the time the row held before, from when it was first sent out, is
    // never left standing beside a moved day.
    const done = await store.transition(row.id, ['scheduled', 'changed'], 'changed', {
      actor: 'fulfiller', actor_id: crewId, terms_digest: digest, scheduled_start_at: moved.start_at, scheduled_end_at: moved.end_at,
      price_cents: row.price_cents, deposit_cents: 0, scope_packet: { ...row.scope_packet, preferred_window: moved },
      routing_expires_at: approveBy(moved.start_at),
    });
    changed += 1;
    await notices.toRequester(done.dispatch, {
      type: 'dispatch_changed', title: 'New date to approve',
      body: `${notices.what(row)} moved to ${dayOf(moved.start_at, row)}${reason ? ` (${String(reason).slice(0, 80)})` : ''}. Approve the new day or call it off.`,
      idempotencyKey: `dispatch-changed:${row.id}:${digest.slice(0, 12)}`,
    });
  }
  return { ...(await read({ user, groupId, businessId })), changed };
}

/**
 * A home of a moved day that has no booking yet. Still waiting for a price: its window and the time by which the crew
 * may still price it move. Priced and not yet booked: the crew's price is put again for the new day (the same move a
 * price makes; an approval of the old day is undone by it and its card hold let go), and the home is told.
 * Never throws: a home that could not be moved is left for the crew to price again.
 */
async function moveOpenHome(row, invite, crewId, moved) {
  try {
    const packet = { ...row.scope_packet, preferred_window: moved };
    if (invite.status === 'quoted' || invite.status === 'accepted') {
      const terms = {
        id: invite.id, quote_cents: invite.quote_cents, deposit_cents: 0, quote_scope_notes: invite.quote_scope_notes || null,
        proposed_window: { ...moved, label: moved.label || null },
        terms_digest: digestOf({ dispatchId: row.id, inviteId: invite.id, totalCents: invite.quote_cents, window: moved, notes: invite.quote_scope_notes }),
        expires_at: moved.start_at,
      };
      if (invite.terms_digest === terms.terms_digest) return;
      const done = await store.transition(row.id, ['offers_ready'], 'offers_ready', {
        actor: 'candidate', actor_id: crewId, invite: terms, scope_packet: packet, routing_expires_at: moved.start_at,
      });
      if (done.unapproved) await letGoDetached(done, row.id);
      await notices.toRequester(done.dispatch, {
        type: 'dispatch_status', title: 'The crew day moved', body: `${notices.what(row)} is now ${dayOf(moved.start_at, row)}. Look at it and approve it if the new day works for you.`,
        metadata: { dispatch_id: row.id, status: 'offers_ready' }, idempotencyKey: `dispatch-crew-moved:${invite.id}:${terms.terms_digest.slice(0, 12)}`,
      });
      return;
    }
    const until = new Date(Math.min(Date.now() + 72 * HOUR, Date.parse(moved.start_at))).toISOString();
    const { error } = await supabaseAdmin.from('Dispatch').update({ scope_packet: packet, routing_expires_at: until }).eq('id', row.id).eq('status', 'routing');
    if (error) throw new Error(error.message);
    // Keep the open invite's own deadline in step with the moved day so the crew can still price this home after the old start passes.
    const { error: inviteErr } = await supabaseAdmin.from('DispatchInvite').update({ expires_at: moved.start_at })
      .eq('id', invite.id).eq('status', 'sent');
    if (inviteErr) throw new Error(inviteErr.message);
  } catch (err) {
    logger.warn('dispatch.crew_home_not_moved', { dispatchId: row.id, error: err.message, code: err.code });
  }
}

/** The card holds an undone approval left behind (the database answers their ids, or the row still names them): let go. */
async function letGoDetached(moved, dispatchId) {
  const detached = Object.values(moved.payments_detached || {}).filter(Boolean);
  try {
    for (const paymentId of detached) await payments.release(paymentId);
    if (!detached.length) await payments.dropHolds(moved.dispatch, ['offers_ready', 'routing']);
  } catch (err) {
    logger.error('dispatch.crew_hold_not_released', { dispatchId, payments: detached, error: err.message });
  }
}

/** What a home's own dispatch says of its Crew Day: the day, and that it is one. Nothing of the other homes. */
function viewFor(dispatch) {
  if (dispatch.route_mode !== 'crew_day' || !dispatch.crew_day_group_id) return null;
  const window = windowOfRow(dispatch);
  return {
    group_id: dispatch.crew_day_group_id, window, text: window?.start_at ? `Crew day on ${dayOf(window.start_at, dispatch)}` : 'Crew day',
    // A moved day waiting for this home: approve it by then, or the home's spot is let go.
    ...(dispatch.status === 'changed' && window?.start_at ? { approve_by: lapseAt(dispatch) } : {}),
  };
}

/**
 * When a home that has not approved a moved day is let go: the time kept at the move. Where that was not kept (its
 * write failed right after the move), the same rule from when the row last moved: never a day before a start that is
 * tomorrow morning, which would call the home off at the next sweep.
 */
function lapseAt(dispatch) {
  const start = dispatch.scheduled_start_at;
  // The time written with the move itself. One that lies before the row last moved is from when the request was first
  // sent out (a row moved before the two were written together): the rule is worked out from the move then.
  const kept = dispatch.routing_expires_at ? Date.parse(dispatch.routing_expires_at) : null;
  const movedAt = Date.parse(dispatch.updated_at || start);
  if (kept && kept > movedAt) return new Date(Math.min(kept, Date.parse(start))).toISOString();
  return approveBy(start, movedAt);
}

module.exports = { MAX_HOMES, openNear, route, quote, approve, finish, onPaymentEvent, read, reschedule, viewFor, digestOf, groupRows, lapseAt };
