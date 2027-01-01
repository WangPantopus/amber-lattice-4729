'use strict';

/**
 * A search of the whole home (docs/product/deal-agent/11-household-search-contract.md): a buyer's goal that its owner shared with the people they live
 * with. Two kinds of rows, both `AgentRule` of kind `deal_home`: the owner's (`role: 'shares'`) and one of each person's who joined (`role: 'joined'`).
 *
 * Nobody at home learns of a search that wasn't shared, not even by a delay: everything here begins with the rows of what was shared, and nothing reads
 * another person's goals beside them. Who lives there is asked at every read and right before a notice goes out, for both people. A search that is
 * over, for whatever reason, reads "This search has ended" to whoever joined, and nothing more; the job makes that final, so that moving back
 * in or sharing again doesn't bring it back. Whoever joined sees whose it is, what is looked for and what was found with its asking price, never a
 * limit, an agreed price, an offer, a discussion or why one came first, and can change nothing. Its owner sees who joined.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { householdOccupancies, availableMailHome } = require('../../utils/homeMailAccess');
const { resolveHomeRole } = require('../../utils/homeAccessPolicy');
const { localDisplayNames } = require('../../utils/identityProfiles');
const { blockedUserIds } = require('../blockService');
const { applyMuteAndBlockFilters, getMuteAndBlockFilters } = require('../marketplace/marketplaceService');
const { KINDS } = require('../../config/itemFacts');
const standing = require('../ai/rules');
const { isUuid, firstNameOf } = require('../ai/assistantKit');
const store = require('./store');
const words = require('./words');
const places = require('./places');
const { DealError, householdOn, privateOn, OFF } = require('./switches');
const goals = require('./items/goals');
const facts = require('./items/facts');
const offers = require('./items/offers');
const find = require('./items/find');
const privately = () => require('./items/private/find');
const accountOf = (userId) => require('./talk/talks').accountOf(userId);

const KIND = 'deal_home';
const NOTICE = 'deal_home_reserved';
const FIELDS = 'id, user_id, home_id, config, created_at, updated_at';
// They have a key, not a home there.
const OUTSIDERS = ['guest', 'service_provider', 'restricted_member'];
const ON_HOLD = ['frozen', 'frozen_silent', 'disputed'];
const NOTICE_MS = 24 * 60 * 60 * 1000;
const PAGE = 200;
const link = (shareId) => `pantopus://home-searches/${shareId}`;
const rules = () => supabaseAdmin.from('AgentRule');
const notFound = () => new DealError(404, 'HOME_SEARCH_NOT_FOUND', 'This isn’t here any more.');

// ─── Who, and what is still shared ─────────────────────────────────────────

/**
 * Who lives at this home now: { living, onHold }, by id and by the household's own rule (utils/homeMailAccess.js), without whoever only manages it.
 * Nobody while the home is frozen or disputed (`onHold`): then nothing is shown, and nothing ends for good. Throws when unread.
 */
async function homeNow(homeId) {
  const [rows, { data: home, error }] = await Promise.all([householdOccupancies('home_id', homeId), supabaseAdmin.from('Home').select('id, home_status, security_state').eq('id', homeId).maybeSingle()]);
  if (error) throw new Error(`Home read failed: ${error.message}`);
  const theirs = rows.filter((row) => !OUTSIDERS.includes(resolveHomeRole(row)) && row.role !== 'property_manager');
  return { living: new Set(availableMailHome(home) ? theirs.map((row) => String(row.user_id)) : []), onHold: ON_HOLD.includes(home?.security_state) };
}
const livingIn = async (homeId) => (await homeNow(homeId)).living;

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
/** First names, as a household shows them: Map(id → name). */
async function namesOf(ids) {
  const names = await localDisplayNames(ids.map(String));
  return new Map(ids.map((id) => [String(id), firstNameOf({ name: names.get(String(id)) }) || 'Someone']));
}
const nameOf = async (id) => (await namesOf([id])).get(String(id));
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
  if (!living.has(user.id) || !(await householdOn(user)) || !(await householdOn(await accountOf(share.user_id))) || (await blocked(user.id, share.user_id))) return null;
  return goalOf(share, living);
}
/** Either kind of block, in either direction, as the Marketplace counts them. Throws when unread. */
async function blocked(a, b) {
  const [people, filters] = await Promise.all([blockedUserIds(a), getMuteAndBlockFilters(a)]);
  return people.has(b) || filters.blockedUserIds.has(b);
}

