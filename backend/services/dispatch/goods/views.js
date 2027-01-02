'use strict';

/**
 * What each person reads of an item dispatch (Real-World Dispatch, Stage 2, Sub-Wave 2C; D2-INV-2, D2-INV-3): the
 * ONLY way an item's "Dispatch" row or an offer's "DispatchInvite" row leaves the server. Every view is built from
 * nothing, key by key: a key is added only where that person may read it, and what they may not read is never loaded.
 *
 *   requester   the owner (seller, lender, giver). Reads all of their own item: the floor, the offers that wait for
 *               them (never one turned away under the floor, one taken back, or one they declined), their own address.
 *   invited     a person the item could be for, with or without an open offer. The item's facts and photos, the
 *               area's name, about how far, the price asked, the times it can be collected, their own offer. Never
 *               the owner (name, id, picture), the home, a street, a point, the floor, the comparables, the weekly
 *               windows, another offer, or a count of anything.
 *   released    a person whose offer ended: the item's name and how their offer ended. Nothing else.
 *   fulfiller   the accepted person, from `scheduled` on: the owner's first name and last initial, the money, and the
 *               street address and access note ONLY while the dispatch is `scheduled` or `in_motion`, every hold the
 *               mode needs is authorized, the access window is open (from its start to its end), and (a sale or a
 *               giveaway) no handoff has been recorded. Both lock again after that, and at every close.
 *
 * The address is read from the home at answer time and is never stored on the dispatch. Anyone else gets the 404.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const { money } = require('../../businessMoney/shared');
const coreScope = require('../scope');
const sealing = require('../sealing');
const store = require('../store');
const flag = require('../flag');
const { notFound, unavailable, same } = require('../errors');
const { LIMITS, isPaid, comesBack, pickupDays, feeOf, disputed, depositSettleable, pickupBegan } = require('./policy');
const scope = require('./scope');
const slots = require('./slots');
const matching = require('./matching');
const floor = require('./floor');
const people = require('./people');

const iso = (value) => (value ? new Date(value).toISOString() : null);
const key = (id) => String(id || '').toLowerCase();
const OPEN = ['routing', 'offers_ready'];
const UNLOCKED = ['scheduled', 'in_motion'];
const CLOSED = ['confirmed', 'recorded', 'cancelled', 'refunded', 'unfilled'];
const HOUR = 60 * 60 * 1000;

const supportUrlFor = (row) => (row.status !== 'needs_attention' ? null
  : `mailto:${process.env.SUPPORT_EMAIL || 'support@pantopus.com'}?subject=${encodeURIComponent(`Help with request ${String(row.id).slice(0, 8)}`)}`);

const windowOf = (startAt, endAt, label = null) => (!startAt && !endAt ? null : { start_at: iso(startAt), end_at: iso(endAt), label: label || null });
const cents = (value) => ({ cents: Number(value) || 0, text: money(Number(value) || 0) });

// ── Offers ───────────────────────────────────────────────────

/** How an offer stands for the person who made it. */
function offerState(row, invite, now = Date.now()) {
  const packet = row.scope_packet || {};
  const lapsed = invite.expires_at && Date.parse(invite.expires_at) <= now;
  switch (invite.status) {
    case 'sent':
    case 'quoted':
      if (lapsed) return 'expired';
      return same(packet.deal?.invite_id, invite.id) ? 'approved_pay_now' : 'waiting';
    case 'accepted': return 'yours';
    case 'released': return 'not_accepted';
    case 'declined': return (packet.owner_declined || []).some((id) => same(id, invite.id)) ? 'not_accepted' : 'withdrawn';
    default: return 'expired';
  }
}

const OFFER_WORDS = {
  waiting: 'Waiting for the owner',
  approved_pay_now: 'Approved. Finish paying to book the pickup.',
  yours: "It's yours",
  not_accepted: "The owner isn't taking this offer.",
  withdrawn: 'You took this offer back.',
  expired: 'This offer ran out.',
};

/** When this person may offer again under the asking price, or null when they may now. */
function offerAgainAt(row, invite, rule, personId, now = Date.now()) {
  const fromFloor = floor.offerAgainAt(rule, personId, now);
  // An offer the owner declined waits a day before another under the asking price.
  const declinedByOwner = invite && invite.status === 'declined' && (row.scope_packet?.owner_declined || []).some((id) => same(id, invite.id));
  const fromDecline = declinedByOwner && invite.responded_at
    ? Date.parse(invite.responded_at) + LIMITS.owner_decline_wait_hours * HOUR : NaN;
  const latest = Math.max(Date.parse(fromFloor) || 0, Number.isFinite(fromDecline) && fromDecline > now ? fromDecline : 0);
  return latest > now ? new Date(latest).toISOString() : null;
}

/** What an offer costs: the price or the rent; nothing at all (null, never "$0.00") for something free or lent free. */
function amountOf(row, invite) {
  if (!isPaid(row.route_mode)) return { amount_cents: null, amount_text: null };
  const cents = feeOf(row.route_mode, invite.quote_cents, invite.deposit_cents);
  return { amount_cents: cents, amount_text: money(cents) };
}

