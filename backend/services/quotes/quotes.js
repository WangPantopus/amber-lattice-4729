'use strict';

/**
 * Quotes in chat (Wave C): a business sends a customer a price in their conversation, the customer accepts it (with a
 * deposit by card when the quote asks for one), and the business sends the final bill.
 *
 *  - A quote never changes once sent. Changing one sends another that replaces it, in one transaction.
 *  - The deposit and the final bill are ordinary invoices (BusinessInvoice.quote_id, quote_part), paid, refunded and
 *    paid out by the invoice rail. This file takes no money: the rail tells it when one is paid (onInvoicePaid, part of
 *    invoicePayments' follow-ups, which the hourly job finishes after a crash).
 *  - Races are decided in the database under the quote's row lock (send_, accept_ and close_business_quote): see the
 *    migration 20261209125000. Before a quote is closed, a deposit being paid is settled with Stripe first, so one that
 *    went through counts as accepted.
 *  - Expiry is read from the clock (`expires_at`), never stored.
 *
 * Errors thrown carry statusCode, code, a message that is safe to show and, about a quote that moved on, `quoteId`: the
 * route answers its card as it is now.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isUnpublishedBusiness } = require('../../utils/visibilityPolicy');
const { UNPUBLISHED_BUSINESS_REFUSAL } = require('../chatBusinessAccess');
const { audit } = require('../businessActing');
const { isFeatureEnabled } = require('../featureFlagService');
const shared = require('../businessMoney/shared');
const invoicePayments = require('../businessMoney/invoicePayments');
const invoiceSending = require('../businessMoney/invoices');
const { refundableOf } = require('../businessMoney/refunds');
const { correctionOf } = require('../businessMoney/feeCorrection');
const { senderQuote, PAYOUT_TEXT } = require('../businessMoney/senderQuote');
const quoteCards = require('./quoteCards');
const quoteNotices = require('./quoteNotices');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIN_TOTAL_CENTS = 100;
const MAX_TOTAL_CENTS = 2_500_000;
const GOOD_FOR_DAYS = 14;
const MAX_GOOD_FOR_DAYS = 90;
const MAX_START_AHEAD_DAYS = 365;
// A visit that couldn't be tried (a read or a write failed) is tried again after these waits, then the team is told.
const VISIT_RETRY_MS = [2000, 8000];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
// A deposit whose payment began while the quote was good may finish a little after.
const LATE_DEPOSIT_MS = 60 * 60 * 1000;
const PAYOUT_AFTER_MS = 48 * 60 * 60 * 1000;
const STATES = ['sent', 'accepted', 'declined', 'expired', 'withdrawn', 'replaced', 'done'];
const UNPAID = ['sent', 'viewed', 'overdue'];

const { money } = shared;
// Real-World Dispatch: a quote that answers a private invite keeps its dispatch in step (loaded when first asked).
const dispatchLink = () => require('../dispatch/quoteLink');
const fail = (status, code, error, extra = {}) => Object.assign(new Error(error), { statusCode: status, code, ...extra });
const same = (a, b) => Boolean(a) && Boolean(b) && String(a).toLowerCase() === String(b).toLowerCase();
const notFound = () => fail(404, 'QUOTE_NOT_FOUND', "That quote isn't here any more.");
const unavailable = () => fail(503, 'UNAVAILABLE', "We couldn't load this quote. Please try again.");

// ── Reading ──────────────────────────────────────────────────

async function readQuote(quoteId) {
  if (!UUID.test(String(quoteId || ''))) return null;
  const { data, error } = await supabaseAdmin.from('BusinessQuote').select('*').eq('id', quoteId).maybeSingle();
  if (error) throw unavailable();
  return data || null;
}

/** The business's own quote, or the 404. */
async function businessQuote(businessId, quoteId) {
  const quote = await readQuote(quoteId);
  if (!quote || !same(quote.business_user_id, businessId)) throw notFound();
  return quote;
}

async function readRow(quoteId, actorId) {
  let rows;
  try {
    rows = await quoteCards.readRows([quoteId], actorId);
  } catch (err) {
    logger.warn('quotes.row_unread', { quoteId, error: err.message });
    throw unavailable();
  }
  return rows.get(String(quoteId).toLowerCase()) || null;
}

/** The card of one quote for the person acting as the `customer` or the `business`. */
async function cardFor(quoteId, actorId, role) {
  const row = await readRow(quoteId, actorId);
  if (!row) throw notFound();
  return quoteCards.cardFromRow(row, role);
}

/**
 * Which side of the quote this person is on: its customer; or the business, for whoever on its team answers its
 * conversations, handles its quotes or sees its money. Null for anyone else.
 */
async function sideOf(quote, userId) {
  if (same(quote.customer_user_id, userId)) return 'customer';
  const { getUserAccess } = require('../../utils/businessPermissions');
  const access = await getUserAccess(quote.business_user_id, userId);
  if (!access.hasAccess) return null;
  if (access.permissions.includes('quotes.manage') || access.permissions.includes('finance.view')) return 'business';
  return (await require('../chatBusinessAccess').canReplyAsBusiness(quote.business_user_id, userId)) ? 'business' : null;
}

function lineView(item) {
  const quantity = Number(item.quantity || 1);
  const amount = Number(item.amount_cents || 0);
  return { description: item.description, quantity, amount_cents: amount, amount_text: money(amount), total_cents: amount * quantity, total_text: money(amount * quantity) };
}

/** GET /quotes/:id — the whole quote: its card, lines and note. */
async function detail(quoteId, userId) {
  const quote = await readQuote(quoteId);
  const role = quote ? await sideOf(quote, userId) : null;
  if (!role) throw notFound();
  const row = await readRow(quoteId, userId);
  if (!row) throw notFound();
  const card = quoteCards.cardFromRow(row, role);
  const { tax_cents: tax, subtotal_cents: subtotal, total_cents: quoted } = row.quote;
  // The customer, deciding: what is due now and what later. Afterwards, and for the business, what each part is.
  const deciding = role === 'customer' && card.state === 'sent';
  // One their bank sent back is in the card's own words.
  const depositLabel = { paid: 'Deposit paid', refunded: role === 'customer' && row.deposit?.returned?.made < row.deposit?.returned?.cents ? 'Deposit' : 'Deposit refunded' }[card.deposit_state] || (deciding ? 'Deposit now' : 'Deposit');
  const back = (role === 'customer' ? row.money?.reached : row.money?.back) || 0;
  const rows = [
    ...(tax > 0 ? [{ key: 'subtotal', label: 'Subtotal', cents: subtotal, text: money(subtotal) }, { key: 'tax', label: 'Sales tax', cents: tax, text: money(tax) }] : []),
    { key: 'total', label: 'Total', cents: quoted, text: money(quoted) },
    ...(card.deposit_cents > 0 ? [{ key: 'deposit', label: depositLabel, cents: card.deposit_cents, text: card.deposit_text }] : []),
    ...(card.deposit_cents > 0 && card.balance_cents > 0 ? [{ key: 'balance', label: deciding ? 'Balance later' : 'Balance', cents: card.balance_cents, text: card.balance_text }] : []),
    // The final bill may have changed the price (its lines above are the quote's own), and some of it may have gone back.
    ...(card.total_cents !== quoted || back > 0 ? [{ key: 'paid', label: 'Paid in all', cents: card.total_cents, text: card.total_text }] : []),
    ...(back > 0 ? [{ key: 'refunded', label: 'Refunded', cents: back, text: money(back) }] : []),
  ];
  return {
    card,
    lines: row.quote.line_items.map(lineView),
    rows,
    subtotal_cents: subtotal,
    subtotal_text: money(subtotal),
    tax_cents: tax,
    tax_text: tax > 0 ? money(tax) : null,
    // Where the customer said they are, for a visit to them: only ever theirs to read here (the team reads it on the visit).
    visit_address: role === 'customer' ? quoteCards.visitAddressOf(row) : null,
    note: row.quote.note || null,
    change: card.actions.revise ? changeForm(row) : null,
    decline_reason: role === 'business' ? row.quote.decline_reason || null : null,
  };
}

/**
 * The form "Change quote" opens with: what POST /businesses/:id/quotes took, less what has passed (a time, an expiry).
 * Sent back with replaces_quote_id and a new client_request_id, it is the same quote again.
 */
function changeForm({ quote, time_zone }) {
  const zone = quoteCards.zoneOf({ time_zone });
  const ahead = (at) => Boolean(at) && Date.parse(at) > Date.now();
  return {
    customer_user_id: quote.customer_user_id,
    title: quote.title,
    line_items: quote.line_items.map((item) => ({ description: item.description, amount_cents: item.amount_cents, quantity: item.quantity || 1 })),
    tax_cents: quote.tax_cents,
    deposit_cents: quote.deposit_cents,
    start_at: ahead(quote.start_at) ? new Date(quote.start_at).toISOString() : null,
    duration_min: ahead(quote.start_at) ? quote.duration_min || null : null,
    note: quote.note || null,
    expires_at: ahead(quote.expires_at) ? DateTime.fromISO(quote.expires_at, { zone }).toISODate() : null,
    catalog_item_id: quote.catalog_item_id || null,
  };
}

const encodeCursor = (quote) => Buffer.from(`${quote.created_at}|${quote.id}`).toString('base64url');
function decodeCursor(value) {
  if (!value) return null;
  const [at, id] = Buffer.from(String(value), 'base64url').toString('utf8').split('|');
  // As the database writes a time: it goes into the query's text.
  return TIMESTAMP.test(at || '') && UUID.test(id || '') ? { at, id } : null;
}

/** GET /businesses/:id/quotes — a page of the business's quotes, newest first. */
async function list(businessId, actorId, { status = null, cursor = null, limit = 20 } = {}) {
  const size = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));
  const now = new Date().toISOString();
  let query = supabaseAdmin.from('BusinessQuote').select('id, created_at').eq('business_user_id', businessId)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(size + 1);
  if (status === 'open') query = query.or(`status.eq.accepted,and(status.eq.sent,expires_at.gt."${now}")`);
  else if (status === 'sent') query = query.eq('status', 'sent').gt('expires_at', now);
  else if (status === 'expired') query = query.eq('status', 'sent').lte('expires_at', now);
  else if (STATES.includes(status)) query = query.eq('status', status);
  const after = decodeCursor(cursor);
  if (after) query = query.or(`created_at.lt."${after.at}",and(created_at.eq."${after.at}",id.lt.${after.id})`);
  const { data, error } = await query;
  if (error) throw fail(503, 'UNAVAILABLE', "We couldn't load the quotes. Please try again.");
  const page = (data || []).slice(0, size);
  const rows = await quoteCards.readRows(page.map((quote) => quote.id), actorId);
  return {
    quotes: page.map((quote) => rows.get(quote.id)).filter(Boolean).map((row) => quoteCards.cardFromRow(row, 'business')),
    next_cursor: (data || []).length > size ? encodeCursor(page[page.length - 1]) : null,
  };
}

// What a customer may ask their list for. 'open' is a quote waiting for their answer.
const MINE = ['open', 'accepted', 'done', 'declined', 'expired', 'withdrawn'];

/** GET /quotes/mine: a page of this customer's quotes from every business, newest first; never one a newer quote replaced. */
async function listMine(customerId, { status = null, cursor = null, limit = 20 } = {}) {
  if (status && !MINE.includes(status)) throw fail(400, 'INVALID_STATUS', 'Choose a status from the list.');
  const after = decodeCursor(cursor);
  if (cursor && !after) throw fail(400, 'INVALID_CURSOR', 'Start this list again.');
  const size = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));
  const now = new Date().toISOString();
  let query = supabaseAdmin.from('BusinessQuote').select('id, created_at').eq('customer_user_id', customerId).neq('status', 'replaced')
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(size + 1);
  if (status === 'open') query = query.eq('status', 'sent').gt('expires_at', now);
  else if (status === 'expired') query = query.eq('status', 'sent').lte('expires_at', now);
  else if (status) query = query.eq('status', status);
  if (after) query = query.or(`created_at.lt."${after.at}",and(created_at.eq."${after.at}",id.lt.${after.id})`);
  const { data, error } = await query;
  if (error) throw fail(503, 'UNAVAILABLE', "We couldn't load your quotes. Please try again.");
  const page = data.slice(0, size);
  let rows;
  try {
    rows = await quoteCards.readRows(page.map((quote) => quote.id), customerId);
  } catch (err) {
    logger.warn('quotes.mine_unread', { error: err.message });
    throw fail(503, 'UNAVAILABLE', "We couldn't load your quotes. Please try again.");
  }
  return {
    quotes: page.map((quote) => rows.get(quote.id)).filter(Boolean).map((row) => ({
      ...quoteCards.cardFromRow(row, 'customer'),
      room_id: row.quote.room_id || null,
      message_id: row.quote.id,
      created_at: new Date(row.quote.created_at).toISOString(),
      task_id: row.quote.source_gig_id || null,
      deep_link: row.quote.room_id ? `/app/chat/${row.quote.room_id}` : null,
      deposit_invoice_id: row.deposit?.paid_at ? row.deposit.id : null,
      booking: row.visit ? { id: row.visit.id, status: row.visit.status, start_at: row.quote.start_at ? new Date(row.quote.start_at).toISOString() : null } : null,
      pdf_url: `/api/quotes/${row.quote.id}/pdf`,
    })),
    next_cursor: data.length > size ? encodeCursor(page[page.length - 1]) : null,
  };
}

// ── Sending ──────────────────────────────────────────────────

/** The most a part deposit can be: the tax is on the final bill, whose lines must cover it and the card minimum. */
function depositMax(subtotal, tax) {
  const most = subtotal - Math.max(tax, invoicePayments.MIN_CARD_CENTS);
  return most >= invoicePayments.MIN_CARD_CENTS ? most : 0;
}

/** Why this deposit can't be asked for, in words, or null. */
function depositError(subtotal, tax, deposit) {
  const total = subtotal + tax;
  if (deposit === 0 || deposit === total) return null;
  const most = depositMax(subtotal, tax);
  if (deposit > most) return most > 0 ? `A deposit can be up to ${money(most)}, or the whole ${money(total)}.` : `The deposit for this can only be the whole ${money(total)}.`;
  return deposit < invoicePayments.MIN_CARD_CENTS ? `A deposit must be at least ${money(invoicePayments.MIN_CARD_CENTS)}.` : null;
}

/**
 * When the quote stops being good: the end of that day where the business is, so "Good until Dec 22" is true. A day
 * asked for ("2026-12-22") is the business's own day, not midnight in London.
 */
