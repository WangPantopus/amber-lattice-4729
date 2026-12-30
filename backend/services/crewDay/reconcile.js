'use strict';

/**
 * Whether the money of Crew Days is where it was agreed to be, to the cent (docs/product/crew-day/README.md). Rules only: it is handed the
 * records and answers what doesn't agree. It reads nothing, writes nothing, and nothing here moves or holds money. ./moneyCheck.js reads.
 *
 * Every difference is one of three, and a charge that can't be compared at all stands beside them:
 *  - `waits`: a bank, a transfer or a job of ours has still to come. `late` when that takes longer than usual, and nothing more: what is
 *    only late is never taken for money that is missing.
 *  - `known`: it stays, and the reason is on record: a lost dispute, money its crew owes, a card's fee that was an estimate.
 *  - `unexplained`: everything else, from one cent on.
 *  - `uncompared`: one side of the comparison isn't there or can't be read, most of all our own. It counts like one that nobody can explain, whole.
 *
 * Three rules for what a crew gets, by what the payment itself says of the sales tax:
 *  - `pantopus` collects: the tax is on what the home pays in the end and is withheld, the commission is on that price before tax, and the card's fee stays
 *    the first charge's.
 *  - `crew` collects, and the payment says so: the same, but the tax is part of what the crew gets.
 *  - it says nothing, as every payment of before: as it was agreed until now. The tax stays whole and the card's fee shrinks with what was paid
 *    (businessMoney/refunds.repricedShare and the database's settle_payment_refund_wallet).
 * They are written here a second time on purpose: a check that asks the code it checks finds nothing. From the day on that the founder saw the tax proven
 * (`tax_from`), whoever says yes to a price is charged by a payment that says who collects: one that says nothing can't be compared.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** What our own side has time for before it counts as missing: a message of the bank, the jobs of every hour. */
const GRACE = 2 * HOUR;
/** How long each usually takes at most. */
const USUAL = { job: GRACE, card_fee: 3 * DAY, refund: 10 * DAY, transfer: 3 * DAY, withdrawal: DAY, payout: 2 * DAY, no_payout: 7 * DAY };
const OPEN = ['pending', 'requires_action'];
const WON = ['won', 'warning_closed', 'prevented', 'charge_refunded'];

const at = (value) => { const ms = Date.parse(value); return Number.isFinite(ms) ? ms : null; };
const sum = (list, of) => list.reduce((total, one) => total + (Number(of(one)) || 0), 0);
const percent = (cents, pct) => Math.floor((cents * Math.round(Number(pct) * 100)) / 10000);
const estimate = (cents) => Math.round((cents * 29) / 1000) + 30;
const m = (cents) => `${cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toFixed(2)}`;
const newest = (...values) => { const known = values.flat().map(at).filter((ms) => ms !== null); return known.length ? new Date(Math.max(...known)).toISOString() : null; };
/** Where a payout stands. One that was refused or called off is in the crew's account again, also after it had arrived. */
const STANDS = { on_its_way: 'is on its way', paid: 'arrived', failed: 'came back' };
const standingOf = (status) => (status === 'paid' ? 'paid' : ['failed', 'canceled'].includes(status) ? 'failed' : 'on_its_way');
/** Where a dispute stands: open, won or lost. */
const outcome = (status) => (status === 'lost' ? 'lost' : WON.includes(status) ? 'won' : 'open');

/** The price before tax and the tax inside `left`, exactly as the tax was worked out at the agreed rate. Null where no price gives that sum. */
function splitTax(left, { base, tax, rate_bp: rate }) {
  if (!tax || !left) return { base: left, tax: 0 };
  // Nothing went back: as it was agreed.
  if (left === base + tax) return { base, tax };
  const near = Math.round((left * base) / (base + tax));
  const exact = rate ? [near, near - 1, near + 1].find((one) => one + Math.floor((one * rate + 5000) / 10000) === left) : undefined;
  return exact === undefined ? null : { base: exact, tax: left - exact };
}

/**
 * When the home said yes to what this payment is for, in milliseconds. Extra work is a yes of its own: a payment of its own counts from there, and so does the
 * visit's own payment once such work is in it. `approvals`: every extra it approved, [{ id, at }]; the visit itself keeps the newest alone. A price that went down
 * later is no new yes. Without one on record the day of the payment decides.
 */
function saidYes({ payment, booking, approvals = [] }) {
  const { extra } = booking || {};
  const yes = new Map(extra?.status === 'approved' && at(extra.answered_at) !== null ? [[extra.id, at(extra.answered_at)]] : []);
  for (const one of approvals) yes.set(one.id, Math.max(yes.get(one.id) ?? 0, at(one.at) ?? 0));
  const holds = extra?.holds || [];
  const own = holds.find((h) => h.invoice_id && h.invoice_id === payment.metadata?.invoice_id);
  if (own) return yes.get(own.id) ?? at(payment.created_at) ?? at(payment.captured_at);
  // What has no hold of its own is in this payment.
  const inside = [...yes].filter(([id]) => !holds.some((h) => h.id === id)).map(([, when]) => when);
  return Math.max(at(booking?.quote_accepted_at) ?? at(payment.captured_at) ?? 0, ...inside) || null;
}

/** What was agreed for one charge: { total, base, tax, collector (null when the payment says nothing), pct, card, card_by, tip }. */
function termsOf({ payment, invoice }) {
  const meta = payment.metadata || {};
  const tip = payment.tip_cents || 0;
  const total = invoice ? invoice.total_cents + tip : payment.amount_total;
  const tax = invoice ? invoice.tax_cents || 0 : Number(meta.tax_cents) || 0;
  return { total, tip, tax, base: total - tax - tip, rate_bp: Number(meta.tax_rate_bp) || null, collector: meta.tax_collected_by ?? null, pct: payment.fee_pct ?? null, card: Number(meta.card_fee_cents ?? payment.amount_processing_fee) || 0, card_by: meta.card_fee_by === 'business' ? 'crew' : 'pantopus',
    // Where Pantopus bears the fee, a tip still bears its own part of it.
    tip_card: meta.card_fee_by !== 'business' && meta.tip_card_fee_by === 'business' && tip > 0 };
}