/** An offer as the person who made it reads it. */
function offerForOfferer(row, invite, { rule = null } = {}) {
  const state = offerState(row, invite);
  const open = OPEN.includes(row.status);
  const deal = row.scope_packet?.deal;
  return {
    id: invite.id,
    state,
    state_text: OFFER_WORDS[state],
    ...amountOf(row, invite),
    deposit_cents: invite.deposit_cents ?? 0,
    deposit_text: invite.deposit_cents ? money(invite.deposit_cents) : null,
    window: invite.proposed_window ? windowOf(invite.proposed_window.start_at, invite.proposed_window.end_at, invite.proposed_window.label) : null,
    terms_digest: ['waiting', 'approved_pay_now'].includes(state) ? invite.terms_digest || null : null,
    pay_by: state === 'approved_pay_now' ? iso(deal?.pay_by) : null,
    made_at: iso(invite.responded_at || invite.sent_at),
    ...(state === 'not_accepted' ? { message: OFFER_WORDS.not_accepted } : {}),
    can: {
      withdraw: open && ['waiting', 'approved_pay_now'].includes(state),
      pay: open && state === 'approved_pay_now',
      offer_again_at: ['not_accepted', 'withdrawn', 'expired'].includes(state) ? offerAgainAt(row, invite, rule, invite.candidate_id) : null,
    },
  };
}

/** An offer as the owner reads it: an amount, a time, about how far; no name until it is scheduled. */
function offerForOwner(row, invite, { distance = null, name = null, gets = null } = {}) {
  const approved = same(row.scope_packet?.deal?.invite_id, invite.id);
  const state = invite.status === 'accepted' ? 'accepted' : approved ? 'approved_waiting_payment' : 'waiting';
  return {
    id: invite.id,
    state,
    ...amountOf(row, invite),
    deposit_cents: invite.deposit_cents ?? 0,
    deposit_text: invite.deposit_cents ? money(invite.deposit_cents) : null,
    window: invite.proposed_window ? windowOf(invite.proposed_window.start_at, invite.proposed_window.end_at, invite.proposed_window.label) : null,
    terms_digest: invite.terms_digest || null,
    made_at: iso(invite.responded_at || invite.sent_at),
    pay_by: approved ? iso(row.scope_packet.deal.pay_by) : null,
    // What the owner would get of it once Pantopus's fee is taken (a paid item, where the rail can say).
    ...(gets ? { fee_cents: gets.fee_cents, you_get_cents: gets.payee_gets_cents, you_get_text: gets.payee_gets_text } : {}),
    from: { verified_resident: true, distance_miles: distance?.distance_miles ?? null, distance_text: distance?.distance_text ?? null, name },
    can: { approve: OPEN.includes(row.status) && state === 'waiting' && !row.scope_packet?.deal, decline: OPEN.includes(row.status) && state !== 'accepted' },
  };
}

/** The offers an owner is shown: those that wait and still stand. Never a declined, released or lapsed one. */
const standingOffers = (invites, now = Date.now()) => invites.filter((invite) => invite.candidate_type === 'person'
  && (invite.status === 'accepted' || (invite.status === 'quoted' && !(invite.expires_at && Date.parse(invite.expires_at) <= now))));

// ── The address and the note ─────────────────────────────────

/**
 * Whether the street address and the access note are open to the accepted person right now (2C.6, "the unlock").
 * `holdsOk`: every card hold the mode needs is authorized (always true for a free or lent item).
 */
function unlockedFor(row, { holdsOk = true, now = Date.now() } = {}) {
  if (!UNLOCKED.includes(row.status) || !holdsOk) return false;
  if (!row.access_valid_from || !row.access_expires_at) return false;
  if (now < Date.parse(row.access_valid_from) || now >= Date.parse(row.access_expires_at)) return false;
  // Once a sale or a giveaway is handed over, nobody needs the porch again.
  return comesBack(row.route_mode) || !row.completion_proof?.handoff;
}

function accessOf(row, withNote) {
  const sealed = row.access_grant_encrypted || null;
  const access = {
    kind: scope.ACCESS_KINDS.includes(row.access_kind) ? row.access_kind : null,
    has_instructions: Boolean(sealed),
    valid_from: iso(row.access_valid_from),
    expires_at: iso(row.access_expires_at),
  };
  if (withNote && sealed) {
    const note = sealing.open(sealed, row.id);
    if (note != null) access.instructions = note;
  }
  return access;
}

/**
 * When the item is collected. For something that comes back, the dispatch's own window runs from pickup to the day it
 * is due; the pickup slot's end is kept on the accepted offer.
 */
function pickupWindow(row, acceptedInvite) {
  // The pickup's own end: the one asked for while another time waits for the owner (the row already holds that
  // time), else the one agreed at a change of time, else the accepted offer's.
  // (A "keep the old time" that stopped between its two moves has the old times back on the row: its old end, then.)
  const ask = row.status === 'changed' ? row.scope_packet?.window_ask : null;
  const asked = ask ? (ask.kept_old ? ask.previous?.pickup_end_at : ask.proposed?.pickup_end_at) : null;
  const end = comesBack(row.route_mode) ? asked || row.scope_packet?.pickup_end_at || acceptedInvite?.proposed_window?.pickup_end_at || row.scheduled_end_at : row.scheduled_end_at;
  return windowOf(row.scheduled_start_at, end);
}

