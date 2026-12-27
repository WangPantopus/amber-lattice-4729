'use strict';

/**
 * Offers on an item (Real-World Dispatch, Stage 2, Sub-Wave 2C). An offer is a `DispatchInvite` row of the person who
 * wants the item, written through the database's own functions:
 *
 *   makeOffer   the person's invite (inserted `sent`), then `transition_dispatch` with the `invite` key makes it
 *               `quoted` and the item `offers_ready`. An offer under the owner's floor never becomes a row: it is
 *               answered at once, kindly, and the owner never hears of it (floor.js).
 *   withdraw    the person takes their own offer back (`declined`: the owner never reads it again)
 *   approve     the owner's one tap, bound to the offer's `terms_digest` (D2-INV-5). A free or lent item is booked at
 *               once (`approve_dispatch_quote`, then `scheduled`). A paid one is only noted as approved (`deal`): the
 *               database's approval, which releases everyone else, runs when every card hold is authorized
 *               (money.js), so a card that fails or a person who never pays releases nobody.
 *   decline     the owner passes on one offer, no reason asked; the person is told kindly
 *
 * Nothing here returns a count of offers, of people turned away, or of people who looked, to anyone.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const sealing = require('../sealing');
const store = require('../store');
const flag = require('../flag');
const { fail, notFound, unavailable, invalidState, isUuid, same } = require('../errors');
const { LIMITS, isPaid, comesBack, pickupDays, feeOf } = require('./policy');
const scope = require('./scope');
const slots = require('./slots');
const floor = require('./floor');
const people = require('./people');
const notices = require('./notices');
const { itemTermsDigest, sameDigest } = require('./digest');

const HOUR = 60 * 60 * 1000;
const OPEN = ['routing', 'offers_ready'];

const notOpen = (dispatchId) => fail(409, 'NOT_OPEN', "This isn't taking offers any more.", { dispatchId });
const offerNotOpen = (dispatchId) => fail(409, 'OFFER_NOT_OPEN', "That offer isn't open any more.", { dispatchId });
const termsChanged = (dispatchId) => fail(409, 'TERMS_CHANGED', 'The terms changed since you looked. Check them and approve again.', { dispatchId });
const tooSoon = (retryAt, dispatchId) => fail(409, 'OFFER_TOO_SOON', 'You can make another offer under the asking price a little later, or offer the asking price now.', { dispatchId, details: { retry_at: retryAt } });

const lapsed = (invite, now = Date.now()) => Boolean(invite.expires_at) && Date.parse(invite.expires_at) <= now;
const standing = (invite) => invite && (invite.status === 'accepted' || (['sent', 'quoted'].includes(invite.status) && !lapsed(invite)));

// ── The item's own notes (scope_packet's server keys) ────────

/**
 * Rewrites the item's packet from what it holds now, and other plain columns with it. The row is written only if it
 * has not moved since it was read (its `updated_at`), and read again and tried once more when it has: two writers
 * never lose each other's note. `change(packet)` answers the new packet, or null for "nothing to write".
 * @returns {Promise<object>} the Dispatch row as it now is
 */
async function rewrite(row, change, columns = {}) {
  let current = row;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const next = change({ ...(current.scope_packet || {}) }, current);
    if (!next) return current;
    const { data, error } = await supabaseAdmin.from('Dispatch')
      .update({ scope_packet: next, ...(typeof columns === 'function' ? columns(current) : columns), updated_at: new Date().toISOString() })
      .eq('id', current.id).eq('updated_at', current.updated_at).select('*').maybeSingle();
    if (error) {
      logger.error('dispatch.goods.packet_not_saved', { dispatchId: row.id, error: error.message, code: error.code });
      throw unavailable();
    }
    if (data) return data;
    current = await store.readDispatch(row.id);
    if (!current) throw notFound();
  }
  throw unavailable();
}

/** The open offers of an item that still stand: `quoted`, not past their time. */
async function openOffers(dispatchId) {
  return (await store.invitesOf([dispatchId])).filter((invite) => invite.candidate_type === 'person' && invite.status === 'quoted' && !lapsed(invite));
}

