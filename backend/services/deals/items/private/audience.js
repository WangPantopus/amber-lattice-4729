'use strict';

/**
 * Who can see something for sale: everyone, as a public listing, or only people it fits, as a private match (docs/product/deal-agent/
 * 08-private-matches-contract.md, section 7). Its seller chooses before it goes up, and it is one or the other: the listing service owns a public
 * one, Dispatch a private one. Changing it is a new review: what ends is said first, the old one is closed before the new one is up, and
 * at no moment do both stand. No switch changes an audience, and nothing confirmed for a private match goes along when it becomes public.
 */

const crypto = require('node:crypto');
const supabaseAdmin = require('../../../../config/supabaseAdmin');
const logger = require('../../../../utils/logger');
const stripeService = require('../../../../stripe/stripeService');
const goodsItems = require('../../../dispatch/goods/items');
const goodsOffers = require('../../../dispatch/goods/offers');
const goodsMoney = require('../../../dispatch/goods/money');
const goodsScope = require('../../../dispatch/goods/scope');
const goodsViews = require('../../../dispatch/goods/views');
const people = require('../../../dispatch/goods/people');
const { cleanWindows } = require('../../../dispatch/goods/slots');
const { CATEGORIES, LIMITS } = require('../../../dispatch/goods/policy');
const { CATEGORY_LABELS } = require('../../../marketplace/savedSearchWords');
const dispatchStore = require('../../../dispatch/store');
const { fail } = require('../../../dispatch/errors');
const words = require('../../words');
const dealStore = require('../../store');
const facts = require('../facts');
const handoff = require('../handoff');
const offers = require('../offers');

const { DealError, privateOn, audienceChangeOn, OFF } = require('../../switches');
const { asItem, link, ref } = require('./find');
const own = require('./facts');
const { MODES, WAITING, PROMISED, LABEL } = require('./inbox');

const DAY_MS = 24 * 60 * 60 * 1000;
const MOVING_MS = 60 * 1000;
const PHOTO_ID = '00000000-0000-4000-8000-000000000000';
const count = (n, one, many) => `${words.numberWord(n)} ${words.plural(n, one, many)}`;
const ends = (n, one, many = `${one}s`) => `${count(n, one, many)} ${words.plural(n, 'ends', 'end')}.`;

// ─── What can be chosen ────────────────────────────────────────────────────

/** Why this person can't put a thing up privately, first things first: [{ field, line, needs }]. `priced`: it isn't given away. */
async function refusals(user, { category, priced, homeId = null }) {
  const out = [];
  const tried = async (step, field, needs) => { try { await step(); return true; } catch (err) { if (!err.statusCode || err.statusCode >= 500) throw err; out.push({ field, line: err.message, needs }); return false; } };
  await tried(() => people.assertAdult(user.id), null, 'age');
  if (!(await tried(() => people.homeOf(user.id, homeId), null, 'home'))) out[out.length - 1].line = 'A private match needs your verified home: it’s where people collect it.';
  if (category && !CATEGORIES.includes(category)) out.push({ field: 'category', line: `${CATEGORY_LABELS[category] || 'This kind of thing'} can’t be a private match.`, needs: 'category' });
  if (priced) {
    if (!(await require('../../../dispatch/flag').paidGoodsFor(user))) out.push({ field: 'price_cents', line: 'For now only something free can be a private match.', needs: 'free' });
    else await tried(() => goodsMoney.assertPayeeReady(user.id), null, 'payouts');
  }
  return out;
}

/**
 * What stands under "Private match" for somebody who chose it and can't have it (17-founder-review.md, 1.1): the reason, that nothing went up, and what to
 * do. It stays chosen, and only a form that was opened as a public one, by its own last button, posts anything.
 */