/** How `terms` divide once `back` of it went back: { left, tax, tax_all, commission, card, crew }. `tax` and `card` are what is taken off the crew's part, `tax_all` is the tax in it.
 * Null where nobody can say: what is left can't bear the card's fee, or can't be told apart into price and tax. Then nothing payable is made up (the owner of payments, December 29). */
function share(terms, back = 0) {
  const left = terms.total - back;
  if (left <= 0) return { left: 0, tax: 0, tax_all: 0, commission: 0, card: 0, crew: 0 };
  if (terms.collector) {
    const now = splitTax(left - Math.min(terms.tip, left), terms);
    if (!now) return null;
    const commission = percent(now.base, terms.pct);
    const card = terms.card_by === 'crew' ? terms.card : 0;
    // Never out of the tax, and never as a debt.
    if (now.base < commission + card) return null;
    const withheld = terms.collector === 'pantopus' ? now.tax : 0;
    return { left, tax: withheld, tax_all: now.tax, commission, card, crew: left - withheld - commission - card };
  }
  const tip = Math.min(terms.tip, left);
  const commission = percent(left - tip - Math.min(terms.tax, left - tip), terms.pct);
  const card = terms.card_by === 'crew' ? Math.round((terms.card * left) / terms.total) : terms.tip_card ? Math.round((terms.card * tip) / terms.total) : 0;
  return { left, tax: 0, tax_all: Math.min(terms.tax, left), commission, card, crew: left - commission - card };
}

/** What a crew has to give back of a share it was sent, once `back` went back in all, or null where nobody can say. `before`: what had gone back when the share was worked out. */
function owedBack(terms, credited, back, before) {
  if (back <= before) return 0;
  if (terms.collector) {
    const now = share(terms, back);
    return now && Math.max(0, credited - now.crew);
  }
  return Math.floor(((back - before) * credited) / (terms.total - before));
}

/** Collects what doesn't agree. `ids` stand on every one of them. */
function finder(ids, now) {
  const found = [];
  const add = (state, what, cents, since, text, more = {}) => { if (cents) found.push({ key: [ids.payment_id || ids.booking_id || ids.business_user_id || 'all', what, more.ref].filter(Boolean).join(':'), state, what, cents: Math.abs(cents), since: since || null, late: false, text, ...ids, ...more }); };
  const age = (since) => (at(since) === null ? Infinity : now - at(since));
  return {
    found,
    old: (since, usual) => age(since) > usual,
    waits: (what, cents, since, usual, text, more) => add('waits', what, cents, since, text, { late: age(since) > usual, ...more }),
    known: (what, cents, since, text, more) => add('known', what, cents, since, text, more),
    unexplained: (what, cents, since, text, more) => add('unexplained', what, cents, since, text, more),
    uncompared: (what, cents, since, text, more) => add('uncompared', what, cents || 1, since, text, more),
    /** Not there yet, or not there: a wait at first, then nobody can explain it. */
    missing: (what, cents, since, text, more) => add(age(since) > GRACE ? 'unexplained' : 'waits', what, cents, since, text, more),
  };
}

// ── One charge ─────────────────────────────────────────────────

/** What went back of one payment, and why. Answers how much of it a bank took by a dispute. */
function refundsOf(one, find) {
  const { payment, requests = [], receipts = [], returned = null } = one;
  const back = payment.refunded_amount || 0;
  const done = receipts.filter((r) => r.status === 'succeeded');
  const given = sum(done, (r) => r.amount_cents);
  const since = newest(done.map((r) => r.provider_created_at), payment.captured_at);
  const lost = payment.dispute_status === 'lost';
  const beyond = lost ? Number(payment.metadata?.dispute_excess_cents) || 0 : 0;
  const taken = lost ? back + beyond - given : 0;
  if (lost && taken > 0) find.known('dispute_lost', taken, payment.updated_at, `A bank decided for the home and took ${m(taken)} back${beyond ? `, ${m(beyond)} more than was left to give back` : ''}.`);
  else if (lost) find.unexplained('dispute_lost', back - given || payment.amount_total, payment.updated_at, 'A dispute was lost, and nothing shows what the bank took.');
  // One that came back stays in what the payee gave back (services/returnedRefunds.js).
  else if (back !== given && back !== given + (returned?.cents || 0)) find.missing('refund', back - given, since, `The payment says ${m(back)} went back, and the receipts add up to ${m(given)}.`);
  for (const r of requests.filter((x) => OPEN.includes(x.status) && x.operation !== 'release')) find.waits('refund_open', r.amount_cents, r.created_at, r.status === 'requires_action' ? 0 : USUAL.refund, `A refund of ${m(r.amount_cents)} is on its way to the card.`, { ref: r.id });
  if (returned?.owed) find.waits('refund_returned', returned.owed, since, 0, `The home's bank sent ${m(returned.owed)} back. Somebody has to send it again.`);
  const outside = done.filter((r) => !r.request_id);
  if (outside.length) find.known('refund_outside', sum(outside, (r) => r.amount_cents), newest(outside.map((r) => r.provider_created_at)), 'A refund was made at Stripe itself, not in Pantopus, and nobody wrote down here why.');
  return taken;
}

/**
 * What is asked of a crew was right without one or more refunds that are hardly here: since when, or null. `fits`: whether what is asked fits what had gone back
 * then. The bank keeps whole seconds, so two refunds may have no order: any of the new ones may be the one that is missing.
 */
function settling({ payment, receipts = [] }, back, fits, find) {
  const done = receipts.filter((r) => r.status === 'succeeded').map((r) => ({ cents: r.amount_cents, at: r.provider_created_at }));
  const byBank = payment.dispute_status === 'lost' ? back - sum(done, (r) => r.cents) : 0;
  const fresh = [...done, ...(byBank > 0 ? [{ cents: byBank, at: payment.updated_at }] : [])].filter((step) => !find.old(step.at, USUAL.job)).sort((a, b) => at(b.at) - at(a.at));
  // What may have gone back before → the oldest of those left out.
  const before = new Map([[back, null]]);
  for (const step of fresh) for (const gone of [...before.keys()]) if (!before.has(gone - step.cents)) before.set(gone - step.cents, step.at);
  return [...before].find(([gone, since]) => since && fits(gone))?.[1] || null;
}

