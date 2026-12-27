'use strict';

/**
 * The Earn saturation gate (Wave E tier E3, founder decision E3): a resident reward exists only in an area that is
 * BOTH on the founder's list in the `mailbox_earn_rewards` flag's config AND saturated.
 *
 *   config = { allowed_zipcodes: [], allowed_cities: [], min_verified_homes: 500, min_funded_campaigns: 10,
 *              resident_reward_cents: 10 }
 *
 * An area is on the list when its ZIP is in `allowed_zipcodes`, its city is in `allowed_cities` ("Camas" or
 * "Camas, WA"), or the flag row is on for everyone. It is saturated when it has at least `min_verified_homes` homes
 * with a mail-proven resident and at least `min_funded_campaigns` campaigns that were ever funded by businesses
 * located in it. A ZIP on the list is counted by ZIP; a city (or everyone) by city.
 *
 * With the flag row missing, or off with empty lists, every answer here is "closed" and no query runs.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { getFlag } = require('../featureFlagService');
const { MAIL_PROVEN_SOURCES } = require('../../utils/homeMailAccess');
const { EARN_FLAG } = require('./shared');
const { notEndedYet } = require('../../utils/homeAccessPolicy');

const CACHE_MS = 5 * 60 * 1000;
const CACHE_MAX = 2000;
const cache = new Map(); // "zip:98607" | "city:camas|wa" -> { value, until }

const zip5 = (value) => (String(value || '').match(/\d{5}/) || [null])[0];
const norm = (value) => String(value || '').trim().toLowerCase();

async function gateConfig() {
  const flag = await getFlag(EARN_FLAG);
  if (!flag) return null;
  const config = flag.config && typeof flag.config === 'object' ? flag.config : {};
  const zips = (Array.isArray(config.allowed_zipcodes) ? config.allowed_zipcodes : []).map(zip5).filter(Boolean);
  const cities = (Array.isArray(config.allowed_cities) ? config.allowed_cities : []).map(norm).filter(Boolean);
  const everyone = flag.enabled_globally === true;
  if (!everyone && zips.length === 0 && cities.length === 0) return null;
  const whole = (value, fallback) => (Number.isInteger(Number(value)) && Number(value) >= 0 ? Number(value) : fallback);
  return {
    everyone, zips, cities,
    minHomes: whole(config.min_verified_homes, 500),
    minCampaigns: whole(config.min_funded_campaigns, 10),
    rewardCents: whole(config.resident_reward_cents, 10),
  };
}

/** True when Earn could be open anywhere: the jobs and routes skip their work otherwise. */
async function earnAnywhere() {
  return Boolean(await gateConfig());
}

async function counted(key, count) {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.until > now) return hit.value;
  const value = await count();
  if (cache.size >= CACHE_MAX) {
    for (const [k, v] of cache) {
      if (v.until <= now) cache.delete(k);
    }
    while (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  }
  cache.set(key, { value, until: Date.now() + CACHE_MS });
  return value;
}

async function countOf(query, what) {
  const { count, error } = await query;
  if (error) {
    logger.warn('campaignMoney.earn_gate_count_failed', { what, error: error.message });
    throw new Error('earn gate count failed');
  }
  return count || 0;
}

async function verifiedHomes(scope) {
  // Count distinct active homes with at least one mail-proven occupant (never multiplying by household size).
  const { data, error } = await supabaseAdmin.rpc('count_earn_gate_verified_homes', {
    p_zip: scope.zip || null,
    p_city: scope.zip ? null : (scope.city || null),
    p_state: scope.zip ? null : (scope.state || null),
    p_sources: MAIL_PROVEN_SOURCES,
  });
  if (error) {
    logger.warn('campaignMoney.earn_gate_count_failed', { what: 'homes', error: error.message });
    throw new Error('earn gate count failed');
  }
  return Number(data) || 0;
}

function fundedCampaigns(scope) {
  let query = supabaseAdmin.from('AdCampaign').select('id, BusinessLocation!inner(id)', { count: 'exact', head: true })
    .not('funded_at', 'is', null);
  query = scope.zip ? query.like('BusinessLocation.zipcode', `${scope.zip}%`) : query.ilike('BusinessLocation.city', scope.city);
  if (!scope.zip && scope.state) query = query.ilike('BusinessLocation.state', scope.state);
  return countOf(query, 'campaigns');
}

/**
 * @param {{ zipcode?: string, city?: string, state?: string }} area
 * @returns {Promise<{ open: boolean, reward_cents: number, reason?: string }>} Closed on any failure.
 */
