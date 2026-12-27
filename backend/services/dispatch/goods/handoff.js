'use strict';

/**
 * From a booked pickup to the end (Real-World Dispatch, Stage 2, Sub-Wave 2C): the handoff, the return of something
 * lent or rented, calling it off, asking for another time, and reporting a problem.
 *
 *   handoff     `handed_off`        the owner says it left their hands (a note on the proof; never a status move, and
 *                                   never a capture: the owner's tap alone takes nobody's money)
 *               `picked_up`         the other person has it. A sale or a giveaway is `confirmed` (and captured); a
 *                                   rental or a loan goes out (`in_motion`), with the before photos
 *               `returned`          the other person brought it back (`reported_done`), with the after photos
 *               `return_confirmed`  the owner has it back and it is fine (`confirmed`: the rent captured, the deposit
 *                                   released)
 *   cancel      before the handoff, either of the two: every card hold is released in full first, no reason asked.
 *               The item goes back on offer unless the owner took it down. Something paid whose pickup time has begun
 *               may be gone already: there the owner is asked first whether they still have it (`call_off`).
 *   askWindow / answerWindow   the other person asks for another of the owner's pickup times (`changed`); the owner
 *               agrees or keeps the old one. The address is locked meanwhile; holds do not change.
 *   attention   either of the two reports a problem: capture and payout are frozen at once, the Pantopus team is told
 *   resolve     the two end a problem themselves: "it's fine after all" (by the one whose money it is) or "call it
 *               off, give everything back" (by the one who would have been paid)
 *
 * Money moves only through money.js (the engine's one `dispatch` rail); every status move is the database's.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const coreScope = require('../scope');
const store = require('../store');
const { fail, notFound, unavailable, invalidState, same } = require('../errors');
const { LIMITS, isPaid, comesBack, pickupDays, feeOf, stoodAt, depositSettleable } = require('./policy');
const scope = require('./scope');
const slots = require('./slots');
const floor = require('./floor');
const people = require('./people');
const notices = require('./notices');
const matching = require('./matching');
const { itemTermsDigest, sameDigest } = require('./digest');
const { accessWindow } = require('./offers');

const DAY = 24 * 60 * 60 * 1000;
const MAX_NOTE = 500;
const ATTENTION_KINDS = ['not_as_described', 'no_show', 'damaged', 'not_returned', 'other'];

const money = () => require('./money');
const photosRequired = (dispatchId, field = 'media_file_ids') => fail(409, 'PHOTOS_REQUIRED', 'Add at least one photo of how it looks.', { field, dispatchId });

/** Who the caller is to a booked item: its owner or the accepted person. Anyone else gets the 404. */
async function partyOf(user, dispatchId) {
  const row = await store.readDispatch(dispatchId);
  if (!row || !scope.isOffer(row)) throw notFound();
  if (same(row.origin_user_id, user.id)) return { row, side: 'owner' };
  if (same(row.accepted_fulfiller_id, user.id)) return { row, side: 'other' };
  throw notFound();
}

const actorOf = (party, user) => (party.side === 'owner' ? { actor: 'origin', actor_id: user.id } : { actor: 'fulfiller', actor_id: user.id });

function noteOf(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > MAX_NOTE) throw fail(400, 'VALIDATION', `Keep the note under ${MAX_NOTE} characters.`, { field: 'notes' });
  return value.trim() || null;
}

async function photoIds(user, ids) {
  return (await coreScope.ownPhotos(ids || [], user.id, 'media_file_ids')).map((photo) => photo.id);
}

/** A part of the proof, with what was already there kept (photos added by the other side stay). */
function proofWith(row, part, entry) {
  const proof = { ...(row.completion_proof || {}) };
  const before = proof[part];
  proof[part] = {
    ...entry,
    media_file_ids: [...new Set([...(before?.media_file_ids || []), ...(entry.media_file_ids || [])])].slice(0, LIMITS.photos * 2),
    ...(before?.notes && !entry.notes ? { notes: before.notes } : {}),
  };
  return proof;
}

/** Writes the proof alone (no status move), only if the row has not moved since it was read. → the row */
async function saveProof(row, proof) {
  const { data, error } = await supabaseAdmin.from('Dispatch').update({ completion_proof: proof, updated_at: new Date().toISOString() })
    .eq('id', row.id).eq('updated_at', row.updated_at).select('*').maybeSingle();
  if (error) throw unavailable();
  if (!data) throw invalidState(row.id, 'Something changed a moment ago. Have another look.');
  return data;
}

/** `confirmed` → `recorded` once the money is settled (nothing to settle for a free or lent item). Never throws. */
async function record(row) {
  try {
    if (isPaid(row.route_mode)) {
      if (!(await money().settleConfirmed(row))) return row;
      // Money taken early to keep a hold from lapsing was held back until now: its two days start at the confirm.
      await money().unfreeze(row);
    }
    return (await store.transition(row.id, ['confirmed'], 'recorded', { actor: 'system' })).dispatch;
  } catch (err) {
    // It stays `confirmed`; the sweeper finishes it.
    logger.warn('dispatch.goods.not_recorded', { dispatchId: row.id, error: err.message });
    return (await store.readDispatch(row.id).catch(() => null)) || row;
  }
}

/**
 * The money of an item that was confirmed before a pause and is `recorded` again: settled first (a deposit an earlier
 * try left held is released, or its agreed part kept and the rest given back; every step answers a repeat as done),
 * and only then do held payouts get their time. → whether it is settled (the sweeper asks again while it is not)
 */
async function settleRecorded(row) {
  if (!isPaid(row.route_mode)) return true;
  if (!(await money().settleConfirmed(row))) return false;
  await money().unfreeze(row);
  return true;
}

/**
 * POST /goods/:id/handoff.
 * @returns {Promise<object>} the Dispatch row
 */
