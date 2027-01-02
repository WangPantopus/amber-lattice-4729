/**
 * How a task's price works (docs/product/gigs-set-prices/README.md). `priceStyle` names the way it was posted, every reply
 * about a task carries it as `price_style`, and the routes here ask it before they take an offer:
 *   set_price   the poster's price; helpers say yes to it, or suggest a higher one once, and the poster picks
 *   need_now    the poster's price; the first person with a verified home who accepts has the job
 *   quotes      each helper names a price (licensed or large work)
 *   open_bids   the older bidding: no price, an hourly rate, or "open to offers"
 */
const supabaseAdmin = require('../config/supabaseAdmin');
const homes = require('./dispatch/homes');
const { createNotification } = require('./notificationService');
const { tellPoster } = require('./gigSides');
const { loadTaskPersonName } = require('../utils/listingCreatorIdentity');
const { userTimeZone } = require('./ai/chatContext');
const { localParts, zonedInstant } = require('./plans/planRules');
const logger = require('../utils/logger');

const PICK_HOURS = 12;
const REMIND_HOURS = 3;
const HOUR_MS = 60 * 60 * 1000;
const WAITING = ['pending', 'countered'];
const refuse = (status, code, error, more = {}) => ({ status, body: { code, error, ...more } });
const cents = (value) => Math.round(Number(value) * 100);
const money = (value) => (cents(value) % 100 ? `$${Number(value).toFixed(2)}` : `$${Math.round(Number(value))}`);

function priceStyle(gig) {
  if (gig.engagement_mode === 'instant_accept') return 'need_now';
  if (gig.engagement_mode === 'quotes') return 'quotes';
  return Number(gig.price) > 0 && !['offers', 'hourly'].includes(gig.pay_type) ? 'set_price' : 'open_bids';
}

const isSuggested = (bid) => bid.posted_price != null && cents(bid.bid_amount) !== cents(bid.posted_price);

/** An instant that falls between 9 PM and 11 AM for this person, moved to that 11 AM: the reminder then comes at 8. */
async function notOvernight(at, userId) {
  const zone = await userTimeZone(userId);
  const { hour } = localParts(at, zone);
  if (hour >= 11 && hour < 21) return at;
  const day = localParts(hour >= 21 ? new Date(at.getTime() + 12 * HOUR_MS) : at, zone);
  return zonedInstant(day.year, day.month, day.day, 11, 0, zone);
}

/**
 * When an offer made now (or at `from`) lapses: on a set price after 12 hours but never overnight for the poster, elsewhere after 48,
 * and never past the task's deadline.
 */
async function offerExpiry(gig, from = Date.now()) {
  const setPrice = priceStyle(gig) === 'set_price';
  let at = new Date(from + (setPrice ? PICK_HOURS : 48) * HOUR_MS);
  if (setPrice) at = new Date(await notOvernight(at, gig.user_id));
  const deadline = gig.deadline ? Date.parse(gig.deadline) : NaN;
  return new Date(Number.isFinite(deadline) ? Math.min(at.getTime(), deadline) : at.getTime()).toISOString();
}

/**
 * Why this amount can't be offered on this task, or null. `earlier` is the helper's own offers on it, of any status, with
 * the one being changed left out.
 */
function offerRefusal(gig, { amount, message, atPostedPrice }, earlier = []) {
  const style = priceStyle(gig);
  if (style === 'need_now') return refuse(409, 'ACCEPT_INSTEAD', 'This one goes to the first person who accepts it.');
  if (style !== 'set_price') return null;
  const price = Number(gig.price);
  if (cents(amount) === cents(price)) return null;
  if (atPostedPrice) return refuse(409, 'PRICE_CHANGED', `The price is now ${money(price)}. Check it before you say yes.`, { price });
  if (cents(amount) < cents(price)) return refuse(400, 'BELOW_POSTED_PRICE', `The price is ${money(price)}. You can't offer to do it for less.`, { price });
  if (earlier.some(isSuggested)) {
    return refuse(409, 'PRICE_ALREADY_SUGGESTED', `You've already suggested a price on this task. You can still do it for ${money(price)}.`, { price });
  }
  if (String(message || '').trim().length < 5) return refuse(400, 'REASON_NEEDED', 'Say why in a few words, so they can decide.');
  return null;
}

/**
 * The helper changing their own waiting offer. On a set price it can go back to a yes, or name another price if they have
 * not yet. Answers `{ refusal }`, or `{ fields }` to save with the change.
 */
