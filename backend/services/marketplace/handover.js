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
const privately = require('../deals/privateReasons');
const sales = require('./listingOfferService');
const newTime = require('./handoverTime');

const FREE_MS = 30 * 60 * 1000;
const TRIES = 5;
// What became of it stays on the page this long.
const DAY_MS = 24 * 60 * 60 * 1000;
const SHOWN_MS = 2 * DAY_MS;
/** So long the two are still at the door; after that the seller has nothing left to hand over. */
const AT_THE_DOOR_MS = 60 * 60 * 1000;
// People come early: this long before the agreed time everything about the handover opens at once.
const EARLY_MS = 30 * 60 * 1000;

// ─── In words ──────────────────────────────────────────────────────────────

const REASONS = {
  buyer: [['cant_make_time', 'I can’t make the time'], ['found_another', 'I found another one'], ['changed_mind', 'I changed my mind']],
  seller: [['sold_elsewhere', 'I sold it another way'], ['cant_make_time', 'I can’t make the time'], ['broken_or_changed', 'It’s broken or changed']],
};
const PROBLEMS = [['not_as_described', 'It’s not as described'], ['missing', 'Something is missing'], ['doesnt_work', 'It doesn’t work'], ['no_show', 'They didn’t come']];
const NOT_RECEIVED = ['not_received', 'I don’t have it'];
/** Whether it was the buyer who said that something is wrong. A block, or a buyer who canceled while the seller says they have it, is neither one's word. */
const buyerSaysSo = (problem) => problem?.by === 'buyer' && !problem.disputed && [...PROBLEMS, NOT_RECEIVED].some(([key]) => key === problem.what);
const LOOKS = 'Your card stays held and isn’t charged while a person looks at it.';
const listed = (pairs) => pairs.map(([key, label]) => ({ key, label }));
/** A reason as the other side reads it, or null: a private one, and why a block, a clock or Pantopus ended it, is never quoted. */
const reasonLine = (why) => { const found = [...REASONS.buyer, ...REASONS.seller, ...PROBLEMS].find(([key]) => key === why); return found ? `${found[1]}.` : null; };

/** What the buyer did, as the seller reads it: somebody who says that it isn't as described didn't change their mind. Null for a reason that isn't quoted. */
const leftLine = (who, why) => { const said = reasonLine(why); return said && { did: PROBLEMS.some(([key]) => key === why) ? `${who} didn’t take it` : `${who} canceled`, said }; };

/** What was said, for the person who looks at it. */
const saidOf = (problem) => ({ not_charged: 'The buyer says they have it, and the charge didn’t go through', pantopus: 'Pantopus held the card in a way the buyer hadn’t allowed', no_answer: 'The seller says the buyer has it, and the buyer hasn’t answered for a day', blocked: 'One of them blocked the other after the seller said it was handed over', canceled: 'The buyer canceled after the seller said it was handed over' }[problem.what]
  || [...PROBLEMS, NOT_RECEIVED, ...REASONS.buyer].find(([key]) => key === problem.what)?.[1] || privately.forAdmin(problem.what) || problem.what);

const CODE_WARNING = (price, noun) => `Giving this code to the seller pays them ${price}. Give it only when the ${noun} is in front of you and you’ve looked it over.`;
const SELLER_WARNING = 'Don’t hand it over until this page says Paid.';
const DOOR_WARNING = 'If something is wrong at the door, don’t take it. Leave it with the seller.';
const BANK = 'Your bank may take a few days to show it.';

// ─── Where it stands ───────────────────────────────────────────────────────

/** The hold behind an accepted offer: { payment, held_at, ends_at }, or null. The newest that the buyer approved for these very terms. */
async function heldFor(offer) {
  const payment = sales.chargeable(offer, await sales.checkoutPayments(offer)).find((one) => one.payment_status === PAYMENT_STATES.AUTHORIZED);
  return payment ? { payment, held_at: payment.held_at || payment.created_at, ends_at: payment.authorization_expires_at } : null;
}
/** Where the card stands for the page: { held, ended }. `ended`: the last hold is over, by the bank's own clock or because it couldn't be charged, and nothing came after it. */
async function holdOf(offer) {
  const held = await heldFor(offer);
  if (held) return { held, ended: false };
  const [last] = await sales.checkoutPayments(offer);
  return { held: null, ended: Boolean(last?.held_at) && last.payment_status === PAYMENT_STATES.CANCELED };
}
/** As item_handover_from in the database, which decides. */
const handoverFrom = (offer, held) => (offer.terms?.window?.start ? new Date(Date.parse(offer.terms.window.start) - EARLY_MS).toISOString() : held?.held_at || null);
const openProblem = (offer) => (offer.handover?.problem && !offer.handover.problem.solved_at ? offer.handover.problem : null);

