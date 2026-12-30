'use strict';

/**
 * Real-World Dispatch, Stage 2: one private demand router over the supply Pantopus already has.
 *
 * "What do you need?" is classified on the server (trades.js: a fixed table, never a model's judgment), privately
 * routed to two or three claimed local businesses (candidates.js) who answer with a real Wave C quote, and never
 * shown as a public board. Everything a person or a business reads of a dispatch comes out of serializer.js; every
 * status moves through the database's `transition_dispatch` (store.js).
 *
 * `v1` is the versioned surface (D2-INV-6: createScope, route, respond, approve, complete, cancel): the same functions
 * the routes in routes/dispatch.js call, for the assistant's tools and anything else on the server. Each takes the
 * signed-in `user` ({ id, role }) and throws a refusal as an Error with `statusCode`, `code` and words safe to show.
 */

const flag = require('./flag');
const trades = require('./trades');
const requests = require('./requests');
const views = require('./views');

const v1 = {
  enabledFor: flag.enabledFor,
  categories: trades.categories,
  previewDraft: requests.previewDraft,
  /** POST /draft: { made, dispatch (the requester's view), ...the draft answer }. */
  async createScope(input) {
    const { made, row, answer } = await requests.createScope(input);
    return { made, dispatch: await views.requesterView(row, input.user), ...(answer || {}) };
  },
  /** POST /:id/route: { dispatch }, and for paid help whose card hold is still wanted, `pay` (the payment sheet). */
  async route(input) {
    const row = await requests.route(input);
    return { dispatch: await views.requesterView(row, input.user), ...(row.pay ? { pay: row.pay } : {}) };
  },
  /** GET /:id: { dispatch }, and for the requester's own draft the whole draft answer again. */
  async readForRole(input) {
    const { dispatch, role, row } = await views.readForRole(input);
    // (An item put up or wanted has no draft answer: it was never understood from typed words, and has none.)
    if (role === 'requester' && row.status === 'drafting' && !views.isGoodsRow(row)) return { dispatch, ...(await requests.draftAnswer(row, input.user)) };
    return { dispatch };
  },
  listMine: views.listMine,
  listInvites: views.listInvites,
  listJobs: views.listJobs,

  /**
   * POST /invites/:inviteId/respond. `decline` → { ok: true }; `quote` → { made, dispatch (the business's view),
   * invite, quote_card (Wave C's card, for the business) }; `accept` is for the person pools of Sub-Wave 2B.
   */
  previewQuote: (input) => lifecycle().preview(input),
  async respond({ user, inviteId, businessId = null, body }) {
    const action = body?.action;
    if (action === 'decline') return lifecycle().decline({ user, inviteId, businessId });
    if (action === 'accept') {
      // A person takes a favor or paid help (Sub-Wave 2B): the first accept wins.
      const { dispatchId } = await require('./people').accept({ user, inviteId });
      const view = await views.readForRole({ user, dispatchId });
      return { dispatch: view.dispatch, invite: view.dispatch.invite };
    }
    if (action !== 'quote') throw Object.assign(new Error('Choose quote or decline.'), { statusCode: 400, code: 'VALIDATION', field: 'action' });
    const { made, quoteId, dispatchId, inviteId: id } = await lifecycle().quote({ user, inviteId, businessId, body });
    const [view, card] = await Promise.all([
      views.readForRole({ user, dispatchId, businessId: businessId || (await require('./store').readInvite(id)).candidate_id }),
      require('../quotes/quotes').cardFor(quoteId, user.id, 'business').catch(() => null),
    ]);
    return { made, dispatch: view.dispatch, invite: view.dispatch.invite, quote_card: card };
  },
  /** POST /:id/approve: { dispatch, pay }. */
  async approve(input) {
    const { dispatchId, pay } = await lifecycle().approve(input);
    return { dispatch: (await views.readForRole({ user: input.user, dispatchId })).dispatch, pay };
  },
  /** POST /:id/access: { dispatch }. */
  setAccess: (input) => after(lifecycle().setAccess(input), input),
  /** POST /:id/status: { dispatch } (the business's view). */
  status: (input) => after(lifecycle().status(input), input),
  /** GET or POST /:id/home-save. Only an explicit POST can save. */
  homeRecord: (input) => require('./writeBack').homeRecord(input),
  /** POST /:id/confirm: { dispatch }. */
  complete: (input) => after(lifecycle().complete(input), input),
  /** POST /:id/attention: { dispatch } (the caller's view). */
  attention: (input) => after(lifecycle().attention(input), input),
  /** POST /:id/cancel: { dispatch } (the caller's view). */
  cancel: (input) => after(lifecycle().cancel(input), input),

  /** Whether the caller is part of an item between two people: the generic writes refuse those (409 USE_GOODS_ROUTE). */
  isGoodsParty: (input) => views.isGoodsParty(input),

  /** POST /:id/refund: { dispatch } (the payee gives a dispatch payment back in full, before it is paid out). */
  refund: (input) => after(lifecycle().refund(input), input),

  /** GET / PUT /helper-preferences: { preferences } (the person's own "Ways I Can Help"). */
  async helperPreferences({ user }) {
    return { preferences: await require('./helpers').read(user) };
  },
  async setHelperPreferences({ user, body }) {
    return { preferences: await require('./helpers').write(user, body) };
  },
  /** POST /:id/pay: { dispatch, pay } (the sheet of the hold this dispatch waits on from the caller, or null). */
  async pay(input) {
    const { dispatchId, pay } = await lifecycle().pay(input);
    return { dispatch: (await views.readForRole({ user: input.user, dispatchId })).dispatch, pay };
  },
  /** POST /:id/pay/confirm: { dispatch } once Stripe was asked and the dispatch moved on if the hold is there. */
  payConfirm: (input) => after(lifecycle().payConfirm(input), input),
  /** GET /crew-days/:groupId and POST /crew-days/:groupId/reschedule: the crew's own view of a Crew Day. */
  crewDay: (input) => require('./crewDays').read(input),
  rescheduleCrewDay: (input) => require('./crewDays').reschedule(input),
};

const lifecycle = () => require('./lifecycle');
/** The dispatch as the caller reads it, once what they asked for is done. */
async function after(done, { user, businessId = null }) {
  // `actedFor`: the business the caller acted for when they didn't name one (its team member, answering for the
  // accepted business): the answer is read as that business, never as a stranger (which was a 404 after the write).
  const { dispatchId, actedFor = null } = await done;
  return { dispatch: (await views.readForRole({ user, dispatchId, businessId: businessId || actedFor })).dispatch };
}

module.exports = {
  v1,
  enabledFor: flag.enabledFor,
  profileKey: flag.profileKey,
  FLAG: flag.FLAG,
  // The door shared by every router under /api/dispatch (routes/dispatch.js and the goods routes).
  get gate() { return require('./gate'); },
};
