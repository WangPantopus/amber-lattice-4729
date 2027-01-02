'use strict';

/**
 * The bank's side of the Crew Day money check (services/crewDay/moneyCheck.js): what Stripe itself says of the charges, transfers and payouts.
 * It only reads (GET), writes nothing anywhere, and nothing calls it until `bank` is handed to that check.
 *
 *  - All of it or nothing: a page, a retry or a fact that is missing throws. What isn't in the answer is taken for "the bank doesn't know it".
 *  - It lists by date and sorts out here. Stripe's search would need fewer pages, but it is late by up to a minute, and later in an outage;
 *    its lists aren't (docs.stripe.com/search, "Data freshness").
 *  - One request at a time, so that checkout keeps Stripe's limits for itself.
 *  - US dollars only for charges and transfers, since nothing of ours is made in another currency: another one throws. A payout is the crew's own, so
 *    it comes in its own currency's smallest unit. Nothing is converted. Below zero it was taken from the crew's bank: for a balance below zero, or to reverse a payout.
 *  - Stripe's lists hold all of Pantopus. What was disputed or given back lately is read from there by when THAT was created, so that it is found on a payment of any age, also
 *    when its message to us was lost. What isn't a Crew Day's is left out, and counted.
 *  - An error names the list and Stripe's status number, never an id, a key or Stripe's own words: the caller writes it to the log.
 */

const { getStripeClient } = require('./getStripeClient');

const DAY = 24 * 60 * 60;
// A card can be held for up to 30 days. One that was asked before `since` may have been charged after it.
const HELD = 31 * DAY;
const WAITS_MS = [1000, 2000, 4000, 8000, 16000];
// Longer than the library's three tries of 15 seconds. It waits for ever when a connection is cut in the middle of an answer.
const PATIENCE_MS = 60 * 1000;
const WITH_CHARGE = ['latest_charge.balance_transaction', 'latest_charge.refunds'];

class Unread extends Error {}
const must = (ok, what, why = 'its answer is incomplete') => { if (!ok) throw new Unread(`Stripe's ${what} couldn't be read in full: ${why}.`); };
const idOf = (one) => (typeof one === 'string' ? one : one?.id || null);

function cents(value, what) {
  must(Number.isSafeInteger(value) && value >= 0, what, 'an amount isn\'t a whole number of cents');
  return value;
}
/** A payout's amount, which can be below zero. */
function signed(value, what) {
  must(Number.isSafeInteger(value), what, 'an amount isn\'t a whole number of cents');
  return value;
}
function time(seconds, what) {
  must(Number.isSafeInteger(seconds) && seconds > 0, what, 'a date is missing');
  return new Date(seconds * 1000).toISOString();
}
const DID_NOT = ['failed', 'canceled'];
const dollars = (row, what) => must(row.currency === 'usd', what, 'one isn\'t in US dollars');

function inTime(asked) {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('no answer in time')), PATIENCE_MS); });
  return Promise.race([asked, late]).finally(() => clearTimeout(timer));
}

/** One request. Stripe's library itself tries again after a lost connection and a 500; "too many requests" waits here, longer each time. */
async function ask(what, call) {
  for (let tries = 0; ; tries += 1) {
    try {
      return await inTime(call());
    } catch (err) {
      if (err?.statusCode !== 429 || tries >= WAITS_MS.length) {
        throw Object.assign(new Unread(`Stripe's ${what} couldn't be read in full: ${err?.statusCode ? `it answered ${err.statusCode}` : 'no answer'}.`), { stripe: err });
      }
      await new Promise((done) => { setTimeout(done, WAITS_MS[tries] * (0.5 + Math.random() / 2)); });
    }
  }
}

/** A whole list, to its last page, each row once. Only what `keep` wants stays in memory. */
async function all(what, resource, query, { keep = () => true, options = null } = {}) {
  const seen = new Set();
  const rows = [];
  for (let after = null, more = true; more;) {
    const params = { ...query, limit: 100, ...(after ? { starting_after: after } : {}) };
    const page = await ask(what, () => resource.list(params, ...(options ? [options] : [])));
    must(Array.isArray(page?.data) && typeof page.has_more === 'boolean' && page.data.every((row) => typeof row?.id === 'string'), what);
    const fresh = page.data.filter((row) => !seen.has(row.id));
    for (const row of fresh) { seen.add(row.id); if (keep(row)) rows.push(row); }
    more = page.has_more;
    must(!more || fresh.length, what);
    after = page.data.at(-1)?.id;
  }
  return rows;
}

/** One by its id, or null when Stripe says plainly that there is none. A key of the other mode gets the same 404, with a hint at times: see `read`. */
async function one(what, kind, resource, id, query = {}) {
  try {
    const row = await ask(what, () => resource.retrieve(id, query));
    must(row?.id === id, what);
    return row;
  } catch (err) {
    const { statusCode, code, message = '' } = err.stripe || {};
    if (statusCode === 404 && code === 'resource_missing' && message.startsWith(`No such ${kind}: '${id}'`) && !/similar object exists/i.test(message)) return null;
    throw err;
  }
}

