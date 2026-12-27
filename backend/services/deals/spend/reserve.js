'use strict';

/**
 * "Reserve one match for me" (docs/product/deal-agent/13-spending-rules.md, section 5). Two ways lead to an offer in the buyer's name: a buyer's Pantopus and a seller
 * have settled on terms, and it sends exactly those; or something fits that asks no more than the buyer aims for, so that there is nothing to
 * discuss, and it offers the full price. The seller says yes or not, as to any offer. One at a time for a search; the database asks for the
 * permission in the same step (guard_rule_offer), and never lets it change an offer of the buyer's own. Whether a card is held then is hold.js.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const stripeService = require('../../../stripe/stripeService');
const standing = require('../../ai/rules');
const facts = require('../items/facts');
const talkStore = require('../items/talk/store');
const permission = require('./permission');
const dealStore = require('../store');
const words = require('../words');
const { autoHoldOnOrThrow } = require('../switches');

const HOUR = 60 * 60 * 1000;
const PAGE = 100;

/** Whether these terms are something the search may agree to by itself: never more than the sheet said (`most`). What isn't stays with the buyer, who has the button for it. */
function covers(row, listing, step, now, most) {
  const { config } = row;
  const { terms } = step;
  return Boolean(terms.window) && Date.parse(terms.window.start) >= now + HOUR && terms.total_cents > 0 && terms.total_cents <= Math.min(config.limit_cents, most)
    && (!config.by || Date.parse(terms.window.end) <= Date.parse(config.by)) && (config.handoff === 'either' || config.handoff === terms.handoff)
    && listing.item_facts?.kind === config.kind && config.must.every((must) => facts.meets(listing, must) === 'yes');
}

/** Whether a card sale of this seller can be held. Someone who can't take one yet, and a sum too small for a card, is left to the buyer: a yes would only use the permission up. */
async function canBePaid(sellerId, cents) {
  const { data, error } = await supabaseAdmin.from('StripeAccount').select('stripe_account_id, charges_enabled, payouts_enabled').eq('user_id', sellerId).maybeSingle();
  if (error) throw new Error(`Payout account read failed: ${error.message}`);
  return Boolean(data?.stripe_account_id && data.charges_enabled && data.payouts_enabled) && stripeService.cardPays(sellerId, cents);
}

/**
 * One agreement for a permission: once a seller has said yes to an offer that it sent, it is used, whatever became of that. It ends here, so that the page says so
 * too (the database refuses a second one in any case, guard_rule_offer).
 */
async function isUsed(watch, row) {
  // (With other hours the permission is newer than the yes that it was used for.)
  const { data, error } = await supabaseAdmin.from('ListingOffer').select('id, status, ending').eq('sent_by_rule', row.id).not('accepted_until', 'is', null).or(`responded_at.gte.${new Date(watch.created_at).toISOString()}${watch.used_for ? `,id.eq.${watch.used_for}` : ''}`).limit(5);
  if (error) throw new Error(`Offers read failed: ${error.message}`);
  if (!data.length && !watch.used_for) return false;
  // One that stands may still wait for its hold (hold.js): that needs the permission.
  if (data.some((offer) => offer.status === 'accepted' && !offer.ending)) return true;
  const { error: endError } = await supabaseAdmin.from('AgentWatch').update({ status: 'completed', updated_at: new Date().toISOString() }).eq('id', watch.id).eq('status', 'active');
  if (endError) throw new Error(`Permission not ended: ${endError.message}`);
  return true;
}

/** One search: sends what it settled on, if it may. Answers the offer, or null. */
async function forGoal(given, now = Date.now()) {
  const row = await dealStore.find(given.user_id, given.id);
  const watch = row && await permission.latest(row);
  if (!row || !permission.stands(watch, row)) return null;
  if (await isUsed(watch, row)) return null;
  const { per_purchase_cents: most, card } = watch.permission;
  const { data: owner, error } = await supabaseAdmin.from('User').select('*').eq('id', row.user_id).maybeSingle();
  if (error || !owner) throw new Error('Owner read failed');
  if (!(await autoHoldOnOrThrow(owner))) return null;
  const find = require('../items/find');
  const found = await find.matchesFor(row, { now, plain: true, fresh: true });
  // They have one, or an offer of theirs waits for an answer: nothing is offered beside it.
  if (find.agreedIn(found) || find.waitsIn(found)) return null;
  const threads = await require('../items/talk/run').goalThreads(row);
  for (const thread of threads.filter((one) => one.state === 'agreed' && Date.parse(one.expires_at) > now)) {
    // Taken over: from then on the buyer does everything there themself.
    if (talkStore.manualAt(thread, 'buyer')) continue;
    const [steps, listing] = await Promise.all([talkStore.stepsOf([thread]), require('../items/listing').read(thread.subject_id)]);
    const step = (steps.get(thread.id) || []).find((one) => one.revision === thread.agreed_revision);
    if (!step || !covers(row, listing, step, now, most) || (card && !(await canBePaid(listing.user_id, step.terms.total_cents)))) continue;
    const offer = await send(row, owner, listing, { talk: { id: thread.id, revision: thread.agreed_revision } });
    if (offer) return offer;
  }
  // Settled on one already: that is the buyer's to finish, and nothing else is offered beside it.
  return threads.some((one) => one.state === 'agreed' && Date.parse(one.expires_at) > now) ? null : atFullPrice(row, owner, found, now, { most, card });
}

