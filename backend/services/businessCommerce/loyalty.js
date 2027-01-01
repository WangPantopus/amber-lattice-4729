'use strict';

/**
 * A business's punch card (Phase C1.4): one program a business ("BusinessLoyaltyProgram"), one card a customer at
 * that business ("CustomerLoyaltyCard").
 *
 *   stamps   one stamp for each paid order of at least min_order_cents; target_value stamps earn one reward
 *   spend    the cents of each such order add up; every target_value cents earn one reward
 *
 * The rules that hold everywhere here (invariant PC-INV-4):
 *  - A card is only ever changed by the database's own functions, under the card's row lock: credit_loyalty_card,
 *    reverse_loyalty_credit, consume_loyalty_reward and restore_loyalty_reward. Each is keyed by what it is for
 *    (`order:<id>` for a storefront order, `payment:<id>` for a counter or pay-link payment; an order's id for its
 *    reward), so a replayed webhook, a retry or two taps never stamp, reverse, take or give back twice.
 *  - What is credited is the sale alone (subtotal less its discount): never tax or a tip. A sale a gift card paid
 *    counts whole: buying the gift card earned nothing.
 *  - A reward is a discount on one card order of a signed-in buyer. It is taken when the order is placed and given
 *    back when the order ends without being accepted.
 *  - Crediting follows a payment and never fails or delays it: credit() and reverse() never throw.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const shared = require('../businessMoney/shared');
const { patientRpc } = require('./patientRpc');

const PROGRAM_COLUMNS = 'id, business_user_id, is_active, program_kind, title, target_value, min_order_cents, reward_kind, reward_value, '
  + 'reward_max_cents, reward_expires_days, created_at, updated_at';
const CARD_COLUMNS = 'id, program_id, business_user_id, user_id, progress_value, rewards_available, lifetime_earned, lifetime_redeemed, last_earned_at, updated_at';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REWARD_LABEL = 'Loyalty reward';
const ONE_SOURCE = 'Use either a coupon or a loyalty reward on one order.';

const fail = (status, code, error, extra = {}) => Object.assign(new Error(error), { statusCode: status, code, ...extra });
const invalid = (field, error) => fail(400, 'VALIDATION', error, { field });
const unavailable = (error = "We couldn't do that right now. Please try again.") => fail(503, 'UNAVAILABLE', error);
const money = (cents) => shared.money(cents);
const iso = (at) => (at ? new Date(at).toISOString() : null);

// ── Words ────────────────────────────────────────────────────

function rewardText(program) {
  const cap = Number.isSafeInteger(program.reward_max_cents) ? ` (up to ${money(program.reward_max_cents)})` : '';
  if (program.reward_kind === 'fixed_cents') return `${money(program.reward_value)} off`;
  return program.reward_value >= 100 ? `A free order${cap}` : `${program.reward_value}% off${cap}`;
}

const targetText = (program) => (program.program_kind === 'stamps' ? `${program.target_value} orders` : `${money(program.target_value)} spent`);

function progressText(program, progress) {
  return program.program_kind === 'stamps' ? `${progress} of ${program.target_value} orders` : `${money(progress)} of ${money(program.target_value)}`;
}

/** The program as its owner reads it (LoyaltyProgramDTO). */
function programView(program) {
  if (!program) return null;
  return {
    id: program.id, is_active: program.is_active === true, program_kind: program.program_kind, title: program.title,
    target_value: program.target_value, target_text: targetText(program),
    min_order_cents: program.min_order_cents, min_order_text: money(program.min_order_cents),
    reward_kind: program.reward_kind, reward_value: program.reward_value,
    reward_max_cents: program.reward_max_cents ?? null, reward_expires_days: program.reward_expires_days ?? null,
    reward_text: rewardText(program), created_at: iso(program.created_at), updated_at: iso(program.updated_at),
  };
}

/** The program as anyone reads it on the business's page (`loyalty_summary`). */
function summaryOf(program) {
  return {
    title: program.title, program_kind: program.program_kind, target_value: program.target_value, min_order_cents: program.min_order_cents,
    reward_text: rewardText(program), target_text: targetText(program), min_order_text: money(program.min_order_cents),
  };
}

// ── Reading ──────────────────────────────────────────────────

