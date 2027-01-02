'use strict';

/**
 * "This was already my customer": a business says that a sale was charged as one that Pantopus brought, and a person at Pantopus answers with yes or no.
 *
 *  - The question is a row of GigIncident with the type 'fee_case', one for each payment (subject payment:<id>). After a no it can be asked once more, in
 *    new words; after a yes never again. The database decides who was first (fee_case_ask, fee_case_decide; migration 20261231130739).
 *  - The button is there only where the sale would have cost the business less as one to its own customer, Pantopus's fee and the card's together. No rate
 *    is changed: the percent for its own customers is what stripeService.saleRate says, with the rate it had and its founding year as on the day of the sale.
 *  - A yes moves the money once (feeCorrection.js), and the customer's next sales are its own. Sales that are agreed already keep their fee.
 *  - The business reads the answer and its reason. What Pantopus knows about how the two met is for staff alone, and only about this business. The customer
 *    hears nothing, and their name goes to nobody who doesn't have it already.
 */

const { DateTime } = require('luxon');
const db = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const shared = require('./shared');
const refunds = require('./refunds');
const fees = require('./feeCorrection');

const TYPE = 'fee_case';
const TERMS_VERSION = 'own-customer-2026-12-31';
const ZONE = 'America/Los_Angeles';
const WAYS = { bought_before: 'They bought from us before', customer_list: 'They were on our customer list', own_link: 'They came by our own link or code', other: 'Something else' };
const SOLD = { invoice: 'An invoice', booking: 'A booking', package: 'A package', plan_spot: 'A spot in a plan', catalog_order: 'A shop order', gift_card: 'A gift card' };
/** How long an answered one stays on the staff's list. */
const ANSWERED_SHOWN_DAYS = 14;
const MOST = 200;
const SUBJECT = /^fee:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

const fail = (statusCode, code, message, more = {}) => Object.assign(new Error(message), { statusCode, code, ...more });
const unavailable = (what, error) => { logger.error(`feeCases.${what}`, { error: error?.message }); return fail(503, 'UNAVAILABLE', 'This couldn’t be read or saved. Please try again.'); };
const rows = async (query, what) => { const { data, error } = await query; if (error) throw unavailable(what, error); return data || []; };
const same = (a, b) => Boolean(a) && Boolean(b) && String(a).toLowerCase() === String(b).toLowerCase();
const parsed = (text) => { try { return JSON.parse(text) || {}; } catch { return {}; } };
const staff = () => require('../crewDay/caseFile').staff();
const timeWords = (at) => require('../gigConfirm').timeWords(at);
const quietly = (work, caseId) => work.catch((err) => logger.warn('feeCases.not_told', { caseId, error: err.message }));
const paymentIdOf = (subject) => SUBJECT.exec(String(subject || ''))?.[1]?.toLowerCase() || null;

/** "FC-1F2E-3D4C" */
const numberOf = (row) => `FC-${String(row.id).slice(0, 8).toUpperCase().replace(/^(.{4})/, '$1-')}`;
/** Two working days: 5 PM in Washington on the second one. */
function dueAt(now = new Date()) {
  const { nextBusinessDayFivePm } = require('../crewDay/problems');
  return nextBusinessDayFivePm(ZONE, new Date(nextBusinessDayFivePm(ZONE, now)));
}

// Why there is nothing to ask, or nothing to decide, as the database names it.
const WHY = {
  NOT_FOUND: [404, 'Payment not found'],
  WORDS: [400, 'Tell us in 5 to 500 letters, and pick how they came to you.'],
  TOO_LATE: [409, 'A fee can be questioned for 90 days after the payment. That time is over.'],
  ANSWERED: [409, 'This was answered already.'],
  ASKED_TWICE: [409, 'Pantopus looked at this twice. The answer stands.'],
  SAME_WORDS: [409, 'We answered these words already. Tell us something new.'],
  CHANGED: [409, 'This has changed. Look at it again.'],
  TAKEN: [409, 'Somebody else has this one.'],
  CORRECTED: [409, 'This fee was corrected already.'],
  NOT_A_SALE: [409, 'The fee of this payment can’t be questioned here.'],
  OWN_ALREADY: [409, 'This already has the fee for your own customer.'],
  REFUNDED: [409, 'This was refunded in full, so there is no fee left.'],
  DISPUTED: [409, 'The customer’s bank is looking at this payment. Try again once that is over.'],
  NOT_LOWER: [409, 'As a sale to your own customer this would not have cost less.'],
  CARD_FEE_NOT_KNOWN: [409, 'The card company hasn’t said what the card cost. Try again later.'],
  NOT_CLEAR: [409, 'The amounts of this payment don’t add up, so it can’t be corrected here. Nothing was changed.'],
  BUSY: [409, 'A refund or a payout of this payment is going through right now. Try again in a few minutes.'],
};
const refusal = (code) => (WHY[code] ? fail(WHY[code][0], code, WHY[code][1]) : fail(503, 'UNAVAILABLE', 'This couldn’t be read or saved. Please try again.'));

