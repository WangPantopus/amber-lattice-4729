'use strict';

/**
 * Reading a dispatch (Real-World Dispatch, Stage 2): who the caller is to it, and the view that role gets from the
 * serializer. Every read of a dispatch or an invite by a route, a tool or "Needs you" comes through here.
 *
 * A caller is the requester (the dispatch is theirs), or acts for a candidate: a business they may handle quotes for
 * (`business_id`, checked with quotes.manage), or themself. A candidate with no invite, or whose invite was declined,
 * gets the same 404 as a stranger: an id says nothing to someone it is not for.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { actingForBusiness } = require('../businessActing');
const store = require('./store');
const serializer = require('./serializer');
const { fail, notFound, unavailable, isUuid, same } = require('./errors');

/** Where either side writes to the Pantopus team about a dispatch that needs attention; nothing in it but the id's start. */
const supportUrlFor = (dispatch) => (dispatch.status !== 'needs_attention' ? null
  : `mailto:${process.env.SUPPORT_EMAIL || 'support@pantopus.com'}?subject=${encodeURIComponent(`Help with request ${String(dispatch.id).slice(0, 8)}`)}`);

/**
 * Who the caller acts as when they are not the requester: the business named (they must be on its team with
 * `permission`), or themself. Throws the team's own refusal for a business they may not act for.
 * @returns {Promise<string>} the candidate's User id
 */
async function candidateIdFor(user, businessId, permission = 'quotes.manage') {
  if (!businessId || same(businessId, user.id)) return user.id;
  if (!isUuid(businessId)) throw notFound();
  const acting = await actingForBusiness({ businessUserId: businessId, actorUserId: user.id, permission });
  if (acting.ok) return acting.business.id;
  if (acting.code === 'not_allowed') throw fail(403, 'not_allowed', acting.error);
  if (acting.code === 'business_check_unavailable') throw unavailable();
  throw notFound();
}

/**
 * A dispatch brought into step with Wave C and the clock before anyone reads it (quoteLink.reconcile), and a confirmed
 * one recorded for the business (lifecycle.record). Never throws: unread, the row is answered as it is.
 */
async function upToDate(row) {
  const now = await require('./quoteLink').reconcile(row);
  // A confirmed job: a payout still held from "Something's wrong" is released, and the business contact is recorded.
  if (['confirmed', 'recorded'].includes(now.status)) await require('./lifecycle').releaseAfterConfirm(now);
  if (now.status !== 'confirmed') return now;
  await require('./lifecycle').tellUnrecorded(now);
  return require('./lifecycle').record(now);
}

/** The dispatch as its requester reads it. `invites`: every invite of it. */
async function requesterView(dispatch, user, invites = null) {
  const all = invites || await store.invitesOf([dispatch.id]);
  const context = await serializer.load([dispatch], { role: 'requester', userId: user.id }, all);
  await serializer.loadLicences(context, all, [dispatch]);
  return serializer.forRequester(dispatch, all, context, { supportUrl: supportUrlFor(dispatch), withNote: true, ...(await railOf(dispatch, user.id)) });
}

/**
 * What a dispatch on the dispatch rail adds to a view: its payments as this viewer may read them, and (a person helping)
 * their conversation. A view goes without what can't be read, unless the caller must know (`orThrow`).
 */
async function railOf(dispatch, viewerId, { orThrow = false } = {}) {
  const out = {};
  try {
    if (!dispatch.linked_quote_id && (dispatch.payment_id || dispatch.deposit_payment_id)) {
      const payment = await require('./payments').viewFor(dispatch, viewerId);
      if (payment.length) out.payment = payment;
    }
    if (dispatch.accepted_fulfiller_type === 'person') out.roomId = await require('./people').roomOf(dispatch);
  } catch (err) {
    if (orThrow) throw err;
  }
  return out;
}

/** What a person asked for a favor or paid help reads of the offer (their part of a paid one, priced for them). */
async function offerFor(dispatch, invite) {
  if (invite.candidate_type !== 'person') return null;
  const priced = dispatch.route_mode === 'individual_paid' && dispatch.price_cents
    ? await require('./payments').priceFor({ role: 'price', amountCents: dispatch.price_cents, payeeId: invite.candidate_id }).catch(() => null) : null;
  return serializer.offerOf(dispatch, priced);
}

