'use strict';

/**
 * The deal agent's switches (docs/product/deal-agent/02-pilot-contract.md, section 1). `gig_scope` opens what a job includes and
 * Compare bids; `deal_agent` opens the instructions, and works only beside `gig_scope` and `taken_care_of`, whose page is where
 * a person sees and stops what runs. Every write asks again.
 */

const { isFeatureEnabled, isFeatureEnabledOrThrow, areFeaturesEnabledNow, isOnForSomebody } = require('../featureFlagService');
const { SWITCH: TAKEN_CARE_OF } = require('../ai/pauses');
const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');

const GIG_SCOPE = 'gig_scope';
const DEAL_AGENT = 'deal_agent';
// What an item is and how it changes hands, on the Marketplace (docs/product/deal-agent/07-items-contract.md, section 2). It never works without it.
const DEAL_ITEMS = 'deal_items';
// Private matches beside public listings (docs/product/deal-agent/08-private-matches-contract.md, section 2): only for someone who has Dispatch, whose
// own gates decide what they may see and do there. It never changes who can see anything.
const DEAL_PRIVATE = 'deal_private';
// Changing something that is up between public and private: a step of its own, later. Without it who can see a thing is chosen before it goes up.
const DEAL_AUDIENCE_CHANGE = 'deal_audience_change';
const DISPATCH = 'real_world_dispatch';
// What a person let Pantopus remember from their own choices, repeating, and the weekend plan (10-learning-contract.md). Never without the instructions it is for.
const DEAL_LEARNING = 'deal_learning';

const scopeOn = (user) => isFeatureEnabled(GIG_SCOPE, user);
// Nothing about a task is done for anybody while Gigs itself is closed.
const gigsOpen = () => isLaunchFeatureEnabled('open_gigs');
const dealsOn = async (user) => gigsOpen() && (await Promise.all([GIG_SCOPE, TAKEN_CARE_OF, DEAL_AGENT].map((name) => isFeatureEnabled(name, user)))).every(Boolean);
/** For a job: a switch that can't be read is not "off", so nobody's deal is suspended because of it. */
const dealsOnOrThrow = async (user) => gigsOpen() && (await Promise.all([GIG_SCOPE, TAKEN_CARE_OF, DEAL_AGENT].map((name) => isFeatureEnabledOrThrow(name, user)))).every(Boolean);

const itemsOn = async (user) => isLaunchFeatureEnabled('marketplace') && isFeatureEnabled(DEAL_ITEMS, user);
/** Goals for buying and selling: with the page where a person sees and stops what runs, and without anything of Gigs. */
const itemDealsOn = async (user) => isLaunchFeatureEnabled('marketplace') && (await Promise.all([DEAL_ITEMS, TAKEN_CARE_OF, DEAL_AGENT].map((name) => isFeatureEnabled(name, user)))).every(Boolean);
const itemDealsOnOrThrow = async (user) => isLaunchFeatureEnabled('marketplace') && (await Promise.all([DEAL_ITEMS, TAKEN_CARE_OF, DEAL_AGENT].map((name) => isFeatureEnabledOrThrow(name, user)))).every(Boolean);

const privateOn = async (user) => await itemsOn(user) && (await Promise.all([DEAL_PRIVATE, DISPATCH].map((name) => isFeatureEnabled(name, user)))).every(Boolean);
const audienceChangeOn = async (user) => await isFeatureEnabled(DEAL_AUDIENCE_CHANGE, user) && privateOn(user);
/** For a job: unread is not "off", or a goal would go on looking beside a private agreement it can't see. */
const privateOnOrThrow = async (user) => await itemsOn(user) && (await Promise.all([DEAL_PRIVATE, DISPATCH].map((name) => isFeatureEnabledOrThrow(name, user)))).every(Boolean);
// A search for an item shared with the people one lives with (11-household-search-contract.md).
const DEAL_HOUSEHOLD = 'deal_household';
const householdOn = async (user) => Boolean(user) && await isFeatureEnabled(DEAL_HOUSEHOLD, user) && itemDealsOn(user);
const learningOn = async (user) => await isFeatureEnabled(DEAL_LEARNING, user) && (await dealsOn(user) || itemDealsOn(user));
const learningOnOrThrow = async (user) => await isFeatureEnabledOrThrow(DEAL_LEARNING, user) && (await dealsOnOrThrow(user) || itemDealsOnOrThrow(user));

// A hold on a card that nobody tapped for (13-spending-rules.md): never without reserving, negotiating and the instructions.
const DEAL_AUTO_HOLD = 'deal_auto_hold';
const AUTO_HOLD_NEEDS = ['deal_reserve', 'deal_negotiation', DEAL_AUTO_HOLD];
const autoHoldOn = async (user) => await itemDealsOn(user) && (await Promise.all(AUTO_HOLD_NEEDS.map((name) => isFeatureEnabled(name, user)))).every(Boolean);
const autoHoldOnOrThrow = async (user) => await itemDealsOnOrThrow(user) && (await Promise.all(AUTO_HOLD_NEEDS.map((name) => isFeatureEnabledOrThrow(name, user)))).every(Boolean);