/** What this buyer needed and the seller confirmed for it, two at most: "It has an electric lift". From their own goal for such a thing, if there is one. */
async function neededOf(user, listing) {
  const kind = listing.item_facts?.kind;
  if (!kind || !KINDS[kind]) return [];
  const goal = (await dealStore.mine(user.id)).find((row) => row.config.role === 'buyer' && row.config.kind === kind && row.config.must?.length);
  if (!goal) return [];
  const confirmed = new Map(facts.rows(listing).map((row) => [row.key, row]));
  return goal.config.must.filter((must) => confirmed.has(must.key) && facts.meets(listing, must) === 'yes').slice(0, 2).map((must) => ({ key: must.key, label: `As the seller confirmed: ${words.lower(confirmed.get(must.key).text)}` }));
}

/** What the buyer looks at before "Confirm receipt and pay": the button works once each is ticked. */
async function checksFor(user, listing) {
  return [{ key: 'as_described', label: 'It matches the description' }, { key: 'complete', label: 'Everything that belongs to it is there' }, ...await neededOf(user, listing).catch(() => [])];
}

/**
 * What both read while an item is reserved with a card held, and what became of it for two days after: beside items/reserve.js's `reservation`. `held`:
 * heldFor's answer, `ended`: holdOf's. `again`: whether a card can be held anew (not while the Marketplace is closed). Null when there is nothing to say.
 */
