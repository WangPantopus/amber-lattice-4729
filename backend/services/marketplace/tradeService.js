/**
 * tradeService.js — Trade / swap proposal system for marketplace listings.
 *
 * Manages the full trade lifecycle: propose, respond (accept/decline),
 * both saying that they swapped (or one, and no answer for 7 days), and cancel. Mutations notify relevant
 * parties via notificationService. docs/product/trades/api.md has every
 * request, answer, refusal and notice.
 *
 * An accepted trade holds each of its listings as an accepted offer does (pending_pickup). The database moves a trade and all of its listings in one step
 * (move_listing_trade), under locks that everything else that sells an item takes too: so a trade that is completed was still standing, and what it kept goes back
 * on sale only where nobody else holds it. A listing that its owner puts back on sale, away, marks sold or deletes ends its trades in that same step (take_listing_back).
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const notificationService = require('../notificationService');
const badgeService = require('../badgeService');
const { assertListingInteractionAllowed } = require('./listingBlocks');
const { loadTaskPersonName, hydrateListingCreatorIdentities, serializeTaskPerson } = require('../../utils/listingCreatorIdentity');

// ─── Helpers ─────────────────────────────────────────────────

async function fetchTrade(tradeId) {
  const { data, error } = await supabaseAdmin
    .from('ListingTrade')
    .select('*')
    .eq('id', tradeId)
    .maybeSingle();

  // Unread isn't gone. (22P02: an id that can't be one.)
  if (error && error.code !== '22P02') throw new Error(`Failed to read the trade: ${error.message}`);
  if (!data) throw refuse(404, undefined, 'Trade not found');
  return data;
}

const refuse = (status, code, message) => Object.assign(new Error(message), { status, code });
const listingIdsOf = (trade) => [...new Set([trade.target_listing_id, ...(trade.offered_listing_ids || [])])];

// An offer without an answer ends after this long. (move_listing_trade has it too, and decides by its own clock.)
const ANSWER_WITHIN = 7 * 24 * 60 * 60 * 1000;
const endsAt = (trade) => new Date(Date.parse(trade.created_at) + ANSWER_WITHIN).toISOString();

const DAY = 24 * 60 * 60 * 1000;
/**
 * One said that they swapped, and the other one never answers. This is the one place that says what happens then: they are asked again after each of `askAgain`, and after `endsAfter`, counted
 * from that word, the trade ends as swapped, without reviews. (move_listing_trade has the 7 days too, and decides by its own clock.)
 */
const NEVER_ANSWERS = { askAgain: [1 * DAY, 3 * DAY], endsAfter: 7 * DAY };
/** When the first of the two said it, while the other one hasn't. */
const oneWordAt = (trade) => (trade.owner_swapped_at && trade.proposer_swapped_at ? null : trade.owner_swapped_at || trade.proposer_swapped_at || null);
const swapEndsAt = (trade) => new Date(Date.parse(oneWordAt(trade)) + NEVER_ANSWERS.endsAfter).toISOString();

const REFUSED = {
  NOT_FOUND: () => refuse(404, undefined, 'Trade not found'),
  NOT_YOURS: () => refuse(403, 'NOT_YOURS', 'This trade is between two other people.'),
  NOT_OPEN: () => refuse(409, 'TRADE_CLOSED', 'This trade was already answered or has ended.'),
  ENDED: () => refuse(409, 'OFFER_ENDED', 'This offer ended after 7 days without an answer.'),
  UNAVAILABLE: () => refuse(409, 'ITEM_UNAVAILABLE', 'Something in this trade isn’t available any more.'),
  TRADE_OVER: () => refuse(409, 'TRADE_OVER', 'Something in this trade isn’t kept for you two any more, so it can’t be finished. You can call it off.'),
  CHANGED: () => refuse(409, 'TRADE_CHANGED', 'This trade changed a moment ago. Look at it again.'),
};