async function readProgram(businessUserId) {
  if (!UUID.test(String(businessUserId || ''))) return null;
  const { data, error } = await supabaseAdmin.from('BusinessLoyaltyProgram').select(PROGRAM_COLUMNS).eq('business_user_id', businessUserId).maybeSingle();
  if (error) throw unavailable();
  return data || null;
}

async function readCard(businessUserId, userId) {
  if (!userId) return null;
  const { data, error } = await supabaseAdmin.from('CustomerLoyaltyCard').select(CARD_COLUMNS)
    .eq('business_user_id', businessUserId).eq('user_id', userId).maybeSingle();
  if (error) throw unavailable();
  return data || null;
}

/**
 * The rewards on a card that can be used now. Where the program says a reward lapses, the card's rewards do so that
 * many days after it last earned one.
 */
function usableRewards(program, card, nowMs = Date.now()) {
  const held = card?.rewards_available || 0;
  return held && ranOut(program, card, nowMs) ? 0 : held;
}

/** Whether what this card earned has run out. At the very moment it lapses it is gone, as the database counts it (credit_loyalty_card). */
function ranOut(program, card, nowMs = Date.now()) {
  if (!program?.reward_expires_days || !card?.last_earned_at) return false;
  return Date.parse(card.last_earned_at) + program.reward_expires_days * 24 * 60 * 60 * 1000 <= nowMs;
}

/** The reward in the shop's own terms, before the word "reward": "$5", "20% off" or "free order". */
function rewardName(program) {
  if (program.reward_kind === 'fixed_cents') return money(program.reward_value).replace(/\.00$/, '');
  return program.reward_value >= 100 ? 'free order' : `${program.reward_value}% off`;
}

// A card keeps its newest 200 entries (loyalty_events_append). An order whose reward's entry has dropped out of them is not known any
// more: whether that reward is still used can't be told, and the database gives none back without it.
const MOST_EVENTS = 200;

/**
 * What a card knows of the reward an order used: { state, first, stamped, full } or null when it knows nothing (any more). `state`: "used",
 * "back", or "kept": used, and the customer was told of the refund without it, as it had run out by then. That stays so. `first`: its entry is the oldest there is; `full`: one entry more pushes the oldest out. `stamped`: the order's own credit is
 * there, or an entry that keeps it off; `open`: it is there and still counts.
 */
function knownOf(events, orderId) {
  const all = Array.isArray(events) ? events : [];
  const at = all.findLastIndex((e) => e.kind === 'redeem' && e.ref === `reward:${orderId}`);
  const event = all[at];
  const stamp = all.findLast((e) => e.kind === 'credit' && e.ref === `order:${orderId}`);
  const own = { stamped: Boolean(stamp), open: Boolean(stamp) && !stamp.reversed_at };
  const told = all.filter((e) => String(e.ref).startsWith(`told:refund:${orderId}:`)).map((e) => String(e.ref).endsWith(':back'));
  // One noted as given back without ever being taken (restore_loyalty_reward) never came back to anybody.
  if (!event || (event.restored_at && event.restored_at === event.at)) {
    // The entry that the customer was told so (toldRef) says it too, after the reward's own has dropped out.
    if (told.includes(true)) return { state: 'back', first: false, full: false, ...own };
    // So does the one that it had run out by then (keptRef).
    return all.some((e) => e.ref === `told:refund:${orderId}:kept`) ? { state: 'kept', first: false, full: false, ...own } : null;
  }
  return { state: event.restored_at ? 'back' : told.includes(false) ? 'kept' : 'used', first: at === 0, full: all.length >= MOST_EVENTS, ...own };
}

/**
 * For the refund screen: order → { name, ranOut } of the reward it used, only where the customer's card still shows this very order's
 * reward as used. Without that nothing is offered, as it couldn't be given back. Empty when it can't be read.
 */
async function usedRewards(businessUserId, orders) {
  const out = new Map();
  if (!orders.length) return out;
  try {
    const program = await readProgram(businessUserId);
    if (!program) return out;
    const cards = await shared.readByIds([...new Set(orders.map((order) => order.customer_user_id))], (some) => supabaseAdmin.from('CustomerLoyaltyCard')
      .select('user_id, last_earned_at, recent_events').eq('business_user_id', businessUserId).in('user_id', some));
    const cardOf = new Map(cards.map((card) => [card.user_id, card]));
    for (const order of orders) {
      const card = cardOf.get(order.customer_user_id);
      if (card && knownOf(card.recent_events, order.id)?.state === 'used') out.set(order.id, { name: rewardName(program), ranOut: ranOut(program, card) });
    }
  } catch (err) {
    logger.warn('loyalty.used_rewards_unread', { businessUserId, error: err.message });
  }
  return out;
}

