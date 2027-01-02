'use strict';

/**
 * The quote card in a conversation (Wave C), on a message as `quote` beside moneyCards' `money_request`.
 *
 *  - Only the server writes one: a ChatMessage of type 'system' whose id is the quote's own, with metadata
 *    { kind: 'quote', quote_id, v: 1 } and a readable sentence for apps that don't know the card. It is written with
 *    the quote in one transaction (send_business_quote), so neither exists without the other.
 *  - What it shows is read live, for the viewer: the words (`label`, `detail_text`), the amounts and which buttons they
 *    get. Only the two sides ever get a card; anyone else sees the sentence.
 *  - A page of messages costs one database call for all its quotes together (business_quote_cards), none without any;
 *    one more when some of their visits are booked.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const returnedRefunds = require('../returnedRefunds');
const logger = require('../../utils/logger');
const { chatPeopleFrom } = require('../chatPeople');
const { FALLBACK_TIME_ZONE } = require('../mailDelivery');
const moneyCards = require('../moneyCards');
const { money, dayText, readByIds } = require('../businessMoney/shared');

const CARD_KIND = 'quote';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPEN_INVOICE = new Set(['sent', 'viewed', 'overdue']);

const same = (a, b) => Boolean(a) && Boolean(b) && String(a).toLowerCase() === String(b).toLowerCase();

/** An answer to a public task, which the customer hasn't taken: the business knows them only from the task. */
const onlyFromTask = (quote) => Boolean(quote.source_gig_id) && !quote.accepted_at;

/**
 * A quote's two sides: the business reads its customer's whole name (utils/shownNames.js), as the customer does. Not of
 * somebody whose public task it answered, until they accept: they never turned to it.
 */
const peopleOf = (row) => chatPeopleFrom(row.users || [], row.profiles || [], { because: onlyFromTask(row.quote) ? null : 'madeWithABusiness' });

/** Everything these quotes' cards show: Map quote id → row (business_quote_cards). Throws on a read error. */
async function readRows(quoteIds, actorUserId) {
  const ids = [...new Set((quoteIds || []).filter((id) => UUID.test(String(id || ''))).map((id) => String(id).toLowerCase()))];
  const out = new Map();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabaseAdmin.rpc('business_quote_cards', { p_quote_ids: ids.slice(i, i + 100), p_actor_id: actorUserId });
    if (error) throw error;
    for (const row of data || []) out.set(String(row.quote.id).toLowerCase(), row);
  }
  await Promise.all([followVisits([...out.values()]), followRefunds([...out.values()]), followPayments([...out.values()])]);
  return out;
}

/** A deposit whose refund the customer's bank sent back: `deposit.returned`, how it stands. Read only when one was refunded. */
async function followRefunds(rows) {
  const refunded = rows.filter((row) => row.deposit?.id && (Number(row.deposit.refunded_cents || 0) > 0 || (row.deposit.status === 'void' && row.deposit.paid_at)));
  if (!refunded.length) return;
  try {
    const invoices = await readByIds(refunded.map((row) => row.deposit.id), (some) => supabaseAdmin.from('BusinessInvoice').select('id, payment_id').in('id', some));
    const returned = await returnedRefunds.shownFor(invoices.map((one) => one.payment_id));
    const paymentOf = new Map(invoices.map((one) => [one.id, one.payment_id]));
    for (const row of refunded) row.deposit.returned = returned.get(paymentOf.get(row.deposit.id)) || null;
  } catch (err) {
    logger.warn('quoteCards.refunds_unread', { error: err.message });
  }
}

/** What was paid of these invoices, and what went back: one refunded in full is void. */
const paidAndBack = (invoices) => ({
  paid: invoices.reduce((sum, one) => sum + one.total_cents, 0),
  back: invoices.reduce((sum, one) => sum + (one.status === 'void' ? one.total_cents : one.refunded_cents || 0), 0),
});

/**
 * What was paid for a finished job: `money`, its deposit and its final bill (with what that added to the quote), and what
 * came back, as the customer's own list counts it. Unread, the card shows the quote's total as it was.
 */