const HELPS = { category: 'Choose another category', home: 'Verify your home', payouts: 'Set up payouts' };
const NOTHING_WENT_UP = 'Nothing was posted, and it isn’t public.';
function standsStill({ line, needs }) {
  const [title, more] = needs === 'home' ? ['A private match needs your verified home', 'It’s where people collect it.'] : [line.replace(/\.$/, ''), null];
  return {
    title, line: [more, NOTHING_WENT_UP, needs === 'category' ? 'Choose what to do.' : null].filter(Boolean).join(' '), note: 'Your photos and answers stay here.',
    buttons: [...(HELPS[needs] ? [{ kind: needs, label: HELPS[needs] }] : []), { kind: 'public', label: 'Review as a public listing' }],
  };
}
/** Asked to post or save something as private at an address that only knows public ones: refused, always, and never answered with a public one. */
async function neverPublic(user, { category = null, free = false, editing = false }) {
  const on = await privateOn(user).catch(() => false);
  const [first = null] = on ? await refusals(user, { category, priced: !free }).catch(() => []) : [];
  const line = !on ? 'Private matches aren’t available right now.' : first ? first.line : editing ? 'This is a public listing.' : 'A private match goes up from its own review.';
  return { error: `${line} ${editing ? 'Nothing was changed.' : NOTHING_WENT_UP}`, code: 'PRIVATE_NOT_POSSIBLE', needs: first?.needs || null };
}

/** GET /api/listings/audiences: "Who can see it", before anything is posted. */
async function choices(user, { category = null, free = false }) {
  const [[first = null], changes] = await Promise.all([refusals(user, { category, priced: !free }), audienceChangeOn(user)]);
  return {
    title: 'Who can see it', suggested: 'public', note: changes ? 'You can change this later. It’s then reviewed again, and open offers end.' : 'Choose before it goes up. To change it later, take it down and put it up again.',
    audiences: [
      { value: 'public', label: LABEL.public, line: 'Anyone looking nearby can find it, with your name on it.', offered: true, why: null, needs: null },
      { value: 'private', label: LABEL.private, line: 'Only people it fits, with a verified home nearby, can see it. No page anyone can open, and no name or address until a pickup is booked.', offered: !first, why: first?.line || null, needs: first?.needs || null, blocked: first ? standsStill(first) : null },
    ],
  };
}

// ─── The two ways of saying when ───────────────────────────────────────────

const toWeekly = (windows) => (windows || []).flatMap(({ days, from, to }) => days.map((weekday) => ({ weekday, start_local: from, end_local: to })));
/** Days with the same hours together again: [{ days, from, to }]. */
function fromWeekly(windows) {
  const byHours = new Map();
  for (const { weekday, start_local: from, end_local: to } of windows || []) byHours.set(`${from}-${to}`, { from, to, days: [...(byHours.get(`${from}-${to}`)?.days || []), weekday].sort((a, b) => a - b) });
  return [...byHours.values()].sort((a, b) => a.days[0] - b.days[0] || (a.from < b.from ? -1 : 1));
}

// ─── Putting something up privately ────────────────────────────────────────

/** The least they'd take as Dispatch keeps it: a price under which an offer is turned away. From what they want to be left with, by the real fee. */
async function floorOf(user, { price_cents: price, floor_cents: floor = null, min_net_cents: least = null }) {
  if (!price) return { floor: null, gross: null, sum: () => null };
  const rate = await stripeService.itemRate(user.id);
  const gross = least ? Math.max(offers.grossFor(least, rate), LIMITS.min_price_cents) : null;
  // Both said: the higher one is what they'd really take.
  return { floor: gross && floor ? Math.max(gross, floor) : gross ?? floor, gross, sum: (cents) => offers.sumFor(cents, rate) };
}

/**
 * POST /api/listings/private/preview: a private thing as it would be, before anything is stored (04A). `replaces`: the public listing it takes the
 * place of, as it was reviewed. `steps`: what the button then does, in order, at the addresses that own each write.
 */