/** `offers_ready` → `routing` when no offer waits any more. Never throws for "one still does". */
async function settle(row) {
  if (row.status !== 'offers_ready' || row.accepted_fulfiller_id) return row;
  // eslint-disable-next-line global-require
  return require('./items').backToRouting(row);
}

// ── Making an offer ──────────────────────────────────────────

/** What a person would give and when, by the item's mode. → { amountCents, depositCents, window } or throws. */
function termsOf(row, { amountCents, window, days }, zone) {
  const terms = row.scope_packet.terms || {};
  const offered = slots.slotsFor(terms.pickup_windows || [], zone, { days: pickupDays(row.route_mode) });
  const slot = slots.findSlot(offered, window);
  if (!slot) throw fail(400, 'WINDOW_NOT_OFFERED', 'Choose one of the pickup times shown.', { field: 'window', dispatchId: row.id });
  if (comesBack(row.route_mode)) {
    const wanted = days == null ? 1 : Number(days);
    if (!Number.isInteger(wanted) || wanted < 1 || wanted > (Number(terms.max_days) || 1)) {
      throw fail(400, 'RENTAL_TOO_LONG', `This can be out for up to ${Number(terms.max_days) || 1} ${Number(terms.max_days) > 1 ? 'days' : 'day'}.`, { field: 'days' });
    }
    const out = slots.outAndBack(slot, wanted, zone);
    // A card hold lasts seven days: a paid rental is back, with a day to confirm it, inside that.
    if (row.route_mode === 'item_rent' && Date.parse(out.end_at) > Date.now() + LIMITS.paid_back_within_days * 24 * HOUR) {
      throw fail(400, 'RENTAL_TOO_LONG', 'Choose an earlier pickup or fewer days: it must be back within five and a half days from now.', { field: 'days' });
    }
    return {
      amountCents: row.route_mode === 'item_rent' ? wanted * Number(terms.rent_day_cents) : 0,
      depositCents: row.route_mode === 'item_rent' ? Number(terms.deposit_cents) || 0 : 0,
      window: { start_at: out.start_at, end_at: out.end_at, label: out.label, pickup_end_at: out.pickup_end_at, days: wanted },
    };
  }
  if (row.route_mode === 'item_sale') {
    const amount = Number(amountCents);
    if (!Number.isSafeInteger(amount) || amount < LIMITS.min_price_cents || amount > LIMITS.max_price_cents) {
      throw fail(400, 'VALIDATION', 'Offer an amount between $5 and $5,000.', { field: 'amount_cents' });
    }
    return { amountCents: amount, depositCents: 0, window: { start_at: slot.start_at, end_at: slot.end_at, label: slot.label } };
  }
  return { amountCents: 0, depositCents: 0, window: { start_at: slot.start_at, end_at: slot.end_at, label: slot.label } };
}

/** The person's invite on the item: theirs from before (whatever became of it), or a new one, `sent`. */
async function inviteOf(row, userId) {
  const existing = await store.inviteFor(row.id, userId);
  if (existing) {
    // One left `sent` by a call that stopped half way is given time again (the database refuses a lapsed one).
    if (existing.status === 'sent') {
      const { error: keepError } = await supabaseAdmin.from('DispatchInvite').update({ expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString() })
        .eq('id', existing.id).eq('status', 'sent');
      if (keepError) throw unavailable();
    }
    return existing;
  }
  const { data, error } = await supabaseAdmin.from('DispatchInvite')
    .insert({ dispatch_id: row.id, candidate_type: 'person', candidate_id: userId, status: 'sent', expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString() })
    .select('*').maybeSingle();
  if (!error && data) return data;
  // Two taps at once: the other one made it.
  if (error?.code === '23505') {
    const again = await store.inviteFor(row.id, userId);
    if (again) return again;
  }
  // The database's own guard: the item stopped taking offers a moment ago.
  if (error?.code === 'PT409') throw notOpen(row.id);
  logger.error('dispatch.goods.offer_not_started', { dispatchId: row.id, error: error?.message, code: error?.code });
  throw unavailable();
}

/**
 * POST /goods/:id/offers.
 * @returns {Promise<{ made: boolean, turnedAway: boolean, row: object, invite: object|null, retryAt?: string|null }>}
 *   `turnedAway`: under the owner's floor. Nothing was written to the item; the owner is not told.
 */
