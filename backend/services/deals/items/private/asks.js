'use strict';

/**
 * One question for one missing fact about a private thing, asked of its owner once (docs/product/deal-agent/08-private-matches-contract.md, section 6).
 * As for a listing (items/questions.js), and narrower: only somebody who may see the thing can ask, that is looked at again before an answer
 * goes out, and the owner isn't told how many want to know. Demand for a private thing stays hidden (Dispatch, D2-INV-4).
 *
 * Kept with the thing: scope_packet.asks = { key: { person: { s: asked | answered | unsure | skipped, at, v? } } }. Nobody is ever answered it; it goes
 * when the thing does.
 */

const { isDeepStrictEqual: same } = require('node:util');
const supabaseAdmin = require('../../../../config/supabaseAdmin');
const logger = require('../../../../utils/logger');
const goodsItems = require('../../../dispatch/goods/items');
const goodsOffers = require('../../../dispatch/goods/offers');
const goodsViews = require('../../../dispatch/goods/views');
const notices = require('../../../dispatch/goods/notices');
const facts = require('../facts');
const words = require('../../words');
const { DealError, privateOn } = require('../../switches');
const own = require('./facts');
const { asItem } = require('./find');
const { MODES } = require('./inbox');

const accountOf = (userId) => require('../../talk/talks').accountOf(userId);
const DAY_MS = 24 * 60 * 60 * 1000;
const ASKED_A_DAY = 20;
// More than this many wanting the same thing are told nothing new by one more.
const MOST_ASKERS = 50;
const UNSURE = 'The owner isn’t sure.';
const WAITS = 'Someone wants to know';
const asksOf = (row, key) => row.scope_packet?.asks?.[key] || {};
const entries = (row, key, states) => Object.entries(asksOf(row, key)).filter(([, one]) => states.includes(one.s));
const isOpen = (row) => goodsItems.OPEN.includes(row.status) && !row.accepted_fulfiller_id;
const lineOf = (fact, one) => (one.s === 'unsure' ? UNSURE : one.s === 'answered' && one.v != null ? facts.textOf(fact, one.v) : null);

/** What one person asked about a thing and heard: Map(key → { state, value, line }). A skip isn't told: for them the owner just hasn't said. */
function heardBy(row, userId) {
  const kind = facts.kindOf(asItem(row));
  const out = new Map();
  for (const [key, people] of Object.entries(row.scope_packet?.asks || {})) {
    const one = people[userId];
    const fact = facts.factOf(kind, key);
    if (one && fact) out.set(key, { state: one.s === 'skipped' ? 'asked' : one.s, value: one.s === 'answered' ? one.v : null, line: lineOf(fact, one) });
  }
  return out;
}

// ─── Asking ────────────────────────────────────────────────────────────────

/** How many questions this person asked today about private things. */
async function askedToday(userId) {
  const { data, error } = await supabaseAdmin.from('Dispatch').select('asks:scope_packet->asks').eq('dispatch_kind', 'item').in('route_mode', MODES).in('status', goodsItems.OPEN).like('scope_packet->>asks', `%${userId}%`).limit(200);
  if (error) throw new Error(`Private questions count failed: ${error.message}`);
  const since = Date.now() - DAY_MS;
  return (data || []).flatMap((row) => Object.values(row.asks || {})).filter((people) => Date.parse(people[userId]?.at) >= since).length;
}

