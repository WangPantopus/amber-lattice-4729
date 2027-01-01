'use strict';

/**
 * One sponsor for one Crew Day (docs/product/crew-day/credits-and-ways-to-pay.md): somebody pays a fixed price, homes get a credit and the crew a bonus. For staff,
 * who write down what really happened at the bank. Nothing here charges a sponsor or sends one money.
 *
 *  - Its sums are a setting (CREW_DAY_SPONSOR_TERMS) that is kept with the sponsor when it is set up. While it is empty there is none.
 *  - The offer shows only once the money arrived, and only when it pays for every credit, every bonus, what collecting it cost and Pantopus's work.
 *  - What nobody used goes back to the sponsor. What Pantopus keeps is its work and what was left by the price, never an unused credit.
 *  - When a sponsor takes its money back, places nobody has are gone, and a home that was promised a credit keeps it: Pantopus pays that.
 *  - The sponsor is named to homes and the crew. It learns how many homes got a credit, never which, and it moves no crew and no day up anywhere.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const funds = require('./funds');
const rules = require('./rules');
const store = require('./store');
const switches = require('./switches');

const { CrewDayError } = rules;
const m = rules.formatReceipt;
const signed = (cents) => (cents < 0 ? `-${m(-cents)}` : m(cents));
const KEYS = { price: 'price_cents', home: 'home_cents', crew: 'crew_cents', places: 'places', coordination: 'coordination_cents', fee_bp: 'fee_bp', fee_fixed: 'fee_fixed_cents' };
const MAY_JOIN = ['draft', 'awaiting_crew', 'pending_review', 'open'];
const UUID = /^[0-9a-f-]{36}$/i;
const refuse = (status, code, text, extra) => new CrewDayError(status, code, text, extra);
const bad = (text, field) => refuse(422, 'VALIDATION', text, { field });
const mustBeOn = () => { if (!switches.on('sponsor')) throw refuse(404, 'NOT_FOUND', 'This isn\'t available.'); };
const letter = (n) => (n < 26 ? String.fromCharCode(65 + n) : `${letter(Math.floor(n / 26) - 1)}${String.fromCharCode(65 + (n % 26))}`);

/**
 * A sponsor pays once. Its payment has one fixed ref, so two people who write it down at the same moment are one entry, and the bank's own reference is its note.
 * Entries from before have the bank's reference as their ref.
 */
const PAYMENT = 'payment';
const bankRef = (entry) => (entry.kind === 'funded' && entry.ref === PAYMENT && entry.note) || entry.ref;

/** Pure: what a price is made of, to the cent. `collection`: what collecting it really cost; without it, what the setting expects. */
function sumsOf(terms, collection = null) {
  const cost = collection ?? Math.round((terms.price_cents * terms.fee_bp) / 10000) + terms.fee_fixed_cents;
  const [credits, bonuses] = [terms.home_cents * terms.places, terms.crew_cents * terms.places];
  return { price_cents: terms.price_cents, credits_cents: credits, bonuses_cents: bonuses, collection_cents: cost, collection_estimate: collection === null, coordination_cents: terms.coordination_cents, left_cents: terms.price_cents - credits - bonuses - cost - terms.coordination_cents };
}
/** CREW_DAY_SPONSOR_TERMS=price:…,home:…,crew:…,places:…,coordination:…,fee_bp:…,fee_fixed:… in cents, all of them. Null when one is missing or the price doesn't cover the rest. */
function settings(env = process.env) {
  const found = {};
  for (const part of String(env.CREW_DAY_SPONSOR_TERMS || '').split(',')) {
    const [, key, value] = /^\s*([a-z_]+)\s*:\s*(\d{1,7})\s*$/.exec(part) || [];
    if (!Object.hasOwn(KEYS, key || '') || Object.hasOwn(found, KEYS[key])) return null;
    found[KEYS[key]] = Number(value);
  }
  if (Object.keys(found).length !== Object.keys(KEYS).length || !found.price_cents || !found.home_cents || found.places < 1 || found.places > 100) return null;
  return sumsOf(found).left_cents >= 0 ? found : null;
}

