'use strict';

/**
 * The invoices and requests sent to a person, as the payer sees them: GET /api/businesses/invoices/received and the pay
 * screen (routes/businessMoney.js), and the bills in "Needs you" (ai/needsYouToday.js).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const moneyCards = require('../moneyCards');
const { NOT_AN_UNPAID_COUNTER_ROW, NOT_AN_UNPAID_DEPOSIT, NOT_AN_UNCHARGED_VISIT } = require('./invoices');

// What the payer may see of an invoice: never the staff's note, the address a link was emailed to, the link's
// secret, or who holds its checkout.
const PAYER_HIDDEN = ['pay_link_token', 'recipient_email', 'customer_label', 'checkout_payer_id', 'checkout_hold_until',
  'offer_redemption_id', 'fee_cents', 'fee_basis', 'after_paid_at', 'repeat_ids', 'guest_token_hash', 'claimed_by_user_id', 'crew_day_link_id', 'crew_day_booking_id', 'crew_visit_terms', 'business_order_id'];
function payerView(invoice) {
  const out = { ...invoice };
  for (const key of PAYER_HIDDEN) delete out[key];
  return out;
}

/**
 * The payer's rows as the To pay list and the pay screen show them (money loop): `kind` ('invoice' from a business,
 * 'request' from a person), `from` (who asked, by their chat name: a person's Local Profile, never the private
 * account's name), and the card's `state` and `label` for the payer. For a person's request `business` carries `from`
 * too, so an app that only reads `business` (the store apps) shows a readable name.
 */
async function payerRows(invoices) {
  const rows = invoices || [];
  if (rows.length === 0) return [];
  const [{ people, accounts }, returned] = await Promise.all([moneyCards.partiesFor(rows), moneyCards.returnedOf(rows)]);
  return rows.map((inv) => {
    const out = payerView(inv);
    const from = moneyCards.partyOf(inv.business_user_id, people, accounts);
    const state = moneyCards.stateOf(inv);
    out.kind = moneyCards.kindOf(inv);
    out.from = from;
    out.state = state;
    // Also when their bank sent a refund back: what reached them, and `refund_note` about the rest.
    Object.assign(out, moneyCards.payerWords(inv, state, returned.get(inv.payment_id)));
    if (moneyCards.isPersonRow(inv)) {
      out.business = { id: from.id, name: from.name, username: from.username, profile_picture_url: from.profile_picture_url };
    }
    return out;
  });
}

/**
 * One page of the invoices sent to this person. To pay (money loop): state 'owed' lists what is owed now, oldest due
 * first; 'paid' what was paid, newest first. Without it, both, newest first (the store apps). Paid ones include those
 * refunded in full since (void, with when they were paid kept); one called off before it was paid is in none of them.
 * Throws when the list can't be read (`listUnread` on the error).
 * @returns {Promise<{ invoices: object[], total: number }>}
 */
async function listReceived(userId, { page = 1, pageSize = 20, state = null } = {}) {
  let query = supabaseAdmin
    .from('BusinessInvoice')
    .select('*, business:business_user_id(id, name, username, profile_picture_url)', { count: 'exact' })
    .eq('recipient_user_id', userId)
    .in('status', state === 'owed' ? ['sent', 'viewed', 'overdue'] : state === 'paid' ? ['paid', 'void'] : ['sent', 'viewed', 'overdue', 'paid', 'void'])
    // A check at a plan (Plans for the holidays B5) is paid on the plan, never listed as an invoice.
    .is('plan_post_id', null)
    .or(NOT_AN_UNPAID_COUNTER_ROW)
    .or(NOT_AN_UNPAID_DEPOSIT)
    .or(NOT_AN_UNCHARGED_VISIT)
    // A person's Pay (money loop) is never owed and never listed here: its card in the chat is its record.
    .or('way_in.is.null,way_in.neq.person_pay');
  if (state === 'paid') query = query.not('paid_at', 'is', null);
  else if (!state) query = query.or('status.neq.void,paid_at.not.is.null');
  if (state === 'owed') {
    query = query.order('due_date', { ascending: true, nullsFirst: false }).order('created_at', { ascending: true });
  } else if (state === 'paid') {
    query = query.order('paid_at', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false });
  } else {
    query = query.order('created_at', { ascending: false });
  }
  const { data: invoices, error, count } = await query.range((page - 1) * pageSize, page * pageSize - 1);
  if (error) throw Object.assign(new Error(error.message), { listUnread: true });
  return { invoices: await payerRows(invoices), total: count || 0 };
}

module.exports = { listReceived, payerRows, payerView };
