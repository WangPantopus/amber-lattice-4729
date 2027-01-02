'use strict';

/**
 * Money whose owner or outcome nobody knows, in one list for staff: what it is, how much, since when, what the bank says, who has it, and how it ended.
 * On /app/admin/handovers beside the other things to look at (routes/paymentOps.js, /open-money).
 *
 *  - What is unresolved is read from the payments, refunds, withdrawals and Stripe's messages themselves, each time. Nothing has to be reported for it, and
 *    what clears up by itself leaves the list.
 *  - Two things have no such trace, so they are written down when they happen: a payment at Stripe that we have no record of (noteUnknown), and a hold whose
 *    records contradict each other (report, by services/marketplace/holdWatchman.js and services/deals/spend/taskWatchman.js).
 *  - Who has one and what they wrote is a row of GigIncident with the type 'money_case', one for each `subject` (payment:<id>, withdrawal:<id>, refund:<id>,
 *    event:<id>, intent:<Stripe's id>). Never on the payment: several money paths write its whole metadata.
 *
 * Nothing here charges a card, lets a hold go, or gives money back. "Resolved" is what a person says: one that is still the same for us stays in sight below,
 * and comes back by itself when something else becomes wrong with it. Two who press at once: a change is made only on the row as it was read.
 */

const db = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { soldBy } = require('./walletOrigins');

const TYPE = 'money_case';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MOST = 200;
/** How long a resolved one stays in sight. One that is still the same for us stays longer. */
const RESOLVED_SHOWN = 14 * DAY;
/** Stripe sends a message again for three days. Older ones than this belong to no open question. */
const EVENTS_BACK = 60 * DAY;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUBJECT = /^(?:(payment|withdrawal|refund|event):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})|(intent):(pi_[A-Za-z0-9_]{1,200}))$/;

const KINDS = {
  capture_unknown: { title: 'A charge began, and nobody knows how it ended', next: 'The payout job asks Stripe each hour. If Stripe says it was charged and this stays here, our record never heard of it.' },
  payout_stuck: { title: 'Charged, and the payee’s share is stuck', next: 'The payout job tries again each hour. Their wallet may or may not have it already: look there before anything is paid by hand.' },
  hold_over: { title: 'A card hold that is past its end', next: 'We still count it as held. If Stripe says it’s gone, nobody was charged, and the seller isn’t paid for it.' },
  hold_left: { title: 'A card hold that nobody charged', next: 'It should have been charged at once. It lapses after seven days, and then the seller is never paid.' },
  not_charged: { title: 'A finished task whose card wasn’t charged', next: 'The poster confirmed the work and the charge didn’t go through. The helper isn’t paid until it does.' },
  hold_stopped: { title: 'A hold that nobody had allowed, still on the card', next: 'Automatic holds stopped because of it. Look at the sale before the hold is let go.' },
  hold_unclear: { title: 'A hold whose records contradict each other', next: 'The payment and the purchase or booking it was for don’t agree. Look at both, and at Stripe, before anything is let go or charged.' },
  withdrawal_unknown: { title: 'A withdrawal that left the wallet, with no transfer recorded', next: 'The payout job settles these each hour: it finds the transfer, sends it, or gives the money back. Never send it by hand before Stripe’s list was looked at.' },
  refund_open: { title: 'A refund that isn’t through', next: 'Until it is, the payment is neither given back nor paid out.' },
  event_failed: { title: 'A message from Stripe that we couldn’t take in', next: 'Stripe sends it again for three days. What it says may be missing on our side.' },
  unknown_held: { title: 'Stripe holds a card for a payment we have no record of', next: 'Somebody may see this hold at their bank, and nothing of ours would ever charge it or let it go.' },
  unknown_taken: { title: 'Stripe took a payment we have no record of', next: 'Somebody was charged, and nothing of ours knows what for. Nobody is paid for it until it is found out.' },
};
const SOLD = {
  task: 'A task', tip: 'A tip', invoice: 'An invoice', pay_link: 'A payment link', invoice_tip: 'A tip on an invoice', booking: 'A booking', booking_deposit: 'A booking deposit', booking_tip: 'A tip on a booking', package: 'A package',
  plan_spot: 'A spot in a plan', plan_bill: 'A plan’s bill', plan_tip: 'A tip in a plan', catalog_order: 'A shop order', catalog_item: 'A shop item', gift_card: 'A gift card', marketplace_order: 'A Marketplace sale', dispatch: 'A request',
  cancellation_fee: 'A cancellation fee', donation: 'A donation', gift: 'A gift',
};