async function makeOffer(input) {
  const turn = { rule: null };
  try {
    return await tryOffer(input, turn);
  } catch (err) {
    // It failed, and nothing was said about the price: sending it again at once isn't a second try.
    if (turn.rule && !(err?.statusCode < 500)) await floor.giveTurnBack(turn.rule, input.user.id);
    throw err;
  }
}
async function tryOffer({ user, dispatchId, amountCents = null, window = null, days = null }, turn) {
  const row = await store.readDispatch(dispatchId);
  if (!row || !scope.isOffer(row) || row.status === 'drafting') throw notFound();
  if (same(row.origin_user_id, user.id)) throw fail(409, 'OWN_ITEM', 'This one is yours.', { dispatchId: row.id });
  if (isPaid(row.route_mode) && !(await flag.paidGoodsFor(user))) throw notFound();
  if (await people.blocked(user.id, row.origin_user_id)) throw notFound();
  if (!OPEN.includes(row.status) || row.accepted_fulfiller_id) throw notOpen(row.id);
  await people.assertAdult(user.id);
  await people.homeOf(user.id);
  const place = (await people.placesOf([row.home_id])).get(people.key(row.home_id));
  if (!place) throw notOpen(row.id);
  const wanted = termsOf(row, { amountCents, window, days }, place.zone);
  const digest = itemTermsDigest({
    dispatchId: row.id, routeMode: row.route_mode, version: row.scope_packet.terms?.version, payerId: user.id, payeeId: row.origin_user_id,
    amountCents: wanted.amountCents, depositCents: wanted.depositCents, startAt: wanted.window.start_at, endAt: wanted.window.end_at,
  });

  const earlier = await store.inviteFor(row.id, user.id);
  if (earlier && earlier.status === 'quoted' && !lapsed(earlier)) {
    // The same offer sent twice answers the first.
    if (sameDigest(earlier.terms_digest, digest)) return { made: false, turnedAway: false, row, invite: earlier };
    throw fail(409, 'OFFER_EXISTS', 'You already have an offer on this. Take it back to make another.', { dispatchId: row.id });
  }

  if (row.route_mode === 'item_sale') {
    const ask = Number(row.scope_packet.terms?.ask_cents) || 0;
    let rule = await floor.readFloor(row.id);
    if (wanted.amountCents < ask) {
      // After an offer was turned away (by the floor, or by the owner), another under the asking price waits a while:
      // the floor cannot be found by trying.
      const declinedByOwner = earlier?.status === 'declined' && (row.scope_packet.owner_declined || []).some((id) => same(id, earlier.id));
      const waits = [floor.offerAgainAt(rule, user.id),
        // Nor by going down: after one they took back themself, a lower one waits as long.
        earlier?.status === 'declined' && !declinedByOwner && wanted.amountCents < Number(earlier.quote_cents) && earlier.responded_at
          ? new Date(Date.parse(earlier.responded_at) + LIMITS.retry_under_ask_hours * HOUR).toISOString() : null,
        declinedByOwner && earlier.responded_at ? new Date(Date.parse(earlier.responded_at) + LIMITS.owner_decline_wait_hours * HOUR).toISOString() : null]
        .filter((at) => at && Date.parse(at) > Date.now()).sort();
      if (waits.length) throw tooSoon(waits[waits.length - 1], row.id);
      // One price at a time, noted before it is judged.
      rule = rule && await floor.takeTurn(rule, user.id);
      turn.rule = rule;
      if (!rule) throw fail(409, 'OFFER_TOO_SOON', 'One offer at a time. Try again in a few seconds.', { dispatchId: row.id, details: { retry_at: new Date(Date.now() + 5000).toISOString() } });
      if (floor.offerAgainAt(rule, user.id)) throw tooSoon(floor.offerAgainAt(rule, user.id), row.id);
    }
    if (wanted.amountCents < floor.floorCents(rule, ask)) {
      await floor.noteTurnedAway(rule, user.id);
      return { made: false, turnedAway: true, row, invite: null, retryAt: new Date(Date.now() + LIMITS.retry_under_ask_hours * HOUR).toISOString() };
    }
  }

  if ((await openOffers(row.id)).length >= LIMITS.open_offers) {
    throw fail(409, 'OFFERS_FULL', 'The owner has enough offers to look at for now. Try again a little later.', { dispatchId: row.id });
  }
  const invite = await inviteOf(row, user.id);
  let moved;
  try {
    moved = await store.transition(row.id, OPEN, 'offers_ready', {
      actor: 'candidate',
      actor_id: user.id,
      invite: {
        // The row's amount holds the deposit too (policy.feeOf reads the rent back out).
        id: invite.id, quote_cents: wanted.amountCents + wanted.depositCents, deposit_cents: wanted.depositCents, proposed_window: wanted.window,
        terms_digest: digest, expires_at: new Date(Date.now() + LIMITS.offer_hours * HOUR).toISOString(),
      },
    });
  } catch (err) {
    // The item closed, went to someone, or lapsed between the read and the write: one answer for all.
    if (err?.refusal) throw notOpen(row.id);
    throw err;
  }
  let saved = moved.dispatch;
  // The owner changed it between the read and the write: this offer is for something that isn't so any more, and nobody could accept it.
  if (saved.scope_packet?.terms?.version !== row.scope_packet.terms?.version) {
    await endInvite(invite, 'expired');
    await settle((await store.readDispatch(row.id)) || saved);
    throw fail(409, 'TERMS_CHANGED', 'The owner just changed something about it. Look at it again before you offer.', { dispatchId: row.id });
  }
  // An offer made again on the same invite is a new offer: the owner's earlier "no" no longer describes it (else
  // taking this one back would read as the owner's, and hold a day's wait against the buyer's own withdrawal).
  if ((saved.scope_packet?.owner_declined || []).some((id) => same(id, invite.id))) {
    saved = await rewrite(saved, (packet) => ({ ...packet, owner_declined: (packet.owner_declined || []).filter((id) => !same(id, invite.id)) }))
      .catch((err) => { logger.warn('dispatch.goods.owner_declined_not_cleared', { dispatchId: row.id, error: err.message }); return saved; });
  }
  await notices.offerMade(saved, { ...invite, ...(moved.invite || {}), quote_cents: wanted.amountCents, proposed_window: wanted.window, terms_digest: digest });
  return { made: true, turnedAway: false, row: saved, invite: moved.invite || (await store.readInvite(invite.id)) };
}