function view(listing, offer, { reader, held = null, ended = false, name = null, again = true, now: ms = Date.now() }) {
  const seller = reader === 'seller';
  const zone = handoff.zoneOf(listing);
  const now = words.at(ms, zone);
  const clock = (value) => words.near(words.at(value, zone), now);
  const price = words.dollars(Math.round(Number(offer.amount) * 100));
  const who = name || (seller ? 'The buyer' : 'The seller');
  const problem = openProblem(offer);
  const hand = offer.handover || {};
  if (offer.ending) return endedView(listing, offer, { seller, who, price, problem, ms });
  if (offer.status !== 'accepted' || listing.status === 'sold') return null;
  if (!held && ended) {
    return { state: 'hold_ended', title: 'It wasn’t paid. The hold has ended.', warning: seller ? 'Don’t hand it over.' : null,
      line: seller ? (again ? `${who} can hold it on their card again. You’ll see it here.` : 'You haven’t been paid.') : `Your card wasn’t charged.${offer.accepted_until ? ` It’s still reserved for you until ${clock(offer.accepted_until)}${again ? ': hold it on your card again if you want it' : ''}.` : ''}` };
  }
  if (!held) return null;
  const from = handoverFrom(offer, held);
  const open = Date.parse(from) <= ms;
  const given = Boolean(hand.handed_over_at);
  // They confirmed, and the charge didn't go through: they have it all the same.
  const received = Boolean(hand.received_at);
  const asked = hand.cancel && !hand.cancel.answer ? hand.cancel : null;
  const freeUntil = new Date(Date.parse(held.held_at) + FREE_MS).toISOString();
  // Leaving because the seller corrected something needs no reason.
  const outdated = offer.facts_version != null && facts.isOutdated(listing, offer);
  const changed = !seller && outdated;
  // They have it, says the seller, or they did when the charge failed: then nobody is asked, a person looks (end_item_offer).
  const looked = given || received;
  const late = Date.parse(freeUntil) <= ms && !changed;
  // Another time can be agreed on until the handover begins, and not over a correction that the buyer hasn't looked at.
  const time = !open && !looked && !problem && !asked && !outdated && offer.terms?.window?.start ? newTime.view(listing, offer, { reader, held, from, name, now: ms }) : null;
  const code = hand.code || null;
  const left = TRIES - (code?.tries || 0);
  const early = `From ${clock(from)}.`;
  const reason = asked?.by === 'buyer' ? leftLine(who, asked.why) : null;
  // A buyer who canceled is waiting for the seller; one whom the seller says has it isn't let go by canceling.
  // From the handover time on, and without an agreed hour from the first minute, the seller is asked first.
  const asks = !seller && open;
  const silent = clock(new Date(Math.max(Date.parse(offer.terms?.window?.end) || 0, ms) + DAY_MS).toISOString());
  const asksLine = `We’ll ask the seller to confirm they still have it. As soon as they do, we’ll release your card hold. If they say nothing, it’s released by ${silent}. If they say you have it, a person looks first.`;
  const goes = seller ? 'We’ll release the hold on their card immediately. There’s no fee.' : `We’ll release your card hold immediately. There’s no fee. ${BANK}`;
  // No list only while the agreed hour is still ahead, in the first half hour: nobody has set off then (17-founder-review.md, 1.2 and 2.4).
  const tells = (late || open) && !changed;
  const why = tells ? 'Say why, or keep it between us. ' : changed ? 'The seller changed something, so no reason is needed. ' : asks ? '' : `No reason needed until ${clock(freeUntil)}. `;
  const cancel = !seller && (given || received || problem || asked) ? null : {
    label: late || asks ? 'Cancel' : 'Cancel for free', free_until: freeUntil, asks_seller: asks,
    line: asks ? `There’s no fee. ${why}${asksLine}` : `${goes} ${why}`.trim(),
    // `late_line` is for a card that Pantopus held by itself. Something reserved by hand is canceled with a reason, and counts for nothing.
    reasons: tells ? listed(REASONS[reader]) : null, private_reasons: tells ? privately.choices(name) : null, late_line: late && held.payment.metadata?.agent_attempt_id ? `This is a late cancellation. After two in 30 days I stop buying ${seller ? 'from you' : 'for you'} by myself for 30 days. An emergency or a safety concern doesn’t count.` : null,
  };
  const theyHaveIt = { label: asked ? 'No, they have it' : 'They have it and haven’t confirmed', done: given, enabled: open && !given, why: given ? (problem || hand.cancel ? 'We’re looking at it.' : 'We asked them to confirm.') : open ? null : early, title: `Does ${name || 'the buyer'} have it?`,
    body: asked ? 'The hold on their card stays, and somebody at Pantopus looks at it.' : 'We ask them to confirm, and you’re paid then. It charges nothing by itself.', yes: 'Yes, they have it', no: 'No' };
  // While the seller is asked and says nothing: a day after the agreed hour, or after the question.
  const until = asked && new Date(Math.max(Date.parse(offer.terms?.window?.end) || 0, Date.parse(asked.at)) + DAY_MS).toISOString();
  if (seller) {
    const state = problem ? 'problem' : asked ? 'asked' : 'held';
    // By the fee this payment was begun with.
    const net = held.payment.amount_total - (held.payment.amount_platform_fee || 0);
    return {
      state, title: { problem: problem?.what === 'no_answer' ? `${who} hasn’t answered` : buyerSaysSo(problem) ? 'The buyer says something is wrong' : 'We’re looking at it', asked: 'Do you still have it?', held: given ? `Waiting for ${who} to confirm` : `${price} is held on ${name ? `${name}’s` : 'the buyer’s'} card` }[state],
      line: { problem: problem?.what === 'not_charged' ? `You haven’t been paid. ${who} said that they have it, and the payment didn’t go through. We’re looking at it.` : 'You haven’t been paid. We’re looking at it. If you still have it, don’t hand it over.', asked: `${reason ? `${reason.did}. “${reason.said}”` : 'This was canceled.'} If you still have it, we release the hold on their card now. If you don’t answer, it’s released by ${asked ? clock(until) : ''}.`, held: `Not paid yet. You receive ${words.dollars(net)} when they confirm that they have it.${Date.parse(freeUntil) > ms && !open && !given ? ` ${who} can cancel freely until ${clock(freeUntil)}: wait until then before you prepare or leave.` : ''}` }[state],
      you_receive_cents: net, time, warning: SELLER_WARNING, cancel: asked ? null : cancel, still_have: asked ? { label: 'Yes, I still have it' } : null, handed_over: theyHaveIt,
      code: problem || asked ? null : { label: 'Enter the buyer’s code', enabled: open && Boolean(code?.opened_at) && left > 0 && !outdated, why: outdated ? 'They have to look at what you corrected first.' : left <= 0 ? 'Too many wrong codes. They can still confirm on their own phone.' : !open ? early : code?.opened_at ? null : 'It’s on the buyer’s phone, for a door without a connection.', tries_left: Math.max(left, 0) },
    };
  }
  const state = problem ? 'problem' : asked ? 'asked' : 'held';
  return {
    state, title: { problem: 'We’re looking at it', asked: `We asked ${name || 'the seller'} whether they still have it`, held: given ? 'The seller says you have it' : `${price} is held on your card` }[state],
    line: { problem: problem?.what === 'not_charged' ? 'You said that you have it, and your card wasn’t charged. You can still confirm it once more: it’s charged then.' : 'Your card stays held and isn’t charged meanwhile. If it’s solved, you can still confirm.', asked: `The hold on your card goes as soon as they say yes, and by ${asked ? clock(until) : ''} if they say nothing. If you do have it, confirm instead.`, held: given ? 'Confirm if that’s so. If not, or if something is wrong, tell us.' : 'You’re charged when you confirm that you have it, never because time passed.' }[state],
    warning: null, time, cancel,
    // Fetched as soon as there is a hold and kept hidden, so that it is on the phone at a door without a connection. Shown from the handover time.
    code: problem || asked ? null : { label: 'No connection at the door? Use a code', enabled: open && left > 0 && !outdated, fetch: left > 0 && !outdated, show_from: from, why: outdated ? 'The seller corrected something. Look at your offer again first.' : left <= 0 ? 'Too many wrong codes were typed. Confirm here instead.' : open ? null : early, warning: CODE_WARNING(price, facts.nounOf(listing)) },
    // (That they weren't charged is only what the clock noted: they can still say what is wrong.)
    problem: (problem && problem.what !== 'not_charged') || asked ? null : { label: 'Something is wrong', enabled: open, why: open ? null : early, title: 'What’s wrong?', warning: looked ? null : DOOR_WARNING, choices: listed(looked ? [NOT_RECEIVED, ...PROBLEMS.slice(0, 3)] : PROBLEMS),
      has_it: { question: 'Do you have it?', yes: 'Yes, I took it', no: looked ? 'No' : 'No, I didn’t take it', yes_line: LOOKS, no_line: looked ? LOOKS : asksLine }, line: looked ? LOOKS : asksLine },
  };
}