const fail = (code, message, statusCode = 409) => Object.assign(new Error(message), { code, statusCode });
const unavailable = (what, error) => Object.assign(new Error(`Money cases: ${what} could not be read or saved: ${error?.message || 'no answer'}`), { statusCode: 503, code: 'UNAVAILABLE' });
const rows = async (query, what) => { const { data, error } = await query; if (error) throw unavailable(what, error); return data || []; };
const same = (a, b) => Boolean(a) && Boolean(b) && String(a) === String(b);
const parsed = (text) => { try { return JSON.parse(text) || {}; } catch { return {}; } };
const keyOf = (subject) => { const [, table, id, intent, intentId] = SUBJECT.exec(String(subject || '')) || []; return table || intent ? { table: table || intent, id: id || intentId } : null; };
const logOf = (row) => { const { log } = parsed(row?.resolution); return Array.isArray(log) ? log : []; };
const latest = (...at) => at.filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b)).pop() || null;

// ── What is unresolved right now ───────────────────────────────

const PAYMENT = 'id, gig_id, payer_id, payee_id, is_guest, amount_total, amount_to_payee, currency, payment_status, payment_type, sold_type, stripe_payment_intent_id, cooling_off_ends_at, payout_after, authorization_expires_at, held_at, created_at, updated_at, meta_type:metadata->>type, gig_fee:metadata->gig_fee, hold_stopped_at:metadata->>hold_stopped_at';
const ofPayment = (kind, payment, { since, cents = payment.amount_total }) => ({
  subject: `payment:${payment.id}`, kind, cents, currency: payment.currency, since, sold: SOLD[soldBy(payment)] || null, payer_id: payment.payer_id, payee_id: payment.payee_id, guest: Boolean(payment.is_guest),
  gig_id: payment.gig_id, payment_id: payment.id, intent_id: payment.stripe_payment_intent_id,
});

