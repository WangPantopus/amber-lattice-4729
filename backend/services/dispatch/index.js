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
  /** POST /:id/route: { dispatch }. */
  async route(input) {
    return { dispatch: await views.requesterView(await requests.route(input), input.user) };
  },
  /** GET /:id: { dispatch }, and for the requester's own draft the whole draft answer again. */
  async readForRole(input) {
    const { dispatch, role, row } = await views.readForRole(input);
    if (role === 'requester' && row.status === 'drafting') return { dispatch, ...(await requests.draftAnswer(row, input.user)) };
    return { dispatch };
  },
  listMine: views.listMine,
  listInvites: views.listInvites,
  listJobs: views.listJobs,

};

module.exports = {
  v1,
  enabledFor: flag.enabledFor,
  profileKey: flag.profileKey,
  FLAG: flag.FLAG,
  // The door shared by every router under /api/dispatch (routes/dispatch.js and the goods routes).
  get gate() { return require('./gate'); },
};