/** Afterwards, and while nobody knows yet what became of the charge. */
function endedView(listing, offer, { seller, who, price, problem, ms }) {
  if (ms - Date.parse(offer.ending_at) > SHOWN_MS && !problem) return null;
  const note = offer.ending_note || {};
  if (offer.ending === 'charging') {
    const said = seller ? offer.handover?.still_have_at : problem;
    return {
      state: 'checking', title: 'Checking payment', line: said ? (seller ? 'You still have it, so nobody pays for it. If the card was charged, all of it goes back.' : 'You don’t have it. Somebody at Pantopus looks at it.') : seller ? 'Don’t hand it over yet.' : 'Don’t leave with it yet.',
      note: 'This page changes by itself as soon as we know.', way_out: said ? null : seller ? 'You’re going home with it? Tell us.' : 'You’re going home without it? Tell us.',
      still_have: seller && !said ? { label: 'I still have it', title: 'Do you still have it?', body: 'Nobody pays for it then. If the card was charged, all of it goes back.', yes: 'Yes, I still have it', no: 'Not sure' } : null,
      dont_have: !seller && !said ? { label: 'I don’t have it', title: 'You don’t have it?', body: 'Somebody at Pantopus looks at it.', yes: 'Right, I don’t have it', no: 'I have it' } : null,
    };
  }
  if (offer.ending === 'charged') {
    // Given back or disputed since: the payment's own line says so.
    if (offer.reversal) return null;
    const paidLine = `You paid ${price}. The seller’s money waits until somebody at Pantopus has looked at it.`;
    if (problem) return { state: 'problem', title: 'We’re looking at it', line: seller ? `${problem.what === 'pantopus' ? 'We made a mistake with this one.' : 'The buyer says something is wrong.'} Your money for it waits until somebody has looked at it.` : paidLine };
    return { state: 'paid', title: `Paid ${price}`, line: !seller ? 'The seller sees that it’s paid.' : ms - Date.parse(offer.ending_at) < AT_THE_DOOR_MS ? 'You can hand it over.' : 'This sale is done.',
      problem: seller ? null : { label: 'Something is wrong', title: 'What’s wrong?', warning: null, choices: listed([NOT_RECEIVED, ...PROBLEMS.slice(0, 3)]), has_it: { question: 'Do you have it?', yes: 'Yes', no: 'No', yes_line: paidLine, no_line: paidLine }, line: paidLine } };
  }
  if (offer.status === 'completed') return null;
  const why = reasonLine(note.why);
  // Whoever canceled knows it. The other one reads the reason, never that it was late, and nothing of a block.
  const said = ['buyer', 'seller'].includes(note.by) && note.by !== (seller ? 'seller' : 'buyer') && why ? `${who} said: “${why}” ` : '';
  const card = note.why === 'still_have' ? 'The seller still has it, so you don’t pay for it. If your card was charged, all of it goes back to you.' : note.held !== true ? 'Nothing was charged.' : { letting_go: note.unclear_at ? 'We’re checking that the hold on your card is gone.' : 'We’re releasing the hold on your card.', let_go: `We’ve released your card hold. ${BANK}`, closed: 'Nothing was charged.' }[offer.ending];
  // What the seller's own reason did to the listing, for as long as that is so: they may have put it back on sale since.
  const away = listing.status === 'archived';
  const off = seller && note.by === 'seller' ? { sold_elsewhere: listing.status === 'sold' ? ' It’s marked as sold.' : '', broken_or_changed: away ? ' It’s off sale until you put it back.' : '' }[note.why] || '' : '';
  // They have it, the charge failed until the bank's end, and nobody was paid: it isn't put back on sale by itself (end_item_offer).
  if (seller && note.by === 'clock' && offer.handover?.received_at) return { state: 'canceled', title: 'The time is over', line: `${who} said that they have it, and the payment didn’t go through. You haven’t been paid.${away ? ' It isn’t back on sale: if you still have it, you can put it back.' : ''}` };
  // Their seller said that they have it, and nobody confirmed: "Don't hand it over" would come too late (end_item_offer).
  if (seller && note.by === 'clock' && offer.handover?.handed_over_at) return { state: 'canceled', title: 'The time is over', line: `You said that ${who === 'The buyer' ? 'the buyer' : who} has it, and they didn’t confirm. You haven’t been paid.${problem ? ' Somebody at Pantopus still looks at it.' : ''}${away ? ' It isn’t back on sale: if you still have it, you can put it back.' : ''}` };
  // Nobody called it off when only the time ran out (17-founder-review.md, 1.4).
  return { state: 'canceled', title: note.by === 'clock' ? 'The time is over' : 'This was canceled', line: `${said}${seller ? `Don’t hand it over.${off}` : card}` };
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
  if (done.error === 'CODE_CLOSED') throw new DealError(409, 'CODE_CLOSED', 'There’s no code while you’re canceling. If you have it, confirm here.');
  if (done.error === 'NOT_ASKED') throw new DealError(409, 'NOTHING_ASKED', 'That isn’t open any more. Read the page again.');
  if (done.error === 'TOO_LATE') throw new DealError(409, 'TOO_LATE', 'It’s more than two days since this was paid. Contact support about it.');
  if (done.error === 'CODE_LOCKED') throw new DealError(409, 'CODE_LOCKED', 'Too many wrong codes were typed. Confirm on your own phone instead.');
  if (done.error === 'CHARGED') throw new DealError(409, 'ALREADY_CHARGED', 'Your card was charged for this, or is being charged right now. Message the seller about giving it back.');
  if (done.error) throw NO_CARD();
  if (!done.won) throw second(done, side);
  return done;
}

