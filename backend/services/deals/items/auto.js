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
const { itemDealsOn, itemDealsOnOrThrow } = require('../switches');
const facts = require('./facts');
const handoff = require('./handoff');
const inbox = require('./inbox');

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
    const done = await listingOfferService.acceptByRule({ offer: one.offer, rule: row, factsVersion: listing.facts_version });
    // Taken, changed or stopped in the same moment: whatever came first stands. One that isn't covered after all leaves the next one.
    if (done.error === 'OUTSIDE') continue;
    if (done.error) { logger.info('deals.auto_yes_refused', { ruleId: row.id, kind: done.error }); return null; }
    await tell(row, listing, one);
    return done.offer;
  }
  return null;
}

/** A receipt in the instruction's own history, and a notice to its owner: whom, how much, and what comes next. */
async function tell(row, listing, one) {
  const buyerName = await require('../talk/tell').firstOf(one.offer.buyer_id);
  const price = words.dollars(one.said.total_cents);
  await standing.recordRun({ ...row, kind: 'deal_accepted' }, { ok: true, name: 'deal_accepted', summary: `Accepted ${buyerName}’s ${price} offer`, outcome: { listing_id: listing.id, offer_id: one.offer.id, about: listing.title, name: buyerName, price, from_cents: row.config.auto.from_cents } });
  await standing.notify(row.user_id, { title: `I accepted ${buyerName}’s ${price} offer`, body: `${listing.title}, as you set it up. They still have to pay. Wait for confirmation before handoff.`, link: `pantopus://listings/${listing.id}/offers`, key: `deal:${row.id}:accepted:${one.offer.id}`, ruleId: row.id, kind: 'deal_accepted', expiresAt: Date.now() + dealStore.KEEP_MS });
}

/** The switch went off, or the item changed: the permission goes with it and has to be given anew, so that nothing that came meanwhile is taken. */
async function withdraw(row, { changed = null } = {}) {
  if (await dealStore.change(row, { config: { ...row.config, auto: null } })) {
    await standing.notify(row.user_id, { title: 'I won’t say yes by myself', body: changed ? `${changed} changed. Allow it again if you still want it. I go on comparing your offers, and you accept.` : 'That isn’t available right now. I go on comparing your offers, and you accept.', link: `pantopus://deals/${row.id}`, key: `deal:${row.id}:auto-off:${row.revision}`, ruleId: row.id, kind: 'deal_auto_off', expiresAt: Date.now() + dealStore.KEEP_MS });
  }
}

const withPermission = () => supabaseAdmin.from('AgentRule').select(dealStore.FIELDS).eq('kind', dealStore.KIND).eq('enabled', true).eq('config->>role', 'seller').not('config->>auto', 'is', null).gt('ends_at', new Date().toISOString());
/** Every 2 minutes, with the negotiations (services/deals/talk/run.js). */
async function runAll(now = Date.now()) {
  const { data, error } = await withPermission().order('updated_at', { ascending: true }).limit(200);
  if (error) throw new Error(`Permissions read failed: ${error.message}`);
  let taken = 0;
  for (const row of data || []) {
    try { if (await consider(row, now)) taken += 1; } catch (err) { logger.warn('deals.auto_yes_failed', { ruleId: row.id, error: err.message }); }
  }
  return taken;
}

module.exports = { AUTO, WAIT_MS, autoOn, covered, consider, isCurrent, runAll };
