'use strict';

/**
 * A hold on a buyer's card that nobody tapped for (docs/product/deal-agent/13-spending-rules.md, sections 3 to 7), on a switch of its own that is off. The buyer
 * allowed it once, for one search, and the seller has said yes to exactly the offer that search sent. In this order, always:
 *
 *   1. reserve_item_hold asks everything in one step, and writes the attempt with its key. Nothing is asked of Stripe before that row is there.
 *   2. Stripe is asked, under that key (stripe/itemHold.js).
 *   3. The payment is recorded as any held card for an item, and settle_item_hold asks once more what can have changed on the way. What may not stay is let go
 *      at once.
 *
 * A stop after any of these is finished by `sweep`, every two minutes: what Stripe has decides, never what we believe. A hold is never a charge: what comes after
 * is the same for one placed by hand (services/marketplace/handover.js). holdWatchman.js looks at all of it again, and shares nothing with this file.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const stripeService = require('../../../stripe/stripeService');
const itemHold = require('../../../stripe/itemHold');
const { PAYMENT_STATES } = require('../../../stripe/paymentStateMachine');
const words = require('../words');
const { autoHoldOnOrThrow } = require('../switches');
const { isLaunchFeatureEnabled } = require('../../../utils/featureFlags');

const sales = () => require('../../marketplace/listingOfferService');
/** A notice about an offer. Throws when it couldn't be written: it isn't noted as said then (`once`), and the next round says it. */
const tell = (offer, userId, note) => sales().tellAbout(offer, userId, { ...note, money: true, orThrow: true });
const FREE_MS = 30 * 60 * 1000;
// Longer than Stripe's client waits for an answer with its own retries (getStripeClient): whoever began this attempt is done with it by then, or stopped.
const STALE_MS = 90 * 1000;
// Sent again under the same key for this long. After that the key is closed, and the buyer is asked.
const { AGAIN_MS } = itemHold;
const PAGE = 100;
// Permissions that are ended in one step.
const OVER = 5000;

const failed = (what, error) => Object.assign(new Error(`${what}: ${error.message}`), { code: error.code });
async function rpc(name, args) {
  const { data, error } = await supabaseAdmin.rpc(name, args);
  if (error) throw failed(name, error);
  return data;
}

/** The permission behind an offer that a search sent, while it can still be used, or null. */
async function permissionFor(ruleId) {
  if (!ruleId) return null;
  const { data, error } = await supabaseAdmin.from('AgentWatch').select('id, user_id, status, expires_at, permission').eq('status', 'active').eq('permission->>rule_id', ruleId).maybeSingle();
  if (error) throw failed('Permission read failed', error);
  return data;
}
async function wasForCard(ruleId) {
  const { data, error } = await supabaseAdmin.from('AgentWatch').select('permission').eq('permission->>rule_id', ruleId).order('created_at', { ascending: false }).limit(1);
  if (error) throw failed('Permission read failed', error);
  return Boolean(data[0]?.permission.card);
}
/** Every switch it stands on, right before the bank is asked: something that waited overnight is asked again in the morning. Unread is no "yes". */
async function isOn(userId) {
  const { data, error } = await supabaseAdmin.from('User').select('*').eq('id', userId).maybeSingle();
  if (error || !data) throw new Error('Owner read failed');
  return autoHoldOnOrThrow(data);
}
const centsOf = (offer) => Math.round(Number(offer.amount) * 100);
/** Too little for a card: the fee would leave its seller nothing, so nobody holds it, by hand (routes/pays.js) or here. They settle it in person. */
const isTooSmall = async (offer) => !(await stripeService.cardPays(offer.seller_id, centsOf(offer)));
/** Whether this buyer had let Pantopus hold their card for it, so that it is the one who says what comes after the seller's yes: also when that ended in the same moment. */
const mayHold = async (offer) => await wasForCard(offer.sent_by_rule) && !(await isTooSmall(offer));

// ─── What people read ──────────────────────────────────────────────────────

// Why nothing is held by itself, to the buyer. What isn't here was Pantopus not being sure, and says no more than that.
const WHY = {
  OVER_PURCHASE: ({ most }) => `It’s over the ${words.dollars(most)} you allowed.`, OVER_SEARCH: () => 'It’s over the limit of your search.', OVER_MONTH: ({ left }) => `It would pass your monthly cap.${left == null ? '' : left ? ` ${words.dollars(left)} is left.` : ' Nothing is left.'}`,
  ONE_OPEN: () => 'One automatic hold is open already.', CARD_CHANGED: () => 'Your card has changed since you allowed it.', CHANGED: () => 'Something about it has changed.', NOT_A_MATCH: () => 'Something you need isn’t confirmed.',
  TOO_SOON: () => 'It’s less than an hour until you get it.', NO_TIME: () => 'No time is set for it.', HOURS: () => 'The bank answered too late for your hours.', TOO_SHORT: () => 'The bank would end the hold too early.',
  RESTING: ({ who }) => (who === 'buyer' ? 'After two late cancellations I don’t buy by myself for 30 days.' : null),
  // (The seller's is never said to the buyer.)
  PROBLEM_OVERDUE: ({ who }) => (who === 'buyer' ? 'A person at Pantopus still has to look at another sale of yours first.' : null),
  MONTH_UNKNOWN: () => 'I couldn’t count what you’ve spent this month.', declined: () => 'Your card was declined.', needs_you: () => 'Your bank wants you to approve it yourself.',
  GOAL_MET: () => 'You have another one already.', PERMISSION_BROKEN: () => null,
  PAUSED: () => 'Everything is paused.', TAKEN_BACK: () => 'Your permission is over.', SEARCH_CHANGED: () => 'Your search is over, paused or changed.', PERMISSION_OVER: () => 'Your permission is over.', ENDS_FIRST: ({ hours }) => (hours ? 'Your hours begin too late for it.' : 'I couldn’t reserve it in time.'), SELLER_NOT_PAYABLE: () => 'The seller can’t take card payments right now.',
};
// These only wait: nothing has to be decided anew.
const WAITS = { HOURS: 'next', CARD_TOO_SHORT: 'from' };
// The buyer or the seller ended it, or the buyer is paying it by hand: they know, or hear it from there.
const SAID_ELSEWHERE = new Set(['OFFER_OVER', 'NOT_ACCEPTED', 'BY_HAND']);
const HOUR = 60 * 60 * 1000;

