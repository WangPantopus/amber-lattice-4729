'use strict';

/**
 * Paying for a spot on a business's plan without an account (Phase A), from the plan's public page: POST
 * /api/public/plans/:id/spots/quote, /pay, /confirm and /leave (routes/public.js).
 *
 * Only a plan anyone can open signed out, with a price, that lets people in right away. The guest is a "PlanRequest" with
 * no account: theirs by their receipt token (services/guestCheckout.js), held 10 minutes while they pay, and in once the
 * payment company says the card was charged, through the same steps as anyone else (planPaid.finalize). They are not in
 * the plan's chat and have no notices: what happens to the plan reaches them by email (planNotifications). Saving the
 * receipt to an account makes the spot that account's.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const guestCheckout = require('../guestCheckout');
const rules = require('./planRules');

const actions = () => require('./planActions');
const planPaid = () => require('./planPaid');
const planService = () => require('./planService');
const fail = (status, code, message, extra = {}) => { throw new (actions().PlanError)(status, code, message, extra); };
const nowIso = () => new Date().toISOString();

/** Whether this plan's page may offer guest checkout: a business's, with a price, letting people in at once, not for kids. */
function takesGuests(plan) {
  return Boolean(plan.business_user_id && plan.price_cents && plan.kind !== 'playdate' && (plan.auto_rules || []).includes('open'));
}

/** The plan, when anyone signed out may open it. Throws not_found otherwise, and sign_in_needed when a spot needs an account. */
async function loadFor(postId) {
  const card = await require('./planPublic').publicPlan(postId);
  const plan = card && !card.private ? await planService().loadPlanRow(postId) : null;
  if (!plan?.price_cents || !(await planPaid().enabledFor(plan.host_user_id))) fail(404, 'not_found', "This plan isn't available.");
  if (!takesGuests(plan)) fail(403, 'sign_in_needed', 'Sign in to join this plan.');
  return plan;
}

function assertOpen(plan) {
  if (!rules.isAskingOpen(plan, plan.post.event_date, plan.post.event_end_date) || !require('./planBusiness').hostsNow(plan)
    || require('./planDates').isPicking(plan)) fail(409, 'ended', "This plan isn't taking anyone now.");
}

/** How many are coming, within the plan's limits for one answer. */
async function partyOf(plan, body) {
  return actions().cleanAsk(plan, { party_size: body.party_size, kids_count: body.kids_count },
    { guestAnswers: await require('./planGuests').switchFor(plan.host_user_id) });
}

async function quote(postId, body = {}) {
  const plan = await loadFor(postId);
  const ask = await partyOf(plan, body);
  const dealsOn = Boolean(plan.deal) && await require('./planDeals').enabledFor(plan.host_user_id);
  const going = dealsOn && plan.deal?.scope === 'group'
    ? planService().seatsTaken(plan, (await actions()._activeRequests(postId)).filter((r) => r.status === 'accepted')) : 0;
  return planPaid().quoteFor(plan, ask, { unitCents: await planPaid().unitPriceNow(plan), dealsOn, going });
}

const COLUMNS = () => `${planService().REQUEST_COLUMNS}, payment_id, unit_price_cents, fee_basis, hold_expires_at, guest_email, guest_token_hash`;

/** A held spot with the email and name the guest has just sent: they may have gone back from paying to correct them. */
async function withGuest(row, guest) {
  if (row.guest_email === guest.email && (row.guest_name || null) === guest.name) return row;
  await guestCheckout.correctPayment(row.payment_id, guest);
  const { data, error } = await supabaseAdmin.from('PlanRequest').update({ guest_email: guest.email, guest_name: guest.name, updated_at: nowIso() })
    .eq('id', row.id).eq('status', 'paying').select(COLUMNS()).maybeSingle();
  if (error) throw new Error(`Failed to save the guest's details: ${error.message}`);
  // Paid for, or let go, this moment: asked again, it is read as it is then.
  if (!data) fail(409, 'payment_in_progress', 'Your payment is still being processed. Try again in a moment.');
  return data;
}