// Whether a step has happened, by the trade's own row: `was` is the row before it.
const wordOf = (trade, userId) => (userId === trade.target_user_id ? trade.owner_swapped_at : trade.proposer_swapped_at);
const HAPPENED = {
  accept: (now, was) => was.status === 'proposed' && now.status === 'accepted',
  decline: (now, was) => was.status === 'proposed' && now.status === 'declined',
  call_off: (now, was) => was.status !== 'cancelled' && now.status === 'cancelled',
  run_out: (now, was) => was.status === 'proposed' && now.status === 'cancelled',
  settle: (now, was) => was.status === 'accepted' && ['completed', 'cancelled'].includes(now.status),
  swapped: (now, was, me) => was.status === 'accepted' && (now.status === 'completed' || (now.status === 'accepted' && !wordOf(was, me) && Boolean(wordOf(now, me)))),
  not_yet: (now, was, me) => now.status === 'accepted' && Boolean(wordOf(was, otherOf(was, me))) && !wordOf(now, otherOf(was, me)),
  take_back: (now, was, me) => now.status === 'accepted' && Boolean(wordOf(was, me)) && !wordOf(now, me),
};
const otherOf = (trade, userId) => (userId === trade.proposer_id ? trade.target_user_id : trade.proposer_id);

/**
 * One step of a trade, with all of its listings, or none of it (move_listing_trade). `trade`: as it was read before. Throws what it is refused with. Answers the trade, the title of the
 * item it is for, and `again` when it stood like that already. An error says nothing about whether it
 * happened, as the answer may be what was lost: then the trade's own row says, which can't be apart from its listings.
 */
async function move(trade, actorId, what) {
  const ask = () => supabaseAdmin.rpc('move_listing_trade', { p_trade_id: trade.id, p_actor_id: actorId, p_what: what });
  let { data: done, error } = await ask();
  // Another trade of these items was accepted in this very moment: it is known now.
  for (let i = 0; i < 2 && done?.error === 'CHANGED'; i += 1) ({ data: done, error } = await ask());
  if (error) {
    const { data: now, error: unread } = await supabaseAdmin.from('ListingTrade').select('*').eq('id', trade.id).maybeSingle();
    if (!unread && now && HAPPENED[what](now, trade, actorId)) return { trade: now, title: null };
    logger.error('trade.move_error', { error: error.message, tradeId: trade.id, what, unread: unread?.message });
    // Somebody else had one of its items in hand for longer than the database waits, or in the other order.
    if (['55P03', '40P01'].includes(error.code)) throw REFUSED.CHANGED();
    throw new Error(`Failed to ${what.replace('_', ' ')} trade: ${error.message}`);
  }
  if (done.error) throw (REFUSED[done.error] || REFUSED.CHANGED)();
  if (SWAP_STEPS.includes(what) && !(done.trade.status === 'accepted' && oneWordAt(done.trade))) await dropQuestion(done.trade);
  // Trades from before this one that were still open for the same items ended with it.
  for (const one of done.closed) await dropQuestion(one);
  for (const one of done.closed) for (const userId of [one.proposer_id, one.target_user_id]) if (userId !== actorId) await tellOver(one, userId);
  return { trade: done.trade, title: done.title, again: Boolean(done.again) };
}

/** One notice about a trade. `body` gets the item it is for and the name of `by` as `userId` may read it. Never throws, and nobody waits for it but where an order matters. Answers its row. */
async function tell(trade, userId, type, title, body, { by = null, item = trade.title } = {}) {
  try {
    const [about, name] = await Promise.all([
      item || supabaseAdmin.from('Listing').select('title').eq('id', trade.target_listing_id).maybeSingle().then(({ data }) => data?.title), by ? loadTaskPersonName(by, 'Someone', userId) : null]);
    return await notificationService.createNotification({
      userId, type, title, body: body(about || 'an item', name), link: `/listing/${trade.target_listing_id}`, metadata: { tradeId: trade.id, listingId: trade.target_listing_id },
    });
  } catch (err) {
    logger.warn('trade.notification_error', { error: err.message, tradeId: trade.id, title });
    return null;
  }
}

