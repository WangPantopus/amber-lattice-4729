'use strict';

/**
 * The two people of an item dispatch (Real-World Dispatch, Stage 2, Sub-Wave 2C): the owner who puts an item up and
 * the person who comes for it. Both are adults and verified residents of a home; a block either way means they never
 * meet in a match, an offer or a read (fail closed: a check that can't be made is a refusal, never a pass).
 *
 * What is read here is for the server: a home's point is used to measure between two homes' coarse cells and to find
 * the home's time zone, and goes no further.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const parsePostGISPoint = require('../../../utils/parsePostGISPoint');
const { resolveHomeTimezone } = require('../../../utils/timezone');
const blockService = require('../../blockService');
const { personNames } = require('../../businessMoney/shared');
const homes = require('../homes');
const { fail, unavailable } = require('../errors');

const FALLBACK_ZONE = 'America/Los_Angeles';
const HOME_COLUMNS = 'id, city, state, location, map_center_lat, map_center_lng';
const key = (id) => String(id || '').toLowerCase();

const adultsOnly = () => fail(403, 'ADULTS_ONLY', 'This is for people 18 and over.');
// Nobody asked them yet: the apps ask once (POST /api/money/adult-confirm) and send the request again, as for tasks.
const adultConfirm = () => fail(403, 'ADULT_CONFIRM_NEEDED', "Confirm you're 18 or older to buy, sell or lend things here.");

/**
 * Throws ADULTS_ONLY unless the person counts as an adult in a dispatch, and ADULT_CONFIRM_NEEDED while nothing says
 * whether they do. There is one reading of that, the engine's (`people.ageKnown`): a date of birth that says so, or their own "I'm 18 or older"; never when the date of birth, or
 * any home's record of them (a child or a teen), says younger. Unread is a 503, never a pass.
 */
async function assertAdult(userId) {
  // eslint-disable-next-line global-require
  const age = await require('../people').ageKnown(userId);
  if (age !== 'adult') throw age === 'unsaid' ? adultConfirm() : adultsOnly();
}

function pointOf(row) {
  const parsed = parsePostGISPoint(row?.location);
  if (parsed && Number.isFinite(parsed.latitude) && Number.isFinite(parsed.longitude)) return { latitude: parsed.latitude, longitude: parsed.longitude };
  return row?.map_center_lat != null && row?.map_center_lng != null
    ? { latitude: Number(row.map_center_lat), longitude: Number(row.map_center_lng) } : null;
}

const placeOf = (row) => ({
  id: row.id,
  point: pointOf(row),
  zone: resolveHomeTimezone(row, FALLBACK_ZONE),
  areaLabel: [row.city, row.state].filter(Boolean).join(', ') || null,
});

/**
 * The verified home a person acts from: the one named, or their first verified home.
 * @returns {Promise<{ id, point: {latitude, longitude}|null, zone: string, areaLabel: string|null }>}
 * @throws VERIFIED_HOME_REQUIRED (the engine's own refusal) when it isn't theirs as a verified resident, or they have none
 */
async function homeOf(userId, homeId = null) {
  const home = await homes.resolve(userId, homeId).catch((err) => {
    // The same rule in words that fit a thing: "where the work is" is about a job.
    throw err.code === 'VERIFIED_HOME_REQUIRED' ? fail(403, err.code, 'Add and verify your home first, so we know who is near you.') : err;
  });
  return placeOf(home.row);
}

/** The places of these homes, for measuring and for time zones: Map id → { id, point, zone, areaLabel }. */
async function placesOf(homeIds) {
  const ids = [...new Set((homeIds || []).filter(Boolean).map(key))];
  if (!ids.length) return new Map();
  const { data, error } = await supabaseAdmin.from('Home').select(HOME_COLUMNS).in('id', ids);
  if (error) throw unavailable();
  return new Map((data || []).map((row) => [key(row.id), placeOf(row)]));
}

/** Whether either has blocked the other. Throws (503) when it can't be read: never a guess. */
async function blocked(a, b) {
  try {
    return await blockService.isBlocked(a, b);
  } catch (err) {
    logger.warn('dispatch.goods.block_unread', { error: err.message });
    throw unavailable("Couldn't check this right now. Please try again.");
  }
}

/** Of these people, the ones with a block either way with `userId`: a Set of lower-case ids. Throws when unread. */
async function blockedAmong(userId, otherIds) {
  const ids = [...new Set((otherIds || []).map(key))].filter((id) => id && id !== key(userId));
  const out = new Set();
  // One read each, through the shared cache: a page of matches is a few dozen people at most.
  const read = await Promise.all(ids.map((id) => blocked(userId, id)));
  ids.forEach((id, index) => { if (read[index]) out.add(id); });
  return out;
}

/** "Dana L." for each id (first name and last initial, as a person is named to the other side of a paid job). */
async function shortNames(userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean).map(String))];
  if (!ids.length) return new Map();
  const names = await personNames(ids);
  return new Map(ids.map((id) => [key(id), names.get(String(id))?.short || 'Someone']));
}

module.exports = { FALLBACK_ZONE, assertAdult, homeOf, placesOf, blocked, blockedAmong, shortNames, adultsOnly, key };
