/**
 * "Bigger than described": the assigned helper asks for one new price before starting (docs/product/gigs-set-prices).
 * The ask is a `price_increase` change order. Money already held for the agreed price can't grow, so a yes takes the
 * steps the app already has: the stop command releases the hold and puts the helper's offer back (rollback mode
 * payment_setup_aborted, request id = the change order's id) at the new price, and the poster accepts it as they did the
 * first time. A lost reply at any step is safe to repeat.
 */
const supabaseAdmin = require('../config/supabaseAdmin');
const gigStop = require('./gigStopService');
const { isPrivateVisit, tellPoster } = require('./gigSides');
const logger = require('../utils/logger');
const { PICK_HOURS, priceStyle, offerExpiry, money, cents, refuse, WAITING } = require('./gigPriceRules');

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

/** Sets a task's end where it is still the one that was read. Whether it was. */
async function endAt(gigId, to, from) {
  const { data, error } = await supabaseAdmin.from('Gig').update({ deadline: to }).eq('id', gigId).eq('deadline', from).select('id');
  if (error) throw new Error(error.message);
  return data.length > 0;
}
/**
 * The end of a Need now task was for finding somebody, and somebody is here. Left where it is, it would keep the offer from coming back at the new
 * price, so it moves: first to twelve hours after the poster's yes, then to when the offer lapses. Both follow from that yes alone, and by them a task
 * whose end was moved is known again. An end that is the poster's own, on any other task, is never one of them and stays.
 */
const movedEnd = (order) => new Date(Date.parse(order.reviewed_at) + PICK_HOURS * 60 * 60 * 1000).toISOString();
const offersEnd = (gig, order) => offerExpiry({ ...gig, deadline: null, engagement_mode: 'curated_offers', pay_type: 'fixed' }, Date.parse(order.reviewed_at));
const sameTime = (a, b) => Boolean(a && b) && Date.parse(a) === Date.parse(b);

/** `{ from, to }`, or null when nothing was moved. */
async function moveEnd(gig, order) {
  const to = movedEnd(order);
  if (priceStyle(gig) !== 'need_now' || !gig.deadline || Date.parse(gig.deadline) >= Date.parse(to)) return null;
  return (await endAt(gig.id, to, gig.deadline)) ? { from: gig.deadline, to } : null;
}

/**
 * Of tasks that were just closed at their end: those whose end was moved for a new price. Each poster hears once that nobody comes.
 * Either the new price was never paid, or it was and the helper left: the words are true for both.
 */
async function tellEnded(gigs) {
  if (!gigs.length) return;
  const { data: orders, error } = await supabaseAdmin.from('GigChangeOrder').select('gig_id, reviewed_at').in('gig_id', gigs.map((gig) => gig.id))
    .eq('type', ORDER).eq('status', 'approved').gt('amount_change', 0).not('reviewed_at', 'is', null);
  if (error) throw new Error(error.message);
  for (const gig of gigs) {
    const mine = orders.filter((order) => order.gig_id === gig.id);
    const ends = await Promise.all(mine.map((order) => offersEnd({ ...gig, price: 1 }, order)));
    if (![...ends, ...mine.map(movedEnd)].some((end) => sameTime(end, gig.deadline))) continue;
    await tellPoster(gig, {
      type: 'gig_auto_cancelled', title: `Nobody is coming for “${gig.title || 'your task'}”`,
      body: 'It closed at its end time, and no one is on the way. Nothing is held on your card.',
      icon: '⏱️', link: `/gigs/${gig.id}`, metadata: { gig_id: gig.id, reason: 'ended_after_new_price' }, idempotencyKey: `new-price-ended:${gig.id}`,
    }, { ringsAll: true });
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
    let moved = null;
    try {
      moved = await moveEnd(gig, order);
      const { terms } = await gigStop.preview({ gigId: gig.id, actorId, action: 'reopen_bidding' });
      stop = await gigStop.execute({ ...command, expectedTerms: terms });
    } catch (error) {
      error.untouched = await savedStop(gig.id, actorId, order.id).then((saved) => !saved, () => false);
      if (error.untouched && moved) await endAt(gig.id, moved.from, moved.to).catch((err) => logger.warn('The end of a task was not put back', { gigId: gig.id, error: err.message }));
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
  // The database gave it 12 hours flat; the poster's night is not counted here either. A task whose end was moved ends with the offer, so that it never
  // waits open for a payment that doesn't come.
  const { data: now, error: unread } = await supabaseAdmin.from('Gig').select('deadline').eq('id', gig.id).maybeSingle();
  if (unread || !now) throw new Error(unread?.message || 'The task could not be read.');
  const together = await offersEnd(gig, order);
  const moved = sameTime(now.deadline, movedEnd(order)) || sameTime(now.deadline, together);
  const expiresAt = moved ? together : await offerExpiry({ ...gig, deadline: now.deadline, engagement_mode: 'curated_offers', pay_type: 'fixed' });
  if (moved) await endAt(gig.id, together, now.deadline);
  await supabaseAdmin.from('GigBid').update({ expires_at: expiresAt }).eq('id', offer.id).in('status', WAITING);
  return { bidId: offer.id, amount: Number(offer.bid_amount) };
}

module.exports = { ORDER, askRefusal, waitingAsk, yesRefusal, agree, tellEnded, money };