const QUESTION = 'Did you two swap?';
const SWAP_STEPS = ['swapped', 'not_yet', 'take_back', 'settle'];
/** The question leaves the list of whoever was asked, once it was answered or taken back, or the trade is over. `id`: only that one. Never throws. */
async function dropQuestion(trade, id = null) {
  try {
    let drop = supabaseAdmin.from('Notification').delete().in('user_id', [trade.proposer_id, trade.target_user_id]).eq('type', 'listing_trade_accepted').eq('title', QUESTION).eq('metadata->>tradeId', trade.id);
    if (id) drop = drop.eq('id', id);
    const { data, error } = await drop.select('user_id');
    if (error) throw new Error(error.message);
    for (const userId of new Set((data || []).map((one) => one.user_id))) badgeService.emitBadgeUpdate(userId);
  } catch (err) {
    logger.warn('trade.question_not_dropped', { error: err.message, tradeId: trade.id });
  }
}

/** Somebody's accepted trade ended because an item of it went to somebody else. */
const tellOver = (trade, userId) => tell(trade, userId, 'listing_trade_declined', 'Trade ended', (item) => `Your trade for ${item} has ended: something in it isn’t available any more.`);

/** The other side of a trade that was called off hears it. An item of it may be a third person's by now: what they do with it is news to both sides, without their name. */
async function tellCalledOff(trade, byUserId, sold = null) {
  await dropQuestion(trade);
  if (![trade.proposer_id, trade.target_user_id].includes(byUserId)) return void await Promise.all([trade.proposer_id, trade.target_user_id].map((userId) => tellOver(trade, userId)));
  await tell(trade, otherOf(trade, byUserId), 'listing_trade_declined', 'Trade called off', (item, name) => (sold
    ? `${name} marked ${sold} as sold, so your trade has ended. If you did swap, mark your own item as sold too.` : `${name} called off your trade for ${item}.`), { by: byUserId });
}

/** The other one is asked whether they two swapped: when the first one says so, and as a reminder. It takes the place of an earlier one. */
const askSwapped = async (trade, title) => {
  const by = trade.owner_swapped_at ? trade.target_user_id : trade.proposer_id;
  const days = Math.max(1, Math.ceil((Date.parse(swapEndsAt(trade)) - Date.now()) / DAY));
  const within = days * DAY >= NEVER_ANSWERS.endsAfter ? `within ${days} days` : `within the next ${days === 1 ? 'day' : `${days} days`}`;
  await dropQuestion(trade);
  const asked = await tell(trade, otherOf(trade, by), 'listing_trade_accepted', QUESTION,
    (item, name) => `${name} says you swapped for ${item}. Say yes or not yet. Without an answer ${within} it counts as swapped, and everything in it is marked sold.`, { by, item: title });
  // Answered, taken back or over while this one was on its way: then it asks nothing any more.
  const { data: now, error } = await supabaseAdmin.from('ListingTrade').select('status, owner_swapped_at, proposer_swapped_at').eq('id', trade.id).maybeSingle();
  if (asked && !error && !(now?.status === 'accepted' && Date.parse(oneWordAt(now)) === Date.parse(oneWordAt(trade)))) await dropQuestion(trade, asked.id);
};

// ─── What the two of them see ────────────────────────────────

const LISTING_SHOWN = 'id, user_id, title, price, is_free, condition, media_urls, status, sold_at, taken_down_at';