/** What fits and asks no more than they aim for, the best first. Never a second try where an offer of theirs was turned down or taken back. */
async function atFullPrice(row, owner, found, now, { most, card }) {
  const find = require('../items/find');
  const { config } = row;
  const { data: sent, error } = await supabaseAdmin.from('ListingOffer').select('listing_id, status, sent_by_rule, created_at').eq('buyer_id', row.user_id).order('created_at', { ascending: false }).limit(500);
  if (error) throw new Error(`Offers read failed: ${error.message}`);
  const mine = sent.filter((one) => one.sent_by_rule === row.id);
  if (mine.some((one) => ['pending', 'countered', 'accepted'].includes(one.status)) || mine.filter((one) => Date.parse(one.created_at) > now - 24 * HOUR).length >= config.per_day) return null;
  const had = new Set(sent.map((one) => one.listing_id));
  const { fullPrice } = require('../items/talk/run');
  for (const item of [...found.fits].sort(find.ORDERS[config.priority] || find.ORDERS.best_value)) {
    // Not all of their words are in it: shown to them, and left to them.
    if (item.unsaid?.length || !item.slot || had.has(item.listing.id)) continue;
    const full = fullPrice(item, config, now);
    if (full?.decision.why !== 'at_aim' || !covers(row, item.listing, { terms: full.whole }, now, most)) continue;
    // The two have discussed it: that stays between them.
    if (await talkStore.ofPair(item.listing.id, row.user_id)) continue;
    const { whole } = full;
    if (card && !(await canBePaid(item.listing.user_id, whole.total_cents))) continue;
    const offer = await send(row, owner, item.listing, { terms: { facts_version: item.listing.facts_version, item_cents: whole.item_cents, handoff: whole.handoff, starts_at: whole.window.start, ends_at: whole.window.end, loading: whole.loading } });
    if (offer) return offer;
  }
  return null;
}

/** One offer in their name, or null when it can't be: they have one there already, the item is gone, or something ended the permission in the same moment. */
async function send(row, owner, listing, what) {
  try {
    const { offer } = await require('../../marketplace/listingOfferService').createOffer({ listingId: listing.id, buyerId: owner.id, buyer: owner, ...what, rule: { id: row.id, revision: row.revision } });
    await tell(row, listing, offer, Boolean(what.talk));
    return offer;
  } catch (err) {
    if (err.code !== '23514' && err.code !== '23505' && !(err.status >= 400 && err.status < 500)) throw err;
    logger.info('deals.reserve_not_sent', { ruleId: row.id, listingId: listing.id, code: err.code });
    return null;
  }
}

async function tell(row, listing, offer, settled) {
  const name = await require('../talk/tell').firstOf(offer.seller_id);
  const price = words.dollars(Math.round(Number(offer.amount) * 100));
  await standing.recordRun({ ...row, kind: 'deal_sent' }, { ok: true, name: 'deal_sent', summary: `Sent ${name} your ${price} offer`, outcome: { listing_id: listing.id, offer_id: offer.id, about: listing.title, name, price, line: `I sent ${name} ${settled ? `the ${price} we settled on` : `their full price, ${price}`}, as you allowed. It’s reserved once they say yes.` } });
  await standing.notify(row.user_id, { title: `I sent ${name} your ${price} offer`, body: `${listing.title}, as you allowed. It’s reserved once they say yes. Nothing is held on your card yet.`, link: `pantopus://listings/${listing.id}`, key: `deal:${row.id}:sent:${offer.id}`, ruleId: row.id, kind: 'deal_sent' });
}

/** What was taken back of the offers that it sent, for "What happened": read from the offers, as the step that does it writes nothing twice. Not a reservation that its buyer released on its own page. */
async function takenBack(row) {
  const { data, error } = await supabaseAdmin.from('ListingOffer').select('amount, updated_at').eq('sent_by_rule', row.id).eq('status', 'withdrawn').or('ending.is.null,ending_note->>via.eq.permission').order('updated_at', { ascending: false }).limit(5);
  if (error) throw new Error(`Offers read failed: ${error.message}`);
  return data.map((offer) => ({ at: new Date(offer.updated_at).toISOString(), line: `Took back the ${words.dollars(Math.round(Number(offer.amount) * 100))} offer` }));
}

/** Every two minutes: every permission for a thing that stands. */
async function runAll(now = Date.now()) {
  let sent = 0;
  for (let after = null; ;) {
    let query = supabaseAdmin.from('AgentWatch').select('id, user_id, permission').eq('kind', 'shopping_errand').eq('status', 'active').not('permission', 'is', null).gt('expires_at', new Date(now).toISOString()).order('id').limit(PAGE);
    if (after) query = query.gt('id', after);
    const { data, error } = await query;
    if (error) throw new Error(`Permissions read failed: ${error.message}`);
    for (const watch of data) {
      try { if (await forGoal({ id: watch.permission.rule_id, user_id: watch.user_id }, now)) sent += 1; } catch (err) { logger.warn('deals.reserve_failed', { ruleId: watch.permission.rule_id, error: err.message }); }
    }
    if (data.length < PAGE) return sent;
    after = data[data.length - 1].id;
  }
}

module.exports = { forGoal, runAll, covers, takenBack };