async function handoff({ user, dispatchId, step, mediaFileIds = [], notes = null }) {
  const party = await partyOf(user, dispatchId);
  const { row } = party;
  const back = comesBack(row.route_mode);
  const note = noteOf(notes);
  const at = new Date().toISOString();

  if (step === 'handed_off') {
    if (party.side !== 'owner') throw notFound();
    // Something lent or rented goes out only on the other person's own "Picked up", with the before photos: that is
    // what starts its clock and its holds' watch. An owner's note of it would start neither (the views never offer it).
    if (back) throw invalidState(row.id, 'Something lent or rented goes out when the person getting it taps "Picked up".');
    if (row.status !== 'scheduled') throw invalidState(row.id);
    const media = await photoIds(user, mediaFileIds);
    const proof = proofWith(row, 'handoff', { by: 'owner', at, media_file_ids: media, ...(note ? { notes: note } : {}) });
    const first = !row.completion_proof?.handoff;
    const saved = await saveProof(row, proof);
    // "They have it", to somebody who called it off: neither word decides, and no clock does. A person looks.
    if (first && row.completion_proof?.call_off) {
      return attention({ user, dispatchId, kind: 'other', notes: 'They called it off after the pickup time began. The owner says they have it.' });
    }
    if (first) {
      await notices.update(saved, 'other', { key: 'handed-off', title: 'Did you get it?', body: `The owner says the ${notices.titleOf(saved)} was handed off. Confirm you have it, or tell us about a problem.` });
    }
    return saved;
  }

  if (step === 'picked_up') {
    if (party.side !== 'other') throw notFound();
    if (!back) {
      if (['confirmed', 'recorded'].includes(row.status)) return row;
      if (row.status !== 'scheduled') throw invalidState(row.id);
      if (isPaid(row.route_mode) && !(await money().holdsAuthorized(row))) {
        throw fail(409, 'PAYMENT_NOT_READY', "The card payment hasn't gone through, so this can't be confirmed yet.", { dispatchId: row.id });
      }
      // The money first: nothing is confirmed over a card that couldn't be charged.
      await money().captureMain(row);
      const proof = { ...(row.completion_proof || {}), received: { by: 'other', at } };
      const moved = await store.transition(row.id, ['scheduled'], 'confirmed', { ...actorOf(party, user), completion_proof: proof });
      const done = await record(moved.dispatch);
      // A run that brought it is confirmed with it.
      // eslint-disable-next-line global-require
      await require('./runner').confirmRuns(done, user);
      if (!moved.replayed) {
        await notices.update(done, 'owner', { key: 'picked-up', title: 'Picked up', body: `The ${notices.titleOf(done)} is with its new owner. Thanks for passing it on.` });
      }
      return done;
    }
    if (['in_motion', 'reported_done', 'confirmed', 'recorded'].includes(row.status)) return row;
    if (row.status !== 'scheduled') throw invalidState(row.id);
    // Nothing goes out on a hold that is not there: the rent and the deposit must both stand.
    if (isPaid(row.route_mode) && !(await money().holdsAuthorized(row))) {
      throw fail(409, 'PAYMENT_NOT_READY', "The card holds for this aren't in place, so it can't go out yet.", { dispatchId: row.id });
    }
    const media = await photoIds(user, mediaFileIds);
    const proof = media.length || note ? proofWith(row, 'before', { by: 'other', at, media_file_ids: media, ...(note ? { notes: note } : {}) }) : { ...(row.completion_proof || {}) };
    // A rental goes out with at least one photo of how it looked, from either of them.
    if (row.route_mode === 'item_rent' && !(proof.before?.media_file_ids || []).length) throw photosRequired(row.id);
    proof.received = { by: 'other', at };
    const moved = await store.transition(row.id, ['scheduled'], 'in_motion', { ...actorOf(party, user), completion_proof: proof });
    if (!moved.replayed) {
      await notices.update(moved.dispatch, 'owner', { key: 'out', title: 'It is out', body: `The ${notices.titleOf(moved.dispatch)} was picked up. It is due back ${coreScope.dayLabel(moved.dispatch.scheduled_end_at, coreScope.zoneOf(moved.dispatch.scope_packet))}.` });
    }
    return moved.dispatch;
  }

  if (step === 'returned') {
    if (party.side !== 'other' || !back) throw notFound();
    if (['reported_done', 'confirmed', 'recorded'].includes(row.status)) return row;
    if (row.status !== 'in_motion') throw invalidState(row.id);
    const media = await photoIds(user, mediaFileIds);
    const proof = proofWith(row, 'after', { by: 'other', at, media_file_ids: media, ...(note ? { notes: note } : {}) });
    if (row.route_mode === 'item_rent' && !(proof.after?.media_file_ids || []).length) throw photosRequired(row.id);
    const moved = await store.transition(row.id, ['in_motion'], 'reported_done', { ...actorOf(party, user), completion_proof: proof });
    if (!moved.replayed) {
      await notices.update(moved.dispatch, 'owner', { key: 'returned', title: 'They say it is back', body: `Have a look at the ${notices.titleOf(moved.dispatch)} and confirm, or tell us about a problem.` });
    }
    return moved.dispatch;
  }

  if (step === 'return_confirmed') {
    if (party.side !== 'owner' || !back) throw notFound();
    if (['confirmed', 'recorded'].includes(row.status)) return row;
    if (!['in_motion', 'reported_done'].includes(row.status)) throw invalidState(row.id);
    const media = await photoIds(user, mediaFileIds);
    const proof = media.length || note ? proofWith(row, 'after', { by: row.completion_proof?.after?.by || 'owner', at: row.completion_proof?.after?.at || at, media_file_ids: media, ...(note ? { notes: note } : {}) })
      : { ...(row.completion_proof || {}) };
    proof.return_confirmed = { by: 'owner', at };
    // The rent first, then the move; the deposit is released once it is confirmed.
    await money().captureMain(row);
    const moved = await store.transition(row.id, ['in_motion', 'reported_done'], 'confirmed', { ...actorOf(party, user), completion_proof: proof });
    const done = await record(moved.dispatch);
    if (!moved.replayed) {
      await notices.update(done, 'other', { key: 'return-confirmed', title: 'All done',
        body: `The owner has the ${notices.titleOf(done)} back.${done.deposit_cents ? ' Your deposit is being released.' : ' Thank you.'}` });
    }
    return done;
  }

  throw fail(400, 'VALIDATION', 'Choose what happened.', { field: 'step' });
}