// ── Taking one back, passing on one ──────────────────────────

/** Ends an open invite (`sent` / `quoted`) as `status`, only from the status read. → the row, or null when it had moved. */
async function endInvite(invite, status) {
  const { data, error } = await supabaseAdmin.from('DispatchInvite').update({ status, responded_at: new Date().toISOString() })
    .eq('id', invite.id).in('status', ['sent', 'quoted']).select('*');
  if (error) {
    logger.error('dispatch.goods.offer_not_ended', { inviteId: invite.id, error: error.message, code: error.code });
    throw unavailable();
  }
  return data?.[0] || null;
}

/**
 * The owner's approval of a paid offer is taken back or runs out: the note goes, the sealed access note with it, and
 * any card hold made for it is let go. → the row
 */
async function clearDeal(row, why) {
  if (!row.scope_packet?.deal) return row;
  const deal = row.scope_packet.deal;
  // The hold first: an approval is never forgotten while a card is still held for it.
  // eslint-disable-next-line global-require
  if (isPaid(row.route_mode)) await require('./money').releaseDeal(row, why);
  const cleared = await rewrite(row, (packet) => {
    if (!packet.deal || !same(packet.deal.invite_id, deal.invite_id)) return null;
    delete packet.deal;
    return packet;
  }, (current) => (current.accepted_fulfiller_id ? {} : { access_kind: null, access_grant_encrypted: null, access_valid_from: null, access_expires_at: null }));
  return cleared;
}

