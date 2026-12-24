'use strict';

/**
 * Goods in Real-World Dispatch (Stage 2, Sub-Wave 2C): "Snap & Forget" selling with a standing price floor, renting
 * out with a refundable deposit, lending and giving away, and Demand Watch, all on the same `Dispatch` engine and
 * with no public board anywhere.
 *
 * An item is a `Dispatch` row (`dispatch_kind = 'item'`) whose origin is its owner; an offer on it is a
 * `DispatchInvite` row of the person who wants it; the floor is an `AgentRule` row. Everything a person reads of an
 * item comes out of views.js; every status moves through the database's functions; every cent moves through the
 * engine's one payment rail (money.js).
 *
 * `v1` is what the routes in routes/dispatchGoods.js call. Each function takes the signed-in `user` ({ id, role }) and
 * throws a refusal as an Error with `statusCode`, `code` and words safe to show. Below it are the functions the
 * engine and the assistant call.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const store = require('../store');
const flag = require('../flag');
const { fail, notFound, unavailable, same, isUuid } = require('../errors');
const policy = require('./policy');
const scope = require('./scope');
const slots = require('./slots');
const views = require('./views');
const items = require('./items');
const offers = require('./offers');
const handoff = require('./handoff');
const wants = require('./wants');
const people = require('./people');
const money = require('./money');
const runner = require('./runner');

/** The caller's view of an item or a want, once what they asked for is done. */
// ── The items a person offered on ────────────────────────────

const OPEN_INVITE = ['sent', 'quoted'];
const ENDED_INVITE = ['released', 'expired', 'declined'];
const TIME_TEXT = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}(:?\d{2})?)?$/;
const cursorOut = (row) => Buffer.from(`${row.sent_at}|${row.id}`, 'utf8').toString('base64url');
function cursorIn(value) {
  if (!value) return null;
  const [at, id, extra] = Buffer.from(String(value), 'base64url').toString('utf8').split('|');
  if (extra !== undefined || !TIME_TEXT.test(at || '') || !Number.isFinite(Date.parse(at)) || !isUuid(id)) {
    throw fail(400, 'VALIDATION', 'Start this list again.', { field: 'cursor' });
  }
  return { at, id };
}

/**
 * A page of this person's offers on items, newest first: only invites of item dispatches (never a job they were asked
 * to help with), by the offer's status and, where given, its item's. → { rows: [invite & { dispatch: { status } }], next_cursor }
 */
async function offersPage(userId, { statuses, itemStatuses = null, cursor = null, limit = 20 }) {
  const size = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));
  const after = cursorIn(cursor);
  let query = supabaseAdmin.from('DispatchInvite').select('*, dispatch:Dispatch!inner(dispatch_kind, status)')
    .eq('dispatch.dispatch_kind', 'item').eq('candidate_id', userId).eq('candidate_type', 'person').in('status', statuses);
  if (itemStatuses) query = query.in('dispatch.status', itemStatuses);
  if (after) query = query.or(`sent_at.lt."${after.at}",and(sent_at.eq."${after.at}",id.lt.${after.id})`);
  const { data, error } = await query.order('sent_at', { ascending: false }).order('id', { ascending: false }).limit(size + 1);
  if (error) throw unavailable();
  const rows = (data || []).slice(0, size);
  return { rows, next_cursor: (data || []).length > size ? cursorOut(rows[rows.length - 1]) : null };
}

const viewOf = async (user, dispatchId) => (await views.readById({ user, dispatchId })).dispatch;
const after = async (done, user) => ({ dispatch: await viewOf(user, (await done).id) });

const labelled = (keys, labels) => keys.map((key) => ({ key, label: labels[key] || key }));

