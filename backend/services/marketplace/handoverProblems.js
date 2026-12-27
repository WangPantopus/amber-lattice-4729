'use strict';

/**
 * "Something is wrong" with an item whose card is held, was charged in the last two days, or whose hold ended after its seller had given it away: the list for the person at Pantopus who looks at it, what
 * they can do, and who is told when nobody has begun (docs/product/deal-agent/13-spending-rules.md, section 9). They can let the hold go, set a time both
 * told them, ask the buyer once more, give the money back, or say that the sale stands. They can't charge a card, and neither can anything here. What
 * they do is one step in the database under the sale's own lock (look_at_item_problem), and every step stays in its log.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const handoff = require('../deals/items/handoff');
const { DealError } = require('../deals/switches');
const words = require('../deals/words');
const sales = require('./listingOfferService');
const { saidOf } = require('./handover');

const HOUR_MS = 60 * 60 * 1000;
const LISTING = 'id, title, status, latitude, longitude, handoff';
const PAGE = 200;
/** The hold is over, nothing was charged, and the seller said that the buyer has it: they have neither the item nor the money (look_at_item_problem). */
const hasEnded = (offer) => ['letting_go', 'let_go', 'closed'].includes(offer.ending) && Boolean(offer.handover?.handed_over_at);
const isOpen = (offer) => Boolean(offer.handover?.problem) && !offer.handover.problem.solved_at && (hasEnded(offer) || (([null, 'charging', 'charged'].includes(offer.ending ?? null)) && (offer.ending || offer.status === 'accepted')));

/** By when somebody has to have begun, as item_problem_due in the database says it. */
function dueOf(offer, held) {
  const at = Date.parse(offer.handover.problem.at);
  const ends = !offer.ending && held?.authorization_expires_at ? Date.parse(held.authorization_expires_at) - 12 * HOUR_MS : Infinity;
  return Math.max(Math.min(at + 24 * HOUR_MS, ends), at + 2 * HOUR_MS);
}

const STATES = { charging: 'checking', charged: 'charged', letting_go: 'ended', let_go: 'ended', closed: 'ended' };
const DID = { begin: 'Began', ask: 'Asked the buyer once more', new_time: 'Set a new time', let_go: 'Decided to let the hold go', give_back: 'Decided to give the money back', settle: 'Settled it' };