async function followPayments(rows) {
  const done = rows.filter((row) => row.quote.status === 'done');
  if (!done.length) return;
  try {
    const invoices = await readByIds(done.map((row) => row.quote.id), (some) => supabaseAdmin.from('BusinessInvoice')
      .select('id, quote_id, quote_part, status, total_cents, refunded_cents, payment_id, paid_at').in('quote_id', some).not('paid_at', 'is', null));
    const returned = await returnedRefunds.shownFor(invoices.filter((one) => one.refunded_cents > 0 || one.status === 'void').map((one) => one.payment_id));
    for (const row of done) {
      const own = invoices.filter((one) => same(one.quote_id, row.quote.id));
      const reads = own.map((one) => returnedRefunds.payerReads(paidAndBack([one]).back, returned.get(one.payment_id)));
      row.money = {
        ...paidAndBack(own),
        bill: own.filter((one) => one.quote_part === 'balance').sort((a, b) => Date.parse(b.paid_at) - Date.parse(a.paid_at))[0]?.total_cents,
        reached: reads.reduce((sum, one) => sum + one.cents, 0),
        notes: reads.map((one) => one.note).filter(Boolean),
      };
    }
  } catch (err) {
    logger.warn('quoteCards.payments_unread', { error: err.message });
  }
}

/** What the customer reads of a refunded deposit: { cents, note }. */
const depositReads = (row, all) => returnedRefunds.payerReads(all ? row.deposit.total_cents || row.quote.deposit_cents : Number(row.deposit.refunded_cents || 0), row.deposit.returned);

/** A quote whose visit is booked shows the visit's time, which may have been moved since; none once that is cancelled. */
async function followVisits(rows) {
  const booked = rows.filter((row) => row.quote.booking_id);
  if (booked.length === 0) return;
  const visits = new Map();
  // A hundred at a time, as their quotes are read: the ids go in the request's address.
  for (let i = 0; i < booked.length; i += 100) {
    const { data, error } = await supabaseAdmin.from('Booking').select('id, start_at, end_at, status, owner_type, location_mode, location_detail').in('id', booked.slice(i, i + 100).map((row) => row.quote.booking_id));
    if (error) {
      logger.warn('quoteCards.visits_unread', { error: error.message });
      return;
    }
    for (const visit of data) visits.set(visit.id, visit);
  }
  for (const row of booked) {
    const { quote } = row;
    const visit = visits.get(quote.booking_id);
    if (!visit) continue;
    row.visit = visit;
    if (['cancelled', 'declined'].includes(visit.status)) quote.start_at = null; // its length stays: a new visit takes it
    else quote.start_at = visit.start_at;
  }
}

/** An accepted job whose visit was unscheduled (cancelled while the job stayed on) and has no new one. */
const unscheduled = (row) => row.quote.status === 'accepted' && ['cancelled', 'declined'].includes(row.visit?.status);

/** An accepted job with a visit on the calendar now. */
const visitBooked = (row) => ['pending', 'confirmed'].includes(row.visit?.status);

// A quote's time goes on the calendar right after it is accepted, tried again for about ten seconds (quotes.bookVisit).
const BOOKING_MS = 20 * 1000;

/** An accepted job whose coming time never got on the business's calendar: it was taken, or couldn't be put there. */
const notBooked = (row, now) => row.quote.status === 'accepted' && !row.quote.booking_id && Date.parse(row.quote.start_at) > now
  && require('../scheduling/schedulingShared').schedulingOn();

/** For a coming visit at the customer's: { address } as they gave it, null until they do. Null for any other visit. */
function visitAddressOf(row, now = Date.now()) {
  const comesToThem = visitBooked(row) && Date.parse(row.visit.end_at) > now && require('../scheduling/bookingPlace').whereOf(row.visit) === 'customer';
  return comesToThem ? { address: row.visit.location_detail || null } : null;
}

// How long after its visit was unscheduled a job's held deposit comes back by itself (the founder, Dec 9).
const DEADLINE_DAYS = 14;

/**
 * What of the job's deposit can still go back to the customer: what was paid less what came back. 0 when none, and once
 * it was paid out or disputed (`refundable` false): businessMoney/refunds refuses it then, so nobody is promised it.
 */
function heldCents(row) {
  return row.deposit?.refundable === false ? 0 : unreturnedCents(row);
}

/** What of the job's deposit was paid and hasn't come back, whether or not it still can. */
function unreturnedCents(row) {
  if (row.deposit?.status !== 'paid') return 0;
  return Math.max(0, Number(row.deposit.total_cents || 0) - Number(row.deposit.refunded_cents || 0));
}

