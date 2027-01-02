'use strict';

/**
 * The money card in a conversation (money loop, December 3): when a business sends an invoice, when a person asks a
 * person for money, and when a person's "Pay" goes through, one chat message stands for it in the one-to-one
 * conversation between the two.
 *
 *  - Only the server writes it: a ChatMessage of type 'system' (clients can't send that type), whose metadata holds the
 *    invoice's id and nothing else that matters: { kind: 'money_request', invoice_id, v: 1 }. Its `message` is a
 *    readable line for apps that don't know the card ("Calloway Gutter Cleaning sent an invoice for $160.00: Gutters").
 *  - Its state is read live from the invoice row every time it is shown (cardsForMessages / cardForViewer), for the
 *    viewer: who sent it, what for, the amount, To pay / Not paid yet / Paid / Cancelled / Declined / Refunded, and
 *    which buttons the viewer gets. Only the two parties ever get a card; anyone else sees the line as text.
 *  - One card per invoice: writing it again (a retry) finds the first.
 *
 * A person's request is a BusinessInvoice row too: business_user_id is the person who is paid, recipient_user_id the
 * person who pays, way_in 'person_request' (they asked) or 'person_pay' (the payer paid at once).
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { shownName, namingFor } = require('../utils/shownNames');
const { loadChatPeople } = require('./chatPeople');
const { chosenUsernameOrNull } = require('../utils/personalUsername');
const { money } = require('./businessMoney/shared');

const CARD_KIND = 'money_request';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERSON_WAYS = new Set(['person_request', 'person_pay']);
const UNPAID = new Set(['sent', 'viewed', 'overdue']);
// A payment the receiver can still refund themselves: captured, not yet paid out.
const REFUNDABLE_PAYMENT_STATES = new Set(['captured_hold']);
// "List your business" (founder, December 8): offered to a person paid by people this many times who has no business.
const OFFER_BUSINESS_AFTER = 2;

const INVOICE_COLUMNS = 'id, business_user_id, recipient_user_id, line_items, memo, total_cents, status, paid_at, refunded_cents, '
  + 'way_in, pay_link_token, plan_post_id, payment_id, closed_reason, recipient_left_at';

const same = (a, b) => Boolean(a) && Boolean(b) && String(a).toLowerCase() === String(b).toLowerCase();

/** 'invoice' (a business asked), 'request' (a person asked) or 'payment' (a person paid at once). */
function kindOf(invoice) {
  if (invoice.way_in === 'person_request') return 'request';
  if (invoice.way_in === 'person_pay') return 'payment';
  return 'invoice';
}

function isPersonRow(invoice) {
  return PERSON_WAYS.has(invoice?.way_in);
}

/** What it is for: the first line's words (a person's "what it is for"), and how many more lines, at most 140 characters. */
function whatFor(invoice) {
  const items = Array.isArray(invoice.line_items) ? invoice.line_items : [];
  const first = String(items[0]?.description || invoice.memo || '').trim();
  const more = items.length > 1 ? ` and ${items.length - 1} more` : '';
  const text = `${first}${more}`.trim();
  return text.length > 140 ? `${text.slice(0, 139)}…` : text;
}

/** to_pay | paid | cancelled | declined | refunded | partly_refunded */
function stateOf(invoice) {
  // A payment refunded in full leaves its invoice void (paymentRefundService), with when it was paid kept.
  if (invoice.status === 'void') {
    if (invoice.paid_at) return 'refunded';
    return invoice.closed_reason === 'declined' ? 'declined' : 'cancelled';
  }
  if (invoice.status === 'paid') {
    const refunded = Number(invoice.refunded_cents || 0);
    if (refunded > 0 && refunded >= Number(invoice.total_cents || 0)) return 'refunded';
    return refunded > 0 ? 'partly_refunded' : 'paid';
  }
  return UNPAID.has(invoice.status) ? 'to_pay' : 'cancelled';
}

const LABELS = {
  to_pay: { payer: 'To pay', payee: 'Not paid yet' },
  paid: { payer: 'Paid', payee: 'Paid' },
  cancelled: { payer: 'Cancelled', payee: 'Cancelled' },
  declined: { payer: 'Declined', payee: 'Declined' },
  refunded: { payer: 'Refunded', payee: 'Refunded' },
  partly_refunded: { payer: 'Partly refunded', payee: 'Partly refunded' },
};