/** Everything that our own records leave open, by subject. `only`: one of them. `more`: a kind had more than fit. */
async function problems(only = null, now = Date.now()) {
  const found = new Map();
  let more = false;
  const ago = (ms) => new Date(now - ms).toISOString();
  const wants = (table) => !only || only.table === table;
  const one = (query, column = 'id') => (only ? query.eq(column, only.id) : query);
  const add = (list) => { if (list.length >= MOST) more = true; for (const item of list) if (!found.has(item.subject)) found.set(item.subject, item); };
  const payments = (what, make) => rows(make(one(db.from('Payment').select(PAYMENT))).limit(MOST), what);
  const reads = [];
  if (wants('payment')) {
    reads.push(
      payments('captures', (q) => q.eq('payment_status', 'capture_pending').lte('updated_at', ago(30 * MINUTE)).order('updated_at')).then((list) => list.map((p) => ofPayment('capture_unknown', p, { since: p.updated_at }))),
      payments('payouts', (q) => q.in('payment_status', ['transfer_scheduled', 'transfer_pending']).lte('updated_at', ago(30 * MINUTE)).order('updated_at')).then((list) => list.map((p) => ofPayment('payout_stuck', p, { since: p.updated_at, cents: p.amount_to_payee ?? p.amount_total }))),
      // As routes/paymentOps.js counts them: what waits for its visit or plan, or for the bank's dispute, isn't stuck.
      payments('waiting payouts', (q) => q.eq('payment_status', 'captured_hold').lte('cooling_off_ends_at', ago(2 * HOUR)).or(`payout_after.is.null,payout_after.lte."${ago(2 * HOUR)}"`).or('dispute_id.is.null,dispute_status.eq.won').order('cooling_off_ends_at'))
        .then((list) => list.map((p) => ofPayment('payout_stuck', p, { since: latest(p.cooling_off_ends_at, p.payout_after), cents: p.amount_to_payee ?? p.amount_total }))),
      payments('stopped holds', (q) => q.eq('payment_status', 'authorized').not('metadata->>hold_stopped_at', 'is', null).order('created_at')).then((list) => list.map((p) => ofPayment('hold_stopped', p, { since: p.hold_stopped_at }))),
      rows((only ? db.from('Gig').select('id, payment_id, owner_confirmed_at').eq('payment_id', only.id) : db.from('Gig').select('id, payment_id, owner_confirmed_at').not('payment_id', 'is', null))
        .eq('payment_status', 'authorized').lte('owner_confirmed_at', ago(30 * MINUTE)).order('owner_confirmed_at').limit(MOST), 'confirmed tasks').then(async (gigs) => {
        const held = await byId('Payment', PAYMENT, gigs.map((gig) => gig.payment_id));
        return gigs.filter((gig) => held.get(gig.payment_id)?.payment_status === 'authorized').map((gig) => ofPayment('not_charged', held.get(gig.payment_id), { since: gig.owner_confirmed_at }));
      }),
      payments('ended holds', (q) => q.eq('payment_status', 'authorized').lte('authorization_expires_at', ago(6 * HOUR)).order('authorization_expires_at')).then((list) => list.map((p) => ofPayment('hold_over', p, { since: p.authorization_expires_at }))),
      // These are charged the moment the card is held. (A shop order, a request, a booking and a Marketplace sale wait for somebody's yes.)
      payments('left holds', (q) => q.eq('payment_status', 'authorized').lte('updated_at', ago(HOUR)).or('sold_type.in.(invoice,pay_link,invoice_tip,package,gift_card,gift,plan_spot,plan_bill,plan_tip),metadata->>type.in.(invoice_payment,gift_card,support_train_gift_fund,plan_payment,plan_check,plan_tip)').order('updated_at'))
        .then((list) => list.map((p) => ofPayment('hold_left', p, { since: p.held_at || p.updated_at }))),
    );
  }
  if (wants('withdrawal')) {
    reads.push(rows(one(db.from('WalletTransaction').select('id, user_id, amount, currency, created_at')).eq('type', 'withdrawal').is('stripe_transfer_id', null).neq('status', 'reversed').lte('created_at', ago(90 * MINUTE)).order('created_at').limit(MOST), 'withdrawals')
      .then((list) => list.map((tx) => ({ subject: `withdrawal:${tx.id}`, kind: 'withdrawal_unknown', cents: Number(tx.amount), currency: tx.currency, since: tx.created_at, payee_id: tx.user_id }))));
  }
  if (wants('refund')) {
    reads.push(rows(one(db.from('PaymentRefundRequest').select(`id, amount_cents, currency, created_at, provider_refund_id, payment:payment_id(${PAYMENT})`)).in('status', ['pending', 'requires_action']).lte('created_at', ago(HOUR)).order('created_at').limit(MOST), 'refunds')
      .then((list) => list.map((r) => ({ ...(r.payment ? ofPayment('refund_open', r.payment, {}) : {}), subject: `refund:${r.id}`, kind: 'refund_open', cents: r.amount_cents, currency: r.currency, since: r.created_at, refund_id: r.provider_refund_id }))));
  }
  if (wants('event')) {
    reads.push(rows(one(db.from('StripeWebhookEvent').select('id, event_type, created_at, stripe_event_id, object_id:event_data->object->>id, intent_id:event_data->object->>payment_intent, amount:event_data->object->amount, currency:event_data->object->>currency'))
      .eq('processed', false).or('event_type.like.payment_intent.*,event_type.like.charge.*,event_type.like.refund.*,event_type.like.transfer.*,event_type.like.payout.*').lte('created_at', ago(HOUR)).gte('created_at', ago(EVENTS_BACK)).order('created_at').limit(MOST), 'messages')
      .then((list) => list.map((e) => ({ subject: `event:${e.id}`, kind: 'event_failed', cents: Number.isSafeInteger(e.amount) ? e.amount : null, currency: e.currency, since: e.created_at, event: `${e.event_type} (${e.stripe_event_id})`, intent_id: e.intent_id || (String(e.object_id).startsWith('pi_') ? e.object_id : null) }))));
  }
  for (const list of await Promise.all(reads)) add(list);
  return { found, more };
}