async function call(name, args) {
  const { data, error } = await db.rpc(name, args);
  if (['55P03', '40P01'].includes(error?.code)) throw refusal('BUSY');
  if (error || !data) throw unavailable(name, error);
  return data;
}

// ── What it would have cost ────────────────────────────────────

/** Whether the business was in its founding year when it took this payment. A badge given later is none for an earlier sale. */
function wasFounding(profile, at) {
  if (!profile?.founding_badge) return false;
  const ends = profile.founding_benefit_expires_at ? DateTime.fromISO(String(profile.founding_benefit_expires_at).replace(' ', 'T'), { zone: 'utc' }) : null;
  return !ends || (Date.parse(at) < ends.toMillis() && Date.parse(at) >= ends.minus({ months: 12 }).toMillis());
}
/** What the business paid on its own customers when it took this payment, in percent. */
async function ownPct(payment) {
  const { data, error } = await db.from('BusinessProfile').select('founding_badge, founding_benefit_expires_at').eq('business_user_id', refunds.businessOf(payment)).maybeSingle();
  if (error) throw unavailable('profile', error);
  const { feePct } = require('../../stripe/stripeService').saleRate({ soldType: payment.sold_type, basis: 'own', businessRate: Number(payment.fee_pct), founding: wasFounding(data, payment.created_at || payment.captured_at) });
  return feePct;
}
/** What the card cost, as far as we know without asking anybody. */
const cardGuess = (p) => Math.round(Number(p.metadata?.card_fee_cents ?? p.amount_processing_fee ?? require('../../stripe/stripeService').estimateCardFeeCents(p.amount_total)));
/** What the card company took, from the charge itself. An account whose charges carry no fee has the standard rate, as in settleCardFeeShare. */
async function cardFee(p) {
  if (p.metadata?.card_fee_reported_at) return { cents: Number(p.metadata.card_fee_cents), source: p.metadata.card_fee_source || 'reported' };
  if (!p.stripe_charge_id) return { cents: null, source: null };
  const charge = await require('../../stripe/getStripeClient').getStripeClient().charges.retrieve(p.stripe_charge_id, { expand: ['balance_transaction'] });
  const fee = charge?.balance_transaction?.fee;
  if (charge?.id !== p.stripe_charge_id || !Number.isSafeInteger(fee) || fee < 0) return { cents: null, source: null };
  return fee > 0 ? { cents: fee, source: 'reported' } : { cents: require('../../stripe/stripeService').estimateCardFeeCents(p.amount_total), source: 'standard_rate' };
}
const worthAsking = (p) => !p.gig_id && SOLD[p.sold_type] !== undefined && p.fee_pct !== null && p.fee_pct !== undefined && (p.fee_basis === 'pantopus' || Boolean(fees.correctionOf(p)));
const look = async (p) => call('fee_case_look', { p_payment_id: p.id, p_own_pct: await ownPct(p), p_card_fee_cents: cardGuess(p) });

// ── For the business ───────────────────────────────────────────