/** "They have it and haven't confirmed." Nothing is charged and nothing is proved: the buyer is asked, once a day at most. To a buyer who canceled it is a no: a person looks. */
async function handedOver({ offerId, sellerId, listing }) {
  const offer = await mine(offerId, sellerId, 'seller');
  const done = await decide(offer, 'handed_over', 'seller', { listing });
  if (done.problem) await sales.tellProblem(done.offer, done.title);
  else await sales.tellToConfirm(offer, Math.round(Number(offer.amount) * 100));
  return { offer: done.offer, problem: Boolean(done.problem) };
}

/** "I still have it": the answer to a buyer who canceled, or the seller's way out while nobody knows what became of the charge. */
async function stillHave({ offerId, sellerId, listing }) {
  const offer = await mine(offerId, sellerId, 'seller');
  const done = await decide(offer, 'still_have', 'seller', { listing });
  if (done.ending === 'charging') return { offer: done.offer };
  await sales.giveBack(done.offer);
  await sales.tellLetGo(done);
  return { offer: done.offer };
}

/** "I don't have it", while nobody knows what became of the charge: a person looks. */
async function dontHave({ offerId, buyerId, listing }) {
  const offer = await mine(offerId, buyerId, 'buyer');
  const done = await decide(offer, 'dont_have', 'buyer', { listing });
  await sales.tellProblem(done.offer, done.title);
  return { offer: done.offer, problem: true };
}