/** The credit to the crew, and what was taken back of it. `shareCents`: what it should have been credited. Answers what the crew has of this charge now. */
function crewsPart(one, terms, shareCents, find) {
  const { payment, credits = [], debits = [], recovery = null, in_wallet: inWallet = false, refused_at: refusedAt = null } = one;
  const back = payment.refunded_amount || 0;
  const full = back >= payment.amount_total;
  const sent = payment.payment_status === 'transferred' || Boolean(payment.transfer_completed_at);
  const [credit] = credits;
  const disputed = payment.payment_status === 'disputed' || (Boolean(payment.dispute_id) && outcome(payment.dispute_status) === 'open');
  const left = payment.amount_total - back;
  if (disputed) find.waits('dispute', left, payment.updated_at, Infinity, 'A bank\'s dispute is open. What becomes of the money depends on it.');
  if (credits.length > 1) find.unexplained('credit_twice', sum(credits.slice(1), (tx) => tx.amount), credits[1].created_at, 'The crew was credited more than once for one payment.');
  if (!credit) {
    if (debits.length || recovery?.target_amount) find.unexplained('taken_back', sum(debits, (tx) => tx.amount) || recovery.target_amount, debits[0]?.created_at || recovery.updated_at, 'Money was taken back from the crew that it never got.');
    if (sent && !payment.stripe_transfer_id) find.unexplained('credit_missing', payment.amount_to_payee, payment.transfer_completed_at, 'The payment says the crew was paid, and there is no credit for it.');
    else if (!sent && !disputed && !full) {
      const due = newest(payment.cooling_off_ends_at, String(payment.payout_after) === 'infinity' ? null : payment.payout_after);
      if (String(payment.payout_after) === 'infinity') find.waits('held', payment.amount_to_payee, payment.updated_at, Infinity, 'The crew\'s money waits for a case, or for Pantopus.');
      else if (at(due) > one.now) find.waits('not_due', payment.amount_to_payee, payment.captured_at, Infinity, 'The crew\'s money isn\'t due yet.', { until: due });
      else find.waits('transfer', payment.amount_to_payee, due || payment.captured_at, USUAL.transfer, 'The crew\'s money is due and hasn\'t gone out yet.');
    }
    return { crew: full ? 0 : payment.amount_to_payee, credited: 0, taken_back: 0, owes: 0 };
  }
  if (!sent && !disputed && !full) find.waits('transfer_mark', Number(credit.amount), credit.created_at, USUAL.job, 'The crew has its credit, and the payment doesn\'t say so yet.');
  if (Number(credit.amount) !== shareCents) find.unexplained('credit', Number(credit.amount) - shareCents, credit.created_at, `The crew was credited ${m(Number(credit.amount))} and its share is ${m(shareCents)}.`);
  const before = Number(credit.metadata?.refunded_cents) || 0;
  const due = (gone) => owedBack(terms, Number(credit.amount), gone, before);
  const target = due(back);
  const backAt = newest((one.receipts || []).map((r) => r.provider_created_at), payment.dispute_status === 'lost' ? payment.updated_at : null, credit.created_at);
  const [asked, got, owes] = [recovery?.target_amount || 0, recovery?.recovered_amount || 0, recovery?.debt_amount || 0];
  // Null: nobody can say, and that is said once for the whole payment.
  const underWay = recovery && target !== null && asked < target ? settling(one, back, (gone) => asked === due(gone), find) : null;
  if (target && !recovery) find.missing('recovery_missing', target, backAt, `${m(target)} has to come back from the crew, and nothing asks for it.`);
  else if (underWay) find.waits('recovery', target - asked, underWay, USUAL.job, `${m(target - asked)} more has to come back from the crew, and it isn't asked for yet.`);
  else if (target !== null && asked !== target) find.unexplained('recovery', asked - target, recovery.updated_at, `${m(target)} has to come back from the crew, and ${m(asked)} is asked for.`);
  if (got + owes !== asked) find.unexplained('recovery_parts', got + owes - asked, recovery.updated_at, 'What came back from the crew and what it owes don\'t add up.');
  const debited = sum(debits, (tx) => tx.amount);
  if (debited !== got && recovery?.kind !== 'stripe_transfer') find.unexplained('taken_back', debited - got, newest(debits.map((tx) => tx.created_at), recovery?.updated_at), `${m(got)} is said to have come back from the crew, and its wallet shows ${m(debited)}.`);
  if (owes) find.known('crew_owes', owes, recovery.updated_at, `The crew owes ${m(owes)} of a refund or a dispute. It comes out of its next income.`);
  if (inWallet && Number(credit.amount) > debited) find.waits('to_account', Number(credit.amount) - debited, credit.created_at, USUAL.transfer, refusedAt ? 'The last transfer to the crew\'s account was refused, and the money is back in its wallet. It is tried again.' : 'The crew\'s money hasn\'t gone on to its account yet.');
  return { crew: Number(credit.amount) - asked, credited: Number(credit.amount), taken_back: got, owes };
}

