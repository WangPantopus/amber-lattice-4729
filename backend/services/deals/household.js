'use strict';

/**
 * A search of the whole home (docs/product/deal-agent/11-household-search-contract.md): a buyer's goal that its owner shared with the people they live
 * with. Two kinds of rows, both `AgentRule` of kind `deal_home`: the owner's (`role: 'shares'`) and one of each person's who joined (`role: 'joined'`).
 *
 * Nobody at home learns of a search that wasn't shared, not even by a delay: everything here begins with the rows of what was shared, and nothing reads
 * another person's goals beside them. Who lives there is asked at every read and right before a notice goes out, for both people; the job
 * then takes away what ended, so that moving back in doesn't bring it back. Whoever joined sees what is looked for and what was found, never a limit,
 * an offer, a discussion or why one came first, and can change nothing.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { householdOccupancies, availableMailHome } = require('../../utils/homeMailAccess');
const { resolveHomeRole } = require('../../utils/homeAccessPolicy');
const { blockedUserIds } = require('../blockService');
const { applyMuteAndBlockFilters } = require('../marketplace/marketplaceService');
const { KINDS } = require('../../config/itemFacts');
const standing = require('../ai/rules');
const { isUuid } = require('../ai/assistantKit');
const store = require('./store');
const words = require('./words');
const places = require('./places');
const { DealError, householdOn, privateOn, OFF } = require('./switches');
const goals = require('./items/goals');
const facts = require('./items/facts');
const find = require('./items/find');
const privately = () => require('./items/private/find');
const accountOf = (userId) => require('./talk/talks').accountOf(userId);

const KIND = 'deal_home';
const NOTICE = 'deal_home_reserved';
const FIELDS = 'id, user_id, home_id, config, created_at, updated_at';
// They have a key, not a home there.
const OUTSIDERS = ['guest', 'service_provider', 'restricted_member'];
const NOTICE_MS = 24 * 60 * 60 * 1000;
const PAGE = 200;
const link = (shareId) => `pantopus://home-searches/${shareId}`;
const rules = () => supabaseAdmin.from('AgentRule');
const notFound = () => new DealError(404, 'HOME_SEARCH_NOT_FOUND', 'This isn’t here any more.');

// ─── Who, and what is still shared ─────────────────────────────────────────

/** Who lives at this home now, by id: the household's own rule (utils/homeMailAccess.js), and nobody while the home is frozen or disputed. Throws when unread. */
async function livingIn(homeId) {
  const [rows, { data: home, error }] = await Promise.all([householdOccupancies('home_id', homeId), supabaseAdmin.from('Home').select('id, home_status, security_state').eq('id', homeId).maybeSingle()]);
  if (error) throw new Error(`Home read failed: ${error.message}`);
  return new Set(availableMailHome(home) ? rows.filter((row) => !OUTSIDERS.includes(resolveHomeRole(row))).map((row) => String(row.user_id)) : []);
}

async function readRows(query) {
  const { data, error } = await query;
  if (error) throw new Error(`Home searches read failed: ${error.message}`);
  return data || [];
}
const ofKind = () => rules().select(FIELDS).eq('kind', KIND);
/** Everything that was shared at a home, the oldest first, or who joined one of them. */
const sharedAt = (homeId) => readRows(ofKind().eq('home_id', homeId).eq('config->>role', 'shares').order('created_at', { ascending: true }).limit(PAGE));
const joinedTo = (share) => readRows(ofKind().eq('home_id', share.home_id).eq('config->>share_id', share.id).limit(PAGE));
const ofPerson = (userId, role) => readRows(ofKind().eq('user_id', userId).eq('config->>role', role).order('created_at', { ascending: false }).limit(PAGE));
const shareOf = async (userId, dealId) => (await readRows(ofKind().eq('user_id', userId).eq('config->>role', 'shares').eq('config->>deal_id', dealId).limit(1)))[0] || null;
const shareById = async (id) => (isUuid(id) ? (await readRows(ofKind().eq('id', id).eq('config->>role', 'shares').limit(1)))[0] || null : null);

