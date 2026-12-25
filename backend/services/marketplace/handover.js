'use strict';

/**
 * Handing over an item whose buyer's card is held (docs/product/deal-agent/13-spending-rules.md, sections 6 to 9; what the apps read is in
 * 09-commitment-contract.md, section 6). The buyer confirms on their own phone: that is the main way, and the only thing that charges the card. A
 * code of six digits is the fallback for a door without a connection: it is the buyer's word as well, given to the seller. Everything here asks the
 * one row first (listingOfferService.end), so a tap here and a tap there never both count.
 */

const { createHmac, timingSafeEqual } = require('crypto');
const authPolicy = require('../../config/authPolicy');
const { PAYMENT_STATES } = require('../../stripe/paymentStateMachine');
const { KINDS } = require('../../config/itemFacts');
const facts = require('../deals/items/facts');
const handoff = require('../deals/items/handoff');
const dealStore = require('../deals/store');
const { DealError } = require('../deals/switches');
const words = require('../deals/words');
const sales = require('./listingOfferService');

const FREE_MS = 30 * 60 * 1000;
const TRIES = 5;
// What became of it stays on the page this long.
const SHOWN_MS = 2 * 24 * 60 * 60 * 1000;

// ─── In words ──────────────────────────────────────────────────────────────

const REASONS = {
  buyer: [['changed_mind', 'I changed my mind'], ['found_another', 'I found another one'], ['cant_make_time', 'I can’t make the time']],
  seller: [['sold_elsewhere', 'I sold it another way'], ['cant_make_time', 'I can’t make the time'], ['broken_or_changed', 'It’s broken or changed']],
};
const PROBLEMS = [['not_as_described', 'It’s not as described'], ['missing', 'Something is missing'], ['doesnt_work', 'It doesn’t work'], ['no_show', 'They didn’t come']];
const NOT_RECEIVED = ['not_received', 'I don’t have it'];
const listed = (pairs) => pairs.map(([key, label]) => ({ key, label }));
/** A reason as the other side reads it, or null: why a block, a clock or Pantopus ended it is never quoted. */
const reasonLine = (why) => { const found = [...REASONS.buyer, ...REASONS.seller, ...PROBLEMS].find(([key]) => key === why); return found ? `${found[1]}.` : null; };

const CODE_WARNING = (price, noun) => `Giving this code to the seller pays them ${price}. Give it only when the ${noun} is in front of you and you’ve looked it over.`;
const SELLER_WARNING = 'Don’t hand it over until you see Confirmed.';

// ─── Where it stands ───────────────────────────────────────────────────────

/** The hold behind an accepted offer: { payment, held_at, ends_at }, or null. The newest that the buyer approved for these very terms. */
async function heldFor(offer) {
  const payment = sales.chargeable(offer, await sales.checkoutPayments(offer)).find((one) => one.payment_status === PAYMENT_STATES.AUTHORIZED);
  return payment ? { payment, held_at: payment.held_at || payment.created_at, ends_at: payment.authorization_expires_at } : null;
}
/** As item_handover_from in the database, which decides. */
const handoverFrom = (offer, held) => offer.terms?.window?.start || (held ? new Date(Date.parse(held.held_at) + FREE_MS).toISOString() : null);
const openProblem = (offer) => (offer.handover?.problem && !offer.handover.problem.solved_at ? offer.handover.problem : null);

/** What this buyer needed and the seller confirmed for it, two at most: "It has an electric lift". From their own goal for such a thing, if there is one. */
async function neededOf(user, listing) {
  const kind = listing.item_facts?.kind;
  if (!kind || !KINDS[kind]) return [];
  const goal = (await dealStore.mine(user.id)).find((row) => row.config.role === 'buyer' && row.config.kind === kind && row.config.must?.length);
  if (!goal) return [];
  const confirmed = new Map(facts.rows(listing).map((row) => [row.key, row]));
  return goal.config.must.filter((must) => confirmed.has(must.key) && facts.meets(listing, must)).slice(0, 2).map((must) => ({ key: must.key, label: `As the seller confirmed: ${words.lower(confirmed.get(must.key).text)}` }));
}