// ─── For whoever starts or owns a search ───────────────────────────────────

const LINES = {
  me: 'Nobody at home sees this search.',
  home: 'People who live at your home will see this search and that it’s yours. They don’t see your limits, your card or your discussions.',
};
const optionsOf = (why) => [{ id: 'me', title: 'Just mine', line: LINES.me, offered: true, why: null }, { id: 'home', title: 'Our home’s', line: LINES.home, offered: !why, why }];
const REPEATS = 'A search that repeats is just yours.';
const vowel = /^[aeiou]/i;
const many = (text) => /[^s]s$/i.test(text);
/** What it is called at home. Its owner's own words, but never with a price in them ("desk under $150"): then what kind of thing it is. */
const PRICE = /[$€£]|\b(?:under|below|less than|no more than|at most|up to|max|maximum|budget|dollars?|bucks)\b/i;
const called = (terms) => (terms.query && !PRICE.test(terms.query) ? goals.kindText(terms) : KINDS[terms.kind]?.noun || goals.kindText({ category: terms.category }));
/** "a standing desk", "an oak desk", "dining chairs"; a category alone has no article: "furniture". */
const named = (terms) => { const text = called(terms); return many(text) || (!terms.query && !terms.kind) ? text : `${vowel.test(text) ? 'an' : 'a'} ${text}`; };
/** "One standing desk" */
const titleOf = (terms) => (!terms.query && !terms.kind ? words.capital(called(terms)) : `One ${called(terms)}`);
const mustText = ({ kind, must }) => must.map((one, i) => (i ? words.lower(facts.mustText(kind, one)) : words.capital(facts.mustText(kind, one))));
const byDay = ({ by, zone }) => (by ? words.longDay(words.at(by, zone), words.at(Date.now(), zone)) : null);
/** "Electric, by Saturday." */
const inShort = (terms) => { const all = [...mustText(terms), byDay(terms) ? `by ${byDay(terms)}` : null].filter(Boolean).join(', '); return all ? ` ${words.capital(all)}.` : ''; };
const paysLine = (name) => `${name} decides and pays.`;
/** Two searches for the same thing, as somebody at home would say it: the same kind, or the same words where no kind is known. */
const said = (terms) => (terms.query || '').trim().toLowerCase().replace(/\s+/g, ' ');
const sameThing = (a, b) => (a.kind && b.kind ? a.kind === b.kind : said(a) || said(b) ? said(a) === said(b) : a.category === b.category);