async function byId(table, columns, ids) {
  const wanted = [...new Set(ids.filter(Boolean))];
  const out = new Map();
  for (let i = 0; i < wanted.length; i += 100) for (const row of await rows(db.from(table).select(columns).in('id', wanted.slice(i, i + 100)), table)) out.set(row.id, row);
  return out;
}

/** What was written down when it happened, as it is now: null once a payment of ours knows it, or its hold is gone. */
async function written(list) {
  const out = new Map();
  const notes = list.map((row) => ({ row, note: parsed(row.description), key: keyOf(row.subject) }));
  const held = await byId('Payment', PAYMENT, notes.filter((one) => one.note.kind === 'hold_unclear' && one.key.table === 'payment').map((one) => one.key.id));
  const intents = notes.filter((one) => one.key.table === 'intent').map((one) => one.key.id);
  const known = new Set();
  for (let i = 0; i < intents.length; i += 100) for (const row of await rows(db.from('Payment').select('stripe_payment_intent_id').in('stripe_payment_intent_id', intents.slice(i, i + 100)), 'payments')) known.add(row.stripe_payment_intent_id);
  for (const { row, note, key } of notes) {
    if (key.table === 'intent') {
      if (!known.has(key.id)) out.set(row.subject, { subject: row.subject, kind: note.kind, cents: note.cents, currency: note.currency, since: note.since, sold: null, payer_id: note.payer_id, payee_id: note.payee_id, gig_id: note.gig_id, intent_id: key.id });
    } else if (note.kind === 'hold_unclear') {
      const payment = held.get(key.id);
      if (!payment) out.set(row.subject, { subject: row.subject, kind: note.kind, cents: note.cents, since: note.since, payment_id: key.id });
      else if (!['canceled', 'failed', 'refunded_full'].includes(payment.payment_status)) out.set(row.subject, ofPayment('hold_unclear', payment, { since: note.since }));
    }
  }
  return out;
}

// ── For staff ──────────────────────────────────────────────────

const staff = () => require('./crewDay/caseFile').staff();
const ours = (columns = '*') => db.from('GigIncident').select(columns).eq('type', TYPE);

/**
 * The open ones, the oldest first, then the resolved ones of the last two weeks and those that are still the same for us. `find`: one of them, by its subject.
 * `more`: some kind has more than fit, and they come up as these are settled.
 */