/** What the buyer looks at before "Confirm receipt and pay": the button works once each is ticked. */
async function checksFor(user, listing) {
  return [{ key: 'as_described', label: 'It matches the description' }, { key: 'complete', label: 'Everything that belongs to it is there' }, ...await neededOf(user, listing).catch(() => [])];
}

/**
 * What both read while an item is reserved with a card held, and what became of it for two days after: beside items/reserve.js's `reservation`. `held`:
 * heldFor's answer. Null when there is nothing to say.
 */
function view(listing, offer, { reader, held = null, name = null, now: ms = Date.now() }) {
  const seller = reader === 'seller';
  const zone = handoff.zoneOf(listing);
  const now = words.at(ms, zone);
  const clock = (value) => words.near(words.at(value, zone), now);
  const price = words.dollars(Math.round(Number(offer.amount) * 100));
  const who = name || (seller ? 'The buyer' : 'The seller');
  if (offer.ending) {
    if (ms - Date.parse(offer.ending_at) > SHOWN_MS) return null;
    const note = offer.ending_note || {};
    if (offer.ending === 'charging') return { state: 'checking', title: 'Checking payment', line: seller ? 'Don’t hand it over yet.' : 'Don’t leave with it yet.' };
    if (offer.ending === 'charged') return { state: 'paid', title: seller ? `Confirmed. Paid ${price}.` : `Paid ${price}`, line: seller ? 'You can hand it over.' : 'The seller sees that it’s paid.' };
    if (offer.status === 'completed') return null;
    const why = reasonLine(note.why);
    // Whoever canceled knows it. The other one reads the reason, never that it was late, and nothing of a block.
    const said = ['buyer', 'seller'].includes(note.by) && note.by !== reader && why ? `${who} said: “${why}” ` : '';
    const card = { letting_go: note.unclear_at ? 'We’re checking that the hold on your card is gone.' : 'We’re letting go of the hold on your card.', let_go: 'Your card isn’t charged.', closed: 'Nothing was charged.' }[offer.ending];
    return { state: 'canceled', title: 'This was canceled', line: `${said}${seller ? 'Don’t hand it over.' : card}` };
  }
  if (offer.status !== 'accepted' || !held || listing.status === 'sold') return null;
  const from = handoverFrom(offer, held);
  const open = Date.parse(from) <= ms;
  const problem = openProblem(offer);
  const given = Boolean(offer.handover?.handed_over_at);
  const freeUntil = new Date(Date.parse(held.held_at) + FREE_MS).toISOString();
  // Leaving because the seller corrected something is never late.
  const changed = !seller && offer.facts_version != null && facts.isOutdated(listing, offer);
  const late = Date.parse(freeUntil) <= ms && !changed;
  const code = offer.handover?.code || null;
  const left = TRIES - (code?.tries || 0);
  const early = `From ${clock(from)}.`;
  const cancel = !seller && given ? null : {
    label: late ? 'Cancel' : 'Cancel for free', free_until: freeUntil, line: late ? `There’s no fee. Say why, and ${seller ? 'the buyer' : 'the seller'} reads it.` : changed ? 'The seller changed something, so no reason is needed.' : `No reason needed until ${clock(freeUntil)}.`,
    reasons: late ? listed(REASONS[reader]) : null, late_line: late ? 'It’s more than 30 minutes since the card was held, so this is noted as a late cancellation. Only you see that.' : null,
  };
  if (seller) {
    return {
      state: problem ? 'problem' : 'held', title: problem ? (problem.what === 'no_answer' ? `${who} hasn’t answered` : 'The buyer says something is wrong') : given ? `Waiting for ${who} to confirm` : `${price} is held on ${name ? `${name}’s` : 'the buyer’s'} card`,
      line: problem ? 'You haven’t been paid. We’re looking at it. If you still have it, don’t hand it over.' : 'You’re paid when they confirm that they have it.', warning: SELLER_WARNING, cancel,
      handed_over: { label: 'I handed it over', done: given, enabled: open && !given, why: given ? 'We asked them to confirm.' : open ? null : early, title: `Does ${name || 'the buyer'} have it?`, body: 'We ask them to confirm, and you’re paid then. It charges nothing by itself.', yes: 'Yes, ask them', no: 'Not yet' },
      code: problem ? null : { label: 'Enter the buyer’s code', enabled: Boolean(code?.opened_at) && left > 0, why: left <= 0 ? 'Too many wrong codes. They can still confirm on their own phone.' : code?.opened_at ? null : 'The buyer opens it on their phone if there’s no connection.', tries_left: Math.max(left, 0) },
    };
  }
  return {
    state: problem ? 'problem' : 'held', title: problem ? 'We’re looking at it' : given ? 'The seller says you have it' : `${price} is held on your card`,
    line: problem ? 'Your card stays held and isn’t charged meanwhile. If it’s solved, you can still confirm.' : given ? 'Confirm if that’s so. If not, or if something is wrong, tell us.' : 'You’re charged when you confirm that you have it, never because time passed.', warning: null, cancel,
    code: problem ? null : { label: 'No connection at the door? Use a code', enabled: open && left > 0, why: left <= 0 ? 'Too many wrong codes were typed. Confirm here instead.' : open ? null : early, warning: CODE_WARNING(price, facts.nounOf(listing)) },
    problem: problem ? null : { label: 'Something is wrong', title: 'What’s wrong?', choices: listed(given ? [NOT_RECEIVED, ...PROBLEMS.slice(0, 3)] : PROBLEMS), has_it: { question: 'Do you have it?', yes: 'Yes, I took it', no: given ? 'No' : 'No, I didn’t take it' }, line: given ? 'Nothing is charged while we look at it.' : 'If you didn’t take it, the hold on your card is let go.' },
  };
}