function goodUntil(asked, zone, at = DateTime.now()) {
  const now = at.setZone(zone);
  const day = !asked ? now.plus({ days: GOOD_FOR_DAYS }) : DAY.test(asked) ? DateTime.fromISO(asked, { zone }) : DateTime.fromISO(asked).setZone(zone);
  if (!day.isValid) throw fail(422, 'VALIDATION', 'Choose a day.', { field: 'expires_at' });
  // To the second, as it is saved: in the day's last second the day is over.
  const until = day.endOf('day').startOf('second');
  if (until <= now) throw fail(422, 'VALIDATION', 'Choose a day that isn\'t over yet.', { field: 'expires_at' });
  if (day.startOf('day') > now.plus({ days: MAX_GOOD_FOR_DAYS })) throw fail(422, 'VALIDATION', `A quote can be good for up to ${MAX_GOOD_FOR_DAYS} days.`, { field: 'expires_at' });
  return until.toUTC().toISO();
}

/** Nobody accepts a job whose time has come: a quote with an earlier start is good until then. */
const endOf = (startAt, until) => (startAt && Date.parse(startAt) < Date.parse(until) ? startAt : until);

const cleanText = (value) => String(value || '').replace(/\s+/g, ' ').trim();
const cleanLines = (items) => items.map((item) => ({ description: cleanText(item.description), amount_cents: item.amount_cents, quantity: item.quantity || 1 }));

/** The new quote's columns from the request, checked. Throws the refusal, with the field. */
async function checkedQuote(businessId, body) {
  const lines = cleanLines(body.line_items);
  if (lines.some((line) => !line.description)) throw fail(422, 'VALIDATION', 'Say what each line is for.', { field: 'line_items' });
  const subtotal = invoiceSending.subtotalOf(lines);
  const tax = Number(body.tax_cents || 0);
  const deposit = Number(body.deposit_cents || 0);
  const total = subtotal + tax;
  if (total < MIN_TOTAL_CENTS || total > MAX_TOTAL_CENTS) {
    throw fail(422, 'VALIDATION', `A quote can be ${money(MIN_TOTAL_CENTS)} to ${money(MAX_TOTAL_CENTS)}.`, { field: 'line_items' });
  }
  await invoiceSending.checkedTipsAndTax(businessId, { taxCents: tax }, subtotal);
  const wrongDeposit = depositError(subtotal, tax, deposit);
  if (wrongDeposit) throw fail(422, 'VALIDATION', wrongDeposit, { field: 'deposit_cents' });
  if (body.duration_min && !body.start_at) throw fail(422, 'VALIDATION', 'Choose when it starts.', { field: 'start_at' });
  if (body.start_at && new Date(body.start_at) <= new Date()) throw fail(422, 'VALIDATION', 'Choose a time that hasn\'t passed.', { field: 'start_at' });
  // A deposit is paid out after the job's time, and an accepted quote's time can't be changed: a wrong year would hold it.
  if (body.start_at && new Date(body.start_at).getTime() > Date.now() + MAX_START_AHEAD_DAYS * 24 * 60 * 60 * 1000) {
    throw fail(422, 'VALIDATION', 'Choose a time within the next year.', { field: 'start_at' });
  }
  const zone = await shared.businessClock(businessId);
  const startAt = body.start_at ? new Date(body.start_at).toISOString() : null;
  const until = goodUntil(body.expires_at, zone);
  if (body.catalog_item_id) {
    const { data, error } = await supabaseAdmin.from('BusinessCatalogItem').select('id').eq('id', body.catalog_item_id).eq('business_user_id', businessId).maybeSingle();
    if (error) throw unavailable();
    if (!data) throw fail(422, 'VALIDATION', "That service isn't on this business any more.", { field: 'catalog_item_id' });
  }
  return {
    title: cleanText(body.title).slice(0, 120) || lines[0].description.slice(0, 120),
    line_items: lines,
    note: String(body.note || '').trim() || null,
    subtotal_cents: subtotal,
    tax_cents: tax,
    total_cents: total,
    deposit_cents: deposit,
    start_at: startAt,
    duration_min: startAt ? body.duration_min || null : null,
    expires_at: endOf(startAt, until),
    catalog_item_id: body.catalog_item_id || null,
  };
}

/**
 * POST /businesses/:id/quotes/preview — what the customer pays and the business gets; nothing saved. `basis` when the
 * caller has decided who brought the customer (a quote for a task, services/gig/localRequests).
 */
async function preview(businessId, body, { basis: given = null } = {}) {
  const lines = cleanLines(body.line_items || []);
  const subtotal = invoiceSending.subtotalOf(lines);
  const tax = Math.min(Number(body.tax_cents || 0), subtotal);
  const total = subtotal + tax;
  if (total > MAX_TOTAL_CENTS) throw fail(422, 'VALIDATION', `A quote can be ${money(MIN_TOTAL_CENTS)} to ${money(MAX_TOTAL_CENTS)}.`, { field: 'line_items' });
  const asked = Number(body.deposit_cents || 0);
  const wrong = total > 0 ? depositError(subtotal, tax, asked) : null;
  const deposit = wrong || total === 0 ? 0 : asked;
  const [basis, ready, zone] = await Promise.all([
    given || quoteFeeBasis({ businessUserId: businessId, customerUserId: body.customer_user_id || null }),
    shared.payoutAccountReady(businessId).then(Boolean),
    shared.businessClock(businessId),
  ]);
  const most = depositMax(subtotal, tax);
  // One-tap deposits, in whole dollars; none the rules refuse.
  const choices = [['quarter', '25%', 0.25], ['half', 'Half', 0.5]].map(([key, label, share]) => ({ key, label, cents: Math.round((total * share) / 100) * 100 }))
    .filter((choice) => choice.cents >= MIN_TOTAL_CENTS && choice.cents <= most)
    .concat(total >= MIN_TOTAL_CENTS ? [{ key: 'all', label: 'All of it', cents: total }] : []);
  return {
    quote: {
      ...(await priced(businessId, { subtotal, tax, deposit, basis })),
      ...(deposit > 0 ? { payout_text: `${PAYOUT_TEXT} If you set a time, the deposit is paid out 48 hours after the job.` } : {}),
      deposit_cents: deposit,
      deposit_text: deposit > 0 ? money(deposit) : null,
      balance_cents: total - deposit,
      balance_text: money(total - deposit),
    },
    payouts_ready: ready,
    payouts_text: ready ? null : 'Set up payouts first.',
    deposit_max_cents: most,
    deposit_error: wrong,
    deposit_choices: choices.map((choice) => ({ ...choice, text: money(choice.cents) })),
    time_zone: zone,
    // Who brought the customer, as priced here: a changed quote for a task sends it back.
    fee_basis: basis,
  };
}

/** What the business gets for the whole job, as the invoice form says it: with a deposit, its two payments added up. */
async function priced(businessId, { subtotal, tax, deposit, basis }) {
  const total = subtotal + tax;
  if (deposit === 0 || deposit === total) return senderQuote({ payeeUserId: businessId, amountCents: subtotal, taxCents: tax, basis });
  const [first, rest] = await Promise.all([
    senderQuote({ payeeUserId: businessId, amountCents: deposit, basis }),
    senderQuote({ payeeUserId: businessId, amountCents: subtotal - deposit, taxCents: tax, basis }),
  ]);
  const sum = (key) => first[key] + rest[key];
  const add = (key) => ({ [`${key}_cents`]: sum(`${key}_cents`), [`${key}_text`]: money(sum(`${key}_cents`)) });
  return {
    ...rest, ...add('customer_pays'), ...add('pantopus_fee'), ...add('card_fee'), ...add('you_get'),
    lines: rest.lines.map((line, i) => ({ ...line, cents: line.cents + first.lines[i].cents, text: money(line.cents + first.lines[i].cents) })),
  };
}

/**
 * A retry of the same send: the same customer, price, words, time and service. Not how long it is good for: unasked,
 * that is counted from the clock of each try.
 */
function sameQuote(saved, wanted) {
  const at = (value) => (value ? new Date(value).getTime() : null);
  const key = (q) => JSON.stringify([q.customer_user_id, q.title, q.line_items.map((l) => [l.description, l.amount_cents, l.quantity || 1]),
    q.tax_cents, q.deposit_cents, q.replaces_quote_id || null, q.catalog_item_id || null]).toLowerCase()
    + JSON.stringify([at(q.start_at), q.start_at ? q.duration_min || null : null, q.note || null]);
  return key(saved) === key(wanted);
}

/** To the letter: `sameQuote` reads past capitals, which is right for a retry and not for a correction. */
const sameWords = (saved, columns) => JSON.stringify([saved.title, saved.line_items.map((l) => l.description)]) === JSON.stringify([columns.title, columns.line_items.map((l) => l.description)]);

/** What a quote says, but for how long it is good for. */
const sameButDay = (saved, columns) => sameWords(saved, columns)
  && sameQuote(saved, { ...columns, customer_user_id: saved.customer_user_id, replaces_quote_id: saved.replaces_quote_id });

// Two presses this far apart are one answer, also when midnight falls between them.
const SAME_PRESS_MS = 2 * 60 * 1000;

/**
 * Whether `body` says just what this quote says already, its last day included, while the customer can still accept it.
 * Throws what sending it would refuse. The last day is compared as the end of the day it was turned into; with no day
 * chosen, as the usual end counted from now or from two minutes ago.
 */
async function alreadySays(businessId, saved, body) {
  const open = () => saved.status === 'sent' && Date.parse(saved.expires_at) > Date.now();
  if (!open() || !same(saved.customer_user_id, body.customer_user_id)) return false;
  const columns = await checkedQuote(businessId, body);
  if (!open() || !sameButDay(saved, columns)) return false;
  const ends = [columns.expires_at];
  if (!body.expires_at) ends.push(endOf(columns.start_at, goodUntil(null, await shared.businessClock(businessId), DateTime.now().minus(SAME_PRESS_MS))));
  return ends.some((end) => Date.parse(end) === Date.parse(saved.expires_at));
}

/** What is new in a changed quote, for the customer's words: its price, only its last day (written out), or the rest. */
async function whatChanged(businessId, old, columns) {
  if (old.total_cents !== columns.total_cents) return { price: true };
  if (!sameButDay(old, columns)) return {};
  return { goodUntil: shared.dayText(columns.expires_at, await shared.businessClock(businessId)) };
}

/**
 * Whether this changes the business's quote for a task of theirs that still waits for an answer: it may be changed although
 * they never wrote to the business. Not once it is answered or over, nor by a business they have hidden from.
 */
async function answersTheirTask(businessId, customerId, quoteId) {
  const old = await readQuote(quoteId);
  return Boolean(old?.source_gig_id) && same(old.business_user_id, businessId) && same(old.customer_user_id, customerId)
    && old.status === 'sent' && Date.parse(old.expires_at) > Date.now() && !(await invoiceSending.hidFrom(businessId, customerId));
}

/**
 * POST /businesses/:id/quotes — sends a quote, or (replacesQuoteId) changes one. The caller has checked quotes.manage.
 * Answers { quote, made }: made is false when a retry found the first.
 * `source` is { gigId, basis } for the answer to a public task shown to the business (services/gig/localRequests): the task
 * and who brought the customer are fixed on the quote as it is written.
 */
async function send({ businessId, businessName, actorId, body, invited = false, source = null }) {
  const { customer_user_id: customerId, client_request_id: clientRequestId, replaces_quote_id: replacesId = null } = body;
  const { data: earlier, error: earlierError } = await supabaseAdmin.from('BusinessQuote').select('*')
    .eq('business_user_id', businessId).eq('client_request_id', clientRequestId).maybeSingle();
  if (earlierError) throw unavailable();
  const wantedKey = { customer_user_id: customerId, title: cleanText(body.title).slice(0, 120) || cleanText(body.line_items[0].description).slice(0, 120),
    line_items: cleanLines(body.line_items), tax_cents: Number(body.tax_cents || 0), deposit_cents: Number(body.deposit_cents || 0), replaces_quote_id: replacesId,
    start_at: body.start_at || null, duration_min: body.duration_min || null, note: String(body.note || '').trim() || null, catalog_item_id: body.catalog_item_id || null };
  const acknowledge = (saved) => {
    if (!sameQuote(saved, wantedKey)) throw fail(409, 'QUOTE_REQUEST_REUSED', 'This quote was already sent with other details.', { quoteId: saved.id });
    return { quote: saved, made: false };
  };
  if (earlier) return acknowledge(earlier);

  if (await isUnpublishedBusiness(businessId)) throw fail(403, UNPUBLISHED_BUSINESS_REFUSAL.code, UNPUBLISHED_BUSINESS_REFUSAL.error);
  const customer = await invoiceSending.readRecipient(customerId);
  // Never says why: someone the business doesn't know, a block either way, or one of its own team.
  // `invited`: the quote answers a private dispatch invite the customer chose to send this business (services/dispatch).
  const agreed = invited || (customer && replacesId ? await answersTheirTask(businessId, customerId, replacesId) : false);
  if (!customer || !(await invoiceSending.mayBeSentTo(businessId, actorId, customer, { asking: true, agreed }))) throw fail(422, 'UNABLE_TO_QUOTE', "You can't send this person a quote.");
  const columns = await checkedQuote(businessId, body);
  if (columns.deposit_cents > 0 && !(await shared.payoutAccountReady(businessId))) {
    throw fail(409, 'PAYOUTS_NOT_READY', 'Set up payouts for this business before asking for a deposit.');
  }
  let changed = null;
  if (replacesId) {
    const old = await businessQuote(businessId, replacesId);
    if (!same(old.customer_user_id, customerId)) throw notFound();
    // A changed quote for a task stays one. It is charged as its own form showed: if that has changed since, nothing is sent.
    if (old.source_gig_id) {
      source = { gigId: old.source_gig_id, basis: await quoteFeeBasis({ businessUserId: businessId, customerUserId: customerId }) };
      if (body.fee_basis && body.fee_basis !== source.basis) throw fail(409, 'QUOTE_TERMS_CHANGED', 'What you get for this has changed. Check it and send again.');
    }
    await settlePayments(old);
    changed = await whatChanged(businessId, old, columns);
  }

  const { data, error } = await supabaseAdmin.rpc('send_business_quote', {
    p_quote: { ...columns, business_user_id: businessId, customer_user_id: customerId, created_by_user_id: actorId, replaces_quote_id: replacesId, client_request_id: clientRequestId,
      ...(source ? { source_gig_id: source.gigId, fee_basis: source.basis } : {}) },
    p_message: quoteCards.readableLine({ businessName, totalCents: columns.total_cents, title: columns.title, changed, forTask: Boolean(source) }),
  });
  if (error) {
    // Blocked since it was checked: the database refused the card, and the quote with it.
    if (/DIRECT_MESSAGE_BLOCKED/.test(String(error.message))) throw fail(422, 'UNABLE_TO_QUOTE', "You can't send this person a quote.");
    if (error.code === '23505' && replacesId) throw closedError('replaced', replacesId, 'business');
    logger.error('quotes.send_failed', { businessId, error: error.message });
    throw fail(503, 'UNAVAILABLE', "We couldn't send this quote. Please try again.");
  }
  if (!data.ok) throw data.code === 'not_found' ? notFound() : closedError(data.code, replacesId, 'business');
  if (!data.made) return acknowledge(data.quote);
  letGo(data.voided);
  if (replacesId) await require('../scheduling/quoteVisits').letGoHeld(replacesId);
  const { quote } = data;
  // A dispatch invite the old quote answered follows the new one (the dispatch's own send does that itself).
  if (replacesId && !invited) await dispatchLink().quoteReplaced(replacesId, quote);
  void audit({ businessUserId: businessId, actorUserId: actorId, action: replacesId ? 'quotes.revise' : 'quotes.send', targetType: 'BusinessQuote',
    targetId: quote.id, metadata: { total_cents: quote.total_cents, deposit_cents: quote.deposit_cents, ...(replacesId ? { replaces_quote_id: replacesId } : {}) } });
  void quoteNotices.quoteArrived(quote, businessName, changed);
  return { quote, made: true };
}