/**
 * For the page of an order that ended without being picked up: order id → what its punch card shows of the reward it used, in endedWords.js's words.
 * Orders that used none are left out; so are those that can't be read. Never throws.
 */
async function endedRewards(orders) {
  const out = new Map();
  const mine = orders.filter((order) => order.loyalty_reward_applied && order.customer_user_id);
  if (!mine.length) return out;
  try {
    const cards = await shared.readByIds([...new Set(mine.map((order) => order.business_user_id))], (some) => supabaseAdmin.from('CustomerLoyaltyCard')
      .select('business_user_id, user_id, last_earned_at, recent_events').in('business_user_id', some).in('user_id', [...new Set(mine.map((order) => order.customer_user_id))]));
    const programs = new Map(await Promise.all([...new Set(mine.map((order) => order.business_user_id))].map(async (id) => [id, await readProgram(id)])));
    for (const order of mine) {
      const card = cards.find((one) => one.business_user_id === order.business_user_id && one.user_id === order.customer_user_id);
      const known = knownOf(card?.recent_events, order.id);
      // One that was never sent may never have taken it: it is on the card as before.
      if (!known) out.set(order.id, !order.placed_at ? 'back' : (card?.recent_events || []).some((e) => e.ref === lostRef(order.id)) ? 'unknown' : 'not_shown');
      else if (known.state !== 'back') out.set(order.id, 'later');
      else out.set(order.id, ranOut(programs.get(order.business_user_id), card) ? 'ran_out' : 'back');
    }
  } catch (err) {
    logger.warn('loyalty.ended_rewards_unread', { error: err.message });
  }
  return out;
}

/**
 * What became of the reward an order used: { name, state, kept, over, first, full, stamped, open }, `over`: the card's rewards have run out by now, state "used", "ran_out" (used, and by now too old to come
 * back) or "back" (knownOf). Null when the card doesn't know it (any more). Throws when it can't be read.
 */
async function rewardOfOrder({ businessUserId, userId, orderId }) {
  const [program, found] = await Promise.all([readProgram(businessUserId),
    supabaseAdmin.from('CustomerLoyaltyCard').select('last_earned_at, recent_events').eq('business_user_id', businessUserId).eq('user_id', userId).maybeSingle()]);
  if (found.error) throw unavailable();
  const known = knownOf(found.data?.recent_events, orderId);
  if (!program || !known) return null;
  return { ...known, name: rewardName(program), kept: known.state === 'kept', over: ranOut(program, found.data), state: known.state === 'kept' || (known.state === 'used' && ranOut(program, found.data)) ? 'ran_out' : known.state };
}

// ── The owner's setup ────────────────────────────────────────

const whole = (value) => (Number.isSafeInteger(value) ? value : NaN);
const between = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

/** The program a PUT body asks for, checked against the table's own limits. Throws 400 VALIDATION with `field`. */
function programFrom(body = {}) {
  if (typeof body.is_active !== 'boolean') throw invalid('is_active', 'Choose whether the punch card is on.');
  if (!['stamps', 'spend'].includes(body.program_kind)) throw invalid('program_kind', 'Choose stamps or spend.');
  const title = typeof body.title === 'string' ? body.title.replace(/\s+/g, ' ').trim() : '';
  if (!title || title.length > 80) throw invalid('title', 'Give the punch card a name of up to 80 characters.');
  const target = whole(body.target_value);
  if (body.program_kind === 'stamps' && !between(target, 2, 30)) throw invalid('target_value', 'A reward can take 2 to 30 orders.');
  if (body.program_kind === 'spend' && !between(target, 1000, 1000000)) throw invalid('target_value', 'A reward can take $10 to $10,000 of spending.');
  const minOrder = body.min_order_cents === undefined || body.min_order_cents === null ? 500 : whole(body.min_order_cents);
  if (!between(minOrder, 100, 50000)) throw invalid('min_order_cents', 'The smallest order that counts can be $1 to $500.');
  if (!['fixed_cents', 'percent_off'].includes(body.reward_kind)) throw invalid('reward_kind', 'Choose an amount off or a percent off.');
  const reward = whole(body.reward_value);
  if (body.reward_kind === 'fixed_cents' && !between(reward, 100, 50000)) throw invalid('reward_value', 'The reward can be $1 to $500 off.');
  if (body.reward_kind === 'percent_off' && !between(reward, 5, 100)) throw invalid('reward_value', 'The reward can be 5% to 100% off.');
  const sent = (value) => value !== undefined && value !== null;
  let cap = null;
  if (sent(body.reward_max_cents)) {
    if (body.reward_kind !== 'percent_off') throw invalid('reward_max_cents', 'Only a percent off can have a most it takes off.');
    cap = whole(body.reward_max_cents);
    if (!between(cap, 100, 50000)) throw invalid('reward_max_cents', 'The most a reward takes off can be $1 to $500.');
  }
  let expires = null;
  if (sent(body.reward_expires_days)) {
    expires = whole(body.reward_expires_days);
    if (!between(expires, 7, 365)) throw invalid('reward_expires_days', 'A reward can last 7 to 365 days.');
  }
  return { is_active: body.is_active, program_kind: body.program_kind, title, target_value: target, min_order_cents: minOrder,
    reward_kind: body.reward_kind, reward_value: reward, reward_max_cents: cap, reward_expires_days: expires };
}

