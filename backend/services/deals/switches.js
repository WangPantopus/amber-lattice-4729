'use strict';

/**
 * The deal agent's switches (docs/product/deal-agent/02-pilot-contract.md, section 1). `gig_scope` opens what a job includes and
 * Compare bids; `deal_agent` opens the instructions, and works only beside `gig_scope` and `taken_care_of`, whose page is where
 * a person sees and stops what runs. Every write asks again.
 */

const { isFeatureEnabled, isFeatureEnabledOrThrow } = require('../featureFlagService');
const { SWITCH: TAKEN_CARE_OF } = require('../ai/pauses');

const GIG_SCOPE = 'gig_scope';
const DEAL_AGENT = 'deal_agent';

const scopeOn = (user) => isFeatureEnabled(GIG_SCOPE, user);
const dealsOn = async (user) => (await Promise.all([GIG_SCOPE, TAKEN_CARE_OF, DEAL_AGENT].map((name) => isFeatureEnabled(name, user)))).every(Boolean);
/** For a job: a switch that can't be read is not "off", so nobody's deal is suspended because of it. */
const dealsOnOrThrow = async (user) => (await Promise.all([GIG_SCOPE, TAKEN_CARE_OF, DEAL_AGENT].map((name) => isFeatureEnabledOrThrow(name, user)))).every(Boolean);

class DealError extends Error {
  constructor(status, code, message, more = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.more = more;
  }
}

const OFF = {
  scope: () => new DealError(404, 'GIG_SCOPE_OFF', 'Not found'),
  deals: () => new DealError(404, 'DEALS_OFF', 'Not found'),
};

/** Wraps a route: only for people with the switch, never cached, and a DealError answered as it says. */
function dealRoute(isOn, off, handler) {
  return async (req, res, next) => {
    try {
      if (!(await isOn(req.user))) throw off();
      res.set('Cache-Control', 'private, no-store');
      await handler(req, res);
    } catch (err) {
      if (err instanceof DealError) return res.status(err.status).json({ error: err.message, code: err.code, ...err.more });
      return next(err);
    }
    return undefined;
  };
}
const scopeRoute = (handler) => dealRoute(scopeOn, OFF.scope, handler);
const dealsRoute = (handler) => dealRoute(dealsOn, OFF.deals, handler);

module.exports = { GIG_SCOPE, DEAL_AGENT, scopeOn, dealsOn, dealsOnOrThrow, DealError, OFF, scopeRoute, dealsRoute };