/** Trades as `userId` sees them, who is one of the two in each. */
async function viewsOf(trades, userId) {
  if (!trades.length) return [];
  const ids = [...new Set(trades.flatMap(listingIdsOf))];
  const done = trades.filter((trade) => trade.status === 'completed').map((trade) => trade.id);
  const people = trades.map((trade) => ({ user_id: otherOf(trade, userId) }));
  const [{ data: listings, error }, { data: said, error: saidErr }] = await Promise.all([
    supabaseAdmin.from('Listing').select(LISTING_SHOWN).in('id', ids),
    done.length ? supabaseAdmin.from('TransactionReview').select('trade_id').eq('reviewer_id', userId).in('trade_id', done) : { data: [], error: null },
    hydrateListingCreatorIdentities(people)]);
  if (error) throw new Error(`Failed to read the items of a trade: ${error.message}`);
  if (saidErr) logger.warn('trade.reviews_unread', { error: saidErr.message });
  const byId = new Map(listings.map((one) => [one.id, one]));
  const reviewed = new Set((said || []).map((one) => one.trade_id));
  const shown = (id, giver, over) => {
    const one = byId.get(id);
    if (!one) return { id, available: false };
    const { user_id: owner, taken_down_at: down, media_urls: media, sold_at: soldAt, ...rest } = one;
    // Marked sold in the step that ended the trade (the database writes one time into both), and not in a later sale.
    return { ...rest, sold_with_trade: Boolean(over) && one.status === 'sold' && Date.parse(soldAt) === Date.parse(over), price: one.price == null ? null : Number(one.price), media_url: media?.[0] || null, available: one.status === 'active' && !down && owner === giver };
  };
  return trades.map((trade, i) => {
    const owner = trade.target_user_id === userId;
    const ranOut = trade.status === 'proposed' && Date.parse(endsAt(trade)) <= Date.now();
    const status = ranOut ? 'cancelled' : trade.status;
    // Finished with one word only: it ended by itself. (One that was completed before the two of them were asked has neither.)
    const alone = status === 'completed' && Boolean(oneWordAt(trade));
    const mine = Boolean(wordOf(trade, userId)) || (status === 'completed' && !alone);
    const theirs = Boolean(wordOf(trade, otherOf(trade, userId))) || (status === 'completed' && !alone);
    const over = { completed: trade.completed_at, cancelled: trade.updated_at }[trade.status];
    const target = shown(trade.target_listing_id, trade.target_user_id, over);
    const offered = trade.offered_listing_ids.map((id) => shown(id, trade.proposer_id, over));
    const person = serializeTaskPerson(people[i].creator);
    const reviewLeft = reviewed.has(trade.id);
    const can = {
      proposed: owner ? [...([target, ...offered].every((one) => one.available) ? ['accept'] : []), 'decline'] : ['take_back'],
      accepted: [...(mine ? ['take_back_swapped'] : ['say_swapped']), ...(theirs ? ['say_not_yet'] : []), 'call_off'],
      completed: !trade.owner_swapped_at || !trade.proposer_swapped_at || reviewLeft || saidErr || !person ? [] : ['review'],
    }[status] || [];
    return {
      id: trade.id,
      status,
      // An offer that ran out was ended after its 7 days; one that was taken back, before that.
      ended: status !== 'cancelled' ? null : trade.responded_at ? 'called_off' : ranOut || Date.parse(trade.updated_at) >= Date.parse(endsAt(trade)) ? 'no_answer' : 'taken_back',
      finished: status !== 'completed' ? null : alone ? 'no_answer' : 'confirmed',
      side: owner ? 'owner' : 'proposer',
      other_person: person || null,
      target_listing: target,
      offered_listings: offered,
      cash_supplement: Number(trade.cash_supplement || 0),
      message: trade.message,
      created_at: trade.created_at,
      expires_at: endsAt(trade),
      responded_at: trade.responded_at,
      completed_at: trade.completed_at,
      swap: !['accepted', 'completed'].includes(status) ? null
        : { said_by_me: mine, said_by_them: theirs, said_at: [trade.owner_swapped_at, trade.proposer_swapped_at].filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b))[0] || trade.completed_at,
          ends_at: status === 'accepted' && oneWordAt(trade) ? swapEndsAt(trade) : null },
      reviewed_by_me: reviewLeft,
      can,
    };
  });
}

/** Who an item is kept for in an agreed trade: their first name as its owner reads it, or null. For the owner alone. Never throws. */
async function keptFor(listing) {
  if (listing.status !== 'pending_pickup') return null;
  try {
    const { data: [trade], error } = await supabaseAdmin.from('ListingTrade').select('proposer_id, target_user_id').eq('status', 'accepted').or(`target_listing_id.eq.${listing.id},offered_listing_ids.cs.{${listing.id}}`).limit(1);
    if (error) throw new Error(error.message);
    if (!trade) return null;
    const people = [{ user_id: otherOf(trade, listing.user_id) }];
    await hydrateListingCreatorIdentities(people);
    return String(serializeTaskPerson(people[0].creator)?.displayName || '').split(/\s+/)[0] || null;
  } catch (err) {
    logger.warn('trade.kept_for_unread', { error: err.message, listingId: listing.id });
    return null;
  }
}