/** The goal behind what was shared, or null once that is over: its owner doesn't live there any more, looks near another home, or deleted it. */
async function goalOf(share, living) {
  if (!living.has(share.user_id)) return null;
  const [goal, home] = await Promise.all([store.find(share.user_id, share.config.deal_id), places.homeOf(share.user_id)]);
  return goal?.config.role === 'buyer' && !goal.config.repeat_id && home?.id === share.home_id ? goal : null;
}
/** The same for one person at home who isn't its owner: null for whoever doesn't live there, has a block with them, or is without the switch. */
async function goalFor(user, share, known = null) {
  if (!share || share.user_id === user.id) return null;
  const living = known || await livingIn(share.home_id);
  if (!living.has(user.id) || !(await householdOn(user)) || !(await householdOn(await accountOf(share.user_id))) || (await blockedUserIds(user.id)).has(share.user_id)) return null;
  return goalOf(share, living);
}

// ─── For whoever starts or owns a search ───────────────────────────────────

const LINES = {
  me: 'Nobody at home sees this search.',
  home: 'Whoever lives with you can see what you’re looking for and what fits, and hears when something is reserved. Never your limit, your card or a discussion.',
};
const optionsOf = (why) => [{ id: 'me', title: 'Just mine', line: LINES.me, offered: true, why: null }, { id: 'home', title: 'Our home’s', line: LINES.home, offered: !why, why }];
const REPEATS = 'A search that repeats is just yours.';
const vowel = /^[aeiou]/i;
/** "a standing desk", "an oak desk", "dining chairs" */
const named = (terms) => { const text = goals.kindText(terms); return /[^s]s$/i.test(text) ? text : `${vowel.test(text) ? 'an' : 'a'} ${text}`; };
/** Two searches for the same thing, as somebody at home would say it: the same kind, or the same words where no kind is known. */
const sameThing = (a, b) => (a.kind && b.kind ? a.kind === b.kind : goals.sameGoal(a, b));

/** The one at home that looks for the same already: { id, line, joined }, or null. Only among what was shared. */
async function existing(user, living, shares, wanted) {
  for (const share of shares) {
    const goal = await goalFor(user, share, living);
    if (!goal || !goal.enabled || store.isOver(goal) || !sameThing(goal.config, wanted)) continue;
    const joined = (await joinedTo(share)).some((one) => one.user_id === user.id);
    return { id: share.id, joined, line: `Your household already has an active search for ${named(goal.config)}.`, join: joined ? null : 'Join it', separate: 'Keep mine separate' };
  }
  return null;
}

/**
 * What the sheet of a buyer's search shows about the home, or null: without the switch, for somebody who doesn't live at the home they look near, and
 * for whoever lives there alone. `row`: the goal that is being changed. `shared`: what they chose in this sheet, if anything.
 */
async function forSheet(user, { home, terms, row = null, shared, repeats = false }) {
  if (!home || !(await householdOn(user))) return null;
  const living = await livingIn(home.id);
  if (!living.has(user.id)) return null;
  const shares = await sharedAt(home.id);
  const now = Boolean(row) && shares.some((one) => one.user_id === user.id && one.config.deal_id === row.id);
  if (living.size < 2 && !now) return null;
  const why = repeats || row?.config.repeat_id ? REPEATS : null;
  return { choice: !why && (shared ?? now) ? 'home' : 'me', options: optionsOf(why), existing: row ? null : await existing(user, living, shares, terms) };
}
/** What others see, for a search that is shared: the sheet's own sentence would no longer be true. */
const othersSee = (text) => `${LINES.home} ${text.replace(/^Nobody sees this search or your limit\./, 'Nobody else sees it.').replace(', your last offer before it’s made, or what else you look at.', ' or your last offer before it’s made.')}`;

