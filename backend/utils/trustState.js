/**
 * Trust State Computation Module
 *
 * Determines a user's trust level relative to a geographic location.
 * Used to enforce posting permissions, comment restrictions, and
 * trust badge display in the feed.
 *
 * Trust States:
 *   - verified_resident:  User has an active home within radius
 *   - verified_business:  User is posting as a verified business in area
 *   - visitor:            User is physically present (GPS) but not a resident
 *   - incoming_resident:  User has a pending home claim in the area
 *   - remote_viewer:      User is not present and not verified
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('./logger');
const { getActiveOccupancy, mapLegacyRole } = require('./homePermissions');
const { householdHomeIds, onlyHousehold } = require('./homeMailAccess');
const { isPersonaEnabled } = require('./featureFlags');

// Radius in meters for "nearby" determination
const NEARBY_RADIUS_METERS = 16000; // ~10 miles
const GPS_PROXIMITY_METERS = 5000; // ~3.1 miles
// A crew counts as a verified business only from document verification up: self-attested is the owner's own
// word, and a crew's location is owner-entered, so anything weaker would let anyone claim trust anywhere.
const { VERIFICATION_RANK } = require('./businessConstants');
const { notEndedYet } = require('./homeAccessPolicy');

function parsePostGISPoint(point) {
  if (!point) return null;
  if (typeof point === 'object' && point.type === 'Point' && Array.isArray(point.coordinates)) {
    return { longitude: point.coordinates[0], latitude: point.coordinates[1] };
  }
  if (typeof point === 'string') {
    const match = point.match(/POINT\(([-\d.]+)\s+([-\d.]+)\)/);
    if (match) return { longitude: parseFloat(match[1]), latitude: parseFloat(match[2]) };
  }
  // WKB hex (Supabase returns geography columns in this format)
  const str = String(point);
  if (/^[0-9a-fA-F]+$/.test(str) && (str.length === 42 || str.length === 50)) {
    try {
      const buf = Buffer.from(str, 'hex');
      const le = buf[0] === 1;
      const wkbType = le ? buf.readUInt32LE(1) : buf.readUInt32BE(1);
      const hasSRID = (wkbType & 0x20000000) !== 0;
      const geomType = wkbType & 0xFF;
      if (geomType !== 1) return null;
      const coordOffset = hasSRID ? 9 : 5;
      const lng = le ? buf.readDoubleLE(coordOffset) : buf.readDoubleBE(coordOffset);
      const lat = le ? buf.readDoubleLE(coordOffset + 8) : buf.readDoubleBE(coordOffset + 8);
      if (Number.isFinite(lng) && Number.isFinite(lat)) {
        return { longitude: lng, latitude: lat };
      }
    } catch (_) {
      return null;
    }
  }
  return null;
}

// A started read, kept from rejecting unobserved while the steps before it decide; `settled` rethrows its error.
function settle(promise) {
  return Promise.resolve(promise).then((value) => ({ value }), (error) => ({ error }));
}
function settled({ value, error }) {
  if (error) throw error;
  return value;
}

/**
 * Compute the trust state of a user relative to a geographic point.
 *
 * @param {string} userId
 * @param {number} latitude   - Target location latitude
 * @param {number} longitude  - Target location longitude
 * @returns {Promise<{
 *   level: 'verified_resident'|'verified_business'|'visitor'|'incoming_resident'|'remote_viewer',
 *   homeId: string|null,
 *   roleBase: string|null,
 *   distance: number|null
 * }>}
 */