/** Its question as its own people read it, or null when it asked nothing. */
function viewOf(row) {
  if (!row) return null;
  const said = parsed(row.description);
  const { answer = null } = parsed(row.resolution);
  const open = row.status === 'open';
  const late = open && Date.parse(row.due_at) <= Date.now();
  return {
    number: numberOf(row), state: open ? 'open' : answer?.yes ? 'yes' : 'no', asked_at: said.asked_at, way: said.way, way_text: WAYS[said.way] || WAYS.other, reason: said.reason, due_at: open ? row.due_at : null, late,
    text: !open ? (answer?.yes ? `Yes, this was your customer. ${shared.money(answer.cents)} of the fee is yours again.` : 'We looked at it, and the fee stays as it is.')
      : late ? 'Our answer is late. Pantopus support is still looking at it.' : `Pantopus support looks at it and answers by ${timeWords(row.due_at)}.`,
    answer: !open && answer ? { yes: answer.yes, note: answer.note, at: answer.at } : null,
    // What was asked and answered before this one.
    before: open && said.before?.answer ? { reason: said.before.reason, note: said.before.answer.note } : null,
  };
}

/**
 * What stands under the fee on the payment's page, for somebody who may see and manage the business's money: { can_ask, again, cents, cents_text, ways, question }, or null when
 * there is nothing to ask and nothing was asked.
 */
async function forBusiness(payment) {
  if (!worthAsking(payment)) return null;
  const { terms, in_time: inTime, case: row } = await look(payment);
  const question = viewOf(row);
  const again = question?.state === 'no';
  const can = inTime && !terms.error && (!row || (again && parsed(row.description).round < 2));
  if (!can && !question) return null;
  return { can_ask: can, again: can && again, cents: can ? terms.cents : null, cents_text: can ? shared.money(terms.cents) : null,
    ways: can ? Object.entries(WAYS).map(([key, text]) => ({ key, text })) : [], question };
}

/** The question, once: the same press twice reads the first. */
async function ask({ payment, businessId, userId, reason, way }) {
  if (!worthAsking(payment)) throw refusal(payment.fee_basis === 'own' ? 'OWN_ALREADY' : 'NOT_A_SALE');
  const made = await call('fee_case_ask', { p_payment_id: payment.id, p_business_user_id: businessId, p_user_id: userId, p_reason: reason, p_way: way, p_due_at: dueAt(), p_own_pct: await ownPct(payment), p_card_fee_cents: cardGuess(payment) });
  if (made.error) throw refusal(made.error);
  if (made.first) {
    const { round } = parsed(made.case.description);
    await quietly(tellStaff(made.case, payment.id, round), made.case.id);
  }
  return { case: made.case, first: made.first };
}

/** No name, no business and no reason in a notice: those are on the page. */
async function tellStaff(row, paymentId, round) {
  const { createNotification } = require('../notificationService');
  for (const one of await staff()) {
    await createNotification({ userId: one.id, type: 'gig_ending', icon: '⚠️', link: `/app/admin/handovers?money=fee:${paymentId}`, title: `A question about a fee ${numberOf(row)}`,
      body: `A business says that a customer was its own already. Answer by ${timeWords(row.due_at)}.`, metadata: {}, idempotencyKey: `fee-case:${row.id}:${round}:new:${one.id}` });
  }
}
/** Whoever asked, as long as they may still see the business's money. */
async function tellAnswer(row, businessId) {
  const said = parsed(row.description);
  const { answer } = parsed(row.resolution);
  const access = await require('../businessActing').actingForBusiness({ businessUserId: businessId, actorUserId: said.asked_by, permission: 'finance.view' });
  if (!access.ok) return;
  await require('../notificationService').createNotification({ userId: said.asked_by, type: 'invoice_paid', icon: 'ℹ️', link: `/app/businesses/${businessId}/dashboard?tab=money`,
    title: answer.yes ? `Fee corrected: ${shared.money(answer.cents)}` : 'The fee stays as it is', body: `Your question ${numberOf(row)} is answered. Pantopus support says: “${answer.note}”`,
    metadata: { business_id: businessId }, context: 'personal', idempotencyKey: `fee-case:${row.id}:${said.round}:answer:${said.asked_by}` });
}

// ── For staff ──────────────────────────────────────────────────

const day = (at) => (at ? DateTime.fromJSDate(new Date(at)).setZone(ZONE).toFormat('LLL d, yyyy') : null);
const readPayment = async (id) => (await rows(db.from('Payment').select('*').eq('id', id), 'payment'))[0] || null;
const caseOf = async (paymentId) => (await rows(db.from('GigIncident').select('*').eq('type', TYPE).eq('subject', `payment:${paymentId}`), 'case'))[0] || null;