/** What the sender of a bill reads once whoever it was for is gone. Never that an account was deleted, or whose. */
const unpayableText = (invoice) => `This ${invoice.way_in === 'person_request' ? 'request' : 'bill'} can't be paid through Pantopus any more`;

/** The display of one side: its chat name (a Local Profile for a person, never the private account's name). */
function partyOf(userId, people, accounts) {
  const person = people.get(String(userId));
  const account = accounts.get(String(userId));
  const isBusiness = account?.account_type === 'business';
  // An account that could be read and its Local Profile not is a stranger's (utils/shownNames.js).
  const accountName = isBusiness ? account.name : account?.name && shownName(userId, account.name);
  const name = person?.displayName || person?.name || accountName || chosenUsernameOrNull(account?.username) || (isBusiness ? 'A business' : 'Pantopus member');
  return {
    id: userId,
    name,
    username: person?.handle ?? person?.username ?? (isBusiness ? account?.username || null : null),
    profile_picture_url: person?.avatarUrl ?? person?.profile_picture_url ?? account?.profile_picture_url ?? null,
    is_business: isBusiness,
  };
}

/** The people on these invoices, named as the chat names them; a business reads the whole name of whom it bills (utils/shownNames.js). */
async function partiesFor(invoices) {
  const ids = [...new Set(invoices.flatMap((inv) => [inv.business_user_id, inv.recipient_user_id]).filter(Boolean).map(String))];
  if (ids.length === 0) return { people: new Map(), accounts: new Map() };
  const billed = invoices.filter((inv) => inv.recipient_user_id && !isPersonRow(inv)).map((inv) => inv.recipient_user_id);
  const [named, customers, { data, error }] = await Promise.all([
    loadChatPeople(ids),
    billed.length ? loadChatPeople(billed, { because: 'madeWithABusiness' }) : new Map(),
    supabaseAdmin.from('User').select('id, name, username, profile_picture_url, account_type').in('id', ids),
  ]);
  if (error) logger.warn('moneyCards.accounts_unread', { error: error.message });
  return { people: new Map([...named, ...customers]), accounts: new Map((data || []).map((u) => [String(u.id), u])) };
}

/** Whether these payments can still be refunded by the person paid (captured, not paid out). Map id → boolean. */
async function refundablePayments(invoices) {
  const ids = invoices.filter((inv) => isPersonRow(inv) && inv.status === 'paid' && inv.payment_id).map((inv) => inv.payment_id);
  if (ids.length === 0) return new Map();
  const { data, error } = await supabaseAdmin.from('Payment').select('id, payment_status, transfer_completed_at, dispute_status')
    .in('id', ids);
  if (error) {
    logger.warn('moneyCards.payments_unread', { error: error.message });
    return new Map();
  }
  return new Map((data || []).map((p) => [p.id, REFUNDABLE_PAYMENT_STATES.has(p.payment_status) && !p.transfer_completed_at
    && !p.dispute_status]));
}

/**
 * The one payment whose card offers `userId` "List your business": their newest from a person, once people have paid
 * them OFFER_BUSINESS_AFTER times and while they own no business. Null when there is nothing to offer (and reads
 * nothing unless one of `invoices` is such a payment). Never throws. Each app remembers a "Not now" itself.
 */
async function businessOfferFor(userId, invoices) {
  if (!invoices.some((inv) => isPersonRow(inv) && same(inv.business_user_id, userId) && stateOf(inv) === 'paid')) return null;
  try {
    const { data: paid, error } = await supabaseAdmin.from('BusinessInvoice').select('id')
      .eq('business_user_id', userId).in('way_in', [...PERSON_WAYS]).eq('status', 'paid')
      .order('paid_at', { ascending: false, nullsFirst: false }).order('id').limit(OFFER_BUSINESS_AFTER);
    if (error) throw error;
    const newest = (paid || [])[0]?.id;
    if ((paid || []).length < OFFER_BUSINESS_AFTER || !invoices.some((inv) => same(inv.id, newest))) return null;
    const [seats, team] = await Promise.all([
      supabaseAdmin.from('SeatBinding').select('seat:seat_id ( role_base, is_active )').eq('user_id', userId),
      supabaseAdmin.from('BusinessTeam').select('id').eq('user_id', userId).eq('role_base', 'owner').eq('is_active', true).limit(1),
    ]);
    if (seats.error || team.error) throw seats.error || team.error;
    const owns = (team.data || []).length > 0
      || (seats.data || []).some(({ seat }) => seat?.is_active && seat.role_base === 'owner');
    return owns ? null : newest;
  } catch (err) {
    logger.warn('moneyCards.offer_unread', { error: err.message });
    return null;
  }
}

