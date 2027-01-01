/**
 * tradeService.js — Trade / swap proposal system for marketplace listings.
 *
 * Manages the full trade lifecycle: propose, respond (accept/decline),
 * complete, and cancel. All mutations notify relevant parties via
 * notificationService.
 *
 * An accepted trade holds each of its listings as an accepted offer does (pending_pickup), and the trade's own row says whether that still stands:
 * it is moved from `accepted` once, by whoever is first. Completing it, calling it off, and a listing of it that goes back on sale, away or is deleted
 * (endTradesOf) all ask that one row before any listing changes. So a trade that is completed was still standing, and one that ended can't be.
 *
 * A listing is only changed here as it was read (`updated_at`, which every change of the row moves), and it is read before who holds it: whoever comes to hold it after that has
 * changed it, and then nothing is written over them. A page that was only looked at moves it too, so it is read and tried again, up to TRIES times.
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

// Moves a trade on only from the status its caller read, so two people acting at once can't both move it: the
// loser gets `refusal` (the answer it would have had a moment later) and nothing changes.
// An error says nothing about whether it happened: the answer may be what was lost. So it is asked for again, and then the row says whether it was this step that moved it.
// `unknown`: nobody could say. Then nothing may be undone.
async function moveTrade(tradeId, fromStatus, fields, refusal) {
  const isThis = (row) => row.status === fields.status && ['responded_at', 'completed_at'].every((at) => !fields[at] || Date.parse(row[at]) === Date.parse(fields[at]));
  let failed = null;
  for (let i = 0; i < 3; i += 1) {
    const { data: rows, error } = await supabaseAdmin
      .from('ListingTrade')
      .update({ ...fields, updated_at: new Date().toISOString() })
      .eq('id', tradeId)
      .eq('status', fromStatus)
      .select();
    if (error) { failed = error; continue; }
    if (rows?.length) return { trade: rows[0] };
    if (failed) {
      const { data: row, error: readErr } = await supabaseAdmin.from('ListingTrade').select('*').eq('id', tradeId).maybeSingle();
      if (readErr) { failed = readErr; continue; }
      if (row && isThis(row)) return { trade: row };
    }
    const err = new Error(refusal);
    err.status = 400;
    return { error: err, refused: true };
  }
  // It couldn't be asked for, but it may be read: still as it was, nothing has happened.
  const { data: row, error: unread } = await supabaseAdmin.from('ListingTrade').select('*').eq('id', tradeId).maybeSingle();
  if (!unread && row) return isThis(row) ? { trade: row } : { error: failed };
  logger.error('trade.move_unknown', { error: failed.message, tradeId, to: fields.status });
  return { error: failed, unknown: true };
}

const refuse = (status, code, message) => Object.assign(new Error(message), { status, code });
const listingIdsOf = (trade) => [...new Set([trade.target_listing_id, ...(trade.offered_listing_ids || [])])];

/** The accepted or just completed trades that one of these listings is part of. Throws when unread. */
async function tradesWith(listingIds, statuses) {
  const { data, error } = await supabaseAdmin.from('ListingTrade').select('*').in('status', statuses)
    .or(listingIds.flatMap((id) => [`target_listing_id.eq.${id}`, `offered_listing_ids.cs.{${id}}`]).join(',')).limit(500);
  if (error) throw new Error(`Trades read failed: ${error.message}`);
  return data || [];
}

/** Which of these listings somebody else holds: the buyer of an accepted offer (also while their card is being charged: the offer reads `completed` then, and is accepted again when nothing was charged), or another trade that was accepted later than this one. */
async function heldForOthers(trade) {
  const ids = listingIdsOf(trade);
  const [{ data: offers, error }, trades] = await Promise.all([
    supabaseAdmin.from('ListingOffer').select('listing_id').in('listing_id', ids).or('and(status.eq.accepted,ending.is.null),ending.eq.charging').limit(1000),
    tradesWith(ids, ['accepted', 'completed']),
  ]);
  if (error) throw new Error(`Offers read failed: ${error.message}`);
  const later = trades.filter((one) => one.id !== trade.id && Date.parse(one.responded_at) > Date.parse(trade.responded_at));
  return new Set([...offers.map((offer) => offer.listing_id), ...later.flatMap(listingIdsOf)].filter((id) => ids.includes(id)));
}

const TRIES = 20;
const readKept = async (ids) => {
  const { data, error } = await supabaseAdmin.from('Listing').select('id, updated_at').in('id', ids).eq('status', 'pending_pickup');
  if (error) throw new Error(`Listings read failed: ${error.message}`);
  return data;
};
/** These rows and no newer ones, in one statement. */
const asRead = (listings) => listings.map((one) => `and(id.eq.${one.id},updated_at.eq."${one.updated_at}")`).join(',');

