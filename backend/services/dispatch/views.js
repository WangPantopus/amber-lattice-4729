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
 * one given its turn at the home's record (lifecycle.record). Never throws: unread, the row is answered as it is.
 */
async function upToDate(row) {
  const now = await require('./quoteLink').reconcile(row);
  // A confirmed job: a payout still held from "Something's wrong" is released, and the home's record gets its turn.
  if (['confirmed', 'recorded'].includes(now.status)) await require('./lifecycle').releaseAfterConfirm(now);
  return now.status === 'confirmed' ? require('./lifecycle').record(now) : now;
}

/** The dispatch as its requester reads it. `invites`: every invite of it. */
async function requesterView(dispatch, user, invites = null) {
  const all = invites || await store.invitesOf([dispatch.id]);
  const context = await serializer.load([dispatch], { role: 'requester', userId: user.id }, all);
  await serializer.loadLicences(context, all, [dispatch]);
  return serializer.forRequester(dispatch, all, context, { supportUrl: supportUrlFor(dispatch), withNote: true });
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
  if (!fulfiller) return serializer.forInvited(dispatch, invite, context, { distance });
  return serializer.forFulfiller(dispatch, invite, context, { distance, supportUrl: supportUrlFor(dispatch), roomId: await roomOf(dispatch) });
}

/** The conversation of the dispatch's accepted quote (the business is in it already). */
async function roomOf(dispatch) {
  if (!dispatch.linked_quote_id) return null;
  const { data, error } = await supabaseAdmin.from('BusinessQuote').select('room_id').eq('id', dispatch.linked_quote_id).maybeSingle();
  return error ? null : data?.room_id || null;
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

/** GET /api/dispatch/mine. The requester's dispatches (never a draft), newest first. */
async function listMine({ user, status = 'active', cursor = null, limit = 20 }) {
  if (!['active', 'closed'].includes(status)) throw fail(400, 'VALIDATION', 'Choose active or closed.', { field: 'status' });
  const statuses = status === 'closed' ? store.CLOSED : store.ACTIVE;
  const { rows, next_cursor: next } = await store.page('Dispatch', 'created_at',
    (query) => query.eq('origin_user_id', user.id).in('status', statuses), { cursor, limit });
  if (!rows.length) return { dispatches: [], next_cursor: null };
  // Each one as it stands now; one that just closed stays on this page (the next read lists it under closed).
  for (let i = 0; i < rows.length; i += 1) rows[i] = await upToDate(rows[i]);
  const invites = await store.invitesOf(rows.map((row) => row.id));
  const context = await serializer.load(rows, { role: 'requester', userId: user.id }, invites);
  await serializer.loadLicences(context, invites, rows);
  const of = (row) => invites.filter((invite) => same(invite.dispatch_id, row.id));
  return { dispatches: rows.map((row) => serializer.forRequester(row, of(row), context, { supportUrl: supportUrlFor(row) })), next_cursor: next };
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
  // Only invites whose dispatch is still open for quotes and has not gone to someone.
  const open = rows.map((invite) => ({ invite, dispatch: dispatches.get(String(invite.dispatch_id).toLowerCase()) }))
    .filter(({ dispatch }) => dispatch && store.OPEN_FOR_QUOTES.includes(dispatch.status) && !dispatch.accepted_fulfiller_id);
  const distances = await serializer.distancesFor(open.map(({ dispatch }) => ({ dispatch, businessId: candidateId })));
  return {
    invites: open.map(({ invite, dispatch }) => serializer.inviteCard(dispatch, invite, {
      distance: distances.get(`${String(dispatch.id).toLowerCase()}|${String(candidateId).toLowerCase()}`) || null,
    })),
    next_cursor: next,
  };
}

/** GET /api/dispatch/jobs/mine. The dispatches this candidate was chosen for, newest first. */
async function listJobs({ user, businessId = null, status = 'active', cursor = null, limit = 20 }) {
  if (!['active', 'closed'].includes(status)) throw fail(400, 'VALIDATION', 'Choose active or closed.', { field: 'status' });
  const candidateId = await candidateIdFor(user, businessId);
  const statuses = status === 'closed' ? store.CLOSED : store.WORKING;
  const { rows, next_cursor: next } = await store.page('Dispatch', 'updated_at',
    (query) => query.eq('accepted_fulfiller_id', candidateId).in('status', statuses), { cursor, limit });
  if (!rows.length) return { dispatches: [], next_cursor: null };
  const invites = (await store.invitesOf(rows.map((row) => row.id))).filter((invite) => same(invite.candidate_id, candidateId) && invite.status === 'accepted');
  const pairs = rows.map((row) => ({ row, invite: invites.find((invite) => same(invite.dispatch_id, row.id)) })).filter((pair) => pair.invite);
  const [context, distances] = await Promise.all([
    serializer.load(pairs.map((pair) => pair.row), { role: 'business', userId: user.id, businessId: candidateId }, pairs.map((pair) => pair.invite)),
    serializer.distancesFor(pairs.map((pair) => ({ dispatch: pair.row, businessId: candidateId }))),
  ]);
  const rooms = await Promise.all(pairs.map((pair) => roomOf(pair.row)));
  return {
    dispatches: pairs.map(({ row, invite }, index) => serializer.forFulfiller(row, invite, context, {
      distance: distances.get(`${String(row.id).toLowerCase()}|${String(candidateId).toLowerCase()}`) || null,
      supportUrl: supportUrlFor(row), roomId: rooms[index],
    })),
    next_cursor: next,
  };
}

module.exports = { readForRole, requesterView, candidateView, candidateIdFor, listMine, listInvites, listJobs, upToDate };
