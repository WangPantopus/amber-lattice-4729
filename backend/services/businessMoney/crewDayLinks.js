'use strict';

/**
 * The payment link of a Crew Day arranged by hand (made on /app/admin/crew-days, routes/admin.js): one address
 * (https://pantopus.com/pay/<token>) and one price that every house on the street pays, with or without an account.
 *
 *  - It is paid as the counter is (payLinks.payOwnRow): each house pays a "BusinessInvoice" row of its own that names its
 *    link (crew_day_link_id). Two houses paying at once never meet, and one left unpaid is nobody's to list and is closed
 *    after a day, as a counter row is.
 *  - The link is a row too, the only counter row with a token: a draft while it is open, void once it is stopped. It is
 *    never payable itself.
 *  - Pantopus brought these houses, so the crew pays what its invoice to one would cost it (crewDayHouseholds), card
 *    processing included. Someone who had bought from the crew before is its own customer, at its own rate, as anywhere
 *    else. A house pays the same price either way.
 *  - The crew is told the price and what Pantopus keeps when the link is made, before anyone pays.
 *  - It takes no new payments any more (crewDay/paidRoutes.olderWay), however long it has been out.
 *    That is asked when a payment starts and again right before a card is charged, so a page left open, or a card held
 *    earlier, charges nothing: the hold is let go. What was paid stays paid, with its receipt, its refund and its payout.
 *  - Its public answers are a pay-link's own, so an app made before this one pays it too, without asking for the house.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { validTimezone } = require('../../utils/timezone');
const { audit } = require('../businessActing');
const { findAccounts } = require('../creatorLinks');
const guestCheckout = require('../guestCheckout');
const invoicePayments = require('./invoicePayments');
const { checkedTipsAndTax } = require('./invoices');
const payLinks = require('./payLinks');
const { senderQuote } = require('./senderQuote');
const shared = require('./shared');

const { PAY_LINK_MIN, PAY_LINK_MAX } = payLinks;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HOUSE_MAX = 40;
const WORDS_MAX = 120;
const MAX_DAYS = 366;
const MAX_LISTED = 20;
// Money the crew was paid and still holds some of, as recount_business_customer counts it.
// With a refund on its way it was still paid; a hold being let go has the same status, and was never charged.
const HELD = 'payment_status.in.(captured_hold,transfer_scheduled,transfer_pending,transferred,refunded_partial),and(payment_status.eq.refund_pending,captured_at.not.is.null)';

const { fail } = guestCheckout;
const invalid = (message, field) => fail(422, 'VALIDATION', message, { field });
const closed = () => fail(404, 'unavailable', "This payment link isn't available.");
// Said only where it is known: nothing was started, or its card hold is confirmed gone. The page can't know what its reader
// started earlier, so it says no more than that it charges nothing itself.
const PAUSED_TEXT = "This street isn't taking payments right now. Nothing was charged.";
const PAUSED_PAGE_TEXT = "This street isn't taking payments right now. Nothing is charged here.";
const paidRoutes = () => require('../crewDay/paidRoutes');

async function read(query, what) {
  const { data, error } = await query;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data || [];
}

/** The link itself, which many pay. Any other row with a token is a single-use pay-link. */
const isLink = (row) => Boolean(row?.pay_link_token) && row.way_in === 'counter_qr';
const linksOnly = (query) => query.eq('way_in', 'counter_qr').not('pay_link_token', 'is', null);