/** The open ones, the most pressing first; or one, also when it is settled. For admins alone: names, and never what the two wrote to each other. */
async function list({ id = null, now = Date.now() } = {}) {
  const rows = [];
  // To the end, by id: a sale that ended with nobody saying that it is settled stays among them, and would take the place of an open one.
  for (let after = null; ;) {
    let query = supabaseAdmin.from('ListingOffer').select(`*, listing:listing_id(${LISTING})`).not('handover->problem', 'is', null);
    query = id ? query.eq('id', id) : query.is('handover->problem->>solved_at', null);
    if (after) query = query.gt('id', after);
    const { data, error } = await query.order('id').limit(PAGE);
    if (error) throw new Error(`Handover problems read failed: ${error.message}`);
    rows.push(...data.filter((offer) => id || isOpen(offer)));
    if (data.length < PAGE) break;
    after = data[data.length - 1].id;
  }
  const people = [...new Set(rows.flatMap((offer) => [offer.buyer_id, offer.seller_id, ...(offer.handover.problem.log || []).map((step) => step.by)]).filter(Boolean))];
  const { data: named, error: namedError } = people.length ? await supabaseAdmin.from('User').select('id, name, username').in('id', people) : { data: [], error: null };
  if (namedError) throw new Error(`Names read failed: ${namedError.message}`);
  const nameOf = new Map(named.map((person) => [person.id, person.name || person.username]));
  const out = await Promise.all(rows.map(async (offer) => {
    const { problem, handed_over_at: given = null } = offer.handover;
    const payments = await sales.checkoutPayments(offer);
    const live = payments.find((one) => !['canceled', 'failed'].includes(one.payment_status)) || payments[0] || null;
    const state = isOpen(offer) ? STATES[offer.ending] || 'held' : 'over';
    const due = dueOf(offer, live);
    const zone = handoff.zoneOf(offer.listing);
    const window = offer.terms?.window;
    return {
      offer_id: offer.id, listing_id: offer.listing_id, payment_id: live?.id || null, title: offer.listing.title, state, amount_cents: live?.amount_total ?? null, amount_text: live ? words.dollars(live.amount_total) : null,
      buyer: { id: offer.buyer_id, name: nameOf.get(offer.buyer_id) || null }, seller: { id: offer.seller_id, name: nameOf.get(offer.seller_id) || null },
      said: { by: problem.by, what: problem.what, text: saidOf(problem), has_it: Boolean(problem.has_it), at: problem.at }, seller_says_they_have_it_at: given,
      agreed_text: window ? `${words.longDay(words.at(window.start, zone), words.at(now, zone))}, ${words.range(words.at(window.start, zone), words.at(window.end, zone))}` : null,
      hold_ends_at: state === 'held' ? live?.authorization_expires_at || null : null, begin_by: new Date(due).toISOString(), begun_at: problem.begun_at || null, begun_by: problem.begun_by ? nameOf.get(problem.begun_by) || 'An admin' : null,
      // Said once to the admins that the hold is over (remind).
      ended_told_at: problem.ended_told_at || null,
      overdue: state !== 'over' && !problem.begun_at && due <= now, solved_at: problem.solved_at || null, solved: problem.solved || null,
      can: { held: ['begin', 'ask', 'new_time', 'let_go', 'settle'], charged: ['begin', 'give_back', 'settle'], checking: ['begin'], ended: ['begin', 'settle'], over: [] }[state].filter((what) => what !== 'begin' || !problem.begun_at),
      log: (problem.log || []).map((step) => ({ did: step.did, text: DID[step.did] || step.did, for: step.for || null, note: step.note || null, at: step.at, by: nameOf.get(step.by) || 'An admin' })),
    };
  }));
  return out.sort((a, b) => Boolean(a.begun_at) - Boolean(b.begun_at) || Date.parse(a.begin_by) - Date.parse(b.begin_by));
}

const REFUSED = {
  NOT_FOUND: () => new DealError(404, 'PROBLEM_NOT_FOUND', 'This sale could not be found.'),
  NO_PROBLEM: () => new DealError(409, 'NO_PROBLEM', 'This is settled already. Reload the page.'),
  OVER: () => new DealError(409, 'SALE_OVER', 'This sale has ended meanwhile. Reload the page.'),
  CHECKING: () => new DealError(409, 'PAYMENT_PENDING', 'Stripe hasn’t said yet whether the card was charged. Try again in a few minutes.'),
  NO_CARD: () => new DealError(409, 'NO_CARD', 'No card is held for this any more.'),
  GIVING_BACK: () => new DealError(409, 'GIVING_BACK', 'Somebody is giving the money back for this one already. Reload the page.'),
  NOTE: () => new DealError(400, 'NOTE_NEEDED', 'Say why, in a few words.'),
  OWN: () => new DealError(403, 'OWN_CASE', 'This is about a sale of your own. Somebody else has to look at it.'),
  // By the clock where the item is, as every other time on this page.
  TIME: ({ until, zone }) => new DealError(409, 'TIME_INVALID', `Choose a time that is still to come and ends by ${words.near(words.at(until, zone), words.at(Date.now(), zone))}, a day before the bank ends the hold.`, { until }),
};
async function look(offerId, adminId, what, note = null, more = {}) {
  const { data, error } = await supabaseAdmin.rpc('look_at_item_problem', { p_offer_id: offerId, p_admin_id: adminId, p_what: what, p_note: note, p_more: more });
  if (error?.message.includes('ITEM_PROBLEM_OWN')) throw REFUSED.OWN();
  if (error) throw new Error(`Problem not saved: ${error.message}`);
  if (data.error) {
    const { data: at } = data.error === 'TIME' ? await supabaseAdmin.from('ListingOffer').select(`listing:listing_id(${LISTING})`).eq('id', offerId).maybeSingle() : { data: null };
    throw (REFUSED[data.error] || REFUSED.NO_PROBLEM)({ ...data, zone: handoff.zoneOf(at?.listing || {}) });
  }
  return data;
}