async function list({ adminId, find = null }, now = Date.now()) {
  const only = find ? keyOf(find) : null;
  if (find && !only) throw fail('NOT_FOUND', 'This could not be found.', 404);
  const [{ found, more }, kept, team] = await Promise.all([
    problems(only, now),
    // (Dismissed: Stripe let it go before anybody looked.)
    only ? rows(ours().eq('subject', find).neq('status', 'dismissed'), 'list')
      : Promise.all([rows(ours().eq('status', 'open').order('created_at').limit(1000), 'list'), rows(ours().eq('status', 'resolved').order('resolved_at', { ascending: false }).limit(1000), 'list')]).then((two) => two.flat()),
    staff(),
  ]);
  const cases = new Map(kept.map((row) => [row.subject, row]));
  /** What our own records still say, whatever somebody wrote about it. */
  const live = new Set(found.keys());
  for (const [subject, problem] of await written(kept)) if (!found.has(subject)) found.set(subject, problem);
  const items = [];
  for (const subject of new Set([...found.keys(), ...cases.keys()])) {
    const problem = found.get(subject) || null;
    const row = cases.get(subject) || null;
    const was = parsed(row?.description);
    const isOpen = row ? row.status === 'open' || Boolean(problem && problem.kind !== was.kind) : true;
    // It cleared up, and nobody had it.
    if (isOpen && !problem && !row.owner_user_id) continue;
    if (!isOpen && !live.has(subject) && Date.parse(row.resolved_at) < now - RESOLVED_SHOWN && !only) continue;
    items.push({ problem, row, was, isOpen, still: live.has(subject) });
  }
  const people = await byId('User', 'id, name, username', items.flatMap(({ problem, was }) => [problem?.payer_id || was.payer_id, problem?.payee_id || was.payee_id]).filter((id) => UUID.test(String(id))));
  const name = (id) => { const person = people.get(id); return person ? person.name || person.username || 'No name' : null; };
  const member = (id) => team.find((one) => same(one.id, id))?.name || 'Former staff';
  const view = ({ problem, row, was, isOpen, still }) => {
    const what = { ...was, ...(problem || {}) };
    // Resolved before, and now something else is wrong with it: nobody has it.
    const owner = row?.status === 'open' ? row.owner_user_id : null;
    const kind = KINDS[what.kind] || { title: 'Money that nobody could place', next: '' };
    return {
      subject: problem?.subject || row.subject, kind: what.kind, state: isOpen ? 'open' : 'resolved', title: kind.title, next: isOpen && problem ? kind.next : null,
      /** Open, and nothing is wrong any more; resolved, and our records still say the same. */
      cleared: isOpen && !problem, still: !isOpen && still, sold: what.sold || null, amount_cents: what.cents ?? null, currency: String(what.currency || 'usd').toLowerCase(), since: what.since || row?.created_at || null,
      payer: name(what.payer_id) || (what.guest ? 'A guest' : null), payee: name(what.payee_id), gig_id: what.gig_id || null, payment_id: what.payment_id || null, intent_id: what.intent_id || null, event: what.event || null,
      owner: owner ? { id: owner, name: member(owner), you: same(owner, adminId) } : null,
      log: logOf(row).map((step) => ({ did: step.did, by: member(step.by), at: step.at, note: step.note || null })),
      can: !isOpen ? ['reopen'] : [...(same(owner, adminId) ? [] : ['take']), ...(!owner || same(owner, adminId) ? ['resolve'] : [])],
    };
  };
  const at = (one) => Date.parse(one.since) || 0;
  const all = items.map(view);
  return { open: all.filter((one) => one.state === 'open').sort((a, b) => at(a) - at(b)), resolved: all.filter((one) => one.state === 'resolved').sort((a, b) => at(b) - at(a)), more };
}

