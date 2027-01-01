'use strict';

const Joi = require('joi');
const { DateTime } = require('luxon');
const { UUID, isUuid } = require('../utils/pagingValues');
const { fail, unavailable, validation } = require('./dispatch/errors');
const { PAID_HELP_CATEGORIES } = require('./dispatch/trades');

// A saved search or a nearby Home is not consent to an urgent request.
// A Task insert has no funded invitation claim. Do not send or count urgent notices here.
// The ordinary schedule preset "asap" alone does not request urgent help.
function hasOrdinaryTiming(gig) {
  return gig.is_urgent === false && gig.starts_asap === false
    && gig.response_window_minutes === null && gig.urgent_details === null
    && [null, 'curated_offers', 'quotes'].includes(gig.engagement_mode);
}

const revision = Joi.number().integer().min(0).max(Number.MAX_SAFE_INTEGER - 1).required();
const stopWindow = Joi.object({
  enabled: Joi.valid(false).required(),
  expected_account_id: Joi.string().pattern(UUID).required(),
  expected_revision: revision,
}).unknown(false).required();
const startWindow = Joi.object({
  enabled: Joi.valid(true).required(),
  expected_account_id: Joi.string().pattern(UUID).required(),
  expected_revision: revision,
  home_id: Joi.string().pattern(UUID).required(),
  until: Joi.string().pattern(/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-3]):[0-5]\d|[+-]14:00)$/).required(),
  radius_miles: Joi.number().min(0.5).max(25).precision(1).required(),
  categories: Joi.array().items(Joi.string().valid(...PAID_HELP_CATEGORIES)).min(1).max(8).unique().required(),
  channels: Joi.array().ordered(Joi.valid('in_app').required(), Joi.valid('push')).min(1).max(2).required(),
}).unknown(false).required();

const denied = () => fail(403, 'URGENT_NOT_ELIGIBLE', 'You cannot set this availability right now.');
const unconfirmed = () => unavailable('Could not confirm the change. Check your availability before trying again.');

// This is Task eligibility, independent of ordinary dispatch pools. Only the
// server can select the current grant. The database checks it again under lock.
async function membershipForStart(userId, homeId, until) {
  const db = require('../config/supabaseAdmin');
  const eligibility = require('./gigEligibility');
  const { urgentMembershipVersion } = require('./dispatch/helpers');
  const [person, home, adult, payee] = await Promise.all([
    db.from('User').select('id').eq('id', userId).eq('account_type', 'individual').maybeSingle(),
    db.from('Home').select('id').eq('id', homeId).eq('home_status', 'active').maybeSingle(),
    eligibility.adultRefusal(userId, 'take tasks'),
    eligibility.payeeRefusal(userId),
  ]);
  if (person.error || home.error || adult?.status === 503 || payee?.status === 503) throw unconfirmed();
  if (!person.data || !home.data || adult !== null || payee !== null) return null;
  return urgentMembershipVersion({ userId, homeId, until });
}

/**
 * Server only. Pass the verified session user separately from the exact choice.
 * A saved revision grants no permission to contact a helper or accept a Task.
 * Stopping never depends on continuing to qualify or having access to the Home.
 */
async function setUrgentWindow(input) {
  const { user, body } = input || {};
  if (!isUuid(user?.id) || user.accountType !== 'individual') throw denied();
  const userId = user.id;
  const schema = body?.enabled === true ? startWindow : stopWindow;
  const { value, error } = schema.validate(body, { convert: false });
  if (error) throw validation('window', 'Check the availability you selected.');

  // A choice reviewed by another signed-in account can have the same revision.
  // Only the authenticated user selects the row, including for Stop.
  if (value.expected_account_id.toLowerCase() !== userId.toLowerCase()) throw denied();
  const { enabled, expected_revision: expected, home_id: homeId, until } = value;
  let version = null;
  if (enabled) {
    const remaining = DateTime.fromISO(until, { setZone: true }).toMillis() - Date.now();
    if (!Number.isFinite(remaining) || remaining <= 0 || remaining > 120 * 60_000) {
      throw validation('until', 'Choose an end within the next two hours.');
    }
    try {
      version = await membershipForStart(userId, homeId, until);
    } catch {
      throw unconfirmed();
    }
    if (version === null) throw denied();
    if (!isUuid(version)) throw unconfirmed();
  }

  let result;
  try {
    result = await require('../config/supabaseAdmin').rpc('set_urgent_helper_window', {
      p_user_id: userId, p_expected_revision: expected, p_enabled: enabled,
      p_home_id: homeId ?? null, p_membership_version: version, p_until: until ?? null,
      p_radius_miles: value.radius_miles ?? null, p_categories: value.categories ?? null,
      p_channels: value.channels ?? null,
    });
  } catch {
    throw unconfirmed();
  }
  if (result?.error !== null) throw unconfirmed();
  if (result.data === null) throw fail(409, 'URGENT_WINDOW_CHANGED', 'Check your current availability before making a change.');
  if (result.data !== expected + 1) throw unconfirmed();
  return { revision: result.data };
}

// Only the signed-in helper may read their own choice. A saved window can
// still be stopped after a lost grant. It never authorizes delivery on its own.
async function getUrgentWindow({ user } = {}) {
  if (!isUuid(user?.id) || user.accountType !== 'individual') throw denied();
  const db = require('../config/supabaseAdmin');
  const read = async () => {
    const { data, error } = await db.from('HelperPreference')
      .select('paused, urgent_revision, urgent_until, urgent_occupancy_id, urgent_membership_version, urgent_radius_miles, urgent_categories, urgent_channels')
      .eq('user_id', user.id).maybeSingle();
    if (error || (data && revision.validate(data.urgent_revision, { convert: false }).error)) throw unconfirmed();
    return data;
  };
  try {
    const row = await read();
    const off = {
      revision: row?.urgent_revision ?? 0, configured: !!row, paused: row?.paused === true, enabled: false, active: false,
    };
    if (!row || row.paused || !(Date.parse(row.urgent_until) > Date.now())) return off;

    let homeId;
    let eligibilityUnknown = false;
    try {
      const { data: home, error } = await db.from('HomeOccupancy').select('home_id')
        .eq('id', row.urgent_occupancy_id).eq('user_id', user.id)
        .eq('membership_version', row.urgent_membership_version).eq('is_active', true).maybeSingle();
      if (error) throw unconfirmed();
      const version = home && await membershipForStart(user.id, home.home_id, row.urgent_until);
      if (version && version === row.urgent_membership_version) homeId = home.home_id;
    } catch {
      // A temporary eligibility failure cannot certify a window or prevent Stop.
      eligibilityUnknown = true;
    }
    // A simultaneous stop or replacement must not leave an active badge on a stale read.
    const latest = await read();
    if (latest?.urgent_revision !== row.urgent_revision) throw unconfirmed();
    if (latest.paused || !(Date.parse(row.urgent_until) > Date.now())) return off;
    if (eligibilityUnknown) return { ...off, enabled: true, eligibility_unknown: true };
    if (!homeId) return { ...off, enabled: true };
    return {
      ...off, enabled: true, active: true, home_id: homeId, until: row.urgent_until,
      radius_miles: row.urgent_radius_miles, categories: row.urgent_categories, channels: row.urgent_channels,
    };
  } catch {
    throw unavailable('Could not check your urgent availability. Please try again.');
  }
}

module.exports = { hasOrdinaryTiming, getUrgentWindow, setUrgentWindow };