const returnedRefunds = () => require('./returnedRefunds');
/** The payments of these invoices whose refund a bank sent back: payment id → how it stands. Asks only when one was refunded. */
const returnedOf = (invoices) => returnedRefunds().shownFor(invoices.filter((inv) => inv.payment_id && Number(inv.refunded_cents || 0) > 0).map((inv) => inv.payment_id));

/**
 * What the payer reads of an invoice's refund: { label, refunded_cents, refund_note }. The state stays: the business did give it back,
 * and nothing is asked for again. `returned`: how a refund stands that their bank sent back.
 */
function payerWords(invoice, state, returned) {
  const cents = state === 'refunded' ? Number(invoice.total_cents || 0) : Number(invoice.refunded_cents || 0);
  if (!returned || !cents) return { label: LABELS[state].payer, refunded_cents: Number(invoice.refunded_cents || 0), refund_note: null };
  const back = returnedRefunds().payerReads(cents, returned);
  const label = !back.note ? LABELS[state].payer : back.cents > 0 ? LABELS.partly_refunded.payer : returnedRefunds().stateText(returned);
  return { label, refunded_cents: back.cents, refund_note: back.note && `${back.note}.` };
}

/**
 * The card for `viewerId` (the identity the viewer acts as: themselves, or the business in a business chat), or null
 * when they are neither the payer nor the one paid.
 */
function cardFromRow(invoice, viewerId, { people, accounts, refundable, offerOn = null, returned = null }) {
  const left = Boolean(invoice.recipient_left_at);
  const role = same(viewerId, invoice.recipient_user_id) ? 'payer' : same(viewerId, invoice.business_user_id) ? 'payee' : null;
  if (!role || invoice.plan_post_id) return null;
  const kind = kindOf(invoice);
  const state = stateOf(invoice);
  // Who sent the card: the business or the person who asked; for a Pay, the person who paid.
  const fromId = kind === 'payment' ? invoice.recipient_user_id : invoice.business_user_id;
  const toId = kind === 'payment' ? invoice.business_user_id : invoice.recipient_user_id;
  const toPay = state === 'to_pay';
  const said = role === 'payer' ? payerWords(invoice, state, returned?.get(invoice.payment_id)) : { label: LABELS[state][role], refunded_cents: Number(invoice.refunded_cents || 0), refund_note: null };
  return {
    invoice_id: invoice.id,
    kind,
    viewer_role: role,
    from: partyOf(fromId, people, accounts),
    to: left ? { id: null, name: 'someone', username: null, profile_picture_url: null, is_business: false } : partyOf(toId, people, accounts),
    what_for: whatFor(invoice),
    amount_cents: Number(invoice.total_cents || 0),
    amount_text: money(invoice.total_cents),
    state,
    label: left && toPay ? "Can't be paid any more" : said.label,
    paid_at: invoice.paid_at || null,
    refunded_cents: said.refunded_cents,
    // About a refund only: with one, Android's card says "Refund came back" instead of the label.
    refund_note: said.refund_note,
    actions: {
      pay: role === 'payer' && toPay,
      decline: role === 'payer' && toPay && kind === 'request',
      cancel: role === 'payee' && toPay && kind === 'request',
      refund: role === 'payee' && kind !== 'invoice' && state === 'paid' && refundable.get(invoice.payment_id) === true,
    },
    // The person paid, on their newest payment only: "List your business".
    offer_business: role === 'payee' && kind !== 'invoice' && state === 'paid' && same(invoice.id, offerOn),
  };
}