/**
 * A sale the buyer said they picked up: the card was charged and the move to `confirmed` did not finish. It is
 * confirmed now (by the system, on the buyer's own earlier word) and recorded. → the row
 */
async function finishPickup(row) {
  const proof = { ...(row.completion_proof || {}), received: row.completion_proof?.received || { by: 'other', at: new Date().toISOString() } };
  const moved = await store.transition(row.id, ['scheduled'], 'confirmed', { actor: 'system', completion_proof: proof });
  return record(moved.dispatch);
}

/** The item goes back on offer after a booked pickup was called off (the database's item reopen). → the row */
async function reopen(row, actor) {
  const terms = row.scope_packet.terms || {};
  const { window_ask: _asked, deal: _deal, pickup_end_at: _pickupEnd, ...packet } = row.scope_packet;
  const moved = await store.transition(row.id, ['scheduled', 'changed'], 'routing', {
    ...actor,
    scope_packet: packet,
    routing_expires_at: new Date(Date.now() + LIMITS.open_item_days * DAY).toISOString(),
    price_cents: matching.priceOf(row.route_mode, terms),
    deposit_cents: row.route_mode === 'item_rent' ? Number(terms.deposit_cents) || 0 : 0,
    completion_proof: null,
  });
  if (row.route_mode === 'item_sale' && !moved.replayed) {
    const rule = await floor.readFloor(row.id).catch(() => null);
    await floor.setFloor({
      dispatchId: row.id, ownerId: row.origin_user_id, homeId: row.home_id, title: row.scope_packet.item_specs.title,
      askCents: Number(terms.ask_cents) || 0, floorCentsWanted: rule?.config?.floor_cents ?? null,
    }).catch((err) => logger.warn('dispatch.goods.floor_not_resumed', { dispatchId: row.id, error: err.message }));
  }
  // Back on offer: the people watching for one like it are told (once each; not waited for).
  if (!moved.replayed) {
    // eslint-disable-next-line global-require
    void Promise.resolve().then(() => require('./wants').tellWatchers(moved.dispatch))
      .catch((err) => logger.warn('dispatch.goods.watchers_untold', { dispatchId: row.id, error: err.message }));
  }
  return moved.dispatch;
}

/** From its pickup time on (or the one before it, while another is asked for) somebody may have it already. */
function pickupBegan(row) {
  return [row.scheduled_start_at, row.status === 'changed' ? row.scope_packet?.window_ask?.previous?.start_at : null].some((at) => at && Date.parse(at) <= Date.now());
}

/**
 * The person getting something they pay for calls it off once its pickup time has begun: a hold let go on their word
 * alone could leave the owner with neither the thing nor the money (as for the Marketplace's items, end_item_offer).
 * So nothing moves yet: the owner is asked, once. "Call it off" says that they still have it, and the hold is
 * released; "Handed off" (or a problem, for a rental) that they don't, and a person looks. When they say nothing, the
 * sweeper lets it go a day after the pickup time, as it does for every pickup nobody confirmed. → throws what the person reads
 */
async function askOwner(row) {
  const now = await noteCallOff(row);
  if (!now) throw invalidState(row.id);
  const by = Date.parse(now.access_expires_at) + DAY;
  throw invalidState(now.id, `The pickup time has begun, so we asked the owner whether they still have it. The hold on your card is released as soon as they say so${Number.isFinite(by) ? `, and by ${coreScope.dayLabel(new Date(by).toISOString(), coreScope.zoneOf(now.scope_packet))} if they say nothing` : ''}. If you do have it, tap “Picked up”.`);
}

/** It is noted, whoever was collecting it is stood down, and the owner is asked, once. → the row, or null when it moved on meanwhile */
async function noteCallOff(row) {
  // eslint-disable-next-line global-require
  await require('./runner').endRuns(row);
  const now = await store.readDispatch(row.id);
  if (!now || !['scheduled', 'changed'].includes(now.status) || (now.completion_proof?.handoff && !comesBack(now.route_mode))) return null;
  if (now.completion_proof?.call_off) return now;
  const at = new Date().toISOString();
  const saved = await saveProof(now, { ...(now.completion_proof || {}), call_off: { by: 'other', at } });
  const title = notices.titleOf(saved);
  await notices.toOwner(saved, { type: 'dispatch_item_update', title: `Do you still have the ${title}?`, idempotencyKey: `dispatch-item-call-off:${saved.id}:${at}`,
    body: `They called off the pickup after its time began. If you still have it, tap “Call it off” and their card hold is released. If they have it, ${comesBack(saved.route_mode) ? 'tell us about a problem' : 'tap “Handed off”'}.` });
  return saved;
}

/**
 * One of two people blocked the other (blocks.js and relationships.js, with the Marketplace's own): what is booked
 * between them ends as if the person getting it had called it off. Nobody reads that it was a block. Something that is
 * out already goes on until it is back, and a problem stays with whoever looks at it.
 */
async function endBetween(first, second) {
  const pair = (owner, other) => `and(origin_user_id.eq.${owner},accepted_fulfiller_id.eq.${other})`;
  const { data, error } = await supabaseAdmin.from('Dispatch').select('*').eq('dispatch_kind', 'item').in('status', ['scheduled', 'changed'])
    .or(`${pair(first, second)},${pair(second, first)}`).limit(100);
  if (error) throw unavailable();
  for (const row of (data || []).filter(scope.isOffer)) {
    // One that can't be ended now doesn't keep the others: the sweeper comes back to it.
    await endForBlock(row).catch((err) => logger.error('dispatch.goods.block_not_followed', { dispatchId: row.id, error: err.message }));
  }
}