async function computeTrustState(userId, latitude, longitude) {
  const result = {
    level: 'remote_viewer',
    homeId: null,
    roleBase: null,
    distance: null,
  };

  if (!userId || latitude == null || longitude == null) return result;

  try {
    // The home, business and claim inputs are read together, but the answer is still decided in the order below (a
    // home nearby, then a verified business nearby, then a pending claim nearby) and each step reads only its own
    // inputs, so a read the answer doesn't need can't change it. A needed read that fails still answers remote_viewer.
    // Only the household counts (householdHomeIds: trusted, unexpired occupancies, never a pending claim that anyone
    // can file on any Home; fails closed).
    const householdRead = settle(householdHomeIds(userId));
    const occupancyRead = settle(supabaseAdmin
      .from('HomeOccupancy')
      .select('home_id, role, role_base')
      .eq('user_id', userId)
      .eq('is_active', true).or(notEndedYet()));
    // The crew's own account (BusinessProfile is keyed by business_user_id).
    const ownedBusinessRead = settle(supabaseAdmin
      .from('BusinessProfile')
      .select('business_user_id')
      .eq('business_user_id', userId)
      .maybeSingle());
    const seatBindingRead = settle(supabaseAdmin
      .from('SeatBinding')
      .select('seat:seat_id ( business_user_id, is_active )')
      .eq('user_id', userId));
    const teamMembershipRead = settle(supabaseAdmin
      .from('BusinessTeam')
      .select('business_user_id, is_active')
      .eq('user_id', userId));
    const pendingClaimRead = settle(supabaseAdmin
      .from('HomeOwnershipClaim')
      .select('home_id, state')
      .eq('claimant_user_id', userId)
      .in('state', ['submitted', 'pending_review', 'pending_challenge_window']));

    // 1) An active household home near this location, by haversine approximation. Home stores a geography `location`.
    const householdIds = new Set(settled(await householdRead));
    const { data: occupancies } = settled(await occupancyRead);
    const userHomes = (occupancies || []).filter(h => householdIds.has(h.home_id));

    if (userHomes.length > 0) {
      const homeIds = userHomes.map(h => h.home_id);
      const { data: homes } = await supabaseAdmin
        .from('Home')
        .select('id, location')
        .in('id', homeIds)
        .not('location', 'is', null);

      if (homes && homes.length > 0) {
        let closestHome = null;
        let closestDistance = Infinity;

        for (const home of homes) {
          const point = parsePostGISPoint(home.location);
          if (!point) continue;
          const dist = haversineMeters(
            latitude, longitude,
            point.latitude, point.longitude
          );
          if (dist < closestDistance) {
            closestDistance = dist;
            closestHome = home;
          }
        }

        if (closestHome && closestDistance <= NEARBY_RADIUS_METERS) {
          const occ = userHomes.find(h => h.home_id === closestHome.id);
          result.level = 'verified_resident';
          result.homeId = closestHome.id;
          result.roleBase = occ?.role_base || mapLegacyRole(occ?.role);
          result.distance = Math.round(closestDistance);
          return result;
        }
      }
    }

    // 2) Check if user is an in-area verified business owner/team member
    const businessIds = new Set();
    const { data: ownedBusiness } = settled(await ownedBusinessRead);
    if (ownedBusiness?.business_user_id) businessIds.add(ownedBusiness.business_user_id);

    // Seat-based: get all business seats for this user via SeatBinding
    const { data: seatBindings } = settled(await seatBindingRead);
    for (const sb of seatBindings || []) {
      if (sb.seat?.business_user_id && sb.seat?.is_active !== false) {
        businessIds.add(sb.seat.business_user_id);
      }
    }

    // Fallback: also check legacy BusinessTeam
    const { data: teamMemberships } = settled(await teamMembershipRead);
    for (const tm of teamMemberships || []) {
      if (tm?.business_user_id && tm?.is_active !== false) businessIds.add(tm.business_user_id);
    }

    if (businessIds.size > 0) {
      const { data: profiles } = await supabaseAdmin
        .from('BusinessProfile')
        .select('business_user_id, verification_status')
        .in('business_user_id', Array.from(businessIds));
      const ids = (profiles || [])
        .filter((p) => (VERIFICATION_RANK[p.verification_status] || 0) >= VERIFICATION_RANK.document_verified)
        .map((p) => p.business_user_id);
      // BusinessLocation keeps its point only in `location` (PostGIS); there are no latitude/longitude columns.
      const { data: bizLocations } = ids.length === 0 ? { data: [] } : await supabaseAdmin
        .from('BusinessLocation')
        .select('business_user_id, location, is_active')
        .in('business_user_id', ids)
        .eq('is_active', true);

      let closestBiz = null;
      let closestDistance = Infinity;
      for (const loc of bizLocations || []) {
        const parsed = parsePostGISPoint(loc.location);
        const lat = Number(parsed?.latitude);
        const lon = Number(parsed?.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const dist = haversineMeters(latitude, longitude, lat, lon);
        if (dist < closestDistance) {
          closestDistance = dist;
          closestBiz = loc;
        }
      }

      if (closestBiz && closestDistance <= NEARBY_RADIUS_METERS) {
        result.level = 'verified_business';
        result.homeId = closestBiz.business_user_id;
        result.roleBase = 'business';
        result.distance = Math.round(closestDistance);
        return result;
      }
    }

    // 3) Check for pending ownership claims (incoming resident)
    const { data: pendingClaims } = settled(await pendingClaimRead);

    if (pendingClaims && pendingClaims.length > 0) {
      const claimHomeIds = pendingClaims.map(c => c.home_id);
      // Home keeps its point only in `location` (PostGIS), as in step 1.
      const { data: claimHomes } = await supabaseAdmin
        .from('Home')
        .select('id, location')
        .in('id', claimHomeIds)
        .not('location', 'is', null);

      if (claimHomes) {
        for (const home of claimHomes) {
          const point = parsePostGISPoint(home.location);
          if (!point) continue;
          const dist = haversineMeters(latitude, longitude, point.latitude, point.longitude);
          if (dist <= NEARBY_RADIUS_METERS) {
            result.level = 'incoming_resident';
            result.homeId = home.id;
            result.distance = Math.round(dist);
            return result;
          }
        }
      }
    }

    // 4) If none of the above, user is remote_viewer
    // Note: "visitor" status requires GPS confirmation from the client.
    // The client can override to "visitor" if GPS confirms physical presence.
    return result;
  } catch (err) {
    logger.error('Error computing trust state', { error: err.message, userId });
    return result;
  }
}

/**
 * Get all posting identities available to a user.
 * Used to populate the "Post As" picker in the composer.
 *
 * @param {string} userId
 * @returns {Promise<Array<{type: string, id: string, name: string, role?: string, imageUrl?: string}>>}
 */
async function getPostingIdentities(userId) {
  const identities = [];

  try {
    // 1) Personal identity (always available)
    const { data: user } = await supabaseAdmin
      .from('User')
      .select('id, username, name, first_name, profile_picture_url')
      .eq('id', userId)
      .single();

    if (user) {
      identities.push({
        type: 'personal',
        id: userId,
        name: user.name || user.first_name || user.username || 'Local Profile',
        imageUrl: user.profile_picture_url || null,
      });
    }

    // 1b) Beacon / Public Persona identity
    if (isPersonaEnabled()) {
      const { data: persona } = await supabaseAdmin
        .from('PublicPersona')
        .select('id, handle, display_name, avatar_url, status, audience_label')
        .eq('user_id', userId)
        .eq('status', 'active')
        .maybeSingle();

      if (persona) {
        identities.push({
          type: 'persona',
          id: persona.id,
          name: persona.display_name || persona.handle || 'Beacon',
          role: persona.audience_label || 'followers',
          imageUrl: persona.avatar_url || null,
        });
      }
    }

    // 2) Business identities. The crew's own account: BusinessProfile is keyed by
    // business_user_id, and the crew's name and picture are on its User row.
    const { data: ownBusiness } = await supabaseAdmin
      .from('BusinessProfile')
      .select('business_user_id')
      .eq('business_user_id', userId)
      .maybeSingle();
    const businesses = ownBusiness && user
      ? [{ user_id: userId, name: user.name || user.username, logo_url: user.profile_picture_url }]
      : null;

    // Also check business team membership — seat-based with fallback
    const { getAllSeatsForUser } = require('./seatPermissions');
    const userSeats = await getAllSeatsForUser(userId);

    // Legacy fallback
    const { data: teamMemberships } = await supabaseAdmin
      .from('BusinessTeam')
      .select('business_user_id, role_base')
      .eq('user_id', userId);

    if (businesses) {
      for (const biz of businesses) {
        identities.push({
          type: 'business',
          id: biz.user_id,
          name: biz.name,
          role: 'owner',
          imageUrl: biz.logo_url || null,
        });
      }
    }

    // Prefer seat data when available
    if (userSeats.length > 0) {
      for (const seat of userSeats) {
        if (identities.some(i => i.type === 'business' && i.id === seat.business_user_id)) continue;
        identities.push({
          type: 'business',
          id: seat.business_user_id,
          name: seat.business_name,
          role: seat.role_base,
          imageUrl: null,
        });
      }
    } else if (teamMemberships) {
      for (const tm of teamMemberships) {
        // Avoid duplicates if user is the business owner
        if (identities.some(i => i.type === 'business' && i.id === tm.business_user_id)) continue;
        const { data: biz } = await supabaseAdmin
          .from('User')
          .select('name, username, profile_picture_url')
          .eq('id', tm.business_user_id)
          .maybeSingle();
        if (biz) {
          identities.push({
            type: 'business',
            id: tm.business_user_id,
            name: biz.name || biz.username,
            role: tm.role_base,
            imageUrl: biz.profile_picture_url || null,
          });
        }
      }
    }

    // 3) Home identities (only homes whose household they belong to)
    const { data: occupancies } = await onlyHousehold(supabaseAdmin
      .from('HomeOccupancy')
      .select('home_id, role, role_base')
      .eq('user_id', userId));

    if (occupancies) {
      const homeIds = occupancies.map(o => o.home_id);
      const { data: homes } = await supabaseAdmin
        .from('Home')
        .select('id, name, address, city, primary_photo_url')
        .in('id', homeIds);

      if (homes) {
        for (const home of homes) {
          const occ = occupancies.find(o => o.home_id === home.id);
          const roleBase = occ?.role_base || mapLegacyRole(occ?.role);
          identities.push({
            type: 'home',
            id: home.id,
            name: home.name || home.address || 'Home',
            role: roleBase,
            imageUrl: home.primary_photo_url || null,
          });
        }
      }
    }
  } catch (err) {
    logger.error('Error getting posting identities', { error: err.message, userId });
  }

  return identities;
}

/**
 * Validate whether a user can post to a given audience based on trust state.
 *
 * @param {object} params
 * @param {string} params.userId
 * @param {string} params.postAs       - 'personal' | 'business' | 'home'
 * @param {string} params.audience     - 'nearby' | 'followers' | 'connections' | 'network' | 'household' | 'neighborhood' | 'saved_place' | 'target_area'
 * @param {string} params.postType     - The post category
 * @param {string} params.trustLevel   - Computed trust state level
 * @param {string} [params.homeId]     - Home ID when postAs === 'home'
 * @param {string} [params.roleBase]   - Home role when postAs === 'home'
 * @returns {{ allowed: boolean, reason?: string }}
 */
function canPostToAudience({ postAs, audience, postType, trustLevel, homeId, roleBase }) {
  if (postAs === 'persona') {
    if (audience === 'followers' || audience === 'public') return { allowed: true };
    return {
      allowed: false,
      reason: 'Beacon posts cannot be shared to local, household, nearby, or connection audiences.',
    };
  }

  // Rule A: General is banned from all local-public audiences
  const localPublicAudiences = ['nearby', 'neighborhood', 'saved_place', 'target_area'];
  if (localPublicAudiences.includes(audience) && postType === 'general') {
    return {
      allowed: false,
      reason: 'General posts cannot be shared to local/public audiences. Please choose a specific category.',
    };
  }

  // Nearby physical-presence checks are enforced by canPostToPlace()
  // using fresh GPS proximity and trust level. Do not block here.

  // Home → Neighborhood requires Owner or Admin role
  if (postAs === 'home' && audience === 'neighborhood') {
    const allowedRoles = ['owner', 'admin'];
    if (!allowedRoles.includes(roleBase)) {
      return {
        allowed: false,
        reason: 'Only Home Owners and Admins can publish nearby posts as this Home.',
      };
    }
  }

  // Incoming residents have no Nearby rule of their own: canPostToPlace() makes them read-only
  // without a fresh GPS fix and lets them post like any visitor with one.

  // Business target area posts must be structured (no general)
  if (postAs === 'business' && audience === 'target_area') {
    const allowedBusinessTypes = ['event', 'deal', 'recommendation', 'announcement', 'service_offer'];
    if (!allowedBusinessTypes.includes(postType)) {
      return {
        allowed: false,
        reason: 'Business posts to Target Area must use a structured category (Events, Deals, Recommendations, etc.).',
      };
    }
  }

  return { allowed: true };
}

// A photo or video taken within GPS_PROXIMITY_METERS of a place counts as having been there, the distance a fresh
// GPS fix gets, so any venue the place picker lists around the photo qualifies. The apps read where an attachment was
// taken from its own metadata (a photo's EXIF GPS, a video's location) and send it with the post as mediaLocations:
// like the GPS fix, it is the device's word, and it is used for this check and the post's pin only.
// A post about what's happening now (a safety alert, a lost or found pet) counts only an attachment taken in the
// last 48 hours: an old photo says where someone was, not what's going on there today.
const MEDIA_RECENT_MS = 48 * 60 * 60 * 1000;
const TIME_SENSITIVE_POST_TYPES = ['alert', 'lost_found'];
// A capture time more than a day ahead of now is a wrong camera clock or a time zone read the wrong way, and one
// before 2000 is a clock that was never set: either way the attachment has no usable time, though its place counts.
const CAPTURE_CLOCK_SKEW_MS = 26 * 60 * 60 * 1000;
const EARLIEST_CAPTURE_MS = Date.UTC(2000, 0, 1);

/** The attachment's capture time as an ISO string, or null when it has none it can be trusted with. */
function mediaCaptureTime(capturedAt) {
  if (capturedAt == null || capturedAt === '') return null;
  const ms = new Date(capturedAt).getTime();
  if (!Number.isFinite(ms) || ms < EARLIEST_CAPTURE_MS || ms > Date.now() + CAPTURE_CLOCK_SKEW_MS) return null;
  return new Date(Math.min(ms, Date.now())).toISOString();
}

/**
 * The attachment taken closest to a place among those that count as having been there, or null.
 *
 * @param {Array<{ latitude: number, longitude: number, capturedAt?: string }>} [mediaLocations]
 * @param {number} targetLatitude
 * @param {number} targetLongitude
 * @param {string} [postType] - alerts and Lost & Found count only attachments from the last 48 hours
 * @returns {{ latitude: number, longitude: number, capturedAt: string|null, distance: number } | null}
 */
function mediaCaptureNear(mediaLocations, targetLatitude, targetLongitude, postType) {
  if (!Array.isArray(mediaLocations) || targetLatitude == null || targetLongitude == null) return null;
  const recentOnly = TIME_SENSITIVE_POST_TYPES.includes(postType);
  let nearest = null;
  for (const media of mediaLocations) {
    const latitude = Number(media?.latitude);
    const longitude = Number(media?.longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)
      || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) continue;
    // 0, 0 is where a missing fix lands, not a photo taken in the Gulf of Guinea.
    if (latitude === 0 && longitude === 0) continue;
    const capturedAt = mediaCaptureTime(media.capturedAt);
    if (recentOnly && (!capturedAt || Date.now() - new Date(capturedAt).getTime() > MEDIA_RECENT_MS)) continue;
    const distance = haversineMeters(latitude, longitude, Number(targetLatitude), Number(targetLongitude));
    if (distance > GPS_PROXIMITY_METERS) continue;
    if (!nearest || distance < nearest.distance) {
      nearest = { latitude, longitude, capturedAt, distance: Math.round(distance) };
    }
  }
  return nearest;
}

