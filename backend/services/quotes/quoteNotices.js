'use strict';

/**
 * Who hears of a quote: the customer when one arrives (a notice that opens the conversation, and one email), the
 * business's quote people when it is answered, the customer again if an accepted job is called off. Each once, whoever retries. Never throws: a quote stands whether or not
 * a notice went out. Nothing goes to anyone across a block, but a cancelled job's notice (jobCancelled).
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

/** The notice's first line. `changed` (quotes.whatChanged): what is new in a quote that replaces another. */
function arrivalTitle(businessName, price, changed) {
  if (!changed) return `${businessName} sent you a quote for ${price}`;
  if (changed.price) return `${businessName} changed your quote to ${price}`;
  return changed.goodUntil ? `Your quote from ${businessName} for ${price} is now good until ${changed.goodUntil}` : `${businessName} changed your quote. The price is still ${price}`;
}

/** A quote arrived: the customer's notice and its email. No email when only its last day is new: that one says "sent you a quote". */
async function quoteArrived(quote, businessName, changed = null) {
  try {
    if (await acrossBlock(quote)) return;
    await require('../notificationService').createNotification({
      userId: quote.customer_user_id,
      type: 'quote_received',
      title: arrivalTitle(businessName, money(quote.total_cents), changed),
      body: quote.source_gig_id ? `They saw your task on Pantopus. ${quote.title}` : quote.title,
      link: customerLink(quote),
      // user_id is the sender: lists and counts leave the notice out across a later block.
      metadata: { quote_id: quote.id, room_id: quote.room_id, business_id: quote.business_user_id, user_id: quote.business_user_id, amount_cents: quote.total_cents },
      context: 'personal',
      idempotencyKey: `quote-received:${quote.id}`,
    });
    if (!changed?.goodUntil) await require('../moneyEmails').sendQuoteEmail(quote, { senderName: businessName });
  } catch (err) {
    logger.warn('quoteNotices.arrival_skipped', { quoteId: quote.id, error: err.message });
  }
}

/**
 * The business called off a job the customer had accepted. (A quote taken back before that says so on its card.) A
 * cancellation reaches them across a block too (the founder's decision 7), so it names no sender (`user_id`), which
 * would leave it out of their list there.
 */
async function jobCancelled(quote, businessName) {
  try {
    await require('../notificationService').createNotification({
      userId: quote.customer_user_id,
      type: 'quote_cancelled',
      title: `${businessName} cancelled: ${quote.title}`,
      body: 'Open your messages to ask about it.',
      link: customerLink(quote),
      metadata: { quote_id: quote.id, room_id: quote.room_id, business_id: quote.business_user_id },
      context: 'personal',
      idempotencyKey: `quote-cancelled:${quote.id}`,
    });
  } catch (err) {
    logger.warn('quoteNotices.cancel_skipped', { quoteId: quote.id, error: err.message });
  }
}

/**
 * A notice to the business's team, once for its key. Answers false when one couldn't be saved. Never throws.
 * @param {boolean} [notice.gone]  the quote and its chat are no more: nothing in the notice leads to them
 */
async function tellTeam(quote, { type, title, body, permissions = TEAM, key = null, metadata = {}, evenAcrossBlock = false, gone = false }) {
  try {
    if (!evenAcrossBlock && await acrossBlock(quote)) return true;
    await require('../businessNotifications').notifyBusinessTeam(quote.business_user_id, {
      permissions,
      type,
      title,
      body,
      icon: '🧾',
      link: teamLink(gone ? { business_user_id: quote.business_user_id } : quote),
      metadata: gone ? { business_id: quote.business_user_id, amount_cents: quote.total_cents }
        : { quote_id: quote.id, room_id: quote.room_id, business_id: quote.business_user_id, user_id: quote.customer_user_id, amount_cents: quote.total_cents, ...metadata },
      idempotencyKeyPrefix: `${type.replaceAll('_', '-')}:${quote.id}${key ? `:${key}` : ''}`,
      orThrow: true,
    });
    return true;
  } catch (err) {
    logger.warn('quoteNotices.team_skipped', { quoteId: quote.id, type, error: err.message });
    return false;
  }
}