/** One trade as `userId` sees it after their step. */
const answer = async (trade, userId) => ({ trade: (await viewsOf([trade], userId))[0] });

/** The trades of an item that `userId` has a part in, newest first: the ones for it, and the ones that offer it. Its owner sees every trade offered for it. */
async function tradesOf(listingId, userId) {
  const { data: listing, error: unread } = await supabaseAdmin.from('Listing').select('id').eq('id', listingId).maybeSingle();
  if (unread && unread.code !== '22P02') throw new Error(`Failed to read the item: ${unread.message}`);
  if (!listing) throw refuse(404, undefined, 'Listing not found');
  const some = () => supabaseAdmin.from('ListingTrade').select('*').order('created_at', { ascending: false }).limit(100);
  const read = await Promise.all([
    some().eq('target_listing_id', listingId).or(`target_user_id.eq.${userId},proposer_id.eq.${userId}`), some().eq('proposer_id', userId).contains('offered_listing_ids', [listingId])]);
  for (const { error } of read) if (error) throw new Error(`Failed to read trades: ${error.message}`);
  const all = new Map(read.flatMap(({ data }) => data).map((trade) => [trade.id, trade]));
  return viewsOf([...all.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)), userId);
}

// ─── Public API ──────────────────────────────────────────────

const SALE = 'id, status, taken_down_at, is_wanted, is_free, listing_type, expires_at';
/** As for an offer of money: something wanted isn't there to give, and what has reached its end is off sale even before the job puts it away. */
const onSale = (listing) => !listing.taken_down_at && !require('./listingOfferService').offerRefusal(listing, null);

/** The same offer, sent twice at the same moment, gets the same id: so the database keeps one. `before`: how many like it there were that are over. */
const idOf = (offer, items, before) => {
  const hash = crypto.createHash('sha256').update(JSON.stringify([offer.target_listing_id, offer.proposer_id, items, offer.message, Number(offer.cash_supplement), before])).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
};

async function proposeTrade({ targetListingId, proposerId, offeredListingIds, message, cashSupplement }) {
  const { data: target, error: unread } = await supabaseAdmin.from('Listing').select(`user_id, title, open_to_trades, ${SALE}`).eq('id', targetListingId).maybeSingle();
  if (unread && unread.code !== '22P02') throw new Error(`Failed to read the item: ${unread.message}`);
  if (!target) throw refuse(404, undefined, 'Listing not found');
  if (target.user_id === proposerId) throw refuse(400, 'OWN_ITEM', 'This is your own item.');
  await assertListingInteractionAllowed(proposerId, target.user_id);
  if (!onSale(target)) throw refuse(409, 'NOT_ON_SALE', 'This item isn’t on sale right now.');
  if (!target.open_to_trades) throw refuse(400, 'NOT_OPEN_TO_TRADES', 'This item isn’t open to trades.');

  const items = [...new Set(offeredListingIds)];
  const { data: offered, error: offeredErr } = await supabaseAdmin.from('Listing').select(SALE).in('id', items).eq('user_id', proposerId);
  if (offeredErr) throw new Error(`Failed to read the offered items: ${offeredErr.message}`);
  if (offered.filter(onSale).length !== items.length) throw refuse(400, 'ITEMS_NOT_YOURS', 'Something you offered isn’t on sale any more. Choose again.');

  const offer = { target_listing_id: target.id, target_user_id: target.user_id, proposer_id: proposerId, message: message || null, cash_supplement: cashSupplement || 0, status: 'proposed' };
  // The same offer again, as after an answer that was lost: it stands already.
  const { data: earlier, error: earlierErr } = await supabaseAdmin.from('ListingTrade').select('*').eq('target_listing_id', target.id).eq('proposer_id', proposerId).order('created_at', { ascending: false }).limit(500);
  if (earlierErr) throw new Error(`Failed to read earlier trades: ${earlierErr.message}`);
  const alike = earlier.filter((one) => one.message === offer.message && Number(one.cash_supplement) === Number(offer.cash_supplement) && String([...one.offered_listing_ids].sort()) === String([...items].sort()));
  const same = alike.find((one) => one.status === 'proposed' && Date.parse(endsAt(one)) > Date.now());
  if (same) return answer(same, proposerId);

  const id = idOf(offer, [...items].sort(), alike.length);
  const { data: trade, error } = await supabaseAdmin.from('ListingTrade').insert({ ...offer, id, offered_listing_ids: items }).select().single();
  if (error?.code === '23505') return answer(await fetchTrade(id), proposerId);
  if (error) throw new Error(`Failed to create trade: ${error.message}`);
  tell(trade, trade.target_user_id, 'listing_trade_proposed', 'Trade offer', (item, name) => `${name} offers a trade for your ${item}.`, { by: proposerId, item: target.title });
  return answer(trade, proposerId);
}