// Booking a helper that nobody tapped for (21-hiring-hold-contract.md): never without "Handle everything", which it goes on from. It doesn't need the one for things, and that one doesn't need it.
const DEAL_AUTO_HIRE = 'deal_auto_hire';
const AUTO_HIRE_NEEDS = ['deal_reserve', 'deal_auto_reserve', DEAL_AUTO_HIRE];
const autoHireOn = async (user) => await dealsOn(user) && (await Promise.all(AUTO_HIRE_NEEDS.map((name) => isFeatureEnabled(name, user)))).every(Boolean);
const autoHireOnOrThrow = async (user) => await dealsOnOrThrow(user) && (await Promise.all(AUTO_HIRE_NEEDS.map((name) => isFeatureEnabledOrThrow(name, user)))).every(Boolean);

/**
 * Right before Pantopus says, offers, accepts or reserves anything by itself: whether what its instruction rests on, and `names` beside that, is on at this
 * moment. A round can take a while, and off is off at once. Throws when it can't be read: then nothing is said now, and the next round asks again.
 */
const onNow = async (user, names, { item = false } = {}) => isLaunchFeatureEnabled(item ? 'marketplace' : 'open_gigs')
  && areFeaturesEnabledNow([item ? DEAL_ITEMS : GIG_SCOPE, TAKEN_CARE_OF, DEAL_AGENT, ...names], user);

/**
 * What the privacy page has to speak of (GET /api/public/deals-in-use): each one that at least one person can use now, whoever that is. A page about what
 * happens with people's data can't wait for the last of them. Throws when a switch can't be read: the page then says more, not less.
 */
async function inUse() {
  const all = async (open, names) => open && (await Promise.all(names.map((name) => isOnForSomebody(name)))).every(Boolean);
  const [gigs, items] = [gigsOpen(), isLaunchFeatureEnabled('marketplace')];
  const [says_yes_to_jobs, reserves_tasks, reserves_items, private_matches, shared_searches, holds_items_by_itself, books_helpers_by_itself] = await Promise.all([
    all(gigs, [GIG_SCOPE, TAKEN_CARE_OF, DEAL_AGENT, 'deal_auto_work']), all(gigs, [GIG_SCOPE, 'deal_reserve']), all(items, [DEAL_ITEMS, 'deal_reserve']), all(items, [DEAL_ITEMS, DEAL_PRIVATE, DISPATCH]), all(items, [DEAL_ITEMS, TAKEN_CARE_OF, DEAL_AGENT, DEAL_HOUSEHOLD]),
    all(items, [DEAL_ITEMS, TAKEN_CARE_OF, DEAL_AGENT, ...AUTO_HOLD_NEEDS]), all(gigs, [GIG_SCOPE, TAKEN_CARE_OF, DEAL_AGENT, ...AUTO_HIRE_NEEDS]),
  ]);
  return { says_yes_to_jobs, reserves_tasks, reserves_items, private_matches, shared_searches, holds_items_by_itself, ...(books_helpers_by_itself ? { books_helpers_by_itself } : {}) };
}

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
  items: () => new DealError(404, 'ITEMS_OFF', 'Not found'),
  private: () => new DealError(404, 'PRIVATE_OFF', 'Not found'),
  audience: () => new DealError(404, 'AUDIENCE_CHANGE_OFF', 'Not found'),
  learning: () => new DealError(404, 'LEARNING_OFF', 'Not found'),
  household: () => new DealError(404, 'HOUSEHOLD_OFF', 'Not found'),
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
const itemsRoute = (handler) => dealRoute(itemsOn, OFF.items, handler);
const privateRoute = (handler) => dealRoute(privateOn, OFF.private, handler);

module.exports = { onNow, DEAL_AUTO_HOLD, autoHoldOn, autoHoldOnOrThrow, DEAL_AUTO_HIRE, autoHireOn, autoHireOnOrThrow, inUse, GIG_SCOPE, DEAL_AGENT, DEAL_ITEMS, DEAL_PRIVATE, DISPATCH, DEAL_LEARNING, DEAL_HOUSEHOLD, householdOn, learningOn, learningOnOrThrow, gigsOpen, scopeOn, dealsOn, dealsOnOrThrow, itemsOn, itemDealsOn, itemDealsOnOrThrow, privateOn, privateOnOrThrow, DealError, OFF, dealRoute, scopeRoute, itemsRoute, privateRoute, DEAL_AUDIENCE_CHANGE, audienceChangeOn };