/** What Pantopus knows about how these two met: lines of words, of this business alone. */
async function evidenceOf(p) {
  const { WAY_WORDS } = require('./customers');
  const ours = (key) => String(WAY_WORDS[key] || key || 'not recorded').replace(/^your /, 'the business’s ');
  const business = refunds.businessOf(p);
  const meta = p.metadata || {};
  const out = [];
  const invoice = meta.invoice_id ? (await rows(db.from('BusinessInvoice').select('way_in, created_at').eq('id', meta.invoice_id), 'invoice'))[0] : null;
  const order = meta.order_id && p.sold_type === 'catalog_order' ? (await rows(db.from('BusinessOrder').select('way_in, created_at').eq('id', meta.order_id), 'order'))[0] : null;
  const way = order?.way_in || meta.way_in || invoice?.way_in;
  out.push({ key: 'sale', text: `This sale: ${way ? `by ${ours(way)}` : 'the way in isn’t recorded'}.` });
  if (!p.payer_id) return [...out, { key: 'guest', text: 'They paid without an account, so nothing else is on record about them.' }];
  const before = (query, column) => query.lt(column, p.created_at);
  const [met, paid, orders, sent, cards, follows] = await Promise.all([
    rows(db.from('BusinessCustomer').select('first_met_at, first_feature, first_way_in, first_basis, brought_by_user_id, introduction_payment_id').eq('business_user_id', business).eq('user_id', p.payer_id), 'customer'),
    // (A payment for it that went to its owner's wallet counts too.)
    rows(before(db.from('Payment').select('id, captured_at, amount_total, refunded_amount, sold_type, fee_basis').eq('payer_id', p.payer_id).is('gig_id', null).neq('id', p.id).not('captured_at', 'is', null)
      .or(`payee_id.eq.${business},metadata->>business_user_id.eq.${business}`), 'captured_at').order('captured_at').limit(MOST), 'earlier'),
    rows(before(db.from('BusinessOrder').select('id, created_at').eq('business_user_id', business).eq('customer_user_id', p.payer_id).is('payment_id', null).eq('status', 'completed'), 'created_at').order('created_at').limit(MOST), 'orders'),
    rows(before(db.from('BusinessInvoice').select('id, created_at').eq('business_user_id', business).eq('recipient_user_id', p.payer_id).eq('started_by', 'business'), 'created_at').order('created_at').limit(MOST), 'invoices'),
    rows(before(db.from('CustomerLoyaltyCard').select('created_at').eq('business_user_id', business).eq('user_id', p.payer_id), 'created_at').order('created_at').limit(1), 'card'),
    rows(before(db.from('BusinessFollow').select('created_at').eq('business_user_id', business).eq('user_id', p.payer_id), 'created_at').limit(1), 'follow'),
  ]);
  const [first] = met;
  if (!first) out.push({ key: 'met', text: 'The business has no record of this customer.' });
  else {
    out.push({ key: 'met', text: `They first met on ${day(first.first_met_at)}, by ${ours(first.first_way_in)}. It is recorded as ${first.first_basis === 'own' ? 'the business’s own customer' : 'one that Pantopus brought'}.` });
    if (same(first.introduction_payment_id, p.id)) out.push({ key: 'introduction', text: 'This sale is the one that Pantopus counted as the introduction.' });
    if (['own_invite', 'own_link', 'booking_link', 'package_link', 'pay_link', 'invoice', 'counter_qr'].includes(first.first_way_in)) out.push({ key: 'invited', text: 'The business itself brought or invited them.' });
  }
  const kept = paid.filter((one) => (one.refunded_amount || 0) < one.amount_total);
  out.push({ key: 'earlier', text: kept.length ? `They paid this business ${kept.length === 1 ? 'once' : `${kept.length} times`} before this, first on ${day(kept[0].captured_at)}.` : 'They never paid this business through Pantopus before this.' });
  if (orders.length) out.push({ key: 'orders', text: `They picked up ${orders.length === 1 ? 'an order' : `${orders.length} orders`} paid at the counter before this, first on ${day(orders[0].created_at)}.` });
  if (sent.length) out.push({ key: 'invoices', text: `The business sent them ${sent.length === 1 ? 'an invoice' : `${sent.length} invoices`} before this, first on ${day(sent[0].created_at)}.` });
  if (cards.length) out.push({ key: 'card', text: `They have had the business’s punch card since ${day(cards[0].created_at)}.` });
  if (follows.length) out.push({ key: 'follow', text: `They have followed the business since ${day(follows[0].created_at)}.` });
  return out;
}