/** DELETE /goods/:id/offers/mine. The person takes their own offer back. → { row, invite } */
async function withdraw({ user, dispatchId }) {
  let row = await store.readDispatch(dispatchId);
  if (!row || !scope.isOffer(row)) throw notFound();
  const invite = await store.inviteFor(row.id, user.id);
  if (!invite || invite.status === 'declined') throw notFound();
  if (!['sent', 'quoted'].includes(invite.status)) throw offerNotOpen(row.id);
  const wasApproved = same(row.scope_packet?.deal?.invite_id, invite.id);
  // The offer ends FIRST, under its own status: a card hold that is authorized at this very moment then finds no
  // offer to book (the database refuses a declined one) and is let go, instead of booking the item for someone who
  // took their offer back. If the booking won the race, there is no offer left to take back: they call the pickup off.
  const ended = await endInvite(invite, 'declined');
  if (!ended) throw offerNotOpen(row.id);
  if (wasApproved) row = await clearDeal((await store.readDispatch(row.id)) || row, 'withdrawn');
  row = await settle((await store.readDispatch(row.id)) || row);
  // Only an owner who had approved it hears: their item is simply up again. Any other offer taken back says nothing.
  if (wasApproved) {
    await notices.update(row, 'owner', {
      key: `approval-fell-through:${invite.id}`, title: 'That pickup fell through',
      body: `The person you approved for the ${notices.titleOf(row)} didn't go ahead. It is still up.`,
    });
  }
  return { row, invite: ended };
}

/** POST /goods/:id/offers/:offerId/decline. The owner passes on one offer; no reason is asked or kept. → the row */
async function decline({ user, dispatchId, offerId }) {
  // eslint-disable-next-line global-require
  let row = await require('./items').own(dispatchId, user.id);
  const invite = isUuid(offerId) ? await store.readInvite(offerId) : null;
  if (!invite || !same(invite.dispatch_id, row.id) || invite.status !== 'quoted') throw offerNotOpen(row.id);
  const wasApproved = same(row.scope_packet?.deal?.invite_id, invite.id);
  // Whose "no" it was is the item's own note (the invite row only says it ended), written before the offer ends so
  // the person never reads their own "took it back" for a moment.
  row = await rewrite(row, (packet) => ({ ...packet, owner_declined: [...new Set([...(packet.owner_declined || []), invite.id])].slice(-50) }));
  // The offer ends first, as in withdraw: a hold authorized at this moment finds nothing to book.
  const ended = await endInvite(invite, 'declined');
  if (!ended) throw offerNotOpen(row.id);
  if (wasApproved) row = await clearDeal((await store.readDispatch(row.id)) || row, 'owner_declined');
  row = await settle((await store.readDispatch(row.id)) || row);
  await notices.offerEnded(row, invite, 'declined');
  return row;
}

/**
 * Every open offer of an item ends (the item changed, or lapsed): `expired`, and an approval not yet paid is undone.
 * → the invites that were ended, for their notices
 */
async function endOpenOffers(row, why) {
  const open = (await store.invitesOf([row.id])).filter((invite) => ['sent', 'quoted'].includes(invite.status));
  const ended = [];
  // The offers first, then the approval's note and its holds (see withdraw).
  for (const invite of open) {
    const done = await endInvite(invite, 'expired');
    if (done && invite.status === 'quoted') ended.push(done);
  }
  const now = (await store.readDispatch(row.id)) || row;
  if (now.scope_packet?.deal && !now.accepted_fulfiller_id) await clearDeal(now, why);
  return ended;
}

/** Whether an offer was made on the item as it stands now: its digest is the one these terms give. */
const madeOn = (row, invite) => sameDigest(invite.terms_digest, itemTermsDigest({
  dispatchId: row.id, routeMode: row.route_mode, version: row.scope_packet.terms?.version, payerId: invite.candidate_id, payeeId: row.origin_user_id,
  amountCents: feeOf(row.route_mode, invite.quote_cents, invite.deposit_cents), depositCents: invite.deposit_cents || 0,
  startAt: invite.proposed_window?.start_at, endAt: invite.proposed_window?.end_at,
}));

/** After a change: the offers made on terms that don't stand any more end, with an approval of one. → the invites that were ended */
async function endStaleOffers(row, why) {
  const ended = [];
  for (const invite of (await store.invitesOf([row.id])).filter((one) => one.candidate_type === 'person' && one.status === 'quoted' && !madeOn(row, one))) {
    const done = await endInvite(invite, 'expired');
    if (done) ended.push(done);
  }
  const now = (await store.readDispatch(row.id)) || row;
  if (ended.some((invite) => same(invite.id, now.scope_packet?.deal?.invite_id)) && !now.accepted_fulfiller_id) await clearDeal(now, why);
  return ended;
}