/** The model's part, when the assistant's own module is on this server and answers in time; else null. */
async function assist(name, input, waitMs) {
  let run;
  try {
    // eslint-disable-next-line global-require
    ({ [name]: run } = require('../../ai/goodsAssist'));
  } catch {
    return null;
  }
  if (typeof run !== 'function') return null;
  let timer;
  try {
    return await Promise.race([run(input), new Promise((resolve) => { timer = setTimeout(() => resolve(null), waitMs); })]);
  } catch (err) {
    logger.warn('dispatch.goods.assist_skipped', { name, error: err.message });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What the assistant may answer a question about an item from, and nothing else: the item's own facts and what it
 * costs. Never the owner, the home, the street, the floor, the comparables or anyone's offer.
 */
function factsOf(row) {
  const specs = row.scope_packet?.item_specs || {};
  const asking = views.asking(row);
  return {
    title: specs.title || '', category: specs.category || null, condition: specs.condition || null, description: specs.description || '',
    brand: specs.brand || null, model: specs.model || null, dimensions: specs.dimensions || null, facts: specs.facts || [],
    route_mode: row.route_mode, price_text: asking.price_text, deposit_text: asking.deposit_text || null, max_days: asking.max_days || null,
    area_label: row.area_label || null,
  };
}

const v1 = {
  /** GET /goods/options: what this person may do, so a client never draws a mode that is off for them. */
  async options({ user }) {
    const paid = await flag.paidGoodsFor(user);
    const modes = policy.MODES.filter((mode) => paid || !policy.PAID_MODES.has(mode));
    return {
      modes: labelled(modes, policy.MODE_LABELS),
      categories: labelled(policy.CATEGORIES, policy.CATEGORY_LABELS),
      conditions: labelled(policy.CONDITIONS, policy.CONDITION_LABELS),
      access_kinds: scope.ACCESS_KINDS,
      attention_kinds: handoff.ATTENTION_KINDS,
      paid_goods: paid,
      limits: {
        photos: policy.LIMITS.photos, facts: policy.LIMITS.facts, open_items: policy.LIMITS.open_items, watches: policy.LIMITS.watches,
        min_price_cents: policy.LIMITS.min_price_cents, max_price_cents: policy.LIMITS.max_price_cents, max_deposit_cents: policy.LIMITS.max_deposit_cents,
        rental_days: policy.LIMITS.rental_days, pickup_within_days: policy.LIMITS.pickup_within_days,
        watch_radius_miles: policy.LIMITS.watch_radius_miles,
      },
    };
  },
  sellingDefaults: async ({ user }) => ({ selling_defaults: await items.sellingDefaults(user.id) }),
  saveSellingDefaults: async (input) => ({ selling_defaults: await items.saveSellingDefaults(input) }),

  /**
   * POST /goods/items/draft-from-photos: a suggestion for the item's facts from its photos, and the local
   * comparables. Nothing is saved. With the model off or late the suggestion is empty and the form is filled by hand.
   */
  async draftFromPhotos({ user, photoFileIds, hint = null, homeId = null, category = null, condition = null }) {
    await people.assertAdult(user.id);
    const home = await people.homeOf(user.id, homeId);
    // eslint-disable-next-line global-require
    const photos = await require('../scope').ownPhotos(photoFileIds, user.id, 'photo_file_ids');
    const suggested = photos.length ? await assist('draftItemFromPhotos', { photoUrls: photos.map((photo) => photo.url), hint, categories: policy.CATEGORIES, conditions: policy.CONDITIONS }, 12000) : null;
    const picked = policy.CATEGORIES.includes(suggested?.category) ? suggested.category : policy.CATEGORIES.includes(category) ? category : null;
    const state = policy.CONDITIONS.includes(suggested?.condition) ? suggested.condition : policy.CONDITIONS.includes(condition) ? condition : null;
    return {
      ai: suggested ? 'ok' : 'off',
      suggested: suggested ? {
        title: String(suggested.title || '').slice(0, 120), category: picked, condition: state,
        description: policy.hasContactDetails(suggested.description) ? '' : String(suggested.description || '').slice(0, 1000),
        brand: String(suggested.brand || '').slice(0, 80) || null, model: String(suggested.model || '').slice(0, 80) || null,
        facts: (Array.isArray(suggested.facts) ? suggested.facts : []).slice(0, policy.LIMITS.facts)
          .map((fact) => ({ label: String(fact?.label || '').slice(0, 40), value: String(fact?.value || '').slice(0, 120) })).filter((fact) => fact.label && fact.value),
      } : null,
      photos,
      comps: picked ? await items.compsFor({ category: picked, condition: state, place: home }) : null,
    };
  },

  async createItem(input) {
    const { made, row } = await items.createItem(input);
    return { made, dispatch: await viewOf(input.user, row.id) };
  },
  editItem: (input) => after(items.editItem(input), input.user),
  publish: (input) => after(items.publish(input), input.user),
  setFloor: (input) => items.setFloor(input),
  takeDown: (input) => after(items.takeDown(input), input.user),

  /** GET /goods/:id: the caller's view. */
  read: async ({ user, dispatchId }) => ({ dispatch: await viewOf(user, dispatchId) }),

  /** GET /goods/mine?side=offer|want|offers&status=: the caller's own items, wants, or the items they offered on. */
  async listMine({ user, side = 'offer', status = 'active', cursor = null, limit = 20 }) {
    if (side === 'want') {
      const { rows, next_cursor: next } = await wants.listMine({ user, status, cursor, limit });
      return { dispatches: rows.map((row) => views.forWant(row)), next_cursor: next };
    }
    if (side === 'offers') {
      // Active: an offer still open, or the one that was taken while its item is under way. Closed: every offer that
      // ended (taken back, passed on, ran out, or someone else's taken), and the taken one once its item is over.
      const { rows, next_cursor: next } = status === 'closed'
        ? await offersPage(user.id, { statuses: [...ENDED_INVITE, 'accepted'], cursor, limit })
        : await offersPage(user.id, { statuses: [...OPEN_INVITE, 'accepted'], itemStatuses: store.ACTIVE, cursor, limit });
      const out = [];
      for (const invite of rows) {
        if (status === 'closed' && invite.status === 'accepted' && store.ACTIVE.includes(invite.dispatch?.status)) continue;
        const row = await store.readDispatch(invite.dispatch_id);
        if (!row || !scope.isOffer(row)) continue;
        const view = await views.otherView(row, user);
        if (view) out.push(view);
      }
      return { dispatches: out, next_cursor: next };
    }
    const { rows, next_cursor: next } = await items.listMine({ user, status, cursor, limit });
    return { dispatches: await Promise.all(rows.map((row) => views.ownerView(row, { withNote: false }))), next_cursor: next };
  },

  /** POST /goods/wants: the want, the items that answer it, or the offer to watch. */
  async createWant(input) {
    const { made, row } = await wants.createWant(input);
    return { made, dispatch: views.forWant(row), ...(await wants.matchesOf(input.user, row)) };
  },
  matches: (input) => wants.matchesFor(input),
  watch: async (input) => ({ dispatch: views.forWant(await wants.watch(input)) }),
  unwatch: async (input) => ({ dispatch: views.forWant(await wants.unwatch(input)) }),

  /** GET /goods/:id/slots: the owner's pickup times as real times, for someone the item is open to. */
  async slots({ user, dispatchId }) {
    const { dispatch } = await views.readById({ user, dispatchId });
    return { slots: dispatch.slots || [] };
  },

  /**
   * POST /goods/:id/questions: a factual question about an item, answered only from the item's own facts. Nothing is
   * stored and the owner is not told. With the model off, or where the facts don't say: the one fixed sentence.
   */
  async question({ user, dispatchId, question }) {
    const row = await store.readDispatch(dispatchId);
    if (!row || !scope.isOffer(row) || same(row.origin_user_id, user.id)) throw notFound();
    // Only someone who may read the item may ask about it.
    const view = await views.otherView(row, user);
    if (!view || view.viewer_role === 'released') throw notFound();
    const answered = await assist('answerItemQuestion', { facts: factsOf(row), question: String(question || '').slice(0, 300) }, 6000);
    const text = typeof answered?.answer === 'string' && !policy.hasContactDetails(answered.answer) ? answered.answer.trim().slice(0, 600) : '';
    if (text) return { answer: text, answered_from: 'item_specs' };
    return { answer: "The owner hasn't said. You can still make an offer.", answered_from: 'none' };
  },

  /** POST /goods/:id/offers. */
  async makeOffer(input) {
    const result = await offers.makeOffer(input);
    const dispatch = await viewOf(input.user, result.row.id);
    if (result.turnedAway) {
      // Nothing was written: the answer itself is the kind "no", and when another offer under the asking price may come.
      return {
        made: false, dispatch,
        offer: { id: null, state: 'not_accepted', state_text: "The owner isn't taking offers at that price.", message: "The owner isn't taking offers at that price.",
          can: { withdraw: false, pay: false, offer_again_at: result.retryAt } },
      };
    }
    return { made: result.made, dispatch, offer: dispatch.my_offer || null };
  },
  async withdraw(input) {
    const { row } = await offers.withdraw(input);
    return { dispatch: await viewOf(input.user, row.id).catch(() => null) };
  },
  approve: (input) => after(offers.approve(input), input.user),
  decline: (input) => after(offers.decline(input), input.user),

  handoff: (input) => after(handoff.handoff(input), input.user),
  cancel: async (input) => {
    const row = await handoff.cancel(input);
    // A person who backed out no longer has a view of their own beyond the open item.
    return { dispatch: await viewOf(input.user, row.id).catch(() => null) };
  },
  askWindow: (input) => after(handoff.askWindow(input), input.user),
  answerWindow: (input) => after(handoff.answerWindow(input), input.user),
  attention: (input) => after(handoff.attention(input), input.user),
  resolve: (input) => after(handoff.resolve(input), input.user),
  /** POST /goods/:id/pickup-run: `{ run (the asker's own view of the run), dispatch (the item) }`. */
  async pickupRun(input) {
    const { made, run } = await runner.start(input);
    return { made, run, dispatch: await viewOf(input.user, input.dispatchId) };
  },
  pickupFor: (input) => runner.pickupFor(input),
  collected: (input) => runner.collected(input),
  proposeDeposit: (input) => after(handoff.proposeDeposit(input), input.user),
  answerDeposit: (input) => after(handoff.answerDeposit(input), input.user),

  /**
   * POST /goods/:id/pay: `{ dispatch, pay, pays, pay_by }`. `pay` is the payment sheet of the next hold that still
   * wants its card (null when nothing is owed: the item is booked); `pays` lists every one left, in order. The app
   * shows `pay`, then asks again, until it is null.
   */
  async pay(input) {
    const { row, pays, pay_by: payBy } = await money.pay(input);
    const sheets = pays.map((entry) => ({ role: entry.role, amount_cents: entry.amount_cents, amount_text: entry.amount_text, ...entry.sheet }));
    return { dispatch: await viewOf(input.user, row.id), pay: sheets[0] || null, pays: sheets, pay_by: payBy };
  },
  payConfirm: (input) => after(money.payConfirm(input), input.user),
  refund: (input) => after(money.refundByOwner(input), input.user),
};

/**
 * "Needs you" rows for a person's items (the assistant adds them as a source): an offer to approve, a hold to pay, a
 * handoff or a return to confirm. [] with the switch off. A failed read is [] too, unless the caller must tell the two
 * apart (`orThrow`).
 * @returns {Promise<Array<{ kind, dispatch_id, title, due_at }>>}
 */
async function needsYouFor(user, { orThrow = false } = {}) {
  try {
    if (!(await flag.enabledFor(user))) return [];
    const out = [];
    const mine = await items.listMine({ user, status: 'active', limit: 50 });
    for (const row of mine.rows) {
      const title = row.scope_packet?.item_specs?.title || 'Your item';
      if (row.status === 'offers_ready' && !row.scope_packet?.deal && !row.accepted_fulfiller_id) {
        const waiting = await offers.openOffers(row.id);
        if (waiting.length) out.push({ kind: 'dispatch_item_offer', dispatch_id: row.id, title, offer_count: waiting.length, due_at: waiting.map((invite) => invite.expires_at).filter(Boolean).sort()[0] || null });
      }
      if (row.status === 'reported_done') out.push({ kind: 'dispatch_item_confirm', dispatch_id: row.id, title, due_at: null });
      if (row.status === 'changed') out.push({ kind: 'dispatch_item_window', dispatch_id: row.id, title, due_at: null });
    }
    const { rows: invites } = await offersPage(user.id, { statuses: ['quoted', 'accepted'], itemStatuses: store.ACTIVE, limit: 50 });
    for (const invite of invites) {
      const row = await store.readDispatch(invite.dispatch_id);
      if (!row || !scope.isOffer(row)) continue;
      const title = row.scope_packet?.item_specs?.title || 'An item';
      const deal = row.scope_packet?.deal;
      if (invite.status === 'quoted' && same(deal?.invite_id, invite.id) && Date.parse(deal.pay_by) > Date.now()) out.push({ kind: 'dispatch_item_pay', dispatch_id: row.id, title, due_at: deal.pay_by });
      if (invite.status === 'accepted' && row.status === 'scheduled' && row.completion_proof?.handoff) out.push({ kind: 'dispatch_item_confirm', dispatch_id: row.id, title, due_at: null });
    }
    return out;
  } catch (err) {
    logger.warn('dispatch.goods.needs_you_unread', { error: err.message });
    if (orThrow) throw err;
    return [];
  }
}

/** The facts the assistant may answer from, for a person who may read the item; null otherwise. */
async function publicFacts(dispatchId, user) {
  const row = await store.readDispatch(dispatchId);
  if (!row || !scope.isOffer(row)) return null;
  if (!same(row.origin_user_id, user.id)) {
    const view = await views.otherView(row, user).catch(() => null);
    if (!view || view.viewer_role === 'released') return null;
  }
  return factsOf(row);
}

/** The offers that wait for the owner on one of their items (never one under the floor, taken back or passed on). */
async function offersForOwner({ user, dispatchId }) {
  const row = await items.own(dispatchId, user.id);
  const view = await views.ownerView(row, { withNote: false });
  return { dispatch_id: row.id, title: row.scope_packet?.item_specs?.title || '', status: view.status, offers: view.offers };
}

module.exports = {
  v1,
  // For the engine's own reads (views.readForRole hands a goods row here) and lists.
  isGoods: scope.isGoods,
  readForRole: views.readForRole,
  // For the assistant.
  needsYouFor,
  publicFacts,
  offersForOwner,
  previewAsk: wants.previewAsk,
  readAsk: wants.readAsk,
  // For the engine's payment rail: a dispatch payment changed at Stripe.
  onPaymentEvent: (input) => money.onPaymentEvent(input),
  unavailable,
};