async function titleOf(offer) {
  if (offer.title) return offer.title;
  const { data } = await supabaseAdmin.from('Listing').select('title').eq('id', offer.listing_id).maybeSingle();
  return data?.title || 'your item';
}
const nameOf = (userId) => require('../talk/tell').firstOf(userId);
const priceOf = (offer) => words.dollars(centsOf(offer));
/** An hour today, by the clock that the page of this sale uses. */
const clockFor = (userId, at, offer) => sales().untilWords(userId, at, offer, { day: false });
const when = (zone, at) => words.near(words.at(at, zone), words.at(Date.now(), zone));

/**
 * Says something of an offer that a search sent, once: it is kept on the offer (`rule_told`), since a notice that somebody deletes would come again with the next round.
 * Said first and noted then: a stop between the two says it again under the same key. `more`: what its page says of it too (`pageLine`).
 */
async function once(offer, key, say, more = null) {
  if (offer.gone) { await say(); return true; }
  const { data, error } = await supabaseAdmin.from('ListingOffer').select('told:rule_told').eq('id', offer.id).maybeSingle();
  if (error) throw failed('Offer read failed', error);
  if (data?.told?.[key]) return false;
  await say();
  await rpc('note_rule_told', { p_offer_id: offer.id, p_key: key, p_more: more });
  return true;
}

/** Both hear it, each once: the buyer how long they can cancel freely, the seller that nothing is paid. */
const tellHeld = (offer, attempt) => once(offer, 'held', () => sayHeld(offer, attempt));
async function sayHeld(offer, attempt) {
  const [title, buyer] = await Promise.all([titleOf(offer), nameOf(offer.buyer_id)]);
  const held = attempt.events.find((one) => one.did === 'held');
  const until = new Date(Date.parse(held.at) + FREE_MS);
  const price = priceOf(offer);
  await tell(offer, offer.buyer_id, { type: 'listing_offer_confirm', icon: '💳', key: `item-hold:${attempt.id}:held`, title: `${title} · ${price} held`, body: `Cancel free until ${await clockFor(offer.buyer_id, until, offer)}. You haven’t been charged. You’re charged only when you confirm that you have it.`,
    closed: { body: 'You haven’t been charged. The Marketplace is closed for now, so you can’t open it there. If that stays so, the hold ends by itself, and you pay nothing.' } });
  await tell(offer, offer.seller_id, { type: 'listing_offer_confirm', icon: '💳', key: `item-hold:${attempt.id}:seller`, title: `${title} is reserved for ${buyer}`, body: `${buyer}’s card is held for ${price}. Nothing is paid yet. They can cancel freely until ${await clockFor(offer.seller_id, until, offer)}, so wait before you prepare or leave.`,
    closed: { body: `${buyer}’s card is held for ${price}. Nothing is paid yet, and the Marketplace is closed for now. Don’t prepare it or hand it over yet.` } });
}
/** The seller said yes, and it waits: said once, with the time. */
const tellWaiting = (offer, watch, more) => once(offer, `waits:${more.code}`, () => sayWaiting(offer, watch, more), { from: new Date(more.at).toISOString() });
async function sayWaiting(offer, watch, { code, at }) {
  const line = code === 'HOURS' ? `I can reserve it from ${when(watch.permission.zone, at)}, in your hours.` : `With this card I can reserve it from ${when(watch.permission.zone, at)}.`;
  await tell(offer, offer.buyer_id, { type: 'listing_offer_accepted', icon: '✅', key: `item-hold:${offer.id}:waits:${code}`, title: `${await nameOf(offer.seller_id)} said yes: ${await titleOf(offer)}`, body: `${line} Nothing is held yet. You can also reserve it yourself.` });
}
/**
 * Sold another way, or a block, before a card was held for it or in the seconds in which the bank was asked. A block ends the sale, and both read what they always read
 * then. Of a sale nobody else tells the buyer: a listing that is marked sold without a card says nothing to anybody.
 */
async function overWithoutCard(offer) {
  const now = await sales().fetchOffer(offer.id);
  if (now.status !== 'accepted' || now.ending) return;
  if (await require('../../blockService').isBlocked(offer.buyer_id, offer.seller_id)) {
    const done = await sales().end(offer.id, 'let_go', { by: 'block', why: 'blocked' });
    if (!done.won || done.asked || done.problem) return;
    if (done.ending === 'letting_go') await sales().giveBack(done.offer);
    await sales().tellOver(done, 'buyer');
    await sales().tellOver(done, 'seller');
    return;
  }
  const title = await titleOf(offer);
  await tell(offer, offer.buyer_id, { type: 'listing_offer_declined', icon: '🏷️', key: `item-hold:${offer.id}:ask`, title: `${title} was marked as sold`, body: 'The seller had said yes to your offer, and then marked it as sold. Nothing is held on your card. If you didn’t get it, write to them.' });
}

/** Its buyer had ended the permission after this seller's yes, with nothing held yet: the seller hears that it was canceled, and no more than that. */
const tellTakenBack = (offer) => once(offer, 'back', async () => sales().tellOver({ offer, title: await titleOf(offer), back: true }, 'seller'));
/** Whether this offer went with the permission behind it (take_back_rule_offers, which is asked once more). Nobody is told of a yes then, or asked to decide. */
async function isTakenBack(offer) {
  // Its search may have been deleted since: then the permission knows which it was.
  const rule = offer.gone || offer.sent_by_revision == null ? null : offer.sent_by_rule || await rpc('item_offer_rule', { p_offer_id: offer.id });
  if (!rule) return false;
  await rpc('take_back_rule_offers', { p_rule_id: rule });
  const now = await sales().fetchOffer(offer.id);
  if (now.ending_note?.via !== 'permission') return false;
  await tellTakenBack(now);
  return true;
}
/** Every seller whose yes was taken back so in the last hour: the step that did it tells nobody. Each hears it once. */
async function tellSellers(now = Date.now()) {
  const over = await readAll(() => supabaseAdmin.from('ListingOffer').select('*').not('sent_by_revision', 'is', null).eq('ending_note->>via', 'permission').gte('ending_at', new Date(now - HOUR).toISOString()), 'Offers');
  return each(over, 'hold_taken_back', tellTakenBack);
}

/** Why the permission of an offer that a seller said yes to is over, when the person hadn't ended it themself. */
async function whyOver(offer) {
  if (await require('../../ai/pauses').isPaused(offer.buyer_id)) return 'PAUSED';
  const { data: row, error } = await supabaseAdmin.from('AgentRule').select('enabled, revision').eq('id', offer.sent_by_rule).maybeSingle();
  if (error) throw failed('Search read failed', error);
  return !row || !row.enabled || row.revision !== offer.sent_by_revision ? 'SEARCH_CHANGED' : 'PERMISSION_OVER';
}

