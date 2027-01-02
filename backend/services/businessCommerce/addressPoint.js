'use strict';

/**
 * Where on the map a delivery's address is, for "does the shop go there" (delivery.reaches) alone. Never stored with the order, never shown,
 * never logged.
 *
 * Only from what Pantopus has already: the point of a home that this very person lives in. Nothing is asked of anybody outside, and an address
 * that is somebody else's home is answered as any unknown one, so that nobody can find out here who lives where. An address typed anew has no
 * point yet; an outside service for it is a decision of its own (P35).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');
const { normalizeAddress } = require('../../utils/normalizeAddress');

const MOST_HOMES = 20;
/** The building: a unit has no point of its own. */
const building = (street, city, state, zip) => normalizeAddress(street, '', city, state, String(zip || '').slice(0, 5));

/** { latitude, longitude } of this address where it is one of this person's own homes, else null. Throws when their homes can't be read. */
async function ofOwnHome(userId, address) {
  if (!userId || !address) return null;
  const now = new Date().toISOString();
  const { data, error } = await supabaseAdmin.from('HomeOccupancy').select('home:home_id!inner(address, city, state, zipcode, location)')
    .eq('user_id', userId).eq('is_active', true).or(`end_at.is.null,end_at.gt."${now}"`).limit(MOST_HOMES);
  if (error) throw new Error('addressPoint: homes unread');
  const wanted = building(address.street, address.city, address.state, address.zip);
  const home = (data || []).map((row) => row.home).find((one) => one?.location && building(one.address, one.city, one.state, one.zipcode) === wanted);
  const point = home ? parsePostGISPoint(home.location) : null;
  return Number.isFinite(point?.latitude) && Number.isFinite(point?.longitude) ? { latitude: point.latitude, longitude: point.longitude } : null;
}

module.exports = { ofOwnHome };