/** The questions for staff: every open one, the one that is due first on top, and what was answered lately. `find`: one of them. */
async function list({ adminId, find = null }) {
  const only = find ? paymentIdOf(find) : null;
  if (find && !only) throw fail(404, 'NOT_FOUND', 'This could not be found.');
  const all = () => db.from('GigIncident').select('*').eq('type', TYPE);
  const found = only ? await rows(all().eq('subject', `payment:${only}`), 'list') : (await Promise.all([
    rows(all().eq('status', 'open').order('due_at').limit(MOST), 'list'),
    rows(all().eq('status', 'resolved').gte('resolved_at', DateTime.now().minus({ days: ANSWERED_SHOWN_DAYS }).toISO()).order('resolved_at', { ascending: false }).limit(50), 'list'),
  ])).flat();
  if (!found.length) return [];
  const payments = new Map((await shared.readByIds(found.map((row) => row.subject.slice(8)), (ids) => db.from('Payment').select('*').in('id', ids))).map((p) => [p.id, p]));
  const people = new Map((await shared.readByIds([...new Set([...payments.values()].flatMap((p) => [p.payer_id, refunds.businessOf(p)]).filter(Boolean))], (ids) => db.from('User').select('id, name, username').in('id', ids))).map((person) => [person.id, person.name || person.username || 'No name']));
  const team = await staff();
  const member = (id) => team.find((one) => same(one.id, id))?.name || 'Former staff';
  return Promise.all(found.filter((row) => payments.has(row.subject.slice(8))).map(async (row) => {
    const p = payments.get(row.subject.slice(8));
    const said = parsed(row.description);
    const { answer = null } = parsed(row.resolution);
    const open = row.status === 'open';
    const [{ terms }, evidence] = open ? await Promise.all([look(p), evidenceOf(p)]) : [{ terms: null }, []];
    const mine = same(row.owner_user_id, adminId);
    return {
      subject: `fee:${p.id}`, number: numberOf(row), round: said.round, state: open ? 'open' : 'answered', payment_id: p.id, sold: SOLD[p.sold_type] || 'A sale', on: day(p.captured_at), business: people.get(refunds.businessOf(p)) || null,
      customer: p.payer_id ? people.get(p.payer_id) || null : 'A guest', paid_text: shared.money(p.amount_total), refunded_text: p.refunded_amount ? shared.money(p.refunded_amount) : null,
      // The sum at stake, or why there is none right now.
      stake: !open ? null : terms.error ? { cents: 0, text: null, why: WHY[terms.error]?.[1] || null }
        : { cents: terms.cents, text: shared.money(terms.cents), paid: terms.paid, why: null, was: `${Number(terms.from.fee_pct)}% and ${shared.money(terms.from.card_fee_cents)} for the card`, own: `${Number(terms.to.fee_pct)}% and ${shared.money(terms.to.card_fee_cents)} for the card` },
      way_text: WAYS[said.way] || WAYS.other, reason: said.reason, asked_at: said.asked_at, due_at: open ? row.due_at : null, due_text: open ? timeWords(row.due_at) : null, late: open && Date.parse(row.due_at) <= Date.now(),
      before: said.before ? { reason: said.before.reason, note: said.before.answer?.note || null } : null, evidence,
      owner: row.owner_user_id ? { id: row.owner_user_id, name: member(row.owner_user_id), you: mine } : null,
      answer: answer && !open ? { yes: answer.yes, note: answer.note, by: member(answer.by), at: answer.at, cents_text: answer.cents ? shared.money(answer.cents) : null } : null,
      can: !open ? [] : [...(mine ? [] : ['take']), ...(!row.owner_user_id || mine ? ['decide'] : [])],
    };
  }));
}
async function oneOf(subject, adminId) {
  const [item] = await list({ adminId, find: subject });
  if (!item) throw fail(404, 'NOT_FOUND', 'This could not be found.');
  return item;
}

