'use strict';

/**
 * The private things that fit a buyer's goal (docs/product/deal-agent/08-private-matches-contract.md, section 3). They stay in Dispatch: this file only reads
 * them, as the person, through Dispatch's own checks (services/dispatch/goods/wants.js seenNear: an adult with a verified home, the modes open
 * to them, coarse distances, no blocks), and only for a goal that names a thing, so it never becomes a board to look through. Nothing is
 * copied to the Marketplace, and the owner never learns that somebody looked. An offer is made with Dispatch's own form.
 */

const supabaseAdmin = require('../../../../config/supabaseAdmin');
const logger = require('../../../../utils/logger');
const { kindMeant } = require('../../../../config/itemFacts');
const people = require('../../../dispatch/goods/people');
const matching = require('../../../dispatch/goods/matching');
const slots = require('../../../dispatch/goods/slots');
const scope = require('../../../dispatch/goods/scope');
const goodsViews = require('../../../dispatch/goods/views');
const store = require('../../../dispatch/store');
const { LIMITS, pickupDays } = require('../../../dispatch/goods/policy');
const words = require('../../words');
const badges = require('../../badge');
const cards = require('../../card');
const result = require('../result');
const facts = require('../facts');
const offers = require('../offers');
const { privateOn, privateOnOrThrow } = require('../../switches');

const MODES = ['item_sale', 'item_free'];
const MOST_MILES = LIMITS.watch_radius_miles.max;
const SHOWN = 12;
const UNDER_WAY = ['scheduled', 'changed', 'in_motion', 'reported_done', 'needs_attention'];
const DONE = ['confirmed', 'recorded'];
const link = (id) => `pantopus://dispatch/${id}`;
const ref = (id) => ({ type: 'private', id });
const wants = () => require('../../../dispatch/goods/wants');
const asks = () => require('./asks');
const isIn = (item, statuses) => statuses.includes(item.status);

/** A private thing in the shape the rules for items read. Only in memory: it is never written anywhere. */
function asItem(row) {
  const { item_specs: specs = {}, terms = {}, item_facts: said = null } = row.scope_packet || {};
  return {
    id: row.id, private: true, title: specs.title || '', description: specs.description || '', category: specs.category || null, condition: specs.condition || null, price: (Number(terms.ask_cents) || 0) / 100,
    is_free: row.route_mode === 'item_free', item_facts: said, created_at: row.created_at,
  };
}

// ─── Who may look ──────────────────────────────────────────────────────────

/** Where this person looks at private things from, or why they can't: { home, why }. `homeId`: the home their goal is measured from. */
async function standing(userId, homeId = null) {
  try { await people.assertAdult(userId); } catch (err) { if (['ADULTS_ONLY', 'ADULT_CONFIRM_NEEDED'].includes(err.code)) return { home: null, why: 'age' }; throw err; }
  for (const id of homeId ? [homeId, null] : [null]) {
    try { return { home: await people.homeOf(userId, id), why: null }; } catch (err) { if (err.code !== 'VERIFIED_HOME_REQUIRED') throw err; }
  }
  return { home: null, why: 'home' };
}
/** What the sheet and the page say about it, or null. */
const lineFor = ({ home, why }, miles) => (home ? `This includes private matches near your home. Their owners never learn that you’re looking.${miles > MOST_MILES ? ` They come from within ${MOST_MILES} miles.` : ''}`
  : why === 'home' ? 'Verify your home to include private matches too.' : null);
async function lineOf(user, homeId, miles) {
  return await privateOn(user) ? lineFor(await standing(user.id, homeId), miles) : null;
}

// ─── What fits ─────────────────────────────────────────────────────────────

/** What a goal asks of a private thing's words, price and distance, or null when it names no thing. */
function askedBy(terms) {
  const { named } = matching.splitWant(terms.query);
  if (!named.length && !terms.kind) return null;
  // With words, every one of them; without, the kind alone (below) says what it is.
  return { query: named.join(' '), category: named.length ? null : terms.category, modes: MODES, max_price_cents: terms.limit_cents ?? null, radius_miles: Math.min(terms.radius_miles, MOST_MILES) };
}
/**
 * Whether it is the kind of thing they look for: 'yes', 'no', or 'unsaid' when every word of theirs is in it, but neither its owner nor its title
 * says what it is ("IKEA desk, white"). With no words to go by, unsaid is no.
 */