// ── Closing: the deposit is settled first ────────────────────

/** The refusal for a quote that is no longer open, for the side that asked. */
function closedError(status, quoteId, side) {
  if (status === 'accepted') return fail(409, 'QUOTE_ALREADY_ACCEPTED', side === 'customer' ? 'You already accepted this quote.' : 'The customer already accepted this quote.', { quoteId });
  if (status === 'replaced') return fail(409, 'QUOTE_CHANGED', 'This quote was replaced by a newer one.', { quoteId });
  if (status === 'expired') return fail(409, 'QUOTE_EXPIRED', side === 'customer' ? 'This quote has expired. Ask for a new one.' : 'This quote has expired.', { quoteId });
  return fail(409, 'QUOTE_CLOSED', status === 'declined' ? 'This quote was declined.' : status === 'withdrawn' ? 'This quote was withdrawn.' : 'This quote is finished.', { quoteId });
}

/**
 * Before a quote is closed or replaced: a payment whose card the customer may just have approved. Stripe says first; one
 * that went through stands (a deposit: they accepted), one going through right now is waited for.
 */
async function settlePayments(quote, side = 'business') {
  const quoteId = quote.id;
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('id, quote_part').eq('quote_id', quoteId)
    .in('status', UNPAID).not('payment_id', 'is', null);
  if (error) throw unavailable();
  for (const invoice of data || []) {
    const check = await invoicePayments.finalize(invoice.id, { source: 'quote_close_check' }).catch((err) => {
      logger.warn('quotes.payment_unchecked', { quoteId, invoiceId: invoice.id, error: err.message });
      throw fail(503, 'PAYMENT_CHECK_FAILED', "We couldn't check a payment for this quote. Please try again in a moment.");
    });
    if (check.outcome === 'paid') throw invoice.quote_part === 'deposit' ? closedError('accepted', quoteId, side) : fail(409, 'QUOTE_CLOSED', 'The customer just paid the final bill.', { quoteId });
    if (check.outcome === 'not_paid' && ['authorized', 'capture_pending'].includes(check.paymentStatus)) {
      throw fail(409, 'PAYMENT_IN_PROGRESS', 'A payment for this is going through right now. Try again in a moment.', { quoteId });
    }
  }
}

/**
 * What follows the invoices voided with a quote: a final bill's copy in Mail says Void, and a started payment is let go
 * (one that lands anyway is refunded in full). Never waits.
 */
function letGo(voided) {
  for (const invoice of voided || []) {
    if (invoice.part === 'balance') void require('../invoiceBills').onInvoiceVoid(invoice.id);
    if (!invoice.payment_id) continue;
    invoicePayments.finalize(invoice.id, { paymentId: invoice.payment_id, source: 'void' }).catch((err) => {
      logger.warn('quotes.payment_not_released', { invoiceId: invoice.id, error: err.message });
    });
  }
}

async function close(quote, status, { side, from = 'sent', reason = null, fromDispatch = false }) {
  await settlePayments(quote, side);
  const { data, error } = await supabaseAdmin.rpc('close_business_quote', {
    p_quote_id: quote.id, p_status: status, p_from: from, p_business_id: quote.business_user_id, p_customer_id: quote.customer_user_id, p_reason: reason,
  });
  if (error) {
    logger.error('quotes.close_failed', { quoteId: quote.id, status, error: error.message });
    throw fail(503, 'UNAVAILABLE', "We couldn't change this quote. Please try again.");
  }
  if (!data.ok) {
    if (data.code === 'not_found') throw notFound();
    // A bill went out since they looked, and taking one back isn't theirs to do (withdraw).
    if (data.code === 'billed') throw fail(403, 'not_allowed', "Your role on this business's team doesn't allow that.");
    throw data.code === 'paid' ? await paidError(quote.id) : closedError(data.code, quote.id, side);
  }
  letGo(data.voided);
  if (quote.start_at) await require('../scheduling/quoteVisits').letGoHeld(quote.id);
  // An accepted job called off (by either side, or by its deadline) has no clock any more.
  if (data.closed === 'accepted') await stopClock(quote.id);
  // A dispatch whose invite this quote answered follows it (services/dispatch/quoteLink).
  if (data.closed && !fromDispatch) await dispatchLink().quoteClosed(data.quote || quote);
  return data;
}

/**
 * Why a job with a payment can't be called off: its deposit is refunded first, or can't be refunded here any more; or
 * (no deposit stands) its final bill was just paid.
 */
async function paidError(quoteId) {
  const { data: paid, error } = await supabaseAdmin.from('BusinessInvoice').select('quote_part, payment_id').eq('quote_id', quoteId).eq('status', 'paid');
  if (error) throw unavailable();
  const deposit = paid.find((invoice) => invoice.quote_part === 'deposit');
  if (!deposit) return fail(409, 'QUOTE_CLOSED', 'The customer just paid the final bill.', { quoteId });
  const payment = deposit.payment_id ? await invoicePayments.readPayment(deposit.payment_id) : null;
  const refund = payment ? refundableOf(payment) : null;
  const text = refund?.can_refund === false ? refund.closed_text.replace(/^This payment/, 'The deposit') : 'Refund the deposit first.';
  return fail(409, 'QUOTE_ALREADY_ACCEPTED', text, { quoteId });
}

/**
 * POST /businesses/:id/quotes/:quoteId/withdraw — the business takes a quote back; or (expectedState 'accepted': that is
 * what they saw) calls an accepted job off, while no payment stands. With a final bill out, that also needs
 * finance.manage.
 */
async function withdraw({ businessId, businessName, quoteId, actorId, expectedState = 'sent', waitForVisit = false, fromDispatch = false }) {
  let row = await readRow(quoteId, actorId);
  if (!row || !same(row.quote.business_user_id, businessId)) throw notFound();
  if (row.balance && row.quote.status === 'accepted' && !row.can_bill) throw fail(403, 'not_allowed', "Your role on this business's team doesn't allow that.");
  if (expectedState === 'accepted') {
    // Calling off a job its customer paid a deposit for gives the deposit back first, all of it: a business never keeps
    // one for a job it called off. A refund that hasn't gone through leaves the job on, and asking again finishes it.
    row = await caughtUp(row, actorId);
    if (row.quote.status === 'accepted' && row.deposit?.status === 'paid') {
      // Giving money back is for whoever handles the business's money (finance.manage), as any refund is.
      if (!row.can_bill) throw fail(403, 'not_allowed', 'Ask someone who handles the money to cancel this job: its deposit is refunded.');
      // A final bill being paid this moment is settled first: the job isn't called off under it, deposit refunded or not.
      await settlePayments(row.quote, 'business');
      await refundDeposit(row, { actorId, side: 'business' });
    }
  }
  // Asked again under the quote's lock ('accepted_unbilled'): a bill sent since this was read refuses it too.
  const from = expectedState !== 'accepted' ? 'sent' : row.can_bill ? 'accepted' : 'accepted_unbilled';
  const done = await close(row.quote, 'withdrawn', { side: 'business', from, fromDispatch });
  if (!done.closed) return;
  void audit({ businessUserId: businessId, actorUserId: actorId, action: 'quotes.withdraw', targetType: 'BusinessQuote', targetId: quoteId, metadata: { was: done.closed } });
  if (done.closed !== 'accepted') return;
  void quoteNotices.jobCancelled(done.quote, businessName);
  // The visit's own page waits for it (cancelQuoteVisit), to answer with the visit as it then is. Never throws.
  const visitCancelled = cancelVisit(done.quote, actorId);
  if (waitForVisit) await visitCancelled;
}

/**
 * Support ends a job over a problem one of the two reported (services/dispatch/problems.js): what the customer paid and the
 * business wasn't paid out yet goes back in full, a final bill nobody paid is taken back, and the job and its visit are over.
 * Both hear from support's own notice. Asked again, it finishes what is left. Throws a refund's own refusal, the job untouched.
 */
async function endBySupport({ quoteId }) {
  let row = await readRow(quoteId, null);
  if (!row) throw notFound();
  let begun = false;
  try {
    if (row.quote.status === 'done') {
      // Paid in full: every payment of it goes back by itself. Without them the job is open again, and closed below.
      const refunds = require('../businessMoney/refunds');
      for (const paymentId of [await billPaymentOf(quoteId, { strict: true }), await depositPaymentOf(quoteId, { strict: true })].filter(Boolean)) {
        const { data: payment, error } = await supabaseAdmin.from('Payment').select('id, payment_status').eq('id', paymentId).maybeSingle();
        if (error) throw fail(503, 'UNAVAILABLE', "We couldn't read this payment. Please try again.");
        if (payment?.payment_status === 'refunded_full') begun = true;
        if (!payment || payment.payment_status === 'refunded_full') continue;
        const { payment: after } = await refunds.refundBusinessPayment({ businessId: row.quote.business_user_id, paymentId, amountCents: null, reason: 'other',
          note: 'Support ended the job', clientRequestId: `support-end:${paymentId}`, actorId: null });
        begun = true;
        await require('../paymentRefundService').settleInvoiceAfterRefund(after);
      }
      row = (await readRow(quoteId, null)) || row;
    }
    if (row.quote.status !== 'accepted') return void (await cancelVisit(row.quote, null));
    await settlePayments(row.quote, 'business');
    await refundDeposit(row, { side: 'system', why: 'Support ended the job' });
    const done = await close(row.quote, 'withdrawn', { side: 'business', from: 'accepted', fromDispatch: true });
    if (done.closed === 'accepted') await cancelVisit(done.quote, null);
  } catch (err) {
    // `begun`: some of it is back, or on its way back.
    throw Object.assign(err, { begun: begun || err.code === 'refund_pending' });
  }
}

/** The row with its deposit's payment caught up: one paid a moment ago makes the quote accepted. */
async function caughtUp(row, actorId) {
  if (row.quote.status !== 'sent' || row.deposit?.status !== 'paid') return row;
  const invoice = await invoicePayments.readInvoice(row.deposit.id);
  if (invoice) await onInvoicePaid(invoice);
  return (await readRow(row.quote.id, actorId)) || row;
}

/**
 * Gives back what is left of an accepted job's paid deposit, all of it, before the job is called off. The same request
 * every time (one id for the quote), so asking again never refunds twice. Throws the refund's own refusal, the job
 * untouched; one that names support carries what that opens (`support_url`).
 * @returns {Promise<number>} the cents given back now (0: nothing was held)
 */
async function refundDeposit(row, { actorId, side, why = 'No new visit was booked within 14 days' }) {
  if (row.deposit?.status !== 'paid') return 0;
  const invoice = await invoicePayments.readInvoice(row.deposit.id);
  if (!invoice?.payment_id || invoice.status !== 'paid') return 0;
  const refunds = require('../businessMoney/refunds');
  const clientRequestId = `quote-job-cancel:${row.quote.id}`;
  let billsTaken = 0;
  try {
    // A refund that would be refused is refused before the final bill is taken back: the job stays on, still billed.
    await refunds.assertRefundable(invoice.payment_id, clientRequestId);
    billsTaken = await takeBackBill(row.quote, side === 'customer' ? 'customer' : 'business');
    const { refund, payment } = await refunds.refundBusinessPayment({
      businessId: row.quote.business_user_id, paymentId: invoice.payment_id, amountCents: null,
      reason: side === 'customer' ? 'requested_by_customer' : 'other',
      note: side === 'system' ? why : 'The job was cancelled',
      clientRequestId, actorId: side === 'business' ? actorId : null,
    });
    // Its invoice is void once all of it is back (the refund does that; done again here, harmlessly, before the close).
    await require('../paymentRefundService').settleInvoiceAfterRefund(payment);
    return refund?.amountCents ?? 0;
  } catch (err) {
    const url = require('../scheduling/schedulingPaymentsService').supportUrl('quote', row.quote.id, err.message);
    // The business hears that its bill is gone while the job stays on.
    if (billsTaken && side === 'business') err.message = `${err.message} The final bill was taken back: send it again if the job stays on.`;
    throw Object.assign(err, { quoteId: row.quote.id }, url ? { support_url: url } : {});
  }
}

/**
 * Before a job's deposit goes back: its unpaid final bill is taken back first, so nobody pays it while the refund is at
 * Stripe and the job then can't be called off with its deposit gone (a payment that lands on it anyway is refunded in
 * full: letGo). One paid a moment ago stops the refund. If the refund then fails, the job stays on and is billed again.
 * @returns {Promise<number>} how many bills were taken back
 */
async function takeBackBill(quote, side) {
  await settlePayments(quote, side);
  const { data: voided, error } = await supabaseAdmin.from('BusinessInvoice').update({ status: 'void', checkout_hold_until: null })
    .eq('quote_id', quote.id).eq('quote_part', 'balance').in('status', UNPAID).select('id, payment_id');
  if (error) throw unavailable();
  letGo((voided || []).map((bill) => ({ id: bill.id, part: 'balance', payment_id: bill.payment_id })));
  const { data: paid, error: unread } = await supabaseAdmin.from('BusinessInvoice').select('id')
    .eq('quote_id', quote.id).eq('quote_part', 'balance').eq('status', 'paid').limit(1);
  if (unread) throw unavailable();
  if (paid.length) throw fail(409, 'QUOTE_CLOSED', 'The customer just paid the final bill.', { quoteId: quote.id });
  return (voided || []).length;
}

