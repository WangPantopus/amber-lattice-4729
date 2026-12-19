'use strict';

/**
 * The home a dispatch is for (Real-World Dispatch, Stage 2). A request for work at a home needs a verified resident of
 * that home (the same reading every attested thing uses: homePermissions.isVerifiedResident). What comes out of here is
 * for the server alone: the point is used to find businesses and is never written to the dispatch or sent to anyone;
 * the dispatch keeps the home's id and the name of its area ("Camas, WA").
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');
const { checkHomePermission, isVerifiedResident } = require('../../utils/homePermissions');
const { fail, unavailable, isUuid } = require('./errors');

const HOME_COLUMNS = 'id, city, state, location, map_center_lat, map_center_lng, home_type, year_built, sq_ft, niche_data';
const homeRequired = () => fail(403, 'VERIFIED_HOME_REQUIRED', 'Add and verify your home first, so we know where the work is.');

async function verifiedAt(homeId, userId) {
  try {
    return isVerifiedResident(await checkHomePermission(homeId, userId));
  } catch (err) {
    logger.warn('dispatch.home_check_failed', { error: err.message });
    throw unavailable();
  }
}

/** The homes this person lives at, the ones they own or run first, oldest first. */
async function homeIdsOf(userId) {
  const { data, error } = await supabaseAdmin.from('HomeOccupancy').select('home_id, role_base, created_at')
    .eq('user_id', userId).eq('is_active', true).order('created_at', { ascending: true }).limit(20);
  if (error) throw unavailable();
  const first = (row) => (['owner', 'admin'].includes(row.role_base) ? 0 : 1);
  return (data || []).sort((a, b) => first(a) - first(b)).map((row) => row.home_id);
}

/**
 * The verified home a request is for: the one named, or (none named) the person's first verified home.
 * @returns {Promise<{ id, lat, lon, areaLabel, row }>}
 * @throws VERIFIED_HOME_REQUIRED when the named home isn't theirs as a verified resident, or they have none
 */
async function resolve(userId, homeId = null) {
  let chosen = null;
  if (homeId) {
    if (!isUuid(homeId) || !(await verifiedAt(homeId, userId))) throw homeRequired();
    chosen = homeId;
  } else {
    for (const id of await homeIdsOf(userId)) {
      if (await verifiedAt(id, userId)) {
        chosen = id;
        break;
      }
    }
    if (!chosen) throw homeRequired();
  }
  const { data: row, error } = await supabaseAdmin.from('Home').select(HOME_COLUMNS).eq('id', chosen).maybeSingle();
  if (error) throw unavailable();
  if (!row) throw homeRequired();
  const point = parsePostGISPoint(row.location);
  const lat = point?.latitude ?? (row.map_center_lat != null ? Number(row.map_center_lat) : null);
  const lon = point?.longitude ?? (row.map_center_lng != null ? Number(row.map_center_lng) : null);
  return { id: row.id, lat, lon, areaLabel: [row.city, row.state].filter(Boolean).join(', ') || null, row };
}

module.exports = { resolve };