/** POST /api/listings/private/:id/ask. As a listing's (07-items-contract.md, section 6). */
async function ask(user, dispatchId, keys, { allowed = null } = {}) {
  const { row, item, own: mine } = await own.readFor(user, dispatchId);
  if (mine) throw new DealError(400, 'OWN_LISTING', 'This one is yours.');
  const list = [...new Set(keys)].map((key) => facts.factOf(facts.kindOf(item), key));
  if (list.some((fact) => !fact)) throw new DealError(400, 'FACT_UNKNOWN', 'That can’t be asked about this kind of thing.');
  if (!isOpen(row)) throw new DealError(409, 'LISTING_UNAVAILABLE', 'This one isn’t available any more.');
  const before = heardBy(row, user.id);
  const fresh = list.filter((fact) => facts.valueOf(item, fact.key) == null && !before.has(fact.key));
  let now = row;
  if (fresh.length) {
    if (!(await privateOn(row.origin_user_id))) throw new DealError(409, 'NOT_REACHABLE', 'They can’t answer this here yet. You can still make an offer.');
    if ((await askedToday(user.id)) + fresh.length > ASKED_A_DAY) throw new DealError(429, 'TOO_MANY_QUESTIONS', 'You’ve asked a lot today. Try again tomorrow.');
    if (allowed && !(await allowed())) return null;
    now = await put(row, user.id, fresh);
  }
  const heard = heardBy(now, user.id);
  return {
    ref: { type: 'private', id: row.id }, answers: list.map((fact) => {
      const value = facts.valueOf(asItem(now), fact.key);
      if (value != null) return { key: fact.key, state: 'known', line: facts.textOf(fact, value) };
      const said = heard.get(fact.key);
      return { key: fact.key, state: said?.state || 'asked', line: said?.line || 'Asked. You’ll hear when the owner answers.' };
    }),
  };
}
async function put(row, userId, fresh) {
  const at = new Date().toISOString();
  let news = [];
  const saved = await goodsOffers.rewrite(row, (packet, current) => {
    news = [];
    if (!isOpen(current)) return null;
    const asks = { ...(packet.asks || {}) };
    for (const fact of fresh) {
      const people = { ...(asks[fact.key] || {}) };
      if (people[userId] || Object.keys(people).length >= MOST_ASKERS) continue;
      const states = Object.values(people).map((one) => one.s);
      // Skipped before: they'd rather not say, whoever asks.
      const skipped = states.includes('skipped');
      if (!skipped && !states.includes('asked')) news.push({ fact });
      asks[fact.key] = { ...people, [userId]: { s: skipped ? 'skipped' : 'asked', at } };
    }
    return { ...packet, asks };
  });
  if (news.length) {
    await notices.toOwner(saved, {
      type: 'dispatch_item_update', title: news.length === 1 ? news[0].fact.question : `${words.numberWord(news.length)} questions about your ${notices.titleOf(saved)}`,
      body: news.length === 1 ? `${notices.titleOf(saved)}. ${WAITS}.` : news.map((one) => one.fact.question).join(' '), // The time, not a number: the notice reaches its owner's app as it is stored, and how many asked is never said.
      idempotencyKey: `private-ask:${saved.id}:${news.map((one) => one.fact.key).sort().join('+')}:${Date.now()}`,
    });
  }
  return saved;
}

// ─── Answering ─────────────────────────────────────────────────────────────

