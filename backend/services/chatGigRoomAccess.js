/**
 * Who may use an assigned task's gig chat room.
 *
 * A gig room belongs to its task. Once the task has an accepted worker, the room is the
 * owner's and that worker's conversation. Anyone else who still holds a ChatParticipant row
 * (someone who asked a pre-bid question while the task was open, or tapped "Send Message"
 * before GET /api/gigs/:gigId/chat-room stopped adding them) must not read, send, list or
 * receive it. The owner side is the owner, or a team member allowed to post as a business
 * owner (getGigOwnerMessagingContext, the rule chat already uses for business-owned tasks).
 *
 * Unchanged: non-gig rooms, and gig rooms of tasks with no accepted worker (pre-bid).
 * A failed task lookup refuses rather than allows.
 *
 * Shared by routes/chats.js and socket/chatSocketio.js so the REST routes and the socket
 * apply one rule.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const { canReplyAsBusiness } = require('./chatBusinessAccess');

// Whether the actor is on the owner's side of a task's chat, and who they write as there. For a business's task that is
// whoever answers its conversations (canReplyAsBusiness, as everywhere in chat), always as the business: one rule for
// the whole room, so nobody let in by one and refused by the other ends up writing from their own account.
async function getGigOwnerMessagingContext(gigOwnerUserId, actorUserId) {
  if (String(gigOwnerUserId) === String(actorUserId)) {
    return { isOwnerActor: true, messageSenderUserId: actorUserId };
  }

  if (!(await canReplyAsBusiness(gigOwnerUserId, actorUserId))) {
    return { isOwnerActor: false, messageSenderUserId: actorUserId };
  }

  // For business-owned gig chats, authorized team members post as the business.
  return { isOwnerActor: true, messageSenderUserId: gigOwnerUserId };
}

function gigRoomAccessUnavailable() {
  return Object.assign(new Error('Chat authorization is temporarily unavailable. Please retry.'), {
    code: 'GIG_ROOM_ACCESS_UNAVAILABLE', status: 503,
  });
}

/**
 * The ids of `rooms` ({ id, type | room_type, gig_id }) closed to the actor.
 * `identityIds` adds identities the actor is acting as (a business inbox), already authorized
 * by the caller.
 */
async function closedGigRoomIds(rooms, actorUserId, identityIds = []) {
  const closed = new Set();
  const gigRooms = (rooms || []).filter((r) => r && r.gig_id && (r.type || r.room_type) === 'gig');
  if (gigRooms.length === 0) return closed;

  const gigIds = [...new Set(gigRooms.map((r) => String(r.gig_id)))];
  // A room read with its task (readRoomForWrite) needs no second read of it.
  const { data: gigs, error } = gigRooms.every((r) => r.gig) ? { data: gigRooms.map((r) => r.gig) } : await supabaseAdmin
    .from('Gig')
    .select('id, user_id, accepted_by')
    .in('id', gigIds);
  if (error || !Array.isArray(gigs)) throw gigRoomAccessUnavailable();

  const gigById = new Map(gigs.map((g) => [String(g.id), g]));
  const identities = new Set([String(actorUserId), ...identityIds.filter(Boolean).map(String)]);
  const ownerActorByOwner = new Map();

  for (const room of gigRooms) {
    const gig = gigById.get(String(room.gig_id));
    if (!gig || !gig.accepted_by) continue;
    if (identities.has(String(gig.accepted_by)) || identities.has(String(gig.user_id))) continue;
    const ownerKey = String(gig.user_id);
    if (!ownerActorByOwner.has(ownerKey)) {
      const { isOwnerActor } = await getGigOwnerMessagingContext(gig.user_id, actorUserId);
      ownerActorByOwner.set(ownerKey, isOwnerActor);
    }
    if (!ownerActorByOwner.get(ownerKey)) closed.add(String(room.id));
  }
  return closed;
}

/** Same as closedGigRoomIds, for room ids. */
async function closedGigRoomIdsByRoomId(roomIds, actorUserId, identityIds = []) {
  const ids = [...new Set((roomIds || []).filter(Boolean).map(String))];
  if (ids.length === 0) return new Set();
  const { data: rooms, error } = await supabaseAdmin
    .from('ChatRoom')
    .select('id, type, gig_id')
    .in('id', ids);
  if (error || !Array.isArray(rooms)) throw gigRoomAccessUnavailable();
  return closedGigRoomIds(rooms, actorUserId, identityIds);
}

async function isGigRoomClosedTo(roomId, actorUserId, identityIds = []) {
  if (!roomId) return false;
  const closed = await closedGigRoomIdsByRoomId([roomId], actorUserId, identityIds);
  return closed.has(String(roomId));
}