/** Shares a goal with the people its owner lives with now. Answers whether it is shared. Safe to repeat. */
async function share(user, row) {
  const home = await places.homeOf(user.id);
  if (!home || row.config.role !== 'buyer' || row.config.repeat_id || store.isOver(row) || !(await householdOn(user))) return false;
  const living = await livingIn(home.id);
  if (!living.has(user.id) || living.size < 2) return false;
  const before = await shareOf(user.id, row.id);
  if (before?.home_id === home.id) return true;
  if (before) await takeBack(before);
  const { error } = await rules().insert({ user_id: user.id, home_id: home.id, kind: KIND, summary: 'Shares a search with the home', config: { role: 'shares', deal_id: row.id }, enabled: true });
  // The same tap from another device.
  if (error && error.code !== '23505') throw new Error(`Sharing not saved: ${error.message}`);
  logger.info('deals.shared_at_home', { ruleId: row.id });
  return true;
}
/** Over for everybody in the moment its row is gone; then what is left of it. */
async function takeBack(row) {
  await dropRow(row);
  for (const joined of await joinedTo(row)) await leaveRow(joined);
}
async function dropRow(row) {
  const { error } = await rules().delete().eq('id', row.id).eq('user_id', row.user_id).eq('kind', KIND);
  if (error) throw new Error(`Home search not ended: ${error.message}`);
}
/** One person's following ends, with every notice about it: what it told them was the home's. */
async function leaveRow(row) {
  await dropRow(row);
  await dropNotices(row);
}
async function dropNotices(row) {
  const { error } = await supabaseAdmin.from('Notification').delete().eq('user_id', row.user_id).eq('type', 'assistant_rule').eq('metadata->>rule_id', row.id);
  if (error) throw new Error(`Notices of a home search not taken away: ${error.message}`);
}

/** What was chosen in a sheet that is now confirmed (instructions.js). `choice`: true, false, or undefined for "as it is". Answers whether it is shared. */
async function settle(user, row, choice) {
  if (choice === true) return share(user, row);
  const now = await shareOf(user.id, row.id);
  if (choice === false && now) { await takeBack(now); return false; }
  return Boolean(now);
}

const REFUSED = (line) => new DealError(409, 'CANT_SHARE', line);
/** PUT /api/ai/deals/:id/home: its owner shares a running search, or takes that back. Taking it back always works, also while the switch is off. */
async function setShared(user, dealId, shared) {
  const row = await store.find(user.id, dealId);
  if (!row || row.config.role !== 'buyer') throw new DealError(404, 'DEAL_NOT_FOUND', 'This isn’t here any more.');
  if (!shared) {
    await settle(user, row, false);
    return { household: await forOwner(user, row) };
  }
  if (!(await householdOn(user))) throw OFF.household();
  if (row.config.repeat_id) throw REFUSED(REPEATS);
  if (store.isOver(row)) throw REFUSED('This search has ended.');
  if (!(await share(user, row))) throw REFUSED('Nobody else lives at this home on Pantopus.');
  return { household: await forOwner(user, row) };
}
/** For the owner's own page: { choice, options }, or null. */
async function forOwner(user, row) {
  if (row.config.role !== 'buyer') return null;
  const sheet = await forSheet(user, { home: await places.homeOf(user.id), terms: row.config, row });
  return sheet && { choice: sheet.choice, options: sheet.options };
}
/** The goals of this person that others at home can see now, by id: for their rows. */
async function sharedNow(user) {
  if (!(await householdOn(user))) return new Set();
  const mine = await ofPerson(user.id, 'shares');
  if (!mine.length) return new Set();
  const home = await places.homeOf(user.id);
  const living = home ? await livingIn(home.id) : new Set();
  return new Set(living.has(user.id) ? mine.filter((one) => one.home_id === home.id).map((one) => one.config.deal_id) : []);
}

// ─── For whoever joined ────────────────────────────────────────────────────

/** One that this person joined and may still see: { share, joined, goal }. Anything else doesn't exist. */
async function followed(user, shareId) {
  const share_ = await shareById(shareId);
  const joined = share_ && (await joinedTo(share_)).find((one) => one.user_id === user.id);
  const goal = joined && await goalFor(user, share_);
  if (!goal) throw notFound();
  return { share: share_, joined, goal };
}

