// ============================================================
// LISTING OFFER ROUTES
// Structured offer/counter-offer system for marketplace listings
// ============================================================

const express = require('express');
const router = express.Router({ mergeParams: true });
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const listingOfferService = require('../services/marketplace/listingOfferService');
const { hydrateListingCreatorIdentities, serializeTaskPerson } = require('../utils/listingCreatorIdentity');
const { itemsOn, itemsRoute } = require('../services/deals/switches');
const dealItems = require('../services/deals/items/listing');
const itemReserve = require('../services/deals/items/reserve');
const { itemReserveOn } = require('../services/deals/reserve');

// ============ VALIDATION ============

const createOfferSchema = Joi.object({
  amount: Joi.number().min(0).allow(null),
  message: Joi.string().max(500).allow('', null),
  // How it changes hands, with the item's price in it (docs/product/deal-agent/07-items-contract.md, section 5); `amount` is then not read.
  terms: Joi.object().unknown(true),
  // The terms two people settled on: the offer is then exactly that (section 9).
  talk: Joi.object({ id: Joi.string().uuid().required(), revision: Joi.number().integer().min(1).required() }),
}).oxor('terms', 'talk');
/** A refusal as the offer routes answer it, with what a DealError adds. */
const refused = (err, otherwise) => ({ error: err.status ? err.message : otherwise, ...(err.status && err.code ? { code: err.code } : {}), ...(err.status && err.more ? err.more : {}) });

const counterOfferSchema = Joi.object({
  counterAmount: Joi.number().min(0.01).required(),
  counterMessage: Joi.string().max(500).allow('', null),
});

const completeSchema = Joi.object({
  // The seller was paid outside Pantopus: the buyer's card hold is let go, never captured.
  paid_another_way: Joi.boolean(),
  // The buyer's yes to being charged: the total their page showed (`checkout.confirm.total_cents`).
  total_cents: Joi.number().integer().min(0),
  terms_key: Joi.string().pattern(/^[a-f0-9]{16}$/),
});

/** An offer as one of its two people reads it: what the sale cost the seller is the seller's alone. */
function shownOffer(offer, userId) {
  if (!offer || offer.seller_id === userId) return offer;
  const { final_fee_cents: _fee, ...shown } = offer;
  return shown;
}

// ============ MIDDLEWARE ============

/**
 * Verify the offerId in the URL actually belongs to the listingId in the URL.
 * Prevents operating on offers via the wrong listing resource path.
 */
async function verifyOfferBelongsToListing(req, res, next) {
  const { listingId, offerId } = req.params;
  if (!listingId || !offerId) return next();

  const { data: offer } = await supabaseAdmin
    .from('ListingOffer')
    .select('listing_id')
    .eq('id', offerId)
    .single();

  if (!offer) {
    return res.status(404).json({ error: 'Offer not found' });
  }
  if (offer.listing_id !== listingId) {
    return res.status(400).json({ error: 'Offer does not belong to this listing' });
  }
  next();
}

// ============ ROUTES ============

/**
 * POST /api/listings/:listingId/offers
 * Create an offer on a listing.
 */
router.post('/:listingId/offers', verifyToken, validate(createOfferSchema, { hide: ['terms'] }), async (req, res) => {
  try {
    const { offer } = await listingOfferService.createOffer({
      listingId: req.params.listingId,
      buyerId: req.user.id,
      amount: req.body.amount,
      message: req.body.message,
      ...(req.body.terms || req.body.talk ? { terms: req.body.terms || null, talk: req.body.talk || null, buyer: req.user } : {}),
    });
    return res.status(201).json({ offer });
  } catch (err) {
    logger.error('Create listing offer failed', { error: err.message, listingId: req.params.listingId });
    return res.status(err.status || 500).json(refused(err, 'Failed to create offer'));
  }
});

/**
 * GET /api/listings/:listingId/offers
 * Get offers for a listing.
 * Seller sees all offers. Buyer sees only their own.
 */
