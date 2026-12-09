'use strict';

/**
 * Who hears of a quote: the customer when one arrives (a notice that opens the conversation, and one email), the
 * business's quote people when it is answered, the customer again if an accepted job is called off. Each once, whoever retries. Never throws: a quote stands whether or not
 * a notice went out. Nothing goes to anyone across a block.
 */

const logger = require('../../utils/logger');
const { money } = require('../businessMoney/shared');

const TEAM = ['quotes.manage'];
// Who runs the business's bookings: the permission scheduling asks of them.
const BOOKINGS = 'bookings.manage';
// The conversation; or, once it is gone, where conversations are.
const customerLink = (quote) => (quote.room_id ? `/chat/${quote.room_id}` : '/app/chat');
const teamLink = (quote) => (quote.room_id ? `/app/businesses/${quote.business_user_id}/chat/${quote.room_id}` : `/app/businesses/${quote.business_user_id}/dashboard`);

async function acrossBlock(quote) {
  return require('../blockService').isBlocked(quote.customer_user_id, quote.business_user_id);
}

/** A quote arrived: the customer's notice and its email. */
async function quoteArrived(quote, businessName) {
  try {
    if (await acrossBlock(quote)) return;
    const changed = Boolean(quote.replaces_quote_id);
    await require('../notificationService').createNotification({
      userId: quote.customer_user_id,
      type: 'quote_received',
      title: changed ? `${businessName} changed your quote to ${money(quote.total_cents)}` : `${businessName} sent you a quote for ${money(quote.total_cents)}`,
      body: quote.title,
      link: customerLink(quote),
      // user_id is the sender: lists and counts leave the notice out across a later block.
      metadata: { quote_id: quote.id, room_id: quote.room_id, business_id: quote.business_user_id, user_id: quote.business_user_id, amount_cents: quote.total_cents },
      context: 'personal',
      idempotencyKey: `quote-received:${quote.id}`,
    });
    await require('../moneyEmails').sendQuoteEmail(quote, { senderName: businessName });
  } catch (err) {
    logger.warn('quoteNotices.arrival_skipped', { quoteId: quote.id, error: err.message });
  }
}

/** The business called off a job the customer had accepted. (A quote taken back before that says so on its card.) */
async function jobCancelled(quote, businessName) {
  try {
    if (await acrossBlock(quote)) return;
    await require('../notificationService').createNotification({
      userId: quote.customer_user_id,
      type: 'quote_cancelled',
      title: `${businessName} cancelled: ${quote.title}`,
      body: 'Open your messages to ask about it.',
      link: customerLink(quote),
      metadata: { quote_id: quote.id, room_id: quote.room_id, business_id: quote.business_user_id, user_id: quote.business_user_id },
      context: 'personal',
      idempotencyKey: `quote-cancelled:${quote.id}`,
    });
  } catch (err) {
    logger.warn('quoteNotices.cancel_skipped', { quoteId: quote.id, error: err.message });
  }
}

async function tellTeam(quote, { type, title, body, permissions = TEAM }) {
  try {
    if (await acrossBlock(quote)) return;
    await require('../businessNotifications').notifyBusinessTeam(quote.business_user_id, {
      permissions,
      type,
      title,
      body,
      icon: '🧾',
      link: teamLink(quote),
      metadata: { quote_id: quote.id, room_id: quote.room_id, business_id: quote.business_user_id, user_id: quote.customer_user_id, amount_cents: quote.total_cents },
      idempotencyKeyPrefix: `${type.replaceAll('_', '-')}:${quote.id}`,
    });
  } catch (err) {
    logger.warn('quoteNotices.team_skipped', { quoteId: quote.id, type, error: err.message });
  }
}

async function customerName(quote) {
  const { people, accounts } = await require('../moneyCards').partiesFor([{ business_user_id: quote.customer_user_id }]);
  return require('../moneyCards').partyOf(quote.customer_user_id, people, accounts).name;
}