async function customerName(quote) {
  // The business reads its customer's whole name (utils/shownNames.js), once they are one.
  const because = require('./quoteCards').onlyFromTask(quote) ? null : 'madeWithABusiness';
  return require('../chatPeople').nameFor(null, quote.customer_user_id, 'Pantopus member', { because });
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
  const { businessClock } = require('../businessMoney/shared');
  const zone = await businessClock(quote.business_user_id);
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

/** The customer said where a visit to them is: the people who run bookings hear, never the address itself in a notice. */
async function visitAddressAdded(quote, visit, { changed }) {
  const name = await customerName(quote).catch(() => 'The customer');
  await tellTeam(quote, {
    type: 'quote_visit_address',
    title: `${name} ${changed ? 'changed' : 'added'} their address`,
    body: `${quote.title}. It's on the visit in your bookings.`,
    permissions: [BOOKINGS],
    key: `${visit.id}:${changed ? new Date().toISOString().slice(0, 16) : 'first'}`,
    metadata: { booking_id: visit.id },
  });
}

/** The customer's Cancel job & get refund on a notice: what it does, its words, and its confirmation (as on the card). */
const cancelJobButton = (heldCents) => ({ action: 'cancel_job', cancel_job_text: 'Cancel job & get refund', cancel_text: `You get ${money(heldCents)} back.` });

/**
 * A notice to the customer, once for its key; nothing across a block, but a job's cancellation and refund (`evenAcrossBlock`,
 * the founder's decision 7), which then names no sender (`user_id`), as that would leave it out of their list. Answers
 * false when it couldn't be saved. Never throws.
 */
async function tellCustomer(quote, { type, title, body, key, metadata = {}, evenAcrossBlock = false }) {
  try {
    if (!evenAcrossBlock && await acrossBlock(quote)) return true;
    await require('../notificationService').createNotification({
      userId: quote.customer_user_id,
      type,
      title,
      body,
      link: customerLink(quote),
      metadata: { quote_id: quote.id, room_id: quote.room_id, business_id: quote.business_user_id, ...(evenAcrossBlock ? {} : { user_id: quote.business_user_id }), ...metadata },
      context: 'personal',
      idempotencyKey: `${type.replaceAll('_', '-')}:${quote.id}:${key}`,
      orThrow: true,
    });
    return true;
  } catch (err) {
    logger.warn('quoteNotices.customer_notice_skipped', { quoteId: quote.id, type, error: err.message });
    return false;
  }
}

/**
 * The business unscheduled the job's visit (day 0). The customer hears the job is still on, and, with a deposit held,
 * when it comes back by itself and that they can cancel now; the team, that a new visit is needed by then. Once each for
 * a visit dropped (`clock`: when, as a key). Answers false when a notice couldn't be saved (so do the two below).
 * @param {{ heldCents?: number, clock?: string|null }} [deadline]  heldCents > 0 with a clock: the 14 days run
 */
async function visitUnscheduled(quote, businessName, { heldCents = 0, clock = null } = {}) {
  const held = heldCents > 0 && clock;
  const told = await tellCustomer(quote, {
    type: 'quote_visit_unscheduled',
    title: `${businessName} unscheduled your visit`,
    body: held
      ? `${quote.title} is still on, but no new time is booked yet. If none is booked within 14 days, your ${money(heldCents)} deposit will automatically be refunded. You can also cancel the job now and get it back.`
      : `${quote.title} is still on. They'll book a new time with you.`,
    key: clock ? `${Date.parse(clock)}` : quote.booking_id || 'visit',
    metadata: { booking_id: quote.booking_id || null, day: 0, ...(held ? cancelJobButton(heldCents) : {}) },
  });
  return held ? await visitNeeded(quote, { day: 0, heldCents, clock }) && told : told;
}

/** The team: book a new visit before the deposit goes back (days 0, 7 and 12). */
async function visitNeeded(quote, { day, heldCents, clock, deadlineText = null }) {
  const name = await customerName(quote).catch(() => 'your customer');
  return tellTeam(quote, {
    type: 'quote_visit_needed',
    title: `Book a new visit with ${name}`,
    body: day === 0 ? `No new time is booked yet. Pick a new visit within 14 days, or ${name}'s ${money(heldCents)} deposit will automatically be refunded.`
      : `${quote.title} has no visit. Pick a new one by ${deadlineText}, or ${name}'s ${money(heldCents)} deposit will automatically be refunded.`,
    permissions: [...TEAM, BOOKINGS],
    key: `${Date.parse(clock)}:${day}`,
    metadata: { day },
  });
}

/** Days 7 and 12: the customer can wait, or cancel the job now and get the deposit back. */
async function visitReminder(quote, businessName, { day, heldCents, clock, deadlineText }) {
  const told = await tellCustomer(quote, {
    type: 'quote_visit_reminder',
    title: `No new time for ${quote.title} yet`,
    body: `${businessName} hasn't booked a new visit. You can wait, or cancel the job now and get your ${money(heldCents)} back. If nothing is booked by ${deadlineText}, it's refunded automatically.`,
    key: `${Date.parse(clock)}:${day}`,
    metadata: { day, ...cancelJobButton(heldCents) },
  });
  return await visitNeeded(quote, { day, heldCents, clock, deadlineText }) && told;
}

/** Day 14: Pantopus cancelled the job and refunded the deposit. Both sides hear. */
async function refundedAutomatically(quote, { refundedCents, clock }) {
  await tellCustomer(quote, {
    type: 'quote_refunded_automatically',
    title: `Your ${money(refundedCents)} deposit was refunded`,
    body: `No new visit for ${quote.title} was booked within 14 days, so Pantopus cancelled the job and refunded your deposit in full.`,
    key: `${Date.parse(clock)}`,
    metadata: { day: 14, amount_cents: refundedCents },
    evenAcrossBlock: true,
  });
  const name = await customerName(quote).catch(() => 'Your customer');
  await tellTeam(quote, {
    type: 'quote_cancelled_automatically',
    title: `${name}'s ${quote.title} was cancelled`,
    body: `No new visit was booked within 14 days, so Pantopus refunded their ${money(refundedCents)} deposit.`,
    permissions: [...TEAM, 'finance.view'],
    key: `${Date.parse(clock)}`,
    metadata: { day: 14 },
  });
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

/**
 * Day 14, the refund refused for good (disputed, paid out, refused by Stripe): the job stays on and nothing came back, so
 * both sides hear once, with the refusal's own sentence and, where it names support, what that opens. Across a block
 * too: it is a refund the customer is owed.
 * @param {{ heldCents: number, clock: string, refusal: string, supportUrl: string|null }} what
 */
async function refundNotMade(quote, { heldCents, clock, refusal, supportUrl }) {
  const metadata = { day: 14, amount_cents: heldCents, ...(supportUrl ? { support_url: supportUrl } : {}) };
  const told = await tellCustomer(quote, {
    type: 'quote_refund_not_made',
    title: `Your ${money(heldCents)} deposit wasn't refunded automatically`,
    body: `No new visit for ${quote.title} was booked within 14 days, but the refund couldn't be made automatically. ${refusal}`,
    key: `${Date.parse(clock)}`,
    metadata,
    evenAcrossBlock: true,
  });
  const name = await customerName(quote).catch(() => 'Your customer');
  return await tellTeam(quote, {
    type: 'quote_refund_needs_support',
    title: `${name}'s deposit needs Pantopus support`,
    body: `No new visit for ${quote.title} was booked within 14 days, but its ${money(heldCents)} deposit couldn't be refunded automatically. ${refusal}`,
    permissions: ['finance.manage'],
    key: `${Date.parse(clock)}`,
    metadata,
    evenAcrossBlock: true,
  }) && told;
}

// What a business hears of a quote and its customer. (quote_visit_taken: scheduling/quoteVisits.js.)
const TEAM_NOTICES = ['quote_accepted', 'quote_declined', 'quote_visit_not_booked', 'quote_visit_address', 'quote_visit_needed', 'quote_visit_taken',
  'quote_cancelled_automatically', 'quote_cancelled_by_customer', 'quote_refund_needs_support'];

const MONTH_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * What the team hears of an accepted job whose customer deletes their account: 'cancelled' while it is still to come, or
 * nothing says that it was done; 'closed' when that can't be told (its time has come, its final bill is out, or it was
 * accepted over 30 days ago); null when it is done, or its visit's own cancellation says it.
 */
function lastWord(quote, visit, customerId, now) {
  const begins = (at) => Date.parse(at) > now;
  if (visit) {
    if (visit.status === 'completed' || visit.cancelled_by === customerId) return null;
    if (['pending', 'confirmed'].includes(visit.status)) return begins(visit.start_at) ? null : 'closed';
    if (visit.status === 'no_show') return 'closed';
  }
  if (quote.balance_invoice_id) return 'closed';
  if (!visit && quote.start_at) return begins(quote.start_at) ? 'cancelled' : 'closed';
  return now - Date.parse(quote.accepted_at || quote.created_at) > MONTH_MS ? 'closed' : 'cancelled';
}

/**
 * A customer deletes their account, and their quotes go with it. Read before, while the quotes are there; `finish` is for
 * once the account is gone: the notices that name them lead nowhere then and go, and the team hears the last of each job
 * they had accepted (lastWord), once, with its date and amount. Never who it was, nor that an account was closed.
 * @returns {Promise<{ finish: (openBills?: Set<string>) => Promise<Set<string>> }>} openBills: final bills they haven't paid,
 *   spoken of in their job's own notice. Answers those that were.
 */
async function ofLeaving(customerId) {
  const supabaseAdmin = require('../../config/supabaseAdmin');
  const { readAllRows, readByIds, businessClock } = require('../businessMoney/shared');
  const { DateTime } = require('luxon');
  const quotes = await readAllRows((from, to) => supabaseAdmin.from('BusinessQuote')
    .select('id, business_user_id, customer_user_id, room_id, title, total_cents, status, booking_id, balance_invoice_id, start_at, duration_min, accepted_at, created_at', { count: 'exact' })
    .eq('customer_user_id', customerId).order('id').range(from, to));
  const accepted = quotes.filter((q) => q.status === 'accepted');
  const visits = new Map((await readByIds(accepted.map((q) => q.booking_id).filter(Boolean),
    (ids) => supabaseAdmin.from('Booking').select('id, status, start_at, cancelled_by').in('id', ids))).map((v) => [v.id, v]));
  const now = Date.now();
  const jobs = accepted.map((quote) => {
    const visit = visits.get(quote.booking_id);
    // The time it is on for: a visit may have been moved since, and one that was called off has none.
    const time = visit ? { start_at: ['cancelled', 'declined'].includes(visit.status) ? null : visit.start_at, duration_min: null } : {};
    return { quote: { ...quote, ...time }, word: lastWord(quote, visit, customerId, now) };
  }).filter((j) => j.word);
  return {
    finish: async (openBills = new Set()) => {
      const told = new Set();
      await readByIds(quotes.map((q) => q.id), (ids) => supabaseAdmin.from('Notification').delete().in('type', TEAM_NOTICES).in('metadata->>quote_id', ids));
      for (const { quote, word } of jobs) {
        /* eslint-disable no-await-in-loop -- a person's few jobs */
        const zone = await businessClock(quote.business_user_id);
        const when = require('./quoteCards').whenText(quote, zone)
          || `accepted ${DateTime.fromISO(quote.accepted_at || quote.created_at, { zone }).setLocale('en-US').toFormat('LLL d, yyyy')}`;
        const job = `${quote.title}, ${money(quote.total_cents)}, ${when}.`;
        const billed = word === 'closed' && openBills.has(quote.balance_invoice_id);
        const heard = await tellTeam(quote, {
          ...(word === 'cancelled' ? { type: 'quote_cancelled_by_customer', title: 'A customer cancelled the job', body: job }
            : { type: 'quote_job_closed', title: 'This job is closed', body: `${job} The customer can't be reached through Pantopus any more${billed ? ", so its bill can't be paid here" : ''}.` }),
          ...(billed ? { permissions: [...TEAM, 'finance.view'] } : {}),
          gone: true,
        });
        if (billed && heard) told.add(quote.balance_invoice_id);
        /* eslint-enable no-await-in-loop */
      }
      return told;
    },
  };
}

module.exports = { ofLeaving, quoteArrived, jobCancelled, quoteAccepted, quoteDeclined, visitNotBooked, visitAddressAdded, visitUnscheduled, visitReminder, refundedAutomatically, refundNotMade, cancelledByCustomer };