async function areaOpen(area) {
  const closed = (reason) => ({ open: false, reward_cents: 0, reason });
  try {
    const config = await gateConfig();
    if (!config) return closed('flag_off');
    const zip = zip5(area?.zipcode);
    const city = norm(area?.city);
    const state = norm(area?.state);
    const cityListed = Boolean(city) && (config.cities.includes(city) || (state && config.cities.includes(`${city}, ${state}`)));
    const zipListed = Boolean(zip) && config.zips.includes(zip);
    let scope = null;
    if (zipListed && !cityListed) scope = { zip };
    else if ((cityListed || config.everyone) && city) scope = { city, state };
    else if (config.everyone && zip) scope = { zip };
    if (!scope) return closed('area_not_listed');
    const key = scope.zip ? `zip:${scope.zip}` : `city:${scope.city}|${scope.state}`;
    const [homes, campaigns] = await Promise.all([
      counted(`homes:${key}`, () => verifiedHomes(scope)),
      counted(`campaigns:${key}`, () => fundedCampaigns(scope)),
    ]);
    if (homes < config.minHomes || campaigns < config.minCampaigns) return closed('not_saturated');
    return { open: true, reward_cents: config.rewardCents };
  } catch (_) {
    return closed('unavailable');
  }
}

/** The areas of the homes a person has a mail-proven place in. */
async function areasOfUser(userId) {
  const { data, error } = await supabaseAdmin.from('HomeOccupancy')
    .select('home_id, Home!inner(id, zipcode, city, state, home_status)')
    .eq('user_id', userId).eq('is_active', true).or(notEndedYet()).eq('verification_status', 'verified')
    .in('verification_source', MAIL_PROVEN_SOURCES).limit(10);
  if (error) throw new Error(error.message);
  return (data || []).map((row) => row.Home).filter((home) => home && home.home_status === 'active')
    .map((home) => ({ home_id: home.id, zipcode: zip5(home.zipcode), city: home.city, state: home.state }));
}

/** The first of the person's areas where Earn is open, or null. Never throws. */
async function openAreaForUser(userId) {
  try {
    if (!(await earnAnywhere())) return null;
    for (const area of await areasOfUser(userId)) {
      const gate = await areaOpen(area);
      if (gate.open) return { ...area, reward_cents: gate.reward_cents };
    }
  } catch (err) {
    logger.warn('campaignMoney.earn_gate_user_failed', { error: err.message });
  }
  return null;
}

/**
 * The person's own switch, "Earn from verified local mailers" (MailPreferences.earn_from_local_mail): on unless they
 * turned it off. On when it can't be read: the area gate is the safeguard, this is a preference.
 */
async function earnOptedIn(userId) {
  try {
    const { data, error } = await supabaseAdmin.from('MailPreferences')
      .select('earn_from_local_mail').eq('user_id', userId).maybeSingle();
    if (error) return true;
    return data?.earn_from_local_mail !== false;
  } catch (_) {
    return true;
  }
}

/**
 * True when a verified read by this person may create a reward: Earn is open where they live AND they have not
 * switched it off. This is what the read routes pass to the read RPC as p_earn_eligible.
 */
async function earnOpenForUser(userId) {
  if (!(await openAreaForUser(userId))) return false;
  return earnOptedIn(userId);
}

/**
 * What a campaign pays residents, decided once, when it is funded: the gate of the area its business location is
 * in. The reward never exceeds the price of a read.
 */
async function earnTermsForCampaign(campaign) {
  const none = { earn_enabled: false, resident_reward_cents: 0 };
  try {
    if (!campaign.business_location_id || !(await earnAnywhere())) return none;
    if (campaign.audience_mode === 'own_customers' || campaign.format === 'customer_note') return none;
    const { data: location } = await supabaseAdmin.from('BusinessLocation')
      .select('zipcode, city, state').eq('id', campaign.business_location_id).maybeSingle();
    if (!location) return none;
    const gate = await areaOpen(location);
    const reward = Math.min(gate.reward_cents, Number(campaign.price_per_read_cents) || 0);
    return gate.open && reward > 0 ? { earn_enabled: true, resident_reward_cents: reward } : none;
  } catch (_) {
    return none;
  }
}

function clearCache() {
  cache.clear();
}

module.exports = { gateConfig, earnAnywhere, areaOpen, openAreaForUser, earnOptedIn, earnOpenForUser, earnTermsForCampaign, clearCache };
