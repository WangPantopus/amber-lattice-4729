/**
 * tradeService.js — Trade / swap proposal system for marketplace listings.
 *
 * Manages the full trade lifecycle: propose, respond (accept/decline),
 * complete, and cancel. All mutations notify relevant parties via
 * notificationService.
 *
 * An accepted trade holds each of its listings as an accepted offer does (pending_pickup). The database moves a trade and all of its listings in one step
 * (move_listing_trade), under locks that everything else that sells an item takes too: so a trade that is completed was still standing, and what it kept goes back
 * on sale only where nobody else holds it. A listing that its owner puts back on sale, away, marks sold or deletes ends its trades in that same step (take_listing_back).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const notificationService = require('../notificationService');
const { assertListingInteractionAllowed } = require('./listingBlocks');
const { loadTaskPersonName } = require('../../utils/listingCreatorIdentity');

// ─── Helpers ─────────────────────────────────────────────────

async function fetchTrade(tradeId) {
  const { data, error } = await supabaseAdmin
    .from('ListingTrade')
    .select('*')
    .eq('id', tradeId)
    .single();

  if (error || !data) {
    const err = new Error('Trade not found');
    err.status = 404;
    throw err;
  }
  return data;
}

const refuse = (status, code, message) => Object.assign(new Error(message), { status, code });
const listingIdsOf = (trade) => [...new Set([trade.target_listing_id, ...(trade.offered_listing_ids || [])])];

const BECOMES = { accept: 'accepted', decline: 'declined', complete: 'completed', call_off: 'cancelled' };
const REFUSED = {
  NOT_FOUND: () => refuse(404, undefined, 'Trade not found'),
  NOT_YOURS: (what) => refuse(403, undefined, { accept: 'Only the target user can respond to this trade', decline: 'Only the target user can respond to this trade', complete: 'Only trade participants can complete a trade' }[what] || 'Only the proposer can cancel a trade'),
  NOT_OPEN: (what) => refuse(400, undefined, { complete: 'Trade must be accepted before completing', call_off: 'This trade is over already' }[what] || 'Trade is no longer pending'),
  UNAVAILABLE: () => refuse(409, undefined, 'A listing in this trade is no longer available'),
  TRADE_OVER: () => refuse(409, 'TRADE_OVER', 'An item in this trade isn’t available any more, so the trade can’t be completed. You can call it off.'),
  CHANGED: () => refuse(409, 'TRADE_CHANGED', 'This trade changed a moment ago. Look at it again.'),
};

/**
 * One step of a trade, with all of its listings, or none of it (move_listing_trade). `trade`: as it was read before. Throws what it is refused with. An error says nothing about whether it
 * happened, as the answer may be what was lost: then the trade's own row says, which can't be apart from its listings.
 */
async function move(trade, actorId, what) {
  const ask = () => supabaseAdmin.rpc('move_listing_trade', { p_trade_id: trade.id, p_actor_id: actorId, p_what: what });
  let { data: done, error } = await ask();
  // Another trade of these items was accepted in this very moment: it is known now.
  for (let i = 0; i < 2 && done?.error === 'CHANGED'; i += 1) ({ data: done, error } = await ask());
  if (error) {
    const { data: now, error: unread } = await supabaseAdmin.from('ListingTrade').select('*').eq('id', trade.id).maybeSingle();
    if (!unread && now && now.status !== trade.status && now.status === BECOMES[what]) return now;
    logger.error('trade.move_error', { error: error.message, tradeId: trade.id, what, unread: unread?.message });
    // Somebody else had one of its items in hand for longer than the database waits, or in the other order.
    if (['55P03', '40P01'].includes(error.code)) throw REFUSED.CHANGED();
    throw new Error(`Failed to ${what.replace('_', ' ')} trade: ${error.message}`);
  }
  if (done.error) throw (REFUSED[done.error] || REFUSED.CHANGED)(what);
  // Trades from before this one that were still open for the same items ended with it.
  for (const one of done.closed) for (const userId of [one.proposer_id, one.target_user_id]) if (userId !== actorId) await tellOver(one, userId);
  return done.trade;
}

/** Somebody's accepted trade ended because an item of it went to somebody else. Never throws. */
const tellOver = (trade, userId) => notificationService.createNotification({
  userId, type: 'listing_trade_declined', title: 'Trade ended', link: `/listing/${trade.target_listing_id}`, metadata: { tradeId: trade.id, listingId: trade.target_listing_id },
  body: `Your trade for ${trade.title || 'an item'} has ended: something in it isn’t available any more.`,
}).catch((err) => logger.warn('trade.over.notification_error', { error: err.message, tradeId: trade.id }));