/**
 * Members among `members` ({ room_id, user_id }) of the given `rooms` that member lists leave out,
 * as `${room_id}:${user_id}` keys: in an assigned task's room, everyone but the owner and the
 * worker. A leftover member is a stranger there, and a business owner's staff act through the
 * business's own row (services/chatBusinessAccess), so the worker never sees who answers for it.
 */
async function hiddenGigRoomMembers(rooms, members) {
  const hidden = new Set();
  const gigRooms = (rooms || []).filter((r) => r && r.gig_id && (r.type || r.room_type) === 'gig');
  if (gigRooms.length === 0 || !members || members.length === 0) return hidden;

  const gigIds = [...new Set(gigRooms.map((r) => String(r.gig_id)))];
  const { data: gigs, error } = await supabaseAdmin
    .from('Gig')
    .select('id, user_id, accepted_by')
    .in('id', gigIds);
  if (error || !Array.isArray(gigs)) throw gigRoomAccessUnavailable();

  const gigById = new Map(gigs.map((g) => [String(g.id), g]));
  const assignedGigByRoom = new Map();
  for (const room of gigRooms) {
    const gig = gigById.get(String(room.gig_id));
    if (gig && gig.accepted_by) assignedGigByRoom.set(String(room.id), gig);
  }
  for (const m of members) {
    const gig = assignedGigByRoom.get(String(m.room_id));
    if (!gig || !m.user_id) continue;
    const uid = String(m.user_id);
    if (uid !== String(gig.accepted_by) && uid !== String(gig.user_id)) hidden.add(`${m.room_id}:${uid}`);
  }
  return hidden;
}

/** The members of `userIds` the room ({ id, type, gig_id }) is open to, for notifications. */
async function gigRoomRecipients(room, userIds) {
  if (!room || room.type !== 'gig' || !room.gig_id || !userIds || userIds.length === 0) return userIds || [];
  const { data: gig, error } = await supabaseAdmin
    .from('Gig')
    .select('id, user_id, accepted_by')
    .eq('id', room.gig_id)
    .maybeSingle();
  if (error) throw gigRoomAccessUnavailable();
  if (!gig || !gig.accepted_by) return userIds;
  const open = [];
  for (const id of userIds) {
    if (String(id) === String(gig.accepted_by) || String(id) === String(gig.user_id)) {
      open.push(id);
      continue;
    }
    const { isOwnerActor } = await getGigOwnerMessagingContext(gig.user_id, id);
    if (isOwnerActor) open.push(id);
  }
  return open;
}

// A task chat retired when its worker was released or bidding reopened (ChatRoom.is_active
// false) keeps its history for the owner and that worker but takes no new messages, reactions
// or edits: edits after the fact would let either side rewrite the record. A failed lookup
// counts as closed. Deleting one's own message stays allowed.
async function isRoomClosedForWrites(roomId, knownRoom = null) {
  const { data, error } = knownRoom ? { data: knownRoom } : await supabaseAdmin
    .from('ChatRoom')
    .select('type, is_active')
    .eq('id', roomId)
    .maybeSingle();
  if (error || data?.is_active === false) return true;
  if (data?.type !== 'plan') return false;
  // Cancellation is saved before closeRoom runs. Never reopen writes because
  // the later room update failed or is still in flight.
  if (data.plans !== undefined) {
    const plans = [].concat(data.plans || []);
    return plans.length !== 1 || plans[0].status === 'cancelled' || !!plans[0].chat_closed_at;
  }
  const { data: plan, error: planError } = await supabaseAdmin
    .from('Plan')
    .select('status, chat_closed_at')
    .eq('chat_room_id', roomId)
    .maybeSingle();
  return !!planError || !plan || plan.status === 'cancelled' || !!plan.chat_closed_at;
}

/**
 * A room with everything the write checks above need to know about it (its task, its plan's state), in one read:
 * pass it as `closedGigRoomIds([room], …)` and `isRoomClosedForWrites(id, room)`. Null when there is no such room.
 */
async function readRoomForWrite(roomId) {
  const { data, error } = await supabaseAdmin
    .from('ChatRoom')
    .select('id, type, gig_id, is_active, gig:gig_id(id, user_id, accepted_by), plans:Plan(status, chat_closed_at)')
    .eq('id', roomId)
    .maybeSingle();
  if (error) throw gigRoomAccessUnavailable();
  return data || null;
}

module.exports = {
  readRoomForWrite,
  getGigOwnerMessagingContext,
  gigRoomAccessUnavailable,
  closedGigRoomIds,
  closedGigRoomIdsByRoomId,
  isGigRoomClosedTo,
  hiddenGigRoomMembers,
  gigRoomRecipients,
  isRoomClosedForWrites,
};