/** The one at home that looks for the same already, as the sheet asks about it, or null. Only among what was shared. */
async function existing(user, living, shares, wanted) {
  for (const share of shares) {
    const goal = await goalFor(user, share, living);
    if (!goal || !goal.enabled || store.isOver(goal) || !sameThing(goal.config, wanted)) continue;
    const joined = (await joinedTo(share)).some((one) => one.user_id === user.id);
    const name = await nameOf(share.user_id);
    return {
      id: share.id, joined, title: `Your household already has an active search for ${named(goal.config)}`, name: words.capital(called(goal.config)), line: `${name} shared it with your home.${inShort(goal.config)}`,
      options: joined ? [] : [
        { id: 'join', title: 'Join existing search', line: `You see what is found and hear when one is reserved. ${paysLine(name)} ${name} will see that you joined.` },
        { id: 'separate', title: 'Keep mine separate', line: `Only you see it. You can end up with two ${KINDS[goal.config.kind] ? `${KINDS[goal.config.kind].noun}s` : 'of them'}.` },
      ],
      open: joined ? { label: 'See it', link: link(share.id) } : null, note: `You see this only because ${name} shared it. Nobody at home learns of a private search.`,
    };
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
  // One that is over begins again as "Just mine".
  const over = Boolean(row) && store.isOver(row);
  const now = Boolean(row) && !over && shares.some((one) => one.user_id === user.id && one.config.deal_id === row.id);
  if (living.size < 2 && !now) return null;
  const why = repeats || row?.config.repeat_id ? REPEATS : null;
  return { over, choice: !why && (shared ?? now) ? 'home' : 'me', options: optionsOf(why), existing: row ? null : await existing(user, living, shares, terms) };
}
/** What others see, for a search that is shared: the sheet's own sentence would no longer be true. */
const othersSee = (text) => `${LINES.home} ${text.replace(/^Nobody sees this search or your limit\. ?/, '').replace(', your last offer before it’s made, or what else you look at.', ' or your last offer before it’s made.')}`.trim();

/** Shares a goal with the people its owner lives with now. Answers whether it is shared. Safe to repeat. */
async function share(user, row) {
  const [home, before] = await Promise.all([places.homeOf(user.id), shareOf(user.id, row.id)]);
  const living = home && row.config.role === 'buyer' && !row.config.repeat_id && !store.isOver(row) && await householdOn(user) ? await livingIn(home.id) : new Set();
  // Shared already: it stays so while its owner is alone there for a time, and the sheet and its page say so.
  if (before && before.home_id === home?.id && living.has(user.id)) return true;
  if (before) await takeBack(before);
  if (!living.has(user.id) || living.size < 2) return false;
  const { error } = await rules().insert({ user_id: user.id, home_id: home.id, kind: KIND, summary: 'Shares a search with the home', config: { role: 'shares', deal_id: row.id }, enabled: true });
  // The same tap from another device.
  if (error && error.code !== '23505') throw new Error(`Sharing not saved: ${error.message}`);
  logger.info('deals.shared_at_home', { ruleId: row.id });
  return true;
}
/** Over for everybody in the moment its row is gone; then each who joined is told so by their own row, without why. */
async function takeBack(row) {
  await dropRow(row);
  for (const joined of await joinedTo(row)) await endRow(joined);
}
/** What somebody followed has ended for good. Nothing of the search is left with them, nor any notice about it. */
async function endRow(row) {
  if (row.config.ended_at) return;
  const { role, deal_id: dealId, share_id: shareId } = row.config;
  const at = new Date().toISOString();
  // As in leaveRow: a stop in between leaves it to the job.
  await dropNotices(row);
  const { error } = await rules().update({ config: { role, deal_id: dealId, share_id: shareId, ended_at: at }, updated_at: at }).eq('id', row.id).eq('kind', KIND);
  if (error) throw new Error(`Home search not ended: ${error.message}`);
  await dropNotices(row);
}
async function dropRow(row) {
  const { error } = await rules().delete().eq('id', row.id).eq('user_id', row.user_id).eq('kind', KIND);
  if (error) throw new Error(`Home search not ended: ${error.message}`);
}
/**
 * One person's following goes, with every notice about it: what it told them was the home's. The notices first, so that a stop in between leaves the row
 * that leads to them, and once more for one that was just being sent.
 */
async function leaveRow(row) {
  await dropNotices(row);
  await dropRow(row);
  await dropNotices(row);
}
async function dropNotices(row) {
  const { error } = await supabaseAdmin.from('Notification').delete().eq('user_id', row.user_id).eq('type', 'assistant_rule').eq('metadata->>rule_id', row.id);
  if (error) throw new Error(`Notices of a home search not taken away: ${error.message}`);
}

/** What was chosen, done: `choice` is true, false, or undefined for "as it is". Answers whether it is shared. */
async function settle(user, row, choice) {
  if (choice === true) return share(user, row);
  const now = await shareOf(user.id, row.id);
  if (choice === false && now) { await takeBack(now); return false; }
  return Boolean(now);
}
/**
 * The same for a sheet that was just confirmed (instructions.js): what stands afterwards, or null without the switch. The search is saved by then, so
 * a failure here is no failure of it: the answer says what is true, and only an unread one is an error.
 */
async function settled(user, row, choice) {
  if (row.config.role !== 'buyer' || !(await householdOn(user))) return null;
  if (choice !== undefined) await settle(user, row, choice).catch((err) => logger.error('household.choice_not_saved', { ruleId: row.id, choice, error: err.message }));
  return Boolean(await shareOf(user.id, row.id));
}
/** A sheet that was read before the sharing was taken back can't share it again: its card is gone, and the app reads the instructions once more. */
async function dropCards(user, dealId) {
  const { data, error } = await supabaseAdmin.from('AgentStep').select('request_id, payload').eq('user_id', user.id).eq('type', 'proposal').eq('name', 'deal_save').eq('status', 'open').eq('payload->deal->>share_home', 'true').limit(PAGE);
  if (error) throw new Error(`Open sheets read failed: ${error.message}`);
  const theirs = (data || []).filter(({ payload }) => payload.deal.rule_id === dealId || payload.id === dealId).map((one) => one.request_id);
  if (!theirs.length) return;
  const { error: undone } = await supabaseAdmin.from('AgentRequest').delete().eq('user_id', user.id).eq('kind', 'deal_preview').in('id', theirs);
  if (undone) throw new Error(`Open sheets not closed: ${undone.message}`);
}

const REFUSED = (line) => new DealError(409, 'CANT_SHARE', line);
/** PUT /api/ai/deals/:id/home: its owner shares a running search, or takes that back. Taking it back always works, also while the switch is off. */
async function setShared(user, dealId, shared) {
  const row = await store.find(user.id, dealId);
  if (!row || row.config.role !== 'buyer') throw new DealError(404, 'DEAL_NOT_FOUND', 'This isn’t here any more.');
  if (!shared) {
    await dropCards(user, dealId);
    await settle(user, row, false);
    return { household: await forOwner(user, row) };
  }
  if (!(await householdOn(user))) throw OFF.household();
  if (row.config.repeat_id) throw REFUSED(REPEATS);
  if (store.isOver(row)) throw REFUSED('This search has ended.');
  if (!(await share(user, row))) throw REFUSED('Nobody else lives at this home on Pantopus.');
  return { household: await forOwner(user, row) };
}
/** For the owner's own page: { choice, options, joined, joined_line }, or null. Who joined is said to nobody else. */
async function forOwner(user, row) {
  if (row.config.role !== 'buyer') return null;
  const sheet = await forSheet(user, { home: await places.homeOf(user.id), terms: row.config, row });
  if (!sheet) return null;
  const share_ = sheet.choice === 'home' ? await shareOf(user.id, row.id) : null;
  const joined = [];
  for (const one of share_ ? await joinedTo(share_) : []) if (!one.config.ended_at && await goalFor(await accountOf(one.user_id), share_)) joined.push(one.user_id);
  const names = [...(await namesOf(joined)).values()];
  return { choice: sheet.choice, options: sheet.over ? optionsOf('This search has ended.') : sheet.options, joined: names, joined_line: names.length ? `${words.listed(names)} joined.` : null };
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

/** How something a person joined stands for them: { share, goal }, { ended: true } whatever the reason, or null for somebody who doesn't live there now. */
async function standsFor(user, joined) {
  const living = await livingIn(joined.home_id);
  if (!living.has(user.id)) return null;
  const share_ = joined.config.ended_at ? null : await shareById(joined.config.share_id);
  const goal = await goalFor(user, share_, living);
  return goal && !store.isOver(goal) ? { share: share_, goal } : { ended: true };
}
/** The one this person joined by that sharing. Anything else doesn't exist. */
async function followed(user, shareId) {
  const joined = isUuid(shareId) && (await ofPerson(user.id, 'joined')).find((one) => one.config.share_id === shareId);
  const stands = joined && await standsFor(user, joined);
  if (!stands) throw notFound();
  return stands;
}

/** POST /api/ai/home-searches/:id/join */
async function join(user, shareId, at = new Date()) {
  const share_ = await shareById(shareId);
  const goal = await goalFor(user, share_);
  if (!goal || store.isOver(goal)) throw notFound();
  // One of an earlier sharing of the same search is over.
  for (const old of (await ofPerson(user.id, 'joined')).filter((one) => one.config.deal_id === goal.id && (one.config.share_id !== share_.id || one.config.ended_at))) await leaveRow(old);
  const yes = goal.enabled ? agreedOn(await ownOffers(goal)) : null;
  const { error } = await rules().insert({ user_id: user.id, home_id: share_.home_id, kind: KIND, summary: 'Follows a search of the home', config: { role: 'joined', deal_id: goal.id, share_id: share_.id, ...(yes ? { told: yes.key } : {}) }, enabled: true });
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
const ENDED = 'This search has ended.';
const ENDED_TITLE = 'A search of your home';
const control = (kind, label, more = {}) => ({ kind, label, style: 'plain', id: null, link: null, on_row: false, confirm: null, ...more });
const leaving = (shareId) => control('home_leave', 'Stop following', { style: 'destructive', id: shareId, confirm: { title: 'Stop following?', body: 'You won’t see this search or hear about it. It goes on for whoever started it.', yes: 'Stop following', no: 'Keep following' } });
const removing = (shareId) => control('home_leave', 'Remove', { style: 'destructive', id: shareId });
/** "A standing desk is reserved for Saturday, 10–11 AM." The same words for a public and a private one, and never a price. */
function reservedLine(terms, yes) {
  const what = called(terms);
  const at = yes.window && [words.at(yes.window.start, terms.zone), words.at(yes.window.end, terms.zone)];
  return `${words.capital(named(terms))} ${many(what) ? 'are' : 'is'} reserved${at ? ` for ${words.longDay(at[0], words.at(Date.now(), terms.zone))}, ${words.range(at[0], at[1])}` : ''}.`;
}
/** What is looked for and by which day, and nothing that says how much, how far or which first. */
const lookingFor = (terms) => [
  ...(terms.kind ? [{ label: 'Kind', value: KINDS[terms.kind].label }] : []), { label: 'Must have', value: mustText(terms).join(' · ') || 'Nothing in particular' },
  ...(terms.condition ? [{ label: 'Condition', value: `${words.capital(facts.CONDITIONS[terms.condition])} or better` }] : []), ...(terms.by ? [{ label: 'By', value: byDay(terms) }] : []),
];
const priceOf = (listing) => (listing.is_free || !listing.price ? 'Free' : words.dollars(Math.round(Number(listing.price) * 100)));

/**
 * What was found, for one person at home: the things themselves with their own price, the cheapest first, so that no order says what the owner
 * prefers. `found` is read for the others (find.js, `others`): one the owner made an offer on is as any other in it, and what a seller told only the
 * owner counts for nothing. A public one only if this person would see it in the Marketplace, a private one only if Dispatch's own search finds it
 * for them too; nothing says that there was another.
 */
async function foundFor(user, share_, goal, found) {
  const listings = found.fits.map((item) => item.listing);
  const hidden = found.private && !found.private.unread ? found.private.fits.map((item) => item.listing) : [];
  const [seen, theirs] = await Promise.all([
    applyMuteAndBlockFilters(listings, user.id),
    // Looked up whether or not there is a private one: the time this takes would tell that somebody they can't see has one.
    await privateOn(user) ? privately().foundAlsoBy(user, share_.home_id, goal.config).catch((err) => { logger.warn('household.private_unread', { error: err.message }); return new Set(); }) : new Set(),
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
  const { ended, share: share_, goal } = await followed(user, shareId);
  if (ended) return { id: shareId, title: ENDED_TITLE, state: 'over', status_line: STATUS.over, line: ENDED, reserved: false, shared_line: null, looking_for: [], found: [], note: null, controls: [removing(shareId)] };
  const on = goal.enabled;
  const [found, name] = await Promise.all([on ? find.matchesFor(goal, { now: at.getTime(), strict: false, plain: true, others: true }) : null, nameOf(share_.user_id)]);
  // While private things can't be read, a private agreement still stands.
  const yes = on ? agreedOn(found) || (found.private && !found.private.unread ? null : agreedOn(await ownOffers(goal))) : null;
  const list = on && !yes ? await foundFor(user, share_, goal, found) : [];
  // Read again: it may have ended while this was put together.
  if ((await followed(user, shareId)).ended) return page(user, shareId, at);
  return {
    id: share_.id, title: titleOf(goal.config), state: on ? 'on' : 'paused', status_line: STATUS[yes ? 'reserved' : on ? 'on' : 'paused'], line: !on ? 'Paused for now.' : yes ? reservedLine(goal.config, yes) : list.length ? `${words.numberWord(list.length)} ${words.plural(list.length, 'fits', 'fit')} so far.` : 'Nothing fits yet.',
    reserved: Boolean(yes), shared_line: `${name} shared it with your home.`, looking_for: lookingFor(goal.config), found: list, note: `${paysLine(name)} ${name} sees that you joined.`, controls: [leaving(share_.id)],
  };
}

/** For Taken care of: one row for each search of the home this person joined, with nothing in it that has to be worked out. */
async function rowsOf(user) {
  if (!(await householdOn(user))) return [];
  const out = [];
  for (const joined of await ofPerson(user.id, 'joined')) {
    const stands = await standsFor(user, joined);
    if (!stands) continue;
    const id = joined.config.share_id;
    const base = { id: `${KIND}:${id}`, kind: KIND, next_at: null, level: null, deal_id: null, revision: null, link: link(id), lately: [] };
    if (stands.ended) { out.push({ ...base, title: ENDED_TITLE, line: ENDED, state: 'off', why: 'ended', detail: { sentence: 'A search of your home that you joined.', next: null, note: null }, controls: [removing(id)] }); continue; }
    const { goal } = stands;
    const [name, yes] = await Promise.all([nameOf(goal.user_id), goal.enabled ? ownOffers(goal).then(agreedOn) : null]);
    out.push({
      ...base, title: titleOf(goal.config), line: !goal.enabled ? 'Paused for now.' : yes ? reservedLine(goal.config, yes) : `${name} shared it with your home.`, state: goal.enabled ? 'on' : 'paused', why: null,
      detail: { sentence: 'A search of your home that you joined.', next: null, note: paysLine(name) }, controls: [control('home_open', 'See what fits', { id, link: link(id) }), leaving(id)],
    });
  }
  return out;
}

// ─── "Reserved" ────────────────────────────────────────────────────────────

/** Which agreement a notice was about: never an offer's own id, which isn't theirs to have. */
const keyOf = (id) => crypto.createHash('sha256').update(`home:${id}`).digest('hex').slice(0, 16);
/** What a goal agreed on, public or private: { key, window }, or null. A private one goes by the thing, which stays the same whatever becomes of its offer. */
function agreedOn(found) {
  const yes = [...found.mine, ...(found.private?.mine || [])].find((offer) => find.AGREED.includes(offer.status));
  if (!yes) return null;
  const { start, end } = yes.ref ? { start: yes.invite.proposed_window?.start_at, end: yes.invite.proposed_window?.end_at } : offers.termsOf(yes).window || {};
  return { key: keyOf(yes.ref?.id || yes.id), window: start && end ? { start, end } : null };
}
/** This goal's own offers, public and private, without looking for anything new. */
async function ownOffers(goal) {
  const [mine, hidden] = await Promise.all([find.offersOf(goal, goal.config), privately().mineOf(goal)]);
  return { mine, private: { mine: hidden } };
}
/** Whoever joined hears once that something is reserved and for when: never for how much or from whom. */
async function tellReserved(goal) {
  const share_ = await shareOf(goal.user_id, goal.id);
  const joinedAll = share_ ? (await joinedTo(share_)).filter((one) => !one.config.ended_at) : [];
  const yes = joinedAll.length ? agreedOn(await ownOffers(goal)) : null;
  if (!yes) return 0;
  const name = await nameOf(goal.user_id);
  let count = 0;
  for (const joined of joinedAll.filter((one) => one.config.told !== yes.key)) {
    if (!(await stillFollowed(joined.id))) continue;
    // Noted before it is said: a stop in between costs one notice, never a second one.
    const { data: noted, error } = await rules().update({ config: { ...joined.config, told: yes.key }, updated_at: new Date().toISOString() }).eq('id', joined.id).eq('updated_at', joined.updated_at).select('id');
    if (error) throw new Error(`Home search not noted: ${error.message}`);
    if (!noted?.length) continue;
    await standing.notify(joined.user_id, {
      title: reservedLine(goal.config, yes).replace(/\.$/, ''), body: `From a search ${name} shared with your home. ${paysLine(name)}`, link: link(share_.id), key: `${KIND}:${joined.id}:${yes.key}`, ruleId: joined.id, kind: NOTICE, expiresAt: Date.now() + NOTICE_MS,
    });
    // It ended while this was sent.
    if (!(await stillFollowed(joined.id))) await dropNotices(joined);
    count += 1;
  }
  return count;
}
/** What somebody follows and may still see, by their own row: { joined, goal }, or null. */
async function stillFollowed(joinedId) {
  const [joined] = isUuid(joinedId) ? await readRows(ofKind().eq('id', joinedId).limit(1)) : [];
  const user = joined && await accountOf(joined.user_id);
  const stands = user ? await standsFor(user, joined) : null;
  return stands?.goal ? { joined, goal: stands.goal } : null;
}
/** Before a notice that waited for quiet hours goes out (ai/nudges/engine.js): whether they still follow it, and the same thing is still reserved. */
async function stillTrue(joinedId) {
  const still = await stillFollowed(joinedId);
  return Boolean(still) && agreedOn(await ownOffers(still.goal))?.key === still.joined.config.told;
}
/** Right after a seller's or an owner's yes, for whoever it was said to: the home needn't wait for the job. Nobody waits for it, and it never throws. */
async function heardYes(buyerId) {
  try {
    for (const share_ of await ofPerson(buyerId, 'shares')) {
      const goal = await store.find(buyerId, share_.config.deal_id);
      if (goal?.enabled && !store.isOver(goal)) await tellReserved(goal);
    }
  } catch (err) {
    logger.warn('household.not_told', { error: err.message });
  }
}

// ─── The job ───────────────────────────────────────────────────────────────

/**
 * Makes final what ended, which nobody could see any more from that moment on: a sharing whose owner moved out, deleted the search or their account,
 * or whose search is over; and what somebody joined at a home where they don't live now. Moving out itself does it in the database (end_home_searches).
 * A home that can't be read, or is on hold, ends nothing.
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
        if (!homes.has(row.home_id)) homes.set(row.home_id, await homeNow(row.home_id));
        const { living, onHold } = homes.get(row.home_id);
        if (!onHold && await sweepOne(row, living)) ended += 1;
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
async function sweepOne(row, living) {
  const joined = row.config.role === 'joined';
  if (joined && !living.has(row.user_id)) { await leaveRow(row); return true; }
  // "This search has ended" stands in Off for a month.
  if (row.config.ended_at) { if (Date.parse(row.config.ended_at) > Date.now() - store.KEEP_MS) return false; await leaveRow(row); return true; }
  const share_ = joined ? await shareById(row.config.share_id) : row;
  const goal = share_ && await goalOf(share_, living);
  if (goal && !store.isOver(goal)) return false;
  await (joined ? endRow(row) : takeBack(row));
  return true;
}

module.exports = { KIND, NOTICE, forSheet, forOwner, othersSee, settled, setShared, sharedNow, join, leave, page, rowsOf, tellReserved, stillTrue, heardYes, sweep, livingIn };