async function offerEdit(gig, userId, bid, { amount, message }) {
  if (priceStyle(gig) !== 'set_price' || amount === undefined || cents(amount) === cents(bid.bid_amount)) return { fields: {} };
  const { data: mine, error } = await supabaseAdmin.from('GigBid').select('id, bid_amount, posted_price')
    .eq('gig_id', gig.id).eq('user_id', userId);
  if (error) return { refusal: refuse(503, 'OFFERS_UNAVAILABLE', 'Your offer could not be checked. Please try again.') };
  const refusal = offerRefusal(gig, { amount, message: message ?? bid.message }, mine || []);
  return refusal ? { refusal } : { fields: { posted_price: gig.price } };
}

/**
 * The saved card a Need now task will be held on: `{ id }` to store, or `{ refusal }`. Only a paid Need now needs one, and
 * only a card of the person (or business) the task belongs to counts.
 */
async function cardFor(gig, ownerId, methodId) {
  if (priceStyle(gig) !== 'need_now' || !(Number(gig.price) > 0)) return { id: null };
  const missing = refuse(400, 'CARD_REQUIRED', 'Choose the card to hold the money on when someone accepts.');
  if (!methodId) return { refusal: missing };
  const { data: card, error } = await supabaseAdmin.from('PaymentMethod')
    .select('id, payment_method_type, card_exp_month, card_exp_year').eq('id', methodId).eq('user_id', ownerId).maybeSingle();
  if (error) return { refusal: refuse(503, 'CARD_UNAVAILABLE', 'Your card could not be checked. Please try again.') };
  if (!card || card.payment_method_type !== 'card') return { refusal: missing };
  // A card is good through the last day of the month it names.
  if (card.card_exp_year && card.card_exp_month && Date.UTC(card.card_exp_year, card.card_exp_month, 1) <= Date.now()) {
    return { refusal: refuse(400, 'CARD_EXPIRED', 'That card has expired. Choose another one.') };
  }
  return { id: card.id };
}

/** Need now sends someone over at once, so only a person with a verified home may take one. Null, or the refusal. */
async function needNowRefusal(userId) {
  try {
    return (await homes.verifiedHomeIds(userId)).length ? null : refuse(403, 'VERIFIED_HOME_REQUIRED', 'Need now tasks go to people with a verified home. Verify yours to take one.');
  } catch {
    return refuse(503, 'ELIGIBILITY_UNAVAILABLE', "We couldn't check this right now. Please try again.");
  }
}

// Only the shared paid-work rule can attest a count. A task status alone
// cannot establish payment or account for a reversal. Missing is not zero.
async function paidTaskCounts(userIds, category = null) {
  const ids = [...new Set(userIds.filter(Boolean))];
  const counts = new Map();
  if (!ids.length) return counts;
  try {
    const { data, error } = await supabaseAdmin.rpc('count_category_completions_v2', {
      p_bidder_ids: ids,
      p_category: category,
    });
    if (error) throw error;
    if (!Array.isArray(data)) return counts;
    for (const row of data) {
      if (!row?.user_id) continue;
      const count = row.cnt;
      const valid = Number.isSafeInteger(count) && count >= 0 && !counts.has(row.user_id);
      counts.set(row.user_id, valid ? count : null);
    }
  } catch (err) {
    logger.warn('Bid completion counts unavailable', { errorCode: err?.code });
    return new Map();
  }
  return counts;
}

/** Adds what the poster picks by to each offer, and sorts them: verified homes, then the posted price, then as they came. */
async function forPicking(offers, { userId = (o) => o.user_id, counts } = {}) {
  // Someone who lives there, never an invited guest. Unread is "no", and never hides an offer.
  const ids = [...new Set(offers.map(userId))];
  const atHome = new Set();
  const [finished] = await Promise.all([
    counts ?? paidTaskCounts(ids),
    Promise.all(ids.map(async (id) => {
      if ((await homes.verifiedHomeIds(id).catch(() => [])).length) atHome.add(id);
    })),
  ]);
  const rows = offers.map((offer) => {
    const id = userId(offer);
    const count = finished.get(id) ?? null;
    return {
      ...offer,
      ...(offer.bidder ? { bidder: {
        ...offer.bidder,
        gigs_completed: count,
        paid_task_count: count,
        // Match ranked offers. The default account score is not a work record.
        reliability_score: count > 0 ? offer.bidder.reliability_score ?? null : null,
      } } : {}),
      is_suggested_price: isSuggested(offer),
      bidder_verified_home: atHome.has(id),
      bidder_is_new: count === null ? null : count === 0,
    };
  });
  return rows.sort((a, b) => (b.bidder_verified_home - a.bidder_verified_home) || (a.is_suggested_price - b.is_suggested_price));
}

/**
 * A set price that changes while people wait: a raise moves their yes up with it, so nobody is picked for less than the
 * task now says; anything else is refused. `after` is run once the task itself is saved.
 */
