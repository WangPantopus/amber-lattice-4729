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
const badges = require('../services/deals/badge');
const { itemReserveOn } = require('../services/deals/reserve');
const { isLaunchFeatureEnabled } = require('../utils/featureFlags');
const handover = require('../services/marketplace/handover');
const handoverTime = require('../services/marketplace/handoverTime');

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
  if (!offer) return offer;
  // How it ended, and what was tried at the door, is said in words (`reservation.now`): who was late, or that somebody blocked somebody, is in here.
  const { final_fee_cents: fee, ending: _ending, ending_at: _at, ending_note: _note, handover: _handover, sent_by_rule: _rule, sent_by_revision: _revision, rule_told: _told, ...shown } = offer;
  // Who ended an accepted one isn't told by its status or its time either: a block reads as a cancellation by the other side.
  const over = ['letting_go', 'let_go', 'closed'].includes(offer.ending) && offer.status !== 'completed';
  if (over && offer.ending_note?.by === 'block') shown.status = offer.seller_id === userId ? 'withdrawn' : 'declined';
  if (over) shown.responded_at = offer.ending_at;
  return offer.seller_id === userId ? { ...shown, final_fee_cents: fee } : shown;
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
    .select('id, listing_id, buyer_id, seller_id, handover')
    .eq('id', offerId)
    .single();

  if (!offer) {
    return res.status(404).json({ error: 'Offer not found' });
  }
  if (offer.listing_id !== listingId) {
    return res.status(400).json({ error: 'Offer does not belong to this listing' });
  }
  // Somebody was asked, or said something, while the switch was on: that goes on to its end.
  req.handoverBegun = Boolean(offer.handover);
  req.offerParties = offer;
  next();
}

// ============ ROUTES ============

/**
 * GET /api/listings/offers/held
 * What the signed-in person's own card is held for now: each payment with its listing and offer, so that their payments history leads to where it is confirmed or
 * canceled. Behind no switch, as what was begun with a held card goes on to its end.
 */
router.get('/offers/held', verifyToken, async (req, res) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    return res.json({ held: await listingOfferService.heldCardsOf(req.user.id) });
  } catch (err) {
    if (!err.status) logger.error('listing_offer.held.error', { error: err.message, userId: req.user.id });
    return res.status(err.status || 500).json(refused(err, 'Failed to read what your card is held for'));
  }
});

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

/** These offers, and every older one of the listing that was accepted at some time, newest first. `buyerId`: only this person's. */
async function withAgreed(newest, listingId, buyerId) {
  const all = new Map(newest.map((offer) => [offer.id, offer]));
  for (let last = null, more = true; more;) {
    let query = supabaseAdmin.from('ListingOffer').select('*').eq('listing_id', listingId).or('status.in.(accepted,completed),ending.not.is.null').order('id').limit(500);
    if (buyerId) query = query.eq('buyer_id', buyerId);
    if (last) query = query.gt('id', last);
    const { data, error } = await query;
    if (error) return { error };
    for (const offer of data) if (!all.has(offer.id)) all.set(offer.id, offer);
    more = data.length === 500;
    last = data[data.length - 1]?.id;
  }
  return { offers: [...all.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)) };
}

/**
 * GET /api/listings/:listingId/offers
 * Get offers for a listing.
 * Seller sees all offers. Buyer sees only their own.
 */