/** Both sides hear the same thing, each in their own words, once for each step. */
async function tellBoth(offer, key, { icon = '🔎', buyer, seller }) {
  const at = offer.handover.problem.at;
  if (buyer) await sales.tellAbout(offer, offer.buyer_id, { type: 'listing_offer_confirm', icon, key: `listing-looked:${offer.id}:${at}:${key}:buyer`, title: buyer[0], body: buyer[1], closed: buyer[2] ? { title: buyer[2], body: buyer[3] } : null });
  if (seller) await sales.tellAbout(offer, offer.seller_id, { type: 'listing_offer_confirm', icon, key: `listing-looked:${offer.id}:${at}:${key}:seller`, title: seller[0], body: seller[1] });
}

/** With an end of its own, so that another one can follow. */
const sentence = (words) => (/[.!?…”]$/.test(words) ? words : `${words}.`);

/** What an admin does with one of them. `what`: begin, ask, new_time, let_go, give_back or settle. `toBoth`: the note is for the buyer and the seller, once the hold has ended. Answers its row as the list has it. */
async function act({ offerId, adminId, what, note = null, toBoth = false, startsAt = null, endsAt = null, requestId = null }) {
  const title = async () => (await list({ id: offerId }))[0]?.title || 'the item';
  if (what === 'begin') {
    const { offer, title: item } = await look(offerId, adminId, 'begin', note);
    await tellBoth(offer, 'begin', { buyer: [`Somebody is looking at it: ${item}`, 'We’ll be in touch. You don’t have to do anything until then.'], seller: [`Somebody is looking at it: ${item}`, 'We’ll be in touch. You don’t have to do anything until then.'] });
  } else if (what === 'ask') {
    const { offer, title: item } = await look(offerId, adminId, 'ask', note);
    await tellBoth(offer, `ask:${offer.handover.problem.log.length}`, { buyer: [`Do you have ${item}?`, 'We looked at it with both of you. If everything is all right now, confirm it. Only you can.',
      `We looked at it: ${item}`, 'The Marketplace is closed for now, so you can’t confirm there that you have it. Your card isn’t charged without that.'] });
  } else if (what === 'new_time') {
    const { offer, title: item } = await look(offerId, adminId, 'new_time', note, { starts_at: startsAt, ends_at: endsAt });
    const listing = (await supabaseAdmin.from('Listing').select(LISTING).eq('id', offer.listing_id).maybeSingle()).data;
    const zone = handoff.zoneOf(listing || {});
    const when = `${words.longDay(words.at(startsAt, zone), words.at(Date.now(), zone))}, ${words.range(words.at(startsAt, zone), words.at(endsAt, zone))}`;
    await tellBoth(offer, `time:${offer.handover.problem.log.length}`, { icon: '🗓️', buyer: [`New time for ${item}`, `${when}. Your card stays held until then, and you’re charged when you confirm that you have it.`], seller: [`New time for ${item}`, `${when}. The buyer’s card stays held until then. Don’t hand it over until its page says Paid.`] });
  } else if (what === 'let_go') {
    // Who and why, before it happens.
    const { offer } = await look(offerId, adminId, 'let_go', note);
    const payment = (await sales.checkoutPayments(offer)).find((one) => one.payment_status === 'authorized');
    if (!payment) throw REFUSED.NO_CARD();
    await sales.letGoByPantopus(payment, adminId);
  } else if (what === 'give_back') {
    const { offer } = await look(offerId, adminId, 'give_back', note);
    const payment = (await sales.checkoutPayments(offer)).find((one) => !['canceled', 'failed'].includes(one.payment_status));
    const done = await require('../paymentRefundService').create({ paymentId: payment.id, amount: null, reason: 'requested_by_customer', description: 'Marketplace handover problem', requestId, actorId: adminId, actorMode: 'admin' });
    // The seller's money waits until all of it is back: a refund that isn't through yet leaves this open, to be tapped again.
    if (!done.success) return { ...(await list({ id: offerId }))[0], refund: 'pending' };
    const { offer: settled } = await look(offerId, adminId, 'settle', note, { for: 'buyer' });
    const item = await title();
    await tellBoth(settled, 'buyer', { icon: '↩️', buyer: [`Your money for ${item} is on its way back`, 'We looked at it. All of it goes back to your card. Your bank may take a few days.'], seller: [`The sale of ${item} was undone`, 'We looked at it, and the buyer gets their money back. If it’s still with them, ask them to give it back.'] });
  } else if (what === 'settle') {
    const { offer, title: item } = await look(offerId, adminId, 'settle', note, { for: 'seller' });
    // A page from before told its admin that only admins read the note: it goes out only when the page said that both will.
    const settledWords = toBoth ? sentence(note) : 'It’s settled now.';
    if (offer.ending === 'charged') await tellBoth(offer, 'seller', { icon: '✅', buyer: [`We looked at it: ${item}`, 'The sale stands. If you see it differently, contact support.'], seller: [`We looked at it: ${item}`, 'The sale stands, and your money goes on its way.'] });
    // Nothing is held any more, so nothing "goes on as before": both read what the admin wrote for them, and that nothing was charged.
    else if (offer.ending) await tellBoth(offer, `settled:${offer.handover.problem.log.length}`, { buyer: [`We looked at it: ${item}`, `${settledWords} Your card wasn’t charged, and nothing is held on it.`], seller: [`We looked at it: ${item}`, `${settledWords} The hold on the buyer’s card has ended, and nothing was charged.`] });
    else await tellBoth(offer, `settled:${offer.handover.problem.log.length}`, { buyer: [`We looked at it: ${item}`, 'It goes on as before. Your card is still held, and you’re charged when you confirm that you have it.'], seller: [`We looked at it: ${item}`, 'It goes on as before. The buyer’s card is still held. Don’t hand it over until its page says Paid.'] });
  } else throw new DealError(400, 'INVALID_REQUEST', 'That isn’t something you can do here.');
  return (await list({ id: offerId }))[0];
}