async function endForBlock(row) {
  const paid = isPaid(row.route_mode);
  if (row.completion_proof?.handoff && !comesBack(row.route_mode)) {
    // Given away and handed over: it is theirs. Handed over and not paid for yet: a person looks.
    if (paid) {
      await attention({ user: { id: row.origin_user_id }, dispatchId: row.id, kind: 'other', notes: 'One of the two blocked the other after the owner handed it off, before it was confirmed.' });
    }
    return;
  }
  if (paid && !comesBack(row.route_mode) && await money().mainTaken(row)) { await finishPickup(row); return; }
  if (paid && pickupBegan(row)) { await noteCallOff(row); return; }
  if (paid) await money().releaseAll(row, 'called_off');
  // eslint-disable-next-line global-require
  await require('./runner').endRuns(row);
  const after = await reopen(row, { actor: 'system' });
  const title = notices.titleOf(row);
  const key = `dispatch-item-cancelled:${row.id}:${row.terms_digest || ''}`;
  await notices.send(row.accepted_fulfiller_id, after, { type: 'dispatch_item_update', title: 'The pickup was called off',
    body: `The pickup of the ${title} was called off.${paid ? ' Your card hold was released in full.' : ''}`, idempotencyKey: key });
  await notices.toOwner(after, { type: 'dispatch_item_update', title: "They can't make it", body: `The pickup of your ${title} was called off. It is back up for others.`, idempotencyKey: `${key}:owner` });
}

/**
 * POST /goods/:id/cancel. Before anything is booked the owner's cancel takes the item down. Once a pickup is booked,
 * either of the two may call it off until the handoff: every card hold is released in full first, then the item goes
 * back on offer (always when the other person backs out; the owner chooses with `relist`).
 * @returns {Promise<object>} the Dispatch row
 */
async function cancel({ user, dispatchId, relist = false }) {
  const first = await store.readDispatch(dispatchId);
  if (!first || !scope.isOffer(first)) throw notFound();
  if (same(first.origin_user_id, user.id) && ['drafting', 'routing', 'offers_ready'].includes(first.status)) {
    // eslint-disable-next-line global-require
    return require('./items').takeDown({ user, dispatchId });
  }
  const party = await partyOf(user, dispatchId);
  const { row } = party;
  if (row.status === 'cancelled') return row;
  if (!['scheduled', 'changed'].includes(row.status)) {
    throw invalidState(row.id, comesBack(row.route_mode) && row.status === 'in_motion'
      ? "It is out already. Tell us about a problem if something is wrong." : "This can't be called off any more.");
  }
  if (row.completion_proof?.handoff && !comesBack(row.route_mode)) {
    throw invalidState(row.id, `${row.completion_proof.handoff.by === 'runner' ? 'It was collected for you already. Confirm it when you have it' : 'The owner says it was handed off. Confirm it'}, or tell us about a problem.`);
  }
  // A sale whose card was already charged with no handoff noted is one that was picked up and whose confirmation
  // stopped half way: it is finished, not called off.
  if (isPaid(row.route_mode) && !comesBack(row.route_mode) && await money().mainTaken(row)) {
    await finishPickup(row);
    throw invalidState(row.id, 'This was picked up and paid for. Tell us about a problem if something is wrong.');
  }
  if (party.side === 'other' && isPaid(row.route_mode) && pickupBegan(row)) return askOwner(row);
  const asked = Boolean(row.completion_proof?.call_off);
  // The money first: the database cannot see a card hold, and a deal is never reopened or closed with one still held.
  if (isPaid(row.route_mode)) await money().releaseAll(row, party.side === 'owner' ? 'owner_cancelled' : 'buyer_cancelled');
  const other = row.accepted_fulfiller_id;
  // A runner on the way to it is stood down first.
  // eslint-disable-next-line global-require
  await require('./runner').endRuns(row);
  let after;
  if (party.side === 'other' || relist === true) {
    after = await reopen(row, actorOf(party, user));
  } else {
    const moved = await store.transition(row.id, ['scheduled', 'changed'], 'cancelled', actorOf(party, user));
    after = moved.dispatch;
    await floor.endFloor(row.id);
  }
  const title = notices.titleOf(row);
  if (party.side === 'owner') {
    await notices.send(other, after, { type: 'dispatch_item_update', title: 'The pickup was called off',
      body: `${asked ? `The owner still has the ${title}, so the pickup is off.` : `The owner called off the pickup of the ${title}.`}${isPaid(row.route_mode) ? ' Your card hold was released in full.' : ''}`,
      idempotencyKey: `dispatch-item-cancelled:${row.id}:${row.terms_digest || ''}` });
  } else {
    await notices.toOwner(after, { type: 'dispatch_item_update', title: "They can't make it",
      body: `The pickup of your ${title} was called off. It is back up for others.`, idempotencyKey: `dispatch-item-cancelled:${row.id}:${row.terms_digest || ''}` });
  }
  return after;
}

// ── Another pickup time ──────────────────────────────────────