/** Against the bank's own record. `bank`: null when it has none. */
function withBank(one, taken, find) {
  const { payment, bank, receipts = [], returned = null } = one;
  const meta = payment.metadata || {};
  if (!payment.stripe_payment_intent_id) { find.uncompared('bank_no_id', payment.amount_total, payment.captured_at, 'The payment has no number of the bank\'s, so nobody can ask for it there.'); return; }
  if (!bank) { find.missing('bank_missing', payment.amount_total, payment.captured_at, 'We have a payment that the bank doesn\'t know.'); return; }
  if (bank.captured !== payment.amount_total) find.unexplained('bank_amount', bank.captured - payment.amount_total, payment.captured_at, `The bank took ${m(bank.captured)}, and our record says ${m(payment.amount_total)}.`);
  if (!Number.isInteger(bank.fee) && !(payment.refunded_amount >= payment.amount_total)) {
    if (find.old(payment.captured_at, USUAL.card_fee)) find.uncompared('bank_no_fee', payment.amount_total - (payment.refunded_amount || 0), payment.captured_at, 'The bank still doesn\'t say what the card cost.');
    else find.waits('bank_fee_open', termsOf(one).card, payment.captured_at, Infinity, 'The bank hasn\'t said yet what the card cost.');
  }
  if (bank.fee > 0 && bank.fee !== termsOf(one).card) {
    const off = bank.fee - termsOf(one).card;
    // Where Pantopus bears it, nobody writes the real fee down later.
    if (meta.card_fee_reported_at && meta.card_fee_source !== 'standard_rate') find.unexplained('bank_fee', off, meta.card_fee_reported_at, `The card's fee was ${m(bank.fee)}, and our record says ${m(termsOf(one).card)}.`);
    else find.known('card_fee_estimate', off, payment.captured_at, `The card's fee was ${m(bank.fee)}. We had estimated ${m(termsOf(one).card)}.`);
  }
  const oursOf = new Map(receipts.map((r) => [r.provider_refund_id, r]));
  const bankRefunds = new Set((bank.refunds || []).map((r) => r.id));
  for (const r of bank.refunds || []) {
    const ours = oursOf.get(r.id);
    const changed = r.changed_at || r.created_at;
    if (!ours) { if (!['failed', 'canceled'].includes(r.status)) find.missing('bank_refund_unknown', r.amount, changed, `The bank gave ${m(r.amount)} back, and we have no record of it.`, { ref: r.id }); }
    else if (ours.amount_cents !== r.amount) find.unexplained('bank_refund_amount', r.amount - ours.amount_cents, changed, 'A refund has another amount at the bank than here.', { ref: r.id });
    else if (ours.status !== r.status && !(returned && ['failed', 'canceled'].includes(r.status))) find.missing('bank_refund_state', r.amount, changed, `A refund is "${r.status}" at the bank and "${ours.status}" here.`, { ref: r.id });
  }
  for (const r of receipts.filter((x) => x.status === 'succeeded' && !bankRefunds.has(x.provider_refund_id))) find.missing('bank_refund_missing', r.amount_cents, r.provider_created_at, 'We have a refund that the bank doesn\'t know.', { ref: r.provider_refund_id });
  for (const d of bank.disputes || []) {
    const changed = d.changed_at || d.created_at;
    if (d.id !== payment.dispute_id) find.missing('bank_dispute_unknown', d.amount, changed, 'The bank has a dispute that isn\'t on our record.', { ref: d.id });
    else if (outcome(d.status) !== outcome(payment.dispute_status)) find.missing('bank_dispute_state', d.amount, changed, `A dispute is ${outcome(d.status)} at the bank and ${outcome(payment.dispute_status)} here.`, { ref: d.id });
    else if (outcome(d.status) === 'lost' && d.amount !== taken) find.unexplained('bank_dispute_amount', d.amount - taken, changed, `The bank took ${m(d.amount)} for a lost dispute, and our record says ${m(taken)}.`, { ref: d.id });
  }
  if (payment.dispute_id && !(bank.disputes || []).some((d) => d.id === payment.dispute_id)) find.unexplained('bank_dispute_missing', payment.amount_total, payment.updated_at, 'We have a dispute that the bank doesn\'t know.');
}

/**
 * One charge. `one`: { payment, invoice, booking, business_user_id, requests, receipts, returned, recovery, credits, debits, in_wallet, refused_at, bank,
 * approvals, tax_from, now }. `bank` is left out when nothing was compared with the bank. `tax_from`: milliseconds, or null while there is no such day. Answers { ids, agreed, now, found }.
 */