function kindFits(item, terms) {
  if (!terms.kind) return 'yes';
  const kind = facts.kindOf(item) || kindMeant(item.title, item.category);
  if (kind) return kind === terms.kind ? 'yes' : 'no';
  return matching.splitWant(terms.query).named.length ? 'unsaid' : 'no';
}
/** Whether a private thing answers the goal at all, before its hours, its condition and what they must have. */
const answers = (item, miles, asked, terms) => kindFits(asItem(item), terms) !== 'no' && matching.fits(asked, { mode: item.route_mode, specs: item.scope_packet.item_specs, terms: item.scope_packet.terms }, miles);

/** One private thing against the goal, as find.judge does for a listing. `mustsOf`: the same reading of what is confirmed; `heard`: what its owner told only this person. */
function judge({ item: row, miles, place }, terms, { mustsOf, heard, now }) {
  const listing = asItem(row);
  const total = Number(row.scope_packet.terms?.ask_cents) || 0;
  const base = { private: true, listing, row, zone: place.zone, distance: matching.distanceShown(miles).distance_text, price: total, total, delivery: 0, way: 'pickup' };
  if (!facts.conditionReaches(listing, terms.condition)) return { ...base, fit: 'no', why: 'condition' };
  const said = mustsOf(listing, terms, heard);
  if (said.some((one) => one.answer === 'no')) return { ...base, fit: 'no', why: 'fact' };
  // It is collected at one of its owner's own times, whole: nobody brings it.
  if (terms.handoff === 'delivery') return { ...base, fit: 'no', why: 'pickup_only' };
  const by = terms.by ? Date.parse(terms.by) : Infinity;
  const slot = slots.slotsFor(row.scope_packet.terms?.pickup_windows || [], place.zone, { now, days: pickupDays(row.route_mode) }).find((one) => Date.parse(one.end_at) <= by);
  const unsaid = said.filter((one) => one.answer === 'unsaid');
  const open = unsaid.map((one) => one.must.key);
  const full = { ...base, said, open, slot: slot ? { start: Date.parse(slot.start_at), end: Date.parse(slot.end_at) } : null };
  // What having it today is worth to them (find.js): only for the order of their own list.
  const { isToday, worthOf } = require('../find');
  full.today = isToday(full.slot, place.zone, now);
  full.worth = worthOf(full, terms);
  if (!slot) return { ...full, fit: 'no', why: 'late' };
  // Nobody can be asked what it is before its owner chose a kind: they look for themselves.
  if (kindFits(listing, terms) === 'unsaid') return { ...full, fit: 'ask', why: 'kind', asked: false };
  return open.length ? { ...full, fit: 'ask', why: 'facts', asked: unsaid.every((one) => one.asked) } : { ...full, fit: 'yes', why: null };
}

/**
 * Everything private about a goal: { fits, ask, outside, mine, line }, or null while it isn't on for this person. `mine`: their own offers on
 * such things since the goal began. Throws when anything can't be read, a block included: nothing is shown on a guess.
 */
async function matchesFor(row, { now, home, mustsOf, strict = true, others = false }) {
  const account = await require('../../talk/talks').accountOf(row.user_id);
  if (!account || !(await (strict ? privateOnOrThrow : privateOn)(account))) return null;
  const terms = row.config;
  const invites = await invitesOf(row.user_id);
  const own = mineAmong(invites, row);
  const here = await standing(row.user_id, home?.id || null);
  const none = { fits: [], ask: [], outside: [], mine: own, line: lineFor(here, terms.radius_miles) };
  const asked = here.home?.point && askedBy(terms);
  if (!asked) return none;
  const near = await wants().seenNear(account, {
    home: here.home, modes: MODES, miles: asked.radius_miles,
    fits: (item, miles) => answers(item, miles, asked, terms),
  });
  // Whatever they have an offer on stands with their offers, also one from before the goal.
  const offered = new Set(others ? [] : invites.map((one) => one.item.id));
  const judged = near.filter(({ item }) => !offered.has(item.id)).sort((a, b) => a.miles - b.miles || Date.parse(b.item.created_at) - Date.parse(a.item.created_at)).map((one) => judge(one, terms, { mustsOf, heard: others ? undefined : asks().heardBy(one.item, row.user_id), now }));
  const of = (fit) => judged.filter((one) => one.fit === fit);
  // The nearest first, and no more than a private search shows.
  const fits = of('yes').slice(0, SHOWN);
  return { ...none, compared: judged.map((one) => one.listing.id), fits, ask: of('ask').slice(0, SHOWN - fits.length), outside: of('no') };
}

