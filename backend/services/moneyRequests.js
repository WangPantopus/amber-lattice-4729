'use strict';

/**
 * Pay a person (money loop, founder December 3): a person asks a person for money ("Request money"), or pays a person
 * at once ("Pay"), always for a named thing and always by card, on the business invoice engine. No new table: a
 * person's request is a BusinessInvoice row whose business_user_id is the person who is paid and recipient_user_id the
 * person who pays, way_in 'person_request' or 'person_pay'. The payment is the invoice payment (invoicePayments): one
 * live payment per row, captured only when Stripe says so, paid out 48 hours later by the payout job into the
 * receiver's wallet, from which they withdraw to their bank.
 *
 * Rules (each checked here; the apps only show the answer):
 *  - two people, not business accounts, never yourself; both adults (a date of birth under 18 refuses; the person
 *    acting confirms once that they are 18 or older, as for Pulse and Moments);
 *  - connected, or already in a one-to-one chat where both have written; neither has blocked the other;
 *  - what it is for: 3 to 140 characters; $1.00 to $2,000.00;
 *  - a person sends at most 10 requests a day, has at most 20 unpaid out at once and 3 unpaid to the same person, and
 *    starts at most 20 Pays a day;
 *  - the person who will be paid has finished Stripe's sign-up (charges and payouts on);
 *  - totals, paid or in flight (a stolen card can't be cashed out through people): a person pays people at most
 *    $2,000 in any 24 hours and $10,000 in any 30 days, and is paid by people at most $10,000 in any 30 days
 *    (more is a business: its own page). Checked when a request is sent, a Pay is started and a request is paid.
 * Money: never from a wallet balance, never wallet to wallet (walletService: the wallet is earnings-only; Stripe
 * prohibits plain person-to-person transfers). Fee: 2% plus the card fee, from the receiver's share; the payer pays
 * the amount and nothing more. No tip, no tax.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { namingFor } = require('../utils/shownNames');
const shared = require('./businessMoney/shared');
const invoicePayments = require('./businessMoney/invoicePayments');
const moneyCards = require('./moneyCards');

const MIN_CENTS = 100;
const MAX_CENTS = 200_000;
const WHAT_FOR_MIN = 3;
const WHAT_FOR_MAX = 140;
const REQUESTS_PER_DAY = 10;
const OPEN_REQUESTS = 20;
const OPEN_TO_ONE_PERSON = 3;
const PAYS_PER_DAY = 20;
const PAYER_DAY_CENTS = 200_000; // a person pays people at most $2,000 in any 24 hours,
const PAYER_30_DAYS_CENTS = 1_000_000; // and $10,000 in any 30 days;
const PAYEE_30_DAYS_CENTS = 1_000_000; // a person is paid by people at most $10,000 in any 30 days.
const DAY_MS = 24 * 60 * 60 * 1000;
const REPEAT_MS = 2 * DAY_MS; // an unfinished Pay made again is looked for this far back: one left unpaid is closed after a day
const BUSINESS_PATH = '/app/businesses/new';
const UNPAID = ['sent', 'viewed', 'overdue'];
const SETUP_PATH = '/app/settings/payments';
const LIMITS = {
  min_cents: MIN_CENTS, max_cents: MAX_CENTS, what_for_min: WHAT_FOR_MIN, what_for_max: WHAT_FOR_MAX,
  payer_day_cents: PAYER_DAY_CENTS, payer_30_days_cents: PAYER_30_DAYS_CENTS, payee_30_days_cents: PAYEE_30_DAYS_CENTS,
};

const fail = (status, code, error, extra = {}) => Object.assign(new Error(error), { statusCode: status, code, ...extra });
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

// ── Who may ask whom ─────────────────────────────────────────

function ageFrom(dateOfBirth) {
  return require('./adultAttestation').ageFrom(dateOfBirth);
}
function underAge(user) {
  return Boolean(user?.date_of_birth) && ageFrom(user.date_of_birth) < 18;
}
/** An adult by a date of birth on file, or by their own "I'm 18 or older". */
function adultConfirmed(user) {
  if (underAge(user)) return false;
  return Boolean(user?.adult_attested_at) || (Boolean(user?.date_of_birth) && ageFrom(user.date_of_birth) >= 18);
}

async function readUsers(ids) {
  const { data, error } = await supabaseAdmin.from('User')
    .select('id, account_type, date_of_birth, adult_attested_at').in('id', ids);
  if (error) throw fail(503, 'UNAVAILABLE', "We couldn't check this right now. Please try again.");
  return new Map((data || []).map((u) => [String(u.id).toLowerCase(), u]));
}