/** POST /goods/:id/window { window }. The accepted person asks for another of the owner's pickup times. → the row */
async function askWindow({ user, dispatchId, window }) {
  const party = await partyOf(user, dispatchId);
  const { row } = party;
  if (party.side !== 'other') throw notFound();
  if (row.status !== 'scheduled' || row.completion_proof?.handoff) throw invalidState(row.id);
  // A sale whose card was already charged was picked up (its confirmation stopped half way): it is finished, and
  // never moved to `changed`, where the rail takes and confirms nothing.
  if (isPaid(row.route_mode) && !comesBack(row.route_mode) && await money().mainTaken(row)) {
    await finishPickup(row);
    throw invalidState(row.id, 'This was picked up and paid for. Tell us about a problem if something is wrong.');
  }
  const place = (await people.placesOf([row.home_id])).get(people.key(row.home_id));
  const offered = place ? slots.slotsFor(row.scope_packet.terms?.pickup_windows || [], place.zone, { days: pickupDays(row.route_mode) }) : [];
  const slot = slots.findSlot(offered, window);
  if (!slot) throw fail(400, 'WINDOW_NOT_OFFERED', 'Choose one of the pickup times shown.', { field: 'window', dispatchId: row.id });
  let next = { start_at: slot.start_at, end_at: slot.end_at, label: slot.label };
  if (comesBack(row.route_mode)) {
    const accepted = await store.inviteFor(row.id, row.accepted_fulfiller_id);
    const days = Number(accepted?.proposed_window?.days) || Math.max(1, Math.floor((Date.parse(row.scheduled_end_at) - Date.parse(row.scheduled_start_at)) / DAY));
    const out = slots.outAndBack(slot, days, place.zone);
    next = { start_at: out.start_at, end_at: out.end_at, label: out.label, pickup_end_at: out.pickup_end_at, days };
  }
  if (Date.parse(next.start_at) === Date.parse(row.scheduled_start_at) && Date.parse(next.end_at) === Date.parse(row.scheduled_end_at)) return row;
  // A card hold must outlive the new time.
  if (isPaid(row.route_mode)) await money().assertHoldsCover(row, next.end_at);
  const digest = itemTermsDigest({
    dispatchId: row.id, routeMode: row.route_mode, version: row.scope_packet.terms?.version, payerId: row.accepted_fulfiller_id, payeeId: row.origin_user_id,
    amountCents: feeOf(row.route_mode, row.price_cents, row.deposit_cents), depositCents: row.deposit_cents || 0, startAt: next.start_at, endAt: next.end_at,
  });
  const packet = {
    ...row.scope_packet,
    window_ask: {
      asked_at: new Date().toISOString(), proposed: next,
      previous: { start_at: row.scheduled_start_at, end_at: row.scheduled_end_at, terms_digest: row.terms_digest, pickup_end_at: row.scope_packet?.pickup_end_at || null },
    },
  };
  const moved = await store.transition(row.id, ['scheduled'], 'changed', {
    ...actorOf(party, user), terms_digest: digest, scheduled_start_at: next.start_at, scheduled_end_at: next.end_at, scope_packet: packet,
    // Another time is no calling off any more.
    ...(row.completion_proof?.call_off ? { completion_proof: { ...row.completion_proof, call_off: undefined } } : {}),
  });
  // Whoever offered to collect it agreed to the old time: they are stood down and told (the person can ask again).
  // eslint-disable-next-line global-require
  await require('./runner').endRuns(moved.dispatch);
  if (!moved.replayed) {
    await notices.update(moved.dispatch, 'owner', { key: `window-asked:${digest.slice(0, 12)}`, title: 'Another pickup time?',
      body: `They asked to come for the ${notices.titleOf(row)} ${next.label} instead. Agree, or keep the time you had.` });
  }
  return moved.dispatch;
}

/** POST /goods/:id/window { approve, terms_digest }. The owner agrees to the new time, or keeps the old one. → the row */
async function answerWindow({ user, dispatchId, approve, termsDigest = null }) {
  const party = await partyOf(user, dispatchId);
  const { row } = party;
  if (party.side !== 'owner') throw notFound();
  if (row.status === 'scheduled') return row;
  const ask = row.scope_packet?.window_ask;
  if (row.status !== 'changed' || !ask) throw invalidState(row.id);
  const { window_ask: _asked, pickup_end_at: _pickupEnd, ...rest } = row.scope_packet;
  // Something lent or rented has a pickup inside its window: the end of the pickup agreed now is kept on the item (the
  // accepted offer still holds the first one).
  const keepsEnd = (end) => (comesBack(row.route_mode) && end ? { ...rest, pickup_end_at: end } : rest);
  const packet = keepsEnd(approve === true && !ask.kept_old ? ask.proposed?.pickup_end_at : ask.previous?.pickup_end_at);
  let moved;
  if (ask.kept_old) {
    // An earlier "keep the old time" stopped between its two moves: the old terms are back on the row already, and
    // whatever is answered now, the only thing left is to approve them again.
    moved = await store.transition(row.id, ['changed'], 'scheduled', { actor: 'origin', actor_id: user.id, expected_terms_digest: ask.previous.terms_digest, scope_packet: packet });
  } else if (approve === true) {
    if (!sameDigest(termsDigest, row.terms_digest)) throw fail(409, 'TERMS_CHANGED', 'The terms changed since you looked. Check them and approve again.', { dispatchId: row.id });
    moved = await store.transition(row.id, ['changed'], 'scheduled', {
      actor: 'origin', actor_id: user.id, expected_terms_digest: row.terms_digest, scope_packet: packet,
      ...accessWindow(row.route_mode, { start_at: row.scheduled_start_at, end_at: row.scheduled_end_at }),
    });
  } else {
    // The old terms are put back as they were (the same digest that was approved), then approved as before. The ask
    // stays on the row, marked, until the second move: a stop between the two is finished by the next answer.
    await store.transition(row.id, ['changed'], 'changed', {
      actor: 'system', terms_digest: ask.previous.terms_digest, scheduled_start_at: ask.previous.start_at, scheduled_end_at: ask.previous.end_at,
      scope_packet: { ...row.scope_packet, window_ask: { ...ask, kept_old: true } },
    });
    moved = await store.transition(row.id, ['changed'], 'scheduled', { actor: 'origin', actor_id: user.id, expected_terms_digest: ask.previous.terms_digest, scope_packet: packet });
  }
  if (!moved.replayed) {
    await notices.update(moved.dispatch, 'other', approve === true && !ask.kept_old
      ? { key: `window-agreed:${String(row.terms_digest).slice(0, 12)}`, title: 'New pickup time agreed', body: `The owner agreed: ${ask.proposed.label}.` }
      : { key: `window-kept:${String(row.terms_digest).slice(0, 12)}`, title: 'The pickup time stays', body: "The owner can't do the other time, so the pickup stays as it was. You can still call it off." });
  }
  return moved.dispatch;
}

// ── A problem ────────────────────────────────────────────────

/**
 * A move to `needs_attention` failed after the money was frozen. The move may have gone through with only its answer
 * lost, so the freeze is let go only when the dispatch is read again and is certainly not paused; unread, it stays.
 */
async function unfreezeUnlessPaused(row) {
  const now = await store.readDispatch(row.id).catch(() => null);
  if (now && now.status !== 'needs_attention') await money().unfreeze(now).catch(() => {});
}

/**
 * POST /goods/:id/attention. Either of the two reports a problem. Capture and payout are frozen BEFORE the status
 * moves, so a failure never leaves "needs attention" with money going out; then the Pantopus team is told (ids only).
 * @returns {Promise<object>} the Dispatch row
 */