// ── The owner's one tap ──────────────────────────────────────

/** When the address and the note are open: from 12 hours before the pickup starts to 2 hours after it ends (or 12 after the day it is due back). */
function accessWindow(routeMode, window) {
  const start = Date.parse(window.start_at);
  const end = Date.parse(window.end_at);
  return {
    access_valid_from: new Date(start - 12 * HOUR).toISOString(),
    access_expires_at: new Date(end + (comesBack(routeMode) ? 12 : 2) * HOUR).toISOString(),
  };
}

/** The four access columns for an approval. Throws ACCESS_KEY_MISSING for a note on a server without the key. */
function accessFor(row, invite, { accessKind = null, accessInstructions = null }) {
  const note = typeof accessInstructions === 'string' ? accessInstructions.trim() : '';
  if (note.length > sealing.MAX_NOTE) throw fail(400, 'VALIDATION', `Keep the note under ${sealing.MAX_NOTE} characters.`, { field: 'access_instructions' });
  const kind = scope.ACCESS_KINDS.includes(accessKind) ? accessKind : row.scope_packet.terms?.access_kind || 'porch_pickup';
  return {
    access_kind: kind,
    access_grant_encrypted: note ? sealing.seal(note, row.id) : null,
    ...accessWindow(row.route_mode, invite.proposed_window),
  };
}

/** Whoever at their home joined the search it came from hears that something is reserved (services/deals/household.js); without that switch, nobody. */
// eslint-disable-next-line global-require
const atHomeOf = (userId) => require('../../deals/household').heardYes(userId);

/**
 * The database's approval and the move to `scheduled`, for an offer whose every condition is met (a free or lent
 * item at the owner's tap; a paid one once every hold is authorized). Safe to repeat: each step answers a repeat.
 * @param {object} row       the Dispatch row
 * @param {object} invite    the offer
 * @param {object} access    the four access columns, or null to keep what the row holds
 * @param {object} [patch]   more columns for the move (the payment ids)
 * @returns {Promise<object>} the Dispatch row, `scheduled`
 */
async function book(row, invite, access, patch = {}) {
  const { data, error } = await supabaseAdmin.rpc('approve_dispatch_quote', {
    p_dispatch_id: row.id, p_invite_id: invite.id, p_origin_user_id: row.origin_user_id, p_expected_terms_digest: invite.terms_digest,
  });
  if (error) {
    logger.error('dispatch.goods.approve_failed', { dispatchId: row.id, error: error.message, code: error.code });
    throw unavailable();
  }
  if (!data?.ok) {
    const code = data?.error;
    if (code === 'TERMS_CHANGED') throw termsChanged(row.id);
    if (['INVITE_NOT_FOUND', 'INVITE_EXPIRED', 'BLOCKED'].includes(code)) throw offerNotOpen(row.id);
    if (code === 'ALREADY_APPROVED') throw fail(409, 'ALREADY_APPROVED', 'You already approved another offer for this.', { dispatchId: row.id });
    throw store.refusalOf(data, row.id);
  }
  // The approval's own note is done with: the booking is the row's fulfiller now.
  // (And so is what others wanted to know about it.)
  const { deal: _deal, asks: _asks, ...packet } = data.dispatch.scope_packet || {};
  const moved = await store.transition(row.id, ['offers_ready'], 'scheduled', { actor: 'system', scope_packet: packet, ...(access || {}), ...patch });
  const booked = moved.dispatch;
  if (!data.replayed) {
    await Promise.all((data.notify_released || []).map((closed) => notices.offerEnded(booked, { id: closed.invite_id, candidate_id: closed.candidate_id }, 'went_elsewhere')));
  }
  if (!moved.replayed) {
    const names = await people.shortNames([booked.origin_user_id, invite.candidate_id]);
    await notices.scheduled(booked, invite, { ownerName: names.get(people.key(booked.origin_user_id)) || 'the owner', otherName: names.get(people.key(invite.candidate_id)) || 'Someone' });
    await floor.endFloor(booked.id);
    // What they were watching for is found.
    // eslint-disable-next-line global-require
    await require('./wants').found(invite.candidate_id, booked).catch((err) => logger.warn('dispatch.goods.watch_not_closed', { error: err.message }));
    atHomeOf(invite.candidate_id);
  }
  return booked;
}