function transaction(one) {
  const { payment, invoice = null, booking = null } = one;
  const meta = payment.metadata || {};
  const ids = { payment_id: payment.id, booking_id: booking?.id || meta.crew_day_booking_id || null, day_id: booking?.crew_day_id || null, business_user_id: one.business_user_id || payment.payee_id };
  const find = finder(ids, one.now);
  const back = payment.refunded_amount || 0;
  const full = back >= payment.amount_total;
  const terms = termsOf(one);
  const onIt = booking ? [booking.invoice_id, ...(booking.extra?.holds || []).map((h) => h.invoice_id)] : null;
  const whole = payment.amount_total - back;
  if (payment.marked === false) find.uncompared('not_marked', whole, payment.captured_at, 'A payment for a visit isn\'t marked as one, so nothing else counts it.');
  if (!payment.captured_at) find.uncompared('no_date', whole, payment.updated_at, 'Money was taken, and the payment doesn\'t say when.');
  if (String(payment.currency || 'usd').toLowerCase() !== 'usd') find.uncompared('currency', whole, payment.captured_at, 'The payment isn\'t in US dollars.');
  if (!invoice) find.uncompared('no_invoice', whole, payment.captured_at, 'What was agreed for this payment isn\'t on record.');
  const stray = invoice && (invoice.payment_id !== payment.id || (onIt && !onIt.includes(invoice.id)) || (Boolean(meta.crew_day_booking_id) && !booking));
  if (stray && !full) find.missing('no_visit', payment.amount_total - back, payment.captured_at, 'Money was taken that no visit stands for.');
  if (invoice && terms.total !== payment.amount_total) find.unexplained('total', payment.amount_total - terms.total, payment.captured_at, `${m(terms.total)} was agreed, and ${m(payment.amount_total)} was taken.`);
  if (invoice && terms.tax !== (Number(meta.tax_cents) || 0) && !meta.repriced_refunded_amount) find.unexplained('tax', terms.tax - (Number(meta.tax_cents) || 0), payment.captured_at, `${m(terms.tax)} of tax was agreed, and the payment has ${m(Number(meta.tax_cents) || 0)}.`);
  // Whoever said yes before that day keeps its terms, and there saying nothing means the crew. Without a yes on record the day of the payment decides.
  const silent = terms.collector === null && Boolean(meta.crew_day_booking_id) && Number.isFinite(one.tax_from) && !(saidYes(one) < one.tax_from);
  // One that says a part of it, such as the rate, isn't one of before that says nothing.
  const half = terms.collector === null && ['tax_collected_by', 'tax_rate_bp', 'pretax_cents'].some((key) => Object.hasOwn(meta, key));
  const unclear = silent || half || !['crew', 'pantopus', null].includes(terms.collector);
  if (unclear) find.uncompared('collector', whole, payment.captured_at, silent ? 'The payment doesn\'t say who collects the tax, and since the tax is Pantopus\'s to collect it has to.' : 'It isn\'t clear who collects the tax.');
  if (invoice && payment.fee_basis && invoice.fee_basis && payment.fee_basis !== invoice.fee_basis) find.unexplained('basis', payment.amount_platform_fee || 1, payment.captured_at, 'The payment has other terms than the ones agreed.');

  // The share as it stands on the payment, for what had gone back when it was worked out.
  const priced = Number(meta.repriced_refunded_amount) || 0;
  const should = share(terms, priced);
  const agreed = share(terms, 0);
  const bearsCard = terms.card_by === 'crew' || terms.tip_card;
  const feeWaits = bearsCard && !meta.card_fee_reported_at;
  const now = share(terms, back);
  if (!unclear && terms.pct !== null && !(now && should && agreed)) find.uncompared('no_share', whole, newest(payment.captured_at, back ? payment.updated_at : null), 'What is left can\'t bear the card\'s fee, or can\'t be told apart into price and tax. Nobody can say what the crew gets of it.');
  if (feeWaits && !full) find.waits('card_fee', terms.card || estimate(payment.amount_total), payment.captured_at, USUAL.card_fee, 'The bank hasn\'t said what the card cost. The crew\'s share waits for it.');
  let shareCents = payment.amount_to_payee;
  if (!full || payment.transfer_completed_at) {
    if (terms.pct === null) find.uncompared('no_rate', whole, payment.captured_at, 'The payment doesn\'t say at which rate it was agreed.');
    else if (!unclear && should) {
      const card = bearsCard ? Number(meta.business_card_fee_cents ?? should.card) : 0;
      const ours = { crew: payment.amount_to_payee, commission: payment.amount_platform_fee, card };
      const parts = { ...ours, tax: terms.total - priced - ours.crew - ours.commission - ours.card };
      const off = Object.entries(parts).map(([key, cents]) => ({ key, cents: cents - should[key], is: cents, should: should[key] })).filter((part) => part.cents);
      // One difference, however many parts it moves between: counted once.
      // A payment that is wrong itself is said once: its credit is held against what was agreed.
      if (off.length) shareCents = should.crew;
      if (off.length) find.unexplained('split', Math.max(sum(off.filter((p) => p.cents > 0), (p) => p.cents), -sum(off.filter((p) => p.cents < 0), (p) => p.cents)), newest(payment.captured_at, priced ? payment.updated_at : null), `The money is divided another way than agreed: ${off.map((p) => `${{ crew: 'crew', commission: 'commission', card: 'card\'s fee', tax: 'tax' }[p.key]} ${m(p.is)}, not ${m(p.should)}`).join('; ')}.`, { parts: off });
    }
  }
  const taken = refundsOf(one, find);
  const crew = crewsPart(one, terms, shareCents, find);
  const repriceWaits = Boolean(now) && back > 0 && !full && !crew.credited && String(meta.repriced_refunded_amount ?? '') !== String(back);
  if (repriceWaits) find.waits('share', back, newest((one.receipts || []).map((r) => r.provider_created_at), payment.captured_at), USUAL.job, 'The crew\'s share isn\'t worked out anew yet for what went back.');
  if (one.bank !== undefined) withBank(one, taken, find);
  // What nobody can divide stands by itself, and in none of the parts.
  const parts = now || { left: whole, tax: 0, tax_all: 0, card: 0 };
  const crewNow = !now ? 0 : repriceWaits ? now.crew : crew.crew;
  return {
    ...ids, collector: terms.collector, card_by: terms.card_by, basis: payment.fee_basis || null, agreed: { ...(agreed || {}), total: terms.total, tax_all: terms.tax, card_whole: terms.card },
    now: { charged: payment.amount_total, back, dispute: taken, beyond: payment.dispute_status === 'lost' ? Number(meta.dispute_excess_cents) || 0 : 0, left: parts.left, tax: parts.tax, tax_all: parts.tax_all, card: parts.card, card_whole: terms.card, crew: crewNow, commission: now ? now.left - now.tax - now.card - crewNow : 0, unknown: now ? 0 : whole, credited: crew.credited, taken_back: crew.taken_back, crew_owes: crew.owes }, found: find.found,
  };
}

/** A charge whose record can't even be read: named, and in no sum. */
function unreadable({ payment, now }) {
  const ids = { payment_id: payment.id, booking_id: payment.metadata?.crew_day_booking_id || null, day_id: null, business_user_id: payment.payee_id || null };
  const find = finder(ids, now);
  find.uncompared('unreadable', Number(payment.amount_total) || 1, payment.captured_at, 'The record of this payment can\'t be read.');
  return { ...ids, collector: null, card_by: 'pantopus', basis: null, agreed: null, now: Object.fromEntries(['charged', 'back', 'dispute', 'beyond', 'left', 'tax', 'tax_all', 'card', 'card_whole', 'crew', 'commission', 'unknown', 'credited', 'taken_back', 'crew_owes'].map((key) => [key, 0])), found: find.found };
}
const readable = (payment) => ['amount_total', 'amount_platform_fee', 'amount_to_payee'].every((key) => Number.isSafeInteger(payment[key]) && payment[key] >= 0) && payment.amount_total > 0;
/** The same as `transaction`, and never an error: one record that is broken doesn't hide the others. */
function charge(one) {
  try {
    return readable(one.payment) ? transaction(one) : unreadable(one);
  } catch {
    return unreadable(one);
  }
}

// ── One visit ──────────────────────────────────────────────────