const addressOf = (home) => (home ? { line1: home.address, line2: home.address2 || null, city: home.city, state: home.state, postal_code: home.zipcode } : null);

async function readAddress(homeId) {
  if (!homeId) return null;
  const { data, error } = await supabaseAdmin.from('Home').select('id, address, address2, city, state, zipcode').eq('id', homeId).maybeSingle();
  if (error) throw unavailable();
  return addressOf(data);
}

// ── Proof ────────────────────────────────────────────────────

const proofPhotoIds = (proof) => ['handoff', 'before', 'after', 'deposit_proposal'].flatMap((part) => proof?.[part]?.media_file_ids || []);

function proofOf(row, files) {
  const proof = row.completion_proof;
  if (!proof) return null;
  const part = (stored) => (stored ? {
    by: stored.by || null, at: iso(stored.at), notes: stored.notes || null,
    media: (stored.media_file_ids || []).map((id) => files.get(key(id))).filter(Boolean),
  } : null);
  return {
    handoff: part(proof.handoff),
    received: proof.received ? { by: proof.received.by || null, at: iso(proof.received.at) } : null,
    before: part(proof.before),
    after: part(proof.after),
  };
}

/** A rental's deposit as its two people read it: what is held, what the owner asks to keep, what was kept. */
function depositOf(row, files) {
  if (!(row.deposit_cents > 0)) return null;
  const proof = row.completion_proof || {};
  const asked = proof.deposit_proposal && !proof.deposit_proposal.declined_at ? proof.deposit_proposal : null;
  return {
    cents: row.deposit_cents,
    text: money(row.deposit_cents),
    // Whether the owner may ask to keep a part of it (else the whole, or leave it to the team).
    // eslint-disable-next-line global-require
    keep_part: require('./money').KEEPS_PART === true,
    proposal: asked ? {
      kept_cents: asked.kept_cents, kept_text: money(asked.kept_cents), back_text: money(Math.max(0, row.deposit_cents - asked.kept_cents)),
      notes: asked.notes || null, at: iso(asked.at), terms_digest: asked.terms_digest,
      media: (asked.media_file_ids || []).map((id) => files.get(key(id))).filter(Boolean),
    } : null,
    declined: Boolean(proof.deposit_proposal?.declined_at),
    kept_cents: proof.deposit ? Number(proof.deposit.kept_cents) || 0 : null,
  };
}

function rentalOf(row, acceptedInvite, files = new Map()) {
  if (!comesBack(row.route_mode) || !row.scheduled_start_at) return null;
  const proof = row.completion_proof || {};
  const state = {
    offers_ready: 'awaiting_payment', scheduled: 'ready', changed: 'ready', in_motion: 'out', reported_done: 'return_reported',
    confirmed: 'returned', recorded: 'returned', needs_attention: 'attention',
  }[row.status] || null;
  // How many days it is out for is the offer's own number (the window runs from the pickup's start to the day it is due).
  const days = Number(acceptedInvite?.proposed_window?.days) || Math.max(1, Math.floor((Date.parse(row.scheduled_end_at) - Date.parse(row.scheduled_start_at)) / (24 * HOUR)));
  return {
    state,
    days,
    pickup_at: iso(row.scheduled_start_at),
    return_due_at: iso(row.scheduled_end_at),
    before_photos: Boolean(proof.before?.media_file_ids?.length),
    after_photos: Boolean(proof.after?.media_file_ids?.length),
    deposit: depositOf(row, files),
  };
}

// ── Words ────────────────────────────────────────────────────

/** A day as the item's home has it (the zone kept in its packet; the engine's default for an older row). */
const dayOf = (at, row) => (at ? coreScope.dayLabel(at, coreScope.zoneOf(row.scope_packet)) : null);

/** Everything was given back, and the bank hasn't confirmed all of it yet: nothing of it stays with the owner meanwhile. */
function refundWaits(row, payments = []) {
  if (row.completion_proof?.giving_back) return true;
  return ['confirmed', 'recorded'].includes(row.status) && payments.some((payment) => payment.state === 'refund_pending')
    && payments.every((payment) => ['refund_pending', 'refunded', 'released', 'none'].includes(payment.state));
}