async function readInvoices(ids) {
  const unique = [...new Set(ids.filter((id) => UUID.test(String(id || ''))))];
  if (unique.length === 0) return [];
  const out = [];
  for (let i = 0; i < unique.length; i += 100) {
    const { data, error } = await supabaseAdmin.from('BusinessInvoice').select(INVOICE_COLUMNS).in('id', unique.slice(i, i + 100));
    if (error) throw error;
    out.push(...(data || []));
  }
  return out;
}

/** Every member (past or present) of these rooms: Map room id → Set of lower-case user ids. Throws on a read error. */
async function roomMembers(roomIds) {
  const ids = [...new Set((roomIds || []).filter(Boolean).map(String))];
  const out = new Map(ids.map((id) => [id, new Set()]));
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabaseAdmin.from('ChatParticipant').select('room_id, user_id').in('room_id', ids.slice(i, i + 100));
    if (error) throw error;
    for (const row of data || []) out.get(String(row.room_id))?.add(String(row.user_id).toLowerCase());
  }
  return out;
}

/** True for a message the server wrote as a money card. */
function isCardMessage(message) {
  const type = message?.type ?? message?.message_type;
  return type === 'system' && message?.metadata?.kind === CARD_KIND && UUID.test(String(message?.metadata?.invoice_id || ''));
}

/**
 * The live card of each money card among `messages`, for the viewer acting as `identityUserId`: Map message id → card.
 * Never throws (a card that can't be read now is shown as its readable line).
 */
async function cardsForMessages(messages, identityUserId) {
  const out = new Map();
  try {
    const cards = (messages || []).filter(isCardMessage);
    if (cards.length === 0 || !identityUserId) return out;
    const invoices = await readInvoices(cards.map((m) => m.metadata.invoice_id));
    if (invoices.length === 0) return out;
    const byId = new Map(invoices.map((inv) => [String(inv.id).toLowerCase(), inv]));
    const [parties, refundable, members, offerOn, returned] = await Promise.all([
      partiesFor(invoices), refundablePayments(invoices), roomMembers(cards.map((m) => m.room_id)),
      businessOfferFor(identityUserId, invoices), returnedOf(invoices),
    ]);
    for (const message of cards) {
      const invoice = byId.get(String(message.metadata.invoice_id).toLowerCase());
      if (!invoice) continue;
      // The card belongs to the room of the two people it is between: the server wrote it there as one of them, and
      // the room's members are exactly the invoice's two sides.
      if (!same(message.user_id, invoice.business_user_id) && !same(message.user_id, invoice.recipient_user_id)) continue;
      const inRoom = members.get(String(message.room_id)) || new Set();
      // Whom it was for has left: the room has only the one who sent it.
      if (invoice.recipient_left_at ? inRoom.size !== 1 || !inRoom.has(String(invoice.business_user_id).toLowerCase())
        : inRoom.size !== 2 || !inRoom.has(String(invoice.business_user_id).toLowerCase())
        || !inRoom.has(String(invoice.recipient_user_id).toLowerCase())) continue;
      const card = cardFromRow(invoice, identityUserId, { ...parties, refundable, offerOn, returned });
      if (card) out.set(message.id, card);
    }
  } catch (err) {
    logger.warn('moneyCards.read_failed', { error: err.message });
  }
  return out;
}

/** The card of one invoice for a viewer acting as any of `identityIds`; null when they are not a party. Throws on a read error. */
async function cardForViewer(invoiceId, identityIds) {
  const [invoice] = await readInvoices([invoiceId]);
  if (!invoice) return null;
  const viewer = (identityIds || []).find((id) => same(id, invoice.recipient_user_id) || same(id, invoice.business_user_id));
  if (!viewer) return null;
  const [parties, refundable, offerOn, returned] = await Promise.all([
    partiesFor([invoice]), refundablePayments([invoice]), businessOfferFor(viewer, [invoice]), returnedOf([invoice]),
  ]);
  return cardFromRow(invoice, viewer, { ...parties, refundable, offerOn, returned });
}

/** The readable line old apps show, the same for both people. */
function readableLine(invoice, senderName) {
  const amount = money(invoice.total_cents);
  const what = whatFor(invoice);
  const name = String(senderName || 'Someone').slice(0, 80);
  if (invoice.way_in === 'person_request') return `${name} asked for ${amount}${what ? ` for ${what}` : ''}`;
  if (invoice.way_in === 'person_pay') return `${name} paid ${amount}${what ? ` for ${what}` : ''}`;
  return `${name} sent an invoice for ${amount}${what ? `: ${what}` : ''}`;
}