const PLACE_WAYS_IN = 'You can post to this place when you\'re there, live or work there, '
  + 'or attach a photo or video you took there.';

/**
 * v1.1: Check if a user is eligible to post to the Place feed surface.
 *
 * Eligible if:
 *   - verified_resident trust level
 *   - verified_business trust level
 *   - Fresh GPS (gpsTimestamp ≤ 5 min ago) within GPS_PROXIMITY_METERS → visitor/resident
 *   - An attached photo or video taken within GPS_PROXIMITY_METERS (mediaCaptureNear)
 *
 * @param {object} params
 * @param {string} params.trustLevel   - Computed trust state level
 * @param {string} [params.gpsTimestamp] - ISO timestamp of last GPS fix
 * @param {Array} [params.mediaLocations] - where the post's attachments were taken
 * @param {string} [params.postType]
 * @returns {{ eligible: boolean, readOnly: boolean, basis?: 'resident'|'business'|'gps'|'photo', reason?: string }}
 */
function canPostToPlace({
  trustLevel, gpsTimestamp, gpsLatitude, gpsLongitude, targetLatitude, targetLongitude,
  mediaLocations = null, postType = null,
}) {
  // Verified residents and businesses can always post
  if (trustLevel === 'verified_resident' || trustLevel === 'verified_business') {
    return { eligible: true, readOnly: false, basis: trustLevel === 'verified_resident' ? 'resident' : 'business' };
  }

  // Check GPS freshness (≤ 5 minutes)
  if (gpsTimestamp && gpsLatitude != null && gpsLongitude != null && targetLatitude != null && targetLongitude != null) {
    const ageMs = Date.now() - new Date(gpsTimestamp).getTime();
    const fiveMinMs = 5 * 60 * 1000;
    const distanceMeters = haversineMeters(
      Number(gpsLatitude),
      Number(gpsLongitude),
      Number(targetLatitude),
      Number(targetLongitude)
    );
    if (ageMs <= fiveMinMs && distanceMeters <= GPS_PROXIMITY_METERS) {
      return { eligible: true, readOnly: false, basis: 'gps' };
    }
  }

  // A photo or video the person took there
  if (mediaCaptureNear(mediaLocations, targetLatitude, targetLongitude, postType)) {
    return { eligible: true, readOnly: false, basis: 'photo' };
  }

  // Incoming residents can view but not post
  if (trustLevel === 'incoming_resident') {
    return {
      eligible: false,
      readOnly: true,
      reason: 'As an incoming resident, you can read the Place feed but cannot post yet. Complete your home verification to unlock posting.',
    };
  }

  // Remote viewers are read-only. Say why the attachments didn't count when there were some.
  const located = (Array.isArray(mediaLocations) ? mediaLocations : [])
    .filter((media) => Number.isFinite(Number(media?.latitude)) && Number.isFinite(Number(media?.longitude)));
  let reason = PLACE_WAYS_IN;
  if (located.length > 0 && TIME_SENSITIVE_POST_TYPES.includes(postType)
    && mediaCaptureNear(located.map(({ capturedAt: _ignored, ...point }) => point), targetLatitude, targetLongitude)) {
    reason = 'For this kind of post, a photo or video counts only when you took it there in the last 2 days. '
      + 'You can also post when you\'re there, or live or work there.';
  } else if (located.length > 0) {
    reason = `Your ${located.length === 1 ? 'attachment was' : 'attachments were'} taken more than 3 miles from this place. `
      + PLACE_WAYS_IN;
  }
  return { eligible: false, readOnly: true, reason };
}