async function priceEdit(gig, changes) {
  const next = { ...gig, ...changes };
  const same = cents(next.price) === cents(gig.price) && priceStyle(next) === priceStyle(gig);
  if (priceStyle(gig) !== 'set_price' || same) return { refusal: null, after: async () => {} };
  const { data: bids, error } = await supabaseAdmin.from('GigBid').select('id, bid_amount, posted_price, updated_at')
    .eq('gig_id', gig.id).eq('status', 'pending').gt('expires_at', new Date().toISOString());
  if (error) return { refusal: refuse(503, 'OFFERS_UNAVAILABLE', 'The people waiting could not be checked. Please try again.') };
  const waiting = (bids || []).filter((bid) => !isSuggested(bid));
  if (waiting.length && (priceStyle(next) !== 'set_price' || cents(next.price) < cents(gig.price))) {
    return { refusal: refuse(409, 'OFFERS_WAITING', `${waiting.length === 1 ? 'Someone has' : `${waiting.length} people have`} said yes to ${money(gig.price)}. Answer them before you change the price.`) };
  }
  return {
    refusal: null,
    after: async () => {
      for (const bid of waiting) {
        const { error: moveError } = await supabaseAdmin.from('GigBid')
          .update({ bid_amount: next.price, posted_price: next.price, updated_at: new Date().toISOString() })
          .eq('id', bid.id).eq('status', 'pending').eq('updated_at', bid.updated_at);
        if (moveError) logger.error('gig.price_edit.offer_not_moved', { gigId: gig.id, bidId: bid.id, error: moveError.message });
      }
    },
  };
}

/** The poster's notice of an offer on a set price. */
async function notifyOffer(gig, bid, { idempotencyKey = null } = {}) {
  const name = await loadTaskPersonName(bid.user_id, 'Someone', gig.user_id);
  const title = gig.title || 'your task';
  const suggested = isSuggested(bid);
  const by = new Date(bid.expires_at).toLocaleString('en-US', { timeZone: await userTimeZone(gig.user_id), weekday: 'short', hour: 'numeric', minute: '2-digit' });
  return tellPoster(gig, {
    type: 'bid_received',
    title: suggested ? `${name} suggests ${money(bid.bid_amount)}` : `${name} will do it for ${money(bid.bid_amount)}`,
    body: suggested ? `"${title}": ${String(bid.message).trim().slice(0, 140)}` : `"${title}". Pick someone by ${by}.`,
    icon: '🙋',
    link: `/gigs/${gig.id}`,
    metadata: { gig_id: gig.id, bid_id: bid.id, suggested_price: suggested },
    ...(idempotencyKey ? { idempotencyKey } : {}),
  });
}

/**
 * Lapses the offers whose time is up and tells each helper once, so nobody keeps an evening free for a task that will not
 * come. `gigId` or `userId` limits it to one task or one helper (whoever is looking at a list now); the job runs it for all.
 */
async function lapseOffers({ gigId = null, userId = null } = {}) {
  const now = new Date().toISOString();
  let query = supabaseAdmin.from('GigBid').update({ status: 'expired', updated_at: now })
    .in('status', ['pending', 'countered']).not('expires_at', 'is', null).lt('expires_at', now);
  if (gigId) query = query.eq('gig_id', gigId);
  if (userId) query = query.eq('user_id', userId);
  const { data: lapsed, error } = await query.select('id, gig_id, user_id, posted_price');
  if (error) throw new Error(error.message);
  const told = (lapsed || []).filter((bid) => bid.posted_price != null);
  if (!told.length) return (lapsed || []).length;
  const { data: gigs } = await supabaseAdmin.from('Gig').select('id, title, status').in('id', [...new Set(told.map((b) => b.gig_id))]);
  const byId = new Map((gigs || []).map((gig) => [gig.id, gig]));
  for (const bid of told) {
    const gig = byId.get(bid.gig_id);
    if (!gig || gig.status === 'cancelled') continue;
    await createNotification({
      userId: bid.user_id,
      type: 'bid_expired',
      title: 'Your offer has lapsed',
      body: gig.status === 'open'
        ? `Nobody was picked for "${gig.title}" in time, so you're free. You can offer again if it's still open.`
        : `"${gig.title}" went to someone else, so you're free.`,
      icon: '⏱️',
      link: `/gigs/${gig.id}`,
      metadata: { gig_id: gig.id, bid_id: bid.id },
      idempotencyKey: `gig-offer-lapsed:${bid.id}`,
    });
  }
  return lapsed.length;
}