/** The quote's visit as it stands ({ id, status }), or null when it has none. Throws when it can't be read. */
async function visitOf(quote) {
  const id = quote.booking_id || (quote.start_at ? require('../scheduling/quoteVisits').visitIdOf(quote.id) : null);
  if (!id) return null;
  const { data, error } = await supabaseAdmin.from('Booking').select('id, status, start_at, end_at').eq('id', id).maybeSingle();
  if (error) throw unavailable();
  return data || null;
}

const OPEN_VISIT = ['pending', 'confirmed'];
/** An accepted job whose visit was unscheduled (cancelled while the job stayed on) and has no new one. */
const isUnscheduled = (quote, visit) => quote.status === 'accepted' && Boolean(visit) && ['cancelled', 'declined'].includes(visit.status);

/**
 * POST /quotes/:quoteId/cancel — the customer calls off an accepted job whose visit the business unscheduled, and gets
 * its deposit back in full: the way out when no new time comes.
 */
async function customerCancel({ quoteId, customerId, fromDispatch = false }) {
  const quote = await readQuote(quoteId);
  if (!quote || !same(quote.customer_user_id, customerId)) throw notFound();
  let row = await readRow(quoteId, customerId);
  if (!row) throw notFound();
  row = await caughtUp(row, customerId);
  if (row.quote.status !== 'accepted') throw closedError(row.quote.status, quoteId, 'customer');
  if (fromDispatch) {
    // A dispatch its requester cancels: free while no deposit is paid. A paid one is the business's to give back.
    if (row.deposit?.status === 'paid') throw fail(409, 'DEPOSIT_PAID', 'The deposit for this job is paid. Message the business.', { quoteId });
    // The final bill is out: taking that back isn't the customer's to do (the close below asks the same again under
    // the quote's lock, 'accepted_unbilled', so a bill sent since this read refuses it too).
    if (row.balance && UNPAID.includes(row.balance.status)) throw fail(403, 'not_allowed', "The business has sent its bill for this job.");
  } else {
    const visit = await visitOf(row.quote);
    if (visit && OPEN_VISIT.includes(visit.status)) {
      throw fail(409, 'VISIT_BOOKED', "Your visit is booked again, so the job can't be cancelled here. Message the business.", { quoteId });
    }
    if (!isUnscheduled(row.quote, visit)) throw fail(409, 'NOT_CANCELLABLE', "This job can't be cancelled here. Message the business.", { quoteId });
  }
  await settlePayments(row.quote, 'customer');
  const back = fromDispatch ? 0 : await refundDeposit(row, { side: 'customer' });
  const done = await close(row.quote, 'withdrawn', { side: 'customer', from: fromDispatch ? 'accepted_unbilled' : 'accepted', fromDispatch });
  if (done.closed !== 'accepted') return;
  // One booked while the refund ran goes with the job.
  void cancelVisit(done.quote, customerId);
  void quoteNotices.cancelledByCustomer(done.quote, { refundedCents: back }).catch((err) => logger.warn('quotes.cancel_notice_skipped', { quoteId, error: err.message }));
}

/** POST /quotes/:quoteId/decline */
async function decline({ quoteId, customerId, reason, fromDispatch = false }) {
  const quote = await readQuote(quoteId);
  if (!quote || !same(quote.customer_user_id, customerId)) throw notFound();
  const done = await close(quote, 'declined', { side: 'customer', reason: String(reason || '').trim() || null, fromDispatch });
  if (done.closed) void quoteNotices.quoteDeclined(done.quote).catch((err) => logger.warn('quotes.decline_notice_skipped', { quoteId, error: err.message }));
}

// ── Accepting ────────────────────────────────────────────────

const UNABLE_TO_ACCEPT = () => fail(422, 'UNABLE_TO_QUOTE', "You can't accept this quote.");

/** Whether these two may still deal with each other: no block either way, and the customer isn't on the team. */
async function checkCustomer(quote) {
  const [blocked, insider] = await Promise.all([
    // The invoice rail asks this too, and knows a refusal by its statusCode.
    require('../blockService').isBlocked(quote.customer_user_id, quote.business_user_id)
      .catch((err) => { throw fail(503, err.code, "Couldn't check this right now. Please try again."); }),
    shared.isBusinessInsider(quote.business_user_id, quote.customer_user_id),
  ]);
  if (blocked || insider) throw UNABLE_TO_ACCEPT();
}

/**
 * POST /quotes/:quoteId/accept — accepted at once, or (with a deposit) the invoice to pay: accepted when it is paid.
 * Answers the deposit to pay, { invoice_id, amount_cents, amount_text }, or null.
 */
async function accept({ quoteId, customerId, expectedTotalCents, fromDispatch = false }) {
  const quote = await readQuote(quoteId);
  if (!quote || !same(quote.customer_user_id, customerId)) throw notFound();
  await checkCustomer(quote);
  // A quote that answers a private dispatch invite is approved by its dispatch first, under the dispatch's lock: of
  // two quotes for one request only one can ever be accepted (the dispatch's own approve has done this already).
  // The pre-checks run inside beforeAccept ONLY when a live dispatch invite points at this quote, so ordinary Wave C
  // accepts stay completely unchanged.
  if (!fromDispatch && quote.status === 'sent') {
    await dispatchLink().beforeAccept(quote, {
      precheck: async ({ alreadyApproved = false } = {}) => {
        if (Number(expectedTotalCents) !== Number(quote.total_cents)) {
          throw fail(409, 'QUOTE_CHANGED', "This quote's price isn't the one you saw. Check it and accept again.", { quoteId });
        }
        if (Date.parse(quote.expires_at) <= Date.now()) throw closedError('expired', quoteId, 'customer');
        if (!alreadyApproved && quote.start_at) await checkVisitFree(quote);
      },
    });
  }
  let fee = 0;
  let basis = null;
  if (quote.deposit_cents > 0 && quote.status === 'sent') {
    if (!(await shared.payoutAccountReady(quote.business_user_id))) {
      throw fail(shared.CANNOT_RECEIVE.status, shared.CANNOT_RECEIVE.code, "This business can't take card payments right now, so the deposit can't be paid.", { quoteId });
    }
    basis = quote.fee_basis || await quoteFeeBasis({ businessUserId: quote.business_user_id, customerUserId: customerId, at: quote.created_at });
    const whole = quote.deposit_cents === quote.total_cents;
    fee = await invoiceSending.feeEstimate(quote.business_user_id, 'invoice', basis, whole ? quote.subtotal_cents : quote.deposit_cents, whole ? quote.tax_cents : 0);
  }
  const { data, error } = await supabaseAdmin.rpc('accept_business_quote', {
    p_quote_id: quoteId, p_customer_id: customerId, p_expected_total_cents: expectedTotalCents, p_fee_cents: fee, p_fee_basis: basis,
  });
  if (error) {
    logger.error('quotes.accept_failed', { quoteId, error: error.message });
    throw fail(503, 'UNAVAILABLE', "We couldn't accept this quote. Please try again.");
  }
  if (!data.ok) {
    if (data.code === 'not_found') throw notFound();
    if (data.code === 'changed') throw fail(409, 'QUOTE_CHANGED', "This quote's price isn't the one you saw. Check it and accept again.", { quoteId });
    throw closedError(data.code, quoteId, 'customer');
  }
  if (data.accepted) void afterAccepted(data.quote);
  if (data.paid) {
    // Paid, and the payment's own follow-up hasn't got to the quote yet: it has now.
    const invoice = await invoicePayments.readInvoice(data.invoice_id);
    if (invoice) await onInvoicePaid(invoice);
    return null;
  }
  if (data.invoice_id) await checkVisitFree(data.quote);
  return data.invoice_id ? { invoice_id: data.invoice_id, amount_cents: quote.deposit_cents, amount_text: money(quote.deposit_cents) } : null;
}

/**
 * A quote was just accepted: the customer is on the business's customer record, the team hears of it, and its visit is
 * booked (nobody waits for it). Never throws.
 */
async function afterAccepted(quote, { depositCents = 0 } = {}) {
  void bookVisit(quote);
  await recordQuoteCustomer(quote);
  // The dispatch this quote was approved for is scheduled now (never throws; a read of the dispatch repairs a miss).
  await dispatchLink().quoteAccepted(quote);
  await quoteNotices.quoteAccepted(quote, { depositCents }).catch((err) => logger.warn('quotes.accepted_notice_skipped', { quoteId: quote.id, error: err.message }));
}

// Where a customer said they came from when they opened the conversation (POST /:businessId/inbox/start `source`),
// as the customer record's way in (customers.js WAY_WORDS). Other sources say nothing about how they found it.
const WAY_IN_OF_SOURCE = {
  business_map: 'business_map', business_moment: 'business_moment', pulse_reply: 'pulse_reply', mail_coupon: 'mail_coupon',
  search: 'search', global_search: 'global_search', mcp_agent: 'mcp_agent', business_page: 'business_page',
  // A visit from mail is the business's own page, as it was before these had names of their own.
  mail_offer: 'business_page', mail_note: 'business_page',
  task_match: 'task_match',
};
const WAY_IN_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Where the customer first opened a conversation with this business from (POST /:businessId/inbox/start `source`, kept
 * on its quote.asked / inbox.started audit line), within 30 days before `until`; null when they didn't say or it can't
 * be read. The first, not the latest: how they found the business doesn't change when they open the chat again from
 * somewhere else. A quote reads it up to when it was sent (`created_at`), so nothing a customer taps afterwards moves
 * its fee or its way in between the preview, the deposit and the bill.
 */
async function firstInquirySourceRow(businessUserId, customerUserId, until = null) {
  if (!businessUserId || !customerUserId) return null;
  const end = Date.parse(until || '') || Date.now();
  const { data, error } = await supabaseAdmin.from('BusinessAuditLog').select('metadata, created_at')
    .eq('business_user_id', businessUserId).eq('actor_user_id', customerUserId)
    .in('action', ['quote.asked', 'inbox.started']).not('metadata->>source', 'is', null)
    .gte('created_at', new Date(end - WAY_IN_LOOKBACK_MS).toISOString()).lte('created_at', new Date(end).toISOString())
    .order('created_at', { ascending: true }).limit(1);
  if (error) {
    logger.warn('quotes.inquiry_source_unread', { businessUserId, error: error.message });
    return null;
  }
  const row = data?.[0];
  return row?.metadata?.source ? { source: row.metadata.source, createdAt: row.created_at || null } : null;
}

// The places a customer opens a conversation from where Pantopus found them the business (founder decisions, Wave F):
// the Business Map, Search (its items too), a Business Moment and a Pulse reply; and an outside AI assistant that found
// it through Pantopus's MCP server ('mcp_agent', Wave 1); and a public task Pantopus showed the business, which it answered
// with a quote ('task_match', read from that quote). A quote's customer who came from one of them and is new to
// the business is charged as one Pantopus brought (feeBasisFor's `discovered`, as a booking from the directory
// is). Every other place (the business's own page, a Plan, a direct link, a mail coupon) keeps the business's own rate.
const DISCOVERED_SOURCES = new Set(['business_map', 'search', 'global_search', 'mcp_agent', 'business_moment', 'pulse_reply', 'task_match']);

/**
 * Server-side discovery cross-check: reads the customer's earliest BusinessProfileView of this business in the 30-day
 * lookback window up to `until` and returns its source only if it is one of DISCOVERED_SOURCES. Prevents a direct API
 * caller from downgrading a Pantopus-discovered business to `direct_link` (or bypassing `inbox/start` via `/api/chat/direct`)
 * while never overcharging a business whose customer first arrived via `direct_link`, `mail_coupon`, or `plan`.
 */
async function firstDiscoveryViewSource(businessUserId, customerUserId, until = null) {
  if (!businessUserId || !customerUserId) return null;
  const end = Date.parse(until || '') || Date.now();
  const { data, error } = await supabaseAdmin.from('BusinessProfileView').select('source')
    .eq('business_user_id', businessUserId).eq('viewer_user_id', customerUserId)
    .gte('viewed_at', new Date(end - WAY_IN_LOOKBACK_MS).toISOString()).lte('viewed_at', new Date(end).toISOString())
    .order('viewed_at', { ascending: true }).limit(1);
  if (error) {
    logger.warn('quotes.discovery_view_unread', { businessUserId, error: error.message });
    return null;
  }
  const source = data?.[0]?.source || null;
  return DISCOVERED_SOURCES.has(source) ? source : null;
}

/**
 * When the business first answered a public task of this person's that Pantopus had shown it, if the quote was written as
 * one Pantopus brought; null otherwise. Later quotes to them (a changed one too) are read by it, like any first meeting.
 */
async function firstTaskAnswerAt(businessUserId, customerUserId, until = null) {
  if (!businessUserId || !customerUserId) return null;
  const end = Date.parse(until || '') || Date.now();
  const { data, error } = await supabaseAdmin.from('BusinessQuote').select('created_at')
    .eq('business_user_id', businessUserId).eq('customer_user_id', customerUserId).eq('fee_basis', 'pantopus').not('source_gig_id', 'is', null)
    .gte('created_at', new Date(end - WAY_IN_LOOKBACK_MS).toISOString()).lte('created_at', until || new Date(end).toISOString())
    .order('created_at', { ascending: true }).limit(1);
  if (error) {
    logger.warn('quotes.task_source_unread', { businessUserId, error: error.message });
    return null;
  }
  return data?.[0]?.created_at || null;
}

/**
 * Reconciled first-touch attribution source for a customer/business pair: keeps a discovered inquiry source as-is,
 * otherwise checks whether the customer's earliest recent BusinessProfileView (at or before the first inquiry, or up
 * to `until` if there was no `inbox/start`) was from a Pantopus discovery surface. Bounding by `inquiry.createdAt`
 * ensures a later map view never overrides an earlier `mail_coupon` / `direct_link` / `business_page` first contact.
 */
async function resolveAttributionSource(businessUserId, customerUserId, until = null) {
  const inquiry = await firstInquirySourceRow(businessUserId, customerUserId, until);
  if (inquiry && DISCOVERED_SOURCES.has(inquiry.source)) return inquiry.source;
  const viewUpperBound = inquiry?.createdAt || until;
  const discoveredView = await firstDiscoveryViewSource(businessUserId, customerUserId, viewUpperBound);
  if (discoveredView) return discoveredView;
  const answered = await firstTaskAnswerAt(businessUserId, customerUserId, until);
  if (answered && (!inquiry?.createdAt || Date.parse(answered) < Date.parse(inquiry.createdAt))) return 'task_match';
  return inquiry?.source || null;
}