/** One waiting question as its owner answers it (04B). What the box does is said for each answer: it stays among people it fits. */
function card(row, fact, open) {
  const { will_see: _public, ...plain } = facts.plain(fact);
  const choice = fact.type === 'yes_no';
  // A drawback that becomes a fact ends the offers made without it, as every change there does.
  const ends = open ? `This ends the ${open === 1 ? 'offer' : `${words.numberWord(open).toLowerCase()} offers`} on it. ${open === 1 ? 'That person is' : 'Each person is'} told, and can offer again.` : null;
  return {
    ref: { type: 'private', id: row.id }, title: notices.titleOf(row), ...plain, count: null, count_line: WAITS, note: 'It doesn’t say.', unsure: { label: 'Unsure', line: 'Unsure makes no claim. Whoever asked reads that you aren’t sure.' },
    publish: {
      label: 'Add to its facts', checked: false, sees: choice ? { yes: `Only people it fits will see that ${fact.sees.yes}. It stays a private match.`, no: `Only people it fits will see that ${fact.sees.no}. It stays a private match.` } : null,
      what_they_see: choice ? { yes: `The owner confirmed that ${facts.confirmedOf(fact, 'yes')}.`, no: `The owner confirmed that ${facts.confirmedOf(fact, 'no')}.` } : null, line: choice ? null : 'Only people it fits will see your answer. It stays a private match.', ends: choice ? { yes: fact.drawback === 'yes' ? ends : null, no: fact.drawback === 'no' ? ends : null } : null, button: 'Save fact and reply',
    },
    once: { label: 'Answer once', line: 'Share only with whoever asked.' }, skip: { label: 'Skip', line: 'You won’t be asked this again. Nobody is told that you skipped it.' }, link: `pantopus://dispatch/${row.id}`,
  };
}
const waitingIn = (row) => {
  const item = asItem(row);
  return Object.keys(row.scope_packet?.asks || {}).map((key) => facts.factOf(facts.kindOf(item), key)).filter((fact) => fact && facts.valueOf(item, fact.key) == null && entries(row, fact.key, ['asked']).length);
};
async function ownRow(user, dispatchId) {
  return goodsItems.own(dispatchId, user.id).catch((err) => { if (err.code === 'NOT_FOUND') throw own.notFound(); throw err; });
}
/** GET /api/listings/private/:id/ask, for its owner. */
async function list(user, dispatchId) {
  const row = await ownRow(user, dispatchId);
  const open = isOpen(row) ? (await goodsOffers.openOffers(row.id)).length : 0;
  return { ref: { type: 'private', id: row.id }, title: notices.titleOf(row), questions: isOpen(row) ? waitingIn(row).map((fact) => card(row, fact, open)) : [] };
}

/** Closes what waits on one fact and tells each person who asked, if they may still see the thing. Written first, so nobody is told twice. */
async function close(row, fact, { state, value = null, from = ['asked'], corrects = false }) {
  const at = new Date().toISOString();
  let told = [];
  const saved = await goodsOffers.rewrite(row, (packet) => {
    const people = { ...(packet.asks?.[fact.key] || {}) };
    told = Object.keys(people).filter((id) => from.includes(people[id].s) && !(corrects && same(people[id].v, value)));
    if (!told.length) return null;
    for (const id of told) people[id] = { s: state, at, ...(value != null ? { v: value } : {}) };
    return { ...packet, asks: { ...packet.asks, [fact.key]: people } };
  });
  if (state === 'skipped') return { row: saved, told: told.length };
  const answer = value == null ? null : facts.textOf(fact, value);
  await Promise.all(told.map(async (id) => {
    const reader = await accountOf(id).catch(() => null);
    const view = reader && await goodsViews.otherView(saved, reader).catch(() => null);
    if (!view || view.viewer_role === 'released') return;
    await notices.send(id, saved, {
      type: 'dispatch_item_update', title: state === 'unsure' ? UNSURE : corrects ? `The owner corrected an answer: ${words.lower(answer)}` : fact.type === 'yes_no' ? `The owner says ${facts.seesOf(fact, value)}` : `The owner answered: ${answer}`,
      body: state === 'unsure' ? `${fact.question} ${notices.titleOf(saved)}` : notices.titleOf(saved), idempotencyKey: `private-answer:${saved.id}:${fact.key}:${id}:${at}`,
    });
  }));
  return { row: saved, told: told.length };
}