async function preview(user, form, at = new Date()) {
  const { title = '', description = '', category, condition = null, free = false, photo_file_ids: photos = [], item = null, pickup_windows: windows = [], allow_runner: runner = false, access_kind: access = null, home_id: homeId = null, replaces = null } = form;
  const price = free ? 0 : form.price_cents || 0;
  const problems = (await refusals(user, { category, priced: !free, homeId })).map(({ field, line, needs }) => ({ field, line, needs }));
  const say = (field, line) => { if (!problems.some((one) => one.field === field)) problems.push({ field, line, needs: null }); };
  const weekly = toWeekly(windows);
  // Dispatch's own readings of the same fields: what it would refuse is said here, in its words.
  const specs = goodsScope.cleanItemSpecs({ title, description, category, condition }, { photoIds: photos.length ? photos : [PHOTO_ID] });
  if (!specs.ok) say(specs.field.replace('item_specs.', ''), specs.message);
  // It would keep the beginning of a longer text and say nothing. A public listing takes more, so a form can well have more.
  for (const { field, length, most } of goodsScope.overLong({ title, description })) say(field, `The ${field} is ${(length - most).toLocaleString('en-US')} ${words.plural(length - most, 'character', 'characters')} too long. A private match takes up to ${most.toLocaleString('en-US')}.`);
  const said = goodsScope.cleanTerms({ ask_cents: price, pickup_windows: weekly, allow_runner: runner, ...(access ? { access_kind: access } : {}) }, { mode: free ? 'item_free' : 'item_sale' });
  if (!said.ok) say({ 'terms.ask_cents': 'price_cents', 'terms.pickup_windows': 'pickup_windows' }[said.field] || said.field, said.message);
  if (!cleanWindows(weekly)) say('pickup_windows', 'Add at least one time people can come by.');
  if (!photos.length) say('photo_file_ids', 'Add at least one photo.');
  let kept = null;
  try { kept = item ? facts.clean(item, { category }) : null; } catch (err) { if (!(err instanceof DealError)) throw err; say('item', err.message); }
  const { floor, gross, sum } = await floorOf(user, { ...form, price_cents: price });
  if (floor && floor > price) say(gross === floor ? 'min_net_cents' : 'floor_cents', gross === floor ? `You ask ${words.dollars(price)}. ${sum(price).line}. ${offers.leastLine(gross, form.min_net_cents)}` : `That’s more than the ${words.dollars(price)} you ask.`);
  else if (floor && floor < LIMITS.min_price_cents) say('floor_cents', `The lowest is ${words.dollars(LIMITS.min_price_cents)}.`);
  if (replaces && !(await audienceChangeOn(user))) throw OFF.audience();
  const leaving = replaces ? await reviewPublic(user, replaces.listing_id, at) : null;
  if (leaving?.problems.length) problems.unshift(...leaving.problems);
  else if (leaving && leaving.review_key !== replaces.review_key) problems.unshift({ field: 'replaces', line: 'Something about the listing changed. Look at what ends once more.', needs: 'review' });
  const now = words.at(at, people.FALLBACK_ZONE);
  const create = {
    route_mode: free ? 'item_free' : 'item_sale', home_id: homeId, item_specs: { title, description, category, condition, photo_file_ids: photos }, terms: { ...(free ? {} : { ask_cents: price }), pickup_windows: weekly, allow_runner: runner, ...(access ? { access_kind: access } : {}) },
    ...(kept ? { item: { kind: kept.kind, facts: Object.fromEntries(Object.entries(kept.facts).map(([key, one]) => [key, one.value])) } } : {}), client_request_id: crypto.randomUUID(),
  };
  return {
    audience: 'private', audience_line: LABEL.private, title: title || 'Your item', problems,
    rows: [
      { label: 'Who can see it', value: LABEL.private }, { label: 'Asking price', value: free ? 'Free' : price ? words.dollars(price) : 'Not said' },
      ...(price ? [{ label: 'You receive', value: `${words.dollars(sum(price).you_receive_cents)} after the card fee` }] : []),
      ...(free ? [] : [{ label: 'Minimum after fees', value: form.min_net_cents ? words.dollars(form.min_net_cents) : 'None' }, { label: 'Turn away offers under', value: floor ? words.dollars(floor) : price ? `${words.dollars(price)}, what you ask` : 'What you ask' }]),
      { label: 'Pickup', value: cleanWindows(weekly) ? handoff.windowsText({ windows }) : 'Not said' }, { label: 'Who collects it', value: runner ? 'The buyer, or someone nearby they ask' : 'Only the buyer' }, { label: 'Up until', value: now.plus({ days: LIMITS.open_item_days }).toFormat('ccc, LLL d') },
    ],
    // The same form as in a listing's own sheet (goals.forSeller). `floor`: the lowest offer that isn't turned away.
    sums: { ask: sum(price), floor: sum(floor), least: gross ? { amount_cents: gross, line: offers.leastLine(gross, form.min_net_cents) } : null },
    facts: kept ? facts.rows({ item_facts: kept }).map(({ key, label, text }) => ({ key, label, text })) : [],
    others_see: `People it fits, with a verified home nearby, see it, its price${kept && Object.keys(kept.facts).length ? ', what you confirmed' : ''} and about how far it is. Nobody sees your name or address before a pickup is booked${free ? '' : ', or the least you’d take'}.`,
    runner_note: runner ? 'Someone nearby may collect it for the buyer as a favor, without pay. They read your address only while they’re on their way.' : null,
    ends: leaving?.ends || [], button: leaving ? 'Make it a private match' : 'Put it up privately',
    steps: problems.length ? [] : [
      { method: 'POST', path: '/api/dispatch/goods/items', body: create },
      { method: 'POST', path: '/api/dispatch/goods/{{response.dispatch.id}}/publish', body: { ...(floor ? { floor_cents: floor } : {}), ...(replaces ? { replaces } : {}) } },
      ...(leaving?.posts || []).map((id) => ({ method: 'DELETE', path: `/api/posts/${id}`, body: null })),
    ],
  };
}