/** The way in an accepted quote's customer came by: the first conversation or discovery view with a source, or null. */
async function quoteWayIn(quote) {
  return WAY_IN_OF_SOURCE[await resolveAttributionSource(quote.business_user_id, quote.customer_user_id, quote.created_at)] || null;
}

/** quoteWayIn by the quote's id (for its invoices' customer record); null when there is none to tell. */
async function wayInOf(quoteId) {
  const quote = await readQuote(quoteId);
  return quote ? quoteWayIn(quote) : null;
}

/**
 * Who brought a quote's customer, for its price, its deposit, its final bill and its customer record alike:
 * feeBasisFor, with `discovered` when they opened the conversation (or first viewed the business) from one of
 * DISCOVERED_SOURCES. feeBasisFor's own order decides the rest, so this only ever reaches someone the business has no
 * record of: an existing customer keeps their record's basis. A source that can't be read counts as none ('own'):
 * nobody pays a newcomer's rate on a guess. `at` is when the quote was sent (its `created_at`; now for a preview of
 * one about to be).
 */
async function quoteFeeBasis({ businessUserId, customerUserId, at = null }) {
  const source = customerUserId ? await resolveAttributionSource(businessUserId, customerUserId, at) : null;
  return shared.feeBasisFor({ businessUserId, customerUserId, discovered: DISCOVERED_SOURCES.has(source) });
}

/**
 * The customer record for an accepted quote (Wave F, spec 4.2): only on acceptance, so a quote that is never accepted
 * makes no customer (S9), and at the rate its deposit was charged at, or the one the customer's record already sets
 * (feeBasisFor), so it never changes who brought them. The way in is where they opened the conversation from; a record
 * that already exists keeps its first way in (record_business_contact). Safe to run again: the record counts payments,
 * not calls.
 */
async function recordQuoteCustomer(quote) {
  try {
    if (!quote?.business_user_id || !quote.customer_user_id || !['accepted', 'done'].includes(quote.status)) return;
    const [basis, wayIn] = await Promise.all([
      quote.fee_basis || quoteFeeBasis({ businessUserId: quote.business_user_id, customerUserId: quote.customer_user_id, at: quote.created_at }),
      quoteWayIn(quote),
    ]);
    await require('../businessCustomers').recordBusinessContact({
      businessUserId: quote.business_user_id, userId: quote.customer_user_id, feature: 'quote', wayIn, basis,
      at: quote.accepted_at || null,
    });
  } catch (err) {
    logger.warn('quotes.customer_record_skipped', { quoteId: quote?.id, error: err.message });
  }
}

// ── The visit ────────────────────────────────────────────────