const DECIDED_HERE = /^Crew Day (price lowered by agreement|support refund)$/;
/** A visit against all its payments. `one`: { booking, payments, requests, receipts, now }. */
function visit({ booking, payments, requests = [], receipts = [], now }) {
  const find = finder({ payment_id: null, booking_id: booking.id, day_id: booking.crew_day_id, business_user_id: booking.business_user_id || payments[0]?.payee_id || null }, now);
  const paid = ['paid', 'refunded'].includes(booking.status);
  const charged = sum(payments, (p) => p.amount_total);
  const back = sum(payments, (p) => p.refunded_amount);
  const last = newest(payments.map((p) => p.captured_at), booking.paid_at);
  if (paid && !payments.length) find.uncompared('payment_missing', booking.price_cents, booking.paid_at, 'A visit says it was paid, and there is no payment for it.');
  if (paid && payments.length && charged !== booking.price_cents + sum(payments, (p) => p.tip_cents)) find.unexplained('visit_total', charged - booking.price_cents, last, `The visit costs ${m(booking.price_cents)}, and ${m(charged)} was taken for it.`);
  if (paid && payments.length && back !== (booking.refunded_cents || 0)) find.missing('visit_refund', back - (booking.refunded_cents || 0), newest(receipts.map((r) => r.provider_created_at), payments.filter((p) => p.dispute_status === 'lost').map((p) => p.updated_at), last), `The visit says ${m(booking.refunded_cents || 0)} went back, and its payments say ${m(back)}.`);
  const refund = booking.proposal?.case?.refund;
  if (refund) {
    const lost = payments.some((p) => p.dispute_status === 'lost');
    const here = new Set(requests.filter((r) => DECIDED_HERE.test(r.description || '')).map((r) => r.id));
    // What somebody else gave back after the decision comes on top of it, or was part of reaching it. The bank keeps whole seconds.
    const from = Math.floor(at(refund.at) / 1000) * 1000;
    const others = sum(receipts.filter((r) => r.status === 'succeeded' && !here.has(r.request_id) && at(r.provider_created_at) >= from), (r) => r.amount_cents);
    if (back < refund.to_cents) (refund.done_at ? find.unexplained('decided', refund.to_cents - back, refund.done_at, `${m(refund.to_cents)} was to go back, and only ${m(back)} did.`) : find.waits('decided', refund.to_cents - back, refund.at, USUAL.refund, `${m(refund.to_cents - back)} was decided to go back and hasn't yet.`));
    else if (!lost && back > refund.to_cents + others) find.unexplained('decided', back - refund.to_cents - others, newest(receipts.map((r) => r.provider_created_at)), `${m(refund.to_cents)} was to go back, and ${m(back)} did.`);
  }
  return find.found;
}
/** A payment was taken and its visit doesn't say so yet. */
function unmarked({ booking, payments, now }) {
  const find = finder({ payment_id: null, booking_id: booking.id, day_id: booking.crew_day_id, business_user_id: booking.business_user_id || null }, now);
  const own = payments.find((p) => p.metadata?.invoice_id === booking.invoice_id);
  if (own && !['paid', 'refunded'].includes(booking.status)) find.waits('visit_mark', own.amount_total, own.captured_at, USUAL.job, 'The card was charged, and the visit doesn\'t say so yet.');
  return find.found;
}

// ── One crew's wallet and account ──────────────────────────────

/**
 * Whether a crew's wallet adds up and what became of what left it. Its wallet and its account also hold what it earns elsewhere in Pantopus,
 * so these are sums of the whole business. `one`: { business_user_id, balance, transactions, payouts, account_known, open_cents, transfers, bank_payouts, now }; the
 * last two are the bank's, left out when nothing was compared. `open_cents`: what homes paid it and didn't get back. `first_seen`: when an earlier look first said
 * this (a key), where the bank doesn't say since when.
 */