/** The dispatch as a candidate with this invite reads it; null for a declined invite (no view). */
async function candidateView(dispatch, invite, user) {
  if (!invite || invite.status === 'declined') return null;
  const businessId = invite.candidate_id;
  const state = serializer.inviteState(invite);
  if (state === 'released' || state === 'expired') return serializer.forReleased(dispatch, invite);
  const fulfiller = invite.status === 'accepted' && same(dispatch.accepted_fulfiller_id, businessId);
  // An open invite on a dispatch that has moved on without it (cancelled, or gone to someone else) is closed too.
  if (!fulfiller && !store.OPEN_FOR_QUOTES.includes(dispatch.status)) return serializer.forReleased(dispatch, invite);
  const [context, distances] = await Promise.all([
    serializer.load([dispatch], { role: 'business', userId: user.id, businessId }, [invite]),
    serializer.distancesFor([{ dispatch, businessId }]),
  ]);
  const distance = distances.get(`${String(dispatch.id).toLowerCase()}|${String(businessId).toLowerCase()}`) || null;
  if (!fulfiller) return serializer.forInvited(dispatch, invite, context, { distance, offer: await offerFor(dispatch, invite) });
  // The payee reads their own part of a payment: for a business that is the business, whoever of its team is asking.
  const rail = await railOf(dispatch, businessId);
  return serializer.forFulfiller(dispatch, invite, context, {
    distance, supportUrl: supportUrlFor(dispatch), roomId: rail.roomId || await roomOf(dispatch), payment: rail.payment || null,
    moneyGone: !(await require('./payments').moneyStands(dispatch)),
  });
}

/** The conversation of the dispatch's accepted quote (the business is in it already). */
async function roomOf(dispatch) {
  if (!dispatch.linked_quote_id) return null;
  const { data, error } = await supabaseAdmin.from('BusinessQuote').select('room_id').eq('id', dispatch.linked_quote_id).maybeSingle();
  return error ? null : data?.room_id || null;
}

/** Whether a dispatch belongs to the goods module: an offer of an item, or a want that names what is wanted. */
function isGoodsRow(row) {
  if (row?.dispatch_kind !== 'item') return false;
  const packet = row.scope_packet || {};
  return packet.side === 'offer' || (packet.side === 'want' && Boolean(packet.item_want));
}

/**
 * Whether this person is part of a goods dispatch (its owner, the one it went to, or someone with an offer on it).
 * The generic write routes ask before they do anything: such a dispatch is written through the goods routes only.
 */
async function isGoodsParty({ user, dispatchId }) {
  const row = await store.readDispatch(dispatchId);
  if (!row || !isGoodsRow(row)) return false;
  if (same(row.origin_user_id, user.id) || same(row.accepted_fulfiller_id, user.id)) return true;
  // Someone who passed on it is not part of it (they get the 404 a stranger gets).
  const invite = await store.inviteFor(row.id, user.id);
  return Boolean(invite) && invite.status !== 'declined';
}

/** The goods module of Sub-Wave 2C, once it is merged. */
function goodsModule() {
  try { return require('./goods'); } catch { return null; }
}

/**
 * GET /api/dispatch/:id. The requester's view of their own dispatch, or the caller's candidate's view of it.
 * @returns {Promise<{ dispatch: object, role: 'requester'|'candidate', row: object }>}
 */
async function readForRole({ user, dispatchId, businessId = null }) {
  // Acting for a business: whether they may is settled before the dispatch is looked up, so its answer never says
  // whether an id exists to someone who may not act for that business.
  const actingAs = businessId ? await candidateIdFor(user, businessId) : null;
  let row = await store.readDispatch(dispatchId);
  if (!row) throw notFound();
  // An item between two people (Sub-Wave 2C) has its own, narrower views: that module answers for it, and a stranger
  // gets the same 404 from it.
  const goods = isGoodsRow(row) ? goodsModule() : null;
  if (goods?.readForRole) return goods.readForRole({ user, row });
  // Who is asking, before anything is brought up to date: an id in a stranger's hands causes nothing at all.
  if (same(row.origin_user_id, user.id) && !businessId) {
    row = await upToDate(row);
    return { dispatch: await requesterView(row, user), role: 'requester', row };
  }
  const candidateId = actingAs || await candidateIdFor(user, businessId);
  const asked = await store.inviteFor(row.id, candidateId);
  if (!asked || asked.status === 'declined') throw notFound();
  row = await upToDate(row);
  const view = await candidateView(row, await store.inviteFor(row.id, candidateId), user);
  if (!view) throw notFound();
  return { dispatch: view, role: 'candidate', row };
}

/**
 * GET /api/dispatch/mine. The requester's dispatches (never a draft), newest first. `orThrow`: fails when a payment of one
 * can't be read, instead of listing it as if nothing were to pay.
 */
async function listMine({ user, status = 'active', cursor = null, limit = 20, orThrow = false }) {
  if (!['active', 'closed'].includes(status)) throw fail(400, 'VALIDATION', 'Choose active or closed.', { field: 'status' });
  const statuses = status === 'closed' ? store.CLOSED : store.ACTIVE;
  const { rows, next_cursor: next } = await store.page('Dispatch', 'created_at',
    (query) => query.eq('origin_user_id', user.id).eq('dispatch_kind', 'service').in('status', statuses), { cursor, limit });
  if (!rows.length) return { dispatches: [], next_cursor: null };
  // Each one as it stands now; one that just closed stays on this page (the next read lists it under closed).
  // Only a request that can still move is brought into step with Wave C and the clock, a few at a time. A confirmed
  // job's held payout and its customer record are the single read's (upToDate), never a list's.
  const fresh = await store.inTurns(rows, 5, (row) => (store.ACTIVE.includes(row.status) ? require('./quoteLink').reconcile(row) : row));
  fresh.forEach((row, index) => { rows[index] = row; });
  const invites = await store.invitesOf(rows.map((row) => row.id));
  const context = await serializer.load(rows, { role: 'requester', userId: user.id }, invites);
  await serializer.loadLicences(context, invites, rows);
  const of = (row) => invites.filter((invite) => same(invite.dispatch_id, row.id));
  const rails = await Promise.all(rows.map((row) => railOf(row, user.id, { orThrow })));
  return { dispatches: rows.map((row, index) => serializer.forRequester(row, of(row), context, { supportUrl: supportUrlFor(row), ...rails[index] })), next_cursor: next };
}