router.get('/:listingId/offers', verifyToken, async (req, res) => {
  const { listingId } = req.params;
  const userId = req.user.id;

  try {
    // Determine if caller is the seller
    const { data: listing, error: listingErr } = await supabaseAdmin
      .from('Listing')
      .select('*')
      .eq('id', listingId)
      .single();

    if (listingErr || !listing) {
      return res.status(404).json({ error: 'Listing not found' });
    }

    const isSeller = listing.user_id === userId;

    let query = supabaseAdmin
      .from('ListingOffer')
      .select('*')
      .eq('listing_id', listingId)
      .order('created_at', { ascending: false });

    if (!isSeller) {
      query = query.eq('buyer_id', userId);
    }

    const { data: offers, error: fetchErr } = await query;

    if (fetchErr) {
      logger.error('Failed to fetch listing offers', { error: fetchErr.message, listingId });
      return res.status(500).json({ error: 'Failed to fetch offers' });
    }

    // Each offer's buyer and seller (FK points to auth.users, not User table), named by their Local Profile as the
    // listing names its seller
    const people = (offers || []).map((offer) => ({
      buyer: { user_id: offer.buyer_id },
      seller: { user_id: offer.seller_id },
    }));
    await hydrateListingCreatorIdentities(people.flatMap(({ buyer, seller }) => [buyer, seller]));

    // What each one says, in words for its reader (07-items-contract.md, section 5).
    const views = offers?.length && await itemsOn(req.user) ? await dealItems.viewsOf(listing, offers, { reader: isSeller ? 'seller' : 'buyer' }) : null;
    const reserving = views && await itemReserveOn(req.user);
    const enriched = await Promise.all(
      (offers || []).map(async (offer, i) => {
        const checkout = !isSeller ? await listingOfferService.buyerCheckoutSummary({ offer, listing, buyerId: userId }) : undefined;
        return {
        ...shownOffer(offer, userId),
        ...(views ? { view: views.get(offer.id) } : {}),
        ...(!isSeller ? { checkout } : {}),
        // The item is held for them: until when, and what happens then, for each side in its own words.
        ...(reserving ? { reservation: itemReserve.view(listing, offer, { reader: isSeller ? 'seller' : 'buyer', state: isSeller ? views.get(offer.id).payment?.state : checkout?.state, name: String(serializeTaskPerson(people[i].buyer.creator)?.displayName || '').split(/\s+/)[0] || null }) } : {}),
        buyer: serializeTaskPerson(people[i].buyer.creator),
        seller: serializeTaskPerson(people[i].seller.creator),
        };
      })
    );

    return res.json({ offers: enriched });
  } catch (err) {
    logger.error('Get listing offers failed', { error: err.message, listingId });
    return res.status(500).json({ error: 'Failed to fetch offers' });
  }
});

/**
 * POST /api/listings/:listingId/offers/:offerId/counter
 * Seller counters an offer.
 */
router.post('/:listingId/offers/:offerId/counter', verifyToken, verifyOfferBelongsToListing, validate(counterOfferSchema), async (req, res) => {
  try {
    const { offer } = await listingOfferService.counterOffer({
      offerId: req.params.offerId,
      sellerId: req.user.id,
      counterAmount: req.body.counterAmount,
      counterMessage: req.body.counterMessage,
    });
    return res.json({ offer: shownOffer(offer, req.user.id) });
  } catch (err) {
    logger.error('Counter offer failed', { error: err.message, offerId: req.params.offerId });
    return res.status(err.status || 500).json(refused(err, 'Failed to counter offer'));
  }
});

/**
 * POST /api/listings/:listingId/offers/:offerId/accept
 * Seller accepts an offer. `terms_key`: which offer they read (`view.terms_key`); another one now answers 409 OFFER_CHANGED.
 */
router.post('/:listingId/offers/:offerId/accept', verifyToken, verifyOfferBelongsToListing, async (req, res) => {
  try {
    // A buyer's yes to a counter-offer over their own limit asks once more; `over_limit: true` is that second yes.
    if (req.body?.over_limit !== true && await itemReserveOn(req.user)) {
      const [{ data: listing }, { data: offer }] = await Promise.all([supabaseAdmin.from('Listing').select('id, title, item_facts').eq('id', req.params.listingId).maybeSingle(), supabaseAdmin.from('ListingOffer').select('buyer_id, status, counter_amount').eq('id', req.params.offerId).maybeSingle()]);
      if (listing && offer) await itemReserve.assertUnderLimit(req.user, listing, offer);
    }
    const { offer } = await listingOfferService.acceptOffer({
      offerId: req.params.offerId,
      userId: req.user.id,
      termsKey: typeof req.body?.terms_key === 'string' ? req.body.terms_key : null,
    });
    return res.json({ offer: shownOffer(offer, req.user.id) });
  } catch (err) {
    logger.error('Accept offer failed', { error: err.message, offerId: req.params.offerId });
    return res.status(err.status || 500).json(refused(err, 'Failed to accept offer'));
  }
});

