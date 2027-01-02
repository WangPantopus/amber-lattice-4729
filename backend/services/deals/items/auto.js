'use strict';

/**
 * The seller's automatic yes (docs/product/deal-agent/07-items-contract.md, section 10), on a switch of its own: one offer on one item, once, of at
 * least the price they named, in time and loaded as they asked. Rules pick the best one by their strategy; the database checks every one of
 * those terms again and says yes, or doesn't (accept_listing_offer_by_rule). Everyone else is let go and told, as after a yes by hand. The
 * buyer still pays by hand.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const pauses = require('../../ai/pauses');
const standing = require('../../ai/rules');
const { isFeatureEnabledOrThrow, isFeatureEnabled } = require('../../featureFlagService');
const dealStore = require('../store');
const words = require('../words');
const { itemDealsOn, itemDealsOnOrThrow, onNow } = require('../switches');
const facts = require('./facts');
const handoff = require('./handoff');
const inbox = require('./inbox');
const offers = require('./offers');

const AUTO = 'deal_auto_accept';
const autoOn = async (user) => await itemDealsOn(user) && isFeatureEnabled(AUTO, user);
/** For a job: a switch that can't be read stops this run, and says nothing about the switch. */
const autoOnOrThrow = async (user) => await itemDealsOnOrThrow(user) && isFeatureEnabledOrThrow(AUTO, user);

// As with an answer in a discussion: a yes that came at once would tell a buyer who tries one price after another where it begins.
const WAIT_MS = 5 * 60 * 1000;
/**
 * The offers this permission covers, the best first: for the item alone at least the price they named, an hour of the seller's own, in time and
 * loaded as they asked. Not one that just came, nor one of a buyer who let an earlier offer on it go (`tried`). Pure.
 */
function covered(listing, all, config, { now = Date.now(), tried = new Set() } = {}) {
  const zone = handoff.zoneOf(listing);
  return inbox.rank(all.filter((one) => one.current && one.offer.terms && one.reaches && one.inTime && one.loads && one.said.window && one.said.item_cents >= config.auto.from_cents
    && Date.parse(one.offer.updated_at) + WAIT_MS <= now && !tried.has(one.offer.buyer_id)
    && !(one.said.loading === 'seller' && config.loading !== 'seller') && handoff.inWindows(listing.handoff?.[one.said.handoff], zone, one.said.window)), config.strategy);
}
/** The buyers who made an offer on this item before and let it go: taken back, or left to run out. */
async function triedOn(listingId) {
  const { data, error } = await supabaseAdmin.from('ListingOffer').select('buyer_id').eq('listing_id', listingId).in('status', ['withdrawn', 'expired']).limit(1000);
  if (error) throw new Error(`Earlier offers read failed: ${error.message}`);
  return new Set((data || []).map((row) => row.buyer_id));
}

/** Whether the item is what the seller read when they allowed this (deal_item_rule_is_current in the database). */
const isCurrent = (config, listing) => facts.movedAt(listing) <= Number(config.item_key) && config.ask_cents === Math.round(Number(listing.price) * 100);

/** One seller's permission: says yes to the best offer it covers, or does nothing. Answers the offer it took, or null. */
async function consider(row, now = Date.now()) {
  const { config } = row;
  if (!row.enabled || !config.auto || dealStore.isOver(row) || await pauses.isPaused(row.user_id)) return null;
  const { data: owner, error } = await supabaseAdmin.from('User').select('id, role').eq('id', row.user_id).maybeSingle();
  if (error || !owner) throw new Error('Owner read failed');
  if (!(await autoOnOrThrow(owner))) { await withdraw(row); return null; }
  const listing = await require('./listing').read(config.listing_id);
  if (listing.status !== 'active') return null;
  // Another price, other hours or a corrected fact: the permission was for the item as they read it.
  if (!isCurrent(config, listing)) { await withdraw(row, { changed: listing.title }); return null; }
  const listingOfferService = require('../../marketplace/listingOfferService');
  const [all, tried] = await Promise.all([inbox.measured(listing, config), triedOn(listing.id)]);
  for (const one of covered(listing, all, config, { now, tried })) {
    // Off since this round began: nothing is accepted any more, and the next round says so.
    if (!(await onNow(owner, [AUTO], { item: true }))) return null;
    const done = await listingOfferService.acceptByRule({ offer: one.offer, rule: row, factsVersion: listing.facts_version });
    // Taken, changed or stopped in the same moment: whatever came first stands. One that isn't covered after all leaves the next one.
    if (done.error === 'OUTSIDE') continue;
    if (done.error) { logger.info('deals.auto_yes_refused', { ruleId: row.id, kind: done.error }); return null; }
    await tell(row, listing, one);
    return done.offer;
  }
  return null;
}