function ownerText(row, offers, payments) {
  // eslint-disable-next-line global-require
  if (refundWaits(row, payments)) return require('../payments').PENDING_WORDS;
  const back = comesBack(row.route_mode);
  switch (row.status) {
    case 'drafting': return 'Not up yet';
    case 'routing': return 'Up. Pantopus tells you when someone wants it.';
    case 'offers_ready': return row.scope_packet?.deal ? 'Approved. Waiting for their payment.' : offers.length === 1 ? '1 offer to look at' : `${offers.length} offers to look at`;
    case 'scheduled': return row.completion_proof?.handoff ? 'Handed off. Waiting for them to confirm.'
      : row.completion_proof?.call_off ? `They called it off. If you still have it, call it off too: their card hold is released. If they have it, ${back ? 'tell us about a problem' : 'say that it was handed off'}.` : `Pickup ${dayOf(row.scheduled_start_at, row) || 'booked'}`;
    case 'changed': return 'They asked for another pickup time';
    case 'in_motion': return back ? `Out. Due back ${dayOf(row.scheduled_end_at, row) || 'soon'}.` : 'On its way';
    case 'reported_done': return 'They say it is back. Confirm when you have looked.';
    case 'confirmed':
    case 'recorded': return 'Done';
    case 'needs_attention': return 'Paused: the Pantopus team has been told';
    case 'unfilled': return 'Taken down after 60 days with no taker';
    case 'cancelled': return 'Taken down';
    case 'refunded': return 'Refunded';
    default: return '';
  }
}

function otherText(row, payments) {
  // eslint-disable-next-line global-require
  if (refundWaits(row, payments)) return require('../payments').PENDING_WORDS;
  const back = comesBack(row.route_mode);
  switch (row.status) {
    case 'scheduled': return row.completion_proof?.handoff ? 'The owner says it was handed off. Confirm you have it.'
      : row.completion_proof?.call_off ? 'We asked the owner whether they still have it. Your card hold is released as soon as they say so.' : `Pickup ${dayOf(row.scheduled_start_at, row) || 'booked'}`;
    case 'changed': return 'Waiting for the owner to agree to the new time';
    case 'in_motion': return back ? `With you. Due back ${dayOf(row.scheduled_end_at, row) || 'soon'}.` : 'On its way';
    case 'reported_done': return 'Waiting for the owner to confirm it is back';
    case 'confirmed':
    case 'recorded': return 'Done';
    case 'needs_attention': return 'Paused: the Pantopus team has been told';
    case 'cancelled': return 'Called off';
    case 'refunded': return 'Refunded';
    default: return '';
  }
}

/** What "Call it off" on a booking does to the money, for the question before it (handoff.cancel); null when there is none, or nothing is booked. */
function cancelNote(row, role) {
  if (!isPaid(row.route_mode) || !['scheduled', 'changed'].includes(row.status)) return null;
  if (role === 'requester') return 'The hold on their card is released in full.';
  return pickupBegan(row) ? 'The pickup time has begun, so we ask the owner first whether they still have it. The hold on your card is released as soon as they say so.'
    : 'The hold on your card is released in full.';
}

const NO_ACTIONS = Object.freeze({
  route: false, approve: false, cancel: false, confirm: false, attention: false, mark_in_motion: false, report_done: false, quote: false, decline: false,
  publish: false, edit: false, unpublish: false, offer: false, withdraw: false, approve_offer: false, pay: false,
  handed_off: false, picked_up: false, returned: false, confirm_return: false, refund: false, ask_window: false, answer_window: false,
  pickup_run: false, collected: false, watch: false, unwatch: false, resolve_sorted: false, resolve_give_back: false, propose_deposit: false, answer_deposit: false,
});

function base(row, role, scopeView) {
  return {
    id: row.id,
    viewer_role: role,
    dispatch_kind: 'item',
    route_mode: row.route_mode,
    license_required: false,
    area_label: row.area_label || null,
    scope: scopeView,
    created_at: iso(row.created_at),
    updated_at: iso(row.updated_at),
  };
}

/** What a person would pay to take the item as it stands, for anyone who may see it. */
function asking(row) {
  const terms = row.scope_packet?.terms || {};
  const out = { price_cents: Number(terms.ask_cents) || 0, price_text: Number(terms.ask_cents) ? money(terms.ask_cents) : 'Free' };
  if (row.route_mode === 'item_rent') {
    Object.assign(out, {
      price_cents: Number(terms.rent_day_cents) || 0, price_text: `${money(terms.rent_day_cents)} a day`,
      deposit_cents: Number(terms.deposit_cents) || 0, deposit_text: Number(terms.deposit_cents) ? `${money(terms.deposit_cents)} deposit, given back on return` : null,
    });
  }
  if (row.route_mode === 'item_borrow') out.price_text = 'Free to borrow';
  if (comesBack(row.route_mode)) out.max_days = Number(terms.max_days) || 1;
  return out;
}

/** What was agreed, once an offer is approved: the price (a rental: the rent) and, apart from it, the deposit. */
function agreedAmounts(row) {
  const price = feeOf(row.route_mode, row.price_cents, row.deposit_cents);
  return {
    price_cents: price, price_text: price ? money(price) : 'Free',
    deposit_cents: row.deposit_cents || 0, deposit_text: row.deposit_cents ? money(row.deposit_cents) : null,
  };
}

// ── The views ────────────────────────────────────────────────

/**
 * The owner's own item.
 * @param {object} ctx  { invites, files, rule, places, names, address, withNote }
 */