/** The end of the last day an unscheduled job waits for a new visit (the day both sides are told), where the business is. */
function deadlineOf(row) {
  return DateTime.fromISO(row.quote.visit_dropped_at, { zone: zoneOf(row) }).plus({ days: DEADLINE_DAYS }).endOf('day').toJSDate();
}

/** When an unscheduled job's held deposit is refunded by itself, as an ISO time; null when no clock runs. */
function refundDeadlineOf(row) {
  if (!unscheduled(row) || heldCents(row) <= 0 || !row.quote.visit_dropped_at) return null;
  return deadlineOf(row).toISOString();
}

/**
 * What calling off this job gives back, for whoever confirms it: "Priya gets $96.00 back." to the business, "You get
 * $96.00 back." to the customer. Null when nothing of a deposit is held.
 */
function cancelTextFor(row, role) {
  const left = heldCents(row);
  if (left <= 0) return null;
  if (role === 'customer') return `You get ${money(left)} back.`;
  const people = peopleOf(row);
  const accounts = new Map((row.users || []).map((user) => [String(user.id), user]));
  const first = String(moneyCards.partyOf(row.quote.customer_user_id, people, accounts).name || '').trim().split(/\s+/)[0];
  return `${first || 'The customer'} gets ${money(left)} back.`;
}

/** The business's own time zone for its quotes. */
function zoneOf(row) {
  return row.time_zone && DateTime.local({ zone: row.time_zone }).isValid ? row.time_zone : FALLBACK_TIME_ZONE;
}

/**
 * sent | accepted | declined | expired | withdrawn | replaced | done. A deposit that is paid means accepted, whether or
 * not the payment's follow-up has marked the quote yet.
 */
function stateOf(row, now = Date.now()) {
  if (row.quote.status !== 'sent') return row.quote.status;
  if (row.deposit?.status === 'paid') return 'accepted';
  return Date.parse(row.quote.expires_at) <= now ? 'expired' : 'sent';
}

/** none | to_pay | paid | refunded (all of it given back, which leaves its invoice void) */
function depositStateOf(row, state) {
  if (row.deposit?.paid_at) return row.deposit.status === 'void' ? 'refunded' : 'paid';
  return state === 'sent' && row.quote.deposit_cents > 0 ? 'to_pay' : 'none';
}

/**
 * What is left to pay: the final bill's total once it is out; before, the total less the deposit (one given back in
 * full was never paid; a part given back is the business's kindness, not billed again).
 */
function leftOf(row, state) {
  if (row.balance) return row.balance.total_cents;
  if (row.money?.bill) return row.money.bill; // paid, and given back since
  const taken = ['accepted', 'done'].includes(row.quote.status);
  const counts = taken ? depositStateOf(row, state) === 'paid' : true;
  return row.quote.total_cents - (counts ? row.quote.deposit_cents : 0);
}

/** none | not_billed | billed | paid */
function balanceStateOf(row, state) {
  if (row.balance) return OPEN_INVOICE.has(row.balance.status) ? 'billed' : 'paid';
  return ['sent', 'accepted'].includes(state) && leftOf(row, state) > 0 ? 'not_billed' : 'none';
}

const plainSpaces = (text) => text.replace(/[  ]/g, ' ');

/** "Thu, Dec 10, 9:00 AM to 1:00 PM" where the business is; null without a time. */
function whenText(quote, zone, now = Date.now()) {
  if (!quote.start_at) return null;
  const start = DateTime.fromISO(quote.start_at, { zone }).setLocale('en-US');
  const day = (at) => at.toFormat(at.year === DateTime.fromMillis(now, { zone }).year ? 'ccc, LLL d' : 'ccc, LLL d, yyyy');
  const time = (at) => plainSpaces(at.toFormat('h:mm a'));
  const from = `${day(start)}, ${time(start)}`;
  if (!quote.duration_min) return from;
  const end = start.plus({ minutes: quote.duration_min });
  return `${from} to ${end.hasSame(start, 'day') ? '' : `${day(end)}, `}${time(end)}`;
}

/**
 * What's in it, under the title: "Deep clean and 1 more"; or, where the title already says the first line, only what it
 * adds ("plus Oven and fridge", "plus 3 more"). Null when there is nothing to add.
 */