/** A notice to the instruction's owner, whom, how much and what comes next, and then a receipt in its own history. */
async function tell(row, listing, one) {
  const buyerName = await require('../talk/tell').firstOf(one.offer.buyer_id);
  const price = words.dollars(one.said.total_cents);
  const { you_receive_cents: net } = await offers.sellerMoney(row.user_id, one.said.total_cents);
  await standing.notify(row.user_id, { title: `I accepted ${buyerName}’s ${price} offer`, body: `${listing.title}, as you set it up. You receive ${words.dollars(net)} after the card fee, once it’s paid. Don’t hand it over before.`, link: `pantopus://listings/${listing.id}/offers`, key: `deal:${row.id}:accepted:${one.offer.id}`, ruleId: row.id, kind: 'deal_accepted', expiresAt: Date.now() + dealStore.KEEP_MS });
  // Last: without it both are told again (tellLeft), and each notice only counts once.
  await standing.recordRun({ ...row, kind: 'deal_accepted' }, { ok: true, name: 'deal_accepted', summary: `Accepted ${buyerName}’s ${price} offer`, outcome: { listing_id: listing.id, offer_id: one.offer.id, about: listing.title, name: buyerName, price, from_cents: row.config.auto?.from_cents ?? null } });
}

/** The switch went off, or the item changed: the permission goes with it and has to be given anew, so that nothing that came meanwhile is taken. */
async function withdraw(row, { changed = null } = {}) {
  if (await dealStore.change(row, { config: { ...row.config, auto: null } })) {
    await standing.notify(row.user_id, { title: 'Automatic acceptance is off', body: changed ? `${changed} changed. Allow it again if you still want it. I go on comparing your offers, and you accept.` : 'That isn’t available right now. I go on comparing your offers, and you accept.', link: `pantopus://deals/${row.id}`, key: `deal:${row.id}:auto-off:${row.revision}`, ruleId: row.id, kind: 'deal_auto_off', expiresAt: Date.now() + dealStore.KEEP_MS });
  }
}

const withPermission = () => supabaseAdmin.from('AgentRule').select(dealStore.FIELDS).eq('kind', dealStore.KIND).eq('enabled', true).eq('config->>role', 'seller').not('config->>auto', 'is', null).gt('ends_at', new Date().toISOString());
const PAGE = 100;
const RUN_MS = 30 * 1000;
// Where a run that ran out of time stopped: the next one goes on from there, so that no permission waits behind others for good.
let from = null;
/** Every 2 minutes, with the negotiations (services/deals/talk/run.js): every permission there is, page by page by id. */
async function runAll(now = Date.now()) {
  await tellLeft(now).catch((err) => logger.warn('deals.auto_yes_not_told', { error: err.message }));
  const startedAt = Date.now();
  let [taken, after] = [0, from];
  from = null;
  for (;;) {
    let query = withPermission().order('id').limit(PAGE);
    if (after) query = query.gt('id', after);
    const { data, error } = await query;
    if (error) throw new Error(`Permissions read failed: ${error.message}`);
    for (const row of data) {
      try { if (await consider(row, now)) taken += 1; } catch (err) { logger.warn('deals.auto_yes_failed', { ruleId: row.id, error: err.message }); }
    }
    if (data.length < PAGE) return taken;
    after = data[data.length - 1].id;
    if (Date.now() - startedAt > RUN_MS) { from = after; return taken; }
  }
}

const TOLD_AFTER_MS = 2 * 60 * 1000;
/**
 * The server stopped right after a yes was written: the instruction names the offer it took (config.accepted_offer), and its history has no receipt.
 * Said now, once: the seller by the same key, and the buyer when nothing told them. A yes of the last two minutes is still being said by whoever wrote it.
 */
async function tellLeft(now = Date.now()) {
  for (let after = null; ;) {
    let query = supabaseAdmin.from('AgentRule').select(dealStore.FIELDS).eq('kind', dealStore.KIND).eq('config->>role', 'seller').not('config->>accepted_offer', 'is', null)
      .gte('updated_at', new Date(now - 24 * 60 * 60 * 1000).toISOString()).lte('updated_at', new Date(now - TOLD_AFTER_MS).toISOString()).order('id').limit(PAGE);
    if (after) query = query.gt('id', after);
    const { data, error } = await query;
    if (error) throw new Error(`Permissions that were used read failed: ${error.message}`);
    if (data.length) {
      const { data: runs, error: runsError } = await supabaseAdmin.from('AgentRequest').select('outcome').eq('kind', 'deal_accepted').in('rule_id', data.map((row) => row.id)).in('outcome->>offer_id', data.map((row) => row.config.accepted_offer));
      if (runsError) throw new Error(`Receipts read failed: ${runsError.message}`);
      const told = new Set((runs || []).map((run) => run.outcome?.offer_id));
      for (const row of data.filter((one) => !told.has(one.config.accepted_offer))) {
        try {
          const { data: offer } = await supabaseAdmin.from('ListingOffer').select('*').eq('id', row.config.accepted_offer).maybeSingle();
          const listing = offer && await require('./listing').read(offer.listing_id);
          if (!listing) continue;
          // The buyers first: the seller's receipt is what says that everybody was told.
          await require('../../marketplace/listingOfferService').tellAcceptedIfUntold(offer, listing.title);
          await tell(row, listing, { offer, said: offers.termsOf(offer) });
        } catch (err) {
          logger.warn('deals.auto_yes_not_told', { ruleId: row.id, error: err.message });
        }
      }
    }
    if (data.length < PAGE) return;
    after = data[data.length - 1].id;
  }
}

module.exports = { AUTO, WAIT_MS, autoOn, covered, consider, isCurrent, runAll };