/**
 * POST /api/listings/:listingId/offers/:offerId/review
 * The seller corrected something: the buyer keeps their offer, or leaves one that was accepted. Behind `deal_items`.
 */
router.post('/:listingId/offers/:offerId/review', verifyToken, verifyOfferBelongsToListing, validate(Joi.object({ facts_version: Joi.number().integer().min(1).required(), keep: Joi.boolean().required() })), itemsRoute(async (req, res) => {
  try {
    const { offer } = await listingOfferService.reviewOffer({ offerId: req.params.offerId, buyerId: req.user.id, factsVersion: req.body.facts_version, keep: req.body.keep });
    return res.json({ offer: shownOffer(offer, req.user.id) });
  } catch (err) {
    if (!err.status) logger.error('Review offer failed', { error: err.message, offerId: req.params.offerId });
    return res.status(err.status || 500).json(refused(err, 'Failed to save this'));
  }
}));

/**
 * POST /api/listings/:listingId/offers/:offerId/let-go
 * The buyer lets go of an item that is held for them, for free. Behind `deal_reserve`.
 */
router.post('/:listingId/offers/:offerId/let-go', verifyToken, verifyOfferBelongsToListing, async (req, res) => {
  try {
    if (!(await itemReserveOn(req.user))) return res.status(404).json({ error: 'Not found', code: 'RESERVE_OFF' });
    const { offer } = await listingOfferService.letGoOffer({ offerId: req.params.offerId, buyerId: req.user.id });
    return res.json({ offer: shownOffer(offer, req.user.id) });
  } catch (err) {
    if (!err.status) logger.error('Let go of offer failed', { error: err.message, offerId: req.params.offerId });
    return res.status(err.status || 500).json(refused(err, 'Failed to let this go'));
  }
});

/**
 * POST /api/listings/:listingId/offers/:offerId/decline
 * Seller declines an offer.
 */
router.post('/:listingId/offers/:offerId/decline', verifyToken, verifyOfferBelongsToListing, async (req, res) => {
  try {
    const { offer } = await listingOfferService.declineOffer({
      offerId: req.params.offerId,
      sellerId: req.user.id,
    });
    return res.json({ offer: shownOffer(offer, req.user.id) });
  } catch (err) {
    logger.error('Decline offer failed', { error: err.message, offerId: req.params.offerId });
    return res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to decline offer' });
  }
});

/**
 * POST /api/listings/:listingId/offers/:offerId/withdraw
 * Buyer withdraws their offer.
 */
router.post('/:listingId/offers/:offerId/withdraw', verifyToken, verifyOfferBelongsToListing, async (req, res) => {
  try {
    const { offer } = await listingOfferService.withdrawOffer({
      offerId: req.params.offerId,
      buyerId: req.user.id,
    });
    return res.json({ offer: shownOffer(offer, req.user.id) });
  } catch (err) {
    logger.error('Withdraw offer failed', { error: err.message, offerId: req.params.offerId });
    return res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to withdraw offer' });
  }
});

/**
 * POST /api/listings/:listingId/offers/:offerId/complete
 * Either party confirms the transaction is complete. A buyer's held card is captured first, and only by their own yes to
 * its total (`total_cents`, else 409 CONFIRM_TOTAL): from the seller, 409 BUYER_CONFIRMS, and the buyer is asked. 409
 * PAYMENT_NOT_READY while no card is held for it (the seller may send `paid_another_way: true`), 409
 * PAYMENT_PENDING when Stripe may have taken it and can't say yet (the sale stands, and asking again answers how it ended),
 * 503 PAYMENT_CHECK_FAILED when Stripe can't be asked. Answers { offer, payment: { state, amount_cents } | null }.
 */
router.post('/:listingId/offers/:offerId/complete', verifyToken, verifyOfferBelongsToListing, validate(completeSchema), async (req, res) => {
  try {
    const { offer, payment } = await listingOfferService.completeTransaction({
      offerId: req.params.offerId,
      completedBy: req.user.id,
      paidAnotherWay: req.body?.paid_another_way === true,
      totalCents: req.body?.total_cents ?? null,
      termsKey: req.body?.terms_key ?? null,
    });
    return res.json({ offer: shownOffer(offer, req.user.id), payment });
  } catch (err) {
    logger.error('Complete transaction failed', { error: err.message, offerId: req.params.offerId });
    return res.status(err.status || 500).json({
      error: err.status ? err.message : 'Failed to complete transaction', ...(err.status && err.code ? { code: err.code } : {}), ...(err.status && err.details ? err.details : {}),
    });
  }
});

module.exports = router;
