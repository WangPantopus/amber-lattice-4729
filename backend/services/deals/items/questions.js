'use strict';

/**
 * One question for one missing fact, asked of the seller once for everyone who wants to know (docs/product/deal-agent/07-items-contract.md,
 * section 6). Only a row of the item's own list can be asked, so no words of a person are in it. The seller reads how many people want to
 * know, never who; the people who asked read the answer, never of each other. A free question stays what it is today.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const blockService = require('../../blockService');
const { assertListingInteractionAllowed } = require('../../marketplace/listingBlocks');
const words = require('../words');
const facts = require('./facts');
const { DealError, itemsOn } = require('../switches');

const FIELDS = 'id, listing_id, fact_key, wanted_by, fact_state, fact_value, created_at, answered_at';
const DAY_MS = 24 * 60 * 60 * 1000;
const ASKED_A_DAY = 20;
const UNSURE = 'The seller isn’t sure.';
const items = () => require('./listing');
// What a person was told is worked out from the value, never kept as words: an older server would show an answer that stands in the table to all.
const anyFact = (key) => Object.keys(facts.KINDS).map((kind) => facts.factOf(kind, key)).find(Boolean);
const lineOf = (row) => { const fact = anyFact(row.fact_key); return row.fact_state === 'unsure' ? UNSURE : row.fact_state === 'answered' && fact && row.fact_value != null ? facts.textOf(fact, row.fact_value) : null; };
const accountOf = async (userId) => (await supabaseAdmin.from('User').select('id, role').eq('id', userId).maybeSingle()).data;
const link = (listingId, key = null) => `/listings/${listingId}/ask${key ? `/${key}` : ''}`;
const nameIt = (fact) => fact.question;

async function rows(query) {
  const { data, error } = await query;
  if (error) throw new Error(`Item questions read failed: ${error.message}`);
  return data || [];
}
const table = () => supabaseAdmin.from('ListingQuestion');
const waitingOf = (listingIds) => rows(table().select('listing_id, fact_key, created_at').in('listing_id', listingIds).eq('fact_state', 'asked').order('created_at', { ascending: true }).limit(1000));

/** What this person asked about these items: Map(listing id → Map(key → { state, value, line })). Only ever their own. */
async function mineFor(userId, listingIds) {
  const out = new Map();
  if (!userId || !listingIds.length) return out;
  for (const row of await rows(table().select(FIELDS).eq('wanted_by', userId).in('listing_id', listingIds).limit(1000))) {
    if (!out.has(row.listing_id)) out.set(row.listing_id, new Map());
    // A skip isn't told: for whoever asked, the seller just hasn't said.
    out.get(row.listing_id).set(row.fact_key, { state: row.fact_state === 'skipped' ? 'asked' : row.fact_state, value: row.fact_state === 'answered' ? row.fact_value : null, line: lineOf(row) });
  }
  return out;
}

/** What sellers answered this person since then, about things of that kind: [{ at, line }]. A listing alone: nobody's name, and nothing about a private thing. */
async function answeredSince(userId, kind, since) {
  if (!kind) return [];
  const { data, error } = await table().select('fact_key, fact_state, fact_value, updated_at, listing:listing_id!inner(title, item_facts)').eq('wanted_by', userId).in('fact_state', ['answered', 'unsure']).gte('updated_at', since).eq('listing.item_facts->>kind', kind).order('updated_at', { ascending: false }).limit(20);
  if (error) throw new Error(`Answers read failed: ${error.message}`);
  return (data || []).map((row) => ({ at: new Date(row.updated_at).toISOString(), line: `${row.listing.title}: ${lineOf(row)}` }));
}

// ─── Asking ────────────────────────────────────────────────────────────────

/** Whether the seller of this item can be asked: they have the page to answer on, and neither has blocked the other. */
async function reachable(listing, userId) {
  if (listing.status !== 'active' || listing.user_id === userId || await blockService.isBlocked(listing.user_id, userId)) return false;
  return itemsOn(await accountOf(listing.user_id));
}