async function attention({ user, dispatchId, kind = 'other', notes = null, mediaFileIds = [] }) {
  const party = await partyOf(user, dispatchId);
  const { row } = party;
  const paid = isPaid(row.route_mode);
  if (row.status === 'needs_attention') {
    // Asked again: what a first try may have left undone is done now (the freeze). Nothing else is repeated.
    if (paid) await money().freeze(row);
    return row;
  }
  const from = ['scheduled', 'changed', 'in_motion', 'reported_done', ...(paid ? ['confirmed', 'recorded'] : [])];
  if (!from.includes(row.status)) throw invalidState(row.id);
  if (!ATTENTION_KINDS.includes(kind)) throw fail(400, 'VALIDATION', 'Choose what went wrong.', { field: 'kind' });
  const note = noteOf(notes);
  const media = await photoIds(user, mediaFileIds);
  // After a capture, only while the money has not been paid out.
  if (paid && ['confirmed', 'recorded'].includes(row.status) && !(await money().canFreezeAfterCapture(row))) {
    throw fail(409, 'ALREADY_PAID_OUT', 'This was paid out already. Write to the Pantopus team and we will help.', { dispatchId: row.id });
  }
  if (paid) await money().freeze(row);
  // Where it stood is kept with the problem: "sorted" puts it back there.
  const proof = { ...(row.completion_proof || {}), problem: { by: party.side, kind, from: row.status, at: new Date().toISOString(), ...(note ? { notes: note } : {}), media_file_ids: media } };
  let moved;
  try {
    moved = await store.transition(row.id, from, 'needs_attention', { ...actorOf(party, user), completion_proof: proof });
  } catch (err) {
    if (paid) await unfreezeUnlessPaused(row);
    throw err;
  }
  if (moved.replayed) return moved.dispatch;
  // eslint-disable-next-line global-require
  await require('../problems').tellSupport(moved.dispatch, { side: party.side === 'owner' ? 'the owner' : 'the other side', notes: note });
  // eslint-disable-next-line global-require
  void require('../../alertingService').sendAlert({
    severity: 'warning',
    title: 'An item dispatch needs attention',
    message: `Reported by the ${party.side === 'owner' ? 'owner' : 'other person'} (${kind}).${paid ? ' Its card payments are frozen.' : ''}${note ? ' A note was left (read it in the record).' : ''}`,
    metadata: { dispatch_id: row.id, route_mode: row.route_mode, reported_by_side: party.side, reported_by: user.id, kind },
    dedup_key: `dispatch-attention:${row.id}`,
  }).catch((err) => logger.warn('dispatch.goods.attention_alert_failed', { dispatchId: row.id, error: err.message }));
  await notices.update(moved.dispatch, party.side === 'owner' ? 'other' : 'owner', {
    key: 'attention', title: 'A problem was reported', body: "We've paused this and told the Pantopus team.",
  });
  return moved.dispatch;
}

/**
 * The payer's bank disputes a payment of an item (the rail's 'disputed' event): the item is paused with it, whatever
 * of it is not paid out is held, and the Pantopus team decides it. The two cannot end this one between themselves.
 * Wave A's own dispute handling has frozen the payment and told both people. Never throws.
 */
async function disputed(row) {
  try {
    await money().freeze(row);
    if (row.status === 'needs_attention') {
      // Already paused over a problem of the two (a damage report, say): the bank's dispute takes it over, so neither
      // a "Sorted" nor a deposit agreement can end it from here. Where it stood is kept; the earlier problem too.
      let now = row;
      for (let attempt = 0; attempt < 3 && now.status === 'needs_attention' && now.completion_proof?.problem?.kind !== 'dispute'; attempt += 1) {
        const earlier = now.completion_proof?.problem || null;
        const problem = { by: 'system', kind: 'dispute', from: stoodAt(now), at: new Date().toISOString(), media_file_ids: [], ...(earlier ? { earlier } : {}) };
        try {
          now = await saveProof(now, { ...(now.completion_proof || {}), problem });
        } catch (err) {
          if (err?.code !== 'INVALID_STATE') throw err;
          now = (await store.readDispatch(row.id)) || now;
        }
      }
      if (now.completion_proof?.problem?.kind !== 'dispute') return;
    } else {
      const from = ['scheduled', 'changed', 'in_motion', 'reported_done', 'confirmed', 'recorded'];
      if (!from.includes(row.status)) return;
      const proof = { ...(row.completion_proof || {}), problem: { by: 'system', kind: 'dispute', from: row.status, at: new Date().toISOString(), media_file_ids: [] } };
      const moved = await store.transition(row.id, from, 'needs_attention', { actor: 'system', completion_proof: proof });
      if (moved.replayed) return;
    }
    // eslint-disable-next-line global-require
    void require('../../alertingService').sendAlert({
      severity: 'warning', title: 'A payment of an item dispatch is disputed',
      message: "The payer's bank opened a dispute. The item is paused and its payouts are held.",
      metadata: { dispatch_id: row.id, route_mode: row.route_mode }, dedup_key: `dispatch-dispute:${row.id}`,
    }).catch(() => {});
  } catch (err) {
    logger.error('dispatch.goods.dispute_not_paused', { dispatchId: row.id, error: err.message });
  }
}

/**
 * The bank closed its dispute on a payment of an item (the rail's 'dispute_won' / 'dispute_lost'). All of the item's
 * price (or rent) went back to the payer: whatever else is held is let go and the item ends as refunded. Otherwise
 * the pause the dispute made ends: an earlier problem of the two is theirs again; else the item goes back to where it
 * stood (recorded, once it was confirmed, with its money settled and its payout on again). Never throws.
 */
