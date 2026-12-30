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
const { currentOccupancy, NON_RESIDENT_ROLES } = require('../../utils/homeAccessPolicy');
const { fail, unavailable, isUuid } = require('./errors');

const HOME_COLUMNS = 'id, city, state, location, map_center_lat, map_center_lng, home_type, year_built, sq_ft, niche_data';
const homeRequired = () => fail(403, 'VERIFIED_HOME_REQUIRED', 'Add and verify your home first, so we know where the work is.');
// Caregivers (`restricted_member`) share access to a home but are not residents who commit household money and open doors.
const DISPATCH_NON_RESIDENT_ROLES = new Set([...NON_RESIDENT_ROLES, 'restricted_member']);

/**
 * A verified resident who lives there NOW: the home lets them in today (an occupancy that ended, has not started or
 * was switched off still carries its old "verified" and is no entry), they are verified by more than an invite or an
 * unproven claim, they are a resident (never a guest or someone who works there), and not a child or a teen by the
 * home's own record (a request commits the household's money and opens its door).
 */
async function residentAccess(homeId, userId) {
  try {
    const access = await checkHomePermission(homeId, userId, 'home.view');
    const occupancy = access?.occupancy || null;
    const resident = Boolean(access?.hasAccess) && isVerifiedResident(access)
      && (!occupancy || currentOccupancy(occupancy))
      && !DISPATCH_NON_RESIDENT_ROLES.has(access.role_base || occupancy?.role_base)
      && !['child', 'teen'].includes(occupancy?.age_band);
    return resident ? access : null;
  } catch (err) {
    logger.warn('dispatch.home_check_failed', { error: err.message });
    throw unavailable();
  }
}

async function verifiedAt(homeId, userId) {
  return Boolean(await residentAccess(homeId, userId));
}

/** Never substitute the next verified home for the one named on an existing job. */
async function requireResident(homeId, userId) {
  if (!homeId || !(await verifiedAt(homeId, userId))) throw homeRequired();
}

/** A paid receipt is still the requester's after their Home grant ends. It grants no Home access. */
async function disclosure(homeId, userId, withRecord) {
  const access = await residentAccess(homeId, userId);
  if (!access) return null;
  // A resident may retain edit rights after losing permission to see the log.
  const mayReadRecord = (permissions) => Array.isArray(permissions)
    && permissions.includes('maintenance.view') && permissions.includes('maintenance.edit');
  if (!withRecord || access.occupancy?.age_band !== 'adult' || !mayReadRecord(access.permissions)) return { record: false };
  const { data, error } = await supabaseAdmin.rpc('home_record_context', { p_home_id: homeId, p_user_id: userId });
  return { record: !error && data?.allowed === true && data.private === false && mayReadRecord(data.permissions) };
}

/** The homes this person lives at, the ones they own or run first, oldest first. */
async function homeIdsOf(userId) {
  const { data, error } = await supabaseAdmin.from('HomeOccupancy').select('home_id, role_base, created_at, is_active, start_at, access_start_at, end_at, access_end_at')
    .eq('user_id', userId).eq('is_active', true).order('created_at', { ascending: true }).limit(20);
  if (error) throw unavailable();
  const first = (row) => (['owner', 'admin'].includes(row.role_base) ? 0 : 1);
  // Only where they live today: not a stay that is over or has not begun.
  return (data || []).filter((row) => currentOccupancy(row)).sort((a, b) => first(a) - first(b)).map((row) => row.home_id);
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

/** The homes this person is a verified resident of, their own or run homes first. */
async function verifiedHomeIds(userId) {
  const out = [];
  for (const id of await homeIdsOf(userId)) if (await verifiedAt(id, userId)) out.push(id);
  return out;
}

/** Whether any home's record lists this person as a child or a teen (then they are not an adult here, whatever else says). */
async function listedAsMinor(userId) {
  const { data, error } = await supabaseAdmin.from('HomeOccupancy').select('id').eq('user_id', userId).eq('is_active', true)
    .in('age_band', ['child', 'teen']).limit(1);
  if (error) throw unavailable();
  return (data || []).length > 0;
}

module.exports = { resolve, requireResident, disclosure, verifiedHomeIds, listedAsMinor };