// ─── What a change ends ────────────────────────────────────────────────────

const keyOf = (parts) => crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);
async function publicState(listing) {
  const [{ data: open, error }, threads, { data: posts, error: unread }, { data: trades, error: untraded }] = await Promise.all([
    supabaseAdmin.from('ListingOffer').select('id, status, expires_at').eq('listing_id', listing.id).in('status', [...offers.OPEN, 'accepted']).order('id').limit(500),
    require('../talk/store').ofListing(listing.id), supabaseAdmin.from('Post').select('id, media_urls, files:File(id)').eq('user_id', listing.user_id).eq('ref_listing_id', listing.id).eq('post_type', 'deal').is('archived_at', null).limit(5),
    supabaseAdmin.from('ListingTrade').select('id, target_listing_id').eq('status', 'proposed').or(`target_listing_id.eq.${listing.id},offered_listing_ids.cs.{${listing.id}}`).order('id').limit(100),
  ]);
  if (error || unread || untraded) throw new Error(`What is open on a listing couldn't be read: ${(error || unread || untraded).message}`);
  const waiting = (open || []).filter((offer) => offer.status !== 'accepted');
  return { waiting, accepted: (open || []).some((offer) => offer.status === 'accepted'), talks: threads.filter((thread) => ['open', 'agreed'].includes(thread.state)), posts: (posts || []).map((post) => ({ id: post.id, plain: !post.media_urls?.length && !post.files?.length })), trades: trades || [], rule: await dealStore.forListing(listing.user_id, listing.id) };
}
const publicKey = (listing, state) => keyOf(['listing', listing.id, listing.status, listing.facts_version, listing.title, listing.price, state.waiting.map((offer) => offer.id), state.trades.map((trade) => trade.id)]);
const isGood = (listing) => (!listing.layer || listing.layer === 'goods') && !listing.is_wanted && listing.listing_type !== 'wanted_request';

/** This person's listing. Somebody else's isn't told apart from one that never was. */
const ownListing = (user, listingId) => require('../listing').mine(user.id, listingId).catch((err) => { throw err.code === 'NOT_YOURS' ? new DealError(404, 'LISTING_NOT_FOUND', 'Listing not found') : err; });
/** From public to private: { ends, changes, problems, form, review_key }. Nothing is changed by looking. */
async function reviewPublic(user, listingId, at = new Date()) {
  const listing = await ownListing(user, listingId);
  const state = await publicState(listing);
  const problems = [];
  if (state.accepted || listing.status === 'pending_pickup') problems.push({ field: null, line: 'You said yes to an offer on it. Finish that sale or withdraw your acceptance first.', needs: 'sale' });
  else if (listing.status !== 'active') problems.push({ field: null, line: 'It isn’t for sale right now.', needs: null });
  if (!isGood(listing)) problems.push({ field: 'category', line: 'This kind of listing can’t be a private match.', needs: 'category' });
  const running = state.rule && !dealStore.isOver(state.rule);
  const live = state.waiting.filter((offer) => Date.parse(offer.expires_at) > at.getTime()).length;
  return {
    from: { type: 'listing', id: listing.id }, to: 'private', title: 'Make it a private match?', problems,
    ends: [
      ...(live ? [`${ends(live, 'offer')} ${live === 1 ? 'That person is' : 'Each person is'} told.`] : []), ...(state.trades.length ? [ends(state.trades.length, 'trade offer')] : []), ...(state.talks.length ? [ends(state.talks.length, 'discussion')] : []), ...(running ? ['What you asked Pantopus to do for it ends.'] : []),
      'Its public page closes, also for people who have the link.', ...(state.posts.length ? [`The ${state.posts.length === 1 ? 'post' : 'posts'} where you shared it ${state.posts.length === 1 ? 'is' : 'are'} deleted.`] : []),
    ],
    changes: [...(listing.handoff?.delivery ? ['A private match is collected: your delivery isn’t part of it.'] : []), 'Nobody sees your name or address before a pickup is booked.', 'You can only answer an offer with yes or no.'], stays: ['Your messages stay.'],
    form: {
      title: listing.title, description: listing.description || '', category: CATEGORIES.includes(listing.category) ? listing.category : null, condition: listing.condition, free: offers.isFree(listing), price_cents: offers.isFree(listing) ? null : Math.round(Number(listing.price || 0) * 100) || null,
      photos: (listing.media_urls || []).slice(0, LIMITS.photos).map((url) => ({ url })), item: facts.kindOf(listing) ? { kind: facts.kindOf(listing), facts: Object.fromEntries(facts.rows(listing).map((fact) => [fact.key, fact.value])) } : null, pickup_windows: listing.handoff?.pickup?.windows || [],
    },
    photos_note: 'Your photos are added again, so nobody finds the old listing by them.', button: 'Review it as a private match', review_key: publicKey(listing, state), posts: state.posts.filter((post) => !post.plain).map((post) => post.id),
  };
}