async function disputeClosed(row, { payment, won }) {
  try {
    const rail = money().rail();
    const stillDisputed = async (dispatch) => (rail ? (await rail.paymentsOf(dispatch)).some((one) => one.payment_status === 'disputed') : false);
    const proof = { ...(row.completion_proof || {}), resolved: { by: 'system', outcome: won ? 'dispute_won' : 'dispute_lost', at: new Date().toISOString() } };
    if (payment?.payment_status === 'refunded_full' && same(payment.id, row.payment_id)) {
      if (['needs_attention', 'confirmed', 'recorded'].includes(row.status)) {
        await money().giveBackAll(row).catch((err) => logger.warn('dispatch.goods.dispute_rest_not_given_back', { dispatchId: row.id, error: err.message }));
        await store.transition(row.id, ['needs_attention', 'confirmed', 'recorded'], 'refunded', { actor: 'system', completion_proof: proof });
        await floor.endFloor(row.id);
      }
      return;
    }
    if (row.status === 'recorded') {
      // A redelivery after the move succeeded and settlement failed: finish settling once nothing is still disputed.
      if (!(await stillDisputed(row))) await settleRecorded(row);
      return;
    }
    const problem = row.completion_proof?.problem;
    if (row.status !== 'needs_attention' || problem?.kind !== 'dispute') return;
    // Keep the item paused if another payment on it (e.g. rent or deposit) is still under dispute.
    if (await stillDisputed(row)) return;
    if (problem.earlier) {
      let now = row;
      for (let attempt = 0; attempt < 3 && now.status === 'needs_attention' && now.completion_proof?.problem?.kind === 'dispute' && now.completion_proof?.problem?.earlier; attempt += 1) {
        try {
          now = await saveProof(now, { ...now.completion_proof, problem: now.completion_proof.problem.earlier });
          return;
        } catch (err) {
          if (err?.code !== 'INVALID_STATE') throw err;
          now = (await store.readDispatch(row.id)) || now;
        }
      }
      return;
    }
    const to = row.confirmed_at ? 'recorded' : stoodAt(row);
    const moved = await store.transition(row.id, ['needs_attention'], to, { actor: 'system', completion_proof: proof });
    if (to === 'recorded') await settleRecorded(moved.dispatch);
  } catch (err) {
    logger.error('dispatch.goods.dispute_not_closed', { dispatchId: row.id, error: err.message });
  }
}

/**
 * POST /goods/:id/resolve. The two people end a problem themselves, without the team, in the two ways that cannot
 * take anything from the one who did not ask:
 *
 *   `sorted`     "it's fine after all": the item goes back to where it stood (booked, out, reported back) and carries
 *                on from there by the usual taps. It moves no money itself: a capture is still only the payer's own
 *                "Picked up", the owner's "Returned fine", or the clock after them. A problem reported after the
 *                capture is closed, and the payout it held goes on. Only the person whose money it is may say so: the
 *                one who pays for a paid item, the owner for a free or lent one.
 *   `give_back`  "call it off": every card hold is released and anything captured is refunded in full, then the item
 *                is closed. Only the person who would have been paid may say so (the owner); for a free or lent item,
 *                either of the two.
 *
 * Anything in between (part of a deposit kept) is the deposit proposal, or the Pantopus team's.
 * @returns {Promise<object>} the Dispatch row
 */
async function resolve({ user, dispatchId, outcome }) {
  const party = await partyOf(user, dispatchId);
  const { row } = party;
  const paid = isPaid(row.route_mode);
  if (!['sorted', 'give_back'].includes(outcome)) throw fail(400, 'VALIDATION', 'Choose how it ended.', { field: 'outcome' });
  if (row.status !== 'needs_attention') {
    // Done already. A payout a first try left held is let go now (the status first, then the release).
    if (outcome === 'sorted' && paid && ['recorded', 'confirmed'].includes(row.status) && row.completion_proof?.resolved?.outcome === 'sorted') {
      await settleRecorded(row);
    }
    if (['scheduled', 'changed', 'in_motion', 'reported_done', 'confirmed', 'recorded', 'cancelled', 'refunded'].includes(row.status) && row.completion_proof?.resolved) return row;
    throw invalidState(row.id);
  }
  // A bank's dispute is decided by the bank and the Pantopus team, never by a tap here.
  if (row.completion_proof?.problem?.kind === 'dispute') throw invalidState(row.id, "The card's bank is looking at this payment. The Pantopus team will be in touch.");
  const confirmedBefore = Boolean(row.confirmed_at);
  const note = { by: party.side, outcome, at: new Date().toISOString() };
  const proof = { ...(row.completion_proof || {}), resolved: note, call_off: undefined };

  if (outcome === 'sorted') {
    if (paid ? party.side !== 'other' : party.side !== 'owner') throw notFound();
    // The status first, then the release: a move that fails never leaves a payout going out on a paused item.
    const to = confirmedBefore ? 'recorded' : stoodAt(row);
    const moved = await store.transition(row.id, ['needs_attention'], to, { actor: 'system', completion_proof: proof });
    // Confirmed before the pause: what its first confirm may have left unsettled (the deposit) is settled before any
    // held payout goes on. Where it only goes back to where it stood there is nothing to let go yet.
    if (paid && to === 'recorded') await settleRecorded(moved.dispatch).catch((err) => logger.warn('dispatch.goods.unfreeze_later', { dispatchId: row.id, error: err.message }));
    if (!moved.replayed) {
      await notices.update(moved.dispatch, party.side === 'owner' ? 'other' : 'owner', { key: `sorted:${note.at}`, title: 'Sorted',
        body: `The problem with the ${notices.titleOf(row)} was settled between you. It carries on where it was.` });
    }
    return moved.dispatch;
  }

  if (paid && party.side !== 'owner') throw notFound();
  // The money first: nothing is closed with a card still held or a payment still kept. Whether anything had been
  // taken (and so is refunded) is read from the payments themselves, so a second try ends the same way as the first.
  const gaveBack = paid ? await money().giveBackAll(row, 'payee_gave_back') : { refunded: false };
  const moved = await store.transition(row.id, ['needs_attention'], gaveBack.refunded ? 'refunded' : 'cancelled', { actor: 'system', completion_proof: proof });
  await floor.endFloor(row.id);
  if (!moved.replayed) {
    await notices.update({ ...moved.dispatch, accepted_fulfiller_id: row.accepted_fulfiller_id }, party.side === 'owner' ? 'other' : 'owner', {
      key: 'gave-back', title: 'Called off',
      body: `The ${notices.titleOf(row)} was called off.${paid ? ' Everything paid or held on the card is being given back in full.' : ''}`,
    });
  }
  return moved.dispatch;
}

// ── A rental's deposit, when something is wrong ─────────────

const depositDigest = (row, keptCents) => require('crypto').createHash('sha256').update(`dispatch-deposit:v1:${row.id}:${row.deposit_cents}:${keptCents}`).digest('hex');