/**
 * POST /goods/:id/offers/:offerId/approve. The owner approves one offer, bound to the digest they were shown.
 * @returns {Promise<object>} the Dispatch row: `scheduled` (a free or lent item), or still `offers_ready` with the
 *   approval noted and the person asked to pay (a paid one)
 */
async function approve({ user, dispatchId, offerId, termsDigest, accessKind = null, accessInstructions = null }) {
  // eslint-disable-next-line global-require
  const row = await require('./items').own(dispatchId, user.id);
  const invite = isUuid(offerId) ? await store.readInvite(offerId) : null;
  if (!invite || !same(invite.dispatch_id, row.id) || ['declined', 'sent'].includes(invite.status)) throw offerNotOpen(row.id);
  // A repeat of an approval that went through answers the item as it is.
  if (invite.status === 'accepted' && same(row.accepted_fulfiller_id, invite.candidate_id) && sameDigest(termsDigest, invite.terms_digest)) {
    // One that stopped between the approval and the booking is finished here (a paid one keeps the access it noted).
    if (row.status !== 'offers_ready') return row;
    return book(row, invite, isPaid(row.route_mode) ? null : accessFor(row, invite, { accessKind, accessInstructions }));
  }
  if (!OPEN.includes(row.status) || row.accepted_fulfiller_id) throw invalidState(row.id);
  if (invite.status !== 'quoted' || lapsed(invite)) throw offerNotOpen(row.id);
  // The digest they were shown is this offer's, and this offer was made on the item as it stands now.
  if (!sameDigest(termsDigest, invite.terms_digest) || !madeOn(row, invite)) throw termsChanged(row.id);
  if (await people.blocked(user.id, invite.candidate_id)) throw offerNotOpen(row.id);
  if (Date.parse(invite.proposed_window?.end_at) <= Date.now()) throw offerNotOpen(row.id);

  const deal = row.scope_packet.deal;
  if (deal) {
    if (same(deal.invite_id, invite.id)) return row;
    throw fail(409, 'ALREADY_APPROVED', 'You already approved an offer. Pass on it first to approve another.', { dispatchId: row.id });
  }
  const access = accessFor(row, invite, { accessKind, accessInstructions });

  if (!isPaid(row.route_mode)) return book(row, invite, access);

  // A paid item: the approval is noted, the person has a day to put the hold on their card, and nobody else is
  // released until they have.
  const payBy = new Date(Date.now() + LIMITS.pay_hours * HOUR).toISOString();
  // The fee as it is now goes with their yes: what they are paid can't change before the other one pays.
  // eslint-disable-next-line global-require
  const itemRate = await require('./money').rateNow(row.route_mode, row.origin_user_id);
  const noted = await rewrite(row, (packet, now) => {
    if (packet.deal || now.accepted_fulfiller_id || !OPEN.includes(now.status)) return null;
    return { ...packet, deal: { invite_id: invite.id, terms_digest: invite.terms_digest, approved_at: new Date().toISOString(), pay_by: payBy, ...(itemRate ? { item_rate: itemRate } : {}) } };
  }, access);
  if (!same(noted.scope_packet?.deal?.invite_id, invite.id)) throw invalidState(row.id);
  // The offer stays open exactly as long as the time to pay.
  const { error } = await supabaseAdmin.from('DispatchInvite').update({ expires_at: noted.scope_packet.deal.pay_by }).eq('id', invite.id).eq('status', 'quoted');
  if (error) logger.warn('dispatch.goods.pay_window_not_set', { inviteId: invite.id, error: error.message });
  await notices.offerApproved(noted, invite, noted.scope_packet.deal.pay_by);
  atHomeOf(invite.candidate_id);
  return noted;
}

module.exports = {
  OPEN, makeOffer, withdraw, decline, approve, book, clearDeal, endOpenOffers, endStaleOffers, endInvite, openOffers, settle, rewrite,
  accessWindow, accessFor, lapsed, standing, notOpen, offerNotOpen, termsChanged,
};