async function statsOf(businessUserId) {
  const { data, error } = await supabaseAdmin.rpc('business_loyalty_stats', { p_business_user_id: businessUserId });
  if (error || !data) throw unavailable();
  return { enrolled_count: data.enrolled_count || 0, rewards_issued: data.rewards_issued || 0, rewards_redeemed: data.rewards_redeemed || 0 };
}

/** `GET /api/businesses/:businessId/loyalty`: { program, stats }. */
async function forOwner(businessUserId) {
  const [program, stats] = await Promise.all([readProgram(businessUserId), statsOf(businessUserId)]);
  return { program: programView(program), stats };
}

/** `PUT /api/businesses/:businessId/loyalty`: makes or changes the business's one program. Answers as forOwner. */
async function save(businessUserId, body) {
  const next = programFrom(body);
  const current = await readProgram(businessUserId);
  if (current && current.program_kind !== next.program_kind) {
    // Stamps and cents are counted in the same column: a card part-way through one can't be read as the other.
    const { count, error } = await supabaseAdmin.from('CustomerLoyaltyCard').select('id', { count: 'exact', head: true })
      .eq('business_user_id', businessUserId).or('progress_value.gt.0,rewards_available.gt.0');
    if (error) throw unavailable();
    if (count) throw fail(409, 'LOYALTY_KIND_LOCKED', "Customers already have progress on this card, so its kind can't change.");
  }
  const { error } = await supabaseAdmin.from('BusinessLoyaltyProgram')
    .upsert({ business_user_id: businessUserId, ...next, updated_at: new Date().toISOString() }, { onConflict: 'business_user_id' });
  if (error) {
    logger.warn('loyalty.program_not_saved', { businessUserId, error: error.message });
    // A limit the table itself keeps (its CHECKs) reads as a bad value, never as a fault.
    if (error.code === '23514') throw invalid('target_value', "That punch card can't be saved. Check its numbers.");
    // A first stamp landed between the count above and this write: the database keeps the kind (its own guard).
    if (error.code === 'PT409') throw fail(409, 'LOYALTY_KIND_LOCKED', "Customers already have progress on this card, so its kind can't change.");
    throw unavailable("We couldn't save the punch card. Please try again.");
  }
  return forOwner(businessUserId);
}

// ── The public page and the buyer ────────────────────────────

/**
 * The page keys of `GET /api/businesses/public/:username`: { loyalty_summary } while the program is on (with
 * `viewer_card` for a signed-in viewer who is not on the business's team), else {}. Never throws.
 */
async function pageKeys({ businessUserId, viewerId = null }) {
  try {
    const program = await readProgram(businessUserId);
    if (!program || program.is_active !== true) return {};
    const summary = summaryOf(program);
    if (viewerId && viewerId !== businessUserId && !(await shared.isBusinessInsider(businessUserId, viewerId))) {
      const card = await readCard(businessUserId, viewerId);
      const progress = card?.progress_value || 0;
      summary.viewer_card = { progress_value: progress, rewards_available: usableRewards(program, card), progress_text: progressText(program, progress) };
    }
    return { loyalty_summary: summary };
  } catch (err) {
    logger.warn('loyalty.page_keys_unread', { businessUserId, error: err.message });
    return {};
  }
}

