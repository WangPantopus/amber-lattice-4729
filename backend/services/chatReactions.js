/**
 * Adding and removing a reaction, for POST /api/chat/messages/:id/react and the socket's message:react alike: one set
 * of rules, and as few round trips as they allow, since the other person watches for it. The room hears the change from
 * the database's own commit signal (chatRealtime).
 */
const supabaseAdmin = require('../config/supabaseAdmin');
const { isUuid } = require('../utils/pagingValues');
const { isBlocked, blockCheckUnavailable } = require('./blockService');
const { closedGigRoomIds, isRoomClosedForWrites } = require('./chatGigRoomAccess');
const { buildReactionSummary } = require('./chatSync');
const { mayReadFrom } = require('./chatReadState');
const chatRealtime = require('./chatRealtime');
const syncChangedService = require('./syncChangedService');

const refuse = (status, error, code) => ({ refusal: { status, error, ...(code ? { code } : {}) } });

// A message that isn't deleted, with its room, the room's task or plan, and who is in it.
const MESSAGE_WITH_ROOM = 'id, room_id, user_id, created_at, room:room_id(id, type, gig_id, is_active, '
  + 'gig:gig_id(id, user_id, accepted_by), plans:Plan(status, chat_closed_at), members:ChatParticipant(user_id, is_active, history_from))';

/**
 * `reacted`: the state the person asked for, which a retry keeps; undefined toggles (older apps).
 * @returns {Promise<{ reactions: object[], roomId: string } | { refusal: { status: number, error: string, code?: string } }>}
 */
async function react({ userId, messageId, reaction, reacted }) {
  if (!isUuid(messageId)) return refuse(404, 'Message not found');
  const [{ data: message, error }, { data: existing, error: existingError }] = await Promise.all([
    supabaseAdmin.from('ChatMessage').select(MESSAGE_WITH_ROOM).eq('id', messageId).eq('deleted', false).maybeSingle(),
    supabaseAdmin.from('MessageReaction').select('id')
      .eq('message_id', messageId).eq('user_id', userId).eq('reaction', reaction).maybeSingle(),
  ]);
  if (error) throw blockCheckUnavailable();
  if (!message) return refuse(404, 'Message not found');
  const { room } = message;
  if (!room || !Array.isArray(room.members)) throw blockCheckUnavailable();
  const me = room.members.find((member) => String(member.user_id) === String(userId) && member.is_active);
  if (!me || (await closedGigRoomIds([room], userId)).size) return refuse(403, 'Access denied');
  if (!mayReadFrom(me, message.created_at)) return refuse(404, 'Message not found');
  if (await isRoomClosedForWrites(room.id, room)) return refuse(403, 'This chat has closed.', 'ROOM_INACTIVE');
  // In a direct chat a block either way stops reactions as it stops messages, whether or not the other person is still
  // active in it.
  if (room.type === 'direct') {
    const others = room.members.filter((member) => String(member.user_id) !== String(userId));
    if ((await Promise.all(others.map((member) => isBlocked(userId, member.user_id)))).some(Boolean)) {
      return refuse(403, "You can't message this person.");
    }
  }
  if (existingError) throw existingError;

  const wanted = typeof reacted === 'boolean' ? reacted : !existing;
  if (existing && !wanted) {
    const { error: removeError } = await supabaseAdmin.from('MessageReaction').delete().eq('id', existing.id);
    if (removeError) throw removeError;
  } else if (!existing && wanted) {
    const { error: addError } = await supabaseAdmin.from('MessageReaction')
      .insert({ message_id: messageId, user_id: userId, reaction });
    // 23505: the same reaction landed at the same moment (a concurrent repeat), which is the state asked for.
    if (addError && addError.code !== '23505') throw addError;
  }
  const summary = await buildReactionSummary([messageId], userId);
  await announceWithoutListener(room.id, messageId);
  return { reactions: summary.get(messageId) || [], roomId: room.id };
}

/** The commit's signal tells the room; without the listener this process does. */
async function announceWithoutListener(roomId, messageId) {
  if (syncChangedService.isLive()) return;
  const { data: current } = await supabaseAdmin.from('ChatMessage').select('sync_version').eq('id', messageId).maybeSingle();
  if (current) chatRealtime.announce({ t: 'ChatMessage', r: roomId, m: messageId, op: 'UPDATE', v: current.sync_version });
}

module.exports = { react };