function linesText(quote) {
  const [first, ...rest] = quote.line_items.map((item) => String(item.description || '').trim());
  if (first.slice(0, 120).toLowerCase() !== quote.title.toLowerCase()) return moneyCards.whatFor(quote);
  if (rest.length === 0) return null;
  const text = rest.length === 1 ? `plus ${rest[0]}` : `plus ${rest.length} more`;
  return text.length > 140 ? `${text.slice(0, 139)}…` : text;
}

/** The pill and the line under it, for this viewer. */
function wordsFor(row, role, state, zone) {
  const { quote } = row;
  const until = dayText(quote.expires_at, zone);
  const left = leftOf(row, state);
  if (state === 'sent') return { label: role === 'customer' ? 'New quote' : 'Sent', detail: `Good until ${until}` };
  if (state === 'expired') return { label: 'Expired', detail: `Was good until ${until}` };
  if (state === 'replaced') return { label: 'Replaced', detail: "There's a newer quote" };
  // Taken back before it was accepted, or the job called off after.
  if (state === 'withdrawn') return { label: quote.accepted_at ? 'Cancelled' : 'Withdrawn', detail: null };
  if (state === 'declined') return { label: 'Declined', detail: role === 'business' ? quote.decline_reason || null : null };
  // "Paid" while the business holds money for it: a payment given back in full leaves its invoice void.
  if (state === 'done') {
    const held = row.balance?.status === 'paid' || row.deposit?.status === 'paid';
    const back = role === 'customer' ? row.money?.reached : row.money?.back;
    const notes = role === 'customer' ? row.money?.notes || [] : [];
    return { label: held ? 'Paid' : 'Done', detail: [back > 0 ? `${money(back)} refunded` : null, ...notes].filter(Boolean).join('. ') || null };
  }
  if (state !== 'accepted') return { label: 'Quote', detail: null };
  const deposit = depositStateOf(row, state);
  if (balanceStateOf(row, state) === 'billed') {
    return { label: 'Accepted', detail: role === 'customer' ? `Final bill: ${money(left)} to pay` : `Final bill sent: ${money(left)}, not paid yet` };
  }
  if (deposit === 'refunded') {
    const back = role === 'customer' ? depositReads(row, true) : { note: null };
    return { label: 'Accepted', detail: !back.note ? 'Deposit refunded' : back.cents > 0 ? `${money(back.cents)} of the deposit refunded. ${back.note}` : back.note };
  }
  if (deposit === 'paid') {
    const reads = role === 'customer' ? depositReads(row, false) : { cents: Number(row.deposit.refunded_cents || 0), note: null };
    const back = reads.cents;
    if (reads.note) return { label: 'Accepted', detail: [back > 0 ? `${money(back)} of the deposit refunded` : null, reads.note, left > 0 ? `${money(left)} left to pay` : null].filter(Boolean).join('. ') };
    const paid = back > 0 ? `${money(back)} of the deposit refunded` : `${money(quote.deposit_cents)} ${left > 0 ? 'deposit ' : ''}paid`;
    return { label: 'Accepted', detail: left > 0 ? `${paid}, ${money(left)} left to pay` : paid };
  }
  return { label: 'Accepted', detail: `${money(left)} left to pay` };
}

/** What an unscheduled job's card says of its visit: the job is still on, and, with a deposit held, until when. */
function visitTextFor(row, role, zone) {
  const deadline = refundDeadlineOf(row);
  if (!deadline) return role === 'customer' ? 'Your visit was unscheduled. The job is still on.' : 'Visit unscheduled. The job is still on: book a new time.';
  const day = dayText(deadline, zone);
  const held = money(heldCents(row));
  if (role === 'customer') return `Your visit was unscheduled. The job is still on. If no new time is booked by ${day}, your ${held} deposit will automatically be refunded.`;
  const people = peopleOf(row);
  const accounts = new Map((row.users || []).map((user) => [String(user.id), user]));
  const first = String(moneyCards.partyOf(row.quote.customer_user_id, people, accounts).name || '').trim().split(/\s+/)[0] || 'the customer';
  return `No new time is booked yet. Pick a new visit by ${day}, or ${first}'s ${held} deposit will automatically be refunded.`;
}