function forOwner(row, ctx) {
  const status = row.status;
  const packet = row.scope_packet || {};
  const paid = isPaid(row.route_mode);
  const offers = standingOffers(ctx.invites);
  const closed = CLOSED.includes(status);
  const agreed = Boolean(row.accepted_fulfiller_id);
  const itemPlace = ctx.places.get(key(row.home_id));
  const view = {
    ...base(row, 'requester', scope.forViewer(packet, { owner: true }, ctx.photos)),
    status,
    status_text: ownerText(row, offers, ctx.payments),
    cancel_note: cancelNote(row, 'requester'),
    home_id: row.home_id || null,
    routing_expires_at: iso(row.routing_expires_at),
    ...asking(row),
    ...(agreed ? agreedAmounts(row) : {}),
    scheduled_window: windowOf(row.scheduled_start_at, row.scheduled_end_at),
    terms_digest: row.terms_digest || null,
    // The floor is the owner's alone: no other view has this key.
    ...(row.route_mode === 'item_sale' ? { floor_cents: floor.floorCents(ctx.rule, Number(packet.terms?.ask_cents) || 0) } : {}),
    offers: closed || agreed ? [] : offers.map((invite) => offerForOwner(row, invite, {
      distance: matching.distanceShown(matching.coarseMiles(itemPlace?.point, ctx.places.get(key(ctx.offerHomes.get(key(invite.candidate_id))))?.point)),
      gets: ctx.gets?.get(key(invite.id)) || null,
    })),
    pending_approval: !agreed && packet.deal ? { invite_id: packet.deal.invite_id, pay_by: iso(packet.deal.pay_by) } : null,
    other_party: agreed && !['offers_ready'].includes(status) ? { name: ctx.names.get(key(row.accepted_fulfiller_id)) || 'Someone' } : null,
    pickup: agreed ? { window: pickupWindow(row, ctx.invites.find((invite) => invite.status === 'accepted')), handoff_recorded: Boolean(row.completion_proof?.handoff) } : null,
    rental: rentalOf(row, ctx.invites.find((invite) => invite.status === 'accepted'), ctx.files),
    ...(paid && (ctx.payments || []).length ? { payments: ctx.payments } : {}),
    completion_proof: proofOf(row, ctx.files),
    attention: status === 'needs_attention' ? { opened_at: iso(row.updated_at), support_url: supportUrlFor(row) } : null,
    ...(ctx.address ? { address: ctx.address } : {}),
    ...(closed && !row.access_kind ? {} : { access: accessOf(row, ctx.withNote === true) }),
    actions: {
      ...NO_ACTIONS,
      publish: status === 'drafting',
      edit: ['drafting', ...OPEN].includes(status) && !agreed,
      unpublish: OPEN.includes(status) && !agreed,
      approve_offer: OPEN.includes(status) && !agreed && !packet.deal && offers.length > 0,
      // Calling off a booked pickup ends with the handoff of a sale or a giveaway (the cancel refuses it then).
      cancel: ['drafting', ...OPEN].includes(status) || (['scheduled', 'changed'].includes(status) && !(row.completion_proof?.handoff && !comesBack(row.route_mode))),
      handed_off: status === 'scheduled' && !comesBack(row.route_mode) && !row.completion_proof?.handoff,
      confirm_return: comesBack(row.route_mode) && ['in_motion', 'reported_done'].includes(status),
      answer_window: status === 'changed',
      attention: ['scheduled', 'changed', 'in_motion', 'reported_done'].includes(status) || (paid && ['confirmed', 'recorded'].includes(status) && !refundWaits(row, ctx.payments)),
      // A problem the two may end themselves: the owner calls it off (everything given back); for a free or lent item
      // the owner may also say it is sorted.
      resolve_give_back: status === 'needs_attention' && !disputed(row) && !row.completion_proof?.giving_back,
      resolve_sorted: status === 'needs_attention' && !paid && !disputed(row),
      // After the capture and before the payout the owner may give it all back.
      // Everything taken comes back in one tap, so only while none of it has been paid out (as the refund requires).
      refund: paid && ['confirmed', 'recorded'].includes(status) && ((taken) => taken.length > 0 && taken.every((payment) => !payment.paid_out && payment.state !== 'refund_pending'))(
        (ctx.payments || []).filter((payment) => payment.captured_cents > payment.refunded_cents)),
      propose_deposit: depositSettleable(row),
    },
  };
  return view;
}

/**
 * A person who is not the owner: someone the item could be for, an offerer, a person whose offer ended, or the
 * accepted person.
 * @param {object} ctx  { invite, files, photos, rule, viewerId, distance, slots, ownerName, address, holdsOk, paidOn }
 */