/**
 * Writes the card for `invoice` into the one-to-one conversation between the two, creating that conversation when
 * there is none. Answers { roomId, messageId } (the existing card's on a retry). Never throws: a card that couldn't
 * be written is logged, and the invoice stands (it is still under To pay and in the notification).
 */
async function writeCard(invoice) {
  try {
    if (!invoice?.id || !invoice.business_user_id || !invoice.recipient_user_id || invoice.plan_post_id) return null;
    const senderId = invoice.way_in === 'person_pay' ? invoice.recipient_user_id : invoice.business_user_id;
    const otherId = senderId === invoice.business_user_id ? invoice.recipient_user_id : invoice.business_user_id;
    const { data: roomId, error: roomError } = await supabaseAdmin.rpc('get_or_create_direct_chat', {
      p_user_id_1: senderId, p_user_id_2: otherId,
    });
    if (roomError || !roomId) throw roomError || new Error('no room');
    const { data: existing, error: existingError } = await supabaseAdmin.from('ChatMessage').select('id')
      .eq('room_id', roomId).eq('type', 'system').eq('metadata->>kind', CARD_KIND).eq('metadata->>invoice_id', invoice.id)
      .limit(1).maybeSingle();
    if (existingError) throw existingError;
    if (existing) return { roomId, messageId: existing.id };
    const { people, accounts } = await namingFor(otherId, senderId, () => partiesFor([invoice]));
    const sender = partyOf(senderId, people, accounts);
    // The card's id comes from the invoice's, so two writes at once (a double tap, a retry that overlaps) make one card:
    // the second finds the id taken. The look-up above still comes first: cards sent before this have ids of their own.
    const id = require('./businessMoney/invoicePayments').uuidFrom(`money-card:${String(invoice.id).toLowerCase()}`);
    const { data: message, error } = await supabaseAdmin.from('ChatMessage').insert({
      id,
      room_id: roomId,
      user_id: senderId,
      type: 'system',
      message: readableLine(invoice, sender.name),
      metadata: { kind: CARD_KIND, invoice_id: invoice.id, v: 1 },
    }).select('id').single();
    if (error?.code === '23505') {
      const { data: first, error: firstError } = await supabaseAdmin.from('ChatMessage').select('id, room_id').eq('id', id).maybeSingle();
      if (firstError || !first) throw firstError || error;
      return { roomId: first.room_id, messageId: first.id };
    }
    if (error) throw error;
    // The conversation moves up both people's lists.
    await supabaseAdmin.from('ChatRoom').update({ updated_at: new Date().toISOString() }).eq('id', roomId)
      .then(({ error: touchError }) => touchError && logger.warn('moneyCards.room_not_touched', { roomId, error: touchError.message }));
    return { roomId, messageId: message.id };
  } catch (err) {
    logger.warn('moneyCards.write_failed', { invoiceId: invoice?.id, error: err.message });
    return null;
  }
}

/**
 * How many requests the person owes now: invoices and people's requests sent to them, unpaid, not cancelled or
 * declined. A plan's check, a counter payment, a person's Pay, a quote's deposit and a street visit's card hold are never owed here. Throws on a
 * read error.
 */
async function toPayCount(userId) {
  const { count, error } = await supabaseAdmin.from('BusinessInvoice').select('id', { count: 'exact', head: true })
    .eq('recipient_user_id', userId).in('status', [...UNPAID]).is('plan_post_id', null).is('crew_day_booking_id', null)
    .or('way_in.is.null,way_in.in.(invoice,pay_link,person_request)')
    .or('quote_part.is.null,quote_part.neq.deposit');
  if (error) throw error;
  return count || 0;
}

module.exports = {
  CARD_KIND, kindOf, isPersonRow, whatFor, stateOf, cardFromRow, cardsForMessages, cardForViewer, isCardMessage,
  readableLine, writeCard, partiesFor, partyOf, toPayCount, LABELS, payerWords, returnedOf, unpayableText,
};