/** True when the two are connected, or share a one-to-one chat in which both have written. */
async function knowEachOther(a, b) {
  const pair = [[a, b], [b, a]].map(([x, y]) => `and(requester_id.eq.${x},addressee_id.eq.${y})`).join(',');
  const { data, error } = await supabaseAdmin.from('Relationship').select('id').eq('status', 'accepted').or(pair).limit(1);
  if (error) throw fail(503, 'UNAVAILABLE', "We couldn't check this right now. Please try again.");
  if ((data || []).length > 0) return true;
  return roomsWithBoth(a, b);
}

/** Whether one direct room of exactly these two has a message (not a server line) from each. */
async function roomsWithBoth(a, b) {
  const { data: mine, error } = await supabaseAdmin.from('ChatParticipant').select('room_id, room:room_id!inner(type)')
    .eq('user_id', a).eq('room.type', 'direct').limit(500);
  if (error) throw fail(503, 'UNAVAILABLE', "We couldn't check this right now. Please try again.");
  const ids = (mine || []).map((r) => r.room_id);
  if (ids.length === 0) return false;
  const { data: theirs, error: theirsError } = await supabaseAdmin.from('ChatParticipant').select('room_id')
    .eq('user_id', b).in('room_id', ids);
  if (theirsError) throw fail(503, 'UNAVAILABLE', "We couldn't check this right now. Please try again.");
  for (const { room_id: roomId } of theirs || []) {
    const [{ data: fromA }, { data: fromB }] = await Promise.all([
      supabaseAdmin.from('ChatMessage').select('id').eq('room_id', roomId).eq('user_id', a).neq('type', 'system').eq('deleted', false).limit(1),
      supabaseAdmin.from('ChatMessage').select('id').eq('room_id', roomId).eq('user_id', b).neq('type', 'system').eq('deleted', false).limit(1),
    ]);
    if ((fromA || []).length && (fromB || []).length) return true;
  }
  return false;
}

/**
 * Whether `meId` may deal with `otherId` at all: answers { me, other } or throws the refusal. `verb` words the
 * refusal for yourself ('ask' or 'pay'); `needAdultConfirm` when the caller is acting now.
 */
async function checkPair(meId, otherId, { verb = 'ask', needAdultConfirm = true } = {}) {
  if (!otherId || same(meId, otherId)) {
    throw fail(422, 'SELF', verb === 'pay' ? "You can't pay yourself." : "You can't ask yourself for money.");
  }
  const users = await readUsers([meId, otherId]);
  const me = users.get(String(meId).toLowerCase());
  const other = users.get(String(otherId).toLowerCase());
  if (!me || !other) throw fail(404, 'NOT_FOUND', 'Person not found.');
  if (me.account_type !== 'individual' || other.account_type !== 'individual') {
    throw fail(422, 'NOT_A_PERSON', 'Money between people works only between two people\'s accounts.');
  }
  if (underAge(me)) throw fail(403, 'AGE_NOT_ELIGIBLE', 'Money between people is for people 18 or older.');
  // Never says why: a block, either way, or the other person's age.
  const { isBlocked } = require('./blockService');
  if (underAge(other) || await isBlocked(meId, otherId)) throw fail(422, 'NOT_ALLOWED', "You can't send this to this person.");
  if (!(await knowEachOther(meId, otherId))) {
    throw fail(422, 'NOT_CONNECTED', "You can ask for or send money only to people you're connected with or have chatted with.");
  }
  if (needAdultConfirm && !adultConfirmed(me)) {
    throw fail(403, 'ADULT_CONFIRM_NEEDED', "Confirm you're 18 or older to send or pay money.");
  }
  return { me, other };
}

// For words that go to somebody else than the person asking, `reader` is who reads them (utils/shownNames.js).
async function nameOf(userId, reader = null) {
  if (reader) return namingFor(reader, userId, () => nameOf(userId));
  const { people, accounts } = await moneyCards.partiesFor([{ business_user_id: userId }]);
  return moneyCards.partyOf(userId, people, accounts).name;
}

async function canReceive(userId) {
  return Boolean(await shared.payoutAccountReady(userId));
}

/**
 * What a one-to-one chat may offer (GET /api/money/people/:userId): whether "Request money" and "Pay" show, and the
 * words when one can't go ahead yet.
 */