// eslint-disable-next-line no-control-regex
const clean = (typed, max) => String(typed ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** The house as its payer wrote it, "House 1412" for a bare number; null when they gave none. */
function houseOf(typed) {
  const text = clean(typed, HOUSE_MAX);
  return /^\d+[A-Za-z]?$/.test(text) ? `House ${text}` : text || null;
}

// ── Whether it takes payments ────────────────────────────────

/** Where the crew is, for its days. 'UTC' is a crew that hasn't said. */
const zoneOf = (business) => (business?.timezone !== 'UTC' && validTimezone(business?.timezone)) || 'America/Los_Angeles';
const today = (business) => DateTime.now().setZone(zoneOf(business)).toISODate();
const lastDayOf = (link) => (link.due_date ? String(link.due_date).slice(0, 10) : null);

/** This older way takes nothing new: no link, and no payment on one that is out. */
function refuseNew(reader) {
  const { status, code, message } = paidRoutes().olderWay(reader);
  throw fail(status, code, reader === 'crew' ? message : PAUSED_TEXT);
}
async function mustTakePayments() {
  refuseNew('household');
}

/** What a held card on a street's link that is refused hears. Every app made so far knows this code as "nothing was taken". */
const notTaken = () => Object.assign(fail(409, 'PAYMENT_REFUSED', PAUSED_TEXT), { captureRefused: true });

/**
 * Lets a house's card hold go, and answers what is so afterwards: true only when the processor confirmed it is gone. False
 * while that isn't known, or when a capture got there first.
 */
async function letGo(paymentId) {
  const stripeService = require('../../stripe/stripeService');
  const statusNow = async () => {
    const { data, error } = await supabaseAdmin.from('Payment').select('payment_status').eq('id', paymentId).maybeSingle();
    if (error) throw error;
    return data?.payment_status;
  };
  try {
    if (await statusNow() === 'capture_pending') await stripeService.resumeStalledCapture(paymentId, { release: true });
    else await stripeService.cancelAuthorization(paymentId);
  } catch (err) {
    logger.warn('crewDayLinks.hold_not_let_go', { paymentId, error: err.message });
  }
  return await statusNow().catch(() => null) === 'canceled';
}

/**
 * Right before a house's card is charged (invoicePayments.captureGate). Refused: its hold is let go here, and only a hold
 * known to be gone is said not to have been charged. While it isn't known the answer is false: nothing is captured from
 * here, the payer hears that it isn't finished, and the next look (the page's, the webhook's, the hourly run's) settles it.
 */
async function mayCapture(row) {
  try {
    await mustTakePayments(row.total_cents);
    return true;
  } catch (err) {
    if (err.code !== 'PAID_ROUTES_PAUSED') throw err;
    if (await letGo(row.payment_id)) throw notTaken();
    return false;
  }
}

/** Why a payment whose hold is gone (`canceled`, so never charged) was let go, for whoever asks afterwards. Null when it wasn't this. */
async function whyLetGo() {
  return notTaken();
}

/** Why nobody can pay it now: 'stopped', 'ended' (its last day has passed), 'crew' (the crew can't be paid) or 'paused' (Crew Days take no payments). Null while they can. */
async function closedBy(link, business) {
  if (link.status !== 'draft') return 'stopped';
  if (lastDayOf(link) && lastDayOf(link) < today(business)) return 'ended';
  if (!business || !await payLinks.counterOpen(link.business_user_id, business)) return 'crew';
  return 'paused';
}

/** What still has to happen before the crew can be paid by link, as the admin page says it; null when nothing. */
async function missingFor(crewId, business) {
  if (business && await payLinks.counterOpen(crewId, business)) return null;
  const steps = [
    ...(business?.verified ? [] : ['Pantopus verifies it']),
    ...(business?.published ? [] : ['it publishes its page']),
    ...(await shared.payoutAccountReady(crewId) ? [] : ['it finishes setting up payouts']),
  ];
  return steps.length ? `This crew can't take card payments yet. Still needed: ${steps.join(', ')}.` : 'Payment links are switched off for this crew.';
}

// ── A house pays ─────────────────────────────────────────────

/** What this account started or paid on the link, newest first. */
async function rowsOf(link, userId) {
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('*').eq('crew_day_link_id', link.id).eq('recipient_user_id', userId)
    .order('created_at', { ascending: false }).limit(50);
  if (error) throw fail(503, 'PAY_LINK_UNAVAILABLE', "We couldn't load this payment link. Please try again.");
  return data || [];
}

/**
 * The pay page's preview: a pay-link's (payLinks.preview), `crew_day` saying that many houses pay it and, once nobody
 * can, what to do instead. An account that paid here gets its newest paid screen.
 */
async function preview(link, viewer = null) {
  const business = await payLinks.publicBusiness(link.business_user_id);
  if (!business) return null;
  const why = await closedBy(link, business);
  // Paused is for now, not for good. Someone signed in reads it where every app already shows the server's words with "Try
  // again", which is what a checkout held by another payer gets; a guest's page reads `closed_text`.
  const pausedFor = why === 'paused' && viewer;
  const view = await payLinks.preview({ ...link, status: why && !pausedFor ? 'draft' : 'sent', due_date: null, crew_day_link_id: link.id }, viewer, business);
  if (pausedFor && view.checkout?.state !== 'own_business') view.checkout = { state: 'held_by_someone_else', text: PAUSED_PAGE_TEXT };
  const paid = viewer ? (await rowsOf(link, viewer.id)).find(invoicePayments.wasPaid) : null;
  return {
    ...view,
    crew_day: why ? { closed_text: why === 'paused' ? PAUSED_PAGE_TEXT : `This payment link is closed. Ask ${business.name} how to pay.` } : {},
    ...(paid ? { paid_screen: await payLinks.paidScreen(paid, business) } : {}),
  };
}

/**
 * Who brought the payer of a house's row (shared.feeBasisFor's question, on a street Pantopus filled), asked as its
 * payment is made (invoicePayments.startPayment): Pantopus, unless they had bought from the crew before. A guest is known
 * by their email: what a guest paid with it, and what its account paid. A payment on the same link is another house of the
 * same day, so it doesn't count. When it can't be told, the crew's own rate: nobody is charged more on a guess.
 */
async function basisFor(row, viewer) {
  try {
    return await paidBefore(row, viewer) ? 'own' : 'pantopus';
  } catch (err) {
    logger.warn('crewDayLinks.basis_unread', { linkId: row.crew_day_link_id, error: err.message });
    return 'own';
  }
}
/** The question itself. Throws when it can't be read. */
async function paidBefore(row, viewer) {
  const crewId = row.business_user_id;
  const before = (payer) => {
    const query = payer(supabaseAdmin.from('Payment').select('id', { count: 'exact', head: true }))
      .or(HELD).or(`payee_id.eq.${crewId},metadata->>business_user_id.eq.${crewId}`)
      .or(`metadata->>crew_day_link_id.is.null,metadata->>crew_day_link_id.neq.${row.crew_day_link_id}`);
    // A second part of this visit cannot turn the first into prior business.
    return row.crew_day_booking_id
      ? query.or(`metadata->>crew_day_booking_id.is.null,metadata->>crew_day_booking_id.neq.${row.crew_day_booking_id}`)
      : query;
  };
  const accounts = viewer.id ? [viewer.id] : (await findAccounts(viewer.guest.email)).map((account) => account.id);
  const counts = await Promise.all([
    ...(accounts.length ? [before((query) => query.in('payer_id', accounts))] : []),
    ...(viewer.guest ? [before((query) => query.eq('is_guest', true).eq('metadata->>guest_email_hash', guestCheckout.sha256(viewer.guest.email)))] : []),
  ]);
  const failed = counts.find((answer) => answer.error);
  if (failed) throw new Error(failed.error.message);
  if (row.crew_day_booking_id && (!counts.length || counts.some(answer => !Number.isSafeInteger(answer.count)))) {
    throw new Error('Could not confirm prior business');
  }
  return counts.some((answer) => answer.count > 0);
}

const rowId = (link, payer) => crypto.createHash('sha256').update(`pantopus:crew-day-pay:v1:${link.id}:${payer}`.toLowerCase()).digest('hex').slice(0, 32);

/**
 * The row an account pays: the one it left unfinished here, else a new one. An account that has paid pays again (for
 * another house) only when it says so with a request id of its own, so an app that never sends one can't pay twice.
 */
async function accountRowId(link, userId, requestId) {
  const mine = await rowsOf(link, userId);
  const open = mine.find((row) => ['sent', 'viewed', 'overdue'].includes(row.status));
  if (open) return open.id;
  if (!requestId && mine.some((row) => row.status === 'paid')) throw fail(409, 'ALREADY_PAID', 'This payment already went through.');
  return rowId(link, `${userId}:${requestId || `try-${mine.length}`}`);
}

/**
 * One house pays the link: a row of its own (a retry answers the same one), then the payment sheet. `house` is what they
 * typed for the crew to know them by; going back and typing another puts it right.
 */
async function start(link, viewer, { house = null, requestId = null, ...payment }) {
  const business = await payLinks.publicBusiness(link.business_user_id);
  const why = await closedBy(link, business);
  if (why && why !== 'paused') throw closed();
  if (await shared.isBusinessInsider(business.id, viewer.id)) throw fail(400, shared.OWN_BUSINESS.code, shared.OWN_BUSINESS.error);
  if (viewer.id && await require('../blockService').isBlocked(viewer.id, business.id)) throw closed();
  const id = viewer.guest ? rowId(link, `guest-${viewer.guest.ref}`) : await accountRowId(link, viewer.id, requestId);
  // Refused here before a new row is made for it. One started earlier goes on: it may have been paid, and if it wasn't,
  // startPayment lets its card go and refuses.
  const [earlier] = await read(supabaseAdmin.from('BusinessInvoice').select('id').eq('id', id), 'Crew Day payment read failed');
  if (!earlier) await mustTakePayments(link.total_cents);
  const label = houseOf(house);
  // The receipt says which house and which day; the crew's lists show the house by its label.
  const words = { customer_label: label, memo: [label, link.memo].filter(Boolean).join(' · ') || null };
  return payLinks.payOwnRow({
    id,
    business_user_id: business.id,
    crew_day_link_id: link.id,
    line_items: link.line_items,
    subtotal_cents: link.subtotal_cents,
    tax_cents: link.tax_cents,
    tips_on: false,
    total_cents: link.total_cents,
    ...words,
  }, viewer, { ...payment, corrected: label ? words : {} });
}

/**
 * The payer's own row on the link, for confirming its payment: the one their receipt token opens, also when they have
 * signed in since they started it; else their account's newest. Null when there is none.
 */
async function rowToConfirm(link, viewer, receiptToken) {
  const found = await guestCheckout.rowForReceipt(receiptToken, ['invoice']);
  if (found?.row.crew_day_link_id === link.id) return found.row;
  return viewer ? (await rowsOf(link, viewer.id)).find((row) => row.payment_id) || null : null;
}

// ── The admin's side ─────────────────────────────────────────

const whatOf = (link) => link.line_items?.[0]?.description || 'Crew Day';
const priceText = (link) => `${shared.money(link.subtotal_cents)}${link.tax_cents ? ` plus ${shared.money(link.tax_cents)} sales tax` : ''}`;
const quoteOf = (link) => senderQuote({ payeeUserId: link.business_user_id, amountCents: link.subtotal_cents, taxCents: link.tax_cents, basis: 'pantopus' });

/** Makes a link for the crew: what a house gets, its price (and the sales tax the crew collects on it), the street and day, and the last day to pay. */
async function makeLink(crew, body, adminId) {
  const { what, price_cents: price, tax_cents: tax, where, last_day: lastDay } = body || {};
  const item = clean(what, WORDS_MAX);
  if (!item) throw invalid('Say what each house pays for.', 'what');
  // No new street is charged while Crew Days take no paid commitments.
  refuseNew('crew');
  const business = await payLinks.publicBusiness(crew.id);
  const missing = await missingFor(crew.id, business);
  if (missing) throw fail(409, 'CREW_NOT_READY', missing);
  if (!Number.isSafeInteger(price) || price < PAY_LINK_MIN || price > PAY_LINK_MAX) {
    throw invalid(`A house can pay ${shared.money(PAY_LINK_MIN)} to ${shared.money(PAY_LINK_MAX)}.`, 'price_cents');
  }
  if (tax !== undefined && tax !== null && !(Number.isSafeInteger(tax) && tax >= 0)) throw invalid('Enter the sales tax in dollars and cents.', 'tax_cents');
  const { taxCents } = await checkedTipsAndTax(crew.id, { taxCents: tax || 0 }, price);
  const day = lastDay ? DateTime.fromISO(String(lastDay), { zone: 'utc' }) : null;
  const first = DateTime.fromISO(today(business), { zone: 'utc' });
  if (day && !(/^\d{4}-\d{2}-\d{2}$/.test(String(lastDay)) && day.isValid && day >= first && day <= first.plus({ days: MAX_DAYS }))) {
    throw invalid('Choose a last day from today to a year from now.', 'last_day');
  }
  const [link] = await read(supabaseAdmin.from('BusinessInvoice').insert({
    business_user_id: crew.id,
    recipient_user_id: null,
    line_items: [{ description: item, amount_cents: price, quantity: 1 }],
    subtotal_cents: price,
    tax_cents: taxCents,
    fee_basis: 'pantopus',
    total_cents: price + taxCents,
    status: 'draft',
    due_date: day ? day.toISO() : null,
    memo: clean(where, WORDS_MAX) || null,
    pay_link_token: payLinks.newToken(),
    way_in: 'counter_qr',
    started_by: 'business',
  }).select(), 'Crew Day link not made');
  void audit({ businessUserId: crew.id, actorUserId: adminId, action: 'finance.crew_day_link_create', targetType: 'BusinessInvoice', targetId: link.id,
    metadata: { total_cents: link.total_cents } });
  await tellCrew(link).catch((err) => logger.warn('crewDayLinks.crew_not_told', { linkId: link.id, error: err.message }));
}

/** The crew's money people hear what a house will pay and what Pantopus keeps of it, before anyone pays. */
async function tellCrew(link) {
  const { getTeamMembersWithPermissions } = require('../../utils/businessPermissions');
  const { createNotification } = require('../notificationService');
  const [staff, quote] = await Promise.all([getTeamMembersWithPermissions(link.business_user_id, ['finance.view']), quoteOf(link)]);
  await Promise.all(staff.map((userId) => createNotification({
    userId,
    type: 'crew_day_link',
    title: 'Your Crew Day has a payment link',
    body: `${[whatOf(link), link.memo].filter(Boolean).join(', ')}: each house pays ${priceText(link)}. Pantopus keeps ${quote.fee_pct}%, card processing included, `
      + `and you get ${quote.you_get_text}${link.tax_cents ? ', sales tax included' : ''}.`,
    link: `/app/businesses/${link.business_user_id}/dashboard?tab=money`,
    metadata: { business_id: link.business_user_id },
    context: 'personal',
    idempotencyKey: `crew-day-link:${link.id}:${userId}`,
  })));
}

/** Stops a link: nobody new can pay it. A payment already started on it can still finish. */
async function stopLink(crew, linkId, adminId) {
  const stopped = UUID.test(String(linkId)) ? await read(linksOnly(supabaseAdmin.from('BusinessInvoice').update({ status: 'void' }))
    .eq('id', linkId).eq('business_user_id', crew.id).eq('status', 'draft').select('id'), 'Crew Day link not stopped') : [];
  if (!stopped.length) throw fail(404, 'LINK_NOT_FOUND', "That link isn't open any more.");
  void audit({ businessUserId: crew.id, actorUserId: adminId, action: 'finance.crew_day_link_stop', targetType: 'BusinessInvoice', targetId: linkId });
}

/** The crew's links as the admin page shows them, newest first, each with the rows houses have paid on it (`paid`), oldest first. */
async function linksOf(crewId) {
  const links = await read(linksOnly(supabaseAdmin.from('BusinessInvoice').select('*')).eq('business_user_id', crewId)
    .order('created_at', { ascending: false }).limit(MAX_LISTED), 'Crew Day links read failed');
  const business = await payLinks.publicBusiness(crewId);
  const missing = await missingFor(crewId, business);
  if (!links.length) return { links: [], missing };
  const rows = await shared.readByIds(links.map((link) => link.id), (ids) => supabaseAdmin.from('BusinessInvoice')
    .select('id, crew_day_link_id, customer_label, recipient_user_id, guest_name, status, total_cents, fee_basis, paid_at, '
      + 'payment:payment_id(amount_total, refunded_amount, amount_platform_fee, payment_status)')
    .in('crew_day_link_id', ids).not('paid_at', 'is', null).order('paid_at'));
  const names = await shared.personNames(rows.map((row) => row.recipient_user_id));
  const views = await Promise.all(links.map(async (link) => {
    const paid = rows.filter((row) => row.crew_day_link_id === link.id && row.payment);
    const [quote, why] = await Promise.all([quoteOf(link), closedBy(link, business)]);
    const sum = (of) => paid.reduce((total, row) => total + (of(row.payment) || 0), 0);
    const back = sum((payment) => payment.refunded_amount);
    const until = lastDayOf(link) ? shared.dayText(link.due_date) : null;
    return {
      id: link.id,
      url: payLinks.payLinkUrl(link.pay_link_token),
      what: whatOf(link),
      price_text: priceText(link),
      where: link.memo || null,
      open: !why,
      state_text: { stopped: 'Stopped', ended: `Closed after ${until}`, crew: 'Not taking payments', paused: 'Paused with all paid Crew Days' }[why] || (until ? `Open through ${until}` : 'Open'),
      keeps_text: `Pantopus keeps ${quote.pantopus_fee_text} of each house's payment (${quote.fee_pct}%), card processing included. The crew gets ${quote.you_get_text}${link.tax_cents ? ', its sales tax included' : ''}.`,
      paid_text: paid.length ? `${paid.length} paid, ${shared.money(sum((payment) => payment.amount_total))}${back ? `, ${shared.money(back)} refunded` : ''}. `
        + `Pantopus kept ${shared.money(sum((payment) => (payment.payment_status === 'refunded_full' ? 0 : payment.amount_platform_fee)))}.` : 'Nobody has paid yet.',
      paid: paid.map((row) => ({
        ...row,
        who: shared.withHouse(row, row.recipient_user_id ? names.get(String(row.recipient_user_id))?.short || 'A customer' : guestCheckout.guestShortName(row.guest_name)),
        on: shared.dayText(row.paid_at, zoneOf(business)),
      })),
    };
  }));
  return { links: views, missing };
}

module.exports = { isLink, preview, start, mustTakePayments, letGo, mayCapture, whyLetGo, basisFor, paidBefore, rowToConfirm, makeLink, stopLink, linksOf };