/** After its facts changed: what waits on a fact that is there now is answered by it, and whoever had heard another answer hears the new one. */
async function settle(row, before = null) {
  let current = row;
  for (const key of Object.keys(row.scope_packet?.asks || {})) {
    const fact = facts.factOf(facts.kindOf(asItem(row)), key);
    const value = fact && facts.valueOf(asItem(row), key);
    if (value != null) {
      ({ row: current } = await close(current, fact, { state: 'answered', value, from: ['asked', 'skipped'] }));
      ({ row: current } = await close(current, fact, { state: 'answered', value, from: ['answered'], corrects: true }));
    } else if (fact && before?.facts?.[key]) {
      // Taken back: it isn't an answer any more.
      current = await goodsOffers.rewrite(current, (packet) => ({ ...packet, asks: { ...packet.asks, [key]: Object.fromEntries(Object.entries(packet.asks?.[key] || {}).map(([id, one]) => [id, one.s === 'answered' ? { s: 'unsure', at: one.at } : one])) } }));
    }
  }
  return current;
}

/** PUT /api/listings/private/:id/item: saved, and whoever waited is answered. A notice that fails doesn't undo it. */
async function saveFacts(user, dispatchId, given, options) {
  const { row, before } = await own.save(user, dispatchId, given, options);
  const settled = await settle(row, before).catch((err) => { logger.warn('private.asks_not_settled', { dispatchId, error: err.message }); return row; });
  return own.block({ row: settled, item: asItem(settled), own: true });
}

/** POST /api/listings/private/:id/ask/:key/answer. `publish`: also a fact of the thing, only when its owner checked the box. "Unsure" never is. */
async function answer(user, dispatchId, key, { answer: given, publish = false }) {
  const row = await ownRow(user, dispatchId);
  const fact = facts.factOf(facts.kindOf(asItem(row)), key);
  if (!fact) throw new DealError(404, 'QUESTION_NOT_FOUND', 'This isn’t here any more.');
  const waits = isOpen(row) && entries(row, key, ['asked']).length > 0;
  if (!waits && !(publish && given !== 'unsure')) throw new DealError(409, 'NOTHING_WAITING', 'Nobody is waiting for this any more.');
  const done = (line) => ({ ref: { type: 'private', id: row.id }, key, line });
  if (given === 'unsure') {
    await close(row, fact, { state: 'unsure' });
    return done('They’ll read that you aren’t sure.');
  }
  const value = facts.cleanValue(fact, given);
  if (publish) {
    await saveFacts(user, row.id, { facts: { [key]: value } }, { via: 'question' });
    return done(waits ? 'Added to its facts, and whoever asked was told.' : 'Added to its facts.');
  }
  await close(row, fact, { state: 'answered', value });
  return done('Only whoever asked was told.');
}

/** POST /api/listings/private/:id/ask/:key/skip */
async function skip(user, dispatchId, key) {
  const row = await ownRow(user, dispatchId);
  const fact = facts.factOf(facts.kindOf(asItem(row)), key);
  if (!fact || !(await close(row, fact, { state: 'skipped' })).told) throw new DealError(409, 'NOTHING_WAITING', 'Nobody is waiting for this any more.');
  return { ref: { type: 'private', id: row.id }, key, line: 'You won’t be asked this again.' };
}

/** GET /api/listings/private/:id/item: the thing's facts for whoever may see it, with what this person asked. */
async function page(user, dispatchId) {
  const read = await own.readFor(user, dispatchId);
  return own.block(read, read.own ? null : heardBy(read.row, user.id));
}

/** For Needs you: what somebody wants to know about this person's private things, one entry for each question. */
async function waitingFor(user) {
  if (!(await privateOn(user))) return [];
  const { data, error } = await supabaseAdmin.from('Dispatch').select('*').eq('origin_user_id', user.id).eq('dispatch_kind', 'item').in('route_mode', MODES).in('status', goodsItems.OPEN).not('scope_packet->asks', 'is', null).limit(50);
  if (error) throw new Error(`Own private things read failed: ${error.message}`);
  return (data || []).filter(isOpen).flatMap((row) => waitingIn(row).map((fact) => ({ id: row.id, title: notices.titleOf(row), key: fact.key, question: fact.question, line: WAITS, link: `pantopus://dispatch/${row.id}` })));
}

module.exports = { ask, list, answer, skip, page, saveFacts, heardBy, waitingFor };