/**
 * The customer accepted. With a deposit this one notice also says it was paid, so it goes to the people who hear of
 * payments too and the invoice's own "paid" notice isn't sent beside it.
 */
async function quoteAccepted(quote, { depositCents = 0 } = {}) {
  const name = await customerName(quote);
  const paid = depositCents === quote.total_cents ? ` and paid ${money(depositCents)}` : ` and paid the ${money(depositCents)} deposit`;
  await tellTeam(quote, {
    type: 'quote_accepted',
    title: `${name} accepted your quote${depositCents > 0 ? paid : ''}`,
    body: `${quote.title}, ${money(quote.total_cents)}`,
    permissions: depositCents > 0 ? [...TEAM, 'finance.view'] : TEAM,
  });
}

async function quoteDeclined(quote) {
  await tellTeam(quote, {
    type: 'quote_declined',
    title: `${await customerName(quote)} declined your quote`,
    body: quote.decline_reason ? `${quote.title}, ${money(quote.total_cents)}. "${quote.decline_reason}"` : `${quote.title}, ${money(quote.total_cents)}`,
  });
}

/**
 * An accepted quote's visit isn't on the calendar and nothing took its time: it couldn't be put there (`unavailable`), or
 * the time had passed when the quote was accepted (`past`). The people who run the business's bookings hear, once.
 */
async function visitNotBooked(quote, reason) {
  const { DateTime } = require('luxon');
  const { businessTimeZone } = require('../businessMoney/shared');
  // The zone the quote's card shows its time in: a business that hasn't said where it is reads 'UTC' here.
  const known = await businessTimeZone(quote.business_user_id);
  const zone = require('./quoteCards').zoneOf({ time_zone: known === 'UTC' ? null : known });
  const when = DateTime.fromISO(quote.start_at, { zone }).setLocale('en-US').toFormat("ccc, LLL d 'at' h:mm a").replace(/[  ]/g, ' ');
  const name = await customerName(quote);
  await tellTeam(quote, {
    type: 'quote_visit_not_booked',
    title: reason === 'past' ? `Pick another time with ${name}` : `Add ${name}'s visit to your calendar`,
    body: reason === 'past' ? `They accepted your quote, but ${when} had already passed.`
      : `They accepted your quote for ${when}, but it couldn't be put on your calendar.`,
    permissions: [BOOKINGS],
  });
}

/** The business unscheduled the job's visit: the customer hears the job is still on. Once for each visit. */
async function visitUnscheduled(quote, businessName) {
  try {
    if (await acrossBlock(quote)) return;
    await require('../notificationService').createNotification({
      userId: quote.customer_user_id,
      type: 'quote_visit_unscheduled',
      title: `${businessName} unscheduled your visit`,
      body: `${quote.title} is still on. They'll book a new time with you.`,
      link: customerLink(quote),
      metadata: { quote_id: quote.id, room_id: quote.room_id, business_id: quote.business_user_id, user_id: quote.business_user_id, booking_id: quote.booking_id || null },
      context: 'personal',
      idempotencyKey: `quote-visit-unscheduled:${quote.id}:${quote.booking_id || 'visit'}`,
    });
  } catch (err) {
    logger.warn('quoteNotices.unscheduled_skipped', { quoteId: quote.id, error: err.message });
  }
}

/** The customer called off the job (its visit was unscheduled): the team hears, and what of the deposit came back. */
async function cancelledByCustomer(quote, { refundedCents = 0 } = {}) {
  await tellTeam(quote, {
    type: 'quote_cancelled_by_customer',
    title: `${await customerName(quote)} cancelled the job`,
    body: refundedCents > 0 ? `${quote.title}. Their ${money(refundedCents)} deposit was refunded.` : `${quote.title}.`,
    permissions: refundedCents > 0 ? [...TEAM, 'finance.view'] : TEAM,
  });
}

module.exports = { quoteArrived, jobCancelled, quoteAccepted, quoteDeclined, visitNotBooked, visitUnscheduled, cancelledByCustomer };