// ─── What each of them can do ──────────────────────────────────────────────

async function mine(offerId, userId, side) {
  const offer = await sales.fetchOffer(offerId);
  if (offer[side === 'buyer' ? 'buyer_id' : 'seller_id'] !== userId) throw new DealError(404, 'OFFER_NOT_FOUND', 'Offer not found');
  return offer;
}
const NO_CARD = () => new DealError(409, 'PAYMENT_NOT_READY', 'No card is held for this right now.');
/** What came first, as whoever came second reads it. */
function second(done, side) {
  if (done.ending === 'charging') return new DealError(409, 'PAYMENT_PENDING', side === 'seller' ? 'It’s being paid right now. Don’t hand it over until you see that it’s paid.' : 'It’s being paid already.');
  if (done.status === 'completed') return new DealError(409, 'SALE_DONE', 'This is done already.');
  return new DealError(409, 'CANCELED', side === 'seller' ? 'This was canceled. Don’t hand it over.' : 'This was canceled.');
}
async function decide(offer, what, side, { why = null, more = {}, listing }) {
  const done = await sales.end(offer.id, what, { by: side, actor: side === 'buyer' ? offer.buyer_id : offer.seller_id, why, more });
  if (done.error === 'TOO_EARLY') {
    const zone = handoff.zoneOf(listing);
    throw done.from ? new DealError(409, 'TOO_EARLY', `That’s possible from ${words.near(words.at(done.from, zone), words.at(Date.now(), zone))}.`, { from: done.from }) : NO_CARD();
  }
  if (done.error === 'PROBLEM') throw new DealError(409, 'PROBLEM_OPEN', 'We’re looking at a problem with this. You can still confirm on your own phone.');
  if (done.error === 'CODE_LOCKED') throw new DealError(409, 'CODE_LOCKED', 'Too many wrong codes were typed. Confirm on your own phone instead.');
  if (done.error === 'CHARGED') throw new DealError(409, 'ALREADY_CHARGED', 'Your card was charged for this, or is being charged right now. Message the seller about giving it back.');
  if (done.error) throw NO_CARD();
  if (!done.won) throw second(done, side);
  return done;
}