const CLOSED = 'The Marketplace is closed for now, so there’s nothing for you to do.';
/** The yes stands, and the item is off sale for them meanwhile: by when they decide is the time that its page names (items/reserve.js). */
async function keptWords(offer, seller) {
  const before = offer.accepted_until && sales().payBefore(offer);
  return `${seller} keeps it for you: reserve it yourself${before ? ` before ${await sales().untilWords(offer.buyer_id, before, offer)}` : ''}, or release it if you don’t want it.`;
}

/** It isn't held by itself, and the buyer decides: reserve it, or release it. Asked once for an offer. */
async function tellAsk(offer, why, more = {}) {
  // Its page is gone, and so is whatever anybody could have said there.
  if (offer.gone) {
    await tell(offer, offer.buyer_id, { type: 'listing_offer_declined', icon: '↩️', key: `item-hold:${offer.id}:ask`, title: `${await titleOf(offer)} isn’t there any more`, body: 'The seller took it down while I was asking your bank. Nothing is held on your card.' });
    return;
  }
  if (SAID_ELSEWHERE.has(why) || await isTakenBack(offer) || await sales().isBeingPaid(offer)) return; // (They are paying it by hand, or have.)
  // Nobody can open its page now, and this waits: only that nothing of theirs is held.
  if (!isLaunchFeatureEnabled('marketplace')) {
    await once(offer, 'closed', async () => tell(offer, offer.buyer_id, { type: 'listing_offer_confirm', icon: '💳', key: `item-hold:${offer.id}:closed`, title: `Nothing is held on your card: ${await titleOf(offer)}`, body: 'The Marketplace is closed for now, so I don’t hold anything by myself. You haven’t been charged.' }));
    return;
  }
  // Sold elsewhere meanwhile: nobody keeps it for them, whatever the reason was.
  const { data: item, error } = await supabaseAdmin.from('Listing').select('status').eq('id', offer.listing_id).maybeSingle();
  if (error) throw failed('Listing read failed', error);
  if (why === 'NOT_FOR_SALE' || ['sold', 'traded'].includes(item?.status)) { await once(offer, 'ask', () => overWithoutCard(offer)); return; }
  // Whoever ended it meanwhile has said so.
  const now = await sales().fetchOffer(offer.id);
  if (now.status !== 'accepted' || now.ending) return;
  const line = WHY[why]?.(more) || 'I couldn’t hold your card by myself.';
  await once(offer, 'ask', async () => {
    const seller = await nameOf(offer.seller_id);
    await tell(offer, offer.buyer_id, { type: 'listing_offer_accepted', icon: '✅', key: `item-hold:${offer.id}:ask`, title: `${seller} said yes: ${await titleOf(offer)}`, body: `${line} So ${priceOf(offer)} isn’t held on your card. ${await keptWords(now, seller)}` });
  }, { line });
}

/** It was held, both had been told, and it goes: the seller changed something that matters, or its buyer's month is used up with it. The buyer decides anew, with nothing on their card. */
const tellChanged = (offer, why = 'CHANGED') => once(offer, 'changed', () => (why === 'OVER_MONTH' ? sayOverMonth(offer) : sayChanged(offer)), why === 'OVER_MONTH' ? { line: 'With what you paid by hand it would pass your monthly cap.' } : null);
async function sayOverMonth(offer) {
  const [title, seller] = await Promise.all([titleOf(offer), nameOf(offer.seller_id)]);
  await tell(offer, offer.buyer_id, { type: 'listing_offer_review', icon: '💳', key: `item-hold:${offer.id}:changed:buyer`, title: `I let go of the hold: ${title}`, body: `With what you paid by hand it would pass your monthly cap. So ${priceOf(offer)} isn’t held on your card any more. ${await keptWords(offer, seller)}`, closed: { body: `With what you paid by hand it would pass your monthly cap. So ${priceOf(offer)} isn’t held on your card any more. ${CLOSED}` } });
  await tell(offer, offer.seller_id, { type: 'listing_offer_confirm', icon: '💳', key: `item-hold:${offer.id}:changed:seller`, title: `The card hold has ended: ${title}`, body: 'The buyer decides whether to reserve it again. Nothing was paid. Don’t prepare it or hand it over yet.' });
}
async function sayChanged(offer) {
  const title = await titleOf(offer);
  await tell(offer, offer.buyer_id, { type: 'listing_offer_review', icon: '🔎', key: `item-hold:${offer.id}:changed:buyer`, title: `I let go of the hold: ${title}`, body: `The seller changed something about it, so ${priceOf(offer)} isn’t held on your card any more. Look at your offer again, and reserve it yourself if it still fits.`, closed: { body: `The seller changed something about it, so ${priceOf(offer)} isn’t held on your card any more. ${CLOSED}` } });
  await tell(offer, offer.seller_id, { type: 'listing_offer_confirm', icon: '💳', key: `item-hold:${offer.id}:changed:seller`, title: `The card hold has ended: ${title}`, body: 'The buyer looks at what you changed first. Nothing was paid. Don’t prepare it or hand it over yet.' });
}

/** One that is let go, by the one sentence that is true for it: whether they had been told that it was held. */
const tellGone = (offer, attempt, why) => { const after = attempt.events.find((one) => one.did === 'letting_go' && one.after); return after ? tellChanged(offer, after.why) : tellAsk(offer, why); };

/** Stripe hasn't said for a while. Said once: they can't pay it by hand meanwhile either. */
const tellUnknown = (offer) => once(offer, 'unknown', async () => tell(offer, offer.buyer_id, { type: 'listing_offer_confirm', icon: '💳', key: `item-hold:${offer.id}:unknown`, title: `${await nameOf(offer.seller_id)} said yes: ${await titleOf(offer)}`, body: `I’ve asked your bank to hold ${priceOf(offer)}, and it hasn’t answered yet. You haven’t been charged. I’ll tell you as soon as I know.` }));