/**
 * What a goal would do with one private thing that was just put up: 'yes' (it tells), 'ask' (it only shows it), or 'no'. For a heads-up that was
 * given to it, which goes on speaking for what the goal wouldn't tell (watches.js). `miles`: between the two homes' cells.
 */
function fitOf(rule, item, { miles, place, now = Date.now() }) {
  const asked = askedBy(rule.config);
  if (!asked || !MODES.includes(item.route_mode) || !answers(item, miles, asked, rule.config)) return 'no';
  return judge({ item, miles, place }, rule.config, { mustsOf: require('../find').mustsOf, heard: asks().heardBy(item, rule.user_id), now }).fit;
}

// ─── What they agreed on ───────────────────────────────────────────────────

/** An offer in the words the goal knows: waiting, agreed on (their payment may still be missing), or theirs. Null for one that is over. */
function stateOf(item, invite) {
  if (invite.status === 'accepted') return isIn(item, DONE) ? 'completed' : isIn(item, UNDER_WAY) || item.status === 'offers_ready' ? 'accepted' : null;
  if (invite.status !== 'quoted' || Date.parse(invite.expires_at) <= Date.now()) return null;
  return item.scope_packet?.deal?.invite_id === invite.id ? 'accepted' : 'pending';
}
async function invitesOf(userId) {
  const { data, error } = await supabaseAdmin.from('DispatchInvite').select('*, item:dispatch_id!inner(*)').eq('candidate_id', userId).eq('candidate_type', 'person').in('status', ['quoted', 'accepted'])
    .eq('item.dispatch_kind', 'item').in('item.route_mode', MODES).order('sent_at', { ascending: false }).limit(100);
  if (error) throw new Error(`Own private offers read failed: ${error.message}`);
  return (data || []).map(({ item, ...invite }) => ({ invite, item, status: stateOf(item, invite) })).filter((one) => one.status && scope.isOffer(one.item));
}
const answersGoal = (item, terms) => {
  const asked = askedBy(terms);
  return Boolean(asked) && kindFits(asItem(item), terms) !== 'no' && matching.wordsFit(asked, item.scope_packet.item_specs);
};
/** The private offers a goal is about. One they had agreed on before the goal began (`config.before`) isn't what it looks for. */
function mineAmong(invites, row) {
  const before = new Set(row.config.before || []);
  const began = Date.parse(row.created_at);
  return invites.filter(({ item, invite, status }) => answersGoal(item, row.config) && !before.has(item.id)
    && (Date.parse(invite.responded_at || invite.sent_at) >= began || (row.config.before && status !== 'pending')))
    .map(({ item, invite, status }) => ({ id: invite.id, ref: ref(item.id), status, item, invite }));
}
/** The same for one goal, without looking for anything new. */
const mineOf = async (row) => mineAmong(await invitesOf(row.user_id), row);
/**
 * Which private things that answer these terms somebody finds by themself, from the home the search is about: Dispatch's own search as them, with
 * their own standing, blocks and age. A Set of ids. For the others at home (services/deals/household.js), who are told of nothing else.
 */
async function foundAlsoBy(user, homeId, terms) {
  const { home } = await standing(user.id, homeId);
  const asked = home?.point && String(home.id) === String(homeId) && askedBy(terms);
  if (!asked) return new Set();
  const near = await wants().seenNear(user, { home, modes: MODES, miles: asked.radius_miles, fits: (item, miles) => answers(item, miles, asked, terms) });
  return new Set(near.map(({ item }) => item.id));
}
/** What stood before a goal begins: the ids of every private thing this person had agreed on, whatever it is: a goal may be changed later. */
async function agreedBefore(user) {
  if (!(await privateOn(user))) return null;
  return (await invitesOf(user.id)).filter((one) => one.status !== 'pending').map((one) => one.item.id);
}
/**
 * Where a private agreement a goal rests on stands: 'accepted', 'completed' or null. Also read while the switch is off: what somebody agreed on
 * goes on, and a second one shouldn't be looked for beside it. A goal that was changed to something else since doesn't rest on it.
 */