/**
 * A Home speaks for its own area: a Home post goes only to places within NEARBY_RADIUS_METERS of the Home, the distance
 * that counts someone as a resident when they post as themselves. Where its author is and where a photo was taken don't
 * come into it, so near the Home this works from anywhere and far from it nothing gets it through.
 *
 * @param {object} params
 * @param {{ latitude: number|null, longitude: number|null }} params.home - the Home's own location
 * @param {number} params.targetLatitude
 * @param {number} params.targetLongitude
 * @returns {{ eligible: boolean, readOnly: boolean, basis?: 'resident', reason?: string }}
 */
function canHomePostToPlace({ home, targetLatitude, targetLongitude }) {
  if (home.latitude == null || home.longitude == null) {
    return {
      eligible: false,
      readOnly: true,
      reason: 'We don\'t have a location for this Home, so it can\'t post to a place you pick. You can post here as yourself.',
    };
  }
  const distance = haversineMeters(home.latitude, home.longitude, Number(targetLatitude), Number(targetLongitude));
  if (distance <= NEARBY_RADIUS_METERS) return { eligible: true, readOnly: false, basis: 'resident' };
  return {
    eligible: false,
    readOnly: true,
    reason: 'This place is too far from your Home. A Home can post only to places within about 10 miles of it. '
      + 'You can post here as yourself.',
  };
}

/**
 * Check if a remote viewer can comment on a Nearby post.
 * Remote viewers are read-only on Nearby posts.
 *
 * @param {string} trustLevel
 * @param {string} postAudience
 * @returns {{ allowed: boolean, reason?: string }}
 */
function canCommentOnPost(trustLevel, postAudience) {
  const localAudiences = ['nearby', 'neighborhood', 'saved_place', 'target_area'];
  if (trustLevel === 'remote_viewer' && localAudiences.includes(postAudience)) {
    return {
      allowed: false,
      reason: "You're viewing this place remotely. Commenting is limited to locals and visitors.",
    };
  }
  return { allowed: true };
}

// ─── Haversine helper ────────────────────────────────────────

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000; // Earth radius in meters
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

module.exports = {
  computeTrustState,
  getPostingIdentities,
  canPostToAudience,
  canPostToPlace,
  canHomePostToPlace,
  canCommentOnPost,
  mediaCaptureNear,
  haversineMeters,
  NEARBY_RADIUS_METERS,
};