async function eligibility(meId, otherId) {
  const base = { limits: LIMITS };
  let users;
  try {
    users = await checkPair(meId, otherId, { needAdultConfirm: false });
  } catch (err) {
    if (!err.statusCode || err.statusCode >= 500) throw err;
    const refusal = { code: err.code, error: err.message };
    return { ...base, can_request: false, can_pay: false, request_blocked: refusal, pay_blocked: refusal,
      me: null, them: otherId ? { id: otherId, name: null, can_receive: false } : null };
  }
  const [meReady, themReady, theirName] = await Promise.all([canReceive(meId), canReceive(otherId), nameOf(otherId)]);
  return {
    ...base,
    can_request: true,
    can_pay: true,
    request_blocked: meReady ? null : { code: 'PAYOUTS_NOT_READY', error: 'Set up payouts first.', setup_path: SETUP_PATH },
    pay_blocked: themReady ? null : { code: 'THEY_CANNOT_RECEIVE', error: `${theirName} can't take payments yet. Ask them to set up payouts in Pay & Wallet.` },
    me: { payouts_ready: meReady, adult_confirmed: adultConfirmed(users.me) },
    them: { id: otherId, name: theirName, can_receive: themReady },
  };
}

// ── Making one ───────────────────────────────────────────────

function checkedAmount(value) {
  const cents = Number(value);
  if (!Number.isSafeInteger(cents) || cents < MIN_CENTS || cents > MAX_CENTS) {
    throw fail(422, 'AMOUNT', 'Choose an amount from $1.00 to $2,000.00.', { field: 'amount_cents' });
  }
  return cents;
}
function checkedWhatFor(value) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (text.length < WHAT_FOR_MIN || text.length > WHAT_FOR_MAX) {
    throw fail(422, 'WHAT_FOR', "Say what it's for (3 to 140 characters).", { field: 'what_for' });
  }
  return text;
}

async function countRows(query) {
  const { count, error } = await query;
  if (error) throw fail(503, 'UNAVAILABLE', "We couldn't check this right now. Please try again.");
  return count || 0;
}

async function checkRequestLimits(askerId, payerId, payerName) {
  const since = new Date(Date.now() - DAY_MS).toISOString();
  const base = () => supabaseAdmin.from('BusinessInvoice').select('id', { count: 'exact', head: true })
    .eq('business_user_id', askerId).eq('way_in', 'person_request');
  const [today, open, toThem] = await Promise.all([
    countRows(base().gte('created_at', since)),
    countRows(base().in('status', UNPAID).is('recipient_left_at', null)),
    countRows(base().in('status', UNPAID).eq('recipient_user_id', payerId)),
  ]);
  if (today >= REQUESTS_PER_DAY) throw fail(429, 'DAILY_LIMIT', `You've sent ${REQUESTS_PER_DAY} requests today. Try again tomorrow.`);
  if (open >= OPEN_REQUESTS) {
    throw fail(429, 'OPEN_LIMIT', `You have ${OPEN_REQUESTS} requests waiting to be paid. Cancel one or wait for it to be paid.`);
  }
  if (toThem >= OPEN_TO_ONE_PERSON) throw fail(429, 'PAIR_LIMIT', `${payerName} already has ${OPEN_TO_ONE_PERSON} of your requests to pay.`);
}

/**
 * What `userId` paid people (column 'recipient_user_id') or was paid by people ('business_user_id') since `sinceMs`
 * ago: requests and Pays paid in that time, and those whose payment is under way (a payment was started, not yet
 * paid or closed). A refund gives it back. `excludeId` leaves out the row being paid now. Throws on a read error.
 */
async function personTotal(column, userId, sinceMs, excludeId = null) {
  const since = new Date(Date.now() - sinceMs).toISOString();
  const rows = await shared.readAllRows((from, to) => supabaseAdmin.from('BusinessInvoice').select('id, total_cents', { count: 'exact' })
    .in('way_in', ['person_request', 'person_pay']).eq(column, userId)
    // Paid in the window; a payment under way; or a row reserved for capture right now (reserve_person_money_capture).
    .or(`and(status.eq.paid,paid_at.gte."${since}"),and(status.in.(sent,viewed,overdue),payment_id.not.is.null,created_at.gte."${since}"),`
      + `and(status.in.(sent,viewed,overdue),checkout_hold_until.gt."${new Date().toISOString()}")`)
    .order('id').range(from, to)).catch(() => {
    throw fail(503, 'UNAVAILABLE', "We couldn't check this right now. Please try again.");
  });
  return rows.filter((r) => !excludeId || !same(r.id, excludeId)).reduce((sum, r) => sum + Number(r.total_cents || 0), 0);
}

/**
 * The totals for `payerId` paying `payeeId` `amountCents` now. `actor` words the refusal for whoever is acting:
 * 'payer' (a Pay, or paying a request) or 'asker' (sending a request). Throws the refusal.
 */
