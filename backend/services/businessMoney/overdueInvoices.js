'use strict';

/**
 * A business's invoice whose due day has passed (Phase A, PA-04), once a day:
 *
 *   1. It is marked 'overdue'. The status only says so: it is paid, voided and refunded exactly as before.
 *   2. Its customer gets one polite reminder (a notice in the app and an email; a pay-link, its email again), and the
 *      business's money people are told it is overdue. Once per invoice, ever: `overdue_notified_at` is claimed before
 *      anything is sent, and let go only when nothing could be. Somebody who deleted their account gets none (`forget`).
 *
 * Only a bill a business sent someone: a named invoice (a booking's or a quote's final bill included) or a pay-link. Never
 * a counter payment or a deposit the customer started and left, a check at a plan, or a person's request.
 *
 * The cut-off: nobody is written to about an invoice more than REMIND_WITHIN_DAYS past its due day. The first run on a
 * database with old unpaid invoices marks them and stays quiet, and so does a run after the job was off for long.
 *
 * Nothing is sent across a block, to an address that stopped this business's requests, or while the business can't take a
 * card payment. Left for tomorrow: an invoice whose payment is going through right now, one sent since the due day's end (it
 * was late when it went out), and a pay-link whose address has had enough payment emails today.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const shared = require('./shared');
const invoicePayments = require('./invoicePayments');

const REMIND_WITHIN_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
// A due day is kept as midnight UTC of that day. Ten hours into the next day it has ended everywhere in the US.
const DAY_ENDED_MS = 10 * 60 * 60 * 1000;
const PAGE = 200;
// In place of the time it was told: its customer is never reminded (forget), and its business is still told.
const NO_REMINDER = '1970-01-01T00:00:00.000Z';
// A reminder that is on its way right now: one that fails is released, and must not open what `forget` closed.
const CLAIM_MS = 10 * 60 * 1000;
const COLUMNS = 'id, business_user_id, recipient_user_id, recipient_email, total_cents, line_items, memo, due_date, status, way_in, '
  + 'pay_link_token, payment_id, overdue_notified_at';

/** Bills a business sent: not a counter payment, a person's request, a plan's check, a quote's deposit or a Crew Day's card hold.
 * Nor one whose customer left: there is nobody to remind, and the business was told. */
const sentByBusiness = (query) => query.is('recipient_left_at', null).is('plan_post_id', null).is('crew_day_booking_id', null).or('way_in.is.null,way_in.in.(invoice,pay_link)')
  .or('quote_part.is.null,quote_part.neq.deposit');

/** The start (UTC) of the first day that hasn't ended yet: anything due before it is past due. */
function pastDueBefore(now) {
  return new Date(Math.floor((now.getTime() - DAY_ENDED_MS) / DAY_MS) * DAY_MS);
}

/** "Dec 10": the due day as the invoice shows it everywhere. */
const dueDay = (invoice) => shared.dayText(invoice.due_date, 'UTC');

async function markOverdue(before) {
  const { data, error } = await sentByBusiness(supabaseAdmin.from('BusinessInvoice').update({ status: 'overdue' })
    .in('status', ['sent', 'viewed']).lt('due_date', before.toISOString())).select('id');
  if (error) throw new Error(`Failed to mark overdue invoices: ${error.message}`);
  return (data || []).length;
}

/** True when its payment turned out to be through, or is going through now: no reminder today. */
async function beingPaid(invoice) {
  if (!invoice.payment_id) return false;
  const result = await invoicePayments.finalize(invoice.id, { source: 'overdue_sweep' });
  return result.outcome !== 'not_paid' || ['authorized', 'capture_pending'].includes(result.paymentStatus);
}

/** Whoever can be reminded of it: { account } or { email }, null for nobody, or { later: true }. Throws when a block can't be checked. */
async function whoToRemind(invoice) {
  if (invoice.recipient_user_id) {
    const blocked = await require('../blockService').isBlocked(invoice.recipient_user_id, invoice.business_user_id);
    return blocked ? null : { account: invoice.recipient_user_id };
  }
  if (!invoice.pay_link_token || !invoice.recipient_email) return null;
  const held = await require('./payLinks').emailHeld(invoice.recipient_email, invoice.business_user_id);
  if (held === 'too_many') return { later: true };
  return held ? null : { email: invoice.recipient_email };
}

/** The customer's one reminder. Answers true when it reached them by the app or by email. */
async function remindCustomer(invoice, who, businessName) {
  if (who.email) return (await require('./payLinks').sendPayLinkEmail(invoice, { isReminder: true })).sent === true;
  const amount = shared.money(invoice.total_cents);
  const notice = await require('../notificationService').createNotification({
    userId: who.account,
    type: 'invoice_overdue',
    title: `${amount} to ${businessName} was due ${dueDay(invoice)}`,
    body: 'A friendly reminder: this invoice isn\'t paid yet.',
    link: `/app/invoice/${invoice.id}`,
    metadata: { invoice_id: invoice.id, business_id: invoice.business_user_id, amount_cents: invoice.total_cents },
    context: 'personal',
    idempotencyKey: `invoice-overdue:${invoice.id}`,
  }).catch((err) => {
    logger.warn('overdueInvoices.notice_skipped', { invoiceId: invoice.id, error: err.message });
    return null;
  });
  const { data: prefs } = await supabaseAdmin.from('MailPreferences').select('email_notifications').eq('user_id', who.account).maybeSingle();
  const email = prefs?.email_notifications === false ? { sent: false }
    : await require('../moneyEmails').sendArrivalEmail(invoice, {
      senderName: businessName, whatFor: require('../moneyCards').whatFor(invoice), wasDueText: dueDay(invoice),
    });
  return Boolean(notice) || email.sent;
}