async function oneOf(subject, adminId) {
  const { open, resolved } = await list({ adminId, find: subject });
  const item = open[0] || resolved[0];
  if (!item) throw fail('GONE', 'This has cleared up by itself. It isn’t on the list any more.');
  return item;
}
const rowOf = async (subject) => (await rows(ours().eq('subject', subject), 'case'))[0] || null;
/** What the row keeps of it, for when our records don't show it any more. */
async function snapshot(subject) {
  const only = keyOf(subject);
  const { found } = await problems(only);
  const row = await rowOf(subject);
  const problem = found.get(subject) || (row ? (await written([row])).get(subject) : null);
  return problem ? JSON.stringify(Object.fromEntries(Object.entries(problem).filter(([key, value]) => key !== 'subject' && value != null))) : null;
}
/** The row that keeps who has it. Made when somebody first does something with it; the same press twice makes one. */
async function ensure(subject, description) {
  const before = await rowOf(subject);
  if (before) return before;
  const { data, error } = await db.from('GigIncident').insert({ type: TYPE, status: 'open', subject, description }).select('*').single();
  if (!error) return data;
  const now = error.code === '23505' ? await rowOf(subject) : null;
  if (!now) throw unavailable('case', error);
  return now;
}
/** Writes only on the row as it was read: the same state, person and end. Null when somebody was faster. */
async function change(row, values) {
  let query = db.from('GigIncident').update(values).eq('id', row.id).eq('type', TYPE).eq('status', row.status);
  query = row.owner_user_id ? query.eq('owner_user_id', row.owner_user_id) : query.is('owner_user_id', null);
  query = row.resolved_at ? query.eq('resolved_at', row.resolved_at) : query.is('resolved_at', null);
  const { data, error } = await query.select('*').maybeSingle();
  if (error) throw unavailable('change', error);
  return data;
}
const step = (row, did, adminId, note = null) => JSON.stringify({ log: [...logOf(row), { did, by: adminId, at: new Date().toISOString(), ...(note ? { note } : {}) }] });
const nowWith = async (row) => fail('CHANGED', row?.owner_user_id ? `${(await staff()).find((one) => same(one.id, row.owner_user_id))?.name || 'Somebody else'} has this one.` : 'This has changed. Look at it again.');

/** Nobody has it, or `from` does and hands it over by word of mouth: what the page showed. Two who press at once: one has it, the other reads who. */
async function take({ subject, adminId, from = null }) {
  const item = await oneOf(subject, adminId);
  if (item.state !== 'open') throw fail('CLOSED', 'This is resolved already.');
  const description = await snapshot(subject);
  const row = await ensure(subject, description);
  if (row.status === 'open' && same(row.owner_user_id, adminId)) return row;
  if (row.status === 'open' && row.owner_user_id && !same(row.owner_user_id, from)) throw await nowWith(row);
  const given = await change(row, { owner_user_id: adminId, status: 'open', resolved_at: null, resolved_by: null, ...(description ? { description } : {}), resolution: step(row, 'taken', adminId) });
  if (given) return given;
  const now = await rowOf(subject);
  if (now?.status === 'open' && same(now.owner_user_id, adminId)) return now; // the same press twice
  throw await nowWith(now);
}

/** How it ended, for staff alone. `kind`: what the page showed: something else may have become wrong meanwhile. It moves no money. */
async function resolve({ subject, adminId, note, kind }) {
  const say = String(note || '').trim();
  if (say.length < 5 || say.length > 500) throw fail('NOTE', 'Write how it ended, in 5 to 500 letters.', 400);
  const again = (row) => { const last = logOf(row).pop(); return row?.status === 'resolved' && same(row.resolved_by, adminId) && last?.did === 'resolved' && last.note === say; };
  const item = await oneOf(subject, adminId);
  const before = await rowOf(subject);
  if (item.state !== 'open') { if (again(before)) return before; throw fail('CLOSED', 'This is resolved already.'); }
  if (item.kind !== kind) throw fail('CHANGED', 'This has changed. Look at it again.');
  const description = await snapshot(subject);
  const row = before || await ensure(subject, description);
  if (row.status === 'open' && row.owner_user_id && !same(row.owner_user_id, adminId)) throw await nowWith(row);
  const done = await change(row, { owner_user_id: adminId, status: 'resolved', resolved_at: new Date().toISOString(), resolved_by: adminId, ...(description ? { description } : {}), resolution: step(row, 'resolved', adminId, say) });
  if (done) return done;
  const now = await rowOf(subject);
  if (again(now)) return now;
  throw await nowWith(now);
}

/** It wasn't over after all: whoever says so has it. */
async function reopen({ subject, adminId }) {
  const row = await rowOf(subject);
  if (!row) throw fail('NOT_FOUND', 'This could not be found.', 404);
  if (row.status === 'open') { if (same(row.owner_user_id, adminId)) return row; throw await nowWith(row); }
  const done = await change(row, { owner_user_id: adminId, status: 'open', resolved_at: null, resolved_by: null, resolution: step(row, 'reopened', adminId) });
  if (done) return done;
  const now = await rowOf(subject);
  if (now?.status === 'open' && same(now.owner_user_id, adminId)) return now;
  throw await nowWith(now);
}