/** POST /api/ai/home-searches/:id/join */
async function join(user, shareId, at = new Date()) {
  const share_ = await shareById(shareId);
  const goal = await goalFor(user, share_);
  if (!goal || store.isOver(goal)) throw notFound();
  // One of an earlier sharing of the same search is over.
  for (const old of (await ofPerson(user.id, 'joined')).filter((one) => one.config.deal_id === goal.id && one.config.share_id !== share_.id)) await leaveRow(old);
  const yes = goal.enabled ? agreedOn(await ownOffers(goal)) : null;
  const { error } = await rules().insert({ user_id: user.id, home_id: share_.home_id, kind: KIND, summary: 'Follows a search of the home', config: { role: 'joined', deal_id: goal.id, share_id: share_.id, ...(yes ? { told: keyOf(yes) } : {}) }, enabled: true });
  if (error && error.code !== '23505') throw new Error(`Joining not saved: ${error.message}`);
  // Taken back in the same moment: nothing of it stays.
  if (!(await shareById(share_.id))) {
    for (const mine of (await ofPerson(user.id, 'joined')).filter((one) => one.config.share_id === share_.id)) await leaveRow(mine);
    throw notFound();
  }
  return page(user, shareId, at);
}

/** DELETE /api/ai/home-searches/:id: they stop following. The search goes on, and joining again is possible. */
async function leave(user, shareId) {
  if (!isUuid(shareId)) throw notFound();
  for (const mine of (await ofPerson(user.id, 'joined')).filter((one) => one.config.share_id === shareId)) await leaveRow(mine);
}

const STATUS = { on: 'YOUR HOME IS LOOKING', reserved: 'RESERVED', paused: 'PAUSED', over: 'ENDED' };
const stateOf = (goal, paused) => (store.isOver(goal) ? 'over' : goal.enabled && !paused ? 'on' : 'paused');
const quietLine = (goal, state) => (state === 'paused' ? 'Paused for now.' : goal.paused_reason === 'fulfilled' ? 'One was found. This search is done.' : 'This search has ended.');
const RESERVED = 'One is reserved for your home. The search waits while that stands.';
const NOTE = 'Someone you live with started this search. They choose, and they pay.';
const controls = (shareId) => [
  { kind: 'home_leave', label: 'Stop following', style: 'destructive', id: shareId, link: null, on_row: false, confirm: { title: 'Stop following?', body: 'You won’t see this search or hear about it. It goes on for whoever started it.', yes: 'Stop following', no: 'Keep following' } },
];
/** What is looked for, and nothing that says how much, how far, by when or which first. */
const lookingFor = ({ kind, must, condition }) => [
  ...(kind ? [{ label: 'Kind', value: KINDS[kind].label }] : []),
  { label: 'Must have', value: must.length ? words.capital(must.map((one, i) => (i ? words.lower(facts.mustText(kind, one)) : facts.mustText(kind, one))).join(' · ')) : 'Nothing in particular' },
  ...(condition ? [{ label: 'Condition', value: `${words.capital(facts.CONDITIONS[condition])} or better` }] : []),
];
const priceOf = (listing) => (listing.is_free || !listing.price ? 'Free' : words.dollars(Math.round(Number(listing.price) * 100)));

/**
 * What was found, for one person at home: the things themselves with their own price, the cheapest first, so that no order says what the owner
 * prefers. One the owner made an offer on stays in it as before. A public one only if this person would see it in the Marketplace, a private one only
 * if Dispatch's own search finds it for them too; nothing says that there was another.
 */
async function foundFor(user, share_, goal, found) {
  const open = (offer) => ['pending', 'countered'].includes(offer.status);
  const listings = [...found.fits.map((item) => item.listing), ...found.mine.filter((offer) => open(offer) && offer.listing.status === 'active').map((offer) => offer.listing)];
  const hidden = found.private && !found.private.unread ? [...found.private.fits.map((item) => item.listing), ...found.private.mine.filter(open).map((offer) => privately().asItem(offer.item))] : [];
  const [seen, theirs] = await Promise.all([
    applyMuteAndBlockFilters(listings, user.id),
    hidden.length && await privateOn(user) ? privately().foundAlsoBy(user, share_.home_id, goal.config).catch((err) => { logger.warn('household.private_unread', { error: err.message }); return new Set(); }) : new Set(),
  ]);
  const shown = [
    ...seen.map((listing) => ({ listing, view: { ref: { type: 'listing', id: listing.id }, audience: 'public', audience_line: null, link: `pantopus://listings/${listing.id}` } })),
    ...hidden.filter((item) => theirs.has(item.id)).map((listing) => ({ listing, view: { ref: privately().ref(listing.id), audience: 'private', audience_line: 'Private match', link: privately().link(listing.id) } })),
  ];
  return shown.sort((a, b) => Number(a.listing.price) - Number(b.listing.price) || (a.listing.id < b.listing.id ? -1 : 1))
    .map(({ listing, view }) => ({ ...view, title: listing.title, price_line: priceOf(listing), condition: facts.conditionText(listing) }));
}