/**
 * POST /goods/:id/deposit { kept_cents, media_file_ids?, notes? }. The owner of a rental that needs attention proposes
 * to keep the deposit, or a part of it, with photos. Nothing moves: the renter accepts it, or the Pantopus team decides.
 * @returns {Promise<object>} the Dispatch row
 */
async function proposeDeposit({ user, dispatchId, keptCents, mediaFileIds = [], notes = null }) {
  const party = await partyOf(user, dispatchId);
  const { row } = party;
  if (party.side !== 'owner' || row.route_mode !== 'item_rent' || !(row.deposit_cents > 0)) throw notFound();
  // Only over a problem that came up once it was out, and never over a bank's dispute (the team decides that one).
  if (!depositSettleable(row)) throw invalidState(row.id);
  const kept = Number(keptCents);
  if (!Number.isSafeInteger(kept) || kept < 100 || kept > row.deposit_cents) {
    throw fail(400, 'VALIDATION', 'Choose an amount up to the deposit.', { field: 'kept_cents' });
  }
  // A part only while the payment rail pays a part out (money.KEEPS_PART); else the whole, or the Pantopus team.
  if (kept !== row.deposit_cents && !money().KEEPS_PART) {
    throw fail(400, 'VALIDATION', 'The deposit can be kept whole here. For a part of it, leave it to the Pantopus team.', { field: 'kept_cents' });
  }
  const media = await photoIds(user, mediaFileIds);
  if (!media.length && !(row.completion_proof?.after?.media_file_ids || []).length) throw photosRequired(row.id);
  const proof = { ...(row.completion_proof || {}), deposit_proposal: { by: 'owner', kept_cents: kept, at: new Date().toISOString(), media_file_ids: media, notes: noteOf(notes), terms_digest: depositDigest(row, kept) } };
  const saved = await saveProof(row, proof);
  await notices.update(saved, 'other', { key: `deposit-proposed:${kept}`, title: 'About your deposit',
    body: `The owner of the ${notices.titleOf(row)} asks to keep part of the deposit. Have a look and agree, or leave it to the Pantopus team.` });
  return saved;
}

/**
 * POST /goods/:id/deposit { accept, terms_digest }. The renter answers the owner's proposal. Agreeing binds to the
 * exact amount shown: the item is confirmed, the rent captured, that part of the deposit kept and the rest given back.
 * @returns {Promise<object>} the Dispatch row
 */
async function answerDeposit({ user, dispatchId, accept, termsDigest = null }) {
  const party = await partyOf(user, dispatchId);
  const { row } = party;
  if (party.side !== 'other' || row.route_mode !== 'item_rent') throw notFound();
  const proposal = row.completion_proof?.deposit_proposal;
  // An agreement that stopped half way (back where it stood, the deposit decided, not yet confirmed) is finished here.
  if (accept === true && ['in_motion', 'reported_done'].includes(row.status) && row.completion_proof?.deposit?.decided_by === 'agreed') {
    await money().captureMain(row);
    const finished = await store.transition(row.id, [row.status], 'confirmed', { actor: 'system' });
    return record(finished.dispatch);
  }
  if (row.status !== 'needs_attention' || !proposal || proposal.declined_at) {
    if (['confirmed', 'recorded'].includes(row.status)) return row;
    throw invalidState(row.id);
  }
  // A proposal made before a bank opened a dispute, or on a rental that never went out, is not for the two to settle.
  if (!depositSettleable(row)) throw invalidState(row.id);
  if (accept !== true) {
    const saved = await saveProof(row, { ...row.completion_proof, deposit_proposal: { ...proposal, declined_at: new Date().toISOString() } });
    await notices.update(saved, 'owner', { key: `deposit-declined:${proposal.kept_cents}`, title: 'They did not agree',
      body: 'The Pantopus team will look at the deposit. Nothing is taken or given back until then.' });
    return saved;
  }
  if (!sameDigest(termsDigest, proposal.terms_digest) || !sameDigest(proposal.terms_digest, depositDigest(row, proposal.kept_cents))) {
    throw fail(409, 'TERMS_CHANGED', 'The amount changed since you looked. Check it and agree again.', { dispatchId: row.id });
  }
  const { deposit_proposal: _proposal, ...rest } = row.completion_proof;
  const proof = { ...rest, deposit: { outcome: proposal.kept_cents >= row.deposit_cents ? 'kept_all' : 'kept_part', kept_cents: proposal.kept_cents, decided_by: 'agreed', at: new Date().toISOString() } };
  // Nothing is confirmed over a card that couldn't be charged, and the rail takes nothing while a problem is open.
  // So: back to where it stood (the agreement kept on the row), the rent taken, and only then confirmed. If the rent
  // cannot be taken, it is paused again for the Pantopus team and nothing is confirmed.
  const resumed = (await store.transition(row.id, ['needs_attention'], stoodAt(row), { actor: 'system', completion_proof: proof })).dispatch;
  try {
    await money().captureMain(resumed);
  } catch (err) {
    await money().freeze(resumed).catch(() => {});
    await store.transition(resumed.id, [resumed.status], 'needs_attention', { actor: 'system', completion_proof: { ...row.completion_proof, deposit_agreed: proof.deposit } })
      .catch((moveErr) => logger.error('dispatch.goods.not_paused_again', { dispatchId: row.id, error: moveErr.message }));
    throw err;
  }
  const moved = await store.transition(resumed.id, [resumed.status], 'confirmed', { actor: 'system', completion_proof: proof });
  const done = await record(moved.dispatch);
  if (!moved.replayed) {
    await notices.update(done, 'owner', { key: 'deposit-agreed', title: 'Agreed', body: `They agreed. That part of the deposit for the ${notices.titleOf(row)} is yours and the rest goes back to them.` });
  }
  return done;
}

module.exports = {
  ATTENTION_KINDS, partyOf, handoff, cancel, reopen, finishPickup, unfreezeUnlessPaused, stoodAt, disputed, disputeClosed, settleRecorded, askWindow, answerWindow, attention, resolve, endBetween, endForBlock, proposeDeposit, answerDeposit, depositDigest,
  record, saveProof, proofWith,
};