/** `GET /api/loyalty/mine`: the signed-in buyer's cards with progress or a reward, newest activity first. */
async function mine(userId) {
  const { data: cards, error } = await supabaseAdmin.from('CustomerLoyaltyCard').select(CARD_COLUMNS).eq('user_id', userId)
    .or('progress_value.gt.0,rewards_available.gt.0').order('updated_at', { ascending: false }).limit(200);
  if (error) throw unavailable();
  if (!cards?.length) return { cards: [] };
  const businessIds = [...new Set(cards.map((c) => c.business_user_id))];
  let programs; let users; let profiles;
  try {
    [programs, users, profiles] = await Promise.all([
      shared.readByIds(businessIds, (some) => supabaseAdmin.from('BusinessLoyaltyProgram').select(PROGRAM_COLUMNS).in('business_user_id', some)),
      shared.readByIds(businessIds, (some) => supabaseAdmin.from('User').select('id, name, username, profile_picture_url, account_type').in('id', some)),
      shared.readByIds(businessIds, (some) => supabaseAdmin.from('BusinessProfile').select('business_user_id, is_published').in('business_user_id', some)),
    ]);
  } catch (err) {
    throw unavailable();
  }
  const programOf = new Map(programs.map((p) => [p.business_user_id, p]));
  const userOf = new Map(users.map((u) => [u.id, u]));
  const published = new Set(profiles.filter((p) => p.is_published === true).map((p) => p.business_user_id));
  const out = [];
  for (const card of cards) {
    const program = programOf.get(card.business_user_id);
    const user = userOf.get(card.business_user_id);
    if (!program || !user || user.account_type !== 'business' || !published.has(card.business_user_id)) continue;
    out.push({
      id: card.id,
      business: { id: user.id, username: user.username || null, name: (user.name || user.username || 'A business').trim(), logo_url: user.profile_picture_url || null },
      program: { title: program.title, program_kind: program.program_kind, target_value: program.target_value, min_order_cents: program.min_order_cents,
        reward_text: rewardText(program), target_text: targetText(program), is_active: program.is_active === true },
      progress_value: card.progress_value || 0,
      // Also while the business has the card turned off (`program.is_active` false): what was earned is kept and
      // shown as waiting; it can't be used until the card is on again (forCheckout).
      rewards_available: usableRewards(program, card),
      progress_text: progressText(program, card.progress_value || 0),
      last_earned_at: iso(card.last_earned_at),
    });
  }
  return { cards: out };
}

// ── Checkout ─────────────────────────────────────────────────

/** What one reward takes off a sale of `subtotalCents`: never more than the sale. */
function discountFor(program, subtotalCents) {
  if (program.reward_kind === 'fixed_cents') return Math.min(program.reward_value, subtotalCents);
  const off = Math.round((subtotalCents * program.reward_value) / 100);
  return Math.min(subtotalCents, Number.isSafeInteger(program.reward_max_cents) ? Math.min(off, program.reward_max_cents) : off);
}

const sentCoupon = (body) => Boolean(body?.offer_delivery_id || body?.coupon_code || body?.offer_redemption_id);

/** One discount an order (PC-INV-6): a reward asked for beside a coupon is refused, in preview and in create. */
function assertOneSource(body) {
  if (body?.apply_loyalty_reward === true && sentCoupon(body)) throw invalid('apply_loyalty_reward', ONE_SOURCE);
}

/**
 * The business's punch card as a bag's checkout reads it. Nothing is written or taken. Answers null when the business
 * has no program that is on, else
 *   { program, card, usable, asked, applied, discountCents, error, reason }
 * `asked`: the buyer sent apply_loyalty_reward. A reward that can't be used leaves `applied` false with why.
 */
