/**
 * "Bigger than described": the assigned helper asks for one new price before starting (docs/product/gigs-set-prices).
 * The ask is a `price_increase` change order. Money already held for the agreed price can't grow, so a yes takes the
 * steps the app already has: the stop command releases the hold and puts the helper's offer back (rollback mode
 * payment_setup_aborted, request id = the change order's id) at the new price, and the poster accepts it as they did the
 * first time. A lost reply at any step is safe to repeat.
 */
const supabaseAdmin = require('../config/supabaseAdmin');
const gigStop = require('./gigStopService');
const { isPrivateVisit } = require('./gigSides');
const { priceStyle, offerExpiry, money, cents, refuse, WAITING } = require('./gigPriceRules');

const ORDER = 'price_increase';
const MAX_PRICE = 999999.99;

const keepsItsPrice = () => refuse(409, 'PRICE_CHANGE_UNAVAILABLE', "Price changes aren't available for this task. It keeps its agreed price.");

/**
 * Why a visit that two people agreed on in private keeps its price, or null. A new price gives the task back for a moment,
 * and such a visit has nobody else to go to: the database calls it off instead, and no offer comes back.
 */
const visitRefusal = (gig) => (isPrivateVisit(gig) ? keepsItsPrice() : null);

/** Why this person can't ask for this new price now, or null. */
async function askRefusal(gig, userId, { type, amountChange }) {
  const visit = visitRefusal(gig);
  if (visit) return visit;
  if (!['set_price', 'need_now'].includes(priceStyle(gig)) || !(Number(gig.price) > 0)) return keepsItsPrice();
  if (String(gig.accepted_by) !== String(userId) || type !== ORDER || !(Number(amountChange) > 0)) {
    return refuse(409, 'PRICE_CHANGE_UNAVAILABLE', 'Only the helper can ask for a new price, when the job is bigger than described.');
  }
  if (gig.status !== 'assigned' || gig.started_at) {
    return refuse(409, 'PRICE_CHANGE_UNAVAILABLE', 'A new price can only be asked for before the work starts. The task keeps its agreed price.');
  }
  if (Number(gig.price) + Number(amountChange) > MAX_PRICE) return refuse(400, 'PRICE_TOO_HIGH', 'That price is too high.');
  const { data, error } = await supabaseAdmin.from('GigChangeOrder').select('id, status, amount_change, description')
    .eq('gig_id', gig.id).eq('requested_by', userId).gt('amount_change', 0);
  if (error) return refuse(503, 'PRICE_CHANGE_UNKNOWN', 'This could not be checked. Please try again.');
  // The same ask sent again is answered with the order already made, by the route.
  const earlier = (data || []).filter((order) => !(order.status === 'pending' && cents(order.amount_change) === cents(amountChange)));
  return earlier.length ? refuse(409, 'PRICE_ALREADY_ASKED', "You've already asked for a new price on this task.") : null;
}

/** The ask that is waiting on this task, or null. Throws when it can't be read. */
async function waitingAsk(gigId) {
  const { data, error } = await supabaseAdmin.from('GigChangeOrder').select('id').eq('gig_id', gigId).eq('status', 'pending')
    .gt('amount_change', 0).limit(1);
  if (error) throw new Error(error.message);
  return data?.[0] || null;
}

/**
 * Why the poster can't say yes to this ask, or null: an ask from before such visits kept their price. Once the yes has begun
 * to let the hold go (whoever pressed), it runs to its end. Throws when that can't be read.
 */
async function yesRefusal(gig, order) {
  const visit = visitRefusal(gig);
  if (!visit) return null;
  const { data: begun, error } = await supabaseAdmin.from('GigStopRequest').select('id').eq('id', order.id).maybeSingle();
  if (error) throw new Error(error.message);
  return begun ? null : visit;
}

/** The stop this order already made, or null when it never got that far. */
async function savedStop(gigId, actorId, orderId) {
  try {
    return await gigStop.readRequest({ gigId, actorId, requestId: orderId });
  } catch (error) {
    if (error.statusCode === 404 || error.code === 'STOP_NOT_FOUND') return null;
    throw error;
  }
}

/**
 * The poster's yes, already saved on the order. Answers `{ releasing: true }` while the old hold is still being let go
 * (ask again), `{ bidId, amount }` for the helper's offer waiting at the new price, or `{ settled: true }` when the task
 * has moved on since. An error with `untouched` means nothing was let go, and the order can go back to waiting.
 */
async function agree(gig, order, { actorId, sessionScope }) {
  const command = { gigId: gig.id, actorId, sessionScope, requestId: order.id, action: 'reopen_bidding', rollbackMode: 'payment_setup_aborted' };
  let stop = await savedStop(gig.id, actorId, order.id);
  if (!stop) {
    const changed = gig.status !== 'assigned' || gig.started_at || String(gig.accepted_by) !== String(order.requested_by)
      || Date.parse(gig.accepted_at) > Date.parse(order.created_at);
    if (changed) {
      throw Object.assign(new Error('This task has changed since the new price was asked for. Refresh it.'),
        { statusCode: 409, code: 'ASSIGNMENT_CHANGED', untouched: true });
    }
    try {
      const { terms } = await gigStop.preview({ gigId: gig.id, actorId, action: 'reopen_bidding' });
      stop = await gigStop.execute({ ...command, expectedTerms: terms });
    } catch (error) {
      error.untouched = await savedStop(gig.id, actorId, order.id).then((saved) => !saved, () => false);
      throw error;
    }
  } else if (stop.status === 'pending' && stop.canRetry) {
    stop = await gigStop.execute({ ...command, expectedTerms: stop.request.terms });
  }
  if (stop.status !== 'completed') return { releasing: true };
  // The offer came back at the new price with the released hold (return_offer_at_agreed_price in the database).
  const { data: offer, error } = await supabaseAdmin.from('GigBid').select('id, bid_amount').eq('gig_id', gig.id)
    .eq('user_id', order.requested_by).in('status', WAITING).limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  if (!offer) return { settled: true };
  // The database gave it 12 hours flat; the poster's night is not counted here either.
  const expiresAt = await offerExpiry({ ...gig, engagement_mode: 'curated_offers', pay_type: 'fixed' });
  await supabaseAdmin.from('GigBid').update({ expires_at: expiresAt }).eq('id', offer.id).in('status', WAITING);
  return { bidId: offer.id, amount: Number(offer.bid_amount) };
}

module.exports = { ORDER, askRefusal, waitingAsk, yesRefusal, agree, money };