async function checkTotals({ payerId, payeeId, amountCents, actor, excludeId = null }) {
  const [payerDay, payerMonth, payeeMonth] = await Promise.all([
    personTotal('recipient_user_id', payerId, DAY_MS, excludeId),
    personTotal('recipient_user_id', payerId, 30 * DAY_MS, excludeId),
    personTotal('business_user_id', payeeId, 30 * DAY_MS, excludeId),
  ]);
  const payerOver = payerDay + amountCents > PAYER_DAY_CENTS ? 'day' : payerMonth + amountCents > PAYER_30_DAYS_CENTS ? 'month' : null;
  if (payerOver && actor === 'payer') {
    throw payerOver === 'day'
      ? fail(429, 'PAYER_DAY_LIMIT', "You've reached today's limit for paying people. Try again tomorrow.")
      : fail(429, 'PAYER_MONTH_LIMIT', "You've reached this month's limit for paying people ($10,000 in 30 days). Try again later.");
  }
  if (payerOver) {
    throw fail(429, 'PAYER_LIMIT', `${await nameOf(payerId)} can't pay people this much right now. Ask for less, or try again later.`);
  }
  if (payeeMonth + amountCents > PAYEE_30_DAYS_CENTS) {
    if (actor === 'payer') throw fail(429, 'PAYEE_LIMIT', `${await nameOf(payeeId)} can't take more payments from people right now.`);
    throw fail(429, 'PAYEE_LIMIT', "You've been paid the most a person can take from people in 30 days ($10,000). "
      + 'To take more, make a business page and send invoices from it.', { business_path: BUSINESS_PATH });
  }
}

/**
 * The totals, decided at the moment the money is taken (invoicePayments captures a person's row only after this). The
 * checks above read the rows and then start a payment: two steps, which can't hold a total exactly. Here the database
 * locks the payer and the receiver, adds up what is paid in the window and what is reserved for capture right now,
 * and reserves this row or refuses
 * (reserve_person_money_capture). Throws the refusal marked `captureRefused` (the caller lets the card hold go), or
 * 503 when it can't be checked: nothing is captured on a guess.
 */
async function reserveForCapture(row) {
  const { data, error } = await supabaseAdmin.rpc('reserve_person_money_capture', {
    p_invoice_id: row.id, p_payer_day_cents: PAYER_DAY_CENTS, p_payer_30_days_cents: PAYER_30_DAYS_CENTS,
    p_payee_30_days_cents: PAYEE_30_DAYS_CENTS,
  });
  if (error || !data) {
    logger.warn('moneyRequests.capture_reserve_failed', { invoiceId: row.id, error: error?.message });
    throw fail(503, 'UNAVAILABLE', "We couldn't check this right now. Please try again.");
  }
  if (data.ok) return true;
  const refuse = (status, code, message) => fail(status, code, message, { captureRefused: true });
  if (data.error === 'PAYER_DAY_LIMIT') {
    throw refuse(429, 'PAYER_DAY_LIMIT', "You've reached today's limit for paying people. Try again tomorrow. Your card was not charged.");
  }
  if (data.error === 'PAYER_MONTH_LIMIT') {
    throw refuse(429, 'PAYER_MONTH_LIMIT', "You've reached this month's limit for paying people ($10,000 in 30 days). Your card was not charged.");
  }
  if (data.error === 'PAYEE_LIMIT') {
    throw refuse(429, 'PAYEE_LIMIT', `${await nameOf(row.business_user_id)} can't take more payments from people right now. Your card was not charged.`);
  }
  if (data.error === 'closed') throw refuse(400, 'INVOICE_VOID', 'This payment request has been cancelled. Your card was not charged.');
  logger.warn('moneyRequests.capture_reserve_refused', { invoiceId: row.id, reason: data.error });
  throw fail(503, 'UNAVAILABLE', "We couldn't check this right now. Please try again.");
}

function rowFor({ payeeId, payerId, amountCents, whatFor, way, feeCents }) {
  return {
    business_user_id: payeeId,
    recipient_user_id: payerId,
    gig_id: null,
    line_items: [{ description: whatFor, amount_cents: amountCents, quantity: 1 }],
    subtotal_cents: amountCents,
    tax_cents: 0,
    tips_on: false,
    fee_cents: feeCents,
    fee_basis: 'own',
    total_cents: amountCents,
    currency: 'usd',
    status: 'sent',
    memo: null,
    way_in: way,
    started_by: null,
  };
}

/** The same request again: the same people, amount and words (typed again, a capital may differ). */
function sameRequest(row, { payeeId, payerId, amountCents, whatFor, way }) {
  return same(row.business_user_id, payeeId) && same(row.recipient_user_id, payerId) && row.way_in === way
    && Number(row.total_cents) === amountCents && same(row.line_items?.[0]?.description, whatFor);
}

async function readRow(id) {
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('*').eq('id', id).maybeSingle();
  if (error) throw fail(503, 'UNAVAILABLE', "We couldn't load this request. Please try again.");
  return data;
}