async function forCheckout({ businessUserId, body, viewer, paymentMode, subtotalCents }) {
  assertOneSource(body);
  const asked = body?.apply_loyalty_reward === true;
  let program;
  try {
    program = await readProgram(businessUserId);
  } catch (err) {
    if (!asked) return null;
    throw err;
  }
  if (!program || program.is_active !== true) {
    return asked ? { program: null, card: null, usable: 0, asked, applied: false, discountCents: 0, reason: 'no_reward', error: "This business doesn't have a punch card right now." } : null;
  }
  const base = { program, card: null, usable: 0, asked, applied: false, discountCents: 0, error: null, reason: null };
  if (!viewer?.id) return asked ? { ...base, reason: 'sign_in_required', error: 'Sign in to use a reward.' } : base;
  let card;
  try {
    card = await readCard(businessUserId, viewer.id);
  } catch (err) {
    if (asked) return { ...base, reason: 'unavailable', error: "We couldn't check your reward. Please try again." };
    return base;
  }
  const usable = usableRewards(program, card);
  const read = { ...base, card, usable };
  if (!asked) return read;
  if (paymentMode !== 'prepaid') return { ...read, reason: 'prepaid_only', error: 'Rewards come off card orders. Pay by card to use yours.' };
  if (usable < 1) return { ...read, reason: 'no_reward', error: "You don't have a reward to use yet." };
  return { ...read, applied: true, discountCents: discountFor(program, subtotalCents) };
}

/**
 * The `loyalty` key of an order preview (addendum L3) from forCheckout's answer and the priced sale; undefined when
 * the business has no program that is on.
 */
function previewKey(read, { viewer, paymentMode, saleCents }) {
  if (!read?.program) return undefined;
  const { program, card } = read;
  const progress = card?.progress_value || 0;
  return {
    ...summaryOf(program),
    progress_value: progress, rewards_available: read.usable, progress_text: progressText(program, progress),
    applied: read.applied, discount_cents: read.applied ? read.discountCents : 0,
    discount_text: read.applied && read.discountCents > 0 ? `-${money(read.discountCents)}` : money(0),
    label: read.applied ? REWARD_LABEL : null,
    error: read.applied ? null : read.error || null,
    ...(read.asked && !read.applied && read.reason ? { reason: read.reason } : {}),
    earns: Boolean(viewer?.id) && paymentMode === 'prepaid' && saleCents >= program.min_order_cents,
  };
}

// ── The card's own moves (database functions) ────────────────

async function rpc(name, args) {
  const { data, error } = await patientRpc(name, args);
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return data;
}

/**
 * Takes one reward off the buyer's card for an order (once an order, however often it is asked). Answers
 * { ok: true } or { ok: false, reason: 'no_reward' | 'order_ended' | 'unavailable' }. 'order_ended': the order ended and
 * was settled before its reward was taken (restore_loyalty_reward remembers that), so none is taken for it now.
 */
async function consume({ businessUserId, userId, orderId }) {
  try {
    const answer = await rpc('consume_loyalty_reward', { p_business_user_id: businessUserId, p_user_id: userId, p_order_id: orderId });
    if (answer?.ok !== true) {
      logger.info('loyalty.reward_refused', { orderId, error: answer?.error });
      return { ok: false, reason: answer?.error === 'REWARD_ALREADY_RESTORED' ? 'order_ended' : 'no_reward' };
    }
    return { ok: true };
  } catch (err) {
    logger.warn('loyalty.reward_not_taken', { orderId, error: err.message });
    return { ok: false, reason: 'unavailable' };
  }
}

/**
 * Gives back the reward an order took, once, and says what the database did: "restored" now, "already", "none" (the card doesn't know of
 * one), or null when it has to be asked again. Never throws.
 */
async function giveBack({ businessUserId, userId, orderId }) {
  try {
    const answer = await rpc('restore_loyalty_reward', { p_business_user_id: businessUserId, p_user_id: userId, p_order_id: orderId });
    if (answer?.restored) logger.info('loyalty.reward_restored', { orderId });
    if (answer?.ok !== true) return null;
    if (answer.restored === true) return 'restored';
    return answer.reason === 'ALREADY_RESTORED' ? 'already' : 'none';
  } catch (err) {
    logger.warn('loyalty.reward_not_restored', { orderId, error: err.message });
    return null;
  }
}

/** The same for an order that ended. Answers whether it is settled (true also when there was none to give back). */
const restore = async (asked) => (await giveBack(asked)) !== null;

/**
 * Credits a paid sale to the buyer's card: a stamp, or its cents. `sourceRef` names the payment or the order, so the
 * same sale is credited once. Answers true when there is nothing left to do. Never throws.
 */