async function respondToTrade({ tradeId, targetUserId, action }) {
  const before = await fetchTrade(tradeId);
  if (before.target_user_id !== targetUserId) throw REFUSED.NOT_YOURS();
  if (action === 'accept') await assertListingInteractionAllowed(before.target_user_id, before.proposer_id);
  const { trade, title } = await move(before, targetUserId, action);
  const yes = action === 'accept';
  tell(trade, trade.proposer_id, yes ? 'listing_trade_accepted' : 'listing_trade_declined', yes ? 'Trade accepted' : 'Trade declined',
    (item, name) => `${name} said ${yes ? 'yes' : 'no'} to your trade for ${item}.`, { by: targetUserId, item: title });
  return answer(trade, targetUserId);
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

/** Everything in a trade was sold with it. */
async function afterSold(trade) {
  // Nobody else who had begun to pay for one of them can have it now, as with every other sale.
  for (const id of listingIdsOf(trade)) await require('./listingOfferService').releaseCheckouts(id);
  await givePlacesBack(listingIdsOf(trade));
}

/**
 * One of the two answers whether they swapped: 'yes', 'not_yet' (the other one said so, and it isn't so) or 'take_back' (their own yes). The first yes changes nothing but that the other one
 * is asked; the second one finishes the trade, and only then can either leave a review (routes/transactionReviews.js).
 */
async function answerSwapped({ tradeId, userId, answer: said }) {
  const before = await fetchTrade(tradeId);
  if (![before.proposer_id, before.target_user_id].includes(userId)) throw REFUSED.NOT_YOURS();
  if (said === 'yes') await assertListingInteractionAllowed(before.proposer_id, before.target_user_id);
  const { trade, title, again } = await move(before, userId, { yes: 'swapped', not_yet: 'not_yet', take_back: 'take_back' }[said]);
  if (again) return answer(trade, userId);

  if (trade.status === 'completed') {
    await afterSold(trade);
    for (const reader of [trade.proposer_id, trade.target_user_id]) {
      tell(trade, reader, 'transaction_review_prompt', 'Trade finished', (item, name) => `Your trade with ${name} for ${item} is done. How was it?`, { by: otherOf(trade, reader), item: title });
    }
  } else if (said === 'yes') askSwapped(trade, title);
  else if (said === 'not_yet') {
    tell(trade, otherOf(trade, userId), 'listing_trade_accepted', 'Not swapped yet', (item, name) => `${name} says you haven’t swapped for ${item} yet. The trade goes on.`, { by: userId, item: title });
  }
  return answer(trade, userId);
}

/** The proposer takes a proposal back, or either side calls off a trade that was accepted: what it held is on sale again. */
async function cancelTrade({ tradeId, userId }) {
  const before = await fetchTrade(tradeId);
  if (![before.proposer_id, before.target_user_id].includes(userId)) throw REFUSED.NOT_YOURS();
  const { trade, title } = await move(before, userId, 'call_off');
  // (Also when the other one had said yes to it in this very moment.)
  if (trade.responded_at) await tellCalledOff({ ...trade, title }, userId);
  return answer(trade, userId);
}

// ─── What happens by itself ──────────────────────────────────

/** Several reminders that are due at once, as after a pause of this job, are one. */
async function remindOfSwap(trade) {
  const word = trade.owner_swapped_at ? 'owner_swapped_at' : 'proposer_swapped_at';
  const due = NEVER_ANSWERS.askAgain.filter((wait) => Date.parse(trade[word]) + wait <= Date.now()).length;
  // (Also after one of them blocked the other: the trade ends all the same, and they have to know.)
  if (due <= trade.swap_reminders) return false;
  // Only one server sends it, and only while that very word stands.
  const { data: won, error } = await supabaseAdmin.from('ListingTrade').update({ swap_reminders: due }).eq('id', trade.id).eq('status', 'accepted').eq('swap_reminders', trade.swap_reminders)
    .eq(word, trade[word]).select('id');
  if (error) throw new Error(error.message);
  if (!won.length) return false;
  await askSwapped(trade);
  return true;
}

/** The other one never answered: the trade ends as swapped, or as called off when something in it isn't kept for it any more. */
async function endAsSwapped(asked) {
  const { trade, title } = await move(asked, null, 'settle');
  if (trade.status !== 'completed') return void await tellCalledOff({ ...trade, title }, null);
  await afterSold(trade);
  const first = trade.owner_swapped_at ? trade.target_user_id : trade.proposer_id;
  const so = (item) => `within 7 days, so your trade for ${item} counts as swapped and is marked sold. If you didn’t swap, you can put your item on sale again.`;
  await Promise.all([
    tell(trade, first, 'listing_trade_accepted', 'Trade finished', (item, name) => `${name} didn’t answer ${so(item)}`, { by: otherOf(trade, first), item: title }),
    tell(trade, otherOf(trade, first), 'listing_trade_accepted', 'Trade finished', (item, name) => `You didn’t answer ${name} ${so(item)}`, { by: first, item: title })]);
}

/** Offers that nobody answered for 7 days end, and so does a trade that only one of the two says is swapped. Whoever waits for a word is reminded (jobs/index.js). */
async function lookAfterTrades() {
  const due = new Date(Date.now() - NEVER_ANSWERS.endsAfter).toISOString();
  const [offers, over, asked] = await Promise.all([
    supabaseAdmin.from('ListingTrade').select('*').eq('status', 'proposed').lte('created_at', new Date(Date.now() - ANSWER_WITHIN).toISOString()).order('created_at').limit(200),
    supabaseAdmin.from('ListingTrade').select('*').eq('status', 'accepted').or(`owner_swapped_at.lte.${due},proposer_swapped_at.lte.${due}`).order('responded_at').limit(200),
    supabaseAdmin.from('ListingTrade').select('*').eq('status', 'accepted').or('owner_swapped_at.not.is.null,proposer_swapped_at.not.is.null').lt('swap_reminders', NEVER_ANSWERS.askAgain.length)
      .order('responded_at').limit(500)]);
  for (const { error } of [offers, over, asked]) if (error) throw new Error(`Failed to read trades: ${error.message}`);
  let ended = 0; let settled = 0; let reminded = 0;
  for (const offer of offers.data) {
    try {
      const { trade, title } = await move(offer, null, 'run_out');
      ended += 1;
      await tell(trade, trade.proposer_id, 'listing_trade_declined', 'Trade offer ended', (item, name) => `${name} didn’t answer your trade offer for ${item} within 7 days.`, { by: trade.target_user_id, item: title });
    } catch (err) {
      if (!err.status) logger.warn('trade.run_out_error', { error: err.message, tradeId: offer.id });
    }
  }
  for (const trade of over.data) {
    try { await endAsSwapped(trade); settled += 1; } catch (err) { if (!err.status) logger.warn('trade.settle_error', { error: err.message, tradeId: trade.id }); }
  }
  const gone = new Set(over.data.map((trade) => trade.id));
  for (const trade of asked.data) {
    if (gone.has(trade.id)) continue;
    try { if (await remindOfSwap(trade)) reminded += 1; } catch (err) { logger.warn('trade.reminder_error', { error: err.message, tradeId: trade.id }); }
  }
  if (ended || settled || reminded) logger.info('trades.looked_after', { ended, settled, reminded });
  return { ended, settled, reminded };
}

module.exports = {
  keptFor,
  proposeTrade,
  tradesOf,
  respondToTrade,
  answerSwapped,
  cancelTrade,
  lookAfterTrades,
  tellCalledOff,
  givePlacesBack,
};