/**
 * POST /api/listings/:id/ask. `keys`: rows of the item's list. Answers each: known (it stands on the listing), answered or unsure (they were told
 * before), or asked. Somebody who asks what others asked already is counted, and the seller isn't told again.
 * `allowed`: asked last, right before it is stored, where Pantopus asks by itself. No: nobody is asked, and the answer is null.
 */
async function ask(user, listingId, keys, { allowed = null } = {}) {
  const listing = await items().readFor(user.id, listingId);
  if (listing.user_id === user.id) throw new DealError(400, 'OWN_LISTING', 'This is your own listing.');
  const list = [...new Set(keys)].map((key) => facts.factOf(facts.kindOf(listing), key));
  if (list.some((fact) => !fact)) throw new DealError(400, 'FACT_UNKNOWN', 'That can’t be asked about this kind of thing.');
  if (listing.status !== 'active') throw new DealError(409, 'LISTING_UNAVAILABLE', 'This one isn’t for sale any more.');
  await assertListingInteractionAllowed(listing.user_id, user.id);
  const open = list.filter((fact) => facts.valueOf(listing, fact.key) == null);
  const before = (await mineFor(user.id, [listing.id])).get(listing.id) || new Map();
  const fresh = open.filter((fact) => !before.has(fact.key));
  if (fresh.length) {
    if (!(await itemsOn(await accountOf(listing.user_id)))) throw new DealError(409, 'NOT_REACHABLE', 'They can’t answer this here yet. Send them a message instead.');
    const { count, error } = await table().select('id', { count: 'exact', head: true }).eq('wanted_by', user.id).gte('created_at', new Date(Date.now() - DAY_MS).toISOString());
    if (error) throw new Error(`Item questions count failed: ${error.message}`);
    if (count + fresh.length > ASKED_A_DAY) throw new DealError(429, 'TOO_MANY_QUESTIONS', 'You’ve asked a lot today. Try again tomorrow.');
    if (allowed && !(await allowed())) return null;
    await put(listing, user.id, fresh);
  }
  const mine = (await mineFor(user.id, [listing.id])).get(listing.id) || new Map();
  return {
    listing_id: listing.id, answers: list.map((fact) => {
      const value = facts.valueOf(listing, fact.key);
      if (value != null) return { key: fact.key, state: 'known', line: facts.textOf(fact, value) };
      const said = mine.get(fact.key);
      return { key: fact.key, state: said?.state || 'asked', line: said?.line || 'Asked. You’ll hear when the seller answers.' };
    }),
  };
}

async function put(listing, userId, fresh) {
  const closed = await rows(table().select('fact_key, fact_state').eq('listing_id', listing.id).in('fact_key', fresh.map((fact) => fact.key)).limit(1000));
  const of = (key, state) => closed.filter((row) => row.fact_key === key && row.fact_state === state).length;
  const at = new Date().toISOString();
  const { error } = await table().upsert(fresh.map((fact) => ({
    // Skipped before: they'd rather not say, whoever asks. It isn't asked again.
    listing_id: listing.id, asked_by: listing.user_id, wanted_by: userId, question: nameIt(fact), fact_key: fact.key, fact_state: of(fact.key, 'skipped') ? 'skipped' : 'asked', created_at: at, updated_at: at,
  })), { onConflict: 'listing_id,fact_key,wanted_by', ignoreDuplicates: true });
  if (error) throw new Error(`Item question not saved: ${error.message}`);
  const news = fresh.filter((fact) => !of(fact.key, 'asked') && !of(fact.key, 'skipped'));
  if (!news.length) return;
  await require('../../notificationService').createNotification({
    userId: listing.user_id, type: 'listing_question', icon: '❓', title: news.length === 1 ? nameIt(news[0]) : `${words.numberWord(news.length)} questions about ${listing.title}`,
    body: news.length === 1 ? `${listing.title}. Someone wants to know.` : news.map(nameIt).join(' '), link: link(listing.id, news.length === 1 ? news[0].key : null), metadata: { listing_id: listing.id, fact_keys: news.map((fact) => fact.key) },
    // Two first ones at once are one question. After an answer to only those who asked, the next one is asked anew.
    idempotencyKey: `item-ask:${listing.id}:${news.map((fact) => `${fact.key}.${closed.filter((row) => row.fact_key === fact.key).length}`).sort().join('+')}`,
  }).catch((err) => logger.warn('items.seller_not_asked', { listingId: listing.id, error: err.message }));
}