/** Inserts the row under its request id; answers { row, made } (made false when a concurrent retry won). */
async function insertOnce(id, row) {
  const { data, error } = await supabaseAdmin.from('BusinessInvoice')
    .upsert({ ...row, id }, { onConflict: 'id', ignoreDuplicates: true }).select().maybeSingle();
  if (error) {
    logger.error('moneyRequests.insert_failed', { error: error.message });
    throw fail(500, 'INSERT_FAILED', "We couldn't send this. Please try again.");
  }
  if (data) return { row: data, made: true };
  return { row: await readRow(id), made: false };
}

async function feeFor(payeeId, amountCents) {
  try {
    const priced = await require('../stripe/stripeService').priceSale({ businessUserId: payeeId, soldType: 'invoice', amountCents, basis: 'own' });
    return priced.platformFeeCents;
  } catch (err) {
    logger.warn('moneyRequests.fee_estimate_skipped', { error: err.message });
    return 0;
  }
}

/**
 * "Request money": `askerId` asks `payerId` for `amountCents` for `whatFor`. Answers { invoice, card, roomId, made }.
 * The card goes into their chat, the payer is notified and emailed, once.
 */
async function createRequest({ askerId, payerId, amountCents: rawAmount, whatFor: rawWhatFor, clientRequestId }) {
  const amountCents = checkedAmount(rawAmount);
  const whatFor = checkedWhatFor(rawWhatFor);
  const id = invoicePayments.uuidFrom(`person-request:v1:${String(askerId).toLowerCase()}:${String(clientRequestId).toLowerCase()}`);
  const wanted = { payeeId: askerId, payerId, amountCents, whatFor, way: 'person_request' };
  const earlier = await readRow(id);
  if (earlier) {
    if (!sameRequest(earlier, wanted)) throw fail(409, 'REQUEST_REUSED', 'This request was already sent with other details.');
    const written = await moneyCards.writeCard(earlier);
    return { invoice: earlier, roomId: written?.roomId || null, made: false };
  }
  await checkPair(askerId, payerId, { verb: 'ask' });
  const payerName = await nameOf(payerId);
  await checkRequestLimits(askerId, payerId, payerName);
  await checkTotals({ payerId, payeeId: askerId, amountCents, actor: 'asker' });
  if (!(await canReceive(askerId))) {
    throw fail(409, 'PAYOUTS_NOT_READY', 'Set up payouts first.', { setup_path: SETUP_PATH });
  }
  const { row, made } = await insertOnce(id, rowFor({ ...wanted, feeCents: await feeFor(askerId, amountCents) }));
  if (!row) throw fail(500, 'INSERT_FAILED', "We couldn't send this. Please try again.");
  if (!made && !sameRequest(row, wanted)) throw fail(409, 'REQUEST_REUSED', 'This request was already sent with other details.');
  const written = await moneyCards.writeCard(row);
  if (made) {
    const askerName = await nameOf(askerId, row.recipient_user_id);
    void notify(row.recipient_user_id, {
      type: 'money_request_received',
      title: `${askerName} asked you for ${shared.money(row.total_cents)}`,
      body: whatFor,
      link: `/app/invoice/${row.id}`,
      key: `money-request-received:${row.id}`,
      row,
    });
    void require('./moneyEmails').sendArrivalEmail(row, { senderName: askerName, whatFor });
  }
  return { invoice: row, roomId: written?.roomId || null, made };
}

/**
 * The Pay that request `id` makes again, or null: the payer's newest one neither paid nor closed yet, to the same person,
 * for the same amount and words. Its card may have been accepted with nobody able to say so yet, and the website or a
 * restarted app asks again under a new request id: a second payment beside it could charge the card twice. Once it is
 * paid or closed, paying the same again is a new payment. The row notes each request that went on with it (repeat_ids)
 * before Stripe is asked anything, so that request sent again ("try again in a moment") finds the same payment also
 * when it has gone through meanwhile.
 */
async function repeatedPay(id, wanted) {
  for (let tries = 0; tries < 5; tries += 1) {
    const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('*')
      .eq('recipient_user_id', wanted.payerId).eq('way_in', 'person_pay')
      .gte('created_at', new Date(Date.now() - REPEAT_MS).toISOString()).order('created_at', { ascending: false });
    if (error) break;
    const found = data.find((row) => row.repeat_ids?.includes(id));
    const unfinished = data.find((row) => UNPAID.includes(row.status) && sameRequest(row, wanted));
    if (found || !unfinished) return found || null;
    const earlier = unfinished.repeat_ids;
    const note = supabaseAdmin.from('BusinessInvoice').update({ repeat_ids: [...(earlier || []), id] }).eq('id', unfinished.id);
    const { data: noted, error: noteError } = await (earlier ? note.eq('repeat_ids', `{${earlier.join(',')}}`) : note.is('repeat_ids', null))
      .select().maybeSingle();
    if (noteError) break;
    if (noted) return noted;
    // Another request was noted on it at the same moment: look again, so neither is lost.
  }
  throw fail(503, 'UNAVAILABLE', "We couldn't check this right now. Please try again.");
}

