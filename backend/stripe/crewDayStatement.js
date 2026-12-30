'use strict';

// Read side of the Crew Day money check. The caller supplies server-side test
// readers for a single reconciliation run. No client construction, job, route
// or payment action. Keep the reader disconnected until separately approved.
// Only the three projections below may leave this module.
function requireFact(ok) {
  if (!ok) throw new Error('Incomplete statement');
}

function id(value) {
  requireFact(typeof value === 'string' && value.length > 0 && value === value.trim());
  return value;
}

function cents(value) {
  requireFact(Number.isSafeInteger(value) && value >= 0);
  return value;
}

function time(seconds) {
  requireFact(Number.isSafeInteger(seconds) && seconds > 0);
  return new Date(seconds * 1000).toISOString();
}

function addUnique(seen, key) {
  requireFact(!seen.has(key));
  seen.add(key);
}

// A truncated page, a repeated cursor or a partial SDK response cannot
// establish absence. Never return the first part of a failed comparison.
async function* rows(source, type, query, options) {
  const resource = source[type + 's'];
  const seen = new Set();
  let cursor;
  do {
    const params = { ...query, limit: 100, ...(cursor ? { starting_after: cursor } : {}) };
    const page = await (options ? resource.list(params, options) : resource.list(params));
    requireFact(Array.isArray(page.data) && typeof page.has_more === 'boolean');
    requireFact(!page.has_more || page.data.length > 0);
    for (const row of page.data) {
      addUnique(seen, id(row.id));
      // Refunds inherit the mode of the charge and need not have a mode field.
      requireFact(row.object === type && (row.livemode === false || (type === 'refund' && row.livemode === undefined)));
      yield row;
    }
    if (!page.has_more) return;
    cursor = page.data.at(-1).id;
  } while (cursor);
}

function money(row) {
  requireFact(row.currency === 'usd');
  return { id: row.id, amount: cents(row.amount), created_at: time(row.created) };
}

async function changes(source, type, charge) {
  const entries = [];
  for await (const row of rows(source, type, { charge })) {
    requireFact(row.charge === charge);
    entries.push({ ...money(row), status: id(row.status) });
  }
  return entries;
}

// An authorized amount is not the amount still available to capture. Read
// each named intent once, even if the charge list has no capture for it.
// Keep a single row per intent so a hold cannot double the recorded charge.
const INTENT_STATES = new Set([
  'requires_payment_method', 'requires_confirmation', 'requires_action',
  'processing', 'requires_capture', 'canceled', 'succeeded',
]);

async function includeIntents(source, known, charges, unlinked) {
  const byIntent = new Map(charges.map(charge => [charge.intent_id, charge]));
  for (const intent of [...known.keys(), ...unlinked]) {
    const expectedCharge = known.get(intent);
    // eslint-disable-next-line no-await-in-loop -- bound the number of simultaneous processor reads
    const row = await source.paymentIntents.retrieve(intent);
    requireFact(row.object === 'payment_intent' && row.id === intent && row.livemode === false);
    requireFact(row.currency === 'usd' && INTENT_STATES.has(row.status));
    const amount = cents(row.amount);
    const capturable = cents(row.amount_capturable);
    const received = cents(row.amount_received);
    const charge = byIntent.get(intent);
    // The pages and the intent must describe the same snapshot. A capture
    // between reads requires a fresh comparison, never a made-up zero.
    requireFact(received === (charge?.captured ?? 0) && received + capturable <= amount);
    requireFact(!expectedCharge || row.latest_charge === expectedCharge);
    requireFact(!charge || row.latest_charge === charge.id);
    requireFact(row.status !== 'succeeded' || received > 0);
    requireFact((row.status === 'requires_capture') === (capturable > 0));
    requireFact(row.status !== 'processing' || received === 0);
    // The comparison can only attribute holds to a local payment. A marked
    // authorization may have reached the bank before we saved that payment.
    // Do not report a complete statement while money is held or in flight.
    if (unlinked.has(intent)) {
      requireFact(capturable === 0 && row.status !== 'processing');
      continue;
    }
    const state = { intent_status: row.status, capturable };
    if (charge) Object.assign(charge, state);
    else charges.push({
      id: row.latest_charge === null ? null : id(row.latest_charge),
      intent_id: intent, booking_id: null, amount, created_at: time(row.created),
      captured: 0, fee: null, refunds: [], disputes: [], ...state,
    });
  }
}