function forOther(row, ctx) {
  const { invite } = ctx;
  const packet = row.scope_packet || {};
  const state = invite ? offerState(row, invite) : null;
  const mine = invite ? offerForOfferer(row, invite, { rule: ctx.rule }) : null;
  const accepted = Boolean(invite) && invite.status === 'accepted' && same(row.accepted_fulfiller_id, invite.candidate_id);
  const open = OPEN.includes(row.status) && !row.accepted_fulfiller_id;

  // The accepted person, once it is theirs for certain.
  if (accepted && !OPEN.includes(row.status)) {
    const unlocked = unlockedFor(row, { holdsOk: ctx.holdsOk !== false });
    const status = row.status;
    const back = comesBack(row.route_mode);
    return {
      ...base(row, 'fulfiller', scope.forViewer(packet, { owner: false }, ctx.photos)),
      status,
      status_text: otherText(row, ctx.payments),
      cancel_note: cancelNote(row, 'fulfiller'),
      ...agreedAmounts(row),
      scheduled_window: windowOf(row.scheduled_start_at, row.scheduled_end_at),
      terms_digest: row.terms_digest || null,
      my_offer: mine,
      other_party: { name: ctx.ownerName || 'The owner' },
      ...(ctx.distance ? { distance_miles: ctx.distance.distance_miles, distance_text: ctx.distance.distance_text } : {}),
      pickup: {
        window: pickupWindow(row, invite),
        // When the address opens, while it has not yet.
        unlocks_at: UNLOCKED.includes(status) && row.access_valid_from && Date.now() < Date.parse(row.access_valid_from) ? iso(row.access_valid_from) : null,
        handoff_recorded: Boolean(row.completion_proof?.handoff),
      },
      rental: rentalOf(row, invite, ctx.files),
      ...(isPaid(row.route_mode) && (ctx.payments || []).length ? { payments: ctx.payments } : {}),
      completion_proof: proofOf(row, ctx.files),
      attention: status === 'needs_attention' ? { opened_at: iso(row.updated_at), support_url: supportUrlFor(row) } : null,
      ...(unlocked && ctx.address ? { address: ctx.address } : {}),
      ...(UNLOCKED.includes(status) ? { access: accessOf(row, unlocked) } : {}),
      actions: {
        ...NO_ACTIONS,
        picked_up: status === 'scheduled',
        returned: back && status === 'in_motion',
        cancel: ['scheduled', 'changed'].includes(status) && !(row.completion_proof?.handoff && !back),
        ask_window: status === 'scheduled' && !row.completion_proof?.handoff,
        // Someone nearby may collect it for them, where the owner allows it (a sale or a giveaway).
        pickup_run: status === 'scheduled' && !back && !row.completion_proof?.handoff && packet.terms?.allow_runner === true,
        attention: ['scheduled', 'changed', 'in_motion', 'reported_done'].includes(status) || (isPaid(row.route_mode) && ['confirmed', 'recorded'].includes(status) && !refundWaits(row, ctx.payments)),
        // The one whose money it is may say it is sorted; for a free or lent item they may call it off.
        resolve_sorted: status === 'needs_attention' && isPaid(row.route_mode) && !disputed(row) && !row.completion_proof?.giving_back,
        resolve_give_back: status === 'needs_attention' && !isPaid(row.route_mode),
        answer_deposit: depositSettleable(row) && Boolean(row.completion_proof?.deposit_proposal) && !row.completion_proof.deposit_proposal.declined_at,
      },
    };
  }

  // An item that has gone to someone else or come down (their own offer, if they made one, says how it ended). The
  // accepted person reads this too for the moment between the approval and the booking.
  if (!open) {
    return {
      ...base(row, accepted ? 'invited' : 'released', scope.forViewer(packet, { owner: false, titleOnly: true })),
      updated_at: iso(invite?.responded_at || invite?.sent_at || row.created_at),
      open: false,
      my_offer: mine ? { ...mine, can: { withdraw: false, pay: false, offer_again_at: null } } : null,
      actions: { ...NO_ACTIONS },
    };
  }

  // The item is open: someone it could be for, with or without an offer of their own.
  const standing = ['waiting', 'approved_pay_now'].includes(state);
  const again = mine?.can?.offer_again_at || (!invite ? floor.offerAgainAt(ctx.rule, ctx.viewerId) : null);
  const allowed = !isPaid(row.route_mode) || ctx.paidOn;
  return {
    ...base(row, 'invited', scope.forViewer(packet, { owner: false }, ctx.photos)),
    // Their own offer's time, never the dispatch's: that one moves when someone else offers.
    updated_at: iso(invite?.responded_at || invite?.sent_at || row.created_at),
    open: true,
    ...asking(row),
    ...(ctx.distance ? { distance_miles: ctx.distance.distance_miles, distance_text: ctx.distance.distance_text } : {}),
    slots: ctx.slots || [],
    my_offer: mine,
    // What an approved person is asked to hold on their card, before they have.
    ...(state === 'approved_pay_now' ? { to_pay: ctx.owed || [] } : {}),
    actions: {
      ...NO_ACTIONS,
      offer: allowed && !standing,
      withdraw: standing,
      pay: allowed && state === 'approved_pay_now',
    },
    ...(again ? { offer_under_asking_from: again } : {}),
  };
}

/**
 * What a runner reads of the item they are collecting for someone (2C.8): its name, the pickup window, and the
 * street address and access note under the item's own unlock rule, only while their run is booked or under way.
 * Never the price, an offer, the owner or the person it is for.
 * @param {object} row   the item
 * @param {object} run   the runner's own run (a `service` dispatch whose parent is the item)
 */