// ─── Answering ─────────────────────────────────────────────────────────────

const wantLine = (count) => `${count === 1 ? 'One person wants' : `${words.numberWord(count)} people want`} to know`;

/** One waiting question as its seller answers it (04B). The box starts unchecked; what it does is said for each answer. */
function card(listing, fact, count) {
  const { will_see: sees, ...plain } = facts.plain(fact);
  return {
    listing_id: listing.id, title: listing.title, ...plain, count, count_line: wantLine(count), note: 'I couldn’t tell from the photos or your description.',
    unsure: { label: 'Unsure', line: 'Unsure makes no claim. The people who asked read that you aren’t sure.' },
    publish: {
      label: 'Add to listing facts', checked: false, sees: sees || null, what_they_see: fact.type === 'yes_no' ? { yes: `The seller confirmed that ${facts.confirmedOf(fact, 'yes')}.`, no: `The seller confirmed that ${facts.confirmedOf(fact, 'no')}.` } : null,
      line: sees ? null : 'Anyone who can see this listing will see your answer.', button: 'Save fact and reply',
    },
    once: { label: 'Answer once', line: 'Share only with the people who asked.' }, skip: { label: 'Skip', line: 'You won’t be asked this again. Nobody is told that you skipped it.' }, link: `pantopus:/${link(listing.id, fact.key)}`,
  };
}

/** The waiting questions about these items, the longest waiting first: [{ listing, fact, count }]. */
async function waiting(listings) {
  const byId = new Map(listings.map((one) => [one.id, one]));
  const found = new Map();
  if (byId.size) {
    for (const row of await waitingOf([...byId.keys()])) {
      const listing = byId.get(row.listing_id);
      const fact = facts.factOf(facts.kindOf(listing), row.fact_key);
      if (!fact || facts.valueOf(listing, fact.key) != null) continue;
      const key = `${listing.id}:${fact.key}`;
      found.set(key, { listing, fact, count: (found.get(key)?.count || 0) + 1 });
    }
  }
  return [...found.values()];
}
/** GET /api/listings/:id/ask, for its seller. */
async function list(user, listingId) {
  const listing = await items().mine(user.id, listingId);
  return { listing_id: listing.id, title: listing.title, facts_version: listing.facts_version, questions: (await waiting([listing])).map((one) => card(one.listing, one.fact, one.count)) };
}

/** Closes what waits on one fact (`from`: those states) and tells each person who asked. Marked first, so nobody is told twice. */
async function close(listing, fact, { state, value = null, from = ['asked'], corrects = false }) {
  const at = new Date().toISOString();
  let closing = table().update({ fact_state: state, fact_value: value, answered_by: listing.user_id, answered_at: at, status: 'answered', updated_at: at })
    .eq('listing_id', listing.id).eq('fact_key', fact.key).in('fact_state', from);
  // Those who were told something else before: the same answer again is no news.
  if (corrects) closing = closing.neq('fact_value', JSON.stringify(value));
  const { data, error } = await closing.select('id, wanted_by');
  if (error) throw new Error(`Item question not closed: ${error.message}`);
  if (state === 'skipped') return (data || []).length;
  const { createNotification } = require('../../notificationService');
  const answer = value == null ? null : facts.textOf(fact, value);
  await Promise.all((data || []).map(async (row) => {
    // Whoever may not see the item any more hears nothing more of it.
    if (await blockService.isBlocked(listing.user_id, row.wanted_by).catch(() => true)) return;
    await createNotification({
      userId: row.wanted_by, type: 'listing_question_answered', icon: '✅', title: state === 'unsure' ? UNSURE : corrects ? `The seller corrected an answer: ${words.lower(answer)}` : fact.type === 'yes_no' ? `The seller says ${facts.seesOf(fact, value)}` : `The seller answered: ${answer}`, body: state === 'unsure' ? `${nameIt(fact)} ${listing.title}` : listing.title,
      link: `/listing/${listing.id}`, metadata: { listing_id: listing.id, fact_key: fact.key }, idempotencyKey: `item-answer:${row.id}${corrects ? `:${listing.facts_version}` : ''}`,
    });
  }));
  return (data || []).length;
}