/** GET /api/dispatch/invites/mine. The candidate's open invites (sent, quoted), newest first: a business's Quotes tab. */
async function listInvites({ user, businessId = null, cursor = null, limit = 20 }) {
  const candidateId = await candidateIdFor(user, businessId);
  const now = new Date().toISOString();
  const { rows, next_cursor: next } = await store.page('DispatchInvite', 'sent_at',
    (query) => query.eq('candidate_id', candidateId).in('status', ['sent', 'quoted']).or(`expires_at.is.null,expires_at.gt."${now}"`), { cursor, limit });
  if (!rows.length) return { invites: [], next_cursor: next };
  const { data, error } = await supabaseAdmin.from('Dispatch').select('*').in('id', [...new Set(rows.map((row) => row.dispatch_id))]);
  if (error) throw unavailable();
  const dispatches = new Map((data || []).map((row) => [String(row.id).toLowerCase(), row]));
  // Only invites whose dispatch is still open for quotes and has not gone to someone. Items list on their own page.
  const open = rows.map((invite) => ({ invite, dispatch: dispatches.get(String(invite.dispatch_id).toLowerCase()) }))
    .filter(({ dispatch }) => dispatch && dispatch.dispatch_kind === 'service' && store.OPEN_FOR_QUOTES.includes(dispatch.status) && !dispatch.accepted_fulfiller_id);
  const distances = await serializer.distancesFor(open.map(({ dispatch }) => ({ dispatch, businessId: candidateId })));
  return {
    invites: await Promise.all(open.map(async ({ invite, dispatch }) => serializer.inviteCard(dispatch, invite, {
      distance: distances.get(`${String(dispatch.id).toLowerCase()}|${String(candidateId).toLowerCase()}`) || null,
      offer: await offerFor(dispatch, invite),
      // How many homes of a Crew Day this crew holds an invite for: its own invites, counted for itself.
      homeCount: dispatch.crew_day_group_id ? open.filter((one) => one.dispatch.crew_day_group_id === dispatch.crew_day_group_id).length : null,
    }))),
    next_cursor: next,
  };
}

/** GET /api/dispatch/jobs/mine. The dispatches this candidate was chosen for, newest first. */
async function listJobs({ user, businessId = null, status = 'active', cursor = null, limit = 20 }) {
  if (!['active', 'closed'].includes(status)) throw fail(400, 'VALIDATION', 'Choose active or closed.', { field: 'status' });
  const candidateId = await candidateIdFor(user, businessId);
  const statuses = status === 'closed' ? store.CLOSED : store.WORKING;
  const { rows, next_cursor: next } = await store.page('Dispatch', 'updated_at',
    (query) => query.eq('accepted_fulfiller_id', candidateId).eq('dispatch_kind', 'service').in('status', statuses), { cursor, limit });
  if (!rows.length) return { dispatches: [], next_cursor: null };
  const invites = (await store.invitesOf(rows.map((row) => row.id))).filter((invite) => same(invite.candidate_id, candidateId) && invite.status === 'accepted');
  const pairs = rows.map((row) => ({ row, invite: invites.find((invite) => same(invite.dispatch_id, row.id)) })).filter((pair) => pair.invite);
  const [context, distances] = await Promise.all([
    serializer.load(pairs.map((pair) => pair.row), { role: 'business', userId: user.id, businessId: candidateId }, pairs.map((pair) => pair.invite)),
    serializer.distancesFor(pairs.map((pair) => ({ dispatch: pair.row, businessId: candidateId }))),
  ]);
  // On the dispatch rail: the payee's own part of each payment (so the refund action can be drawn), and for a person
  // who is helping the conversation with the requester; as the single read gives them.
  const rails = await Promise.all(pairs.map((pair) => railOf(pair.row, candidateId)));
  const rooms = await Promise.all(pairs.map((pair, index) => rails[index].roomId || roomOf(pair.row)));
  const stands = await Promise.all(pairs.map((pair) => require('./payments').moneyStands(pair.row)));
  return {
    dispatches: pairs.map(({ row, invite }, index) => serializer.forFulfiller(row, invite, context, {
      distance: distances.get(`${String(row.id).toLowerCase()}|${String(candidateId).toLowerCase()}`) || null,
      supportUrl: supportUrlFor(row), roomId: rooms[index], payment: rails[index].payment || null, moneyGone: !stands[index],
    })),
    next_cursor: next,
  };
}

module.exports = { readForRole, requesterView, candidateView, candidateIdFor, listMine, listInvites, listJobs, upToDate, isGoodsRow, isGoodsParty };