async function runnerView(row, run) {
  const packet = row.scope_packet || {};
  const live = ['scheduled', 'in_motion'].includes(run.status);
  const unlocked = live && unlockedFor(row, { holdsOk: await holdsAuthorized(row) });
  const files = await filesFor((packet.item_specs?.photo_file_ids || []).slice(0, 1));
  const address = unlocked ? await readAddress(row.home_id) : null;
  return {
    id: row.id,
    run_id: run.id,
    viewer_role: 'runner',
    dispatch_kind: 'item',
    area_label: row.area_label || null,
    scope: { schema_version: scope.SCHEMA_VERSION, side: 'offer', item_specs: { title: packet.item_specs?.title || '', photos: [...files.values()] } },
    status: row.status,
    pickup: {
      window: windowOf(row.scheduled_start_at, row.scheduled_end_at),
      unlocks_at: UNLOCKED.includes(row.status) && row.access_valid_from && Date.now() < Date.parse(row.access_valid_from) ? iso(row.access_valid_from) : null,
      handoff_recorded: Boolean(row.completion_proof?.handoff),
    },
    ...(address ? { address } : {}),
    ...(UNLOCKED.includes(row.status) ? { access: accessOf(row, unlocked) } : {}),
    // The same unlock "Collected" is checked against: the window open and, for a paid item, its holds standing.
    actions: { ...NO_ACTIONS, collected: unlocked && row.status === 'scheduled' && !row.completion_proof?.handoff },
  };
}

/** A want as the person who asked reads it. */
function forWant(row) {
  const status = row.status;
  const state = status === 'routing' ? 'watching' : status === 'drafting' ? 'off' : row.scope_packet?.watch_found ? 'found' : 'ended';
  return {
    ...base(row, 'requester', scope.forViewer(row.scope_packet, { owner: true })),
    status,
    status_text: { off: 'Not watching', watching: 'Pantopus is keeping an eye out', found: 'Found', ended: 'No longer watching' }[state],
    home_id: row.home_id || null,
    watch: { state, expires_at: status === 'routing' ? iso(row.routing_expires_at) : null },
    actions: { ...NO_ACTIONS, watch: status === 'drafting', unwatch: status === 'routing', cancel: ['drafting', 'routing'].includes(status) },
  };
}

/** One line of a match: what a person sees of an item before they open it. Never who, never where. */
function card(row, { photos = [], distance = null } = {}) {
  const specs = row.scope_packet?.item_specs || {};
  return {
    dispatch_id: row.id,
    route_mode: row.route_mode,
    title: specs.title || '',
    category: specs.category || null,
    condition: specs.condition || null,
    photos: photos.slice(0, 3),
    ...asking(row),
    area_label: row.area_label || null,
    distance_miles: distance?.distance_miles ?? null,
    distance_text: distance?.distance_text ?? null,
    verified_owner: true,
    deep_link: `/app/dispatch/${row.id}`,
  };
}

// ── Reading ──────────────────────────────────────────────────

async function filesFor(ids) {
  const list = [...new Set((ids || []).filter(Boolean).map(key))];
  const found = list.length ? await coreScope.photosOf(list) : [];
  return new Map(found.map((file) => [key(file.id), file]));
}

/** The homes these people act from (their first verified home), for measuring: Map userId → homeId. Unverified: absent. */
async function homesOfPeople(userIds) {
  const out = new Map();
  await Promise.all([...new Set((userIds || []).map(key))].map(async (id) => {
    try {
      out.set(id, (await people.homeOf(id)).id);
    } catch (err) {
      if (err?.code !== 'VERIFIED_HOME_REQUIRED') throw err;
    }
  }));
  return out;
}

/** Whether every card hold the mode needs is authorized. Free and lent items need none. */
async function holdsAuthorized(row) {
  if (!isPaid(row.route_mode)) return true;
  // eslint-disable-next-line global-require
  return require('./money').holdsAuthorized(row);
}

/** The owner's view of their own item (one read by itself: the access note is opened). */
async function ownerView(row, { withNote = true } = {}) {
  const invites = await store.invitesOf([row.id]);
  const shown = standingOffers(invites);
  const packet = row.scope_packet || {};
  const [files, rule, offerHomes, names, address] = await Promise.all([
    filesFor([...(packet.item_specs?.photo_file_ids || []), ...proofPhotoIds(row.completion_proof)]),
    row.route_mode === 'item_sale' ? floor.readFloor(row.id) : null,
    homesOfPeople(shown.map((invite) => invite.candidate_id)),
    row.accepted_fulfiller_id ? people.shortNames([row.accepted_fulfiller_id]) : new Map(),
    readAddress(row.home_id),
  ]);
  const places = await people.placesOf([row.home_id, ...offerHomes.values()]);
  const paid = isPaid(row.route_mode);
  // eslint-disable-next-line global-require
  const moneyOf = require('./money');
  const gets = new Map();
  if (paid && !row.accepted_fulfiller_id) {
    await Promise.all(shown.map(async (invite) => {
      const got = await moneyOf.payeeGets(row, feeOf(row.route_mode, invite.quote_cents, invite.deposit_cents), { deal: same(packet.deal?.invite_id, invite.id) ? packet.deal : null });
      if (got) gets.set(key(invite.id), got);
    }));
  }
  return forOwner(row, {
    invites, files, rule, offerHomes, places, names, address, withNote, gets,
    payments: paid ? await moneyOf.viewFor(row, row.origin_user_id) : [],
    photos: (packet.item_specs?.photo_file_ids || []).map((id) => files.get(key(id))).filter(Boolean),
  });
}