const privateKey = (row, waiting) => keyOf(['private', row.id, row.status, row.scope_packet.terms?.version, row.scope_packet.item_facts || null, waiting.map((invite) => invite.id).sort()]);
/** From private to public. What was confirmed for people it fits is proposed again, never taken along (06.6). */
async function reviewPrivate(user, dispatchId) {
  const row = await goodsItems.own(dispatchId, user.id).catch((err) => { if (err.code === 'NOT_FOUND') throw own.notFound(); throw err; });
  if (!MODES.includes(row.route_mode)) throw own.notFound();
  const [waiting, rule] = await Promise.all([goodsOffers.openOffers(row.id), dealStore.forPrivate(user.id, row.id)]);
  const specs = row.scope_packet.item_specs;
  const files = await goodsViews.filesFor(specs.photo_file_ids);
  const item = asItem(row);
  const problems = [];
  if (row.scope_packet.deal || row.accepted_fulfiller_id || PROMISED.includes(row.status)) problems.push({ field: null, line: 'You said yes to someone. Finish that pickup or call it off first.', needs: 'pickup' });
  else if (![...WAITING, 'drafting'].includes(row.status)) problems.push({ field: null, line: 'It isn’t up any more.', needs: null });
  const confirmed = facts.rows(item);
  return {
    from: ref(row.id), to: 'public', title: 'Make it a public listing?', problems,
    ends: [...(waiting.length ? [`${ends(waiting.length, 'offer')} ${waiting.length === 1 ? 'That person is' : 'Each person is'} told.`] : []), ...(rule && !dealStore.isOver(rule) ? ['What you asked Pantopus to do for it ends.'] : []), 'The private match comes down.'],
    changes: ['Anyone looking nearby can find it, with your name on it.', ...(confirmed.length ? ['What you confirmed isn’t public yet. Check each one again.'] : []), 'Your home’s address isn’t on it. Choose where it’s shown.'], stays: [],
    form: {
      title: specs.title, description: specs.description || '', category: specs.category, condition: specs.condition, isFree: row.route_mode === 'item_free', price: row.route_mode === 'item_free' ? null : (Number(row.scope_packet.terms?.ask_cents) || 0) / 100,
      photos: (specs.photo_file_ids || []).map((id) => files.get(people.key(id))).filter(Boolean).map(({ url }) => ({ url })), item: facts.kindOf(item) ? { kind: facts.kindOf(item), facts: {} } : null, suggested: Object.fromEntries(confirmed.map((fact) => [fact.key, fact.value])),
      handoff: { pickup: { windows: fromWeekly(row.scope_packet.terms?.pickup_windows) }, delivery: null, loading: null }, location: null,
    },
    photos_note: 'Your photos are added again, as public ones.', button: 'Review it as a public listing', review_key: privateKey(row, waiting), posts: [],
  };
}
/** POST /api/listings/audience/review */
async function review(user, { from, to }) {
  if (!(await audienceChangeOn(user))) throw OFF.audience();
  if ((from.type === 'listing') !== (to === 'private')) throw new DealError(400, 'AUDIENCE_SAME', from.type === 'listing' ? 'It’s a public listing already.' : 'It’s a private match already.');
  const { posts: _posts, ...said } = from.type === 'listing' ? await reviewPublic(user, from.id) : await reviewPrivate(user, from.id);
  return said;
}