/** The other side of a trade that was called off hears it. `title`: what it was about. An item of it may be a third person's by now: what they do with it is news to both sides, without their name. */
async function tellCalledOff(trade, byUserId, sold = null) {
  if (![trade.proposer_id, trade.target_user_id].includes(byUserId)) return void await Promise.all([trade.proposer_id, trade.target_user_id].map((userId) => tellOver(trade, userId)));
  try {
    const userId = byUserId === trade.proposer_id ? trade.target_user_id : trade.proposer_id;
    const [{ data: listing }, name] = await Promise.all([
      supabaseAdmin.from('Listing').select('title').eq('id', trade.target_listing_id).maybeSingle(), loadTaskPersonName(byUserId, 'Someone', userId)]);
    const title = listing?.title || 'an item';
    await notificationService.createNotification({
      userId, type: 'listing_trade_declined', title: 'Trade called off', link: `/listing/${trade.target_listing_id}`, metadata: { tradeId: trade.id, listingId: trade.target_listing_id },
      body: sold ? `${name} marked ${sold} as sold, so your trade for ${title} has ended. If you made the trade, mark your own item as sold too.` : `${name} called off your trade for ${title}.`,
    });
  } catch (err) {
    logger.warn('trade.cancel.notification_error', { error: err.message, tradeId: trade.id });
  }
}

// ─── Public API ──────────────────────────────────────────────

async function proposeTrade({ targetListingId, proposerId, offeredListingIds, message, cashSupplement }) {
  // 1. Fetch target listing — verify active and open to trades
  const { data: targetListing, error: listingErr } = await supabaseAdmin
    .from('Listing')
    .select('id, user_id, title, status, open_to_trades')
    .eq('id', targetListingId)
    .single();

  if (listingErr || !targetListing) {
    const err = new Error('Target listing not found');
    err.status = 404;
    throw err;
  }
  if (targetListing.status !== 'active') {
    const err = new Error('Target listing is not active');
    err.status = 400;
    throw err;
  }
  if (!targetListing.open_to_trades) {
    const err = new Error('Target listing is not open to trades');
    err.status = 400;
    throw err;
  }

  const targetUserId = targetListing.user_id;

  // 2. Reject self-trades
  if (proposerId === targetUserId) {
    const err = new Error('Cannot trade with yourself');
    err.status = 400;
    throw err;
  }

  await assertListingInteractionAllowed(proposerId, targetUserId);

  // 3. Verify all offered listings exist, are active, and owned by proposer
  if (!offeredListingIds || offeredListingIds.length === 0) {
    const err = new Error('Must offer at least one listing');
    err.status = 400;
    throw err;
  }

  const { data: offeredListings, error: offeredErr } = await supabaseAdmin
    .from('Listing')
    .select('id')
    .in('id', offeredListingIds)
    .eq('user_id', proposerId)
    .eq('status', 'active');

  if (offeredErr) {
    const err = new Error('Failed to verify offered listings');
    err.status = 500;
    throw err;
  }
  if (!offeredListings || offeredListings.length !== offeredListingIds.length) {
    const err = new Error('One or more offered listings are invalid');
    err.status = 400;
    throw err;
  }

  // 4. Insert trade
  const { data: trade, error: insertErr } = await supabaseAdmin
    .from('ListingTrade')
    .insert({
      target_listing_id: targetListingId,
      target_user_id: targetUserId,
      offered_listing_ids: offeredListingIds,
      proposer_id: proposerId,
      message: message || null,
      cash_supplement: cashSupplement || 0,
      status: 'proposed',
    })
    .select()
    .single();

  if (insertErr) {
    logger.error('trade.propose.insert_error', { error: insertErr.message });
    throw new Error(`Failed to create trade: ${insertErr.message}`);
  }

  // 5. Notify target user (non-blocking), naming the proposer by their Local Profile as listing offers do
  const proposerName = await loadTaskPersonName(proposerId, 'Someone', targetUserId);
  notificationService.createNotification({
    userId: targetUserId,
    type: 'listing_trade_proposed',
    title: 'Trade proposal',
    body: `${proposerName} wants to trade for your ${targetListing.title}`,
    link: `/listing/${targetListingId}`,
    metadata: { tradeId: trade.id, listingId: targetListingId },
  }).catch(err => logger.warn('trade.propose.notification_error', { error: err.message }));

  return { trade };
}