async function pay(postId, body = {}, { io = null } = {}) {
  const guest = guestCheckout.guestFrom(body, { nameRequired: true });
  const plan = await loadFor(postId);
  const receipt = await guestCheckout.receiptTokenFor('plan', postId, guest.requestId);
  const payer = guestCheckout.guestPayer(guest, receipt);
  const ask = await partyOf(plan, body);
  const seats = rules.seatsFor(plan, ask.party_size, ask.kids_count);
  const answer = async (row) => ({ payment: await planPaid().paymentFor(plan, row, payer), hold_expires_at: row.hold_expires_at, guest_receipt_token: receipt.token });

  const readMine = async () => {
    const { data, error } = await supabaseAdmin.from('PlanRequest').select(COLUMNS()).eq('guest_token_hash', receipt.hash).eq('post_id', postId).maybeSingle();
    if (error) throw new Error(`Failed to read the spot: ${error.message}`);
    return data;
  };
  const alreadyIn = () => fail(409, 'already_in', "You've already paid for this. Your receipt is in your email.");
  let mine = await readMine();
  if (mine?.status === 'accepted') alreadyIn();
  if (mine && ['left', 'removed'].includes(mine.status)) fail(409, 'start_again', 'Start again to join this plan.');
  // Their first payment may have gone through, which is asked before anything else is done with it. Once: no card was just
  // handed over here, and one still being taken can't be let go below.
  if (mine?.payment_id) {
    const outcome = await planPaid().finalize(postId, mine.id, { io, waits: false });
    if (outcome === 'in') alreadyIn();
    if (outcome === 'ended') assertOpen(await loadFor(postId));
    mine = await readMine();
  }
  if (mine?.status === 'paying' && Date.parse(mine.hold_expires_at) > Date.now()
    && mine.party_size === ask.party_size && (mine.kids_count ?? null) === (ask.kids_count ?? null)) return answer(await withGuest(mine, guest));
  assertOpen(plan);
  await guestCheckout.checkLimits({ email: guest.email, businessId: plan.business_user_id });
  // Whether there is room comes first, their own held spot counted as theirs to use: a spot they can pay for is never
  // given up for more than the plan has. The people waiting who fit come before a guest, as before anyone new
  // (planActions.seatsForNewcomer); a hold that ran out is no longer theirs.
  const holding = mine?.status === 'paying' && Date.parse(mine.hold_expires_at) > Date.now();
  const others = (await actions()._activeRequests(postId)).filter((r) => r.id !== mine?.id);
  const taken = holding ? [...others, mine] : others;
  const { free, left } = await actions()._seatsForNewcomer(plan, taken);
  const heldSeats = holding ? rules.seatsFor(plan, mine.party_size, mine.kids_count) : 0;
  const offerLine = () => actions()._offerOpenSpots(plan, { io }).catch((err) => logger.warn('plans.guest_spots.offer_failed', { planId: postId, error: err.message }));
  if (seats > left + heldSeats) {
    // Their own hold that ran out, unpaid, ends here; then the line has whatever is free.
    const lapsed = mine?.status === 'paying' && !holding;
    if (lapsed) {
      await planPaid().letGoFirst(mine);
      await supabaseAdmin.from('PlanRequest').update({ status: 'expired', updated_at: nowIso() }).eq('id', mine.id).eq('status', 'paying').lt('hold_expires_at', nowIso());
    }
    if (lapsed || free > left) await offerLine();
    fail(409, 'full', 'This plan is full.');
  }
  if (mine) await planPaid().letGoFirst(mine);

  const stamp = nowIso();
  const row = {
    ...ask, note: null, status: 'paying', decided_by: null, decided_at: null, distance_band: null, queued_at: stamp, updated_at: stamp,
    // The page is the business's own link to its plan: a sale of its own.
    way_in: 'own_link', guest_email: guest.email, guest_name: guest.name, guest_token_hash: receipt.hash,
    ...await planPaid().payingFields(plan, null, 'own_link'), payment_id: null,
  };
  const write = mine
    ? supabaseAdmin.from('PlanRequest').update(row).eq('id', mine.id).eq('status', mine.status)
    : supabaseAdmin.from('PlanRequest').insert({ ...row, id: planPaid().uuidFrom(`plan-guest:${receipt.hash}`), post_id: postId, ask_count: 1, created_at: stamp });
  const { data: saved, error: saveError } = await write.select(COLUMNS()).maybeSingle();
  if (saveError && saveError.code !== '23505') throw new Error(`Failed to hold the spot: ${saveError.message}`);
  if (!saved) {
    // The other of two taps holds it: the same payment.
    const { data: now } = await supabaseAdmin.from('PlanRequest').select(COLUMNS()).eq('guest_token_hash', receipt.hash).eq('post_id', postId).maybeSingle();
    if (now?.status !== 'paying') fail(409, 'payment_in_progress', 'Your payment is still being processed. Try again in a moment.');
    return answer(now);
  }
  // Two people can take the last spot at once: one of them keeps it, before any card is asked for.
  const held = await planPaid().payForHeldSpot(plan, saved, payer);
  if (held.full) fail(409, 'full', 'This plan is full.');
  // Seats set aside for the line, or given up by a guest now bringing fewer people: the line has them.
  if (free > left || seats < heldSeats) await offerLine();
  return { ...held, guest_receipt_token: receipt.token };
}