async function credit({ businessUserId, userId, sourceRef, saleCents }) {
  if (!businessUserId || !userId || !sourceRef || businessUserId === userId) return true;
  if (!Number.isSafeInteger(saleCents) || saleCents <= 0) return true;
  try {
    const answer = await rpc('credit_loyalty_card', { p_business_user_id: businessUserId, p_user_id: userId, p_source_ref: sourceRef, p_order_subtotal_cents: saleCents });
    if (answer?.credited) logger.info('loyalty.credited', { sourceRef, rewardsEarned: answer.rewards_earned || 0 });
    return answer?.ok === true;
  } catch (err) {
    logger.warn('loyalty.credit_later', { sourceRef, error: err.message });
    return false;
  }
}

/** Takes back the credit of a sale that was refunded in full (clamped at nothing; once a source). Never throws. */
async function reverse({ businessUserId, userId, sourceRef }) {
  if (!businessUserId || !userId || !sourceRef) return true;
  try {
    const answer = await rpc('reverse_loyalty_credit', { p_business_user_id: businessUserId, p_user_id: userId, p_source_ref: sourceRef });
    if (answer?.reversed) logger.info('loyalty.credit_reversed', { sourceRef, reason: answer.reason || null });
    return answer?.ok === true;
  } catch (err) {
    logger.warn('loyalty.reverse_later', { sourceRef, error: err.message });
    return false;
  }
}

/**
 * What a sale still counts for once part of it went back, on a card that counts dollars. Only ever lowers it. Answers what the
 * database says ({ lowered, reason }), or null when it has to be asked again. Never throws.
 */
async function lower({ businessUserId, userId, sourceRef, saleCents }) {
  try {
    const answer = await rpc('lower_loyalty_credit', { p_business_user_id: businessUserId, p_user_id: userId, p_source_ref: sourceRef, p_sale_left_cents: saleCents });
    if (answer?.lowered) logger.info('loyalty.credit_lowered', { sourceRef, rewardsRemoved: answer.rewards_removed || 0 });
    return answer?.ok === true ? answer : null;
  } catch (err) {
    logger.warn('loyalty.lower_later', { sourceRef, error: err.message });
    return null;
  }
}

/**
 * A word kept on the card by a reference of its own, once: that a customer was told of something. As reverse_loyalty_credit keeps a
 * reference it doesn't know, it counts for nothing and is no visit. Answers false when it has to be asked again. Never throws.
 */
const note = ({ businessUserId, userId, ref }) => reverse({ businessUserId, userId, sourceRef: ref });
/** The word that a customer was told of a refund, by its own key; `back`: and that their reward is back. */
const toldRef = (key, back = false) => `told:${key}${back ? ':back' : ''}`;
/** The word that an order's reward had run out when its refund was through: it stays used, whatever they buy later. */
const keptRef = (orderId) => toldRef(`refund:${orderId}:kept`);
/** The word that an order ended and its reward couldn't be put back, as the card didn't show it any more (orderTender.closedReward). */
const lostRef = (orderId) => toldRef(`ended:${orderId}:lost`);

async function isNoted({ businessUserId, userId, refs }) {
  const { data, error } = await supabaseAdmin.from('CustomerLoyaltyCard').select('recent_events').eq('business_user_id', businessUserId).eq('user_id', userId).maybeSingle();
  if (error) throw unavailable();
  return (data?.recent_events || []).some((e) => refs.includes(e.ref));
}

// From when a refund of a part lowers what a sale counts for: the start of the first server with this. What was earned with money that
// went back before then stays as it is. One row of its own among the jobs' states, written once and never changed: of servers that
// begin together, the first to write it decides for all, also after a restart.
const REFUND_JOB = 'punch-card-refunds';
let refundsFrom = null;
async function refundsCountFrom() {
  if (refundsFrom) return refundsFrom;
  const { readStateOrThrow } = require('../../jobs/jobLock');
  let from = (await readStateOrThrow(REFUND_JOB))?.from;
  if (!from) {
    const now = Date.now();
    // When this server started, not now: what asks first may be the first refund itself.
    const row = { job_name: REFUND_JOB, locked_by: 'state', expires_at: new Date(now).toISOString(), state: { from: new Date(now - process.uptime() * 1000).toISOString() } };
    const { error } = await supabaseAdmin.from('job_locks').upsert(row, { onConflict: 'job_name', ignoreDuplicates: true });
    if (error) throw new Error(`the start couldn't be kept: ${error.message}`);
    // What is kept, whoever wrote it.
    from = (await readStateOrThrow(REFUND_JOB))?.from;
  }
  if (!Number.isFinite(Date.parse(from))) throw new Error("the start couldn't be read");
  refundsFrom = from;
  return from;
}