// An authorization may predate both capture and the first local payment.
// Look for marked charges independently of the provided ids, including the
// older link flow. A failed card attempt cannot replace a successful retry.
async function readCharges(source, payments) {
  const known = new Map();
  const byCharge = new Map();
  for (const payment of payments) {
    if (payment.intent_id) {
      requireFact(!known.has(id(payment.intent_id)));
      known.set(payment.intent_id, payment.charge_id || null);
    }
    if (payment.charge_id) {
      requireFact(!byCharge.has(id(payment.charge_id)));
      byCharge.set(payment.charge_id, payment.intent_id || null);
    }
  }

  const charges = [];
  const captured = new Set();
  const unlinked = new Set();
  for await (const row of rows(source, 'charge', { expand: ['data.balance_transaction'] })) {
    const intent = row.payment_intent;
    const booking = row.metadata?.crew_day_booking_id;
    if (!known.has(intent) && !byCharge.has(row.id) && !booking && !row.metadata?.crew_day_link_id) continue;
    requireFact(!byCharge.has(row.id) || byCharge.get(row.id) === intent);
    if (!cents(row.amount_captured)) {
      if (!known.has(intent) && row.status !== 'failed') unlinked.add(id(intent));
      continue;
    }
    requireFact(row.status === 'succeeded' && row.amount_captured <= row.amount);
    requireFact(!known.get(intent) || known.get(intent) === row.id);
    addUnique(captured, id(intent));
    const balance = row.balance_transaction;
    if (balance !== null) requireFact(balance.currency === 'usd' && balance.source === row.id);
    const refunds = await changes(source, 'refund', row.id);
    const disputes = await changes(source, 'dispute', row.id);
    requireFact(typeof row.disputed === 'boolean' && (!row.disputed || disputes.length > 0));
    const returned = refunds.filter(r => r.status === 'succeeded').reduce((sum, r) => sum + r.amount, 0);
    requireFact(returned === cents(row.amount_refunded) && returned <= row.amount_captured);
    charges.push({ ...money(row), intent_id: intent, booking_id: booking ? id(booking) : null,
      captured: row.amount_captured, fee: balance === null ? null : cents(balance.fee), refunds, disputes });
  }
  // A successful retry can appear on either side of an older attempt.
  for (const intent of captured) unlinked.delete(intent);
  await includeIntents(source, known, charges, unlinked);
  return charges;
}

async function read(source, { payments, withdrawals, accounts, since }) {
  requireFact([payments, withdrawals, accounts].every(Array.isArray));
  const start = since === null ? 0 : Math.floor(Date.parse(since) / 1000);
  requireFact(Number.isSafeInteger(start) && start >= 0);
  const named = new Map();
  const byWallet = new Map();
  for (const row of withdrawals) {
    if (!row.transfer_id) continue;
    requireFact(!named.has(id(row.transfer_id)));
    named.set(row.transfer_id, id(row.wallet_tx_id));
    requireFact(!byWallet.has(row.wallet_tx_id));
    byWallet.set(row.wallet_tx_id, row.transfer_id);
  }
  requireFact(!withdrawals.length || accounts.length > 0);
  const charges = await readCharges(source, payments);
  const transfers = [];
  const payouts = [];
  const wallets = new Set();
  const crews = new Set();
  for (const account of accounts) {
    requireFact(/^acct_[A-Za-z0-9]+$/.test(id(account)));
    addUnique(crews, account);
    // The window is a floor for discovery. Older named withdrawals still
    // need comparison. A transfer without our reference is a difference.
    for await (const row of rows(source, 'transfer', { destination: account })) {
      requireFact(row.destination === account);
      requireFact(Number.isSafeInteger(row.created) && row.created > 0);
      if (row.created < start && !named.has(row.id)) continue;
      const wallet = row.metadata?.wallet_tx_id || null;
      if (wallet) {
        addUnique(wallets, id(wallet));
        requireFact(!byWallet.has(wallet) || byWallet.get(wallet) === row.id);
      }
      requireFact(!named.has(row.id) || named.get(row.id) === wallet);
      requireFact(cents(row.amount_reversed) <= row.amount);
      transfers.push({ ...money(row), account_id: account, wallet_tx_id: wallet, reversed: row.amount_reversed });
    }
    // Payouts belong to the connected account. The local ledger includes
    // its full payout history, independently of the date of the first visit.
    for await (const row of rows(source, 'payout', {}, { stripeAccount: account })) {
      payouts.push({ ...money(row), account_id: account, status: id(row.status), arrival_date: time(row.arrival_date) });
    }
  }
  return { charges, transfers, payouts };
}

function crewDayStatement(source) {
  return async (scope) => {
    try {
      return await read(source, scope);
    } catch {
      // The existing caller logs the error message. Do not pass through any
      // provider text, account references or partial financial information.
      throw new Error('The Crew Day statement could not be read in full.');
    }
  };
}

module.exports = { crewDayStatement };