function crew(one) {
  const { transactions = [], payouts = [], transfers, bank_payouts: bankPayouts } = one;
  const find = finder({ payment_id: null, booking_id: null, day_id: null, business_user_id: one.business_user_id }, one.now);
  const signed = (tx) => (tx.direction === 'credit' ? 1 : -1) * Number(tx.amount);
  const shouldBe = sum(transactions, signed);
  if (one.balance !== shouldBe) find.unexplained('wallet', one.balance - shouldBe, newest(transactions.map((tx) => tx.created_at)), `The crew's wallet holds ${m(one.balance)}, and its history adds up to ${m(shouldBe)}.`, { basis: String(one.balance - shouldBe) });
  // Without its account nobody can ask the bank what was sent there, and it would look as if there were nothing.
  if (one.account_known === false && (one.open_cents > 0 || transactions.some((tx) => tx.type === 'withdrawal'))) find.uncompared('no_account', one.open_cents, newest(transactions.map((tx) => tx.created_at)), 'The crew\'s payout account isn\'t known, so what was sent there can\'t be compared.');
  const givenBack = new Map(transactions.filter((tx) => tx.type === 'withdrawal_reversal').map((tx) => [tx.metadata?.original_tx_id, tx]));
  const sends = transactions.filter((tx) => tx.type === 'withdrawal');
  const byTx = transfers && new Map(transfers.map((t) => [t.wallet_tx_id, t]));
  for (const tx of sends) {
    const cents = Number(tx.amount);
    const returned = givenBack.get(tx.id);
    const atBank = byTx?.get(tx.id);
    const ref = { ref: tx.id };
    if (returned && (tx.stripe_transfer_id || atBank)) find.unexplained('sent_and_kept', cents, returned.created_at, `${m(cents)} was sent to the crew's account and given back to its wallet as well.`, ref);
    else if (!returned && tx.status === 'reversed') find.unexplained('reversal_missing', cents, tx.created_at, `A transfer of ${m(cents)} is marked as given back, and the wallet never got it.`, ref);
    // The bank was asked and has none, long after it should: not late, but not there. By its own name, since only a look with the bank can tell.
    else if (!returned && !tx.stripe_transfer_id && byTx && !atBank && find.old(tx.created_at, USUAL.withdrawal)) find.unexplained('bank_transfer_missing', cents, tx.created_at, `${m(cents)} left the wallet, and the bank has no transfer of it.`, ref);
    else if (!returned && !tx.stripe_transfer_id) find.waits('withdrawal', cents, tx.created_at, USUAL.withdrawal, atBank ? `The bank has sent ${m(cents)}, and our record doesn't say so yet.` : `${m(cents)} left the wallet, and nobody knows yet whether it was sent.`, ref);
    else if (byTx && !returned && !atBank) find.missing('bank_transfer_missing', cents, tx.created_at, `We have a transfer of ${m(cents)} that the bank doesn't know.`, ref);
    if (atBank && !returned && atBank.amount !== cents) find.unexplained('bank_transfer_amount', atBank.amount - cents, tx.created_at, `${m(atBank.amount)} was sent at the bank, and ${m(cents)} left the wallet.`, ref);
    if (atBank?.reversed) find.unexplained('bank_transfer_reversed', atBank.reversed, atBank.changed_at || atBank.created_at, `${m(atBank.reversed)} was taken back from the crew's account at the bank, and nothing here says so.`, ref);
  }
  const mine = new Set(sends.map((tx) => tx.id));
  for (const t of (transfers || []).filter((x) => !mine.has(x.wallet_tx_id))) find.missing('bank_transfer_unknown', t.amount, t.created_at, `The bank sent ${m(t.amount)} to the crew, and nothing left its wallet for it.`, { ref: t.id });
  const sent = sum(sends.filter((tx) => tx.stripe_transfer_id && !givenBack.has(tx.id)), (tx) => tx.amount);
  // Each payout once, by the bank's word where it was asked, also one that only the bank has. Ours counts where nobody asked, or the bank has none.
  const seen = bankPayouts && new Map(bankPayouts.map((p) => [p.id, p]));
  const ours = new Set(payouts.map((p) => p.stripe_payout_id));
  const only = (bankPayouts || []).filter((p) => !ours.has(p.id));
  const all = [...payouts.map((p) => { const there = seen?.get(p.stripe_payout_id); return { ...p, there, cents: there ? there.amount : p.amount, stands: standingOf(there?.status || p.payout_status) }; }), ...only.map((p) => ({ ...p, only: true, cents: p.amount, stands: standingOf(p.status) }))];
  // What was refused is in the crew's account again, until a later one takes it along.
  const again = (p) => p.stands === 'failed' && all.some((later) => later.stands !== 'failed' && at(later.created_at) > at(p.created_at) && later.cents >= p.cents);
  for (const p of all.filter((p) => !p.only)) {
    const { there } = p;
    const ref = { ref: p.stripe_payout_id || p.id };
    if (seen && !there) find.missing('bank_payout_missing', p.amount, p.created_at, `We have a payout of ${m(p.amount)} that the bank doesn't know.`, ref);
    else if (there && there.amount !== p.amount) find.unexplained('bank_payout_amount', there.amount - p.amount, p.created_at, `A payout is ${m(there.amount)} at the bank and ${m(p.amount)} here.`, ref);
    // Its message to us may still come: a wait at first, then nobody can explain it.
    if (there && p.stands !== standingOf(p.payout_status)) find.missing('bank_payout_status', p.cents, there.changed_at || one.first_seen?.([one.business_user_id, 'bank_payout_status', ref.ref].join(':')) || new Date(one.now).toISOString(),
      `By the bank a payout of ${m(p.cents)} ${STANDS[p.stands]}, and our record says that it ${STANDS[standingOf(p.payout_status)]}.`, { ...ref, basis: `${p.stands} ${p.payout_status}` });
    if (p.stands === 'on_its_way') find.waits('payout', p.cents, there?.arrival_date || p.arrival_date || p.created_at, USUAL.payout, `${m(p.cents)} is on its way to the crew's bank.`, ref);
    if (p.stands === 'failed' && !again(p)) find.waits('payout_failed', p.cents, p.updated_at || p.created_at, 0, `The crew's bank refused ${m(p.cents)}. It stays in the crew's account until the crew corrects its bank there.`, ref);
  }
  for (const p of only) find.missing('bank_payout_unknown', p.amount, p.created_at, `The bank paid ${m(p.amount)} out to the crew, and we have no record of it.`, { ref: p.id });
  const paidOut = sum(all.filter((p) => p.stands === 'paid'), (p) => p.cents);
  const under = sum(all.filter((p) => p.stands !== 'paid' && !again(p)), (p) => p.cents);
  // More paid out than we sent is money the business has from elsewhere at Stripe.
  if (sent > paidOut + under) find.waits('no_payout', sent - paidOut - under, newest(sends.filter((tx) => tx.stripe_transfer_id).map((tx) => tx.created_at)), USUAL.no_payout, `${m(sent - paidOut - under)} is in the crew's account, and no payout to its bank is on record.`);
  return { business_user_id: one.business_user_id, balance: one.balance, sent, paid_out: paidOut, found: find.found };
}

// ── A hold ─────────────────────────────────────────────────────

const HELD = ['authorized', 'capture_pending'];
// We never ask a card again by ourselves (the owner of payments, December 30).
const YES_AGAIN = 'The home has to confirm its card again before the crew comes.';
/** Money that was taken in the meantime isn't missing: the charge itself is compared above. */
const TOOK = ['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refund_pending', 'refunded_partial', 'refunded_full', 'disputed'];
/**
 * One hold that a visit says is placed, long before its day: whether a payment stands behind it. `one`: { booking, date_text, hold: { ref, invoice_id, cents, expires_at, closed (its invoice is void) },
 * payments (each of ours for that invoice), claimed (its card is being asked or charged this moment), bank ({ status, amount } of that payment there, or null), now }. Nobody has to wait for anything here, so what isn't
 * there is a difference at once. Only a hold that is being let go, or that ran out, has the usual time to be written down. One that was lost, whatever became of its
 * visit, is a difference until its bank has said that nothing stands or was taken (`letting_go.lost`, ./money.js).
 */