/**
 * "Pay": `payerId` pays `payeeId` `amountCents` for `whatFor` at once. Answers the payment sheet (as paying an
 * invoice) and the row's id. A retry with the same client_request_id resumes the same payment, and so does the same Pay
 * under a new one while the first isn't finished (repeatedPay).
 */
async function startPay({ payerId, payeeId, amountCents: rawAmount, whatFor: rawWhatFor, clientRequestId, paymentMethodId = null }) {
  const amountCents = checkedAmount(rawAmount);
  const whatFor = checkedWhatFor(rawWhatFor);
  const id = invoicePayments.uuidFrom(`person-pay:v1:${String(payerId).toLowerCase()}:${String(clientRequestId).toLowerCase()}`);
  const wanted = { payeeId, payerId, amountCents, whatFor, way: 'person_pay' };
  let row = await readRow(id) || await repeatedPay(id, wanted);
  if (row && !sameRequest(row, wanted)) throw fail(409, 'REQUEST_REUSED', 'This payment was already started with other details.');
  if (row?.status === 'paid') throw fail(409, 'ALREADY_PAID', 'This has already been paid.');
  if (row?.status === 'void') throw fail(409, 'ALREADY_CLOSED', 'This payment was closed. Start a new one.');
  await checkPair(payerId, payeeId, { verb: 'pay' });
  if (!(await canReceive(payeeId))) throw fail(409, 'THEY_CANNOT_RECEIVE', `${await nameOf(payeeId)} can't take payments yet. Ask them to set up payouts in Pay & Wallet.`);
  await checkTotals({ payerId, payeeId, amountCents, actor: 'payer', excludeId: row?.id || null });
  if (!row) {
    const since = new Date(Date.now() - DAY_MS).toISOString();
    const started = await countRows(supabaseAdmin.from('BusinessInvoice').select('id', { count: 'exact', head: true })
      .eq('recipient_user_id', payerId).eq('way_in', 'person_pay').gte('created_at', since));
    if (started >= PAYS_PER_DAY) throw fail(429, 'DAILY_LIMIT', `You've started ${PAYS_PER_DAY} payments today. Try again tomorrow.`);
    ({ row } = await insertOnce(id, rowFor({ ...wanted, feeCents: await feeFor(payeeId, amountCents) })));
    if (!row || !sameRequest(row, wanted)) throw fail(409, 'REQUEST_REUSED', 'This payment was already started with other details.');
  }
  const sheet = await invoicePayments.startPayment(row, { id: payerId }, { tipCents: 0, paymentMethodId });
  return { invoice_id: row.id, ...sheet };
}

// ── After: decline, cancel, refund ───────────────────────────

/** Closes an unpaid request (declined by the payer, or cancelled by the asker). Answers the closed row. */
async function closeRequest({ invoiceId, userId, as }) {
  const row = /^[0-9a-f-]{36}$/i.test(String(invoiceId || '')) ? await readRow(invoiceId) : null;
  const mine = row && row.way_in === 'person_request'
    && (as === 'payer' ? same(row.recipient_user_id, userId) : same(row.business_user_id, userId));
  if (!mine) throw fail(404, 'NOT_FOUND', 'Request not found.');
  if (row.status === 'paid') throw fail(409, 'ALREADY_PAID', 'This has already been paid.');
  if (row.status === 'void') throw fail(409, 'ALREADY_CLOSED', 'This request was cancelled or declined.');
  // A payer may have approved the card a moment ago: Stripe says so first, and a payment that went through stands.
  if (row.payment_id) {
    const check = await invoicePayments.finalize(row.id, { source: 'void_check' });
    if (check.outcome === 'paid') throw fail(409, 'ALREADY_PAID', 'This has already been paid.');
    if (check.outcome === 'not_paid' && ['authorized', 'capture_pending'].includes(check.paymentStatus)) {
      throw fail(409, 'PAYMENT_IN_PROGRESS', 'A payment for this is going through right now. Try again in a moment.');
    }
  }
  const reason = as === 'payer' ? 'declined' : 'cancelled';
  const { data: rows, error } = await supabaseAdmin.from('BusinessInvoice')
    .update({ status: 'void', closed_reason: reason, checkout_hold_until: null })
    .eq('id', row.id).in('status', UNPAID).select();
  if (error) throw fail(503, 'UNAVAILABLE', "We couldn't change this request. Please try again.");
  const closed = rows?.[0];
  if (!closed) throw fail(409, 'ALREADY_CLOSED', 'This request just changed. Open it again.');
  // A payment the payer started is let go; a capture already in flight is refunded in full when it lands.
  if (row.payment_id) {
    invoicePayments.finalize(row.id, { paymentId: row.payment_id, source: 'void' })
      .catch((err) => logger.warn('moneyRequests.hold_not_released', { invoiceId: row.id, error: err.message }));
  }
  if (reason === 'declined') {
    const payerName = await nameOf(row.recipient_user_id, row.business_user_id);
    void notify(row.business_user_id, {
      type: 'money_request_declined',
      title: `${payerName} declined your request for ${shared.money(row.total_cents)}`,
      body: moneyCards.whatFor(row),
      key: `money-request-declined:${row.id}`,
      row,
    });
  }
  return closed;
}