async function agreement(row) {
  const id = row.config.agreed_in;
  const [item, invite] = await Promise.all([store.readDispatch(id), store.inviteFor(id, row.user_id)]);
  const status = item && invite && answersGoal(item, row.config) ? stateOf(item, invite) : null;
  return status === 'pending' ? null : status;
}

/**
 * What this person agreed on privately about such a thing in a span of time: [{ cents }]. For the limits of a repeating search (learn/repeats.js),
 * also while the switch is off: it was bought all the same. What was called off or given back isn't there.
 */
async function tookBetween(userId, config, from, to) {
  // By the moment they agreed, not by when it was collected; while it waits for the payment, by what happened last.
  const at = ({ item, invite }) => Date.parse((invite.status === 'accepted' && invite.responded_at) || item.updated_at);
  return (await invitesOf(userId)).filter((one) => one.status !== 'pending' && answersGoal(one.item, config) && at(one) >= from && at(one) < to).map(({ invite }) => ({ cents: Number(invite.quote_cents) || 0 }));
}

/** Private things that are promised between two people: what this person promised, and what is kept for them: [{ title, link, sold }]. */
async function promised(user) {
  if (!(await privateOn(user))) return [];
  const { data, error } = await supabaseAdmin.from('Dispatch').select('id, route_mode, scope_packet, status').eq('origin_user_id', user.id).eq('dispatch_kind', 'item').in('route_mode', MODES).in('status', UNDER_WAY).limit(20);
  if (error) throw new Error(`Promised private things read failed: ${error.message}`);
  const mine = (await invitesOf(user.id)).filter((one) => one.status === 'accepted');
  return [...(data || []).map((row) => ({ title: row.scope_packet?.item_specs?.title || 'something of yours', link: link(row.id), sold: true })), ...mine.map(({ item }) => ({ title: item.scope_packet.item_specs.title, link: link(item.id), sold: false }))];
}

// ─── In words ──────────────────────────────────────────────────────────────

const packetOf = (item) => ({ total_cents: item.total, item_cents: item.total, delivery_cents: 0, handoff: 'pickup', window: item.slot && { start: new Date(item.slot.start).toISOString(), end: new Date(item.slot.end).toISOString(), zone: item.zone }, loading: null });
const freeOr = (cents) => (cents ? words.dollars(cents) : 'Free');
const rowsOf = (packet, now) => [{ label: 'Payment total', value: freeOr(packet.total_cents), strong: true }, ...(packet.window ? [{ label: 'Pickup', value: offers.whenText(packet, now) }] : [])];

/** The pictures of these things: Map(id → [{ id, url }]). */
async function picturesOf(items) {
  const files = await goodsViews.filesFor(items.flatMap((item) => (item.row.scope_packet.item_specs.photo_file_ids || []).slice(0, 3)));
  return new Map(items.map((item) => [item.row.id, (item.row.scope_packet.item_specs.photo_file_ids || []).slice(0, 3).map((id) => files.get(people.key(id))).filter(Boolean)]));
}