/**
 * Another person's view of an item, or null when they may not read it at all: a block either way (but for the person
 * it is booked with or went to, who still has to bring it back, confirm it or tell of a problem), an item that is not up, a paid item while paid goods are off for them, or a person with no verified home of their own.
 */
async function otherView(row, user) {
  if (row.status === 'drafting') return null;
  const [blocked, invite] = await Promise.all([people.blocked(user.id, row.origin_user_id), store.inviteFor(row.id, user.id)]);
  const packet = row.scope_packet || {};
  const accepted = Boolean(invite) && invite.status === 'accepted' && same(row.accepted_fulfiller_id, user.id);
  if (blocked && !accepted) return null;
  const paidOn = isPaid(row.route_mode) ? await flag.paidGoodsFor(user) : true;
  // Nobody new starts on a paid item while paid goods are off for them; a deal under way is still read by its two people.
  if (!invite && !paidOn) return null;
  if (!invite && !OPEN.includes(row.status)) return null;
  // Someone new reads an item only as an adult (the engine's one reading: a home's record of a child or a teen says
  // no, whatever was attested). Its slots, its questions and the assistant's facts all come through here.
  // eslint-disable-next-line global-require
  if (!invite && !(await require('../people').isAdult(user.id))) return null;
  let viewerHome = null;
  try {
    viewerHome = await people.homeOf(user.id);
  } catch (err) {
    if (err?.code !== 'VERIFIED_HOME_REQUIRED') throw err;
    if (!invite) return null;
  }
  const open = OPEN.includes(row.status) && !row.accepted_fulfiller_id;
  const showsItem = accepted || open;
  const places = await people.placesOf([row.home_id]);
  const itemPlace = places.get(key(row.home_id));
  const [files, rule, ownerNames, holdsOk] = await Promise.all([
    showsItem ? filesFor([...(packet.item_specs?.photo_file_ids || []), ...(accepted ? proofPhotoIds(row.completion_proof) : [])]) : new Map(),
    row.route_mode === 'item_sale' && open ? floor.readFloor(row.id) : null,
    accepted && !OPEN.includes(row.status) ? people.shortNames([row.origin_user_id]) : new Map(),
    // Nobody opens the porch to somebody across a block, but for what they have to bring back.
    accepted && !(blocked && ['scheduled', 'changed'].includes(row.status)) ? holdsAuthorized(row) : false,
  ]);
  // The address is read only for the one person it is open to, only while it is open.
  const address = accepted && unlockedFor(row, { holdsOk }) ? await readAddress(row.home_id) : null;
  // eslint-disable-next-line global-require
  const moneyOf = require('./money');
  return forOther(row, {
    invite, files, rule, viewerId: user.id, paidOn, holdsOk, address,
    payments: accepted && isPaid(row.route_mode) ? await moneyOf.viewFor(row, user.id) : [],
    owed: invite && isPaid(row.route_mode) && same(packet.deal?.invite_id, invite.id) ? moneyOf.owed(row.route_mode, invite) : [],
    photos: (packet.item_specs?.photo_file_ids || []).map((id) => files.get(key(id))).filter(Boolean),
    distance: viewerHome && itemPlace ? matching.distanceShown(matching.coarseMiles(viewerHome.point, itemPlace.point)) : null,
    slots: open && itemPlace ? slots.slotsFor(packet.terms?.pickup_windows || [], itemPlace.zone, { days: pickupDays(row.route_mode) }) : [],
    ownerName: ownerNames.get(key(row.origin_user_id)) || null,
  });
}

/**
 * GET of one item dispatch for whoever asks: `{ dispatch, role, row }`, or the 404 for anyone it is not for.
 * @param {{ user: {id, role}, row: object }} input   `row`: the Dispatch row, already read
 */
async function readForRole({ user, row }) {
  if (!scope.isGoods(row)) throw notFound();
  if (same(row.origin_user_id, user.id)) {
    return { dispatch: scope.isWant(row) ? forWant(row) : await ownerView(row), role: 'requester', row };
  }
  if (scope.isWant(row)) throw notFound();
  const view = await otherView(row, user);
  if (!view) throw notFound();
  return { dispatch: view, role: 'candidate', row };
}

/** The same, by id. */
async function readById({ user, dispatchId }) {
  const row = await store.readDispatch(dispatchId);
  if (!row) throw notFound();
  return readForRole({ user, row });
}

module.exports = {
  OPEN, UNLOCKED, CLOSED,
  offerState, standingOffers, unlockedFor, forOwner, forOther, forWant, card,
  ownerView, otherView, runnerView, readForRole, readById, filesFor, homesOfPeople, asking, proofPhotoIds,
};