/** GET /api/ai/home-searches/:id */
async function page(user, shareId, at = new Date()) {
  const { share: share_, goal } = await followed(user, shareId);
  const state = stateOf(goal, await require('../ai/pauses').isPaused(goal.user_id));
  const found = state === 'on' ? await find.matchesFor(goal, { now: at.getTime(), strict: false }) : null;
  const reserved = Boolean(found) && Boolean(agreedOn(found) || await require('./items/board').keptBeside(goal, found));
  const list = found && !reserved ? await foundFor(user, share_, goal, found) : [];
  // Read again: it may have ended while this was put together.
  if (!(await goalFor(user, await shareById(shareId)))) throw notFound();
  return {
    id: share_.id, title: goals.buyerTitle(goal.config), state, status_line: STATUS[reserved ? 'reserved' : state], line: !found ? quietLine(goal, state) : reserved ? RESERVED : list.length ? `${words.numberWord(list.length)} ${words.plural(list.length, 'fits', 'fit')} so far.` : 'Nothing fits yet.',
    reserved, looking_for: lookingFor(goal.config), found: list, note: NOTE, controls: controls(share_.id),
  };
}

/** For Taken care of: one row for each search of the home this person joined, with nothing in it that has to be worked out. */
async function rowsOf(user) {
  if (!(await householdOn(user))) return [];
  const out = [];
  for (const joined of await ofPerson(user.id, 'joined')) {
    const share_ = await shareById(joined.config.share_id);
    const goal = await goalFor(user, share_);
    if (!goal) continue;
    const state = stateOf(goal, await require('../ai/pauses').isPaused(goal.user_id));
    out.push({
      id: `${KIND}:${share_.id}`, kind: KIND, title: goals.buyerTitle(goal.config), line: state !== 'on' ? quietLine(goal, state) : goal.config.agreed ? 'One is reserved for your home.' : 'Your home is looking for it.', state: state === 'over' ? 'off' : state, next_at: null, why: state === 'over' ? 'ended' : null,
      level: null, deal_id: null, revision: null, link: link(share_.id), detail: { sentence: 'A search of your home that you joined.', next: null, note: NOTE }, lately: [],
      controls: [{ kind: 'home_open', label: 'See what fits', style: 'plain', id: share_.id, link: link(share_.id), on_row: false, confirm: null }, ...controls(share_.id)],
    });
  }
  return out;
}

// ─── "Reserved" ────────────────────────────────────────────────────────────

/** What a goal agreed on: the public offer's id, or the private thing's, which stays the same while the private switch is off. */
const agreedOn = (found) => { const yes = [...found.mine, ...(found.private?.mine || [])].find((offer) => find.AGREED.includes(offer.status)); return yes ? yes.ref?.id || yes.id : null; };
/** This goal's own offers, public and private, without looking for anything new. */
async function ownOffers(goal) {
  const [mine, hidden] = await Promise.all([find.offersOf(goal, goal.config), privately().mineOf(goal)]);
  return { mine, private: { mine: hidden } };
}
/** Which agreement a notice was about: never the offer's own id, which isn't theirs to have. */
const keyOf = (offerId) => crypto.createHash('sha256').update(`home:${offerId}`).digest('hex').slice(0, 16);