// ── What the bank says ─────────────────────────────────────────

const money = (cents, currency = 'usd') => (Number(cents) / 100).toLocaleString('en-US', { style: 'currency', currency: String(currency).toUpperCase() });
function intentWords(intent) {
  const charge = intent.latest_charge && typeof intent.latest_charge === 'object' ? intent.latest_charge : null;
  if (intent.status === 'succeeded') {
    const back = charge?.amount_refunded || 0;
    return `Charged: ${money(intent.amount_received, intent.currency)}.${back ? ` ${money(back, intent.currency)} of it went back.` : ' Nothing went back.'}${charge?.disputed ? ' The customer disputes it.' : ''}`;
  }
  if (intent.status === 'requires_capture') return `Held, not charged: ${money(intent.amount_capturable ?? intent.amount, intent.currency)}.`;
  if (intent.status === 'canceled') return 'Nothing is held, and nothing was charged.';
  if (intent.status === 'processing') return 'The bank is still working on it.';
  return 'Not held and not charged: the customer didn’t finish paying.';
}
/** When a hold that still stands ends, or null. */
const holdUntil = (intent) => { const at = intent.status === 'requires_capture' && intent.latest_charge?.payment_method_details?.card?.capture_before; return at ? new Date(at * 1000).toISOString() : null; };
const REFUND = { succeeded: 'The refund went through.', pending: 'The refund is on its way.', requires_action: 'The refund waits for the customer.', failed: 'The refund failed.', canceled: 'The refund was canceled.' };

/** Stripe's own answer, asked at this moment. It only reads. { text, asked_at, known, until }: `known` is false when Stripe couldn't say, `until`
 * is when a hold that stands ends. */
async function bank(subject) {
  const key = keyOf(subject);
  if (!key) throw fail('NOT_FOUND', 'This could not be found.', 404);
  const stripe = require('../stripe/getStripeClient').getStripeClient();
  const said = (text, known = true, until = null) => ({ text, known, until, asked_at: new Date().toISOString() });
  const { found } = await problems(key);
  const row = await rowOf(subject);
  const item = { ...parsed(row?.description), ...(found.get(subject) || {}), ...(key.table === 'intent' ? { intent_id: key.id } : {}) };
  if (key.table === 'payment' && !item.intent_id) item.intent_id = (await byId('Payment', 'id, stripe_payment_intent_id', [key.id])).get(key.id)?.stripe_payment_intent_id;
  try {
    if (key.table === 'withdrawal') {
      const [tx] = await rows(db.from('WalletTransaction').select('*').eq('id', key.id), 'withdrawal');
      const account = tx?.metadata?.stripe_account_id;
      if (!account) return said('We have no Stripe account for this withdrawal, so Stripe can’t be asked.', false);
      const transfer = await require('./walletService').findWithdrawalTransfer(stripe, tx, account);
      return transfer === undefined ? said('Stripe’s list couldn’t be read to its end.', false)
        : transfer ? said(`Sent: ${money(transfer.amount, transfer.currency)}, transfer ${transfer.id}.${transfer.reversed ? ' It was taken back.' : ''}`) : said('Stripe has no such transfer: nothing was sent.');
    }
    const parts = [];
    let until = null;
    if (item.refund_id) parts.push(REFUND[(await stripe.refunds.retrieve(item.refund_id)).status] || 'Stripe knows the refund.');
    else if (key.table === 'refund') parts.push('We have no Stripe number for this refund.');
    if (item.intent_id) {
      const intent = await stripe.paymentIntents.retrieve(item.intent_id, { expand: ['latest_charge'] });
      parts.push(intentWords(intent));
      until = holdUntil(intent);
    }
    return parts.length ? said(parts.join(' '), true, until) : said('We have no Stripe number for it, so Stripe can’t be asked.', false);
  } catch (err) {
    if (err.statusCode === 503 && err.code === 'UNAVAILABLE') throw err;
    if (err.code === 'resource_missing') return said('Stripe doesn’t know it.');
    logger.warn('Money case: Stripe was not read', { subject, error: err.message });
    return said('Stripe can’t be reached right now.', false);
  }
}