/** The guest's spot by their token, on this plan. */
async function spotOf(postId, token) {
  const found = await guestCheckout.rowForReceipt(token, ['plan']);
  if (!found || found.row.post_id !== postId) fail(404, 'not_found', "We couldn't find your spot.");
  return found;
}

/** What the guest reads of their spot. */
async function spotView(plan, row) {
  const { data: now } = await supabaseAdmin.from('PlanRequest').select('*').eq('id', row.id).single();
  const isIn = now.status === 'accepted';
  const returnedRefunds = require('../returnedRefunds');
  const returned = now.refunded_cents > 0 ? (await returnedRefunds.shownFor([now.payment_id])).get(now.payment_id) || null : null;
  const paid = planPaid().paidView(plan, now, null, { returned }) || {};
  return {
    status: isIn ? 'in' : 'left', text: isIn ? `You're in: ${plan.post.title}` : `You're not in ${plan.post.title} any more.`,
    paid_text: paid.text || null, refunded_cents: returnedRefunds.payerReads(now.refunded_cents, returned).cents, refund_note: paid.refund_note || null, leave_text: isIn ? paid.leave_text || null : null,
    refund_until: now.refund_until, starts_at: plan.post.event_date, ends_at: plan.post.event_end_date, timezone: rules.timezoneForPlan(plan),
    place: plan.place_name || plan.place_address ? { name: plan.place_name || null, address: plan.place_address || null } : null,
  };
}

async function confirm(postId, body = {}, { io = null } = {}) {
  const { row } = await spotOf(postId, body.guest_receipt_token);
  if (!row.payment_id) fail(409, 'no_payment', 'No payment was started for this plan.');
  await planPaid().settleOrFail(postId, row, { io, showLeft: true });
  const { row: now, payment } = await spotOf(postId, body.guest_receipt_token);
  return { spot: await spotView(await planService().loadPlanRow(postId), now), ...(payment?.captured_at ? guestCheckout.claimTokenFor({ kind: 'plan', row: now }) : {}) };
}

/** The guest can't come: out of the plan, with their money back where the plan's own rule gives it. */
async function leave(postId, body = {}, { io = null } = {}) {
  const { row } = await spotOf(postId, body.guest_receipt_token);
  const plan = await planService().loadPlanRow(postId);
  if (!plan) fail(404, 'not_found', "This plan isn't available.");
  if (row.user_id) fail(409, 'sign_in_needed', 'This spot is saved to an account. Sign in to change it.');
  if (['accepted', 'paying'].includes(row.status)) {
    const wasIn = row.status === 'accepted';
    const { data: changed, error } = await supabaseAdmin.from('PlanRequest').update({ status: wasIn ? 'left' : 'withdrawn', updated_at: nowIso() })
      .eq('id', row.id).eq('status', row.status).select('id');
    if (error) throw new Error(`Failed to leave the plan: ${error.message}`);
    if (changed?.length) {
      await planPaid().onLeave(plan, row.id, { reason: 'withdraw', wasStatus: row.status });
      if (wasIn) {
        const who = actions().partyLabel(guestCheckout.guestShortName(row.guest_name), rules.seatsFor(plan, row.party_size, row.kids_count));
        if (plan.chat_room_id) await require('./planChat').systemLine(plan.chat_room_id, plan.host_user_id, `${who} can't make it`);
        const going = await actions()._seatsNow(plan, await actions()._activeRequests(postId));
        await require('./planNotifications').guestLeft({ plan, request: row, guestName: who, goingCount: going });
      }
      await actions()._offerOpenSpots(plan, { io });
    }
  }
  return { spot: await spotView(plan, row) };
}

module.exports = { takesGuests, quote, pay, confirm, leave };
