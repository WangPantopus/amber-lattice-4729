'use strict';

/**
 * One business software plan at a location, shared by the shop, appointments and Crew Day.
 * This describes features. It never grants permission to manage a location, spend, contact a
 * customer or take an action. Check those independently at use time, including for workers.
 * Physical sales, ad purchases and household subscriptions are outside this policy.
 */
const { isDeepStrictEqual } = require('node:util');

const REVISION = 181;
const TIERS = ['core', 'growth', 'pro'];
const FEATURES = {
  core: {
    ask: 'Ask, comparisons and routine alerts',
    manual: 'Manual actions and one-off offers',
    booking: 'Bookings and team calendars',
    waitlist: 'Waitlists, gap filling and rebooking',
    crew_day: 'Routes, simple templates, standby and backfill',
    inventory: 'Shop page, selling, orders, pickup, stock and QR codes',
    mail: 'Owner letters, manual redrafts and one-off campaigns with a separate budget',
    records: 'Receipts, basic reporting, standard exports and existing Square, Shopify and Stripe connections',
    help: 'Help, cancellations and support',
  },
  growth: {
    follow_up: 'Reusable follow-ups for customers who opted in',
    campaigns: 'Scheduled offers and reusable campaigns with consent',
    drops: 'Scheduled product drops',
    reports: 'Scheduled reports and summaries',
  },
  pro: {
    scheduling: 'Optimization across providers and resources',
    routes: 'Multi-crew and multi-route planning',
    locations: 'Planning and allocation across locations',
    integrations: 'Advanced integrations and custom inventory feeds',
    portfolio: 'Portfolio analysis and advanced forecasts',
    accounting: 'Custom accounting exports',
  },
};

function featuresFor(tier, reason) {
  return TIERS.flatMap((required, index) => Object.entries(FEATURES[required]).map(([key, label]) => {
    const included = index <= TIERS.indexOf(tier);
    const unavailable = reason === 'core' || tier === 'growth' ? 'higher_tier' : reason;
    return { key, label, tier: required, included, reason: required === 'core' ? 'core' : included ? reason : unavailable };
  }));
}

// Reconcile the latest *verified* snapshot per contract. A restored purchase may be seen by
// several products. Never stack copies or guess the winner between competing channels.
// Milliseconds are UTC. A provider retry, cancellation or failed renewal cannot extend a term.
function coverage(terms, now) {
  const latest = new Map();
  const conflicts = new Set();
  for (const term of terms) {
    if (!term.contract || !term.channel || !Number.isSafeInteger(term.version) || term.version < 0) {
      return { reason: 'unverified' };
    }
    const key = JSON.stringify([term.channel, term.contract]);
    const previous = latest.get(key);
    if (!previous || previous.version < term.version) {
      latest.set(key, term);
      conflicts.delete(key);
    } else if (previous.version === term.version && !isDeepStrictEqual(previous, term)) {
      conflicts.add(key);
    }
  }
  if (conflicts.size) return { reason: 'conflict' };
  const current = [];
  const inactive = new Set();
  for (const term of latest.values()) {
    if (['revoked', 'refunded', 'canceled', 'paused', 'pending'].includes(term.state)) {
      inactive.add(term.state);
      continue;
    }
    const trial = term.state === 'trialing';
    const end = trial ? term.trialEnd : term.paidThrough;
    if (!['active', 'trialing', 'past_due'].includes(term.state) || !['growth', 'pro'].includes(term.tier)
      || !Number.isSafeInteger(term.start) || !Number.isSafeInteger(end) || end <= term.start
      || !Number.isFinite(new Date(end).valueOf())) return { reason: 'unverified' };
    if (term.start > now) inactive.add('pending');
    else if (end <= now) inactive.add('expired');
    else current.push(term);
  }
  if (current.length > 1) return { reason: 'conflict' };
  if (current.length === 1) return { term: current[0], reason: current[0].state };
  const reason = ['paused', 'pending', 'revoked', 'refunded', 'canceled', 'expired'].find((state) => inactive.has(state));
  return { reason: reason || 'core' };
}

/**
 * Internal projection for a verified source or an offline reconciliation. Use the business and
 * location from the authorized operation. Never feed request data or member-editable metadata
 * into this calculation. No product-specific override and no auto-resume after a pause.
 */
function projectLocationPlan(location, { approved, terms, now, billing }) {
  const matching = terms.filter((term) => term.businessId === location.business_user_id && term.locationId === location.id);
  const confirmed = location.id && location.business_user_id && approved === true && Number.isSafeInteger(now);
  const { term, reason } = matching.length && !confirmed ? { reason: 'unverified' } : coverage(matching, now);
  const tier = term?.tier || 'core';
  const cancel = term?.cancelAtPeriodEnd === true;
  return {
    revision: REVISION, location_id: location.id, tier, reason,
    features: featuresFor(tier, reason),
    ...(billing ? {
      billing_owner: term?.channel || null,
      paid_through: term && term.state !== 'trialing' ? new Date(term.paidThrough).toISOString() : null,
      trial_ends_at: term?.state === 'trialing' ? new Date(term.trialEnd).toISOString() : null,
      paused: reason === 'paused',
      cancel_at_period_end: cancel,
      next_tier: cancel ? 'core' : TIERS.includes(term?.nextTier) ? term.nextTier : null,
    } : {}),
  };
}

// No business software billing channel is enabled. Ordinary features still follow existing
// permissions, founding terms and feature switches. A new paid action stays unavailable.
function locationPlan(location, billing = false) {
  return projectLocationPlan(location, { approved: false, terms: [], now: Date.now(), billing });
}

module.exports = { locationPlan, projectLocationPlan };