/** "Dana L.'s $80.00 invoice is overdue", to the business's finance staff. */
async function tellBusiness(invoice, reminded) {
  const who = invoice.recipient_user_id ? await shared.payerShortName(invoice.recipient_user_id) : null;
  const amount = shared.money(invoice.total_cents);
  await require('../businessNotifications').notifyBusinessTeam(invoice.business_user_id, {
    permissions: ['finance.view'],
    type: 'invoice_overdue',
    title: who ? `${who}'s ${amount} invoice is overdue` : `A ${amount} payment link is overdue`,
    body: `It was due ${dueDay(invoice)}. ${reminded ? 'We sent them one reminder.'
      : who || invoice.recipient_email ? "We didn't send a reminder." : 'Share the link with them again.'}`,
    icon: '🧾',
    link: `/app/businesses/${invoice.business_user_id}/dashboard?tab=money`,
    metadata: { invoice_id: invoice.id, business_id: invoice.business_user_id, amount_cents: invoice.total_cents },
    idempotencyKeyPrefix: `invoice-overdue:${invoice.id}`,
  });
}

/** One overdue invoice: claimed, then its customer and its business told. Answers 'reminded', 'told' (the business only) or null. */
async function tell(invoice) {
  if (!(await shared.payoutAccountReady(invoice.business_user_id))) return null;
  if (await beingPaid(invoice)) return null;
  const closed = Boolean(invoice.overdue_notified_at);
  const who = closed ? null : await whoToRemind(invoice);
  if (who?.later) return null;
  const mark = new Date().toISOString();
  const claim = supabaseAdmin.from('BusinessInvoice').update({ overdue_notified_at: mark }).eq('id', invoice.id).eq('status', 'overdue');
  const { data: claimed, error } = await (closed ? claim.eq('overdue_notified_at', NO_REMINDER) : claim.is('overdue_notified_at', null)).select('id');
  if (error) throw new Error(error.message);
  if (!claimed?.length) return null;
  const reminded = who ? await remindCustomer(invoice, who, await invoicePayments.businessNameOf(invoice.business_user_id)) : false;
  if (who && !reminded) {
    // Nothing reached them (the mail server is down): tomorrow's run tries again, until the cut-off.
    const { error: releaseError } = await supabaseAdmin.from('BusinessInvoice').update({ overdue_notified_at: null })
      .eq('id', invoice.id).eq('overdue_notified_at', mark);
    if (releaseError) logger.warn('overdueInvoices.claim_not_released', { invoiceId: invoice.id, error: releaseError.message });
    return null;
  }
  await tellBusiness(invoice, reminded);
  return reminded ? 'reminded' : 'told';
}

/** The day's run. Answers { marked, reminded, told }. One invoice that fails never stops the others. */
async function sweep({ now = new Date() } = {}) {
  const before = pastDueBefore(now);
  const outcome = { marked: await markOverdue(before), reminded: 0, told: 0 };
  const since = new Date(before.getTime() - REMIND_WITHIN_DAYS * DAY_MS).toISOString();
  let after = null;
  for (;;) {
    let query = sentByBusiness(supabaseAdmin.from('BusinessInvoice').select(COLUMNS).eq('status', 'overdue').or(`overdue_notified_at.is.null,overdue_notified_at.eq.${NO_REMINDER}`)
      .gte('due_date', since).lt('due_date', before.toISOString()).lt('created_at', before.toISOString())).order('id').limit(PAGE);
    if (after) query = query.gt('id', after);
    const { data, error } = await query;
    if (error) throw new Error(`Failed to read overdue invoices: ${error.message}`);
    for (const invoice of data || []) {
      try {
        const done = await tell(invoice);
        if (done) outcome[done] += 1;
      } catch (err) {
        logger.warn('overdueInvoices.item_failed', { invoiceId: invoice.id, error: err.message });
      }
    }
    if ((data || []).length < PAGE) return outcome;
    after = data[data.length - 1].id;
  }
}

/**
 * Somebody deletes their account: the payment links emailed to this address of theirs send it no reminder any more. The business typed the address,
 * so it stays on the link, and the business still hears that it is overdue. Throws when that can't be written.
 */
async function forget(email) {
  if (!email) return;
  const justClaimed = new Date(Date.now() - CLAIM_MS).toISOString();
  const { error } = await supabaseAdmin.from('BusinessInvoice').update({ overdue_notified_at: NO_REMINDER })
    .eq('recipient_email', String(email).trim().toLowerCase()).not('pay_link_token', 'is', null).in('status', ['sent', 'viewed', 'overdue'])
    .or(`overdue_notified_at.is.null,overdue_notified_at.gt.${justClaimed}`);
  if (error) throw error;
}

module.exports = { sweep, forget, pastDueBefore, REMIND_WITHIN_DAYS };
