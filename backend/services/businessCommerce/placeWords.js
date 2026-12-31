'use strict';

/**
 * Where to come and where to park, at each location: a shop with two has its barn at one of them. Kept in commerce_settings as
 * `location_words`: { [location id]: { pickup_instructions?, car_side_instructions? } }.
 *
 *  - The shop's own text counts everywhere. A location can have its own, for one or both; an empty one is the shop's.
 *  - An order follows the location it was placed for (orderViews.businessCards), also once that location is closed: its buyer still goes there.
 *  - The team writes them only for its open locations, and sees them once there are two or one has some. A closed one's text is shown nowhere else.
 *  - Who may read them is who may read the shop's: anybody filling a bag. A location whose street is private stays private.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isVisited, placeName } = require('./soldAt');

const KEYS = ['pickup_instructions', 'car_side_instructions'];
const MOST = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const said = (value) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 300) : null);

/** The stored object with what can't be read left out: only locations that have a text of their own. */
function read(stored) {
  const out = {};
  for (const [id, own] of Object.entries(isObject(stored) ? stored : {})) {
    if (!UUID.test(id) || !isObject(own)) continue;
    const words = Object.fromEntries(KEYS.map((key) => [key, said(own[key])]).filter(([, text]) => text));
    if (Object.keys(words).length) out[id] = words;
  }
  return out;
}

/** Both texts at one location: its own, else the shop's. `settings`: settings.resolve()'s. */
const at = (settings, locationId) => Object.fromEntries(KEYS.map((key) => [key, settings.location_words?.[locationId]?.[key] || settings[key]]));

/** Whether a change can be read at all: true, or what is wrong. `checks`: each text's own, as for the shop's. */
function check(change, checks) {
  if (!isObject(change) || !Object.keys(change).length || Object.keys(change).length > MOST) return 'Choose a location and what to say there.';
  for (const [id, own] of Object.entries(change)) {
    if (!UUID.test(id) || !isObject(own) || !Object.keys(own).length || Object.keys(own).some((key) => !KEYS.includes(key))) return 'Choose a location and what to say there.';
    for (const key of Object.keys(own)) {
      const ok = checks[key](own[key]);
      if (ok !== true) return ok;
    }
  }
  return true;
}

/** The field a refusal is about, so that the screen can say it there: `location_words.<id>.<key>`. */
function wrongField(change, checks) {
  for (const [id, own] of Object.entries(isObject(change) ? change : {})) {
    const key = KEYS.find((one) => isObject(own) && one in own && checks[one](own[one]) !== true);
    if (key) return `location_words.${id}.${key}`;
  }
  return 'location_words';
}

/** What is kept after a change: only the texts it names, over those there now. An empty one goes. */
function merged(stored, change) {
  const out = read(stored);
  for (const [id, own] of Object.entries(change)) out[id] = { ...out[id], ...own };
  return read(out);
}

/**
 * The shop's open locations where orders are picked up, its main one first. Also one that nobody comes to any more and still has a text of its
 * own: it counts there, so it can be seen and emptied. `words`: what is kept now.
 */
async function openPlaces(businessUserId, words) {
  const { data, error } = await supabaseAdmin.from('BusinessLocation').select('id, label, address, city, location_type, is_primary')
    .eq('business_user_id', businessUserId).eq('is_active', true).order('is_primary', { ascending: false }).order('sort_order').order('created_at').order('id').limit(1000);
  if (error) throw new Error(error.message);
  return data.filter((row) => isVisited(row) || words?.[row.id]).slice(0, MOST);
}

/** Whether these are all such locations of this shop. */
async function areOpen(businessUserId, ids, words) {
  const open = new Set((await openPlaces(businessUserId, words)).map((row) => row.id));
  return ids.every((id) => open.has(id));
}

/**
 * For the shop's settings: each open location with its own texts, or null for the shop's. Nothing for a shop with one location, but for one that
 * is left with a text of its own: it counts, so it can be seen and emptied. Nothing where they can't be read: the settings open without it.
 */
async function forTeam(businessUserId, words) {
  try {
    const open = await openPlaces(businessUserId, words);
    if (open.length < 2 && !open.some((row) => words?.[row.id])) return null;
    return open.map((row) => ({ location_id: row.id, name: placeName(row) || 'A location', is_primary: row.is_primary === true,
      ...Object.fromEntries(KEYS.map((key) => [key, words?.[row.id]?.[key] || null])) }));
  } catch (err) {
    logger.warn('businessCommerce.location_words_unread', { businessId: businessUserId, error: err.message });
    return null;
  }
}

module.exports = { read, at, check, wrongField, merged, areOpen, forTeam };