const ofCrewDay = ({ metadata = {} }) => Boolean(metadata.crew_day_booking_id || metadata.crew_day_link_id || metadata.way_in === 'crew_day');

async function chargeOf(stripe, intent, disputes) {
  const what = 'payments';
  dollars(intent, what);
  // The newest try: after one that worked there is no other.
  const charge = intent.latest_charge;
  must(charge === null || typeof charge === 'object', what);
  const captured = cents(intent.amount_received, what);
  must(!captured || charge?.amount_captured === captured, what);
  must(typeof intent.livemode === 'boolean', what);
  const row = { id: charge?.id || null, intent_id: intent.id, live: intent.livemode, intent_status: intent.status, booking_id: intent.metadata?.crew_day_booking_id || null, invoice_id: intent.metadata?.invoice_id || null, created_at: time(intent.created, what),
    amount: cents(intent.amount, what), captured, capturable: cents(intent.amount_capturable, what), fee: null, refunds: [], disputes: [] };
  // A hold that is let go can stand as a "refund" at Stripe. No money went back, since none was taken.
  if (!captured) return row;
  const costs = charge.balance_transaction;
  must(costs === null || typeof costs === 'object', what);
  // It is made when the money is taken, which can be days after the card was asked. Without it neither that day nor the fee is known yet.
  if (costs) row.created_at = time(costs.created, what);
  if (costs?.currency === 'usd') row.fee = cents(costs.fee, what);
  must(Array.isArray(charge.refunds?.data) && typeof charge.refunds.has_more === 'boolean', 'refunds');
  // When one came back stands too deep for the list of payments, so those few are asked for again.
  const again = charge.refunds.has_more || charge.refunds.data.some((r) => DID_NOT.includes(r.status));
  const refunds = again ? await all('refunds', stripe.refunds, { charge: charge.id, expand: ['data.failure_balance_transaction'] }) : charge.refunds.data;
  must(!charge.amount_refunded || refunds.length, 'refunds');
  const mine = disputes.filter((d) => idOf(d.charge) === charge.id);
  must(!charge.disputed || mine.length, 'disputes');
  // Stripe says when a refund came back. Of every other change, and of a dispute's, it gives no date: null.
  const change = (name) => (r) => { dollars(r, name); const back = r.failure_balance_transaction?.created; return { id: r.id, amount: cents(r.amount, name), status: r.status, created_at: time(r.created, name), changed_at: back ? time(back, name) : null }; };
  return { ...row, refunds: refunds.map(change('refunds')), disputes: mine.map(change('disputes')) };
}

function transferOf(row) {
  const what = 'transfers';
  dollars(row, what);
  // The newest ten stand on the transfer itself.
  const back = (row.reversals?.data || []).map((r) => r.created).filter(Number.isSafeInteger);
  return { id: row.id, account_id: idOf(row.destination), wallet_tx_id: row.metadata?.wallet_tx_id || null, amount: cents(row.amount, what), reversed: cents(row.amount_reversed, what), created_at: time(row.created, what), changed_at: back.length ? time(Math.max(...back), what) : null };
}

