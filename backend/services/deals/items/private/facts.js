'use strict';

/**
 * What the owner of a private thing confirmed about it (docs/product/deal-agent/08-private-matches-contract.md, section 6): the same list as for a listing
 * (config/itemFacts.js), kept with the thing in Dispatch. Only people who may see the thing read it. Saving a fact here never makes anything
 * public, and when a thing becomes a public listing its facts don't go along: its owner confirms them anew.
 */

const { isDeepStrictEqual: same } = require('node:util');
const goodsItems = require('../../../dispatch/goods/items');
const goodsOffers = require('../../../dispatch/goods/offers');
const goodsViews = require('../../../dispatch/goods/views');
const scope = require('../../../dispatch/goods/scope');
const dispatchStore = require('../../../dispatch/store');
const { fail } = require('../../../dispatch/errors');
const words = require('../../words');
const facts = require('../facts');
const { DealError, privateOn } = require('../../switches');
const { asItem } = require('./find');

const notFound = () => new DealError(404, 'ITEM_NOT_FOUND', 'This isn’t here any more.');
/** Something Dispatch refuses, in the words it has for it. */
const asDeal = (err) => { if (err.code === 'NOT_FOUND') throw notFound(); throw err; };

/** What came with a thing being put up, checked; null without the switch or without anything said. */
async function given(user, item, category) {
  if (!item || !(await privateOn(user))) return null;
  try {
    return facts.clean(item, { category });
  } catch (err) {
    // Said as Dispatch's own route says it.
    throw err instanceof DealError ? fail(err.status, err.code, err.message, { field: `item.${err.more.field || 'facts'}` }) : err;
  }
}

/** A private thing for whoever may see it, by Dispatch's own reading: { row, item, own }. Anybody else gets the 404. */
async function readFor(user, dispatchId) {
  const row = await dispatchStore.readDispatch(dispatchId);
  if (!row || !scope.isOffer(row)) throw notFound();
  if (row.origin_user_id === user.id) return { row, item: asItem(row), own: true };
  const view = await goodsViews.otherView(row, user);
  if (!view || view.viewer_role === 'released') throw notFound();
  return { row, item: asItem(row), own: false };
}

/** The database keeps an object's fields in its own order, so answers are compared by what they say. Whether another answer than before changes what people agreed to: a correction, one taken back, a new drawback, another kind. */
function reviews(before, after) {
  if (before && before.kind !== after?.kind) return true;
  return [...new Set([...Object.keys(before?.facts || {}), ...Object.keys(after?.facts || {})])].some((key) => {
    const [was, now] = [before?.facts?.[key], after?.facts?.[key]];
    if (same(was?.value, now?.value)) return false;
    return was != null || Boolean(now?.drawback);
  });
}

/** The offers that end when something about the thing is corrected, said before it is saved. */
const endsLine = (count) => (count ? `If you correct something or add a drawback, the ${count === 1 ? 'offer' : `${words.numberWord(count).toLowerCase()} offers`} on it ${words.plural(count, 'ends', 'end')}. ${count === 1 ? 'That person is' : 'Each person is'} told, and can offer again.` : null);

/** What a thing says about itself for one reader: the block of a listing (07-items-contract.md, section 3.3). `asked`: Map(key → what they heard). */
async function block({ row, item, own }, asked = null) {
  const kind = facts.kindOf(item);
  const open = goodsItems.OPEN.includes(row.status) && !row.accepted_fulfiller_id;
  const waiting = own && open ? (await goodsOffers.openOffers(row.id)).length : 0;
  return {
    ref: { type: 'private', id: row.id }, audience: 'private', kind, kind_label: kind ? facts.KINDS[kind].label : null, facts: facts.rows(item).map((fact) => ({ ...fact, confirmed_by: 'owner' })), facts_note: facts.rows(item).length ? `Confirmed by ${own ? 'you' : 'the owner'}. Only people it fits can see it.` : null,
    missing: open || own ? facts.missing(item).map((fact) => ({ key: fact.key, label: fact.label, question: fact.question, asked: asked?.get(fact.key)?.state || null, heard: asked?.get(fact.key)?.line || null })) : [],
    can_ask: !own && open && facts.missing(item).length > 0, ...(own ? { ends_line: endsLine(waiting) } : {}),
  };
}

/**
 * PUT /api/listings/private/:id/item, for its owner. What is new and no drawback only adds to it; a correction is a change like any other in
 * Dispatch: the offers made on the old terms end, and each person is told. Answers { row, before }.
 */
async function save(user, dispatchId, { kind, facts: answers }, { via = 'listing' } = {}) {
  const row = await goodsItems.own(dispatchId, user.id).catch(asDeal);
  if (!['drafting', ...goodsItems.OPEN].includes(row.status) || row.accepted_fulfiller_id) throw new DealError(409, 'PICKUP_BOOKED', 'This can’t be changed once a pickup is booked.');
  const before = row.scope_packet.item_facts || null;
  const after = facts.clean({ kind, facts: answers }, { category: row.scope_packet.item_specs.category, before, via });
  if (!after) throw new DealError(400, 'ITEM_KIND_UNKNOWN', 'Choose what it is from the list.', { field: 'kind' });
  if (same(before, after)) return { row, before };
  if (reviews(before, after) && row.status !== 'drafting') return { row: await goodsItems.editItem({ user, dispatchId: row.id, itemFacts: { before, after } }), before };
  // Written only over what was read: a second device's answer isn't undone.
  const saved = await goodsOffers.rewrite(row, (packet) => {
    if (!same(packet.item_facts || null, before)) return null;
    return { ...packet, item_facts: after };
  });
  if (!same(saved.scope_packet.item_facts, after)) throw new DealError(409, 'ITEM_CHANGED', 'This changed on another device. Look at it again.');
  return { row: saved, before };
}

module.exports = { given, readFor, reviews, block, save, notFound };