/**
 * Every 10 minutes (jobs/index.js): half of the time is over and nobody has begun, or all of it is; or the hold has ended while it is open. Each is said once, to those who have to know. While one is
 * overdue nothing new is bought by itself for the two people of that sale (item_problem_overdue in the database).
 */
async function remind(now = Date.now()) {
  let told = 0;
  for (const row of await list({ now })) {
    // Once a day until somebody has settled it: looking at it isn't enough, the seller has neither the item nor the money.
    if (row.state === 'ended' && !(now - Date.parse(row.ended_told_at) < 24 * 60 * 60 * 1000)) {
      try {
        if (!(await look(row.offer_id, null, 'ended')).again) { told += 1; await require('../adminAlerts').notifyHandoverProblem({ offerId: row.offer_id, stage: 'ended' }); }
      } catch (err) {
        logger.warn('The end of a hold with an open problem was not said', { offerId: row.offer_id, error: err.message });
      }
    }
    if (row.begun_at || row.state === 'over') continue;
    const at = Date.parse(row.said.at);
    const due = Date.parse(row.begin_by);
    const stage = due <= now ? 'overdue' : at + (due - at) / 2 <= now ? 'half' : null;
    if (!stage) continue;
    try {
      const done = await look(row.offer_id, null, stage);
      if (done.again) continue;
      told += 1;
      await require('../adminAlerts').notifyHandoverProblem({ offerId: row.offer_id, stage, beginBy: row.begin_by, holdEndsAt: row.hold_ends_at });
      if (stage === 'overdue') await require('../alertingService').sendAlert({ severity: 'critical', title: 'A Marketplace handover problem is overdue', message: 'Nobody has begun to look at it in time.', metadata: { offerId: row.offer_id }, dedup_key: `listing-problem-overdue:${row.offer_id}:${row.said.at}` });
    } catch (err) {
      logger.warn('A handover problem was not said again', { offerId: row.offer_id, error: err.message });
    }
  }
  return told;
}

module.exports = { list, act, remind, dueOf };