const OURS = (query) => query.eq('provider_kind', 'pantopus_native').eq('spend_category', 'shopping');
/** Every row of a read, a page at a time: whoever is last in it is somebody's hold as well. `make`: the read, new for each page. */
async function readAll(make, what) {
  for (const rows = []; ;) {
    const query = make().order('id').limit(PAGE);
    const { data, error } = await (rows.length ? query.gt('id', rows[rows.length - 1].id) : query);
    if (error) throw failed(`${what} read failed`, error);
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
}

// ─── Placing one ───────────────────────────────────────────────────────────

const keyFor = (watchId, offerId) => `item-hold:${watchId}:${offerId}`;
/** Why it was this one, for the record of the purchase: read by its buyer alone. */
async function whyThis(offer) {
  const settled = await require('../items/talk/store').ofPair(offer.listing_id, offer.buyer_id);
  return settled ? 'The seller confirmed everything you need, and this is what we settled on.' : 'The seller confirmed everything you need, and the full price is no more than you were aiming for.';
}
/** Payment pages of theirs where Stripe says right now that nobody has approved anything. Every other open one counts for their month, and so does one that Stripe can't tell us about. */
async function idlePages(userId) {
  const ago = (ms) => new Date(Date.now() - ms).toISOString();
  const { data, error } = await supabaseAdmin.from('Payment').select('id, stripe_payment_intent_id, created_at').eq('payer_id', userId).in('payment_status', [PAYMENT_STATES.AUTHORIZE_PENDING, PAYMENT_STATES.AUTHORIZATION_FAILED]).gte('created_at', ago(60 * 24 * HOUR)).order('created_at', { ascending: false }).limit(PAGE);
  if (error) throw failed('Payments read failed', error);
  return itemHold.idleAmong(data);
}
/** Everything is asked at this moment: every switch, the card at Stripe itself, and then all the rest in one step in the database. */
async function askDatabase(watchId, offer, card) {
  if (!(await isOn(offer.buyer_id))) return { ok: false, code: 'SWITCH_OFF' };
  if (!(await itemHold.isStill(card))) return { ok: false, code: 'CARD_CHANGED' };
  const [why, idle] = await Promise.all([whyThis(offer), idlePages(offer.buyer_id)]);
  // Something in their month can't be read, so it can't be counted: a doubt like any other, and they are asked.
  return rpc('reserve_item_hold', { p_watch_id: watchId, p_offer_id: offer.id, p_total_cents: centsOf(offer), p_key: keyFor(watchId, offer.id), p_why: why, p_idle: idle }).catch((err) => { if (!/^22/.test(err.code || '')) throw err; return { ok: false, code: 'MONTH_UNKNOWN' }; });
}
const endPermission = async (watchId, status) => {
  const { error } = await supabaseAdmin.from('AgentWatch').update({ status, updated_at: new Date().toISOString() }).eq('id', watchId).eq('status', 'active');
  if (error) throw failed('Permission not ended', error);
};
const settle = async (attempt, said, more) => rpc('settle_item_hold', { p_attempt_id: attempt.id, p_said: said, p_payment_id: more.payment || null, p_ref: more.ref || null, p_why: more.why || null, p_before: more.before || null });

// Our own record of a yes comes after the bank's: one this much older than a hold is older by any clock.
const SURELY_MS = 5 * 60 * 1000;
/**
 * What counts against this hold in its buyer's month: the payments that the bank had approved before it, by Stripe's own clock. Something they bought by hand afterwards never takes it away,
 * at no minute (13-spending-rules.md, section 2). Stripe is asked only when everything together is over. One that it can't say this of doesn't count this time: the month is asked again.
 * `at`: when the bank approved this hold. Answers { over, ids, sure }: not `sure` when Stripe couldn't say it of one, or of this hold.
 */
async function approvedBefore(attempt, at) {
  const { over, ids } = await rpc('item_month_of_hold', { p_attempt_id: attempt.id });
  if (!over) return { over, ids, sure: true };
  const known = await at().catch((err) => { logger.warn('deals.month_not_known', { attemptId: attempt.id, error: err.message }); return null; });
  // Without Stripe's word for this very one: whatever was surely approved before it was asked for. (Our clock and Stripe's are two.)
  const own = known || Date.parse(attempt.reserved_at) - SURELY_MS;
  let sure = known !== null;
  const before = [];
  for (let i = 0; i < ids.length; i += PAGE) {
    const { data, error } = await supabaseAdmin.from('Payment').select('id, stripe_payment_intent_id, held_at, payment_succeeded_at, captured_at').in('id', ids.slice(i, i + PAGE));
    if (error) throw failed('Payments read failed', error);
    before.push(...(await Promise.all(data.map(async (one) => {
      if (Date.parse(one.held_at || one.payment_succeeded_at || one.captured_at) < own - SURELY_MS) return one.id;
      if (!one.stripe_payment_intent_id) return null;
      const then = await itemHold.approvedAt(one.stripe_payment_intent_id).catch((err) => { logger.warn('deals.month_not_known', { paymentId: one.id, error: err.message }); sure = false; return null; });
      return then !== null && then < own ? one.id : null;
    }))).filter(Boolean));
  }
  return { over, ids: before, sure };
}
/** Kept on the hold: whether Stripe could say everything about its month. Only what is new is written, and a note that is missing counts as "not yet". */
async function noteMonth(attempt, sure) {
  const last = attempt.events.filter((one) => one.did === 'month').pop();
  if (last?.open === !sure) return;
  await rpc('note_item_month', { p_attempt_id: attempt.id, p_open: !sure }).catch((err) => logger.warn('deals.month_not_noted', { attemptId: attempt.id, error: err.message }));
}

/**
 * A yes that waited for the buyer's hours isn't held in the very minute they begin, which would tell the seller when that is: somewhere in the first twenty
 * minutes, always the same for one permission. Not when the handover is so near that it would be too late.
 */
async function isEarly(offer, watch, now = Date.now()) {
  if (Date.parse(offer.terms.window.start) - now < HOUR + 25 * 60 * 1000 || Date.parse(offer.accepted_until) - now < 25 * 60 * 1000) return false;
  const then = now - (parseInt(String(watch.id).slice(0, 6), 16) % 20) * 60 * 1000;
  if (!(Date.parse(offer.responded_at) < then)) return false;
  const [open, was] = await Promise.all([now, then].map((at) => rpc('item_hold_window', { p_permission: watch.permission, p_at: new Date(at).toISOString() })));
  return open.ok && !was.ok;
}

/**
 * The seller has said yes to an offer that a search sent: holds the buyer's card, if they allowed that. Answers held, waits, asked (the buyer has to do it), unknown
 * (Stripe hasn't said), or null when no permission is there for it.
 */
async function place(offer) {
  const watch = await permissionFor(offer.sent_by_rule);
  if (!watch) {
    // They ended it themself: the offer went with it.
    if (await isTakenBack(offer)) return 'over';
    // It ended in another way before the seller's yes, or while that waited: the yes stands (17-founder-review.md, 83B), and they are asked, once.
    // Too little for a card: they were told how that is paid.
    if (!(await wasForCard(offer.sent_by_rule)) || await isTooSmall(offer)) return null;
    await tellAsk(offer, await whyOver(offer));
    return 'asked';
  }
  // They hold it themself: what was allowed, agreeing on one, is done.
  if (!watch.permission.card || await isTooSmall(offer)) { await endPermission(watch.id, 'completed'); return null; }
  if (await isEarly(offer, watch)) return 'waits';
  const done = await askDatabase(watch.id, offer, watch.permission.card);
  if (done.ok) return send(offer, done.attempt);
  if (done.code === 'BY_HAND') {
    // They opened the payment page and approved nothing: it is theirs for a while, and then it is closed here, so that both can't happen.
    const open = (one) => [PAYMENT_STATES.AUTHORIZE_PENDING, PAYMENT_STATES.AUTHORIZATION_FAILED].includes(one.payment_status);
    if ((await sales().checkoutPayments(offer)).every((one) => open(one) || ['canceled', 'failed'].includes(one.payment_status))) return await sales().isBeingPaid(offer) ? 'waits' : place(offer);
  }
  const from = WAITS[done.code] && done[WAITS[done.code]];
  if (from) {
    // Not when it would come too late: the search is over by then, the seller's yes is, or the handover is there. An hour and two minutes has to be left when the bank is asked
    // (reserve_item_hold), and this runs every two.
    const by = Math.min(Date.parse(offer.terms.window.start) - HOUR - 5 * 60 * 1000, (Date.parse(offer.accepted_until) || Infinity) - 5 * 60 * 1000);
    if (Date.parse(from) < Date.parse(watch.expires_at) && Date.parse(from) <= by) { await tellWaiting(offer, watch, { code: done.code, at: from }); return 'waits'; }
    Object.assign(done, { hours: done.code === 'HOURS', code: 'ENDS_FIRST' });
  }
  // Other hours took its place in this very moment: the new one is asked.
  if (done.code === 'PERMISSION_OVER') { const other = await permissionFor(offer.sent_by_rule); if (other && other.id !== watch.id) return place(offer); }
  // Being sent by another run, or done with: whoever does that says what became of it, whatever is refused here.
  if (done.code === 'SENT' || await isBegun(offer)) return 'unknown';
  // Any other doubt uses the permission up and asks: one that was refused on Monday must not go through on Friday, when nobody thinks of it any more.
  await endPermission(watch.id, 'completed');
  // They took it into their own hands: nothing is asked of them for it any more, also when that payment ends.
  if (done.code === 'BY_HAND') await rpc('note_rule_told', { p_offer_id: offer.id, p_key: 'ask' });
  logger.info('deals.hold_refused', { offerId: offer.id, code: done.code });
  await tellAsk(offer, done.code, done);
  return 'asked';
}

async function isBegun(offer) {
  const { data, error } = await OURS(supabaseAdmin.from('AgentAttempt').select('id')).eq('provider_ref', offer.id).limit(1);
  if (error) throw failed('Holds read failed', error);
  return data.length > 0;
}
const send = async (offer, attempt) => finish(offer, attempt, await itemHold.ask(attempt));

/** What Stripe said, written once and acted on. */
async function finish(offer, attempt, said) {
  if (said.state === 'unknown') { logger.warn('deals.hold_unknown', { attemptId: attempt.id, error: said.error || said.intent?.status }); return 'unknown'; }
  // Let go before it was written down (by hand, by a block, by the bank): it was held, and our record of it follows.
  const known = said.state === 'refused' && said.intent.status === 'canceled' ? await paymentOf(said.intent.id) : null;
  if (said.state === 'refused' && !known) {
    // It could still be approved by somebody who has its secret: it ends first. Once it is canceled Stripe may not say any more why the bank had refused (it forgets that it wanted the person):
    // so that is kept before, for whoever finishes this when the server stops in between.
    const key = `refused:${attempt.id}`;
    if (said.intent.status !== 'canceled') { await rpc('note_rule_told', { p_offer_id: offer.id, p_key: key, p_more: { why: said.why } }); await itemHold.cancel(said.intent.id); }
    const done = await settle(attempt, 'nothing', { ref: said.intent.id, why: said.why === 'stopped' ? offer.rule_told?.[key]?.why || said.why : said.why });
    await tellAsk(offer, done.why);
    return 'asked';
  }
  const payment = known || await record(attempt, said.intent);
  // A month that can't be counted, as something in it can't be read, is a doubt like any other. `null`: the database counts all of it itself, comes to the same end and says so (MONTH_UNKNOWN), and it
  // goes. An empty list would say that nothing had been paid. (Anything else is tried again: it may be counted then.)
  const { ids: before, sure } = await approvedBefore(attempt, () => itemHold.approvedAt(said.intent)).catch((err) => { if (!/^22/.test(err.code || '')) throw err; return { ids: null, sure: true }; });
  const done = await settle(attempt, 'held', { payment: payment.id, before, why: known || await itemHold.isCard(said.intent, attempt.terms_snapshot.card) ? null : 'CARD_CHANGED' });
  // Another run had closed this attempt already, and the bank holds it all the same: then it goes.
  if (!done.keep) return ['authorized', 'released'].includes(done.attempt.processor_payment_state) && payment.payment_status !== PAYMENT_STATES.CANCELED ? letItGo(offer, { ...done.attempt, payment_id: payment.id }, done.why) : 'asked';
  await noteMonth(done.attempt, sure);
  if (done.attempt.processor_payment_state === 'settled') return 'held';
  // Read again by somebody else, right after each.
  if (await require('../../marketplace/holdWatchman').look(attempt.id) === 'stopped') return 'stopped';
  await tellHeld(offer, done.attempt);
  return 'held';
}

async function paymentOf(intentId) {
  const { data, error } = await supabaseAdmin.from('Payment').select('*').eq('stripe_payment_intent_id', intentId).maybeSingle();
  if (error) throw failed('Payment read failed', error);
  return data;
}

/** The payment as any held card for an item has one, so that everything after knows it. One for each of Stripe's, whoever writes it first. */
async function record(attempt, intent) {
  const { seller_id: payee, card, title } = attempt.terms_snapshot;
  // The fee of a thing that somebody sells, as with a payment by hand (stripeService.itemRate).
  const rate = await stripeService.itemRate(payee);
  const fee = stripeService.itemFee(attempt.reserved_cents, rate);
  const fees = stripeService.calculateFees(attempt.reserved_cents, 0);
  const end = await itemHold.endsAt(intent);
  const now = new Date().toISOString();
  const { data, error } = await supabaseAdmin.from('Payment').insert({
    payer_id: attempt.user_id, payee_id: payee, gig_id: null, stripe_payment_intent_id: intent.id, stripe_customer_id: card.customer_id, stripe_payment_method_id: card.stripe_id, stripe_charge_id: end.charge_id,
    amount_total: attempt.reserved_cents, amount_subtotal: attempt.reserved_cents, amount_platform_fee: fee.fee_cents, amount_to_payee: fee.you_receive_cents, amount_processing_fee: fees.estimatedStripeFee, currency: 'USD',
    payment_status: PAYMENT_STATES.AUTHORIZED, payment_type: 'gig_payment', is_escrowed: true, authorization_expires_at: end.at, payment_attempted_at: attempt.reserved_at, payment_succeeded_at: now,
    description: `Pantopus listing: ${title}`, metadata: { ...itemHold.metadataOf(attempt), fee_rate: `${rate.pct}%+${rate.fixed_cents}` },
  }).select('*').single();
  if (!error) return data;
  if (error.code !== '23505') throw failed('Payment not recorded', error);
  const { data: there, error: readError } = await supabaseAdmin.from('Payment').select('*').eq('stripe_payment_intent_id', intent.id).single();
  if (readError) throw failed('Payment read failed', readError);
  return there;
}

/**
 * Held, and it may not stay. The sale's own row is asked first: once the buyer confirms, or has, it is theirs and nothing is let go any more. Stripe's yes to letting
 * it go frees the money (follow_item_hold); until then sweep tries again.
 */
async function letItGo(offer, attempt, why) {
  const may = await rpc('release_item_hold', { p_attempt_id: attempt.id });
  // Confirmed: it is theirs. Begun: the two of them settle it, or a person does, whom the second look asks (holdWatchman.js).
  if (may.why === 'CONFIRMED' || may.why === 'BEGUN') {
    // "I have it", and nothing was charged: it can't go, and its seller is owed. A person looks at once.
    const sale = may.why === 'CONFIRMED' ? await sales().fetchOffer(offer.id) : null;
    if (sale?.status === 'accepted' && !sale.ending && sale.handover?.received_at) await sales().lookAtUncharged(sale);
    return 'held';
  }
  const watchman = require('../../marketplace/holdWatchman');
  if (!may.go) {
    await watchman.look(attempt.id);
    return 'held';
  }
  const released = await watchman.releaseSelected(attempt, may, offer);
  await watchman.look(attempt.id);
  await tellGone(released, attempt, why);
  return 'asked';
}

/** The seller corrected something that matters after it was held: it goes, and the buyer decides. Not once the handover has begun: from then on they ask each other. */
async function letGoChanged(attempt) {
  const offer = await offerOf(attempt);
  if (offer.ending || offer.status !== 'accepted' || !(await sales().isUnread(offer))) return false;
  const may = await rpc('release_item_hold', { p_attempt_id: attempt.id, p_why: 'CHANGED' });
  if (!may.go) return false;
  const released = await require('../../marketplace/holdWatchman').releaseSelected(attempt, may, offer);
  await tellChanged(released);
  return true;
}
/**
 * Something that the bank had approved by hand before this hold came to us only after it was written: the month is asked once more, for an hour from then, and longer while Stripe can't say it of one (`month` on the hold). It is no
 * mistake, and the buyer hears it.
 */
async function letGoOverMonth(attempt, now) {
  const notes = attempt.events.filter((one) => one.did === 'month');
  // (Not from when the bank was asked: the server may have been away in between.)
  const written = Date.parse((notes[0] || attempt.events.find((one) => one.did === 'held')).at);
  if (written < now - HOUR) {
    if (notes.length && !notes[notes.length - 1].open) return false;
    // From the handover on it is for the two of them.
    if (!(Date.parse((await offerOf(attempt)).terms?.window?.start) - FREE_MS > now)) return false;
  }
  const { over, ids, sure } = await approvedBefore(attempt, async () => {
    const { data, error } = await supabaseAdmin.from('Payment').select('stripe_payment_intent_id').eq('id', attempt.payment_id).single();
    if (error) throw failed('Payment read failed', error);
    const at = await itemHold.approvedAt(data.stripe_payment_intent_id);
    if (!at) throw new Error('This hold isn’t there any more');
    return at;
  });
  await noteMonth(attempt, sure);
  if (!over) return false;
  const may = await rpc('release_item_hold', { p_attempt_id: attempt.id, p_why: 'OVER_MONTH', p_before: ids });
  if (!may.go) return false;
  const released = await require('../../marketplace/holdWatchman').releaseSelected(attempt, may, await offerOf(attempt));
  await tellChanged(released, 'OVER_MONTH');
  return true;
}
const heldOnes = () => OURS(supabaseAdmin.from('AgentAttempt').select('*')).eq('processor_payment_state', 'authorized').eq('reservation_state', 'reserved').eq('dispatch_state', 'sent');
/** Right after a correction. What this misses the next sweep finds. */
async function afterCorrection(listingId) {
  for (const attempt of await readAll(() => heldOnes().eq('terms_snapshot->>listing_id', listingId), 'Holds')) await letGoChanged(attempt);
}

/** After the seller's yes, without making them wait for Stripe. A stop here is finished by sweep. */
function afterYes(offer) {
  place(offer).catch((err) => logger.warn('deals.hold_not_placed', { offerId: offer.id, error: err.message }));
}

/** After other hours: a yes of this search that waited for the old ones is looked at right away. What this misses the next sweep finds. */
function afterChange(ruleId) {
  (async () => {
    const { data, error } = await supabaseAdmin.from('ListingOffer').select('*').eq('sent_by_rule', ruleId).eq('status', 'accepted').is('ending', null).is('rule_told->ask', null).limit(1);
    if (error) throw failed('Offers read failed', error);
    if (data.length && !(await isBegun(data[0]))) await place(data[0]);
  })().catch((err) => logger.warn('deals.hold_not_placed', { ruleId, error: err.message }));
}

// ─── What a stop left ──────────────────────────────────────────────────────

/** The offer of an attempt. Its listing may have been deleted while the bank was asked: then as it was kept with the attempt, and over. */
async function offerOf(attempt) {
  const { data, error } = await supabaseAdmin.from('ListingOffer').select('*').eq('id', attempt.provider_ref).maybeSingle();
  if (error) throw failed('Offer read failed', error);
  if (data) return data;
  const { listing_id: listingId, seller_id: sellerId, title, terms } = attempt.terms_snapshot;
  return { id: attempt.provider_ref, listing_id: listingId, buyer_id: attempt.user_id, seller_id: sellerId, amount: attempt.reserved_cents / 100, terms, title, status: 'declined', ending: 'closed', gone: true };
}

/** An attempt nobody is working on any more, and nobody wrote what became of it. */
async function recover(attempt, now) {
  const offer = await offerOf(attempt);
  let intent;
  try { intent = await itemHold.find(attempt); } catch (err) {
    if (now - Date.parse(attempt.reserved_at) > AGAIN_MS) await tellUnknown(offer);
    throw err;
  }
  if (intent) {
    const said = itemHold.read(intent);
    // It is there and nobody has said no: the bank may still be thinking about it.
    if (said.state === 'refused' && intent.status !== 'canceled' && !intent.last_payment_error && now - intent.created * 1000 < 2 * 60 * 1000) return 'unknown';
    return finish(offer, attempt, said);
  }
  // Stripe has nothing: it is sent again, after everything was asked again. Too late for that, or no: then nothing can come under its key any more.
  if (now - Date.parse(attempt.reserved_at) < AGAIN_MS) {
    const again = await askDatabase(attempt.watch_id, offer, attempt.terms_snapshot.card);
    if (again.ok) return send(offer, again.attempt);
    logger.info('deals.hold_not_sent_again', { attemptId: attempt.id, code: again.code });
  }
  const ref = await itemHold.close(attempt, now).catch((err) => { logger.warn('deals.hold_not_closed', { attemptId: attempt.id, error: err.message }); return null; });
  if (!ref) { await tellUnknown(offer); return 'unknown'; }
  await settle(attempt, 'nothing', { ref, why: 'stopped' });
  await tellAsk(offer, 'stopped');
  return 'asked';
}

async function each(list, what, one) {
  let count = 0;
  for (const row of list) {
    try { await one(row); count += 1; } catch (err) { logger.warn(`deals.${what}_failed`, { id: row.id, error: err.message }); }
  }
  return count;
}

/** The second late cancellation in thirty days: whoever it was hears that it rests now, not only when something would have been bought. The other side is told nothing of it. */
async function tellRest(attempt) {
  const ended = attempt.events.find((one) => one.did === 'ended');
  if (!ended?.late || !['buyer', 'seller'].includes(ended.by)) return;
  const who = ended.by === 'buyer' ? attempt.user_id : attempt.terms_snapshot.seller_id;
  // It began with this one: not yet at the moment before, and not when an earlier one had begun it already.
  const rests = (at) => rpc('item_holds_rest', { p_user_id: who, p_side: ended.by, p_at: at });
  if (!(await rests(ended.at)) || await rests(new Date(Date.parse(ended.at) - 1).toISOString())) return;
  const offer = await offerOf(attempt);
  if (ended.by === 'seller') {
    await once(offer, 'rest', async () => tell(offer, who, { type: 'listing_offer_confirm', icon: '⏸️', key: `item-hold:${attempt.id}:rest:seller`, title: 'Nothing of yours is reserved automatically for 30 days', body: 'That was your second late cancellation in 30 days. People can still buy from you and reserve it themselves.', closed: { body: 'That was your second late cancellation in 30 days.' } }));
    return;
  }
  const { data: watch, error } = await supabaseAdmin.from('AgentWatch').select('permission->>rule_id').eq('id', attempt.watch_id).maybeSingle();
  if (error) throw failed('Permission read failed', error);
  await once(offer, 'rest', async () => require('../../ai/rules').notify(attempt.user_id, { title: 'I don’t buy by myself for 30 days', body: `That was the second late cancellation in 30 days.${isLaunchFeatureEnabled('marketplace') ? ' You can still reserve things yourself, and I go on looking.' : ''}`, link: `pantopus://deals/${watch.rule_id}`, key: `item-hold:${attempt.id}:rest`, ruleId: watch.rule_id, kind: 'deal_resting' }));
}

/** What the last hour decided and a stop may have kept from being said. Each notice has a key, so whoever heard it hears nothing twice. */
async function tellLeft(now) {
  const decided = await readAll(() => OURS(supabaseAdmin.from('AgentAttempt').select('*')).neq('dispatch_state', 'claiming').gte('updated_at', new Date(now - 60 * 60 * 1000).toISOString()).lte('updated_at', new Date(now - STALE_MS).toISOString()), 'Holds');
  return each(decided, 'hold_notice', async (attempt) => {
    // (What was noted of its month isn't anything that anybody hears.)
    const last = attempt.events.filter((one) => one.did !== 'month').pop();
    const gone = attempt.events.find((one) => ['letting_go', 'nothing'].includes(one.did));
    await tellRest(attempt);
    // Something that nobody allowed is told by whoever found it.
    if (attempt.events.some((one) => one.did === 'stopped')) return;
    const offer = await offerOf(attempt);
    // What was said already isn't asked about again every two minutes: there are as many of these as the last hour had.
    const told = offer.rule_told || {};
    if (last.did === 'held' && !offer.ending) { if (!told.held) await tellHeld(offer, attempt); }
    else if (gone && attempt.reservation_state === 'released' && !told[gone.after ? 'changed' : 'ask'] && !told.back) await tellGone(offer, attempt, gone.why);
  });
}

/** Every two minutes: what a stop left between any two steps, holds that may not stay, and yeses that wait for the person's hours. */
async function sweep(now = Date.now()) {
  await rpc('catch_up_item_holds', {}).catch((err) => logger.warn('deals.holds_not_caught_up', { error: err.message }));
  // Very many can be over at once, after a stop: in portions, and the rest two minutes later. Nothing waits for it.
  try { for (let i = 0; i < 20 && await rpc('end_permissions_over', { p_most: OVER }) === OVER;) i += 1; } catch (err) { logger.warn('deals.permissions_not_ended', { error: err.message }); }
  await rpc('take_back_over', {}).catch((err) => logger.warn('deals.offers_not_taken_back', { error: err.message }));
  await require('../../marketplace/holdWatchman').settleStops().catch((err) => logger.warn('deals.stops_not_settled', { error: err.message }));
  const left = await readAll(() => OURS(supabaseAdmin.from('AgentAttempt').select('*')).eq('dispatch_state', 'claiming').lte('reserved_at', new Date(now - STALE_MS).toISOString()), 'Holds');
  const going = await readAll(() => OURS(supabaseAdmin.from('AgentAttempt').select('*')).eq('processor_payment_state', 'authorized').contains('events', JSON.stringify([{ did: 'letting_go' }])), 'Holds');
  // Said yes to, and nobody has asked for the hold yet: the server stopped, or the hours hadn't begun. (Not once its buyer was asked.)
  const waiting = await readAll(() => supabaseAdmin.from('ListingOffer').select('*').not('sent_by_rule', 'is', null).eq('status', 'accepted').is('ending', null).is('rule_told->ask', null), 'Offers');
  // Its search was deleted in the very seconds in which the bank was asked: then nothing else finds it.
  const lost = await readAll(() => supabaseAdmin.from('ListingOffer').select('*').is('sent_by_rule', null).not('sent_by_revision', 'is', null).eq('status', 'accepted').is('ending', null).is('rule_told->ask', null), 'Offers');
  // `had`: the bank was asked for it at some time. `busy`: it is being asked, or holds it.
  const [had, busy] = [new Set(), new Set()];
  const open = [...waiting, ...lost];
  for (let i = 0; i < open.length; i += PAGE) {
    const { data: begun, error: begunError } = await OURS(supabaseAdmin.from('AgentAttempt').select('provider_ref, reservation_state')).in('provider_ref', open.slice(i, i + PAGE).map((offer) => offer.id));
    if (begunError) throw failed('Holds read failed', begunError);
    for (const one of begun) { had.add(one.provider_ref); if (one.reservation_state === 'reserved') busy.add(one.provider_ref); }
  }
  const held = await readAll(heldOnes, 'Holds');
  const done = { recovered: await each(left, 'hold_recovery', (attempt) => recover(attempt, now)),
    let_go: await each(going, 'hold_release', async (attempt) => letItGo(await offerOf(attempt), attempt, attempt.events.find((one) => one.did === 'letting_go').why)),
    placed: await each(waiting.filter((offer) => !had.has(offer.id)), 'hold_waiting', place),
    changed: await each(held, 'hold_changed', letGoChanged),
    // (One that was let go right now answers that it is gone.)
    over_month: await each(held, 'hold_month', (attempt) => letGoOverMonth(attempt, now)),
    asked: await each(lost.filter((offer) => !busy.has(offer.id) && !offer.rule_told?.changed), 'hold_without_search', (offer) => tellAsk(offer, 'SEARCH_CHANGED')),
    // One that nobody had allowed, and that Stripe wouldn't let go of: not only once an hour.
    // And the ones of the last quarter of an hour: the server may have stopped right before the second look, or that couldn't get through.
    stopped: await each(held.filter((attempt) => attempt.events.some((one) => one.did === 'stopped' || (one.did === 'held' && Date.parse(one.at) > Date.now() - 15 * 60 * 1000))), 'hold_stopped', (attempt) => require('../../marketplace/holdWatchman').look(attempt.id)) };
  await tellLeft(now);
  await tellSellers(now);
  if (done.recovered || done.let_go) logger.info('deals.holds_swept', done);
  return done;
}

/**
 * For the page of an offer that a seller has said yes to, while nothing is held for it: when Pantopus holds the card, or why it doesn't. { waits, line, also }, or null when there is
 * nothing to say. The same as the notice said, which may be deleted, but the hours as they are now: they may have been changed since. `also`: that they can do it themself, for a page that has
 * no button for it beside this. `change_hours`: the way to other hours, while it waits for them. `waits` is also true in the seconds in which the bank is being asked (`asking`): there is nothing for them to do, and nothing for them to hold beside it.
 */
async function pageLine(offer) {
  if ((await askedAmong([offer.id])).has(offer.id)) return { waits: true, asking: true, line: 'I’m asking your bank now. Nothing is held until it says yes.', also: '', change_hours: null };
  const told = offer.rule_told || {};
  const said = told.ask || told.changed;
  if (said) return said.line ? { waits: false, line: `${said.line} So I don’t hold your card for it. Reserve it yourself, or release it if you don’t want it.` } : null;
  const waits = Object.keys(WAITS).map((code) => told[`waits:${code}`] && { code, ...told[`waits:${code}`] }).filter(Boolean).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  const watch = waits && offer.sent_by_rule ? await permissionFor(offer.sent_by_rule) : null;
  if (!watch) return null;
  const { zone, rule_id: ruleId } = watch.permission;
  const forHours = waits.code === 'HOURS';
  const next = forHours ? await rpc('item_hold_window', { p_permission: watch.permission, p_at: new Date().toISOString() }) : { ok: Date.parse(waits.from) <= Date.now(), next: waits.from };
  const from = !next.ok && next.next ? `I can reserve it from ${when(zone, next.next)}${forHours ? ', in your hours' : ', with this card'}.` : 'I reserve it for you in the next minutes.';
  return { waits: true, line: `${from} Nothing is held yet.`, also: 'You can also reserve it yourself.', change_hours: forHours && !next.ok ? { label: 'Change hours', deal_id: ruleId, method: 'GET', path: `/api/ai/deals/${ruleId}/hold-permission/hours` } : null };
}

/** Which of these offers the bank is being asked for right now. Taken back in this moment, a yes is canceled only once the bank has answered (settle_item_hold). */
async function askedAmong(offerIds) {
  const { data, error } = await OURS(supabaseAdmin.from('AgentAttempt').select('provider_ref')).in('provider_ref', offerIds.slice(0, PAGE)).eq('dispatch_state', 'claiming');
  if (error) throw failed('Holds read failed', error);
  return new Set(data.map((one) => one.provider_ref));
}

/** Which of these offers had their card held by itself. Both sides need its page and its buttons then, also somebody who isn't on the list of `deal_reserve`. */
async function heldAmong(offerIds) {
  const held = new Set();
  // A hundred at a time: all of them in one address would be too long for it.
  for (let i = 0; i < offerIds.length; i += PAGE) {
    const { data, error } = await OURS(supabaseAdmin.from('AgentAttempt').select('provider_ref')).in('provider_ref', offerIds.slice(i, i + PAGE)).not('payment_id', 'is', null);
    if (error) throw failed('Holds read failed', error);
    for (const one of data) held.add(one.provider_ref);
  }
  return held;
}

/** Whether the bank's hold that just ended was one of these that wasn't to stay: then the buyer has heard why already. */
async function endedByUs(payment) {
  if (!payment.metadata?.agent_attempt_id) return false;
  const { data, error } = await supabaseAdmin.from('AgentAttempt').select('events').eq('id', payment.metadata.agent_attempt_id).maybeSingle();
  if (error) throw failed('Hold read failed', error);
  return Boolean(data?.events.some((one) => ['letting_go', 'stopped'].includes(one.did)));
}

/** Stripe says that a card is held, and no payment of ours knows of it: one that is still being written is finished by sweep, and any other is let go right now. */
async function turnedUp(intent) {
  const data = await require('../../marketplace/holdWatchman').unrecordedItem(intent);
  // One of another place that uses the same account, or one that holdWatchman.js has to look at.
  if (!data || data.dispatch_state === 'claiming') return;
  logger.error('deals.hold_turned_up_late', { attemptId: intent.metadata.agent_attempt_id });
  await itemHold.cancel(intent.id);
}

module.exports = { afterChange, pageLine, isBegun, turnedUp, permissionFor, wasForCard, isTakenBack, tellSellers, mayHold, place, afterYes, afterCorrection, heldAmong, askedAmong, sweep, endedByUs, FREE_MS };