/** Whoever joined hears once that something is reserved: never what, for how much or from whom. `offerId`: the agreement, public or private. */
async function tellReserved(goal, offerId) {
  const share_ = await shareOf(goal.user_id, goal.id);
  if (!share_ || !offerId) return 0;
  const key = keyOf(offerId);
  let count = 0;
  for (const joined of (await joinedTo(share_)).filter((one) => one.config.told !== key)) {
    const user = await accountOf(joined.user_id);
    if (!user || !(await goalFor(user, share_))) continue;
    // Noted before it is said: a stop in between costs one notice, never a second one.
    const { data: noted, error } = await rules().update({ config: { ...joined.config, told: key }, updated_at: new Date().toISOString() }).eq('id', joined.id).eq('updated_at', joined.updated_at).select('id');
    if (error) throw new Error(`Home search not noted: ${error.message}`);
    if (!noted?.length) continue;
    await standing.notify(joined.user_id, {
      title: `Reserved for your home: ${goals.kindText(goal.config)}`, body: 'The search you joined found one. There’s nothing for you to do.', link: link(share_.id), key: `${KIND}:${joined.id}:${key}`, ruleId: joined.id, kind: NOTICE, expiresAt: Date.now() + NOTICE_MS,
    });
    // It ended while this was sent.
    if (!(await stillFollowed(joined.id))) await dropNotices(joined);
    count += 1;
  }
  return count;
}
/** Whether somebody still follows a search they may see. */
async function stillFollowed(joinedId) {
  const [joined] = isUuid(joinedId) ? await readRows(ofKind().eq('id', joinedId).limit(1)) : [];
  const [share_, user] = joined ? await Promise.all([shareById(joined.config.share_id), accountOf(joined.user_id)]) : [];
  return share_ && user && await goalFor(user, share_) ? { joined, share: share_ } : null;
}
/** Before a notice that waited for quiet hours goes out (ai/nudges/engine.js): whether they still follow it, and the same thing is still reserved. */
async function stillTrue(joinedId) {
  const still = await stillFollowed(joinedId);
  if (!still) return false;
  const goal = await store.find(still.share.user_id, still.share.config.deal_id);
  const yes = goal && agreedOn(await ownOffers(goal));
  return Boolean(yes) && keyOf(yes) === still.joined.config.told;
}
/** Right after a seller's or an owner's yes, for whoever it was said to: the home needn't wait for the job. Never throws. */
async function heardYes(buyerId) {
  try {
    for (const share_ of await ofPerson(buyerId, 'shares')) {
      const goal = await store.find(buyerId, share_.config.deal_id);
      if (goal?.enabled && !store.isOver(goal)) await tellReserved(goal, agreedOn(await ownOffers(goal)));
    }
  } catch (err) {
    logger.warn('household.not_told', { error: err.message });
  }
}

// ─── The job ───────────────────────────────────────────────────────────────

/**
 * Takes away what ended: who moved out, what was deleted, and a search that is over for a month. Everything was hidden from that moment on already; this
 * makes it final. A home that can't be read ends nothing.
 */
async function sweep() {
  const homes = new Map();
  let ended = 0;
  for (let after = null; ;) {
    let query = ofKind().order('id').limit(PAGE);
    if (after) query = query.gt('id', after);
    const rows = await readRows(query);
    for (const row of rows) {
      try {
        if (!homes.has(row.home_id)) homes.set(row.home_id, await livingIn(row.home_id));
        const living = homes.get(row.home_id);
        const joined = row.config.role === 'joined';
        const share_ = joined ? await shareById(row.config.share_id) : row;
        const goal = share_ && living.has(row.user_id) ? await goalOf(share_, living) : null;
        if (goal && !(store.isOver(goal) && Math.max(Date.parse(goal.updated_at), Date.parse(goal.ends_at)) < Date.now() - store.KEEP_MS)) continue;
        await (joined ? leaveRow(row) : takeBack(row));
        ended += 1;
      } catch (err) {
        logger.warn('household.not_swept', { id: row.id, error: err.message });
      }
    }
    if (rows.length < PAGE) break;
    after = rows[rows.length - 1].id;
  }
  if (ended) logger.info('household.swept', { ended });
  return ended;
}

module.exports = { KIND, NOTICE, forSheet, forOwner, othersSee, settle, setShared, sharedNow, join, leave, page, rowsOf, tellReserved, agreedOn, stillTrue, heardYes, sweep, livingIn };
