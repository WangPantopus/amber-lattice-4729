'use strict';

/**
 * Anything in Pantopus, in a chat (services/chatItems). Sending one is an ordinary POST /api/chat/messages with
 * `metadata.item = { kind, id }` or `metadata.ask = { type, … }`; these are what goes around it.
 *
 * GET  /api/chat/items/menu?room_id=            what this person can send and ask for in this conversation
 * GET  /api/chat/items/mine?room_id=&kind=&q=   their own things to pick from (`for=invite`: to invite the other person to)
 * POST /api/chat/items/check                    { kind, id, room_id? | user_ids?, job? }: the card, who couldn't open it, and
 *                                               `recommend`: what the sender may say with it (services/chatItems/recommend.js)
 * POST /api/chat/items/cards                    { message_ids }: these messages' cards for this reader, read now
 * POST /api/chat/items/act                      { message_id, action, input? }: an answer pressed on a card
 * GET  /api/chat/items/homes                    their homes, to pick one to share
 *
 * `as_business_user_id` on any of them reads and answers as that business, for its team.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const verifyToken = require('../middleware/verifyToken');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const chatItems = require('../services/chatItems');
const { cardsForChat } = require('../services/chatCards');
const { mayReadFrom } = require('../services/chatReadState');
const { say } = require('../services/chatItems/send');
const { canReplyAsBusiness, actingBusinessInRoom } = require('../services/chatBusinessAccess');
const { typedWords } = require('../utils/typedWords');

const router = express.Router();
router.use(verifyToken);

const byPerson = (limit) => rateLimit({ windowMs: 60_000, limit, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => String(req.user.id),
  message: { error: 'Too many requests. Try again in a minute.', code: 'RATE_LIMITED' } });

const answer = (handler) => async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    return res.json(await handler(req));
  } catch (error) {
    const status = error.status || error.statusCode;
    if (status >= 400 && status < 500) return res.status(status).json({ error: error.message, code: error.code });
    logger.error('chat_items.failed', { path: req.route?.path, error: error.message });
    return res.status(503).json({ error: "That didn't work. Please try again.", code: 'UNAVAILABLE' });
  }
};

const refuse = (status, code, message) => Object.assign(new Error(message), { status, code });
const NO_ROOM = () => refuse(404, 'NOT_FOUND', "This conversation isn't available.");

/** Who this person is in each of these rooms: themselves, or the business they answer for. A room they aren't in is left out. */
async function identities(roomIds, userId, asBusinessUserId) {
  const as = asBusinessUserId && chatItems.isUuid(asBusinessUserId) ? String(asBusinessUserId).toLowerCase() : null;
  if (as && !await canReplyAsBusiness(as, userId)) throw NO_ROOM();
  const { data, error } = await supabaseAdmin.from('ChatParticipant').select('room_id').in('room_id', roomIds)
    .eq('user_id', as || userId).eq('is_active', true);
  if (error) throw error;
  const known = new Map((data || []).map((row) => [String(row.room_id), as || String(userId)]));
  if (!as) {
    for (const roomId of roomIds) {
      // eslint-disable-next-line no-await-in-loop -- only a business's own conversations reach this, one or two at most
      if (!known.has(String(roomId))) { const business = await actingBusinessInRoom(roomId, userId); if (business) known.set(String(roomId), business); }
    }
  }
  return known;
}

/** These messages without the ones from before this person was added to a group: a reply names the message it answers. */
async function readable(messages, userId) {
  if (!messages.length) return messages;
  const { data, error } = await supabaseAdmin.from('ChatParticipant').select('room_id, history_from').eq('user_id', userId)
    .in('room_id', [...new Set(messages.map((message) => message.room_id))]).not('history_from', 'is', null);
  if (error) throw error;
  const seats = new Map((data || []).map((seat) => [String(seat.room_id), seat]));
  return messages.filter((message) => mayReadFrom(seats.get(String(message.room_id)), message.created_at));
}

/** The room by id and who this person is in it. Throws when they aren't. */
async function roomFor(req, roomId) {
  if (!chatItems.isUuid(roomId)) throw NO_ROOM();
  const { data: room, error } = await supabaseAdmin.from('ChatRoom').select('id, type, gig_id').eq('id', roomId).maybeSingle();
  if (error) throw error;
  const identity = room && (await identities([room.id], req.user.id, req.body?.as_business_user_id || req.query.as_business_user_id)).get(String(room.id));
  if (!identity) throw NO_ROOM();
  return { room, identity };
}

router.get('/menu', answer(async (req) => {
  const { room, identity } = await roomFor(req, req.query.room_id);
  return chatItems.menu({ room, senderUserId: identity });
}));

router.get('/mine', byPerson(60), answer(async (req) => {
  const { room, identity } = req.query.room_id ? await roomFor(req, req.query.room_id) : {};
  const kinds = String(req.query.kind || '').split(',').map((kind) => kind.trim()).filter(Boolean);
  const words = typedWords(req.query.q);
  // Only marks were typed ("?"): nothing is called that.
  if (!words.length && String(req.query.q || '').trim()) return { cards: [] };
  const cards = await chatItems.mine({ actorUserId: req.user.id, senderUserId: identity || req.user.id, room, kinds, words, toInvite: req.query.for === 'invite' });
  return { cards };
}));