/** The seller says that they handed it over. Nothing is charged and nothing is proved: the buyer is asked, once a day at most. */
async function handedOver({ offerId, sellerId, listing }) {
  const offer = await mine(offerId, sellerId, 'seller');
  const done = await decide(offer, 'handed_over', 'seller', { listing });
  await sales.tellToConfirm(offer, Math.round(Number(offer.amount) * 100));
  return { offer: done.offer };
}

const codeFor = (offer, payment) => `${payment.id}:${sales.termsKey(offer)}`;
/**
 * The six digits for this hold and these terms. They are worked out each time and kept nowhere: whoever reads the database can't learn them, a
 * correction by the seller makes another one, and so does another hold.
 */
function codeOf(offer, payment) {
  const digest = createHmac('sha256', authPolicy.stepUpSecret()).update(`pantopus:item-handover:v1:${offer.id}:${codeFor(offer, payment)}`).digest();
  return String(digest.readUIntBE(0, 6) % 1000000).padStart(6, '0');
}

/** The buyer opens the code. It is their yes to this total and these terms, in the seller's hand: so both go back with it, as with a tap. */
async function openCode({ offerId, buyerId, listing, totalCents, termsKey }) {
  const offer = await mine(offerId, buyerId, 'buyer');
  const held = await heldFor(offer);
  if (!held) throw offer.ending || offer.status !== 'accepted' ? second({ ...offer }, 'buyer') : NO_CARD();
  if (await sales.isUnread(offer)) throw new DealError(409, 'OFFER_OUTDATED', 'The seller corrected something about this item. Look at it first.');
  const cents = held.payment.amount_total;
  if (totalCents !== cents || termsKey !== sales.termsKey(offer)) throw new DealError(409, 'CONFIRM_TOTAL', `Your card is held for ${words.dollars(cents)}. Look at the total again first.`, { total_cents: cents });
  await decide(offer, 'open_code', 'buyer', { listing, more: { code_for: codeFor(offer, held.payment) } });
  return { code: codeOf(offer, held.payment), total_cents: cents, warning: CODE_WARNING(words.dollars(cents), facts.nounOf(listing)) };
}

/** The seller types it. Right: the card is charged as if the buyer had tapped. Wrong: a try is gone, counted under the same lock as everything else. */
async function confirmByCode({ offerId, sellerId, code }) {
  const offer = await mine(offerId, sellerId, 'seller');
  const held = await heldFor(offer);
  if (!held) throw offer.ending || offer.status !== 'accepted' ? second({ ...offer }, 'seller') : NO_CARD();
  const ok = timingSafeEqual(Buffer.from(codeOf(offer, held.payment)), Buffer.from(code));
  const { offer: done, payment } = await sales.sellTo(offer, { byCode: { ok, for: codeFor(offer, held.payment) } });
  return { offer: done, payment: { state: 'captured', amount_cents: payment.amount_total } };
}

/**
 * The buyer says that something is wrong. They didn't take it: the hold is let go, and it is no late cancellation. They have it, or the seller says so:
 * nothing is charged, nobody's word decides, and a person looks at it.
 */
async function reportProblem({ offerId, buyerId, listing, what, hasIt }) {
  const offer = await mine(offerId, buyerId, 'buyer');
  const done = await decide(offer, 'problem', 'buyer', { listing, why: what, more: { has_it: hasIt && !['no_show', 'not_received'].includes(what) } });
  if (done.problem) await sales.tellProblem(done.offer, done.title);
  else { await sales.giveBack(done.offer); await sales.tellCanceled(done, { by: 'buyer' }); }
  return { offer: done.offer, problem: Boolean(done.problem) };
}

const PROBLEM_KEYS = [...PROBLEMS, NOT_RECEIVED].map(([key]) => key);
const REASON_KEYS = Object.fromEntries(Object.entries(REASONS).map(([side, pairs]) => [side, pairs.map(([key]) => key)]));

module.exports = { FREE_MS, TRIES, REASON_KEYS, PROBLEM_KEYS, reasonLine, heldFor, checksFor, view, handedOver, openCode, confirmByCode, reportProblem };