// ─── The change itself ─────────────────────────────────────────────────────

const refused = (code, message, more = {}) => fail(409, code, message, more);
const again = () => refused('AUDIENCE_CHANGED', 'Something changed since you looked. Read what ends once more.');

/** The seller's instruction ends with what it was about. Left alone it would end by itself at its next look. */
async function endRule(rule) {
  if (rule && !dealStore.isOver(rule)) await dealStore.finish(rule, 'closed').catch((err) => logger.warn('private.rule_not_ended', { ruleId: rule.id, error: err.message }));
}
/** A public listing leaves: off sale and out of sight for everybody else, its place at its home given back, and what was open on it ended. */
async function closePublic(user, listing) {
  const listingOfferService = require('../../../marketplace/listingOfferService');
  // Off sale first: nobody can offer, or be said yes to, from here on. Discussions end with it (note_listing_for_deals).
  const taken = await listingOfferService.takeListingBack({ listingId: listing.id, sellerId: user.id, from: 'active', to: 'draft' });
  if (!taken) throw again();
  if (listing.home_id && listing.is_address_attached) {
    const { error } = await supabaseAdmin.rpc('release_inventory_slot', { p_home_id: listing.home_id, p_layer: listing.layer });
    if (error) logger.warn('private.slot_not_released', { listingId: listing.id, error: error.message });
  }
  await endOpen(user, listing);
}
/**
 * Ends what is still open on a listing that left: its offers and trade offers, each person told, the seller's instruction, and the post that shared
 * it. Read after it left, so an offer that came in the same moment is among them. Safe to repeat: a move that stopped here is finished by it.
 */
async function endOpen(user, listing) {
  const listingOfferService = require('../../../marketplace/listingOfferService');
  const { waiting, trades, posts, rule } = await publicState(listing);
  for (const offer of waiting) await listingOfferService.declineOffer({ offerId: offer.id, sellerId: user.id, gone: true }).catch((err) => { if (err.status !== 409) logger.warn('private.offer_not_ended', { offerId: offer.id, error: err.message }); });
  const tradeService = require('../../../marketplace/tradeService');
  for (const trade of trades) {
    await (trade.target_listing_id === listing.id ? tradeService.respondToTrade({ tradeId: trade.id, targetUserId: user.id, action: 'decline' }) : tradeService.cancelTrade({ tradeId: trade.id, userId: user.id }))
      .catch((err) => { if (!err.status) logger.warn('private.trade_not_ended', { tradeId: trade.id, error: err.message }); });
  }
  // One with pictures or attachments is deleted at its own address, which takes those along (`steps`).
  for (const post of posts.filter((one) => one.plain)) {
    const { error } = await supabaseAdmin.from('Post').delete().eq('id', post.id).eq('user_id', user.id);
    if (error) logger.warn('private.post_not_deleted', { postId: post.id, error: error.message });
  }
  await endRule(rule);
}

/**
 * Right before a private thing goes up (POST /api/dispatch/goods/:id/publish), once nothing else can refuse it: the public listing it takes the place
 * of is closed, if it is still what its seller reviewed. Safe to repeat: for a listing this thing closed already, only what is left is ended. Answers
 * the thing's row as it is then.
 */
async function beforeUp(user, row, replaces) {
  const from = row.scope_packet.moved_from?.listing_id || null;
  if (!replaces) {
    // Never both: a move that was begun has to be finished as one.
    if (from && await isPublic(from)) throw refused('STILL_PUBLIC', 'It’s still a public listing. Look at what changes first.');
    return row;
  }
  if (!(await privateOn(user))) throw OFF.private();
  const listing = await ownListing(user, replaces.listing_id).catch((err) => { throw err instanceof DealError ? fail(err.status, err.code, err.message) : err; });
  if (from === listing.id && listing.status === 'draft') {
    await endOpen(user, listing);
    return row;
  }
  // One that was begun is finished above, with this switch on or off.
  if (!(await audienceChangeOn(user))) throw OFF.audience();
  const { problems, review_key: key } = await reviewPublic(user, listing.id);
  if (problems.length) throw refused('AUDIENCE_BLOCKED', problems[0].line);
  if (key !== replaces.review_key) throw again();
  const noted = await goodsOffers.rewrite(row, (packet) => ({ ...packet, moved_from: { listing_id: listing.id, at: new Date().toISOString() } }));
  await closePublic(user, listing);
  logger.info('private.made_private', { listingId: listing.id, dispatchId: row.id });
  return noted;
}
async function isPublic(listingId) {
  const { data, error } = await supabaseAdmin.from('Listing').select('status').eq('id', listingId).maybeSingle();
  if (error) throw new Error(`Listing read failed: ${error.message}`);
  return Boolean(data) && data.status !== 'draft' && data.status !== 'archived';
}