/**
 * What this trade kept goes back on sale, but for `except`, whose owner has just said what becomes of it. One that was sold, put away or promised to somebody else meanwhile stays
 * as it is. Never throws: the trade is over already, or never came to be.
 */
async function releaseTrade(trade, { except = null, only = null } = {}) {
  let left = (only || listingIdsOf(trade)).filter((id) => id !== except);
  try {
    for (let i = 0; i < TRIES && left.length; i += 1) {
      const kept = await readKept(left);
      const others = await heldForOthers(trade);
      const free = kept.filter((one) => !others.has(one.id));
      if (!free.length) return;
      const { data: back, error } = await supabaseAdmin.from('Listing').update({ status: 'active', updated_at: new Date().toISOString() }).eq('status', 'pending_pickup').or(asRead(free)).select('id');
      // (Unanswered, it may have been done: the next reading says.)
      left = error ? free.map((one) => one.id) : free.map((one) => one.id).filter((id) => !back.some((one) => one.id === id));
    }
    if (left.length) logger.error('trade.release_listings_error', { error: 'changed at every try', tradeId: trade.id, listingIds: left });
  } catch (err) {
    logger.error('trade.release_listings_error', { error: err.message, tradeId: trade.id });
  }
}

/** The other side of a trade that was called off hears it. `title`: what it was about. */
async function tellCalledOff(trade, byUserId, sold = null) {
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

/**
 * Before the owner of a listing puts it back on sale, puts it away, marks it sold or deletes it: an accepted trade that it is part of ends here first, so that
 * its other side can't complete it later, over whoever has the item then. Should the step after this one fail, the owner's next tap finds no trade and goes on from there. Refused when the trade was completed a moment ago: they tapped before they could know.
 */
async function endTradesOf(listing, to) {
  const trades = await tradesWith([listing.id], ['accepted', 'completed']);
  if (trades.some((trade) => trade.status === 'completed' && Date.now() - Date.parse(trade.completed_at) < 60 * 1000)) {
    throw refuse(409, 'LISTING_CHANGED', 'This listing changed a moment ago. Reload it and try again.');
  }
  for (const trade of trades.filter((one) => one.status === 'accepted')) {
    const { trade: ended, error, refused } = await moveTrade(trade.id, 'accepted', { status: 'cancelled' }, 'This trade changed a moment ago.');
    if (refused) throw refuse(409, 'LISTING_CHANGED', 'This listing changed a moment ago. Reload it and try again.');
    if (error) throw new Error(`Trade not ended: ${error.message}`);
    await releaseTrade(ended, { except: listing.id });
    await tellCalledOff(ended, listing.user_id, to === 'sold' ? listing.title || 'it' : null);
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

    // Hold every listing in the trade first: active -> pending_pickup, as an accepted offer does
    // (never 'reserved'). Only active listings match, so a listing already promised elsewhere stops the accept, and a
    // failed write fails it instead of leaving the listings on sale.
    const listingIds = listingIdsOf(trade);
    // When this yes was given: put back again, an item stays with whoever came to hold it after that.
    const at = new Date().toISOString();
    const giveUp = (ids) => (ids.length ? releaseTrade({ ...trade, responded_at: at }, { only: ids }) : null);
    // On sale a moment before: what is kept after a step that nobody answered for is kept by that step, or by somebody whom giveUp leaves alone.
    const { data: open, error: openErr } = await supabaseAdmin.from('Listing').select('id').in('id', listingIds).eq('status', 'active');
    if (openErr) throw new Error(`Failed to read the trade's listings: ${openErr.message}`);
    if (open.length !== listingIds.length) throw Object.assign(new Error('A listing in this trade is no longer available'), { status: 409 });
    const { data: held, error: holdErr } = await supabaseAdmin
      .from('Listing')
      .update({ status: 'pending_pickup', updated_at: new Date().toISOString() })
      .in('id', listingIds)
      .eq('status', 'active')
      .select('id');

    if (holdErr) {
      await giveUp(listingIds);
      throw new Error(`Failed to hold the trade's listings: ${holdErr.message}`);
    }
    if (!held || held.length !== listingIds.length) {
      await giveUp((held || []).map((l) => l.id));
      const err = new Error('A listing in this trade is no longer available');
      err.status = 409;
      throw err;
    }

    // Update trade status
    const { trade: updated, error: updateErr, refused, unknown } = await moveTrade(
      tradeId, 'proposed', { status: 'accepted', responded_at: at }, 'Trade is no longer pending',
    );

    if (updateErr) {
      // Accepted, as far as anybody can tell: then its items stay as they are.
      if (!unknown) await giveUp(listingIds);
      if (refused) throw updateErr;
      throw new Error(`Failed to accept trade: ${updateErr.message}`);
    }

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
  const { trade: updated, error: updateErr, refused } = await moveTrade(
    tradeId, 'proposed', { status: 'declined', responded_at: new Date().toISOString() }, 'Trade is no longer pending',
  );

  if (refused) throw updateErr;
  if (updateErr) throw new Error(`Failed to decline trade: ${updateErr.message}`);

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

  // Only while each item is still kept for this very trade: one that went back on sale, or is somebody else's by now, isn't theirs to mark sold.
  const tradedIds = listingIdsOf(trade);
  const over = () => refuse(409, 'TRADE_OVER', 'An item in this trade isn’t kept for it any more, so it can’t be completed. You can call the trade off.');
  const standing = async () => {
    const kept = await readKept(tradedIds);
    return kept.length === tradedIds.length && !(await heldForOthers(trade)).size ? kept : null;
  };
  let kept = await standing();
  if (!kept) throw over();

  // The one step that decides: calling it off, or putting an item back on sale, asks this same row first.
  const { trade: updated, error: updateErr, refused } = await moveTrade(
    tradeId, 'accepted', { status: 'completed', completed_at: new Date().toISOString() },
    'Trade must be accepted before completing',
  );

  if (refused) throw updateErr;
  if (updateErr) throw new Error(`Failed to complete trade: ${updateErr.message}`);

  // Mark every listing in the trade as gone: 'sold', which the screens and the money flow read (never 'traded'). All of them as they were read, or none.
  // What this very step marked sold is told by its time, also when its answer was lost.
  const now = new Date().toISOString();
  const markedNow = async () => {
    const { data, error } = await supabaseAdmin.from('Listing').select('id, sold_at').in('id', tradedIds).eq('status', 'sold');
    if (error) throw new Error(error.message);
    return data.filter((one) => Date.parse(one.sold_at) === Date.parse(now)).map((one) => one.id);
  };
  let failed = null;
  let done = false;
  let known = false;
  try {
    for (let i = 0; i < TRIES && !done; i += 1) {
      known = false;
      if (kept) {
        const { error: soldErr } = await supabaseAdmin.from('Listing').update({ status: 'sold', sold_at: now, updated_at: now }).eq('status', 'pending_pickup').or(asRead(kept)).select('id');
        if (soldErr) failed = soldErr;
      }
      const marked = await markedNow();
      done = marked.length === tradedIds.length;
      known = !marked.length;
      if (done || (known && !kept)) break;
      if (marked.length) await supabaseAdmin.from('Listing').update({ status: 'pending_pickup', sold_at: null, updated_at: new Date().toISOString() }).in('id', marked).eq('status', 'sold').eq('sold_at', now);
      else kept = await standing();
    }
  } catch (err) { failed = err; known = false; }

  if (!done) {
    // Undone only once it is known that none of them is sold by it.
    if (known) {
      const { error: revertErr } = await moveTrade(tradeId, 'completed', { status: 'accepted', completed_at: null }, 'Trade is no longer completed');
      if (revertErr) logger.error('trade.complete.revert_error', { error: revertErr.message, tradeId });
      if (!kept) throw over();
    } else logger.error('trade.complete.unknown', { error: failed?.message, tradeId, listingIds: tradedIds });
    throw new Error(`Failed to mark the trade's listings sold: ${failed?.message || 'changed at every try'}`);
  }

  // Nobody else who had begun to pay for one of them can have it now, as with every other sale.
  for (const id of tradedIds) await require('./listingOfferService').releaseCheckouts(id);
  await givePlacesBack(tradedIds);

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

  const { trade: updated, error: updateErr, refused } = await moveTrade(
    tradeId, trade.status, { status: 'cancelled' }, 'This trade changed a moment ago. Look at it again.',
  );

  if (refused) throw updateErr;
  if (updateErr) throw new Error(`Failed to cancel trade: ${updateErr.message}`);

  // A proposed trade holds no listing: one of them may be held for somebody else by now, so none changes.
  if (accepted) {
    await releaseTrade(updated);
    await tellCalledOff(updated, userId);
  }

  return { trade: updated };
}

module.exports = {
  proposeTrade,
  respondToTrade,
  completeTrade,
  cancelTrade,
  endTradesOf,
  givePlacesBack,
};
