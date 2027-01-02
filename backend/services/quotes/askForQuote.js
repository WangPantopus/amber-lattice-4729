'use strict';

/**
 * "Ask for a quote" on a business's page (Wave C): where the button shows, and the words it starts the conversation with.
 *
 * A business that does work for people has it: one whose page lists a service, a class, a rental or an event, or a home service
 * business. A bakery, a shop or a church doesn't, and its page stays as it was. Each such item has it too. Never for
 * the business's own team, nor where either has blocked the other. The apps only read the answer (`can_ask_quote`).
 */

const { createHash } = require('node:crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { readByIds } = require('../businessMoney/shared');

// Work done for someone, so a customer may ask about it or ask for a quote: the one list, for the button and the request.
const ASKABLE_KINDS = ['service', 'class', 'rental', 'event'];
// How many items a page reads; a business with more may have one to ask about further down.
const PAGE_ITEMS = 20;

const askable = (item) => ASKABLE_KINDS.includes(item?.kind);

async function hasAskableItem(businessId) {
  const { data, error } = await supabaseAdmin.from('BusinessCatalogItem').select('id').eq('business_user_id', businessId)
    .eq('status', 'active').in('kind', ASKABLE_KINDS).limit(1);
  if (error) throw error;
  return (data || []).length > 0;
}

/**
 * Whether this viewer (null when signed out) may ask this published business for a quote. `items` are the active items
 * its page read, or null when it read none. Never throws: a check that fails hides the button.
 */
async function canAskQuote({ businessId, businessType, items = null, viewerId = null }) {
  try {
    const listed = items || [];
    const does = businessType === 'home_service' || listed.some(askable)
      || ((items === null || listed.length >= PAGE_ITEMS) && await hasAskableItem(businessId));
    if (!does) return false;
    if (!viewerId) return true;
    const [blocked, insider] = await Promise.all([
      require('../blockService').isBlockedWithBusiness(viewerId, businessId),
      require('../businessMoney/shared').isBusinessInsider(businessId, viewerId),
    ]);
    return !blocked && !insider;
  } catch (err) {
    logger.warn('askForQuote.unchecked', { businessId, error: err.message });
    return false;
  }
}

/**
 * Which of these published businesses have "Ask for a quote" on their page: canAskQuote for a page of results, without the
 * viewer's own part (the page itself still answers for them). `rows`: { business_user_id, business_type }. Throws when it
 * can't be read.
 */
async function quotableBusinesses(rows) {
  const homeServices = rows.filter((row) => row.business_type === 'home_service').map((row) => row.business_user_id);
  const rest = rows.filter((row) => row.business_type !== 'home_service').map((row) => row.business_user_id);
  // One item each: a business's many would use up the rows one read may answer.
  const listed = await readByIds(rest, (ids) => supabaseAdmin.from('User')
    .select('id, items:BusinessCatalogItem!BusinessCatalogItem_business_user_id_fkey(id)').in('id', ids)
    .eq('items.status', 'active').in('items.kind', ASKABLE_KINDS).limit(1, { referencedTable: 'items' }));
  return new Set([...homeServices, ...listed.filter((row) => row.items?.length).map((row) => row.id)].map(String));
}

/** The page's items, each with its own can_ask_quote. */
function withAskQuote(items, can) {
  return (items || []).map((item) => ({ ...item, can_ask_quote: can && askable(item) }));
}

/** The words the conversation opens with, for the customer to add to and send. */
function draftText(itemName) {
  const name = String(itemName || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  return name ? `Hi! I'd like a quote for ${name}.` : "Hi! I'd like a quote.";
}

/**
 * A service requested with one tap: it is the customer's own message in their conversation with the business, so whoever
 * answers for the business hears of it and can send a quote. The same request again the same day is the same message.
 * Answers { roomId, messageId }; throws when it couldn't be said (`blocked` when the two can't message each other).
 */
async function sayRequest({ businessId, customerId, item, note, io, requestId }) {
  const { data: roomId, error: roomError } = await supabaseAdmin.rpc('get_or_create_direct_chat', { p_user_id_1: customerId, p_user_id_2: businessId });
  if (roomError || !roomId) throw roomError || new Error('no room');
  const { data: room, error: readError } = await supabaseAdmin.from('ChatRoom').select('id, type, gig_id, is_active').eq('id', roomId).single();
  if (readError || !room) throw readError || new Error('no room');
  const words = String(note || '').trim().slice(0, 1000);
  const day = new Date().toISOString().slice(0, 10);
  const h = createHash('sha256').update(`catalog-request:v1:${customerId}:${item.id}:${day}:${words}`.toLowerCase()).digest('hex');
  const clientMessageId = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
  const { data: message, error } = await supabaseAdmin.from('ChatMessage').insert({
    push_delivery_requested: true,
    client_message_id: clientMessageId,
    room_id: roomId,
    user_id: customerId,
    message: words ? `${draftText(item.name)}\n\n${words}` : draftText(item.name),
    type: 'text',
    attachments: [],
  }).select('*').single();
  if (error?.code === '23505') {
    const { data: said } = await supabaseAdmin.from('ChatMessage').select('id').eq('client_message_id', clientMessageId).eq('user_id', customerId).maybeSingle();
    if (!said) throw error;
    return { roomId, messageId: said.id };
  }
  // The database re-checks a block inside the insert (20260916010000_direct_message_block_admission).
  if (error?.code === 'PT403') throw Object.assign(new Error("You can't message this person."), { blocked: true });
  if (error || !message) throw error || new Error('no message');
  const { deliverNewMessage } = require('../../routes/chats');
  deliverNewMessage(io, { room, message, actorUserId: customerId, senderUserId: customerId, requestId })
    .catch((err) => logger.warn('askForQuote.delivery_failed', { requestId, roomId, error: err.message }));
  return { roomId, messageId: message.id };
}

module.exports = { ASKABLE_KINDS, askable, canAskQuote, quotableBusinesses, withAskQuote, draftText, sayRequest };