/**
 * A private thing that is about to become a public listing (POST /api/listings with `replaces`): checked at once, ended only by `end()`, right before the
 * listing is written. `into(id)` notes which listing it became, for its owner alone; `undo()` lets them try again when it wasn't written.
 */
async function leavingPrivate(user, { id, review_key: given }) {
  if (!(await privateOn(user))) throw OFF.private();
  const { problems, review_key: key } = await reviewPrivate(user, id);
  let row = await dispatchStore.readDispatch(id);
  const moved = row.scope_packet.moved_to;
  if (moved?.listing_id) throw new DealError(409, 'ALREADY_PUBLIC', 'You made this a public listing already.', { listing_id: moved.listing_id });
  if (moved && Date.parse(moved.at) > Date.now() - MOVING_MS) throw new DealError(409, 'AUDIENCE_MOVING', 'This is being changed right now. Look again in a moment.');
  // One that was begun can always be finished; a new one only while changing is open.
  if (!moved && !(await audienceChangeOn(user))) throw OFF.audience();
  // Down already, by an attempt that stopped after it: there is nothing left to end.
  const down = row.status === 'cancelled' && Date.parse(row.updated_at) > Date.now() - DAY_MS;
  if (!down && problems.length) throw new DealError(409, 'AUDIENCE_BLOCKED', problems[0].line);
  if (!down && key !== given) throw new DealError(409, 'AUDIENCE_CHANGED', 'Something changed since you looked. Read what ends once more.');
  const note = async (value) => { row = await goodsOffers.rewrite((await dispatchStore.readDispatch(id)) || row, (packet) => ({ ...packet, moved_to: value })); };
  return {
    async end() {
      const mark = crypto.randomUUID();
      row = await goodsOffers.rewrite(row, (packet) => (packet.moved_to && (packet.moved_to.listing_id || Date.parse(packet.moved_to.at) > Date.now() - MOVING_MS) ? null : { ...packet, moved_to: { mark, at: new Date().toISOString() } }));
      // Two taps at once: the other one has it.
      if (row.scope_packet.moved_to?.mark !== mark) throw new DealError(409, 'AUDIENCE_MOVING', 'This is being changed right now. Look again in a moment.');
      try { await goodsItems.takeDown({ user, dispatchId: id }); } catch (err) { await note(undefined).catch(() => {}); throw err.statusCode ? new DealError(err.statusCode, err.code, err.message) : err; }
      await endRule(await dealStore.forPrivate(user.id, id).catch(() => null));
    },
    into: (listingId) => note({ listing_id: listingId, at: new Date().toISOString() }).then(() => logger.info('private.made_public', { listingId, dispatchId: id })).catch((err) => logger.warn('private.move_not_noted', { dispatchId: id, listingId, error: err.message })),
    undo: () => note(undefined).catch((err) => logger.warn('private.move_not_undone', { dispatchId: id, error: err.message })),
  };
}

/**
 * The private match a listing became, while it is up or under way, or null. Asked whenever a listing is put on sale again, whatever the switches
 * say: the two never stand side by side.
 */
async function twinOf(listing) {
  const { data, error } = await supabaseAdmin.from('Dispatch').select('id, status').eq('origin_user_id', listing.user_id).eq('dispatch_kind', 'item').eq('scope_packet->moved_from->>listing_id', listing.id).in('status', [...WAITING, ...PROMISED]).limit(1);
  if (error) throw new Error(`Private match of a listing couldn't be read: ${error.message}`);
  return data?.[0] || null;
}
/** For the owner of a listing that was made private: where it is now. {} for any other. */
async function movedOf(listing, user) {
  if (listing.status !== 'draft' || !user || listing.user_id !== user.id || !(await privateOn(user))) return {};
  const twin = await twinOf(listing);
  return twin ? { moved_to: { ref: ref(twin.id), line: 'This is a private match now.', link: link(twin.id) } } : {};
}

module.exports = { choices, neverPublic, preview, review, beforeUp, leavingPrivate, twinOf, movedOf, fromWeekly, toWeekly };