/** A private match, with the same fields as a public one (find.matchView). Never who offers it, or where beyond about how far. */
function matchView(item, terms, now, { photos = [] } = {}) {
  const { listing, row } = item;
  const packet = packetOf(item);
  const local = now.setZone(item.zone);
  const at = item.slot && [words.at(item.slot.start, item.zone), words.at(item.slot.end, item.zone)];
  const open = (item.open || []).map((key) => facts.factOf(terms.kind, key)).filter(Boolean);
  // Only a thing whose owner chose a kind has a list to ask from.
  const listed = facts.kindOf(listing) === terms.kind;
  return {
    card: cards.ofThing(listing, { cents: item.total, handoff: 'pickup', from: at?.[0], to: at?.[1], now: local, photo: photos[0]?.url, complete: item.fit === 'yes' ? cards.completeOf(item.said, terms.kind, 'owner') : null }),
    ref: ref(row.id), audience: 'private', audience_line: 'Private match', listing_id: null, title: listing.title, photos, asking: result.askingOf(listing), below_asking: null, fit: item.fit, headline: offers.buyerTitle(packet, local), total_cents: item.total, rows: rowsOf(packet, local), condition: facts.conditionText(listing),
    when_line: at ? `Pickup ${offers.dayIn(at[0], local)} ${words.fromTo(at[0], at[1])}` : null, place_line: item.distance, owner_line: 'From someone with a verified home',
    has: (item.said || []).filter((one) => one.answer === 'yes').map(({ must, own }) => ({ key: must.key, line: `${facts.mustText(terms.kind, must)}, ${own ? 'the owner told you' : 'confirmed by the owner'}` })), missing: listed ? open.map((fact) => ({ key: fact.key, question: fact.question })) : [], asked: Boolean(item.asked),
    why: item.fit !== 'ask' ? null : item.why === 'kind' ? 'The owner hasn’t said what kind of thing it is. Look at it first.' : item.asked ? 'Waiting for the owner to answer.' : `It doesn’t say: ${open.map((fact) => words.lower(fact.type === 'yes_no' ? fact.want.label : fact.label)).join(', ')}.`,
    // The offer is made on the thing's own page, at one of its owner's times.
    terms: null, offer: item.fit === 'yes' ? { amount_cents: item.total, window: { start_at: packet.window.start, end_at: packet.window.end } } : null, link: link(row.id),
  };
}
/** The one to look at first, when it is a private one (03B). */
function proposalView(best, terms, now, { why = [], photos = [] } = {}) {
  const view = matchView(best, terms, now, { photos });
  const met = best.said.map(({ must }) => words.lower(facts.mustText(terms.kind, must)));
  const needs = [met.length ? `${words.capital(words.listed(met))}, confirmed by the owner.` : null, `${view.when_line}.`].filter(Boolean).join(' ');
  const chosen = ['A private match: only people it fits can see it.', ...why].filter(Boolean).join(' ');
  return {
    card: { ...view.card, why: `${needs} ${chosen}` },
    kind: 'match', badge: badges.badge('approval'), photos, asking: view.asking, below_asking: null, ref: view.ref, audience: 'private', audience_line: view.audience_line, listing_id: null, title: view.headline, name: best.listing.title, needs_title: 'Matches your requirements',
    needs_line: needs, rows: view.rows.filter((row) => row.label !== 'Pickup'),
    why_title: 'Why this one', why: chosen, note: `${best.total ? 'This is the owner’s own price. ' : ''}Nothing is sent until you send it. The address opens once a pickup is booked.`,
    button: best.total > 0 ? `Review ${words.dollars(best.total)} offer` : 'Review offer', terms: null, offer: view.offer, talk: null, link: view.link,
  };
}
/** One of their own private offers, in the goal's list. */
function offerView({ id, ref: about, status, item, invite }, now) {
  const window = invite.proposed_window;
  const zone = item.scope_packet?.tz || now.zoneName;
  const packet = { total_cents: Number(invite.quote_cents) || 0, delivery_cents: 0, handoff: 'pickup', window: window?.start_at ? { start: window.start_at, end: window.end_at, zone } : null };
  const payBy = status === 'accepted' && invite.status === 'quoted' ? item.scope_packet.deal.pay_by : null;
  return { id, ref: about, audience: 'private', audience_line: 'Private match', listing_id: null, title: item.scope_packet.item_specs.title, status, badge: badges.forPrivate(invite.status === 'accepted' ? 'taken' : status === 'accepted' ? 'promised' : status === 'pending' ? 'waiting' : 'over', { owner: false, status: item.status, free: !packet.total_cents }), line: offers.buyerTitle(packet, now), note: payBy ? `Pay by ${words.shortWhen(words.at(payBy, now.zoneName), now)} to book the pickup.` : null, link: link(item.id) };
}

/** Which of these private things this person was told of already by a heads-up of their own: a Set of ids. */
async function toldByWatch(userId, ids) {
  if (!ids.length) return new Set();
  const { data, error } = await supabaseAdmin.from('Notification').select('metadata').eq('user_id', userId).eq('type', 'dispatch_item_match').in('metadata->>dispatch_id', ids).limit(200);
  if (error) { logger.warn('deals.heads_up_unread', { error: error.message }); return new Set(); }
  return new Set((data || []).map((row) => row.metadata.dispatch_id));
}

module.exports = { MODES, MOST_MILES, asItem, standing, lineOf, matchesFor, agreedBefore, agreement, promised, mineOf, foundAlsoBy, tookBetween, fitOf, picturesOf, matchView, proposalView, offerView, toldByWatch, link, ref };