/** The person who was paid gives it all back, until the payout. Answers the row as it is now. */
async function refundRequest({ invoiceId, userId, clientRequestId }) {
  const row = /^[0-9a-f-]{36}$/i.test(String(invoiceId || '')) ? await readRow(invoiceId) : null;
  if (!row || !moneyCards.isPersonRow(row) || !same(row.business_user_id, userId)) throw fail(404, 'NOT_FOUND', 'Request not found.');
  if (!row.payment_id || !row.paid_at) throw fail(409, 'NOT_PAID', "This hasn't been paid, so there is nothing to refund.");
  const requestId = invoicePayments.uuidFrom(`person-refund:v1:${row.payment_id}:${String(clientRequestId).toLowerCase()}`);
  const refunds = require('./paymentRefundService');
  let result;
  try {
    result = await refunds.create({
      paymentId: row.payment_id, amount: null, reason: 'requested_by_customer', description: 'Refunded by the person paid',
      actorId: userId, actorMode: 'policy', requestId, beforePayout: true,
    });
  } catch (err) {
    if (err.statusCode && err.statusCode < 500) {
      const map = {
        DISPUTED: [409, 'disputed', 'This payment was disputed, so a refund goes through Pantopus support.'],
        PAID_OUT: [409, 'refund_window_closed', 'This payment has already been paid out. Contact Pantopus support to refund it.'],
        REFUND_ACTIVE: [409, 'refund_in_progress', err.refundRequest?.waitsForPerson ? "A refund of this payment hasn't gone through, and Pantopus is looking at it." : 'A refund of this payment is still going through. Try again in a moment.'],
        PROVIDER_REFUND_PENDING: [409, 'refund_in_progress', 'A refund of this payment is still going through. Try again in a moment.'],
      };
      const [status, code, message] = map[err.code] || [err.statusCode, err.code || 'REFUND_REFUSED', err.message];
      throw fail(status, code, message);
    }
    throw fail(503, 'refund_pending', "The refund hasn't gone through yet. Try again in a moment; it won't be refunded twice.");
  }
  if (!result?.success) {
    if (['failed', 'canceled'].includes(result?.refundRequest?.status)) {
      throw fail(409, 'refund_failed', "Stripe couldn't make this refund. Nothing was refunded; contact Pantopus support.");
    }
    throw fail(503, 'refund_pending', "The refund hasn't gone through yet. Try again in a moment; it won't be refunded twice.");
  }
  const { data: payment } = await supabaseAdmin.from('Payment').select('refunded_amount').eq('id', row.payment_id).maybeSingle();
  await supabaseAdmin.from('BusinessInvoice').update({ refunded_cents: Math.min(Number(payment?.refunded_amount || row.total_cents), row.total_cents) })
    .eq('id', row.id).eq('payment_id', row.payment_id);
  void tellRefunded(row.id);
  return readRow(row.id);
}

/**
 * The payer hears that all of it came back, once by its key: from refundRequest, and wherever a refund is recorded (one
 * Stripe settled later: refunds.tellPayer). Never throws. Answers false when it wasn't said (not saved as paid yet, or
 * the notice failed).
 */
async function tellRefunded(invoiceId) {
  try {
    const row = await readRow(invoiceId);
    if (!row?.paid_at) return false;
    const payeeName = await nameOf(row.business_user_id, row.recipient_user_id);
    return await notify(row.recipient_user_id, {
      type: 'money_request_refunded',
      title: `${payeeName} refunded ${shared.money(row.total_cents)}`,
      body: 'Your bank can take a few days to show it.',
      link: `/app/invoice/${row.id}`,
      key: `money-request-refunded:${row.id}`,
      row,
    });
  } catch (err) {
    logger.warn('moneyRequests.refund_notice_skipped', { invoiceId, error: err.message });
    return false;
  }
}