// During checkout the task is still open and its other offers are still pending. Read the offer and
// competing selections together. A reservation can also precede checkout (deals/reserve.js).
async function waitingForPick(batch) {
  const ids = batch.map((bid) => bid.gig_id);
  const [claims, tasks] = await Promise.all([
    supabaseAdmin.from('DealClaim').select('subject_id, state, expires_at')
      .eq('kind', 'item').eq('subject_kind', 'gig').in('subject_id', ids).in('state', ['held', 'firm']),
    supabaseAdmin.from('Gig').select('id, user_id, title, deadline, undo_expires_at, scope_version, '
      + 'offer:GigBid!inner(id, expires_at, updated_at, starts_at, scope_version), chosen:GigBid(id), paying:GigPaymentAcceptance(id)')
      .in('id', ids).eq('status', 'open').is('accepted_by', null).is('cancelled_at', null)
      .is('accepted_at', null).is('payment_id', null)
      .in('offer.id', batch.map((bid) => bid.id)).eq('offer.status', 'pending').not('offer.posted_price', 'is', null)
      .in('chosen.status', ['pending_payment', 'accepted', 'assigned'])
      .in('paying.state', ['initializing', 'pending', 'canceling']),
  ]);
  if (claims.error || tasks.error || !Array.isArray(claims.data) || !Array.isArray(tasks.data)) {
    throw new Error('Could not check task selections');
  }
  const now = Date.now();
  // Only a timed hold can lapse. A firm choice or a checkout without an expiry must be released.
  const taken = new Set(claims.data.filter((claim) => claim.state !== 'held' || !(Date.parse(claim.expires_at) <= now))
    .map((claim) => claim.subject_id));
  return tasks.data.filter((gig) => !taken.has(gig.id) && gig.offer?.length === 1
    && gig.chosen?.length === 0 && gig.paying?.length === 0);
}

/** Tells a poster, once per task and offer, that the time to pick is nearly up. */
async function remindToPick() {
  const now = Date.now();
  const from = new Date(now).toISOString();
  const until = new Date(now + REMIND_HOURS * HOUR_MS).toISOString();
  const first = new Map();
  // Pending offers can leave the window mid-sweep. Resume after the last pair,
  // including ties at the page boundary, and keep one earliest offer across pages.
  let cursor;
  const pageSize = 500;
  for (;;) {
    let query = supabaseAdmin.from('GigBid').select('id, gig_id, expires_at, updated_at')
      .eq('status', 'pending').not('posted_price', 'is', null)
      .gt('expires_at', from).lt('expires_at', until)
      .order('expires_at').order('id').limit(pageSize);
    if (cursor) {
      query = query.or(`expires_at.gt.${cursor.expires_at},and(expires_at.eq.${cursor.expires_at},id.gt.${cursor.id})`);
    }
    const { data: bids, error } = await query;
    if (error || !Array.isArray(bids)) throw new Error('Could not check expiring offers');
    for (const bid of bids) if (!first.has(bid.gig_id)) first.set(bid.gig_id, bid);
    if (bids.length < pageSize) break;
    cursor = bids[bids.length - 1];
  }
  const candidates = [...first.values()];
  let reminded = 0;
  // Keep both ID lists short and recheck close to the notice, even in a busy sweep.
  const batchSize = 10;
  for (let i = 0; i < candidates.length; i += batchSize) {
    const gigs = await waitingForPick(candidates.slice(i, i + batchSize));
    for (const gig of gigs) {
      const [bid] = gig.offer;
      const original = first.get(gig.id);
      const at = Date.now();
      if (!original || !gig.user_id || !bid?.id || bid.id !== original.id || bid.updated_at !== original.updated_at
        || bid.expires_at !== original.expires_at || !(Date.parse(bid.expires_at) > at)
        || (bid.scope_version === null ? 1 : bid.scope_version) !== gig.scope_version
        || (bid.starts_at !== null && !(Date.parse(bid.starts_at) > at))
        || (gig.deadline !== null && !(Date.parse(gig.deadline) > at))
        || (gig.undo_expires_at !== null && !(Date.parse(gig.undo_expires_at) <= at))) continue;
      await tellPoster(gig, {
        type: 'bid_expiring',
        title: 'Someone is waiting for your answer',
        body: `Pick someone for "${gig.title}" soon. The first offer lapses within ${REMIND_HOURS} hours.`,
        icon: '⏳',
        link: `/gigs/${gig.id}`,
        metadata: { gig_id: gig.id },
        idempotencyKey: `gig-pick-reminder:${bid.id}`,
      });
      reminded++;
    }
  }
  return reminded;
}

module.exports = {
  PICK_HOURS, WAITING, priceStyle, isSuggested, offerExpiry, offerRefusal, offerEdit, cardFor, needNowRefusal, paidTaskCounts, forPicking, priceEdit,
  notifyOffer, lapseOffers, remindToPick, money, cents, refuse,
};