/** Nobody has it, or `from` does and hands it over by word of mouth: what the page showed. Two who press at once: one has it, the other reads who. */
async function take({ subject, adminId, from = null }) {
  const row = paymentIdOf(subject) ? await caseOf(paymentIdOf(subject)) : null;
  if (!row) throw fail(404, 'NOT_FOUND', 'This could not be found.');
  if (row.status !== 'open') throw refusal('ANSWERED');
  if (same(row.owner_user_id, adminId)) return row;
  if (row.owner_user_id && !same(row.owner_user_id, from)) throw refusal('TAKEN');
  const log = [...(parsed(row.resolution).log || []), { did: 'taken', by: adminId, at: new Date().toISOString() }];
  const write = db.from('GigIncident').update({ owner_user_id: adminId, resolution: JSON.stringify({ ...parsed(row.resolution), log }) }).eq('id', row.id).eq('status', 'open').eq('description', row.description);
  const [given] = await rows((row.owner_user_id ? write.eq('owner_user_id', row.owner_user_id) : write.is('owner_user_id', null)).select('*'), 'take');
  if (given) return given;
  const now = await caseOf(paymentIdOf(subject));
  if (now?.status === 'open' && same(now.owner_user_id, adminId)) return now; // the same press twice
  throw refusal(now?.status === 'open' ? 'TAKEN' : 'ANSWERED');
}

/** A yes or a no with its reason, which the business reads. `round`: which of its questions the page showed. A yes corrects the fee; the database does it once. */
async function decide({ subject, adminId, round, yes, note }) {
  const paymentId = paymentIdOf(subject);
  let p = paymentId ? await readPayment(paymentId) : null;
  if (!p) throw fail(404, 'NOT_FOUND', 'This could not be found.');
  const say = String(note || '').trim();
  if (typeof yes !== 'boolean' || !Number.isInteger(round) || say.length < 5 || say.length > 500) throw fail(400, 'WORDS', 'Write the reason in 5 to 500 letters. The business reads it.');
  const business = refunds.businessOf(p);
  if (await shared.isBusinessInsider(business, adminId)) throw fail(403, 'OWN_BUSINESS', 'You are on this business’s team. Somebody else has to answer.');
  let card = { cents: null, source: null };
  if (yes) {
    try {
      // Both are what the payout job does before it pays: the card's real fee, and the share for what is left after a refund.
      if (!p.transfer_completed_at && !p.metadata?.card_fee_reported_at) await require('../../stripe/stripeService').settleCardFeeShare(p.id);
      if (!p.transfer_completed_at && p.payment_status === 'refunded_partial') await refunds.repriceAfterPartialRefund(p.id);
      p = await readPayment(p.id);
      card = await cardFee(p);
    } catch (err) {
      logger.warn('feeCases.card_fee_unknown', { paymentId: p.id, error: err.message });
      throw refusal('CARD_FEE_NOT_KNOWN');
    }
  }
  const done = await call('fee_case_decide', { p_payment_id: p.id, p_admin_id: adminId, p_round: round, p_yes: yes, p_note: say, p_own_pct: yes ? await ownPct(p) : null, p_card_fee_cents: card.cents, p_card_fee_source: card.source, p_terms_version: TERMS_VERSION });
  if (done.error) {
    const { answer } = parsed(done.case?.resolution);
    // The same press twice.
    if (done.error === 'ANSWERED' && same(answer?.by, adminId) && answer.yes === yes && answer.note === say) return done.case;
    throw refusal(done.error);
  }
  // What it owes of an earlier refund comes out of this first, as out of any income.
  if (done.correction?.paid === 'wallet') await quietly(require('../walletService').collectDebts(done.payee_id), done.case.id);
  await quietly(tellAnswer(done.case, business), done.case.id);
  return done.case;
}

module.exports = { WAYS, TYPE, paymentIdOf, numberOf, dueAt, wasFounding, ownPct, forBusiness, ask, list, oneOf, take, decide };
