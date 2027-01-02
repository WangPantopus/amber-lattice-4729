'use strict';

/**
 * Sending a named invoice, for everything that sends one: the invoice form (routes/businessMoney), and Wave C's final bill of
 * a quote and balance of a booking. One place decides who a business may send one to, what it costs, and what the customer gets: the
 * notice, the bill in Mail, the card in their conversation and one email.
 */

const { createHash } = require('node:crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const stripeService = require('../../stripe/stripeService');
const invoiceBills = require('../invoiceBills');
const moneyCards = require('../moneyCards');
const moneyEmails = require('../moneyEmails');
const { audit } = require('../businessActing');
const { isFeatureEnabled } = require('../featureFlagService');
const shared = require('./shared');
const invoicePayments = require('./invoicePayments');

const MAX_TAX_SHARE = 1; // a tax line is never more than the subtotal it is on
const INVOICE_RECIPIENT_SOURCE_LIMIT = 200;

const fail = (status, code, error, extra = {}) => Object.assign(new Error(error), { statusCode: status, code, ...extra });

// A counter payment is a row the customer starts for themselves when they tap Pay. One they left unpaid (they backed
// out, or changed the amount) is nothing the business asked for and nothing they owe: it is never listed as an invoice,
// to them or to the business, and never makes them someone the business "invoiced". Once paid it is listed like any
// other (and stays listed if it is later refunded).
// A person's "Pay" (money loop) is the same: the payer started it and pays at once; unpaid, it is nobody's to list.
const NOT_AN_UNPAID_COUNTER_ROW = 'way_in.is.null,way_in.not.in.(counter_qr,person_pay),paid_at.not.is.null';

// A quote's deposit (Wave C) is the same: a step of accepting the quote, nothing anyone owes until it is paid.
const NOT_AN_UNPAID_DEPOSIT = 'quote_part.is.null,quote_part.neq.deposit,paid_at.not.is.null';

// A home on a Crew Day (services/crewDay) is the same until it is charged: its card hold is shown on the visit, never as
// a bill anyone owes.
const NOT_AN_UNCHARGED_VISIT = 'crew_day_booking_id.is.null,paid_at.not.is.null';

/**
 * The people a crew already knows, the only ones it can invoice: those it invoiced before, who booked with it, whose
 * task it accepted, who wrote to it in a direct chat, the people on its customer record, and the sender's own
 * connections; never anyone who hid themselves from it. A Map of id → relation, labelled by the first source to name them; within a source most recent
 * first, at most INVOICE_RECIPIENT_SOURCE_LIMIT each. With onlyUserId, just that person when the crew knows them,
 * however long ago. Never the crew or the sender; callers drop blocked people and business accounts.
 */
async function knownInvoiceRecipients(businessId, senderId, onlyUserId = null) {
  const recent = (query, column, recency) => (onlyUserId
    ? query.eq(column, onlyUserId).limit(1)
    : query.order(recency, { ascending: false }).limit(INVOICE_RECIPIENT_SOURCE_LIMIT));
  const connected = supabaseAdmin.from('Relationship').select('requester_id, addressee_id').eq('status', 'accepted');
  const sources = await Promise.all([
    recent(supabaseAdmin.from('BusinessInvoice').select('recipient_user_id')
      .eq('business_user_id', businessId).not('recipient_user_id', 'is', null).or(NOT_AN_UNPAID_COUNTER_ROW).or(NOT_AN_UNPAID_DEPOSIT)
      .or(NOT_AN_UNCHARGED_VISIT),
    'recipient_user_id', 'created_at'),
    recent(supabaseAdmin.from('Booking').select('invitee_user_id').eq('owner_type', 'business')
      .eq('owner_id', businessId).not('invitee_user_id', 'is', null), 'invitee_user_id', 'created_at'),
    recent(supabaseAdmin.from('Gig').select('user_id').eq('accepted_by', businessId), 'user_id', 'accepted_at'),
    // A direct chat counts once the other person has written in it, not when the crew opened it: the crew's messages
    // carry its id, whoever on its team sent them.
    recent(supabaseAdmin.from('ChatParticipant')
      .select('room:room_id!inner(type, member:ChatParticipant!inner(user_id), reply:ChatMessage!inner(user_id))')
      .eq('user_id', businessId).eq('room.type', 'direct')
      .neq('room.member.user_id', businessId).neq('room.reply.user_id', businessId)
      .limit(1, { referencedTable: 'room.reply' }), 'room.member.user_id', 'joined_at'),
    onlyUserId
      ? connected.or([[senderId, onlyUserId], [onlyUserId, senderId]]
        .map(([a, b]) => `and(requester_id.eq.${a},addressee_id.eq.${b})`).join(',')).limit(1)
      : connected.or(`requester_id.eq.${senderId},addressee_id.eq.${senderId}`)
        .order('accepted_at', { ascending: false, nullsFirst: false }).limit(INVOICE_RECIPIENT_SOURCE_LIMIT),
    // People who paid, booked or joined something with it (its customer record), unless they hid themselves.
    recent(supabaseAdmin.from('BusinessCustomer').select('user_id, first_way_in, paid_count').eq('business_user_id', businessId)
      .is('hidden_at', null), 'user_id', 'last_activity_at'),
    // Who hid themselves from it ("Businesses that know me"): never offered, from any source.
    onlyUserId
      ? supabaseAdmin.from('BusinessCustomer').select('user_id').eq('business_user_id', businessId).eq('user_id', onlyUserId)
        .not('hidden_at', 'is', null).limit(1)
      // Every one of them, however many (read in ranges: the database's API answers at most 1,000 rows at a time).
      : shared.readAllRows((from, to) => supabaseAdmin.from('BusinessCustomer').select('user_id', { count: 'exact' })
        .eq('business_user_id', businessId).not('hidden_at', 'is', null).order('user_id').range(from, to))
        .then((data) => ({ data, error: null }), (error) => ({ data: null, error })),
  ]);
  const failed = sources.find((r) => r.error);
  if (failed) throw failed.error;
  const [invoiced, booked, hired, wrote, connections, customers, hidden] = sources.map((r) => r.data || []);

  const known = new Map();
  const excluded = new Set([businessId, senderId, ...hidden.map((r) => r.user_id)].map((id) => String(id).toLowerCase()));
  const add = (id, relation) => {
    if (id && !excluded.has(String(id).toLowerCase()) && !known.has(id)) known.set(id, relation);
  };
  invoiced.forEach((r) => add(r.recipient_user_id, 'invoiced'));
  // A Crew Day's household that hasn't paid yet (crewDayHouseholds) hired it.
  customers.forEach((r) => add(r.user_id, r.first_way_in === 'crew_day' && !r.paid_count ? 'hired' : 'customer'));
  booked.forEach((r) => add(r.invitee_user_id, 'booked'));
  hired.forEach((r) => add(r.user_id, 'hired'));
  wrote.forEach((r) => r.room.member.forEach((m) => add(m.user_id, 'messaged')));
  connections.forEach((r) => add(r.requester_id === senderId ? r.addressee_id : r.requester_id, 'connection'));
  return known;
}

/** Subtotal of line items, in cents. */
function subtotalOf(lineItems) {
  return lineItems.reduce((sum, item) => sum + item.amount_cents * (item.quantity || 1), 0);
}

/**
 * The tips and tax options a new invoice or pay-link asks for, checked against the business's switch. Answers
 * { tipsOn, taxCents }; throws the refusal.
 */
async function checkedTipsAndTax(businessId, { tipsOn = false, taxCents: tax = 0 }, subtotal) {
  const taxCents = Number(tax || 0);
  if ((tipsOn || taxCents > 0) && !(await isFeatureEnabled('business_invoice_tips', String(businessId)))) {
    throw fail(422, 'TIPS_UNAVAILABLE', "Tips and a tax line aren't available for this business yet.");
  }
  if (taxCents > subtotal * MAX_TAX_SHARE) {
    throw fail(422, 'VALIDATION', "Sales tax can't be more than the subtotal.", { field: 'tax_cents' });
  }
  return { tipsOn, taxCents };
}

/**
 * Pantopus's fee the business would pay on a sale of `subtotal` (before a tip; the payment fixes it), for the send
 * screen and the invoice row. A deposit balance needs its actual booking estimate before sending.
 */
async function feeEstimate(businessId, soldType, basis, subtotal, taxCents) {
  try {
    const priced = await stripeService.priceSale({ businessUserId: businessId, soldType, amountCents: subtotal, basis, taxCents });
    return priced.platformFeeCents;
  } catch (err) {
    if (soldType === 'booking') throw shared.paymentCheckFailed();
    logger.warn('Invoice fee estimate skipped', { businessId, error: err.message });
    return 0;
  }
}

/**
 * Whether the business may send this person a price or a bill: someone the recipient picker could offer, a person it
 * already knows, not just anyone whose id the sender has, not someone who has blocked it or the sender (or whom either
 * has blocked), and never someone on its own team. Throws when it can't be checked.
 *
 * Someone who hid from the business isn't in the picker, but `agreed`: they accepted the job this bills, and hiding
 * doesn't undo that; `asking`: a quote can go to one who has written to the business since.
 */
async function mayBeSentTo(businessId, senderId, recipient, options = {}) {
  return (await sendingRule(businessId, senderId, recipient, options)).allowed;
}

/**
 * mayBeSentTo's answer, and whether a bill it allows goes across a block (`acrossBlock`). Across a block nothing is
 * sent, but the bill of a job booked or accepted before the block (`bookedAt`, the founder's decision 7): it reaches the
 * customer in To pay, their Mail and one email, never as a card in a chat, which stays silent. Throws when it can't be checked.
 * @param {{ agreed?: boolean, asking?: boolean, bookedAt?: string|null }} [options]
 * @returns {Promise<{ allowed: boolean, acrossBlock: boolean }>}
 */
async function sendingRule(businessId, senderId, recipient, { agreed = false, asking = false, bookedAt = null } = {}) {
  const { isBlocked, isBlockedWithBusiness } = require('../blockService');
  const [known, blockedByCrew, blockedBySender, insider] = await Promise.all([
    agreed || knownInvoiceRecipients(businessId, senderId, recipient.id).then((people) => people.size > 0),
    // A block with an owner of the business stops a new price or bill. The bill of a job booked before goes as it always did.
    (bookedAt ? isBlocked : isBlockedWithBusiness)(recipient.id, businessId),
    isBlocked(recipient.id, senderId),
    shared.isBusinessInsider(businessId, recipient.id),
  ]);
  if (recipient.account_type === 'business' || insider) return { allowed: false, acrossBlock: false };
  if (blockedByCrew || blockedBySender) {
    if (!bookedAt) return { allowed: false, acrossBlock: true };
    // Someone who hid from the business and didn't agree to this job isn't billed for it, block or no block.
    if (!agreed && await hidFrom(businessId, recipient.id)) return { allowed: false, acrossBlock: true };
    const since = await firstBlockAt(recipient.id, [businessId, senderId]);
    return { allowed: Boolean(since) && Date.parse(since) > Date.parse(bookedAt), acrossBlock: true };
  }
  return { allowed: Boolean(known || (asking && await wroteSinceHiding(businessId, recipient.id))), acrossBlock: false };
}

/** When this customer took the business on for this task; null when they didn't, or the bill names none. Throws when unread. */
async function hiredAt(gigId, businessId, customerId) {
  if (!gigId) return null;
  const { data, error } = await supabaseAdmin.from('Gig').select('accepted_at')
    .eq('id', gigId).eq('user_id', customerId).eq('accepted_by', businessId).maybeSingle();
  if (error) throw error;
  return data?.accepted_at || null;
}

/** When the first block, either way, between this person and any of these accounts was made; null with none. Throws when unread. */
async function firstBlockAt(personId, otherIds) {
  const list = [...new Set(otherIds.filter(Boolean).map(String))].join(',');
  const { data, error } = await supabaseAdmin.from('UserBlock').select('created_at')
    .or(`and(blocker_user_id.eq.${personId},blocked_user_id.in.(${list})),and(blocked_user_id.eq.${personId},blocker_user_id.in.(${list}))`)
    .order('created_at', { ascending: true }).limit(1);
  if (error) throw error;
  return data?.[0]?.created_at || null;
}

/** Whether this person has hidden from the business. Throws when it can't be checked. */
async function hidFrom(businessId, personId) {
  const { data, error } = await supabaseAdmin.from('BusinessCustomer').select('hidden_at')
    .eq('business_user_id', businessId).eq('user_id', personId).maybeSingle();
  if (error) throw error;
  return Boolean(data?.hidden_at);
}

/** Whether someone who hid from the business has written to it since. Throws when it can't be checked. */
async function wroteSinceHiding(businessId, personId) {
  const { data: record, error } = await supabaseAdmin.from('BusinessCustomer').select('hidden_at')
    .eq('business_user_id', businessId).eq('user_id', personId).maybeSingle();
  if (error) throw error;
  if (!record?.hidden_at) return false;
  const { data: wrote, error: wroteError } = await supabaseAdmin.from('ChatMessage')
    .select('id, room:room_id!inner(type, member:ChatParticipant!inner(user_id))')
    .eq('user_id', personId).neq('type', 'system').gt('created_at', record.hidden_at)
    .eq('room.type', 'direct').eq('room.member.user_id', businessId).limit(1);
  if (wroteError) throw wroteError;
  return wrote.length > 0;
}

/** The account an invoice or quote is for: { id, name, username, account_type }, or null. */
async function readRecipient(recipientId) {
  const { data } = await supabaseAdmin.from('User').select('id, name, username, account_type').eq('id', recipientId).maybeSingle();
  return data || null;
}

async function senderName(businessId) {
  const { data } = await supabaseAdmin.from('User').select('name, username').eq('id', businessId).maybeSingle();
  return data?.name || data?.username || 'A business';
}

/**
 * The payer's notice of an unpaid invoice, once. Nothing is sent when either the recipient or the business has blocked
 * the other, or when that can't be checked. Never throws.
 */
async function notifyPayer(invoice, businessName = null) {
  try {
    const { recipient_user_id: payerId, business_user_id: businessId } = invoice;
    if (!['sent', 'viewed', 'overdue'].includes(invoice.status) || await require('../blockService').isBlocked(payerId, businessId)) return;
    await require('../notificationService').createNotification({
      userId: payerId,
      type: 'invoice_received',
      title: `${businessName || await senderName(businessId)} sent you an invoice`,
      body: `${shared.money(invoice.total_cents)}. Open it to see what it's for and to pay.`,
      link: `/app/invoice/${invoice.id}`,
      metadata: { invoice_id: invoice.id, business_id: businessId, amount_cents: invoice.total_cents },
      context: 'personal',
      idempotencyKey: `invoice-received:${invoice.id}`,
    });
  } catch (err) {
    logger.warn('Invoice notification skipped', { invoiceId: invoice.id, error: err.message });
  }
}

/**
 * An invoice sent again (the first answer was lost, or the server died sending it): the payer's notice, the bill in their
 * Mail and its card in the conversation. They get one of each, whatever the first send got to (SRV-7). The email goes
 * with the first send only. Never waits.
 */
function deliverAgain(invoice, { acrossBlock = false } = {}) {
  // Across a block: its bill in Mail only (the email went with the first send); no notice, no card in the chat.
  if (!acrossBlock) void notifyPayer(invoice);
  void invoiceBills.deliverBillSafe(invoice);
  if (!acrossBlock) void moneyCards.writeCard(invoice);
}

/** The id of the invoice a send makes: one for each business, sender and client_request_id (32 hex digits). */
function requestInvoiceId(businessId, userId, clientRequestId) {
  return createHash('sha256')
    .update(`pantopus:business-invoice:v1:${businessId.toLowerCase()}:${userId.toLowerCase()}:${clientRequestId.toLowerCase()}`)
    .digest('hex').slice(0, 32);
}

// How many invoices one request can make, each after the one before was voided (a quote's bill, sendInvoice).
const REQUEST_INVOICES = 16;

/**
 * Whether this request made `invoiceId`: under its first id, or (a quote's bill, sendInvoice) under the id that follows
 * one whose invoice was voided.
 */
function isRequestInvoice(invoiceId, businessId, userId, clientRequestId) {
  const wanted = String(invoiceId || '').replaceAll('-', '').toLowerCase();
  let id = requestInvoiceId(businessId, userId, clientRequestId);
  for (let step = 0; step < REQUEST_INVOICES; step += 1) {
    if (id === wanted) return true;
    id = requestInvoiceId(businessId, userId, id);
  }
  return false;
}

/**
 * Sends a named invoice. The caller has checked that the actor may (finance.manage). Answers { invoice, made }: made is
 * false when a retry with the same clientRequestId found the first one. Throws a refusal (statusCode, code, message).
 *
 * @param {object} opts
 * @param {'pantopus'|'own'|null} [opts.basis]  who brought the customer, when the caller already knows
 * @param {string} [opts.bookingId]  balance bill identified by the scheduling service
 * @param {'booking'} [opts.soldType]  only for a bill with a verified booking deposit
 * @param {object} [opts.columns]  more of the row, e.g. what it is the bill of
 * @param {boolean} [opts.agreed]  the customer accepted the job this bills (see mayBeSentTo)
 * @param {(invoice: object) => Promise<void>} [opts.onMade]  runs once the row is saved, before anyone hears of it; when
 *   it throws the invoice is voided and nobody does. A retry that finds the invoice unpaid runs it again first, so it
 *   must be safe to run twice
 */
async function sendInvoice({
  businessId, actorId: userId, recipientId: recipient_user_id, gigId: gig_id = null, lineItems: line_items, dueDate: due_date = null,
  memo = null, clientRequestId: client_request_id = null, tipsOn: wantsTips = false, taxCents: wantsTax = 0,
  basis: knownBasis = null, soldType = null, columns = {}, agreed = false, onMade = null, bookedAt = null, bookingId = null,
}) {
  const recipient = await readRecipient(recipient_user_id);
  if (!recipient) throw fail(404, 'RECIPIENT_NOT_FOUND', 'Recipient not found');
  // 422 (not 403) so clients show this message, which doesn't say which; a failed check refuses too. `bookedAt`: when the
  // job this bills was booked or accepted, so that one from before a block can still be billed (sendingRule).
  const { allowed, acrossBlock } = await sendingRule(businessId, userId, recipient, { agreed, bookedAt: bookedAt || await hiredAt(gig_id, businessId, recipient_user_id) });
  if (!allowed) throw fail(422, undefined, 'Unable to send an invoice to this person.');

  const subtotal_cents = subtotalOf(line_items);
  const { tipsOn, taxCents } = await checkedTipsAndTax(businessId, { tipsOn: wantsTips, taxCents: wantsTax }, subtotal_cents);

  // A send keeps its identity through an uncertain reply: a retry with the same client_request_id answers with the
  // invoice the first attempt made, and the recipient is notified once. Scoped to the business and the sender, using
  // the existing primary key for races.
  let requestId = client_request_id ? requestInvoiceId(businessId, userId, client_request_id) : null;
  const readRequestInvoice = async () => {
    const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('*').eq('id', requestId).maybeSingle();
    if (error) throw error;
    return data;
  };
  const sameId = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
  const itemsKey = (items) => JSON.stringify((items || []).map((item) => [item.description, item.amount_cents, item.quantity || 1]));
  const acknowledgeRetry = async (existing) => {
    const sameInvoice = sameId(existing.business_user_id, businessId)
      && sameId(existing.recipient_user_id, recipient_user_id)
      && sameId(existing.gig_id, gig_id)
      && sameId(existing.quote_id, columns.quote_id)
      && itemsKey(existing.line_items) === itemsKey(line_items)
      && (existing.due_date ? Date.parse(existing.due_date) : null) === (due_date ? new Date(due_date).getTime() : null)
      && (existing.memo || null) === (memo || null)
      && Boolean(existing.tips_on) === tipsOn && (existing.tax_cents || 0) === taxCents;
    if (!sameInvoice) throw fail(409, 'INVOICE_REQUEST_REUSED', 'This invoice request was already used for a different invoice.');
    // One that was voided since is answered as it is; nobody is sent it again.
    if (existing.status === 'void') return { invoice: existing, made: false };
    // The first send may still be at its onMade step, or have stopped before it: done here too, before anyone hears. When
    // it refuses, nobody does; voiding the invoice is left to the send that made it.
    if (onMade && ['sent', 'viewed', 'overdue'].includes(existing.status)) await onMade(existing);
    deliverAgain(existing, { acrossBlock });
    return { invoice: existing, made: false };
  };
  // A quote's bill that was voided wasn't sent (onMade failed), or was taken back since: sending it makes another.
  const unsent = (existing) => Boolean(columns.quote_id) && existing?.status === 'void';
  let earlier = requestId ? await readRequestInvoice() : null;
  for (let voided = 1; unsent(earlier); voided += 1) {
    if (voided >= REQUEST_INVOICES) throw fail(409, 'INVOICE_REQUEST_REUSED', 'This bill was sent and taken back too many times. Close it and start again.');
    requestId = requestInvoiceId(businessId, userId, requestId);
    earlier = await readRequestInvoice();
  }
  if (earlier) return acknowledgeRetry(earlier);

  if (subtotal_cents < invoicePayments.MIN_CARD_CENTS) throw fail(400, 'INVOICE_TOO_SMALL', 'An invoice must come to at least $0.50.');
  if (subtotal_cents + taxCents > invoicePayments.MAX_INVOICE_CENTS) {
    throw fail(400, 'INVOICE_TOO_LARGE', "An invoice can't come to more than $999,999.99.");
  }
  // Paid only into the business's own payout account (W4).
  if (!(await shared.payoutAccountReady(businessId))) {
    throw fail(409, 'PAYOUTS_NOT_READY', 'Set up payouts for this business before sending invoices.');
  }

  // The fee comes out of the business's share; the customer pays the subtotal and its tax (and a tip, if they add one).
  const basis = soldType != null ? shared.bookingBasis(soldType, knownBasis)
    : knownBasis || await shared.feeBasisFor({ businessUserId: businessId, customerUserId: recipient_user_id, gigId: gig_id });
  const fee_cents = await feeEstimate(businessId, soldType ?? 'invoice', basis, subtotal_cents, taxCents);
  const invoiceRow = {
    business_user_id: businessId,
    recipient_user_id,
    gig_id: gig_id || null,
    line_items,
    subtotal_cents,
    tax_cents: taxCents,
    tips_on: tipsOn,
    fee_cents,
    fee_basis: basis,
    total_cents: subtotal_cents + taxCents,
    currency: 'usd',
    status: 'sent',
    due_date: due_date || null,
    memo: memo || null,
    way_in: 'invoice',
    started_by: 'business',
    ...columns,
  };
  const { data: invoice, error: insertErr } = await (requestId
    ? supabaseAdmin.from('BusinessInvoice').upsert({ ...invoiceRow, id: requestId }, { onConflict: 'id', ignoreDuplicates: true })
    : supabaseAdmin.from('BusinessInvoice').insert(invoiceRow))
    .select()
    .maybeSingle();
  if (insertErr) {
    // The quote already has its bill (one standing invoice of each part).
    if (insertErr.code === '23505' && columns.quote_id) throw fail(409, 'QUOTE_ALREADY_BILLED', 'The final bill was already sent.');
    logger.error('Invoice creation failed', { error: insertErr.message });
    throw fail(500, 'INSERT_FAILED', 'Failed to create invoice');
  }
  if (!invoice) {
    // A concurrent retry of the same send inserted it first.
    const existing = requestId ? await readRequestInvoice() : null;
    if (existing && !unsent(existing)) return acknowledgeRetry(existing);
    logger.error('Invoice creation returned no row', { businessId });
    throw fail(500, 'INSERT_FAILED', 'Failed to create invoice');
  }
  if (onMade) {
    try {
      await onMade(invoice);
    } catch (err) {
      if (!columns.quote_id) {
        if (await shared.voidUnlinkedBookingBill(bookingId, businessId, invoice.id)) {
          void invoiceBills.onInvoiceVoid(invoice.id);
        }
      } else {
        // A quote's final invoice has its own attachment contract.
        const { error } = await supabaseAdmin.from('BusinessInvoice').update({ status: 'void' }).eq('id', invoice.id).in('status', ['sent', 'viewed', 'overdue']);
        if (error) logger.error('Unsent invoice not voided', { invoiceId: invoice.id, error: error.message });
        // A retry that ran beside this send may have put its bill in the payer's Mail already: it reads Void.
        if (!error) void invoiceBills.onInvoiceVoid(invoice.id);
      }
      throw err;
    }
  }
  void audit({ businessUserId: businessId, actorUserId: userId, action: 'finance.invoice_send', targetType: 'BusinessInvoice',
    targetId: invoice.id, metadata: { total_cents: invoice.total_cents, tips_on: tipsOn } });

  const name = await senderName(businessId);
  // A bill, a window envelope, goes to the payer's Mail and follows the morning delivery rule (Mail tab, SRV-7).
  void invoiceBills.deliverBillSafe(invoice);
  if (acrossBlock) {
    // A job's bill across a block (sendingRule): To pay, Mail and one email; no notice and no card in the chat.
    void moneyEmails.sendArrivalEmail(invoice, { senderName: name, whatFor: moneyCards.whatFor(invoice), acrossBlock: true })
      .catch((err) => logger.warn('Invoice email skipped', { invoiceId: invoice.id, error: err.message }));
    return { invoice, made: true };
  }
  void notifyPayer(invoice, name);
  // The invoice's card in the conversation between the two, and one email to the payer (money loop). Only this call,
  // the one that made the invoice, does either; a retry finds the first card.
  void moneyCards.writeCard(invoice).then(async () => {
    await moneyEmails.sendArrivalEmail(invoice, { senderName: name, whatFor: moneyCards.whatFor(invoice) });
  }).catch((err) => logger.warn('Invoice card or email skipped', { invoiceId: invoice.id, error: err.message }));

  return { invoice, made: true };
}

module.exports = {
  MAX_TAX_SHARE, NOT_AN_UNPAID_COUNTER_ROW, NOT_AN_UNPAID_DEPOSIT, NOT_AN_UNCHARGED_VISIT, knownInvoiceRecipients, subtotalOf, checkedTipsAndTax,
  feeEstimate, mayBeSentTo, hidFrom, readRecipient, requestInvoiceId, isRequestInvoice, deliverAgain, sendInvoice,
};