/** What the card says of a time that isn't on the calendar; null while it is still being put there. */
function notBookedTextFor(row, role, now, businessName) {
  if (!notBooked(row, now) || now - Date.parse(row.quote.accepted_at) < BOOKING_MS) return null;
  return role === 'customer' ? `This time isn't booked yet. ${businessName || 'The business'} needs to book it or pick another time.`
    : "This visit isn't booked yet. Pick a time for it.";
}

/** The card for the `customer` or the `business` side. */
function cardFromRow(row, role, now = Date.now()) {
  const { quote } = row;
  const zone = zoneOf(row);
  const state = stateOf(row, now);
  const deposit = quote.deposit_cents || 0;
  const left = leftOf(row, state);
  const balanceState = balanceStateOf(row, state);
  // Beside "Paid" stands what was paid, which the final bill may have changed since the quote.
  const total = row.money?.paid || quote.total_cents;
  const words = wordsFor(row, role, state, zone);
  const people = peopleOf(row);
  const accounts = new Map((row.users || []).map((user) => [String(user.id), user]));
  const business = moneyCards.partyOf(quote.business_user_id, people, accounts);
  const customer = moneyCards.partyOf(quote.customer_user_id, people, accounts);
  const open = !row.blocked;
  const accept = open && role === 'customer' && state === 'sent';
  const staff = open && role === 'business';
  // An accepted job can be called off, its deposit refunded in full first; with a bill out, by someone who may take that back.
  // Giving a paid deposit back is finance.manage's too.
  const cancel = state === 'accepted' && (!row.balance || (balanceState === 'billed' && row.can_bill)) && (row.deposit?.status !== 'paid' || row.can_bill);
  const withdraw = staff && row.can_quote && (state === 'sent' || cancel);
  const off = unscheduled(row);
  const cancelJob = role === 'customer' && state === 'accepted' && off;
  // An accepted job with no visit on the calendar; or one paid in full while its visit was unscheduled.
  const needsVisit = state === 'accepted' ? !visitBooked(row) : state === 'done' && ['cancelled', 'declined'].includes(row.visit?.status);
  const bookVisit = staff && row.can_quote && needsVisit && require('../scheduling/schedulingShared').schedulingOn();
  return {
    id: quote.id,
    viewer_role: role,
    business: { id: business.id, name: business.name, username: business.username, avatar_url: business.profile_picture_url },
    customer: { id: customer.id, name: customer.name, avatar_url: customer.profile_picture_url },
    title: quote.title,
    // Where a quote nobody asked for comes from.
    source_text: !quote.source_gig_id ? null : role === 'customer' ? 'They saw your task on Pantopus.' : 'From a local request.',
    lines_text: linesText(quote),
    line_count: quote.line_items.length,
    total_cents: total,
    total_text: money(total),
    deposit_cents: deposit,
    deposit_text: deposit > 0 ? money(deposit) : null,
    balance_cents: left,
    balance_text: money(left),
    start_at: quote.start_at ? new Date(quote.start_at).toISOString() : null,
    duration_min: quote.duration_min || null,
    when_text: whenText(quote, zone, now),
    time_zone: zone,
    expires_at: new Date(quote.expires_at).toISOString(),
    state,
    label: words.label,
    detail_text: words.detail,
    accept_text: !accept ? null : deposit === 0 ? 'Accept' : deposit === quote.total_cents
      ? `Accept and pay ${money(deposit)}` : `Accept and pay ${money(deposit)} deposit`,
    withdraw_text: !withdraw ? null : state === 'sent' ? 'Withdraw' : 'Cancel job',
    // What calling the job off gives back, for the confirmation of the button that does it.
    cancel_text: (withdraw && state === 'accepted') || cancelJob ? cancelTextFor(row, role) : null,
    visit_text: off ? visitTextFor(row, role, zone) : notBookedTextFor(row, role, now, business.name),
    // While an unscheduled job's deposit is held: when it comes back by itself.
    refund_deadline: refundDeadlineOf(row),
    // The customer's button: the founder's words while there is a deposit to give back.
    cancel_job_text: !cancelJob ? null : heldCents(row) > 0 ? 'Cancel job & get refund' : 'Cancel job',
    // The price it replaces, while there is still something to decide.
    previous_total_text: state === 'sent' && row.previous_total_cents && row.previous_total_cents !== quote.total_cents ? money(row.previous_total_cents) : null,
    deposit_state: depositStateOf(row, state),
    balance_state: balanceState,
    balance_invoice_id: row.balance?.id || null,
    replaced_by_message_id: quote.replaced_by_quote_id || null,
    actions: {
      accept,
      decline: accept,
      pay_deposit: accept && deposit > 0,
      revise: staff && row.can_quote && (state === 'sent' || state === 'expired'),
      withdraw,
      bill: staff && row.can_bill && state === 'accepted' && balanceState === 'not_billed',
      done: staff && row.can_quote && state === 'accepted' && balanceState === 'none',
      add_to_calendar: state === 'accepted' && Date.parse(quote.start_at) > now && !notBooked(row, now),
      // Only while the customer can really post one (can_review_job); a business's own block doesn't stop it.
      review: role === 'customer' && state === 'done' && row.can_review === true,
      book_visit: bookVisit,
      cancel_job: cancelJob,
      // The business comes to them and doesn't know where yet. The address itself is never on a card.
      add_address: role === 'customer' && visitAddressOf(row, now)?.address === null,
    },
  };
}