const codeFor = (offer, payment) => `${payment.id}:${offer.handover?.code?.round || 0}:${sales.termsKey(offer)}`;
/**
 * The six digits for this hold and these terms. They are worked out each time and kept nowhere: whoever reads the database can't learn them, a
 * correction by the seller makes another one, and so do another hold and a charge that didn't go through.
 */
function codeOf(offer, payment) {
  const digest = createHmac('sha256', authPolicy.stepUpSecret()).update(`pantopus:item-handover:v1:${offer.id}:${codeFor(offer, payment)}`).digest();
  return String(digest.readUIntBE(0, 6) % 1000000).padStart(6, '0');
}

/** The buyer's app fetches the code, and shows it from the handover time on; the server takes it from then on. It is their yes to this total and these terms, in the seller's hand: so both go back with it, as with a tap. */
async function openCode({ offerId, buyerId, listing, totalCents, termsKey }) {
  const offer = await mine(offerId, buyerId, 'buyer');
  const held = await heldFor(offer);
  if (!held) throw offer.ending || offer.status !== 'accepted' ? second({ ...offer }, 'buyer') : NO_CARD();
  if (await sales.isUnread(offer)) throw new DealError(409, 'OFFER_OUTDATED', 'The seller corrected something about this item. Look at it first.');
  const cents = held.payment.amount_total;
  if (totalCents !== cents || termsKey !== sales.termsKey(offer)) throw new DealError(409, 'CONFIRM_TOTAL', `Your card is held for ${words.dollars(cents)}. Look at the total again first.`, { total_cents: cents });
  const done = await decide(offer, 'open_code', 'buyer', { listing, more: { code_for: codeFor(offer, held.payment) } });
  return { code: codeOf(offer, held.payment), show_from: done.from, total_cents: cents, warning: CODE_WARNING(words.dollars(cents), facts.nounOf(listing)) };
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
 * The buyer says that something is wrong. They didn't take it: the seller is asked first whether they still have it, whenever it is said, and then the hold
 * goes. It is no late cancellation. They have it, or the seller says so: nothing is charged, nobody's word decides, and a person looks at it. For two
 * days after the charge as well: the seller's money waits meanwhile.
 */
async function reportProblem({ offerId, buyerId, listing, what, hasIt }) {
  const offer = await mine(offerId, buyerId, 'buyer');
  const done = await decide(offer, 'problem', 'buyer', { listing, why: what, more: { has_it: hasIt && !['no_show', 'not_received'].includes(what) } });
  if (done.problem) await sales.tellProblem(done.offer, done.title, done);
  else if (done.asked) await sales.askSeller(done);
  else { await sales.giveBack(done.offer); await sales.tellCanceled(done, { by: 'buyer' }); }
  return { offer: done.offer, problem: Boolean(done.problem), asked: Boolean(done.asked) };
}

const PROBLEM_KEYS = [...PROBLEMS, NOT_RECEIVED].map(([key]) => key);
const REASON_KEYS = Object.fromEntries(Object.entries(REASONS).map(([side, pairs]) => [side, [...pairs.map(([key]) => key), ...privately.KEYS]]));

module.exports = { second, SHOWN_MS, buyerSaysSo, REASON_KEYS, PROBLEM_KEYS, reasonLine, leftLine, saidOf, heldFor, holdOf, handoverFrom, checksFor, view, handedOver, stillHave, dontHave, openCode, confirmByCode, reportProblem };