async function respondToTrade({ tradeId, targetUserId, action }) {
  if (action !== 'accept' && action !== 'decline') {
    const err = new Error('Action must be accept or decline');
    err.status = 400;
    throw err;
  }

  const trade = await fetchTrade(tradeId);

  if (trade.target_user_id !== targetUserId) {
    const err = new Error('Only the target user can respond to this trade');
    err.status = 403;
    throw err;
  }
  if (trade.status !== 'proposed') {
    const err = new Error('Trade is no longer pending');
    err.status = 400;
    throw err;
  }

  if (action === 'accept') {
    await assertListingInteractionAllowed(trade.target_user_id, trade.proposer_id);
    const updated = await move(trade, targetUserId, 'accept');

    // Notify proposer (non-blocking)
    notificationService.createNotification({
      userId: trade.proposer_id,
      type: 'listing_trade_accepted',
      title: 'Trade accepted!',
      body: 'Your trade proposal has been accepted',
      link: `/listing/${trade.target_listing_id}`,
      metadata: { tradeId: trade.id },
    }).catch(err => logger.warn('trade.accept.notification_error', { error: err.message }));

    return { trade: updated };
  }

  // Decline
  const updated = await move(trade, targetUserId, 'decline');

  // Notify proposer (non-blocking)
  notificationService.createNotification({
    userId: trade.proposer_id,
    type: 'listing_trade_declined',
    title: 'Trade declined',
    body: 'Your trade proposal was declined',
    link: `/listing/${trade.target_listing_id}`,
    metadata: { tradeId: trade.id },
  }).catch(err => logger.warn('trade.decline.notification_error', { error: err.message }));

  return { trade: updated };
}

/** Items that are attached to a Home count toward its inventory cap until they are sold or put away (routes/listings.js). For items that just were, by a trade or an offer. Never throws. */
async function givePlacesBack(listingIds, context = 'trade_completed') {
  const { data, error } = await supabaseAdmin.from('Listing').select('id, home_id, layer').in('id', listingIds).eq('is_address_attached', true).not('home_id', 'is', null).in('status', ['sold', 'archived']);
  if (error) logger.warn('marketplace.slot_read_error', { error: error.message, listingIds, context });
  for (const one of data || []) {
    const { error: slotErr } = await supabaseAdmin.rpc('release_inventory_slot', { p_home_id: one.home_id, p_layer: one.layer });
    if (slotErr) logger.warn('marketplace.slot_release_error', { error: slotErr.message, listingId: one.id, context });
  }
}

async function completeTrade({ tradeId, userId }) {
  const trade = await fetchTrade(tradeId);

  if (trade.proposer_id !== userId && trade.target_user_id !== userId) {
    const err = new Error('Only trade participants can complete a trade');
    err.status = 403;
    throw err;
  }
  if (trade.status !== 'accepted') {
    const err = new Error('Trade must be accepted before completing');
    err.status = 400;
    throw err;
  }

  // Completing marks both people's listings sold and asks each for a review.
  await assertListingInteractionAllowed(trade.proposer_id, trade.target_user_id);

  const updated = await move(trade, userId, 'complete');

  // Nobody else who had begun to pay for one of them can have it now, as with every other sale.
  for (const id of listingIdsOf(updated)) await require('./listingOfferService').releaseCheckouts(id);
  await givePlacesBack(listingIdsOf(updated));

  // Notify both parties (non-blocking)
  const otherUserId = userId === trade.proposer_id ? trade.target_user_id : trade.proposer_id;
  [userId, otherUserId].forEach(uid => {
    notificationService.createNotification({
      userId: uid,
      type: 'transaction_review_prompt',
      title: 'Trade completed!',
      body: 'Leave a review for your trade partner',
      link: `/listing/${trade.target_listing_id}`,
      metadata: { tradeId: trade.id },
    }).catch(err => logger.warn('trade.complete.notification_error', { error: err.message }));
  });

  return { trade: updated };
}

/** The proposer takes a proposal back, or either side calls off a trade that was accepted: what it held is on sale again. */
async function cancelTrade({ tradeId, userId }) {
  const trade = await fetchTrade(tradeId);
  const accepted = trade.status === 'accepted';

  if (trade.proposer_id !== userId && trade.target_user_id !== userId) {
    const err = new Error('Only the two people of a trade can call it off');
    err.status = 403;
    throw err;
  }
  if (!accepted && trade.status !== 'proposed') {
    const err = new Error('This trade is over already');
    err.status = 400;
    throw err;
  }
  if (!accepted && trade.proposer_id !== userId) {
    const err = new Error('Only the proposer can cancel a trade');
    err.status = 403;
    throw err;
  }

  const updated = await move(trade, userId, 'call_off');
  // (Also when the other one had said yes to it in this very moment.)
  if (updated.responded_at) await tellCalledOff(updated, userId);

  return { trade: updated };
}

module.exports = {
  proposeTrade,
  respondToTrade,
  completeTrade,
  cancelTrade,
  tellCalledOff,
  givePlacesBack,
};