// ── Notices ──────────────────────────────────────────────────

/**
 * The chat the card is in, for a notice's link. Read among the messages of whoever the card was written as (the
 * asker, or the payer of a Pay), which the messages' own index finds; a search by the card's fields alone read every
 * chat message there is.
 */
async function cardRoom(row) {
  const senderId = row.way_in === 'person_pay' ? row.recipient_user_id : row.business_user_id;
  if (!senderId) return null;
  const { data } = await supabaseAdmin.from('ChatMessage').select('room_id').eq('user_id', senderId).eq('type', 'system')
    .eq('metadata->>kind', moneyCards.CARD_KIND).eq('metadata->>invoice_id', row.id).limit(1).maybeSingle();
  return data?.room_id || null;
}

/** Sends one notice. Never throws: answers whether it was saved (or had been already). */
async function notify(userId, { type, title, body, link = null, key, row, roomId: knownRoomId = null }) {
  try {
    const roomId = link ? null : (knownRoomId || await cardRoom(row));
    await require('./notificationService').createNotification({
      userId,
      type,
      title,
      body,
      link: link || (roomId ? `/chat/${roomId}` : '/app/wallet'),
      metadata: { invoice_id: row.id, amount_cents: row.total_cents, ...(roomId ? { room_id: roomId } : {}) },
      context: 'personal',
      idempotencyKey: key,
      orThrow: true,
    });
    return true;
  } catch (err) {
    logger.warn('moneyRequests.notice_skipped', { type, invoiceId: row?.id, error: err.message });
    return false;
  }
}

/** Whom a request was for is gone (businessMoney/leavingBills): whoever asked hears once, in the words given. */
const tellUnpayable = (row, { title, body }) => notify(row.business_user_id, {
  type: 'money_request_unpayable', title, body, key: `money-request-unpayable:${row.id}`, row,
});

/**
 * A person's request or Pay was just paid (invoicePayments.afterPaid, once): a Pay's card goes into the chat now, and
 * the person paid hears of it. Never throws. Answers false when the card could not be written (a Pay's card is its
 * only record, so the caller tries again later); writing it again finds the first, and the notice is sent once.
 */
async function afterPersonPaid(row, payment) {
  try {
    const written = await moneyCards.writeCard(row);
    const payerName = await nameOf(row.recipient_user_id, row.business_user_id);
    await notify(row.business_user_id, {
      type: 'money_request_paid',
      title: `${payerName} paid ${shared.money(payment.amount_total)}`,
      body: `${moneyCards.whatFor(row)}. Reaches your wallet 48 hours after payment.`,
      key: `money-request-paid:${row.id}`,
      row,
      roomId: written?.roomId || null,
    });
    return Boolean(written);
  } catch (err) {
    logger.warn('moneyRequests.after_paid_skipped', { invoiceId: row?.id, error: err.message });
    return false;
  }
}

/** The quote the sender of a request sees: what they pay, what Pantopus keeps (2%), the card fee, what you get. */
async function requestQuote(askerId, rawAmount) {
  const amountCents = checkedAmount(rawAmount);
  const quote = await require('./businessMoney/senderQuote').senderQuote({ payeeUserId: askerId, amountCents, basis: 'own', person: true });
  const ready = await canReceive(askerId);
  return { ...quote, payouts_ready: ready, payouts_text: ready ? null : 'Set up payouts first.' };
}

/** "I'm 18 or older": the same confirmation as Pulse and Moments. */
async function confirmAdult(userId) {
  const result = await require('./adultAttestation').confirmAdult(userId);
  if (!result.found) throw fail(404, 'NOT_FOUND', 'Account not found.');
  if (result.ineligible) throw fail(403, 'AGE_NOT_ELIGIBLE', 'Money between people is for people 18 or older.');
  return { adult_confirmed: true };
}

/**
 * Checks a payer may pay a person's request now (invoicePayments.startPayment): still allowed (no block since), an
 * adult, and the person can still take payments. Throws the refusal.
 */
async function checkPayable(row, payerId) {
  await checkPair(payerId, row.business_user_id, { verb: 'pay' });
  if (!(await canReceive(row.business_user_id))) {
    throw fail(409, 'THEY_CANNOT_RECEIVE', `${await nameOf(row.business_user_id)} can't take payments yet.`);
  }
  await checkTotals({ payerId, payeeId: row.business_user_id, amountCents: Number(row.total_cents), actor: 'payer', excludeId: row.id });
}

module.exports = {
  LIMITS, SETUP_PATH, eligibility, createRequest, startPay, closeRequest, refundRequest, tellRefunded, afterPersonPaid, requestQuote,
  confirmAdult, checkPayable, checkPair, nameOf, reserveForCapture, tellUnpayable,
};