function hold({ booking, date_text: date, hold: h, payments, claimed = false, bank = null, now }) {
  if (claimed) return [];
  const find = finder({ payment_id: null, booking_id: booking.id, day_id: booking.crew_day_id || null, business_user_id: booking.business_user_id }, now);
  const more = { ref: h.ref, date: booking.service_date };
  const says = `The visit on ${date} says that ${m(h.cents)} ${h.ref ? 'for extra work ' : ''}is held`;
  const letting = h.ref ? null : booking.letting_go;
  if (payments.some((p) => p.captured_at || TOOK.includes(p.payment_status))) return [];
  const standing = payments.find((p) => HELD.includes(p.payment_status));
  // Work that began goes on without it, and its card is asked again after it (./again.js).
  const over = at(h.expires_at) !== null && at(h.expires_at) <= now;
  if (letting?.lost) {
    find.unexplained('hold_lost', h.cents, letting.since, `The visit on ${date} lost its hold of ${m(h.cents)}. The bank is asked, and hasn't said yet that nothing stands or was taken. No card is asked again before that.`, { ...more, late: find.old(letting.since, DAY) });
  } else if (over) {
    if (!booking.started_at && booking.status !== 'done') find.missing('hold_ended', h.cents, h.expires_at, `${says}, and that hold ran out.`, more);
  } else if (letting) find.missing('hold_letting_go', h.cents, letting.since, `${says}. It is being let go, and the bank hasn't said that it is gone.`, more);
  else if (!standing || h.closed) {
    const last = [...payments].sort((a, b) => (at(b.created_at) || 0) - (at(a.created_at) || 0))[0];
    const why = standing ? 'its invoice was closed, so nothing can be charged by it' : !last ? 'no payment for it was ever written down' : last.payment_status === 'canceled' ? 'its payment was canceled' : 'its payment holds nothing';
    find.unexplained('hold_missing', h.cents, last ? newest(last.updated_at, last.created_at) : null, `${says}, and ${standing ? '' : 'nothing is: '}${why}. ${YES_AGAIN}`, more);
  } else if (standing.amount_total !== h.cents) {
    find.unexplained('hold_amount', standing.amount_total - h.cents, newest(standing.updated_at, standing.created_at), `${says}, and its payment holds ${m(standing.amount_total)}. ${YES_AGAIN}`, more);
  } else if (bank?.status && !['requires_capture', 'succeeded', 'processing'].includes(bank.status)) {
    find.unexplained('bank_hold_missing', h.cents, null, `${says}, and the bank holds nothing for it. ${YES_AGAIN}`, more);
  } else if (bank?.status && Number.isFinite(bank.amount) && bank.amount !== h.cents) {
    find.unexplained('bank_hold_amount', bank.amount - h.cents, null, `${says}, and the bank holds ${m(bank.amount)}. ${YES_AGAIN}`, more);
  }
  return find.found;
}

// ── All of it ──────────────────────────────────────────────────

const byState = (found, state) => found.filter((one) => one.state === state).sort((a, b) => b.cents - a.cents || (a.key < b.key ? -1 : 1));
/**
 * Everything together. `charges` from `transaction`, `visits` from `visit`, `unmarked` and `hold`, `crews` from `crew`, `unknown`: charges the bank has and we don't.
 * `unpaid`: invoices that say they were paid and name no payment. Answers { sums, waits, known, unexplained, uncompared }.
 */
function together({ charges, visits = [], crews = [], unknown = [], unpaid = [], now }) {
  const add = (of) => sum(charges, of);
  const sums = { charged: add((c) => c.now.charged), back: add((c) => c.now.back), lost_to_banks: add((c) => c.now.dispute), back_beyond: add((c) => c.now.beyond), tax_pantopus: add((c) => c.now.tax), tax_crew: add((c) => (c.collector === 'pantopus' ? 0 : c.now.tax_all)), commission: add((c) => c.now.commission),
    card_pantopus: add((c) => (c.card_by === 'crew' ? 0 : c.now.card_whole)), card_crew: add((c) => c.now.card), crew: add((c) => c.now.crew), unknown: add((c) => c.now.unknown), credited: add((c) => c.now.credited), taken_back: add((c) => c.now.taken_back), crew_owes: add((c) => c.now.crew_owes), sent: sum(crews, (c) => c.sent), paid_out: sum(crews, (c) => c.paid_out) };
  if (sums.charged - sums.back !== sums.tax_pantopus + sums.commission + sums.card_crew + sums.crew + sums.unknown) throw new Error('the sums of the money check do not add up');
  const find = finder({ payment_id: null, booking_id: null, day_id: null, business_user_id: null }, now);
  for (const c of unknown) {
    const cents = c.captured - sum((c.refunds || []).filter((r) => r.status === 'succeeded'), (r) => r.amount);
    const more = { ref: c.id, booking_id: c.booking_id || null, payment_id: c.payment_id || null };
    // Ours, and not marked as taken yet: that takes a moment. No record at all is the worst there is, and nothing to wait for.
    if (c.known === 'uncaptured') find.missing('bank_charge_unmarked', cents, c.created_at, `The bank took ${m(c.captured)}, and our payment doesn't say so.`, more);
    else find.uncompared('bank_charge_unknown', cents, c.created_at, c.known ? `The bank took ${m(c.captured)} for a Crew Day, and our payment doesn't say what it is for.` : `The bank took ${m(c.captured)} for a Crew Day, and we have no payment for it.`, more);
  }
  for (const i of unpaid) find.uncompared('invoice_without_payment', i.total_cents, i.paid_at, 'An invoice of a visit says it was paid, and names no payment.', { ref: i.id, booking_id: i.crew_day_booking_id });
  const found = [...charges.flatMap((c) => c.found), ...visits, ...crews.flatMap((c) => c.found), ...find.found];
  return { sums, waits: byState(found, 'waits'), known: byState(found, 'known'), unexplained: byState(found, 'unexplained'), uncompared: byState(found, 'uncompared') };
}

module.exports = { GRACE, USUAL, termsOf, share, owedBack, transaction, charge, visit, unmarked, hold, crew, together };