// ── Written down when it happens ───────────────────────────────

/**
 * Something that our records can't show by themselves. Said again, it changes nothing; one that was resolved comes back only when something else is wrong
 * with it. Never throws: whoever finds it has sent its own alarm, and goes on.
 */
async function report(subject, problem) {
  try {
    if (!keyOf(subject)) return;
    const description = JSON.stringify({ since: new Date().toISOString(), ...Object.fromEntries(Object.entries(problem).filter(([, value]) => value != null && value !== '')) });
    const row = await ensure(subject, description);
    if (parsed(row.description).kind === problem.kind) return;
    await change(row, row.status === 'open' ? { description } : { description, status: 'open', owner_user_id: null, resolved_at: null, resolved_by: null });
  } catch (err) { logger.error('Unresolved money is not on the staff’s list', { subject, kind: problem?.kind, error: err.message }); }
}

/**
 * Stripe says that money is held or was taken. If it is one of ours (every payment we make says who pays) and no payment of ours knows it, staff read it. Asked
 * at Stripe once more: whoever found it a moment ago may have let it go. After the message was handled (stripe/stripeWebhooks.js); never throws.
 * `checked`: whoever calls has ruled out that the hold is being made again.
 */
async function noteUnknown(seen, { checked = false } = {}) {
  try {
    if (!seen?.id || !seen.metadata?.payer_id) return;
    const known = async () => (await rows(db.from('Payment').select('id').eq('stripe_payment_intent_id', seen.id).limit(1), 'payment')).length > 0;
    if (await known()) return;
    const intent = await require('../stripe/getStripeClient').getStripeClient().paymentIntents.retrieve(seen.id).catch(() => seen);
    const kind = { succeeded: 'unknown_taken', requires_capture: 'unknown_held' }[intent.status];
    // A hold that is being made again for a task replaces the one before it: services/gigHoldRenewal.js keeps or lets it go.
    if (!kind || (kind === 'unknown_held' && seen.metadata.renews_hold && !checked) || await known()) return;
    const { payer_id: payer, payee_id: payee, gig_id: gig } = seen.metadata;
    logger.error('Stripe has a payment that no record of ours knows', { intentId: seen.id, kind });
    await report(`intent:${seen.id}`, { kind, cents: kind === 'unknown_taken' ? intent.amount_received : intent.amount_capturable ?? intent.amount, currency: intent.currency, since: Number.isFinite(intent.created) ? new Date(intent.created * 1000).toISOString() : null,
      payer_id: UUID.test(payer) ? payer : null, payee_id: UUID.test(payee) ? payee : null, gig_id: UUID.test(gig) ? gig : null, guest: String(payer).startsWith('guest:') || null });
  } catch (err) { logger.error('A payment at Stripe could not be looked up for the staff’s list', { intentId: seen?.id, error: err.message }); }
}
/** Stripe let it go: nobody has to look any more, unless somebody is already. Never throws. */
async function noteGone(intent) {
  try {
    if (!intent?.id || !intent.metadata?.payer_id) return;
    const row = await rowOf(`intent:${intent.id}`);
    if (row?.status === 'open' && !row.owner_user_id) await change(row, { status: 'dismissed', resolved_at: new Date().toISOString() });
  } catch (err) { logger.warn('A hold that ended stays on the staff’s list', { intentId: intent?.id, error: err.message }); }
}

module.exports = { list, oneOf, take, resolve, reopen, bank, report, noteUnknown, noteGone };