async function read(stripe, { payments, withdrawals, accounts, since, sent_since: sentSince = since, changed_since: changedSince = null, others = new Map() }) {
  must([payments, withdrawals, accounts].every(Array.isArray), 'records', 'the question is incomplete');
  const secondsOf = (date) => { const at = date === null || date === undefined ? null : Math.floor(Date.parse(date) / 1000); must(at === null || Number.isSafeInteger(at), 'records', 'the question has no valid date'); return at; };
  const [from, sentFrom, changedFrom] = [since, sentSince, changedSince].map(secondsOf);
  const created = (at) => (at === null ? {} : { created: { gte: Math.max(0, at) } });
  const start = from === null ? null : from - HELD;
  let found = 0;
  let missing = 0;
  // A key of another account or of the other mode finds nothing and is told "no such payment" as well. Only one that found something of ours is believed,
  // and five misses before that are enough to stop. Where nothing is asked for and no account is named, nothing can tell: a wrong key then gets
  // three empty lists and no error.
  const believed = (misses) => must(found || missing < misses, 'records', 'nothing that was asked for is there, so the key may be the wrong one');
  const count = (row) => { if (row) found += 1; else missing += 1; believed(5); return row; };

  const asked = new Set(payments.map((p) => p.intent_id).filter(Boolean));
  const intents = await all('payments', stripe.paymentIntents, { ...created(start), expand: WITH_CHARGE.map((path) => `data.${path}`) }, { keep: (intent) => asked.has(intent.id) || (ofCrewDay(intent) && !others.has(intent.id)) });
  found += intents.filter((intent) => asked.has(intent.id)).length;
  // After the payments: whatever they say is disputed has its dispute by now.
  const disputes = new Map();
  const addDisputes = async (query) => { for (const row of await all('disputes', stripe.disputes, query)) disputes.set(row.id, row); };
  if (intents.length) await addDisputes(created(start));
  const there = new Set(intents.map((intent) => intent.id));
  const fetchOne = async (id) => {
    const intent = count(await one('payments', 'payment_intent', stripe.paymentIntents, id, { expand: WITH_CHARGE }));
    there.add(id);
    if (intent) intents.push(intent);
    if (intent?.amount_received) await addDisputes({ payment_intent: id });
  };
  for (const id of [...asked].filter((key) => !there.has(key))) await fetchOne(id);
  const notOurs = new Set();
  const changed = [];
  if (changedFrom !== null) {
    const lately = { ...created(changedFrom), expand: ['data.payment_intent'] };
    const disputed = await all('disputes', stripe.disputes, lately);
    const back = await all('refunds', stripe.refunds, lately);
    for (const [row, bad] of [...disputed.map((d) => [d, true]), ...back.map((b) => [b, DID_NOT.includes(b.status)])]) {
      const id = idOf(row.payment_intent);
      if (!id || there.has(id)) continue; // eslint-disable-line no-continue
      // One of ours that isn't compared for its date (`others`: false) is looked at for a dispute, or for a refund that failed, and for nothing else.
      if (others.has(id) ? !(others.get(id) || bad) : !ofCrewDay(row.payment_intent)) { if (!others.has(id)) notOurs.add(id); continue; } // eslint-disable-line no-continue
      await fetchOne(id);
      changed.push(id);
    }
  }
  const charges = [];
  for (const intent of intents) charges.push(await chargeOf(stripe, intent, [...disputes.values()]));

  const crews = new Set(accounts);
  const named = new Map(withdrawals.filter((w) => w.transfer_id).map((w) => [w.transfer_id, w.wallet_tx_id]));
  const sent = crews.size ? await all('transfers', stripe.transfers, created(sentFrom), { keep: (t) => crews.has(idOf(t.destination)) || named.has(t.id) }) : [];
  found += sent.filter((t) => named.has(t.id)).length;
  const known = new Set(sent.map((t) => t.id));
  for (const id of [...named.keys()].filter((key) => !known.has(key))) {
    const transfer = count(await one('transfers', 'transfer', stripe.transfers, id));
    if (transfer) sent.push(transfer);
  }
  const payouts = [];
  for (const account of crews) {
    for (const row of await all('payouts', stripe.payouts, created(sentFrom), { options: { stripeAccount: account } })) {
      payouts.push({ id: row.id, account_id: account, amount: signed(row.amount, 'payouts'), status: row.status, arrival_date: time(row.arrival_date, 'payouts'), created_at: time(row.created, 'payouts'), changed_at: null });
    }
  }
  believed(1);

  // A withdrawal has one transfer: the one our record names, or the oldest. Another with the same number was sent for nothing that left the wallet, and loses it,
  // so that the check names it and doesn't take the two for one.
  const transfers = sent.map(transferOf).sort((a, b) => named.has(b.id) - named.has(a.id) || Date.parse(a.created_at) - Date.parse(b.created_at));
  const taken = new Set();
  for (const t of transfers) { if (taken.has(t.wallet_tx_id)) t.wallet_tx_id = null; else if (t.wallet_tx_id) taken.add(t.wallet_tx_id); }
  return { charges, transfers, payouts, changed, not_ours: notOurs.size };
}

/**
 * What Stripe has of Crew Days: { charges, transfers, payouts, changed, not_ours, key_live }, in cents and ISO dates. A charge's `created_at` is when its money was taken, and the payment's own
 * date while none was, or Stripe doesn't say it yet.
 * `payments`: [{ intent_id }], `withdrawals`: [{ wallet_tx_id, transfer_id }], `accounts`: the crews' accounts at Stripe,
 * `since`: from when on to look for what nobody asked for, or null for everything. A payment without an intent's id can't be looked up and isn't in the answer.
 * `sent_since`: the same for transfers and payouts. `changed_since`: from when on a dispute or a refund was created to be found by itself, on a payment of any age, or null. `others`: our own
 * payments that aren't asked about, Map(intent's id => whether a refund that went through is looked at too). `changed`: the payments found that way, and `not_ours` how many weren't a Crew Day's.
 * `charges[].live` is Stripe's own word, and `key_live` is whether our key is for real payments.
 * `charges[].id` is null while no card was tried. Throws when anything couldn't be read.
 */
async function bank(question) {
  try {
    return { ...await read(getStripeClient(), question), key_live: /^(sk|rk)_live_/.test(process.env.STRIPE_SECRET_KEY || '') };
  } catch (err) {
    throw new Error(err instanceof Unread ? err.message : 'Stripe\'s records couldn\'t be read in full.');
  }
}

module.exports = { bank };