/** True for a message the server wrote as a quote's card. */
function isCardMessage(message) {
  const type = message?.type ?? message?.message_type;
  return type === 'system' && message?.metadata?.kind === CARD_KIND && same(message.id, message.metadata.quote_id);
}

/**
 * The live card of each quote among `messages`, for `actorUserId` reading as `identityUserId` (themselves, or the
 * business in a business chat): Map message id → card. Never throws (a card that can't be read now is shown as its
 * sentence).
 */
async function cardsForMessages(messages, identityUserId, actorUserId = identityUserId) {
  const out = new Map();
  try {
    const cards = (messages || []).filter(isCardMessage);
    if (cards.length === 0 || !identityUserId) return out;
    const rows = await readRows(cards.map((message) => message.id), actorUserId);
    for (const message of cards) {
      const row = rows.get(String(message.id).toLowerCase());
      // The card belongs to the conversation it was sent in, from the business.
      if (!row || !same(message.room_id, row.quote.room_id) || !same(message.user_id, row.quote.business_user_id)) continue;
      const role = same(identityUserId, row.quote.customer_user_id) ? 'customer' : same(identityUserId, row.quote.business_user_id) ? 'business' : null;
      if (role) out.set(message.id, cardFromRow(row, role));
    }
  } catch (err) {
    logger.warn('quoteCards.read_failed', { error: err.message });
  }
  return out;
}

/**
 * One of the quote's invoices changed (refunded, voided), or its visit (booked, moved, cancelled): open conversations
 * read its card again. The message's revision is the database's own to set. Never throws, never waited for.
 */
function wakeCard(quoteId) {
  if (!quoteId) return;
  supabaseAdmin.from('ChatMessage').update({ sync_version: 0 }).eq('id', quoteId)
    .then(({ error }) => error && logger.warn('quoteCards.not_woken', { quoteId, error: error.message }), () => null);
}

/**
 * The sentence apps without the card show, the same for both people. `changed` (quotes.whatChanged) for a quote that
 * replaces another: it says "to $175.00" only when the price is new.
 */
function readableLine({ businessName, totalCents, title, changed = null, forTask = false }) {
  const name = String(businessName || 'A business').slice(0, 80);
  const price = money(totalCents);
  if (!changed) return `${name} ${forTask ? 'saw your task on Pantopus and sent' : 'sent'} a quote for ${price}: ${title}`;
  if (changed.price) return `${name} changed the quote to ${price}: ${title}`;
  return changed.goodUntil ? `The quote from ${name} for ${price} is now good until ${changed.goodUntil}: ${title}` : `${name} changed the quote, the price is still ${price}: ${title}`;
}

module.exports = {
  onlyFromTask, BOOKING_MS, visitAddressOf, CARD_KIND, readRows, zoneOf, stateOf, depositStateOf, balanceStateOf, leftOf, whenText, cardFromRow, paidAndBack, isCardMessage, cardsForMessages, wakeCard, readableLine,
  cancelTextFor, unscheduled, heldCents, unreturnedCents, deadlineOf, refundDeadlineOf, DEADLINE_DAYS,
};