/**
 * After a listing changed: what waits on facts that stand on it now is answered by them, however they came there, also what was skipped
 * before. Someone who had been told another answer hears the new one, and an answer the seller took back isn't one any more.
 */
async function settle(listing, before = null) {
  for (const key of new Set((await rows(table().select('fact_key').eq('listing_id', listing.id).not('fact_key', 'is', null).limit(1000))).map((row) => row.fact_key))) {
    const fact = facts.factOf(facts.kindOf(listing), key);
    const value = fact && facts.valueOf(listing, key);
    if (value != null) {
      await close(listing, fact, { state: 'answered', value, from: ['asked', 'skipped'] });
      await close(listing, fact, { state: 'answered', value, from: ['answered'], corrects: true });
    } else if (before && facts.valueOf(before, key) != null) {
      const { error } = await table().update({ fact_state: 'unsure', fact_value: null, updated_at: new Date().toISOString() }).eq('listing_id', listing.id).eq('fact_key', key).eq('fact_state', 'answered');
      if (error) throw new Error(`Item question not closed: ${error.message}`);
    }
  }
}

/**
 * POST /api/listings/:id/ask/:key/answer. `publish`: also a fact on the listing, only when its seller checked the box. "Unsure" is never a fact.
 * `facts_version`: the listing as it was read.
 */
async function answer(user, listingId, key, { answer: given, publish = false, facts_version: version = null }) {
  const listing = await items().mine(user.id, listingId);
  const fact = facts.factOf(facts.kindOf(listing), key);
  if (!fact) throw new DealError(404, 'QUESTION_NOT_FOUND', 'This isn’t here any more.');
  const told = (await waiting([listing])).find((one) => one.fact.key === key)?.count || 0;
  if (!told && !(publish && given !== 'unsure')) throw new DealError(409, 'NOTHING_WAITING', 'Nobody is waiting for this any more.');
  const done = (line) => ({ listing_id: listing.id, key, told, line });
  if (given === 'unsure') {
    await close(listing, fact, { state: 'unsure' });
    return done('They’ll read that you aren’t sure.');
  }
  const value = facts.cleanValue(fact, given);
  if (publish) {
    await items().save(user, listing.id, { facts: { [key]: value }, facts_version: version ?? undefined }, { via: 'question' });
    return done(told ? 'Added to the listing, and everyone who asked was told.' : 'Added to the listing.');
  }
  await close(listing, fact, { state: 'answered', value });
  return done('Only the people who asked were told.');
}

/** POST /api/listings/:id/ask/:key/skip */
async function skip(user, listingId, key) {
  const listing = await items().mine(user.id, listingId);
  const fact = facts.factOf(facts.kindOf(listing), key);
  if (!fact || !(await close(listing, fact, { state: 'skipped' }))) throw new DealError(409, 'NOTHING_WAITING', 'Nobody is waiting for this any more.');
  return { listing_id: listing.id, key, told: 0, line: 'You won’t be asked this again.' };
}

/** For Needs you: what people want to know about this person's items, one entry for each question. */
async function waitingFor(user) {
  if (!(await itemsOn(user))) return [];
  const { data, error } = await supabaseAdmin.from('Listing').select('id, title, item_facts, status').eq('user_id', user.id).eq('status', 'active').not('item_facts', 'is', null).limit(200);
  if (error) throw new Error(`Own listings read failed: ${error.message}`);
  return (await waiting(data || [])).map(({ listing, fact, count }) => ({ listing_id: listing.id, title: listing.title, key: fact.key, question: nameIt(fact), line: wantLine(count), count, link: `pantopus:/${link(listing.id, fact.key)}` }));
}

module.exports = { answeredSince, ask, list, answer, skip, settle, mineFor, waitingFor, reachable, UNSURE };