const bookings = () => require('../scheduling/bookingService');
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * The time an accepted quote names, on the business's calendar; nothing while online booking is off. Whether it fits
 * changes nothing about the quote: the team is told to pick another time. One that couldn't be put there for another
 * reason (it couldn't be tried, even again; or the time had passed) is told to the team too. Never throws.
 */
async function bookVisit(quote) {
  try {
    if (!quote.start_at || quote.booking_id || quote.status !== 'accepted') return;
    const { bookQuoteVisit } = require('../scheduling/quoteVisits');
    let visit = await bookQuoteVisit(quote);
    for (const wait of VISIT_RETRY_MS) {
      if (visit.reason !== 'unavailable') break;
      await pause(wait);
      // Called off meanwhile: nothing to book. A quote that can't be read is a try that couldn't be made.
      const now = await readQuote(quote.id).catch(() => undefined);
      if (now === undefined) continue;
      if (now?.status !== 'accepted') return;
      visit = await bookQuoteVisit(quote);
    }
    const bookingId = visit.booking_id;
    if (!bookingId) {
      if (['unavailable', 'past'].includes(visit.reason)) await quoteNotices.visitNotBooked(quote, visit.reason);
      // Whoever has the chat open reads that it isn't booked, once the card says so.
      if (visit.reason !== 'off') setTimeout(() => quoteCards.wakeCard(quote.id), quoteCards.BOOKING_MS).unref();
      return;
    }
    // The job was called off while its visit was being booked: the customer was just told of the visit, so they hear.
    if (!(await keepVisit(quote.id, bookingId))) await bookings().cancelBooking(bookingId, null, null, 'host');
    else quoteCards.wakeCard(quote.id); // from now it shows the visit's time, which may have been moved already
  } catch (err) {
    logger.warn('quotes.visit_not_saved', { quoteId: quote.id, error: err.message });
  }
}

/**
 * The visit, saved on its quote: false when the job was called off meanwhile. A write that fails is tried again; one
 * that never gets through throws, and the visit stays booked (calling the job off still finds it: cancelVisit).
 */
async function keepVisit(quoteId, bookingId) {
  let failure;
  for (const wait of [0, ...VISIT_RETRY_MS]) {
    if (wait) await pause(wait);
    // Not over another visit booked for the job meanwhile (Book a visit): that one is its visit.
    const { data, error } = await supabaseAdmin.from('BusinessQuote').update({ booking_id: bookingId, updated_at: new Date().toISOString() })
      .eq('id', quoteId).in('status', ['accepted', 'done']).or(`booking_id.is.null,booking_id.eq.${bookingId}`).select('id');
    if (!error) return data.length > 0;
    failure = error;
  }
  throw failure;
}

/** A job called off takes its visit with it. The customer hears of the job; whoever was going, of the visit. Never throws. */
async function cancelVisit(quote, actorId) {
  try {
    // A visit that was booked and never saved on the quote (the write failed) is still its visit, under its own id.
    const bookingId = quote.booking_id || (quote.start_at ? require('../scheduling/quoteVisits').visitIdOf(quote.id) : null);
    if (!bookingId) return;
    await require('../scheduling/quoteVisits').letGoHeld(quote.id);
    const { data: visit, error } = await supabaseAdmin.from('Booking').select('status').eq('id', bookingId).maybeSingle();
    if (error) throw error;
    if (!['pending', 'confirmed'].includes(visit?.status)) return;
    const booking = await bookings().cancelBooking(bookingId, actorId, null, 'host', { quiet: true });
    // Cancelled by someone else this moment: they told whoever was going.
    if ((booking.cancelled_by || actorId) && !same(booking.cancelled_by, actorId)) return;
    await require('../scheduling/bookingNotifyService').notifyBookingEvent({
      booking: { ...booking, invitee_user_id: null, invitee_email: null }, eventType: { name: quote.title }, kind: 'cancelled',
    });
  } catch (err) {
    logger.warn('quotes.visit_not_cancelled', { quoteId: quote.id, error: err.message });
  }
}

/**
 * POST /quotes/:quoteId/visit-address — the customer says where a visit to them is: their home, or another place. Only
 * for a visit done at the customer's; kept with the visit alone, for them, who runs the business's bookings and who goes.
 */
async function setVisitAddress({ quoteId, customerId, address }) {
  const { customerAddress, whereOf } = require('../scheduling/bookingPlace');
  let row = await readRow(quoteId, customerId);
  if (!row || !same(row.quote.customer_user_id, customerId)) throw notFound();
  row = await caughtUp(row, customerId);
  if (row.quote.status === 'sent') throw fail(409, 'QUOTE_NOT_ACCEPTED', 'Accept this quote first.', { quoteId });
  if (!['accepted', 'done'].includes(row.quote.status)) throw closedError(row.quote.status, quoteId, 'customer');
  let quote = await readQuote(quoteId);
  // Accepted this moment: its visit may not be on the calendar yet.
  if (!quote.booking_id && quote.start_at && quote.status === 'accepted') {
    await bookVisit(quote);
    quote = await readQuote(quoteId);
  }
  const { data: visit, error } = quote.booking_id ? await supabaseAdmin.from('Booking').select('*').eq('id', quote.booking_id).maybeSingle() : {};
  if (error) throw unavailable();
  if (!visit || !OPEN_VISIT.includes(visit.status) || Date.parse(visit.end_at) <= Date.now()) {
    throw fail(409, 'NO_VISIT', "There's no visit booked to add an address to.", { quoteId });
  }
  if (whereOf(visit) !== 'customer') throw fail(409, 'ADDRESS_NOT_NEEDED', "This visit isn't at your place, so no address is needed.", { quoteId });
  const detail = customerAddress(visit, address);
  if (detail === visit.location_detail) return;
  const set = (column) => supabaseAdmin.from('Booking').update({ location_detail: detail, updated_at: new Date().toISOString() })
    .eq(column, visit.id).in('status', OPEN_VISIT).select('id');
  const { data: saved, error: failed } = await set('id');
  if (failed) throw fail(503, 'UNAVAILABLE', "We couldn't save your address. Please try again.");
  if (!saved.length) throw fail(409, 'NO_VISIT', "There's no visit booked to add an address to.", { quoteId });
  const { error: copies } = await set('cohost_of_booking_id');
  if (copies) logger.warn('quotes.address_not_copied', { quoteId, error: copies.message });
  quoteCards.wakeCard(quoteId);
  void quoteNotices.visitAddressAdded(quote, visit, { changed: Boolean(visit.location_detail) });
}

// ── Unscheduling a visit, booking a new one ──────────────────

/**
 * The payments of a job whose visit was unscheduled wait (payout_after 'infinity') until a new visit is booked (then 48
 * hours after it: schedulingPaymentsService.movePayout), the customer pays the final bill (then 48 hours after that:
 * onInvoicePaid), or the job is called off (then it is refunded).
 * Returns { ok, previous } so unscheduleVisit can fail closed if the hold fails and roll back if cancelBooking throws.
 */
async function holdPayouts(quoteId) {
  try {
    const ids = (await Promise.all([
      depositPaymentOf(quoteId, { strict: true }),
      billPaymentOf(quoteId, { strict: true }),
    ])).filter(Boolean);
    if (!ids.length) return { ok: true, previous: [] };
    const { data: before, error: readErr } = await supabaseAdmin.from('Payment')
      .select('id, payout_after').in('id', ids).is('transfer_completed_at', null);
    if (readErr) throw readErr;
    const toHold = (before || []).filter((p) => p.payout_after !== 'infinity');
    if (!toHold.length) return { ok: true, previous: [] };
    const { error } = await supabaseAdmin.from('Payment').update({ payout_after: 'infinity' })
      .in('id', toHold.map((p) => p.id)).is('transfer_completed_at', null)
      .or('payout_after.is.null,payout_after.neq.infinity');
    if (error) throw error;
    return { ok: true, previous: toHold };
  } catch (err) {
    logger.error('quotes.payout_not_held', { quoteId, error: err.message });
    return { ok: false, previous: [] };
  }
}

async function restorePayouts(previous) {
  for (const row of previous || []) {
    try {
      const { error } = await supabaseAdmin.from('Payment').update({ payout_after: row.payout_after })
        .eq('id', row.id).eq('payout_after', 'infinity').is('transfer_completed_at', null);
      if (error) logger.error('quotes.payout_not_restored', { paymentId: row.id, error: error.message });
    } catch (err) {
      logger.error('quotes.payout_not_restored', { paymentId: row.id, error: err.message });
    }
  }
}

/** Payments held for a new visit (holdPayouts) go out 48 hours from now after all. Throws when it can't be saved. */
async function releaseHeld(paymentIds) {
  const ids = paymentIds.filter(Boolean);
  if (!ids.length) return;
  const { error } = await supabaseAdmin.from('Payment').update({ payout_after: new Date(Date.now() + PAYOUT_AFTER_MS).toISOString() })
    .in('id', ids).eq('payout_after', 'infinity').is('transfer_completed_at', null);
  if (error) throw error;
}

/**
 * Unschedules a job's visit: the visit is cancelled and nothing else is. The job stays on, its payments wait
 * (holdPayouts), whoever was going hears the visit is off, and the customer that the job is still on. A job already paid
 * in full has no 14 days: its payments wait for a new visit (bookVisitFor) or a refund.
 * @returns {Promise<object>} the booking, cancelled
 */
async function unscheduleVisit({ row, booking, actorId, reason }) {
  // With a deposit held, the 14 days start now: a new visit by then, or it goes back by itself (sweepDroppedVisits).
  // Saved before the visit is cancelled, so a visit is never dropped with its deposit held and no clock; a clock left
  // on a visit that wasn't cancelled after all is stopped by the sweep.
  const held = row.quote.status === 'accepted' ? quoteCards.heldCents(row) : 0;
  const clock = held > 0 ? await startClock(row.quote.id) : null;
  if (held > 0 && !clock) throw fail(503, 'UNAVAILABLE', "We couldn't unschedule this visit. Please try again.");
  // Hold payouts BEFORE cancelling the visit so a DB failure cannot leave a visit unscheduled with payouts releasing.
  const payoutHold = await holdPayouts(row.quote.id);
  if (!payoutHold.ok) {
    if (clock) await stopClock(row.quote.id);
    throw fail(503, 'UNAVAILABLE', "We couldn't unschedule this visit. Please try again.");
  }
  let cancelled;
  try {
    cancelled = await bookings().cancelBooking(booking.id, actorId, reason, 'host', { quiet: true });
  } catch (err) {
    if (clock) await stopClock(row.quote.id);
    await restorePayouts(payoutHold.previous);
    throw err;
  }
  if (cancelled.status !== 'cancelled' || !same(cancelled.cancelled_by, actorId)) return cancelled; // someone else's cancel, told by them
  const businessName = await invoicePayments.businessNameOf(row.quote.business_user_id);
  const [, told] = await Promise.all([
    require('../scheduling/bookingNotifyService').notifyBookingEvent({
      booking: { ...cancelled, invitee_user_id: null, invitee_email: null }, eventType: { name: row.quote.title }, kind: 'cancelled',
    }).catch((err) => logger.warn('quotes.unscheduled_host_not_told', { quoteId: row.quote.id, error: err.message })),
    quoteNotices.visitUnscheduled(row.quote, businessName, { heldCents: held, clock }),
  ]);
  if (clock && told) await noticeSent(row.quote.id, 0);
  void audit({ businessUserId: row.quote.business_user_id, actorUserId: actorId, action: 'quotes.unschedule', targetType: 'BusinessQuote', targetId: row.quote.id, metadata: { booking_id: booking.id } });
  return cancelled;
}

/** Whether this booking is the quote's own visit. */
const isVisitOf = (quote, bookingId) => same(quote.booking_id, bookingId)
  || (!quote.booking_id && same(require('../scheduling/quoteVisits').visitIdOf(quote.id), bookingId));


/** The two things Cancel on a quote's visit can mean, for this person: as GET /scheduling/bookings/:id draws them. */
function choicesFor(row) {
  const { quote } = row;
  const done = quote.status === 'done';
  const held = row.deposit?.status === 'paid';
  const billed = Boolean(row.balance) && ['sent', 'viewed', 'overdue'].includes(row.balance.status);
  const card = quoteCards.cardFromRow(row, 'business');
  const first = String(card.customer?.name || '').trim().split(/\s+/)[0] || 'the customer';
  const whyNotJob = done ? 'This job is paid in full. Refund its payments first.' : !row.can_quote ? 'Ask someone who handles quotes to cancel the job.'
    : billed && !row.can_bill ? "Your role on this business's team doesn't allow that."
      : held && !row.can_bill ? 'Ask someone who handles the money to cancel the job: its deposit is refunded.' : null;
  return [
    { key: 'unschedule', label: 'Unschedule visit', detail: `The job stays on. Book a new time with ${first} later.`,
      available: true, why_not: null },
    { key: 'cancel_job', label: quoteCards.heldCents(row) > 0 ? 'Cancel job and refund deposit' : 'Cancel job', detail: quoteCards.cancelTextFor(row, 'business'),
      available: !whyNotJob, why_not: whyNotJob },
  ];
}

/**
 * For GET /scheduling/bookings/:id on a quote's visit: its quote, the conversation, and (while it can be cancelled) what
 * Cancel offers. Null for any other booking, or when the quote can't be read.
 */
async function visitChoices(booking, actorId, { canCancel }) {
  const quoteId = booking.policy_snapshot?.quote_id;
  if (!quoteId) return null;
  const row = await readRow(quoteId, actorId).catch(() => null);
  if (!row) return null;
  const live = ['accepted', 'done'].includes(row.quote.status) && isVisitOf(row.quote, booking.id);
  return { quote_id: row.quote.id, room_id: row.quote.room_id || null, cancel_choices: canCancel && live ? choicesFor(row) : [] };
}

/**
 * POST /scheduling/bookings/:id/cancel on a quote's visit: `intent` 'unschedule' (the job stays on) or 'cancel_job' (the
 * quote's own Cancel job, deposit refunded). Null when the booking is no quote's open visit any more: cancelled as any
 * other. Answers { booking, quote_card }.
 */
async function cancelQuoteVisit({ booking, actorId, intent, reason }) {
  const quoteId = booking.policy_snapshot?.quote_id;
  if (!quoteId || !OPEN_VISIT.includes(booking.status)) return null;
  const row = await readRow(quoteId, actorId);
  if (!row || !['accepted', 'done'].includes(row.quote.status) || !isVisitOf(row.quote, booking.id)) return null;
  if (!intent) {
    throw fail(409, 'QUOTE_VISIT_CHOICE', 'This visit is part of a job. Choose whether to unschedule it or cancel the job.', { cancel_choices: choicesFor(row) });
  }
  let cancelled;
  if (intent === 'unschedule') {
    cancelled = await unscheduleVisit({ row, booking, actorId, reason });
  } else {
    if (row.quote.status === 'done') throw fail(409, 'QUOTE_PAID', 'This job is paid in full. Refund its payments first.');
    if (!row.can_quote) throw fail(403, 'not_allowed', 'Ask someone who handles quotes to cancel the job.');
    const businessId = row.quote.business_user_id;
    await withdraw({ businessId, businessName: await invoicePayments.businessNameOf(businessId), quoteId, actorId, expectedState: 'accepted', waitForVisit: true });
    const { data, error } = await supabaseAdmin.from('Booking').select('*').eq('id', booking.id).maybeSingle();
    if (error) throw unavailable();
    cancelled = data;
  }
  return { booking: cancelled, quote_card: await cardFor(quoteId, actorId, 'business') };
}

/**
 * POST /businesses/:id/quotes/:quoteId/visit — books an accepted job's visit at the time the business picks: one never
 * booked (no time, or the time was taken or had passed), or one unscheduled. The caller has checked quotes.manage. The
 * same client_request_id answers the same booking. Answers { bookingId, made }.
 */
async function bookVisitFor({ businessId, quoteId, actorId, body }) {
  const { schedulingOn } = require('../scheduling/schedulingShared');
  if (!schedulingOn()) throw fail(403, 'SCHEDULING_UNAVAILABLE', 'Online booking is off.');
  const row = await acceptedRow(businessId, quoteId, actorId);
  const { quote } = row;
  const visit = await visitOf(quote);
  // A job paid in full while its visit was unscheduled still gets its visit.
  const paidUnscheduled = quote.status === 'done' && ['cancelled', 'declined'].includes(visit?.status);
  if (quote.status !== 'accepted' && !paidUnscheduled) throw closedError(quote.status, quoteId, 'business');
  const startMs = Date.parse(body.start_at);
  if (!(startMs > Date.now())) throw fail(422, 'VALIDATION', "Choose a time that hasn't passed.", { field: 'start_at' });
  if (startMs > Date.now() + MAX_START_AHEAD_DAYS * 24 * 60 * 60 * 1000) throw fail(422, 'VALIDATION', 'Choose a time within the next year.', { field: 'start_at' });
  const id = invoicePayments.uuidFrom(`quote-visit:${quote.id}:${String(body.client_request_id).toLowerCase()}`);
  if (visit && same(visit.id, id)) {
    // This request again: its visit, unless that was unscheduled since (then the id is spent).
    if (OPEN_VISIT.includes(visit.status)) return { bookingId: id, made: false };
    throw fail(409, 'QUOTE_REQUEST_REUSED', 'This visit was booked and cancelled already. Pick the time again.', { quoteId });
  }
  if (visit && OPEN_VISIT.includes(visit.status)) throw fail(409, 'VISIT_BOOKED', 'This job already has a visit. Move it instead.', { quoteId });
  try {
    await checkCustomer(quote);
  } catch (err) {
    if (err.code === 'UNABLE_TO_QUOTE') throw fail(422, 'UNABLE_TO_QUOTE', "You can't book this person.");
    throw err;
  }
  const { bookQuoteVisit } = require('../scheduling/quoteVisits');
  const made = await bookQuoteVisit({ ...quote, start_at: new Date(startMs).toISOString(), duration_min: body.duration_min || quote.duration_min || null },
    { id, tellTeam: false });
  if (!made.booked) {
    if (made.reason === 'taken') throw fail(409, 'VISIT_TAKEN', 'That time is already booked. Pick another time.', { quoteId });
    if (made.reason === 'past') throw fail(422, 'VALIDATION', "Choose a time that hasn't passed.", { field: 'start_at' });
    if (made.reason === 'cancelled') throw fail(409, 'QUOTE_REQUEST_REUSED', 'This visit was booked and cancelled already. Pick the time again.', { quoteId });
    if (made.reason === 'off') throw fail(403, 'SCHEDULING_UNAVAILABLE', 'Online booking is off.');
    throw fail(503, 'UNAVAILABLE', "We couldn't book this visit. Please try again.");
  }
  // The job's visit from now: over one that was unscheduled, never over one booked meanwhile.
  const { data: kept, error } = await supabaseAdmin.from('BusinessQuote').update({ booking_id: id, visit_dropped_at: null, updated_at: new Date().toISOString() })
    .eq('id', quote.id).in('status', ['accepted', 'done']).or(`booking_id.is.null,booking_id.eq.${id}${visit ? `,booking_id.eq.${visit.id}` : ''}`).select('id');
  if (error || !kept?.length) {
    await bookings().cancelBooking(id, actorId, null, 'host').catch((err) => logger.warn('quotes.extra_visit_not_cancelled', { quoteId, error: err.message }));
    if (error) throw unavailable();
    throw fail(409, 'VISIT_BOOKED', 'This job already has a visit. Move it instead.', { quoteId });
  }
  const { data: booked } = await supabaseAdmin.from('Booking').select('*').eq('id', id).maybeSingle();
  // Its payments wait for it: 48 hours after it, whether they waited for the old one, were held, or waited for nothing.
  if (booked) await holdForVisit(quote.id, booked);
  quoteCards.wakeCard(quote.id);
  void audit({ businessUserId: businessId, actorUserId: actorId, action: 'quotes.book_visit', targetType: 'BusinessQuote', targetId: quote.id, metadata: { booking_id: id } });
  return { bookingId: id, made: true };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Starts an unscheduled job's 14 days: answers when they started, or null when it couldn't be saved (logged). */
async function startClock(quoteId) {
  const { data, error } = await supabaseAdmin.from('BusinessQuote').update({ visit_dropped_at: new Date().toISOString(), visit_notice_day: null })
    .eq('id', quoteId).eq('status', 'accepted').select('visit_dropped_at');
  if (error || !data?.length) {
    logger.error('quotes.refund_clock_not_started', { quoteId, error: error?.message });
    return null;
  }
  return data[0].visit_dropped_at;
}

/**
 * The notices of this day (0, 7 or 12) went out (one that couldn't be saved is tried again by the next sweep). Kept on the quote: a notice's own key goes with the notice when someone
 * deletes it, and the next sweep would send it again. Never throws: not saved, the key still stops a second one.
 */
async function noticeSent(quoteId, day) {
  const { error } = await supabaseAdmin.from('BusinessQuote').update({ visit_notice_day: day }).eq('id', quoteId);
  if (error) logger.warn('quotes.visit_notice_not_marked', { quoteId, day, error: error.message });
}

/** Stops a job's clock: it has a visit again, nothing is held, or its refund needs a person. Never throws. */
async function stopClock(quoteId) {
  const { error } = await supabaseAdmin.from('BusinessQuote').update({ visit_dropped_at: null }).eq('id', quoteId).not('visit_dropped_at', 'is', null);
  if (error) logger.warn('quotes.refund_clock_not_stopped', { quoteId, error: error.message });
}

// A refund the deadline can try again next time; any other refusal needs a person (support), so the clock stops.
const TRY_AGAIN = new Set(['QUOTE_CLOSED', 'refund_pending', 'refund_in_progress', 'payment_changed', 'PAYMENT_IN_PROGRESS', 'PAYMENT_CHECK_FAILED', 'UNAVAILABLE', 'REFUND_CHECK_UNAVAILABLE']);

/** Day 14: Pantopus cancels the job and refunds its deposit in full; both sides hear. Answers whether it was cancelled. */
async function cancelAtDeadline(row, clock) {
  const quoteId = row.quote.id;
  let back;
  try {
    await settlePayments(row.quote, 'business');
    back = await refundDeposit(row, { side: 'system' });
  } catch (err) {
    if (TRY_AGAIN.has(err.code) || !(err.statusCode < 500)) {
      logger.warn('quotes.deadline_refund_later', { quoteId, code: err.code, error: err.message });
    } else {
      // Refused for good: nothing came back, so the money mustn't sit with nobody told. Both sides hear, once, with what
      // to do (support), and the clock stops: it is a person's to settle now.
      logger.error('quotes.deadline_refund_refused', { quoteId, code: err.code, error: err.message });
      const told = await quoteNotices.refundNotMade(row.quote, {
        heldCents: quoteCards.unreturnedCents(row), clock, refusal: err.message, supportUrl: err.support_url || null,
      });
      if (told) await stopClock(quoteId);
    }
    return false;
  }
  const done = await close(row.quote, 'withdrawn', { side: 'business', from: 'accepted' });
  if (done.closed !== 'accepted') return false;
  // One booked while the refund ran goes with the job.
  await cancelVisit(done.quote, null);
  await quoteNotices.refundedAutomatically(done.quote, { refundedCents: back || Number(row.deposit?.total_cents || 0), clock });
  void audit({ businessUserId: row.quote.business_user_id, actorUserId: null, action: 'quotes.deadline_cancel', targetType: 'BusinessQuote', targetId: quoteId, metadata: { refunded_cents: back } });
  return true;
}

/**
 * Whether a job whose payments were just held is still unscheduled. One given a visit, or whose final bill was paid, in
 * that moment had its payout time overwritten by the hold: it gets it back.
 */
async function stillDropped(quoteId) {
  const quote = await readQuote(quoteId);
  if (quote?.status === 'accepted' && quote.visit_dropped_at) return true;
  if (quote?.status === 'done') {
    // Not while a problem reported on its dispatch holds them (services/dispatch: needs_attention).
    if (!(await dispatchLink().payoutsPaused(quoteId))) await releaseHeld([await depositPaymentOf(quoteId), await billPaymentOf(quoteId)]);
  } else if (quote?.status === 'accepted') {
    const visit = await visitOf(quote);
    if (OPEN_VISIT.includes(visit?.status)) await holdForVisit(quoteId, visit);
  }
  return false;
}

/** One unscheduled job's clock, looked at now: the notice of its day (0, 7, 12), or on day 14 the job cancelled. */
async function followDroppedVisit(quoteId, now) {
  const row = await readRow(quoteId, null);
  if (!row || row.quote.status !== 'accepted' || !row.quote.visit_dropped_at) return false;
  if (!isUnscheduled(row.quote, await visitOf(row.quote))) {
    // Not one started this moment: unscheduleVisit saves the clock just before it cancels the visit.
    if (now - Date.parse(row.quote.visit_dropped_at) > 60 * 1000) await stopClock(quoteId);
    return false;
  }
  // Support looks at a problem with it: nothing is given back by a clock before they have decided.
  if ((await dispatchLink().pauseState(quoteId)) !== 'clear') return false;
  const clock = row.quote.visit_dropped_at;
  const days = Math.floor((now - Date.parse(clock)) / DAY_MS);
  // The end of day 14 calls the job off even when its deposit came back another way meanwhile (or a refund made last time
  // stood).
  if (now > quoteCards.deadlineOf(row).getTime()) return cancelAtDeadline(row, clock);
  const held = quoteCards.heldCents(row);
  if (held <= 0) {
    // Paid, but it can't come back by itself any more (disputed, or paid out): they were told it would, so the clock runs
    // on and day 14 tells both sides what to do.
    if (quoteCards.unreturnedCents(row) <= 0) await stopClock(quoteId);
    return false;
  }
  // The deposit waits for as long as the clock runs, one started by the migration or whose hold wasn't saved included.
  await holdPayouts(quoteId);
  if (!(await stillDropped(quoteId))) return false;
  // Each day's notices go out once (noticeSent): a day missed is followed by the next one due, and day 0 for a job whose
  // clock was started by the migration.
  const day = days >= 12 ? 12 : days >= 7 ? 7 : 0;
  if (row.quote.visit_notice_day != null && row.quote.visit_notice_day >= day) return false;
  const businessName = await invoicePayments.businessNameOf(row.quote.business_user_id);
  const deadlineText = shared.dayText(quoteCards.refundDeadlineOf(row), quoteCards.zoneOf(row));
  const told = day === 0 ? await quoteNotices.visitUnscheduled(row.quote, businessName, { heldCents: held, clock })
    : await quoteNotices.visitReminder(row.quote, businessName, { day, heldCents: held, clock, deadlineText });
  if (told) await noticeSent(quoteId, day);
  return false;
}

/**
 * Every unscheduled job with a deposit held, looked at (jobs/bookingReminders, every 15 minutes): days 0, 7 and 12 tell
 * both sides, day 14 cancels the job and refunds the deposit. Answers how many were cancelled. Never throws.
 */
async function sweepDroppedVisits({ now = Date.now(), limit = 200 } = {}) {
  const { data, error } = await supabaseAdmin.from('BusinessQuote').select('id').eq('status', 'accepted')
    .not('visit_dropped_at', 'is', null).order('visit_dropped_at', { ascending: true }).limit(limit);
  if (error) {
    logger.warn('quotes.dropped_visits_unread', { error: error.message });
    return 0;
  }
  let cancelled = 0;
  for (const { id } of data || []) {
    try {
      if (await followDroppedVisit(id, now)) cancelled += 1;
    } catch (err) {
      logger.warn('quotes.dropped_visit_unswept', { quoteId: id, error: err.message });
    }
  }
  return cancelled;
}

// A time held for a deposit that hasn't been taken this long after is looked at.
const HELD_VISIT_MS = 15 * 60 * 1000;

/**
 * Times held for a deposit and still only held (jobs/bookingReminders, every 15 minutes): the visit is booked when the
 * deposit was paid, the time waits while its payment may still go through, and is free again otherwise. Never throws.
 */
async function sweepHeldVisits({ now = Date.now(), limit = 100 } = {}) {
  const visits = require('../scheduling/quoteVisits');
  const before = new Date(now - HELD_VISIT_MS);
  const ids = await visits.heldSince(before, limit).catch((err) => {
    logger.warn('quotes.held_visits_unread', { error: err.message });
    return [];
  });
  for (const quoteId of ids) {
    try {
      const { data: deposit, error } = await supabaseAdmin.from('BusinessInvoice').select('id, status, payment_id').eq('quote_id', quoteId).eq('quote_part', 'deposit')
        .neq('status', 'void').maybeSingle();
      if (error) throw error;
      const check = deposit?.payment_id ? await invoicePayments.finalize(deposit.id, { source: 'held_visit_sweep' }) : null;
      const quote = await readQuote(quoteId);
      const taken = ['accepted', 'done'].includes(quote?.status);
      // Another visit was booked for the job meanwhile: this time isn't needed.
      if (taken && quote.booking_id) await visits.letGoHeld(quoteId);
      else if (taken) await bookVisit({ ...quote, status: 'accepted' });
      else if (check?.outcome !== 'paid' && !['authorized', 'capture_pending'].includes(check?.paymentStatus)) await visits.letGoHeld(quoteId, before);
    } catch (err) {
      logger.warn('quotes.held_visit_unswept', { quoteId, error: err.message });
    }
  }
}

/**
 * The job a quote's visit belongs to, for its customer on the visit's own page (GET /public/booking/:token): what the
 * card says of the visit, and its Cancel job & get refund. Null for anyone else, or when it can't be read.
 */
async function jobForCustomer(booking, viewerId) {
  const quoteId = booking.policy_snapshot?.quote_id;
  if (!quoteId || !viewerId || !same(booking.invitee_user_id, viewerId)) return null;
  const row = await readRow(quoteId, viewerId).catch(() => null);
  if (!row || !same(row.quote.customer_user_id, viewerId)) return null;
  const card = quoteCards.cardFromRow(row, 'customer');
  return {
    quote_id: row.quote.id, room_id: row.quote.room_id || null, visit_text: card.visit_text, refund_deadline: card.refund_deadline,
    cancel_job: card.actions.cancel_job, cancel_job_text: card.cancel_job_text, cancel_text: card.actions.cancel_job ? card.cancel_text : null,
  };
}

/** A job's payments not paid out yet wait for its visit: paid out 48 hours after it. Never throws. */
async function holdForVisit(quoteId, booking) {
  try {
    // Paused by a problem reported on its dispatch: the hold stays as it is (services/dispatch: needs_attention).
    const pause = await dispatchLink().pauseState(quoteId);
    if (pause === 'paused') return;
    const ids = (await Promise.all([depositPaymentOf(quoteId), billPaymentOf(quoteId)])).filter(Boolean);
    if (!ids.length) return;
    let move = supabaseAdmin.from('Payment').update({ payout_after: require('../scheduling/schedulingPaymentsService').payoutAfter(booking) })
      .in('id', ids).is('transfer_completed_at', null);
    // The pause could not be read: a payment that is held stays held, and the rest still move with the visit.
    if (pause === 'unread') move = move.or('payout_after.is.null,payout_after.neq.infinity');
    const { error } = await move;
    if (error) throw error;
  } catch (err) {
    logger.error('quotes.payout_not_moved', { quoteId, error: err.message });
  }
}

// ── What the invoice rail asks ───────────────────────────────

/** The quote of a deposit that may be paid: it is open and good, and nobody blocked anybody. Throws the refusal. */
async function checkDepositPayable(invoice) {
  const quote = await readQuote(invoice.quote_id);
  if (!quote) throw fail(409, 'QUOTE_CLOSED', 'This quote was withdrawn.');
  if (quote.status !== 'sent') throw closedError(quote.status, quote.id, 'customer');
  if (Date.parse(quote.expires_at) <= Date.now()) throw closedError('expired', quote.id, 'customer');
  await checkCustomer(quote);
  await checkVisitFree(quote);
  return quote;
}

const visitTaken = async (quote) => fail(409, 'VISIT_TAKEN',
  `That time was just booked by someone else. We've asked ${await invoicePayments.businessNameOf(quote.business_user_id)} for a new one.`, { quoteId: quote.id });

/** Before a deposit's card is asked for: the quote's time is still free. Gone: the team hears, and the refusal is thrown. */
async function checkVisitFree(quote) {
  if (!quote.start_at) return;
  const { visitTimeFree, tellTeamItIsTaken } = require('../scheduling/quoteVisits');
  if (await visitTimeFree(quote)) return;
  await tellTeamItIsTaken(quote, { unpaid: true });
  throw await visitTaken(quote);
}

/**
 * When a deposit can first be paid out: 48 hours after the time of the job, as a booking's is, so until then it can be
 * refunded and the job called off. Null for a job with no time: 48 hours after it is paid, as any invoice.
 */
function depositPayoutAfter(quote) {
  if (!quote.start_at) return null;
  return new Date(Date.parse(quote.start_at) + (quote.duration_min || 0) * 60 * 1000 + PAYOUT_AFTER_MS).toISOString();
}

/** The payment of a quote's paid deposit, whose payout moves when its visit does; null without one. Never throws unless strict. */
async function depositPaymentOf(quoteId, { strict = false } = {}) {
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('payment_id').eq('quote_id', quoteId).eq('quote_part', 'deposit')
    .eq('status', 'paid').maybeSingle();
  if (error) {
    logger.error('quotes.deposit_unread', { quoteId, error: error.message });
    if (strict) throw error;
  }
  return data?.payment_id || null;
}

/**
 * The payment of a quote's final bill, paid or being paid, whose payout moves with the visit when it was paid before it;
 * null without one. Never throws unless strict.
 */
async function billPaymentOf(quoteId, { strict = false } = {}) {
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('payment_id').eq('quote_id', quoteId).eq('quote_part', 'balance')
    .neq('status', 'void').not('payment_id', 'is', null).maybeSingle();
  if (error) {
    logger.error('quotes.bill_unread', { quoteId, error: error.message });
    if (strict) throw error;
  }
  return data?.payment_id || null;
}

/**
 * When the job is over: the end of its visit while that is still to come (the visit on the calendar, as moved; or, with
 * none booked, the quote's own time), else null. Throws when it can't be read.
 */
async function jobEndsAt(quoteId) {
  const quote = await readQuote(quoteId);
  if (!quote) return null;
  if (quote.booking_id) {
    const { data: visit, error } = await supabaseAdmin.from('Booking').select('status, end_at').eq('id', quote.booking_id).maybeSingle();
    if (error) throw error;
    if (visit) return ['pending', 'confirmed'].includes(visit.status) && Date.parse(visit.end_at) > Date.now() ? visit.end_at : null;
  }
  if (!quote.start_at) return null;
  const end = Date.parse(quote.start_at) + (quote.duration_min || 0) * 60 * 1000;
  return end > Date.now() ? new Date(end).toISOString() : null;
}

/**
 * When a quote's final bill can first be paid out: 48 hours after the job while its visit is still to come, so a job
 * prepaid in full can still be refunded and called off until then, as its deposit can. Null (48 hours after it is paid, as
 * any invoice) for a job with no time or one already past; also when it can't be read twice, logged: a bill is never
 * stopped by it.
 */
async function billPayoutAfter(quoteId) {
  for (let i = 0; i < 2; i += 1) {
    try {
      const end = await jobEndsAt(quoteId);
      return end ? new Date(Date.parse(end) + PAYOUT_AFTER_MS).toISOString() : null;
    } catch (err) {
      if (i === 1) logger.error('quotes.bill_payout_unread', { quoteId, error: err.message });
    }
  }
  return null;
}

/**
 * The last word before a deposit's card hold is taken: its quote is still open, and expired at most a little while ago;
 * and its time is held on the calendar (released if the deposit isn't taken after all: sweepHeldVisits).
 * A refusal is marked `captureRefused`: the rail lets the hold go.
 */
async function checkDepositCapture(invoice) {
  const quote = await readQuote(invoice.quote_id);
  const open = quote?.status === 'sent' && Date.parse(quote.expires_at) + LATE_DEPOSIT_MS > Date.now();
  if (!open) {
    const refusal = closedError(!quote ? 'withdrawn' : quote.status === 'sent' ? 'expired' : quote.status, invoice.quote_id, 'customer');
    throw Object.assign(refusal, { captureRefused: true });
  }
  if (!quote.start_at) return;
  const held = await require('../scheduling/quoteVisits').holdQuoteVisit(quote);
  if (held.reason === 'taken') throw Object.assign(await visitTaken(quote), { captureRefused: true });
}

/**
 * Why a deposit whose card hold was let go wasn't taken, for whoever asks after it was refused (the webhook often gets
 * there before the customer's app): its time is taken. Null otherwise.
 */
async function letGoForVisit(invoice) {
  const quote = await readQuote(invoice.quote_id).catch(() => null);
  if (quote?.status !== 'sent' || !quote.start_at || await require('../scheduling/quoteVisits').visitTimeFree(quote)) return null;
  return visitTaken(quote);
}

/**
 * The answer to a customer whose deposit was called off while they were paying it: what became of the quote, and of their
 * money. `why`: the refusal itself, when its time was taken. "You weren't charged" only when there is no payment, or its hold is let go: nothing can take it after that.
 */
async function depositCalledOff(invoice, why = null) {
  const [quote, business, payment] = await Promise.all([
    readQuote(invoice.quote_id).catch(() => null),
    invoicePayments.businessNameOf(invoice.business_user_id).then((name) => name.replace(/^the business$/, 'The business')),
    invoice.payment_id ? invoicePayments.readPayment(invoice.payment_id) : null,
  ]);
  const free = !payment || payment.payment_status === 'canceled';
  if (why?.code === 'VISIT_TAKEN' && free) return fail(409, why.code, `You weren't charged. ${why.message}`);
  // Only too late: the payment may still be let go, or have gone through in another's hands.
  if (invoice.status !== 'void' && !free) return fail(409, 'PAYMENT_NOT_COMPLETE', "This payment hasn't gone through yet.");
  const expired = quote?.status === 'sent' && Date.parse(quote.expires_at) <= Date.now();
  const what = quote?.status === 'withdrawn' ? `${business} ${quote.accepted_at ? 'cancelled this job' : 'withdrew this quote'}.`
    : quote?.status === 'replaced' ? `${business} changed this quote.`
      : quote?.status === 'declined' ? 'You declined this quote.'
        : expired ? 'This quote has expired.' : 'This payment was cancelled.';
  // An accepted quote's deposit may have been paid another time: this payment says nothing of that one.
  const taken = free ? (['accepted', 'done'].includes(quote?.status) ? '' : " You weren't charged.")
    : payment.payment_status === 'refunded_full' ? ` Your ${money(payment.amount_total)} was refunded.`
      : " If your card was charged, you'll get it all back.";
  return fail(400, invoice.status === 'void' ? 'INVOICE_VOID' : 'PAYMENT_REFUSED', `${what}${taken}`);
}

/** Who brought the customer, for a quote's final bill: what its deposit was charged at, or null when there was none. */
async function feeBasisOf(quoteId) {
  const quote = await readQuote(quoteId);
  return quote?.fee_basis || null;
}

/**
 * One of a quote's invoices was paid: the deposit accepts the quote, the final bill finishes it. Safe to run again.
 * Answers false when it couldn't be saved, so the invoice rail's hourly job tries again. Never throws.
 */
async function onInvoicePaid(invoice) {
  try {
    if (!invoice.quote_id) return true;
    const now = new Date().toISOString();
    if (invoice.quote_part === 'balance') {
      const { error } = await supabaseAdmin.from('BusinessQuote').update({ status: 'done', balance_invoice_id: invoice.id, closed_at: now, updated_at: now })
        .eq('id', invoice.quote_id).eq('status', 'accepted');
      if (error) throw error;
      // A deposit held while the job had no visit (holdPayouts) goes with the final bill: the customer paid for the job.
      // So does the bill's own payment, held too when its pay sheet was opened before the visit was unscheduled.
      // A problem reported on its dispatch holds every payment of the job, this bill's included, until that ends.
      const pause = await dispatchLink().pauseState(invoice.quote_id);
      if (pause === 'paused') {
        const held = await holdPayouts(invoice.quote_id);
        return Boolean(held.ok);
      }
      // Not read: nothing is held and nothing is let go on a guess. Not done yet, so the invoice rail asks again.
      if (pause === 'unread') return false;
      await releaseHeld([await depositPaymentOf(invoice.quote_id), invoice.payment_id || await billPaymentOf(invoice.quote_id)]);
      return true;
    }
    const { data: rows, error } = await supabaseAdmin.from('BusinessQuote').update({
      status: 'accepted', accepted_at: invoice.paid_at || now, deposit_invoice_id: invoice.id, fee_basis: invoice.fee_basis || 'own', updated_at: now,
    }).eq('id', invoice.quote_id).eq('status', 'sent').select('*');
    if (error) throw error;
    const quote = rows?.[0] || await readQuote(invoice.quote_id);
    if (!quote) return true;
    if (['accepted', 'done'].includes(quote.status)) {
      // The deposit's fee was corrected before this could be saved (fee_case_decide): the invoice still says what it was sold at, and the quote is an own one.
      // Read after the save, so that of this and a yes at the same moment the later one always sees the other.
      if (quote.fee_basis === 'pantopus') {
        const { data: payment, error: unread } = await supabaseAdmin.from('Payment').select('metadata').eq('id', invoice.payment_id).maybeSingle();
        if (unread) throw unread;
        if (correctionOf(payment)) {
          const { error: unsaved } = await supabaseAdmin.from('BusinessQuote').update({ fee_basis: 'own', updated_at: now }).eq('id', quote.id);
          if (unsaved) throw unsaved;
          quote.fee_basis = 'own';
        }
      }
      // Told again on a second run too (the first may have died here): each notice is sent once, by its key.
      await afterAccepted(quote, { depositCents: invoice.total_cents });
      return true;
    }
    // Closed meanwhile. The database never leaves a closed quote a deposit that can be paid, so this is only a guard:
    // the customer gets it all back, as for any payment of a voided invoice.
    logger.error('quotes.deposit_paid_on_closed_quote', { quoteId: quote.id, invoiceId: invoice.id, status: quote.status });
    const { error: voidError } = await supabaseAdmin.from('BusinessInvoice').update({ status: 'void' }).eq('id', invoice.id).eq('status', 'paid');
    if (voidError) throw voidError;
    await invoicePayments.undoPayment(invoice.payment_id, 'void');
    return true;
  } catch (err) {
    logger.warn('quotes.invoice_paid_not_saved', { quoteId: invoice?.quote_id, invoiceId: invoice?.id, error: err.message });
    return false;
  }
}

/**
 * One of a quote's invoices was refunded in full. A job that was done because it was paid, with no payment left and
 * either its visit still ahead OR its visit already unscheduled (cancelled), is an accepted job again: its visit can
 * be cancelled/rebooked, and the job called off or billed again. One whose completed/confirmed visit has passed stays
 * done. Never throws.
 */
async function onInvoiceRefunded(quoteId) {
  try {
    const { data: paid, error } = await supabaseAdmin.from('BusinessInvoice').select('id').eq('quote_id', quoteId).eq('status', 'paid').limit(1);
    if (error) throw error;
    if (paid.length) return;
    let reopen = Boolean(await jobEndsAt(quoteId));
    if (!reopen) {
      // A paid-in-full job whose visit was unscheduled first has a cancelled Booking (so jobEndsAt returns null);
      // once all its payments are refunded, reopen it to 'accepted' so it isn't trapped in 'done'.
      const quote = await readQuote(quoteId);
      if (quote?.status === 'done' && quote.booking_id) {
        const { data: visit, error: visitErr } = await supabaseAdmin.from('Booking').select('status').eq('id', quote.booking_id).maybeSingle();
        if (visitErr) throw visitErr;
        if (['cancelled', 'declined'].includes(visit?.status)) reopen = true;
      }
    }
    if (!reopen) return;
    const { error: saveError } = await supabaseAdmin.from('BusinessQuote')
      .update({ status: 'accepted', closed_at: null, updated_at: new Date().toISOString() }).eq('id', quoteId).eq('status', 'done');
    if (saveError) throw saveError;
  } catch (err) {
    logger.warn('quotes.refunded_job_not_reopened', { quoteId, error: err.message });
  }
}

// ── The final bill ───────────────────────────────────────────

/** The accepted quote's row, its deposit's payment caught up with; throws when it isn't accepted. */
async function acceptedRow(businessId, quoteId, actorId) {
  let row = await readRow(quoteId, actorId);
  if (!row || !same(row.quote.business_user_id, businessId)) throw notFound();
  if (row.quote.status === 'sent' && row.deposit?.status === 'paid') {
    const invoice = await invoicePayments.readInvoice(row.deposit.id);
    if (invoice) await onInvoicePaid(invoice);
    row = await readRow(quoteId, actorId);
  }
  if (row.quote.status === 'sent') throw fail(409, 'QUOTE_NOT_ACCEPTED', "The customer hasn't accepted this quote yet.", { quoteId });
  return row;
}

/** The quote's own lines on its final bill, after a deposit of `paid`: all of them, what is left as one line, or none. */
function ownLines(quote, paid) {
  if (paid === 0) return quote.line_items;
  return paid === quote.total_cents ? [] : [{ description: `Balance for ${quote.title}`, amount_cents: quote.subtotal_cents - paid, quantity: 1 }];
}

/** What the final bill is: its lines and tax, and the deposit already paid. */
function billOf(row, { extraLines = [], taxCents = null } = {}) {
  const { quote } = row;
  const paid = quoteCards.depositStateOf(row, 'accepted') === 'paid' ? quote.deposit_cents : 0;
  const lines = [...ownLines(quote, paid), ...cleanLines(extraLines)];
  return { lines, subtotal: invoiceSending.subtotalOf(lines), tax: taxCents ?? (paid === quote.total_cents ? 0 : quote.tax_cents), paid };
}

/**
 * Whether a bill already out is the one this request asks for, by what the request itself chose: the lines it adds, and
 * the tax, tip choice, due day and memo it names. The quote's own lines are as they were when it went out, with the
 * deposit counted or (refunded) not.
 */
function sameBill(invoice, quote, body) {
  const key = (items) => JSON.stringify((items || []).map((item) => [item.description, item.amount_cents, item.quantity || 1]));
  const extra = cleanLines(body.extra_lines || []);
  const day = (value) => (value ? new Date(value).toISOString().slice(0, 10) : null);
  return [0, quote.deposit_cents].some((paid) => key([...ownLines(quote, paid), ...extra]) === key(invoice.line_items))
    && ((body.tax_cents ?? null) === null || Number(body.tax_cents) === (invoice.tax_cents || 0))
    && (body.tips_on !== false || !invoice.tips_on)
    && day(invoice.due_date) === day(body.due_date)
    && (invoice.memo || null) === (body.memo || null);
}

/** The quote has this bill as its own: false when the quote is no longer accepted. Throws when it can't be saved. */
async function billLinked(quoteId, invoiceId) {
  const { data, error } = await supabaseAdmin.from('BusinessQuote').update({ balance_invoice_id: invoiceId, updated_at: new Date().toISOString() })
    .eq('id', quoteId).eq('status', 'accepted').select('id');
  if (error) throw error;
  return data.length > 0;
}

/** Whether a bill takes a tip: the form's choice; otherwise as the business's counter does. */
async function billTips(businessId, asked) {
  const available = await isFeatureEnabled('business_invoice_tips', String(businessId));
  if (!available || typeof asked === 'boolean') return { available, on: available && asked === true };
  const { data } = await supabaseAdmin.from('BusinessProfile').select('counter_qr_tips_on').eq('business_user_id', businessId).maybeSingle();
  return { available, on: data?.counter_qr_tips_on === true };
}

/** POST /businesses/:id/quotes/:quoteId/bill/preview — the final bill and what the business gets; nothing saved. */
async function billPreview({ businessId, quoteId, actorId, body }) {
  const row = await acceptedRow(businessId, quoteId, actorId);
  // As sending it would answer: only an accepted quote has a bill to send, and no bill is over an invoice's most.
  if (row.quote.status !== 'accepted') throw closedError(row.quote.status, quoteId, 'business');
  const bill = billOf(row, { extraLines: body.extra_lines, taxCents: body.tax_cents ?? null });
  const tax = Math.min(bill.tax, bill.subtotal);
  if (bill.subtotal + tax > invoicePayments.MAX_INVOICE_CENTS) throw fail(400, 'INVOICE_TOO_LARGE', "An invoice can't come to more than $999,999.99.");
  const [basis, ready, tips] = await Promise.all([
    row.quote.fee_basis || quoteFeeBasis({ businessUserId: businessId, customerUserId: row.quote.customer_user_id, at: row.quote.created_at }),
    shared.payoutAccountReady(businessId).then(Boolean),
    billTips(businessId, body.tips_on),
  ]);
  // Paid before the visit, it waits for it, as a booking's bill does (and says so in the same words).
  const [quoted, held] = await Promise.all([senderQuote({ payeeUserId: businessId, amountCents: bill.subtotal, taxCents: tax, basis }), billPayoutAfter(quoteId)]);
  return {
    bill: {
      lines: bill.lines.map(lineView),
      subtotal_cents: bill.subtotal, subtotal_text: money(bill.subtotal),
      tax_cents: tax, tax_text: tax > 0 ? money(tax) : null,
      total_cents: bill.subtotal + tax, total_text: money(bill.subtotal + tax),
      deposit_paid_cents: bill.paid, deposit_paid_text: bill.paid > 0 ? money(bill.paid) : null,
      tips_on: tips.on, tips_available: tips.available,
    },
    quote: held ? { ...quoted, payout_text: require('../scheduling/bookingMoney').BILL_BEFORE_VISIT_TEXT } : quoted,
    payouts_ready: ready,
    payouts_text: ready ? null : 'Set up payouts first.',
  };
}

/**
 * POST /businesses/:id/quotes/:quoteId/bill — sends the final bill of an accepted quote, as any invoice is sent. The
 * caller has checked finance.manage. Answers { invoiceId, made }.
 */
async function bill({ businessId, quoteId, actorId, body }) {
  const row = await acceptedRow(businessId, quoteId, actorId);
  const { quote } = row;
  if (!['accepted', 'done'].includes(quote.status)) throw closedError(quote.status, quoteId, 'business');
  if (row.balance) {
    // The same request again (its answer was lost, or the server died sending it) is the same bill, paid since or not.
    const sent = invoiceSending.isRequestInvoice(row.balance.id, businessId, actorId, body.client_request_id)
      ? await invoicePayments.readInvoice(row.balance.id) : null;
    if (sent && sameBill(sent, quote, body)) {
      // Told again only once the quote has its bill: the first send may still be at that step, or have stopped before it.
      const linked = () => same(quote.balance_invoice_id, sent.id) || billLinked(quote.id, sent.id).catch(() => false);
      if (UNPAID.includes(sent.status) && await linked()) invoiceSending.deliverAgain(sent);
      return { invoiceId: row.balance.id, made: false };
    }
    throw fail(409, 'QUOTE_ALREADY_BILLED', 'The final bill was already sent.', { quoteId });
  }
  if (quote.status !== 'accepted') throw closedError(quote.status, quoteId, 'business');
  if (await dispatchLink().beingEnded(quoteId)) throw fail(409, 'QUOTE_CLOSED', 'Support has ended this job, and its payments go back.', { quoteId });
  const due = billOf(row, { extraLines: body.extra_lines, taxCents: body.tax_cents ?? null });
  if (due.lines.length === 0) throw fail(409, 'NOTHING_TO_BILL', 'This quote is already paid in full. Mark it as done.', { quoteId });
  // The basis its preview showed: the one its deposit was charged at, or the one quoteFeeBasis gives (for a quote with
  // no deposit, the customer record its acceptance made says the same).
  const [tips, basis] = await Promise.all([
    billTips(businessId, body.tips_on),
    quote.fee_basis || quoteFeeBasis({ businessUserId: businessId, customerUserId: quote.customer_user_id, at: quote.created_at }),
  ]);
  try {
    const { invoice, made } = await invoiceSending.sendInvoice({
      businessId, actorId, recipientId: quote.customer_user_id, lineItems: due.lines, dueDate: body.due_date || null, memo: body.memo || null,
      clientRequestId: body.client_request_id, tipsOn: tips.on, taxCents: due.tax, basis, agreed: true,
      // Accepted before a block between them: billed all the same, out of the chat (invoices.sendingRule).
      bookedAt: quote.accepted_at || null,
      columns: { quote_id: quote.id, quote_part: 'balance' },
      onMade: async (saved) => {
        if (!(await billLinked(quote.id, saved.id))) throw fail(409, 'QUOTE_CLOSED', 'This quote just changed. Reload to see it.', { quoteId });
      },
    });
    if (made) void audit({ businessUserId: businessId, actorUserId: actorId, action: 'quotes.bill', targetType: 'BusinessQuote', targetId: quote.id, metadata: { invoice_id: invoice.id, total_cents: invoice.total_cents } });
    return { invoiceId: invoice.id, made };
  } catch (err) {
    if (err.code === 'QUOTE_ALREADY_BILLED') err.quoteId = quoteId;
    throw err;
  }
}

/** POST /businesses/:id/quotes/:quoteId/done — nothing is left to pay. */
async function markDone({ businessId, quoteId, actorId }) {
  const row = await acceptedRow(businessId, quoteId, actorId);
  if (row.quote.status === 'done') return;
  if (row.quote.status !== 'accepted') throw closedError(row.quote.status, quoteId, 'business');
  if (quoteCards.balanceStateOf(row, 'accepted') !== 'none') throw fail(409, 'NOT_PAID_YET', "This isn't paid in full yet.", { quoteId });
  // A deposit held for a job with no visit is never paid out by calling the job done.
  if (row.deposit?.status === 'paid' && isUnscheduled(row.quote, await visitOf(row.quote))) {
    throw fail(409, 'VISIT_UNSCHEDULED', "This job's visit was unscheduled. Book a new visit, or cancel the job.", { quoteId });
  }
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin.from('BusinessQuote').update({ status: 'done', closed_at: now, updated_at: now }).eq('id', quoteId).eq('status', 'accepted');
  if (error) throw fail(503, 'UNAVAILABLE', "We couldn't change this quote. Please try again.");
}

module.exports = {
  listMine, endBySupport,
  cardFor, detail, list, preview, send, alreadySays, withdraw, accept, decline, billPreview, bill, markDone,
  customerCancel, setVisitAddress, sweepHeldVisits, letGoForVisit, bookVisitFor, cancelQuoteVisit, visitChoices, sweepDroppedVisits, jobForCustomer,
  checkVisitFree,
  checkDepositPayable, checkDepositCapture, depositCalledOff, depositPayoutAfter, depositPaymentOf, billPaymentOf, billPayoutAfter, feeBasisOf, onInvoicePaid, onInvoiceRefunded,
  quoteFeeBasis, wayInOf, firstDiscoveryViewSource, DISCOVERED_SOURCES, attributionSource: resolveAttributionSource,
  // For a dispatch that needs attention: the payout hold an unscheduled visit already uses.
  holdPayouts, restorePayouts, releaseHeld, stopClock,
};