/**
 * The refunds that were made, in cents: `since` then, on a payment and, for an order, on its gift card; and `card`, all there ever
 * were on the payment. Money lost in a dispute is none of them (it raises `Payment.refunded_amount` without a refund).
 */
async function refundsMade({ paymentId = null, orderId = null }) {
  const from = Date.parse(await refundsCountFrom());
  const none = { data: [], error: null };
  const [card, gift] = await Promise.all([
    paymentId ? supabaseAdmin.from('Refund').select('amount, refund_succeeded_at').eq('payment_id', paymentId).eq('refund_status', 'succeeded') : none,
    orderId ? supabaseAdmin.from('BusinessGiftCardLedger').select('amount_cents, created_at').eq('order_id', orderId).eq('entry_kind', 'refund_credit') : none,
  ]);
  if (card.error || gift.error) throw new Error((card.error || gift.error).message);
  const rows = [...card.data.map((row) => [row.amount, row.refund_succeeded_at]), ...gift.data.map((row) => [row.amount_cents, row.created_at])];
  return {
    since: rows.reduce((sum, [cents, at]) => (Date.parse(at) >= from ? sum + cents : sum), 0),
    card: card.data.reduce((sum, row) => sum + row.amount, 0),
  };
}

/**
 * What a counter or pay-link payment counts for once money went back: all of it takes back what it earned; a part, on a card that
 * counts dollars, leaves what is left of the sale. A part comes off the sale alone, never off the tax or the tip, as for the
 * business's share (businessMoney/refunds.repricedShare), and only what went back since `refundsCountFrom`. `looking`: asked by the look for
 * missed steps, which leaves no entry for an old sale the card doesn't show: that would push out what others are known by. Answers true when
 * it is settled, "open" when the card doesn't show the sale (not yet, or no more), which nobody takes for settled, and false when it
 * failed. Never throws.
 */
async function afterPaymentRefund(payment, { kind, businessUserId, looking = false }) {
  if (kind !== 'pay_link' || !payment.payer_id || !(payment.refunded_amount > 0)) return true;
  const earned = { businessUserId, userId: payment.payer_id, sourceRef: `payment:${payment.id}` };
  const mayCome = Date.parse(payment.captured_at || payment.created_at) > Date.now() - 2 * 24 * 60 * 60 * 1000;
  const takeBack = async () => {
    try {
      return looking && !mayCome && !await isNoted({ businessUserId, userId: payment.payer_id, refs: [earned.sourceRef] }) ? 'open' : await reverse(earned);
    } catch (err) {
      logger.warn('loyalty.reverse_later', { sourceRef: earned.sourceRef, error: err.message });
      return false;
    }
  };
  // As recorded with the refund itself. Afterwards the status may have moved on (paid out, disputed), and a lost dispute is called
  // the same: then by the refunds made.
  if (payment.payment_status === 'refunded_full' && payment.dispute_status !== 'lost') return takeBack();
  const sale = payment.amount_total - (payment.tip_cents || 0) - (Number(payment.metadata?.tax_cents) || 0);
  let made;
  try {
    made = await refundsMade({ paymentId: payment.id });
  } catch (err) {
    logger.warn('loyalty.lower_later', { sourceRef: earned.sourceRef, error: err.message });
    return false;
  }
  if (!(made.since > 0)) return true;
  if (made.card >= payment.amount_total) return takeBack();
  const said = await lower({ ...earned, saleCents: Math.max(0, sale - made.since) });
  // Not there: its credit may still come with the rest of what follows the payment (invoicePayments), or it has dropped out.
  return said?.reason === 'NOT_CREDITED' ? 'open' : Boolean(said);
}

module.exports = {
  REWARD_LABEL, ONE_SOURCE, programFrom, programView, summaryOf, rewardText, targetText, progressText, usableRewards, discountFor,
  readProgram, readCard, endedRewards, lostRef, forOwner, save, pageKeys, mine, assertOneSource, forCheckout, previewKey, consume, restore, giveBack, credit, reverse, lower, afterPaymentRefund, refundsCountFrom, refundsMade,
  usedRewards, rewardOfOrder, note, isNoted, toldRef, keptRef,
};