router.get('/homes', answer(async (req) => ({
  homes: (await chatItems.homesOf(req.user.id)).map(({ id, name, address }) => ({ id, name, address })),
})));

router.post('/check', byPerson(60), answer(async (req) => {
  const { kind, id, room_id: roomId, user_ids: userIds, job } = req.body || {};
  let members = (Array.isArray(userIds) ? userIds : []).filter(chatItems.isUuid).slice(0, 20);
  if (roomId) {
    const { room } = await roomFor(req, roomId);
    const { data, error } = await supabaseAdmin.from('ChatParticipant').select('user_id').eq('room_id', room.id).eq('is_active', true).limit(20);
    if (error) throw error;
    members = (data || []).map((row) => String(row.user_id));
  }
  return chatItems.check({ ref: { kind, id }, actorUserId: req.user.id, memberIds: members, job: job && typeof job === 'object' ? job : null });
}));

const MESSAGE_COLUMNS = 'id, room_id, user_id, message, type, metadata, deleted, created_at';

router.post('/cards', byPerson(120), answer(async (req) => {
  const ids = [...new Set((Array.isArray(req.body?.message_ids) ? req.body.message_ids : []).filter(chatItems.isUuid))].slice(0, 100);
  if (!ids.length) return { cards: {} };
  const { data: found, error } = await supabaseAdmin.from('ChatMessage').select(MESSAGE_COLUMNS).in('id', ids).eq('deleted', false);
  if (error) throw error;
  const data = await readable(found || [], req.user.id);
  const known = await identities([...new Set((data || []).map((row) => String(row.room_id)))], req.user.id, req.body.as_business_user_id);
  const cards = {};
  await Promise.all([...new Set(known.values())].map(async (identity) => {
    const messages = data.filter((row) => known.get(String(row.room_id)) === identity);
    for (const [messageId, fields] of await cardsForChat(messages, identity, req.user.id)) if (fields.item) cards[messageId] = fields.item;
  }));
  return { cards };
}));

/** An answer right under its question doesn't quote it. */
async function isNewest(message) {
  const { data } = await supabaseAdmin.from('ChatMessage').select('id').eq('room_id', message.room_id).eq('deleted', false)
    .order('created_at', { ascending: false }).limit(1);
  return data?.[0]?.id === message.id;
}

router.post('/act', byPerson(30), answer(async (req) => {
  const { message_id: messageId, action, input } = req.body || {};
  if (!chatItems.isUuid(messageId) || typeof action !== 'string') throw refuse(400, 'BAD_REQUEST', "That didn't work. Please try again.");
  const { data: message, error } = await supabaseAdmin.from('ChatMessage').select(MESSAGE_COLUMNS).eq('id', messageId).eq('deleted', false).maybeSingle();
  if (error) throw error;
  if (!message || !(await readable([message], req.user.id)).length) throw refuse(404, 'NOT_FOUND', 'This message was deleted.');
  const { room, identity } = await roomFor(req, message.room_id);
  const { reply } = await chatItems.act({ message, action, input: input && typeof input === 'object' ? input : {}, identityUserId: identity, actorUserId: String(req.user.id) });
  if (reply) {
    await say({ room, userId: identity, actorUserId: req.user.id, text: reply.text, type: reply.type, metadata: reply.metadata,
      replyToId: reply.alone || await isNewest(message) ? null : message.id, io: req.app.get('io') });
  }
  const { data: now } = await supabaseAdmin.from('ChatMessage').select(MESSAGE_COLUMNS).eq('id', messageId).maybeSingle();
  const cards = now ? await cardsForChat([now], identity, req.user.id) : new Map();
  return { card: cards.get(messageId)?.item || null };
}));

/** A message in one of this person's own chats, not a business's: a plan is theirs. */
async function ownMessage(req, messageId) {
  if (!chatItems.isUuid(messageId)) throw refuse(404, 'NOT_FOUND', "This isn't available.");
  const { data: message, error } = await supabaseAdmin.from('ChatMessage').select(MESSAGE_COLUMNS).eq('id', messageId).eq('deleted', false).maybeSingle();
  if (error) throw error;
  if (!message || !(await readable([message], req.user.id)).length) throw refuse(404, 'NOT_FOUND', "This isn't available.");
  const { identity } = await roomFor(req, message.room_id);
  if (String(identity) !== String(req.user.id)) throw refuse(404, 'NOT_FOUND', "This isn't available.");
  return message;
}

// "Make it a plan", on a time two people agreed on: what the plan form starts with, and the plan that came of it.
router.get('/agreed/:messageId', byPerson(60), answer(async (req) => ({
  agreed: await chatItems.agreedTime({ message: await ownMessage(req, req.params.messageId), identityUserId: String(req.user.id) }),
})));
router.post('/agreed/:messageId/plan', byPerson(30), answer(async (req) => {
  if (!chatItems.isUuid(req.body?.plan_id)) throw refuse(400, 'BAD_REQUEST', "That didn't work. Please try again.");
  return { agreed: await chatItems.madeIntoPlan({ message: await ownMessage(req, req.params.messageId), identityUserId: String(req.user.id), planId: String(req.body.plan_id) }) };
}));

module.exports = router;