/** While a card is held the page of the handover says who can cancel: the seller was asked, says the buyer has it, or a person looks at it. */
const decided = (now) => Boolean(now) && now.state !== 'hold_ended' && !now.cancel;
/** Leaving a sale after a correction, only while the buyer can still leave it by themself. */
const viewBeside = (view, now) => (view && decided(now) ? { ...view, controls: view.controls.filter((one) => one.kind !== 'offer_leave') } : view);
/** The buyer's reservation: what can be canceled as `now` has it, and no card to hold before they have looked at what the seller corrected. */
function keptBeside(kept, now, view) {
  if (!('cancel' in kept)) return kept;
  const next = view?.outdated ? { ...kept, pay: null } : kept;
  if (!now || now.state === 'hold_ended') return next;
  return { ...next, cancel: now.cancel && { label: now.cancel.label }, ...(now.cancel ? {} : { lead: now.title }) };
}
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

    const { data: newest, error: fetchErr } = await query;
    // One answer of the database holds a thousand. Behind that many newer ones, whatever was agreed on is still read, all of it: its two people have a page for it.
    const { offers, error: olderErr } = fetchErr || newest.length < 1000 ? { offers: newest } : await withAgreed(newest, listingId, isSeller ? null : userId);

    if (fetchErr || olderErr) {
      logger.error('Failed to fetch listing offers', { error: (fetchErr || olderErr).message, listingId });
      return res.status(500).json({ error: 'Failed to fetch offers' });
    }

    // Each offer's buyer and seller (FK points to auth.users, not User table), named by their Local Profile as the
    // listing names its seller
    const people = (offers || []).map((offer) => ({
      buyer: { user_id: offer.buyer_id },
      seller: { user_id: offer.seller_id },
    }));
    await hydrateListingCreatorIdentities(people.flatMap(({ buyer, seller }) => [buyer, seller]));

    // What Pantopus held by itself is read beside the offers: unread, the list says less, and is there all the same.
    const unread = (instead) => (err) => { logger.warn('Automatic holds of offers unread', { listingId, error: err.message }); return instead; };
    // What each one says, in words for its reader (07-items-contract.md, section 5).
    // One whose card was held, by hand or by Pantopus, has its page and its buttons for both of them for good, whatever is switched off since.
    const holds = require('../services/deals/spend/hold');
    const on = Boolean(offers?.length) && await itemsOn(req.user);
    const reserving = on && await itemReserveOn(req.user);
    // Where each buyer's payment stands comes first: reading it writes down a hold that Stripe has and we didn't know of yet, and only then can be said whose card is held. With
    // the switches off the seller's reading asks it too, or their page would say in that moment that there is nothing.
    const checkouts = await Promise.all((offers || []).map((offer) => (!isSeller ? listingOfferService.buyerCheckoutSummary({ offer, listing, buyerId: userId })
      : !reserving && offer.status === 'accepted' && !offer.ending ? listingOfferService.buyerCheckoutSummary({ offer, listing, buyerId: offer.buyer_id }).then(() => undefined) : undefined)));
    const cardHeld = reserving ? new Set() : await listingOfferService.cardHeldAmong((offers || []).filter((offer) => ['accepted', 'completed'].includes(offer.status) || offer.ending)).catch(unread(new Set()));
    const seen = on ? offers : (offers || []).filter((offer) => cardHeld.has(offer.id));
    const views = seen.length ? await dealItems.viewsOf(listing, seen, { reader: isSeller ? 'seller' : 'buyer' }) : null;
    // With the Marketplace closed what was begun goes on, and no card is held anew.
    const open = isLaunchFeatureEnabled('marketplace');
    // Of a sale that is done: whether this person said already how it was. Unread, their page doesn't ask.
    const over = (offers || []).filter((offer) => offer.status === 'completed').map((offer) => offer.id);
    const { data: said, error: saidErr } = over.length
      ? await supabaseAdmin.from('TransactionReview').select('offer_id').eq('reviewer_id', userId).in('offer_id', over.slice(0, 100)) : { data: [], error: null };
    if (saidErr) logger.warn('Reviews of a sale unread', { listingId, error: saidErr.message });
    const reviewed = saidErr ? null : new Set(said.map((one) => one.offer_id));
    const receipts = views && !isSeller ? await require('../services/deals/spend/permission').receiptsFor(userId, offers.map((offer) => offer.id)).catch(unread(null)) : null;
    const enriched = await Promise.all(
      (offers || []).map(async (offer, i) => {
        const checkout = checkouts[i];
        const reader = isSeller ? 'seller' : 'buyer';
        const name = views ? String(serializeTaskPerson(people[i][isSeller ? 'buyer' : 'seller'].creator)?.displayName || '').split(/\s+/)[0] || null : null;
        // With a card held: how it is handed over, and afterwards what became of it. Unread, the page says less, never something wrong.
        // What was begun while the switch was on goes on with it off: the agreed hour still counts, and whoever was asked can answer.
        const read = Boolean(views?.has(offer.id));
        const shown = read && (reserving || cardHeld.has(offer.id) || Boolean(offer.handover));
        const { held, ended } = (shown || checkout?.confirm) && offer.status === 'accepted' && !offer.ending ? await handover.holdOf(offer).catch(() => ({ held: null, ended: false })) : { held: null, ended: false };
        const now = shown ? handover.view(listing, offer, { reader, held, ended, name, again: open }) : null;
        // With an agreed time it opens half an hour before that. Without one it works as it always did.
        const opens = held && offer.terms?.window?.start ? handover.handoverFrom(offer, held) : null;
        if (held && checkout?.confirm) checkout.confirm = { ...checkout.confirm, opens_at: opens, enabled: !opens || Date.parse(opens) <= Date.now(), ...(!shown ? {} : { title: 'Have you received and looked at it?', checks: await handover.checksFor(req.user, listing), yes: `Confirm receipt and pay ${checkout.confirm.yes.split(' ').pop()}` }) };
        // While nothing is held: when Pantopus does it, or why it doesn't. The buyer's alone.
        const byItself = shown && !isSeller && offer.sent_by_revision != null && !held && offer.status === 'accepted' && !offer.ending ? await holds.pageLine(offer).catch(unread(null)) : null;
        const kept = shown ? itemReserve.view(listing, offer, { reader, byItself, heldAt: held?.held_at, state: isSeller ? views.get(offer.id).payment?.state : checkout?.state, name: isSeller ? name : String(serializeTaskPerson(people[i].buyer.creator)?.displayName || '').split(/\s+/)[0] || null }) : null;
        return {
        ...shownOffer(offer, userId),
        ...(offer.status === 'completed' && reviewed ? { review_left: reviewed.has(offer.id) } : {}),
        ...(read ? { view: viewBeside(views.get(offer.id), now), badge: await badges.ofOffer(listing, offer, { reader, payment: isSeller ? views.get(offer.id).payment?.state : checkout?.state, held, ...(shown && !isSeller ? { waits: Boolean(byItself?.waits) } : {}) }) } : {}),
        // While Pantopus asks the bank there is nothing for them to pay or to finish by hand: as with every payment that is being checked. (The badge and the page's words stay: "Reserved".)
        ...(!isSeller ? { checkout: byItself?.asking ? { state: 'processing', can_continue: false } : !open && checkout?.can_continue ? { ...checkout, can_continue: false } : checkout } : {}),
        // "See permission and receipt", for good: the buyer's alone, and null for a card they held themself.
        ...(receipts ? { receipt: receipts.get(offer.id) || null } : {}),
        // The item is held for them: until when, and what happens then, for each side in its own words.
        ...(shown ? { reservation: kept && !offer.ending ? { ...keptBeside(kept, now, views.get(offer.id)), ...(!open && kept.pay ? { pay: null } : {}), now } : now ? { now } : null } : {}),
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
 * The seller corrected something: the buyer keeps their offer, or leaves one that was accepted. Behind `deal_items`, but for one whose card was held.
 */
const itemsOrHeldRoute = (handler) => async (req, res, next) => {
  const held = !(await itemsOn(req.user)) && (await listingOfferService.cardHeldAmong([req.offerParties]).catch(() => new Set())).size > 0;
  return (held ? handler : itemsRoute(handler))(req, res, next);
};
router.post('/:listingId/offers/:offerId/review', verifyToken, verifyOfferBelongsToListing, validate(Joi.object({ facts_version: Joi.number().integer().min(1).required(), keep: Joi.boolean().required() })), itemsOrHeldRoute(async (req, res) => {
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
 * Either side cancels an item that is held, for free. With a card held, a reason is needed after thirty minutes (409 REASON_NEEDED). Behind
 * `deal_reserve`, as everything about the handover below (docs/product/deal-agent/09-commitment-contract.md, section 6), but for one whose card was held: that goes on to its end.
 */
const listingOf = async (id) => {
  const { data, error } = await supabaseAdmin.from('Listing').select('id, user_id, title, status, item_facts, handoff, latitude, longitude').eq('id', id).maybeSingle();
  if (error || !data) throw Object.assign(new Error('Listing not found'), { status: error ? 503 : 404 });
  return data;
};
const handoverRoute = (what, handler) => async (req, res) => {
  try {
    if (!(await itemReserveOn(req.user)) && !req.handoverBegun && !(await listingOfferService.cardHeldAmong([req.offerParties])).size) return res.status(404).json({ error: 'Not found', code: 'RESERVE_OFF' });
    res.set('Cache-Control', 'private, no-store');
    return res.json(await handler(req));
  } catch (err) {
    if (!err.status) logger.error(`${what} failed`, { error: err.message, offerId: req.params.offerId });
    return res.status(err.status || 500).json({ ...refused(err, 'Something went wrong. Try again.'), ...(err.status && err.details ? err.details : {}) });
  }
};
router.post('/:listingId/offers/:offerId/let-go', verifyToken, verifyOfferBelongsToListing, validate(Joi.object({ reason: Joi.string().valid(...new Set(Object.values(handover.REASON_KEYS).flat())).allow(null) }), { hide: ['reason'] }), handoverRoute('Cancel', async (req) => {
  const { offer, problem = false, asked = false } = await listingOfferService.cancelOffer({ offerId: req.params.offerId, userId: req.user.id, reason: req.body?.reason || null });
  return { offer: shownOffer(offer, req.user.id), asked, problem };
}));

/** The seller says that the buyer has it: the buyer is asked to confirm, and nothing is charged. To a buyer who canceled it is a no. */
router.post('/:listingId/offers/:offerId/handed-over', verifyToken, verifyOfferBelongsToListing, handoverRoute('Handed over', async (req) => {
  const { offer, problem } = await handover.handedOver({ offerId: req.params.offerId, sellerId: req.user.id, listing: await listingOf(req.params.listingId) });
  return { offer: shownOffer(offer, req.user.id), problem };
}));

/** The seller still has it: a buyer who canceled is let go now, and a charge that nobody knows about goes back if it went through. */
router.post('/:listingId/offers/:offerId/still-have', verifyToken, verifyOfferBelongsToListing, handoverRoute('Still have it', async (req) => {
  const { offer } = await handover.stillHave({ offerId: req.params.offerId, sellerId: req.user.id, listing: await listingOf(req.params.listingId) });
  return { offer: shownOffer(offer, req.user.id) };
}));

/** The buyer doesn't have it, while nobody knows what became of the charge: a person looks. */
router.post('/:listingId/offers/:offerId/dont-have', verifyToken, verifyOfferBelongsToListing, handoverRoute('Don’t have it', async (req) => {
  const { offer, problem } = await handover.dontHave({ offerId: req.params.offerId, buyerId: req.user.id, listing: await listingOf(req.params.listingId) });
  return { offer: shownOffer(offer, req.user.id), problem };
}));

/** Another time for the handover: suggested by either, and agreed on by the other (09-commitment-contract.md, section 11.1). */
const instant = Joi.string().max(40).pattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})$/);
const timeSchema = Joi.object({
  what: Joi.string().valid('suggest', 'yes', 'no', 'take_back').required(),
  starts_at: instant.when('what', { is: 'suggest', then: Joi.required(), otherwise: Joi.forbidden() }), ends_at: instant.when('what', { is: 'suggest', then: Joi.required(), otherwise: Joi.forbidden() }),
  id: Joi.string().uuid().when('what', { is: 'suggest', then: Joi.forbidden(), otherwise: Joi.required() }),
});
router.post('/:listingId/offers/:offerId/time', verifyToken, verifyOfferBelongsToListing, validate(timeSchema), handoverRoute('New time', async (req) => {
  const { offer } = await handoverTime.change({ offerId: req.params.offerId, userId: req.user.id, listing: await listingOf(req.params.listingId), ...req.body });
  return { offer: shownOffer(offer, req.user.id) };
}));

/** The buyer's app fetches the code for a door without a connection. Answers { code, show_from, total_cents, warning }. */
router.post('/:listingId/offers/:offerId/code', verifyToken, verifyOfferBelongsToListing, validate(Joi.object({ total_cents: Joi.number().integer().min(0).required(), terms_key: Joi.string().pattern(/^[a-f0-9]{16}$/).required() })), handoverRoute('Open code', async (req) => (
  handover.openCode({ offerId: req.params.offerId, buyerId: req.user.id, listing: await listingOf(req.params.listingId), totalCents: req.body.total_cents, termsKey: req.body.terms_key }))));

/** The seller types it: the buyer's card is charged as by their own tap. 409 CODE_WRONG ({ left }), CODE_LOCKED or CODE_CLOSED. */
router.post('/:listingId/offers/:offerId/code/confirm', verifyToken, verifyOfferBelongsToListing, validate(Joi.object({ code: Joi.string().pattern(/^\d{6}$/).required() }), { hide: ['code'] }), handoverRoute('Confirm code', async (req) => {
  const { offer, payment } = await handover.confirmByCode({ offerId: req.params.offerId, sellerId: req.user.id, code: req.body.code });
  return { offer: shownOffer(offer, req.user.id), payment };
}));

/** The buyer says that something is wrong. Answers { offer, asked, problem }: `problem` when a person looks, `asked` when the seller has to answer first, neither when the hold was let go. */
router.post('/:listingId/offers/:offerId/problem', verifyToken, verifyOfferBelongsToListing, validate(Joi.object({ what: Joi.string().valid(...handover.PROBLEM_KEYS).required(), has_it: Joi.boolean().required() })), handoverRoute('Problem', async (req) => {
  const { offer, problem, asked } = await handover.reportProblem({ offerId: req.params.offerId, buyerId: req.user.id, listing: await listingOf(req.params.listingId), what: req.body.what, hasIt: req.body.has_it });
  return { offer: shownOffer(offer, req.user.id), asked, problem };
}));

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
