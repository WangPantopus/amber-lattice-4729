'use strict';

/** Messages the server writes for someone: an answer pressed on a card, or a request they sent from another screen. */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { refuse } = require('./asks');

/** The chat of these two people, made if they have none yet. */
async function directRoom(userId, otherUserId) {
  const { data: id, error } = await supabaseAdmin.rpc('get_or_create_direct_chat', { p_user_id_1: userId, p_user_id_2: otherUserId });
  if (error) throw error;
  return { id, type: 'direct', gig_id: null };
}

/**
 * Sends a message as `userId` (or as the business `userId`, written by `actorUserId`), delivered like any other.
 * With a `clientMessageId` a second send of the same one finds the first.
 * @returns {Promise<{ message: object, sent: boolean }>}
 */
async function say({ room, userId, actorUserId = userId, text, type = 'text', metadata = {}, replyToId = null, clientMessageId = null, io = null }) {
  const { data: message, error } = await supabaseAdmin.from('ChatMessage').insert({
    push_delivery_requested: true, room_id: room.id, user_id: userId, message: text, type, attachments: [], metadata,
    reply_to_id: replyToId, ...(clientMessageId ? { client_message_id: clientMessageId } : {}),
    ...(String(userId) === String(actorUserId) ? {} : { actor_user_id: actorUserId }),
  }).select('*').single();
  if (error?.code === 'PT403') throw refuse(403, 'BLOCKED', "You can't message this person.");
  if (error?.code === '23505' && clientMessageId) {
    const { data: first, error: readError } = await supabaseAdmin.from('ChatMessage').select('*')
      .eq('client_message_id', clientMessageId).eq('user_id', userId).eq('room_id', room.id).maybeSingle();
    if (readError) throw readError;
    if (first) return { message: first, sent: false };
  }
  if (error) throw error;
  const { deliverNewMessage } = require('../../routes/chats');
  deliverNewMessage(io, { room, message, actorUserId, senderUserId: userId })
    .catch((deliveryError) => logger.warn('chat_items.delivery_failed', { roomId: room.id, error: deliveryError.message }));
  return { message, sent: true };
}

module.exports = { directRoom, say };