const one = async (id) => {
  const row = UUID.test(String(id)) ? await funds.read(supabaseAdmin.from('CrewDayFund').select('*').eq('id', id).eq('kind', 'sponsor').maybeSingle(), 'sponsor') : null;
  if (!row) throw refuse(404, 'NOT_FOUND', 'We couldn\'t find that sponsor.');
  return row;
};
const entriesOf = (id) => funds.read(supabaseAdmin.from('CrewDayFundEntry').select('kind, cents, ref, note, credit_id, created_at').eq('fund_id', id).order('created_at').order('id').limit(1000), 'sponsor_entries');
const creditsOf = (id) => funds.read(supabaseAdmin.from('CrewDayCredit').select('*').eq('fund_id', id).order('created_at').order('id').limit(1000), 'sponsor_credits');
const cents = (body, field, words, { least = 1, most = 10000000 } = {}) => { const value = body[field]; if (!Number.isInteger(value) || value < least || value > most) throw bad(words, field); return value; };
const refOf = (body) => { const ref = String(body.ref || '').trim(); if (!/^[\w .:/#-]{3,100}$/.test(ref)) throw bad('Enter the bank\'s reference for this payment.', 'ref'); return ref; };

/** Pure: where its money is. `ran`: a home got a credit, so Pantopus's work was done. */
function moneyOf(fund, entries) {
  const { terms } = fund;
  const sum = (kind, ref = null) => entries.filter((e) => e.kind === kind && (!ref || e.ref === ref)).reduce((total, e) => total + e.cents, 0);
  const [collection, coordination] = [sum('cost', 'collection'), sum('cost', 'coordination')];
  const ran = sum('used') > 0;
  const paid = fund.funded_cents > 0;
  // Every credit and bonus that wasn't used, and what was used and is covered by Pantopus, is the sponsor's. Without one used, all but what collecting cost.
  const unused = terms.places * (terms.home_cents + terms.crew_cents) - (fund.used_cents - fund.covered_cents);
  const due = !paid ? 0 : Math.max(0, Math.min(fund.funded_cents, ran ? unused : fund.funded_cents - collection) - fund.returned_cents);
  return { collection, coordination, ran, paid, due, result: paid ? fund.funded_cents - fund.returned_cents - due - collection - (ran ? terms.coordination_cents : 0) - fund.used_cents : null };
}

async function view(fund) {
  const [entries, credits, day] = await Promise.all([entriesOf(fund.id), creditsOf(fund.id), fund.crew_day_id ? store.getDay(fund.crew_day_id) : null]);
  const money = moneyOf(fund, entries);
  const count = (...states) => credits.filter((c) => states.includes(c.state)).length;
  const rows = day ? (await store.bookingsByDay([day.id])).get(String(day.id)) : [];
  const indexOf = new Map(rows.map((b, index) => [String(b.id), index]));
  const cardOf = (c) => { const b = rows[indexOf.get(String(c.booking_id))]; return b?.card_last4 ? `${b.card_brand}|${b.card_last4}` : null; };
  const live = credits.filter((c) => c.booking_id && funds.LIVE.includes(c.state));
  const ended = fund.state === 'closed';
  const kept = credits.filter(funds.toSettle);
  const keptText = kept.length ? ` ${m(kept.length * fund.home_cents)} is kept for ${kept.length === 1 ? 'a home it couldn\'t go back to' : `${kept.length} homes it couldn't go back to`}: settle it with them.` : '';
  const over = !day || ['done', 'cancelled'].includes(day.status);
  const text = `${{ draft: 'Waits for the sponsor\'s payment. Nothing is offered yet.', funded: `The money is there. ${count('open')} of ${fund.places} credits are free.`, stopped: `Stopped: ${fund.stop_reason || 'nothing new is offered'}. ${count('claimed') ? `${count('claimed')} promised ${count('claimed') === 1 ? 'credit goes' : 'credits go'} on.` : ''}`.trim(),
    closed: money.due ? `Ended. Send ${m(money.due)} back to the sponsor and write it down here.` : 'Ended, and nothing is owed to the sponsor.' }[fund.state]}${keptText}`;
  return {
    id: fund.id, state: fund.state, text, payer_name: fund.payer_name, created_at: fund.created_at, day: day ? { id: day.id, title: day.title, date_text: rules.formatDay(day.service_date, { long: true }), status: day.status } : null, terms: fund.terms,
    sums: sumsOf(fund.terms, money.paid ? money.collection : null),
    money: { received_cents: fund.funded_cents, returned_cents: fund.returned_cents, covered_cents: fund.covered_cents, used_cents: fund.used_cents, promised_cents: fund.held_cents, collection_cents: money.collection, due_back_cents: money.due, result_cents: money.result, result_text: money.result === null ? null : `${signed(money.result)} for Pantopus${ended ? '' : ' if it ended now'}` },
    places: { all: fund.places, free: count('open'), promised: count('claimed'), used: count('used'), taken_back: count('reversed') },
    credits: live.map((c) => ({ id: c.id, home: indexOf.has(String(c.booking_id)) ? `Home ${letter(indexOf.get(String(c.booking_id)))}` : 'A home', state: c.state, reason: c.reason, home_sent_at: c.home_sent_at, crew_sent_at: c.crew_sent_at, waits: funds.stillSends(c), to_settle: funds.toSettle(c),
      sign: cardOf(c) && live.some((x) => x.id !== c.id && cardOf(x) === cardOf(c)) ? 'Another credited home has a card with the same last digits.' : null })),
    entries: entries.map((e) => ({ kind: e.kind, cents: e.cents, at: e.created_at, ref: e.credit_id ? null : bankRef(e), note: bankRef(e) === e.ref ? e.note : null })),
    can: { paid: fund.state === 'draft', stop: fund.state === 'funded', finish: fund.state === 'draft' || fund.state === 'stopped' || (fund.state === 'funded' && over), returned: ended && money.due > 0, taken_back: money.paid && fund.returned_cents < fund.funded_cents },
  };
}
const page = async (id) => ({ sponsor: await view(await one(id)) });

/** GET /sponsors */
async function list() {
  mustBeOn();
  const rows = await funds.read(supabaseAdmin.from('CrewDayFund').select('*').eq('kind', 'sponsor').order('created_at', { ascending: false }).limit(50), 'sponsors');
  const terms = settings();
  return { sponsors: await Promise.all(rows.map(view)), terms, sums: terms && sumsOf(terms), text: !terms ? 'No sums are set, so no sponsor can be added.' : !funds.mayPromise() ? 'Credits aren\'t agreed with payments yet, so nothing can be offered.' : null };
}

/** POST /sponsors { crew_day_id, payer_name, crew_agreed }. The same once more answers the one that is there. */
async function create(userId, body = {}) {
  mustBeOn();
  const terms = settings();
  if (!terms) throw refuse(409, 'TERMS_MISSING', 'No sums are set for a sponsor yet.');
  const name = String(body.payer_name || '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 60 || /https?:|www\.|@|\d{7}|[<>]/i.test(name)) throw bad('Enter the sponsor\'s name as homes should read it, without a link or a number to call.', 'payer_name');
  if (body.crew_agreed !== true) throw bad('Ask the crew first, and tick that it said yes.', 'crew_agreed');
  const day = UUID.test(String(body.crew_day_id)) ? await store.getDay(body.crew_day_id, { kind: 'offer' }) : null;
  if (!day) throw refuse(404, 'NOT_FOUND', 'We couldn\'t find that Crew Day.');
  if (!MAY_JOIN.includes(day.status) || Date.parse(day.booking_closes_at) <= Date.now()) throw refuse(409, 'DAY_CLOSED', 'This Crew Day takes no new homes, so a credit would reach nobody.');
  const { data, error } = await supabaseAdmin.from('CrewDayFund').insert({ kind: 'sponsor', business_user_id: day.business_user_id, crew_day_id: day.id, payer_name: name, terms, home_cents: terms.home_cents, crew_cents: terms.crew_cents, places: terms.places, created_by: userId }).select('id').maybeSingle();
  if (error && error.code !== '23505') throw store.unavailable('sponsor_new', error);
  if (data) return page(data.id);
  const there = await funds.read(supabaseAdmin.from('CrewDayFund').select('id, payer_name').eq('kind', 'sponsor').eq('crew_day_id', day.id).neq('state', 'closed').maybeSingle(), 'sponsor_there');
  if (there?.payer_name !== name) throw refuse(409, 'SPONSOR_TWICE', 'This Crew Day already has a sponsor.');
  return page(there.id);
}

const freeOpen = (fund, actor) => (fund.crew_day_id ? funds.places(fund.id, fund.crew_day_id, 0, actor) : null);
async function stopNow(fund, reason, actor) {
  if (fund.state === 'funded') await funds.set(fund.id, 'stopped', reason);
  await freeOpen(fund, actor);
}

/** POST /sponsors/:id/paid { cents, collection_cents, ref }: it arrived at the bank. All credits are set aside, or none and it says why. */
async function paid(id, userId, body = {}) {
  mustBeOn();
  const fund = await one(id);
  const { terms } = fund;
  const [ref, sum, collection] = [refOf(body), cents(body, 'cents', 'Enter what arrived.'), cents(body, 'collection_cents', 'Enter what collecting it cost, from the bank\'s own record.', { least: 0 })];
  if (sum !== terms.price_cents) throw bad(`The price is ${m(terms.price_cents)}. Another sum can't be taken as payment.`, 'cents');
  if (collection > sum) throw bad('That is more than what arrived.', 'collection_cents');
  const written = async () => {
    const entry = (await entriesOf(fund.id)).find((e) => e.kind === 'funded');
    if (entry && bankRef(entry) !== ref) throw refuse(409, 'PAID_ALREADY', 'This sponsor\'s payment is written down already, with another reference.');
    return entry;
  };
  const before = await written();
  if (!before && fund.state !== 'draft') throw refuse(409, 'FUND_CLOSED', 'This sponsor has ended.');
  if (!before && !funds.mayPromise()) throw refuse(409, 'CREDITS_NOT_READY', 'Credits can\'t be given yet, so don\'t take a sponsor\'s money.');
  // Each step finds what an earlier try did.
  if (!before) {
    await funds.move(fund.id, 'funded', sum, PAYMENT, { actor: userId, note: ref });
    // Somebody else may have written it down in the same moment: then theirs stands, and this one goes no further.
    await written();
  }
  if (collection) await funds.move(fund.id, 'cost', collection, 'collection', { actor: userId });
  const now = await one(id);
  if (now.state !== 'funded') return page(id);
  const day = fund.crew_day_id && await store.getDay(fund.crew_day_id);
  const why = sumsOf(terms, collection).left_cents < 0 ? 'Collecting the money cost more than planned, so it doesn\'t pay for every credit' : !day || !MAY_JOIN.includes(day.status) || Date.parse(day.booking_closes_at) <= Date.now() ? 'The Crew Day takes no new homes any more' : null;
  if (why) await stopNow(now, why, userId);
  else await funds.places(fund.id, day.id, terms.places, userId);
  return page(id);
}

/** POST /sponsors/:id/stop { reason } */
async function stop(id, userId, body = {}) {
  mustBeOn();
  const fund = await one(id);
  const reason = String(body.reason || '').trim().slice(0, 200);
  if (!reason) throw bad('Say why, for whoever looks at it next.', 'reason');
  if (!['funded', 'stopped'].includes(fund.state)) throw refuse(409, 'FUND_CLOSED', fund.state === 'draft' ? 'Nothing is offered yet. End it instead.' : 'This sponsor has ended.');
  await stopNow(fund, reason, userId);
  return page(id);
}

/**
 * Pantopus puts in what is missing for a step, `{ kind, cents, ref }`. Counted from what is there, so a repeat adds nothing. Its ref says how much was covered
 * before, from the same row: the same step told twice is one entry, and when other money moved in between, what is missing then gets an entry of its own.
 * The entries are read after the sums: sums that the step itself has lowered already, told by somebody else a moment ago, would look like money that is missing.
 */
async function cover(id, step, as, actor, note) {
  const fund = await one(id);
  const missing = step.cents - funds.freeOf(fund);
  if (missing <= 0 || (await entriesOf(id)).some((e) => e.kind === step.kind && e.ref === step.ref)) return;
  await funds.move(id, 'covered', missing, `${as}:${fund.covered_cents}`, { actor, note });
}

/** POST /sponsors/:id/finish: once the day is over or it was stopped, and nothing is sent by itself any more. What a card refused doesn't hold it up: that money stays kept for its home (./funds.js, settle). */
async function finish(id, userId) {
  mustBeOn();
  const fund = await one(id);
  if (fund.state === 'closed') return page(id);
  const day = fund.crew_day_id && await store.getDay(fund.crew_day_id);
  if (fund.state === 'funded' && day && !['done', 'cancelled'].includes(day.status)) throw refuse(409, 'STILL_RUNNING', 'This Crew Day isn\'t over. Stop the sponsor first if it should end now.');
  if (fund.state === 'draft') { await funds.set(id, 'closed', 'ended before it was paid'); return page(id); }
  await stopNow(fund, 'It ended', userId);
  const credits = await creditsOf(id);
  if (credits.some((c) => c.state === 'claimed' || funds.stillSends(c))) throw refuse(409, 'FUND_PROMISED', 'A home or the crew still gets something from it. It can end once that is sent.');
  if (credits.some((c) => ['used', 'reversed'].includes(c.state)) && fund.terms.coordination_cents) {
    if (!(await entriesOf(id)).some((e) => e.kind === 'cost' && e.ref === 'coordination')) { await cover(id, { kind: 'cost', cents: fund.terms.coordination_cents, ref: 'coordination' }, 'coordination', userId, 'The sponsor\'s money was gone'); await funds.move(id, 'cost', fund.terms.coordination_cents, 'coordination', { actor: userId }); }
  }
  await funds.set(id, 'closed', 'It ended');
  return page(id);
}

/** POST /sponsors/:id/returned { cents, ref }: what nobody used was sent back to the sponsor. Exactly what is owed, once. */
async function returned(id, userId, body = {}) {
  mustBeOn();
  const fund = await one(id);
  const [ref, sum] = [refOf(body), cents(body, 'cents', 'Enter what you sent back.')];
  const entries = await entriesOf(id);
  if (!entries.some((e) => e.kind === 'returned' && e.ref === ref)) {
    if (fund.state !== 'closed') throw refuse(409, 'STILL_RUNNING', 'End the sponsor first. Then it says how much goes back.');
    const { due } = moneyOf(fund, entries);
    if (sum !== due) throw bad(due ? `${m(due)} goes back, no more and no less.` : 'Nothing is owed to this sponsor.', 'cents');
  }
  await funds.move(id, 'returned', sum, ref, { actor: userId });
  return page(id);
}

/** POST /sponsors/:id/taken-back { cents, ref }: the sponsor or its bank took money back. Promised credits stay, and Pantopus pays what is missing. */
async function takenBack(id, userId, body = {}) {
  mustBeOn();
  const fund = await one(id);
  const [ref, sum] = [refOf(body), cents(body, 'cents', 'Enter what was taken back.')];
  if (!(await entriesOf(id)).some((e) => e.kind === 'returned' && e.ref === ref)) {
    if (sum > fund.funded_cents - fund.returned_cents) throw bad('That is more than this sponsor paid and hasn\'t had back.', 'cents');
    await stopNow(fund, 'The sponsor\'s money was taken back', userId);
    await cover(id, { kind: 'returned', cents: sum, ref }, `taken:${ref}`, userId, 'The sponsor took its money back');
  }
  await funds.move(id, 'returned', sum, ref, { actor: userId, note: 'taken back' });
  return page(id);
}

/** POST /sponsors/:id/credits/:creditId/fraud { note }: this home gets no credit from this sponsor, now or later. What can be had back is taken back; the sponsor never pays for it. */
async function fraud(id, creditId, userId, body = {}) {
  mustBeOn();
  await one(id);
  const why = String(body.note || '').trim().slice(0, 200);
  if (!why) throw bad('Write down what you found.', 'note');
  const credit = UUID.test(String(creditId)) ? (await creditsOf(id)).find((c) => c.id === creditId) : null;
  if (!credit?.booking_id) throw refuse(404, 'NOT_FOUND', 'We couldn\'t find that credit.');
  const reason = `${funds.FRAUD}: ${why}`;
  if (credit.state === 'claimed') await funds.end(credit.id, 'released', reason, null, userId);
  else if (credit.state === 'used') {
    const booking = await require('./money').readBooking(credit.booking_id);
    const payments = booking ? (await require('./money').paymentsOf([booking])).get(String(booking.id)) || [] : [];
    await funds.reverse(credit, { id: credit.crew_day_id }, payments, { reason, refunded: false, actor: userId });
  }
  return page(id);
}

/** GET /sponsors/:id/report: what may be sent to the sponsor. Counts and sums, never which home. */
async function report(id) {
  mustBeOn();
  const fund = await one(id);
  const [entries, credits, day] = await Promise.all([entriesOf(id), creditsOf(id), fund.crew_day_id ? store.getDay(fund.crew_day_id) : null]);
  const used = credits.filter((c) => c.state === 'used');
  // Only what really arrived counts as given.
  const [homes, crew] = [used.filter((c) => c.home_sent_at).length, fund.crew_cents ? used.filter((c) => c.crew_sent_at).length : 0];
  const money = moneyOf(fund, entries);
  return { report: { payer_name: fund.payer_name, day: day ? { title: day.title, date_text: rules.formatDay(day.service_date, { long: true }) } : null, homes, ended: fund.state === 'closed',
    lines: [{ label: 'You paid', amount_cents: fund.funded_cents }, { label: 'Went to homes', amount_cents: homes * fund.home_cents }, { label: 'Went to the crew', amount_cents: crew * fund.crew_cents }, { label: 'Kept for homes and the crew until it is sent', amount_cents: (used.length - homes) * fund.home_cents + (fund.crew_cents ? used.length - crew : 0) * fund.crew_cents }, { label: 'Went back to you', amount_cents: fund.returned_cents }, { label: 'Still goes back to you', amount_cents: fund.state === 'closed' ? money.due : 0 }],
    text: `${homes === 1 ? '1 home' : `${homes} homes`} got ${m(fund.home_cents)} back${!fund.crew_cents ? '' : crew === homes ? `, and the crew ${m(fund.crew_cents)} for each` : `, and the crew ${m(crew * fund.crew_cents)}`}. We don't say which homes. A sponsor doesn't change which crews or days people see.` } };
}

module.exports = { settings, sumsOf, moneyOf, list, page: async (id) => { mustBeOn(); return page(id); }, create, paid, stop, finish, returned, takenBack, fraud, report };
