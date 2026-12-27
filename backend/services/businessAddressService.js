/**
 * Business Address Decision Engine
 *
 * Evaluates business addresses through a multi-step pipeline:
 *   0. Normalize + geocode
 *   1. Deliverability check
 *   2. Missing suite detection
 *   3. CMRA / PO Box detection
 *   4. Location type inference
 *   5. Conflict / duplicate check
 *   6. Compute capabilities
 *   7. Determine required verification
 *
 * Returns a deterministic verdict that drives UI flows, map visibility,
 * and verification requirements.
 */

const logger = require('../utils/logger');
const { normalizeAddress, computeAddressHash } = require('../utils/normalizeAddress');
const { geocodeAddress } = require('../utils/geocoding');
const supabaseAdmin = require('../config/supabaseAdmin');
const { VERIFICATION_RANK, PANTOPUS_VERIFIED_STATUSES, INTENT_TO_TYPE, HIDDEN_ADDRESS_TYPES } = require('../utils/businessConstants');
const { sameBusinessName } = require('../utils/businessNameMatch');
const parsePostGISPoint = require('../utils/parsePostGISPoint');
const { resolveUsState } = require('../utils/usState');
const addressKey = require('./propertyRecords/addressKey');
const { onlyResidents } = require('../utils/homeMailAccess');
const {
  CMRA_BUSINESS_NAMES,
  CMRA_KEYWORDS,
  PO_BOX_PATTERN,
  PO_BOX_ANYWHERE,
  detectCMRA_POBox,
} = require('../utils/poBoxDetect');

// ── Constants ────────────────────────────────────────────────

/**
 * Keywords suggesting a multi-tenant commercial building, where they name the building: at the end of the
 * street line, or before a comma, "#", or a building number or letter ("1 World Trade Center", "100 Main St
 * Tower 2"). Followed by another word, a keyword is part of the street's name ("60 Centre St", "Town Center Dr"),
 * which says nothing about suites.
 */
const MULTI_TENANT_KEYWORDS = /\b(tower|towers|plaza|center|centre|building|bldg|complex|mall|atrium|pavilion|suites|offices|professional\s+(?:building|center|centre|park))\b(?=[\s.]*(?:$|[,#\d]|[a-z]\b))/i;

/** Granularity values we consider sufficiently precise. */
const ACCEPTABLE_GRANULARITY = new Set(['rooftop', 'parcel', 'point', 'address', 'interpolation', 'interpolated', 'intersection', 'street', 'approximate']);

// ── Step 0: Normalize + Geocode ──────────────────────────────

/**
 * Normalize the input address, compute its hash, and geocode via Mapbox.
 */
async function normalizeAndGeocode(input) {
  const { address, address2, city, state, zipcode, country = 'US' } = input;

  const normalized = {
    line1: (address || '').trim(),
    line2: (address2 || '').trim(),
    city: (city || '').trim(),
    state: (state || '').trim().toUpperCase(),
    zip: (zipcode || '').trim(),
    plus4: '',
  };

  const hash = computeAddressHash(
    normalized.line1,
    normalized.line2,
    normalized.city,
    normalized.state,
    normalized.zip,
    country,
  );

  // Attempt geocode via shared utility (mockable in tests)
  let coordinates = null;
  let granularity = null;
  let rawResponse = null;

  try {
    const result = await geocodeAddress(
      normalized.line1 + (normalized.line2 ? ', ' + normalized.line2 : ''),
      normalized.city,
      normalized.state,
      normalized.zip,
      country,
      { orThrow: true },
    );

    if (result && result.latitude != null && result.longitude != null) {
      coordinates = { lat: result.latitude, lng: result.longitude };
      granularity = result.granularity || 'address';
    }
  } catch (err) {
    // Nobody could look: "try again", never "we couldn't find this address".
    if (err.code === 'GEOCODER_UNAVAILABLE') throw err;
    logger.warn('Geocode failed in business address pipeline', { error: err.message });
  }

  return {
    normalized,
    hash,
    coordinates,
    granularity,
    raw_response: rawResponse,
  };
}

// ── Step 1: Deliverability Check ─────────────────────────────

function checkDeliverability(geocodeResult) {
  const reasons = [];

  if (!geocodeResult.coordinates) {
    return { deliverable: false, status: 'undeliverable', reasons: ['NO_GEOCODE_RESULTS'] };
  }

  if (geocodeResult.granularity && !ACCEPTABLE_GRANULARITY.has(geocodeResult.granularity)) {
    reasons.push('LOW_GRANULARITY');
    return { deliverable: false, status: 'low_confidence', reasons };
  }

  // The street is there and the house number isn't known (a new building, often): listed, but not said to be proved.
  return { deliverable: true, status: 'ok', reasons: geocodeResult.granularity === 'street' ? ['HOUSE_NUMBER_NOT_FOUND'] : [] };
}

// ── Step 2: Missing Suite Detection ──────────────────────────

function detectMissingSuite(input, geocodeResult) {
  const addr = (input.address || '').toLowerCase();
  const addr2 = (input.address2 || '').trim();
  const reasons = [];

  // If suite/unit already provided, no issue
  if (addr2) {
    return { needs_suite: false, status: 'ok', reasons: [] };
  }

  // Check multi-tenant keywords in the address
  if (MULTI_TENANT_KEYWORDS.test(addr)) {
    reasons.push('MISSING_SECONDARY');
    return { needs_suite: true, status: 'need_suite', reasons };
  }

  // Check if Mapbox returned multiple features at the same street with different units
  if (geocodeResult.raw_response?.features?.length > 1) {
    const features = geocodeResult.raw_response.features;
    const firstText = (features[0].text || '').toLowerCase();
    const sameStreetDiffUnit = features.some((f, i) => {
      if (i === 0) return false;
      const t = (f.text || '').toLowerCase();
      return t === firstText && f.address !== features[0].address;
    });
    if (sameStreetDiffUnit) {
      reasons.push('MISSING_SECONDARY');
      return { needs_suite: true, status: 'need_suite', reasons };
    }
  }

  return { needs_suite: false, status: 'ok', reasons: [] };
}

// ── Step 3: CMRA / PO Box Detection (shared via utils/poBoxDetect) ──

// ── Step 4: Location Type Inference ──────────────────────────

function inferLocationType(input, cmraResult) {
  const intent = (input.location_intent || '').toUpperCase();
  const reasons = [];

  // CMRA/PO Box overrides intent — force mailing_only
  if (cmraResult.is_cmra || cmraResult.is_po_box) {
    return {
      location_type: 'mailing_only',
      status: cmraResult.status,
      reasons: cmraResult.reasons,
    };
  }

  // Map intent to type
  const locationType = INTENT_TO_TYPE[intent] || 'unknown';

  // Heuristic: if claiming customer-facing but address looks residential
  // (very basic — check for common residential street type patterns without commercial signals)
  if (intent === 'CUSTOMER_FACING') {
    const addr = (input.address || '').toLowerCase();
    const residentialHints = /\b(apt|apartment|unit|#\d|residence|condo|townhouse)\b/i;
    if (residentialHints.test(addr)) {
      reasons.push('PLACE_TYPE_MISMATCH');
      return { location_type: 'storefront', status: 'mixed_use', reasons };
    }
  }

  return { location_type: locationType, status: 'ok', reasons: [] };
}

// ── Step 5: Conflict / Duplicate Check ───────────────────────

/**
 * Does a verified household already live at this address?
 *
 * CRIT-01: businessAddressService is a second, complete address-decision engine
 * that shared computeAddressHash with the residential pipeline and never
 * consulted it. Its conflict check queried only BusinessLocation, and the
 * residential side was equally blind in reverse. A user could therefore file a
 * business at a stranger's — or an ex-partner's — verified home address, and
 * because a `storefront` location publishes address, city, state, zipcode and
 * an exact map pin, that address became public. The residential CONFLICT
 * verdict, the check-address gate and the household-collision detector were all
 * bypassed simply by using the business endpoint instead.
 *
 * The collision was always computable; it was just never computed.
 */
/**
 * Fold an address part for comparison: lowercase, strip punctuation, collapse
 * whitespace, expand street abbreviations. Punctuation goes FIRST, so that
 * "St." folds to "street" the same as "St" — computeAddressHash expands before
 * it ever sees the period, which is exactly the mismatch that let a trailing
 * full stop walk past this probe.
 */
function foldAddressPart(part) {
  const cleaned = String(part == null ? '' : part)
    .toLowerCase()
    // "Bayamón" is Bayamon.
    .normalize('NFD').replace(/\p{M}+/gu, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const { expandAbbreviations } = require('../utils/normalizeAddress');
  return expandAbbreviations(cleaned);
}

/**
 * Fold a unit designator: "Apt 2", "#2", "Unit 02" and "Ste 2" all become "2".
 * USPS treats these as the same delivery point; so must the conflict probe.
 */
function foldUnit(part) {
  return foldAddressPart(part)
    .replace(/\b(apartment|apt|suite|ste|unit|number|num|no|room|rm|floor|fl)\b/g, ' ')
    .replace(/\b0+(\d)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

// A house number as people write it: "123", "123A", Queens' "37-12", Hawaii's "92-1001", Wisconsin's "N5678" and "W123N456".
const HOUSE_NUMBER = /^\s*([a-z]{0,2}\d[a-z0-9]*(?:-\d[a-z0-9]*)?)(?=[\s,.]|$)/i;

/**
 * Puerto Rico writes one address two ways, "Calle Luna 123" and "123 Calle Luna", and a road's by its kilometer
 * ("Carr. 2 Km 14.7"): there a line is read into its parts. Null anywhere else, and for a line that can't be read.
 */
function puertoRicanStreet(line1, { state, zip } = {}) {
  if (stateOf(state) !== 'PR' && !/^00[679]/.test(zip5Of(zip))) return null;
  const read = addressKey.parse(line1, '', { state: 'PR', zip: zip5Of(zip) });
  return read && (read.form === 'street' || read.form === 'kilometer') ? read : null;
}

/** One street and number are in several urbanizaciones of a ZIP: two that are both named have to be the same one. */
function sameUrbanization(a, b) {
  const [x, y] = [a, b].map((place) => puertoRicanStreet(place.line1, place)?.urbanization);
  return !x || !y || x === y;
}

/**
 * The street part of a premises, folded: the street line and the unit. "37-12 75th St" and "3712 75th St" are one.
 * `where`: its { state, zip }.
 */
function streetKey(line1, line2, where) {
  const read = puertoRicanStreet(line1, where);
  if (read) return `${[read.number, read.pre, read.name, read.suffix, read.post].join(' ')}|${foldUnit(line2) || foldUnit(read.unit)}`;
  const joined = String(line1 == null ? '' : line1).replace(HOUSE_NUMBER, (number) => number.replace(/-/g, ''));
  return `${foldAddressPart(joined)}|${foldUnit(line2)}`;
}

/** A state as its two letters, however it was typed ("Washington", "wa", "Wash." stays as typed). */
function stateOf(state) {
  const typed = String(state || '').trim().toUpperCase();
  if (typed === 'PUERTO RICO') return 'PR';
  return typed.length === 2 ? typed : (typed && resolveUsState(typed)) || typed;
}

/** The five-digit ZIP, or '' when there isn't one (blank, or fewer than five digits). */
function zip5Of(zip) {
  const digits = String(zip || '').replace(/\D/g, '');
  return digits.length >= 5 ? digits.slice(0, 5) : '';
}

/**
 * Can two addresses' city, state and ZIP be the same place? Each part has to agree only where both sides have one.
 * The apps let an owner leave State and ZIP blank (their grey "WA" and "98660" placeholders look filled in), and a
 * blank part read as a different place let a business be filed at a household's address, or a second page take a
 * verified business's name there. Two different values are still two places.
 *
 * @param {{ city?: string, state?: string, zip?: string }} a
 * @param {{ city?: string, state?: string, zip?: string }} b
 */
function sameLocality(a, b) {
  const agree = (x, y) => !x || !y || x === y;
  return agree(foldAddressPart(a.city), foldAddressPart(b.city))
    && agree(stateOf(a.state), stateOf(b.state))
    && agree(zip5Of(a.zip), zip5Of(b.zip));
}

/**
 * Rows of `table` with this house number in this ZIP or in this city: the candidates the part-by-part passes compare.
 * Both lookups run, so a blank ZIP on either side, typed or stored, still finds the row by its city.
 *
 * @returns {Promise<{ rows: object[] } | { error: string }>}
 */
async function rowsAtHouseNumber(table, columns, normalized, { activeOnly = false, limit = 1000 } = {}) {
  const read = puertoRicanStreet(normalized.line1, normalized);
  const houseNumber = read ? read.number.replace(/^KM/, '') : (String(normalized.line1 || '').match(HOUSE_NUMBER) || [])[1];
  if (!houseNumber) return { rows: [] };
  const zip5 = zip5Of(normalized.zip);
  // The city's first word as a prefix, so "Camas." and "camas" both find "Camas"; sameLocality compares it in full.
  const cityWord = (String(normalized.city || '').toLowerCase().match(/[a-z0-9]+/) || [])[0];
  const lookups = [];
  if (zip5) lookups.push(['zipcode', `${zip5}%`]);
  if (cityWord) lookups.push(['city', `${cityWord}%`]);
  const found = new Map();
  // "37-12" is on file with its hyphen or without it.
  const spellings = [...new Set([houseNumber, houseNumber.replace(/-/g, '')])];
  if (/^\d{4,5}$/.test(houseNumber)) spellings.push(`${houseNumber.slice(0, -2)}-${houseNumber.slice(-2)}`);
  for (const [column, pattern, number] of lookups.flatMap((lookup) => spellings.map((number) => [...lookup, number]))) {
    let query = supabaseAdmin.from(table).select(columns).ilike('address', read ? `%${number}%` : `${number} %`).ilike(column, pattern);
    if (activeOnly) query = query.eq('is_active', true);
    const { data, error } = await query.limit(limit);
    if (error) return { error: error.message };
    (data || []).forEach((row) => found.set(row.id, row));
  }
  return { rows: [...found.values()] };
}

async function findHouseholdAtAddress(hash, normalized) {
  if (!hash) return null;

  // Fast path: identical input hashes identically.
  const { data: homes, error } = await supabaseAdmin
    .from('Home')
    .select('id')
    .eq('address_hash', hash)
    .limit(25);

  if (error) {
    logger.warn('Household conflict probe failed', { error: error.message });
    // Fail closed: treat an unreadable household table as a possible conflict
    // rather than publishing someone's home address on the strength of a
    // failed query.
    return { unknown: true };
  }

  let candidateIds = (homes || []).map((h) => h.id);

  // The hash is format-sensitive: Home.address_hash is usually computed from
  // Google's canonical output while this probe hashes raw input, so
  // "123 Main St." and "123 Main St" miss each other. Widen with a
  // field-level pass: candidates by house number in the ZIP or the city, then a
  // punctuation-insensitive fold comparison. This is a comparison rule local
  // to the probe — computeAddressHash is untouched, so no stored hash changes.
  if (normalized && normalized.line1) {
    const near = await rowsAtHouseNumber('Home', 'id, address, address2, city, state, zipcode', normalized);
    if (near.error) {
      logger.warn('Household conflict field probe failed', { error: near.error });
      return { unknown: true };
    }

    const wanted = streetKey(normalized.line1, normalized.line2, normalized);
    // A suite doesn't make a house a different place: a home recorded with no
    // unit matches its street address with any unit, so typing "Suite 1" at
    // someone's house can't walk past this probe. A home in another unit of
    // the same building is still a different premises.
    const wantedWithoutUnit = `${streetKey(normalized.line1, '', normalized).split('|')[0]}|`;
    const fieldMatches = near.rows.filter((h) => {
      if (!sameLocality(normalized, { city: h.city, state: h.state, zip: h.zipcode })) return false;
      const at = { line1: h.address, state: h.state, zip: h.zipcode };
      if (!sameUrbanization(normalized, at)) return false;
      const homeKey = streetKey(h.address, h.address2, at);
      return homeKey === wanted || (foldUnit(h.address2) === '' && homeKey === wantedWithoutUnit);
    });
    candidateIds = [...new Set([...candidateIds, ...fieldMatches.map((h) => h.id)])];
  }

  if (candidateIds.length === 0) return null;

  const { data: occupants, error: occErr } = await onlyResidents(supabaseAdmin
    .from('HomeOccupancy')
    .select('id')
    .in('home_id', candidateIds))
    .limit(1);

  if (occErr) {
    logger.warn('Household occupancy probe failed', { error: occErr.message });
    return { unknown: true };
  }

  return (occupants && occupants.length > 0) ? { homeIds: candidateIds } : null;
}

/**
 * Other businesses' active locations at this premises (same street address and the same suite, or none on both).
 *
 * Two passes, like the household probe: the stored hash, then house number in the ZIP or city, compared part by part. The phone
 * create wizard saves its location with no hash, and "60 Centre St." hashes apart from "60 Centre St", so the hash
 * alone misses both.
 *
 * @returns {Promise<{ rows: Array<{ id: string, business_user_id: string }> } | { error: string }>}
 */
async function otherBusinessLocationsAt(normalized, hash, businessUserId) {
  const found = new Map();
  const keep = (loc) => {
    if (loc.business_user_id !== businessUserId) found.set(loc.id, { id: loc.id, business_user_id: loc.business_user_id });
  };

  if (hash) {
    let query = supabaseAdmin
      .from('BusinessLocation')
      .select('id, business_user_id, address_hash, address2')
      .eq('address_hash', hash)
      .eq('is_active', true);
    // Match on address2 (suite) for exact conflict detection
    query = normalized.line2 ? query.eq('address2', normalized.line2) : query.or('address2.is.null,address2.eq.');
    const { data, error } = await query;
    if (error) return { error: error.message };
    (data || []).forEach(keep);
  }

  const near = await rowsAtHouseNumber('BusinessLocation', 'id, business_user_id, address, address2, city, state, zipcode',
    normalized, { activeOnly: true });
  if (near.error) return { error: near.error };
  const wanted = streetKey(normalized.line1, normalized.line2, normalized);
  near.rows
    .filter((loc) => streetKey(loc.address, loc.address2, { state: loc.state, zip: loc.zipcode }) === wanted
      && sameUrbanization(normalized, { line1: loc.address, state: loc.state, zip: loc.zipcode })
      && sameLocality(normalized, { city: loc.city, state: loc.state, zip: loc.zipcode }))
    .forEach(keep);

  return { rows: [...found.values()] };
}

/**
 * Among `locations` (other businesses' rows at one premises), the ones whose business reads as the same business
 * as `businessName`, split by whether Pantopus has verified that business (a reviewed document or a registry
 * check; the owner's own word doesn't count).
 *
 * @returns {Promise<{ verified: object[], unverified: object[] } | { error: string }>}
 *   Each entry: { location_id, business_user_id, name, username }.
 */
async function sameNameBusinessesAmong(locations, businessName) {
  const ids = [...new Set(locations.map((loc) => loc.business_user_id))];
  if (ids.length === 0) return { verified: [], unverified: [] };

  const [{ data: profiles, error: profileErr }, { data: accounts, error: accountErr }] = await Promise.all([
    supabaseAdmin.from('BusinessProfile').select('business_user_id, verification_status').in('business_user_id', ids),
    supabaseAdmin.from('User').select('id, name, username').in('id', ids),
  ]);
  if (profileErr || accountErr) return { error: (profileErr || accountErr).message };

  const statusById = new Map((profiles || []).map((p) => [p.business_user_id, p.verification_status]));
  const accountById = new Map((accounts || []).map((a) => [a.id, a]));
  const verified = [];
  const unverified = [];
  for (const loc of locations) {
    const account = accountById.get(loc.business_user_id);
    if (!account || !sameBusinessName(businessName, account.name)) continue;
    const entry = {
      location_id: loc.id, business_user_id: loc.business_user_id, name: account.name, username: account.username,
    };
    (PANTOPUS_VERIFIED_STATUSES.has(statusById.get(loc.business_user_id)) ? verified : unverified).push(entry);
  }
  return { verified, unverified };
}

/** The name the business goes by, for the same-name check when the caller didn't pass one. */
async function businessNameOf(businessUserId) {
  if (!businessUserId) return { name: null };
  const { data, error } = await supabaseAdmin.from('User').select('name').eq('id', businessUserId).maybeSingle();
  if (error) return { error: error.message };
  return { name: data?.name || null };
}

const NO_CONFLICT = Object.freeze({ has_conflict: false, conflicting_location_ids: [], status: 'ok', reasons: [] });
// The check couldn't be made, so the address isn't given out (the routes say "try again").
const UNCHECKED_CONFLICT = Object.freeze({
  has_conflict: true, conflicting_location_ids: [], status: 'conflict', reasons: ['business_check_unavailable'],
});

/**
 * May this business list a location at this address?
 *
 * - A home on Pantopus at the address: no, whatever businesses are there.
 * - Other businesses there: yes. An address isn't owned by whoever typed it first; businesses share buildings,
 *   and an abandoned draft must not lock the real business out.
 * - Except a business Pantopus has verified keeps its name at its address: a page with the same or nearly the
 *   same name is refused there (VERIFIED_SAME_NAME_BUSINESS).
 *
 * @param {object} normalized  { line1, line2, city, state, zip }
 * @param {string} hash
 * @param {string|null} businessUserId  The business adding the location; null while the wizard creates it.
 * @param {string|null} [businessName]  Its name, when the caller has it (the wizard, a rename).
 */
async function checkConflicts(normalized, hash, businessUserId, businessName = null) {
  try {
    // A residential household at this address is a conflict regardless of what
    // other businesses are registered there.
    const household = await findHouseholdAtAddress(hash, normalized);
    if (household) {
      return {
        has_conflict: true,
        conflicting_location_ids: [],
        status: 'conflict',
        reasons: household.unknown
          ? ['household_check_unavailable']
          : ['residential_household_at_address'],
      };
    }

    const others = await otherBusinessLocationsAt(normalized, hash, businessUserId);
    if (others.error) {
      logger.warn('Conflict check query failed', { error: others.error });
      return { ...UNCHECKED_CONFLICT };
    }
    if (others.rows.length === 0) return { ...NO_CONFLICT };

    // Someone else lists this address. Only a verified business with this business's name stops it.
    let name = businessName;
    if (!name) {
      const own = await businessNameOf(businessUserId);
      if (own.error) {
        logger.warn('Conflict check name lookup failed', { error: own.error });
        return { ...UNCHECKED_CONFLICT };
      }
      name = own.name;
    }
    const sameName = await sameNameBusinessesAmong(others.rows, name);
    if (sameName.error) {
      logger.warn('Conflict check verification lookup failed', { error: sameName.error });
      return { ...UNCHECKED_CONFLICT };
    }
    if (sameName.verified.length > 0) {
      return {
        has_conflict: true,
        conflicting_location_ids: sameName.verified.map((entry) => entry.location_id),
        status: 'conflict',
        reasons: ['VERIFIED_SAME_NAME_BUSINESS'],
      };
    }

    return { ...NO_CONFLICT };
  } catch (err) {
    logger.warn('Conflict check failed', { error: err.message });
    return { ...UNCHECKED_CONFLICT };
  }
}

/** A business's own active locations, as the premises the two checks below look at. */
async function ownPremises(businessUserId) {
  const { data, error } = await supabaseAdmin
    .from('BusinessLocation')
    .select('id, address, address2, city, state, zipcode, country, address_hash')
    .eq('business_user_id', businessUserId)
    .eq('is_active', true);
  if (error) return { error: error.message };
  return {
    premises: (data || []).map((loc) => {
      const normalized = {
        line1: (loc.address || '').trim(),
        line2: (loc.address2 || '').trim(),
        city: (loc.city || '').trim(),
        state: (loc.state || '').trim().toUpperCase(),
        zip: (loc.zipcode || '').trim(),
      };
      const hash = loc.address_hash || computeAddressHash(
        normalized.line1, normalized.line2, normalized.city, normalized.state, normalized.zip, loc.country || 'US',
      );
      return { normalized, hash };
    }),
  };
}

/**
 * Would calling this business `name` take a verified business's name at an address they share? A page can't be
 * made as "Zeta" beside the verified "Meta" and then renamed "Meta".
 *
 * @returns {Promise<'ok'|'taken'|'unchecked'>}
 */
async function verifiedNameTakenAtOwnLocations(businessUserId, name) {
  const own = await ownPremises(businessUserId);
  if (own.error) return 'unchecked';
  for (const { normalized, hash } of own.premises) {
    const others = await otherBusinessLocationsAt(normalized, hash, businessUserId);
    if (others.error) return 'unchecked';
    if (others.rows.length === 0) continue;
    const sameName = await sameNameBusinessesAmong(others.rows, name);
    if (sameName.error) return 'unchecked';
    if (sameName.verified.length > 0) return 'taken';
  }
  return 'ok';
}

/**
 * Pages Pantopus hasn't verified that carry this business's name at one of its addresses. A reviewer sees them
 * beside the business's document: approving it makes this business the one that keeps the name there.
 *
 * @returns {Promise<Array<{ business_user_id: string, name: string, username: string|null }>>} Empty on any error.
 */
async function unverifiedSameNamePages(businessUserId, name) {
  try {
    const own = await ownPremises(businessUserId);
    if (own.error) return [];
    const pages = new Map();
    for (const { normalized, hash } of own.premises) {
      const others = await otherBusinessLocationsAt(normalized, hash, businessUserId);
      if (others.error || others.rows.length === 0) continue;
      const sameName = await sameNameBusinessesAmong(others.rows, name);
      if (sameName.error) continue;
      for (const entry of sameName.unverified) {
        pages.set(entry.business_user_id, {
          business_user_id: entry.business_user_id, name: entry.name, username: entry.username || null,
        });
      }
    }
    return [...pages.values()];
  } catch (err) {
    logger.warn('Same-name page lookup failed', { businessUserId, error: err.message });
    return [];
  }
}

// ── Step 6: Compute Capabilities ─────────────────────────────

function computeCapabilities(locationType, verificationRank, statusOverrides) {
  const isPhysical = ['storefront', 'office', 'warehouse'].includes(locationType);
  const isCmraOrPo = statusOverrides.includes('CMRA_FLAG') || statusOverrides.includes('PO_BOX');

  // verificationRank is a numeric identity verification rank (0-3):
  //   0 = unverified, 1 = self_attested, 2 = document_verified, 3 = government_verified
  const rank = typeof verificationRank === 'number' ? verificationRank : 0;

  return {
    map_pin: isPhysical && !isCmraOrPo,
    show_in_nearby: isPhysical && !isCmraOrPo && rank >= 1,
    receive_mail: true,
    enable_payouts: false, // always false until KYC is verified externally
  };
}

// ── Step 7: Required Verification ────────────────────────────

function determineRequiredVerification(locationType, allReasons) {
  const hasMismatch = allReasons.includes('PLACE_TYPE_MISMATCH');

  const base = {
    storefront: ['MAIL_CODE'],
    office: ['DOMAIN', 'PHONE'],
    warehouse: ['DOMAIN', 'PHONE'],
    home_based_private: ['PHONE'],
    service_area_only: ['PHONE'],
    mailing_only: ['NONE'],
    unknown: ['DOCS'],
  };

  const verification = [...(base[locationType] || ['DOCS'])];

  // Escalate for mixed-use / place mismatch
  if (hasMismatch) {
    if (!verification.includes('VIDEO')) verification.push('VIDEO');
    if (!verification.includes('DOCS')) verification.push('DOCS');
  }

  return verification;
}

// ── Helper: Find or Create Canonical Address ─────────────────

async function findOrCreateCanonicalAddress(normalized, hash, coordinates, validationData) {
  try {
    // Look up existing
    const { data: existing, error: selectErr } = await supabaseAdmin
      .from('BusinessAddress')
      .select('id')
      .eq('address_hash', hash)
      .maybeSingle();

    if (selectErr) {
      logger.warn('BusinessAddress lookup failed', { error: selectErr.message });
      return null;
    }

    if (existing) return existing.id;

    // Insert new canonical address
    const record = {
      address_line1_norm: normalized.line1,
      address_line2_norm: normalized.line2 || '',
      city_norm: normalized.city,
      state: normalized.state,
      postal_code: normalized.zip,
      plus4: normalized.plus4 || '',
      country: 'US',
      address_hash: hash,
      geocode_lat: coordinates?.lat || null,
      geocode_lng: coordinates?.lng || null,
      is_multi_tenant: validationData.is_multi_tenant || false,
      is_cmra: validationData.is_cmra || false,
      is_po_box: validationData.is_po_box || false,
      validation_provider: validationData.provider || null,
      validation_granularity: validationData.granularity || null,
      // Geocode provenance
      geocode_provider: validationData.provider || 'mapbox',
      geocode_mode: 'verified',
      geocode_accuracy: validationData.granularity || 'address',
      geocode_place_id: validationData.place_id || null,
      geocode_source_flow: 'business_address_validation',
      geocode_created_at: new Date().toISOString(),
    };

    // Build PostGIS point if we have coordinates
    if (coordinates?.lat && coordinates?.lng) {
      record.location = `SRID=4326;POINT(${coordinates.lng} ${coordinates.lat})`;
    }

    const { data: inserted, error: insertErr } = await supabaseAdmin
      .from('BusinessAddress')
      .insert(record)
      .select('id')
      .single();

    if (insertErr) {
      // Handle race condition: another request may have inserted in the meantime
      if (insertErr.code === '23505') {
        const { data: retry } = await supabaseAdmin
          .from('BusinessAddress')
          .select('id')
          .eq('address_hash', hash)
          .maybeSingle();
        return retry?.id || null;
      }
      logger.warn('BusinessAddress insert failed', { error: insertErr.message });
      return null;
    }

    return inserted?.id || null;
  } catch (err) {
    logger.error('findOrCreateCanonicalAddress failed', { error: err.message });
    return null;
  }
}

// ── Helper: Log Decision to Audit Table ──────────────────────

async function logDecision(input, verdict) {
  try {
    await supabaseAdmin
      .from('BusinessAddressDecision')
      .insert({
        business_user_id: input.business_user_id || null,
        input_address: input.address || '',
        input_address2: input.address2 || '',
        input_city: input.city || '',
        input_state: input.state || '',
        input_zipcode: input.zipcode || '',
        input_place_id: input.place_id || null,
        input_location_intent: input.location_intent || null,
        decision_status: verdict.decision.status,
        decision_reasons: verdict.decision.reasons,
        business_location_type: verdict.decision.business_location_type,
        capabilities: verdict.decision.allowed_capabilities,
        required_verification: verdict.decision.required_verification,
        canonical_address_id: verdict.canonical_address_id || null,
        candidates: verdict.candidates,
      });
  } catch (err) {
    // Audit logging should never break the main flow
    logger.warn('BusinessAddressDecision audit insert failed', { error: err.message });
  }
}

// ── Orchestrator: Run Decision Pipeline ──────────────────────

async function validateBusinessAddress(input) {
  try {
    const { address, address2, city, state, zipcode, country, place_id, location_intent, business_user_id, business_name } = input;

    // ── Step 0: Normalize + Geocode ──
    const geocodeResult = await normalizeAndGeocode({ address, address2, city, state, zipcode, country });

    // Collect all reasons across steps
    const allReasons = [];

    // ── Step 1: Deliverability ──
    const deliverability = checkDeliverability(geocodeResult);
    allReasons.push(...deliverability.reasons);

    // One of which only the town was found goes on, with no point: every check below still has to pass.
    const roughly = deliverability.status === 'low_confidence';
    const point = roughly ? null : geocodeResult.coordinates;

    if (!deliverability.deliverable && !roughly) {
      const verdict = buildVerdict(
        null,
        geocodeResult.normalized,
        geocodeResult.coordinates,
        deliverability.status,
        'unknown',
        { map_pin: false, show_in_nearby: false, receive_mail: false, enable_payouts: false },
        ['NONE'],
        allReasons,
        [],
      );
      await logDecision(input, verdict);
      return verdict;
    }

    // ── Step 2: Missing Suite ──
    const suiteCheck = detectMissingSuite(input, geocodeResult);
    allReasons.push(...suiteCheck.reasons);

    if (suiteCheck.needs_suite) {
      // Still create canonical address for partial match
      const canonicalId = await findOrCreateCanonicalAddress(
        geocodeResult.normalized, geocodeResult.hash, geocodeResult.coordinates,
        { is_multi_tenant: true, is_cmra: false, is_po_box: false, provider: 'mapbox', granularity: geocodeResult.granularity },
      );

      const verdict = buildVerdict(
        canonicalId,
        geocodeResult.normalized,
        geocodeResult.coordinates,
        'need_suite',
        'unknown',
        { map_pin: false, show_in_nearby: false, receive_mail: true, enable_payouts: false },
        ['NONE'],
        allReasons,
        [],
      );
      await logDecision(input, verdict);
      return verdict;
    }

    // ── Step 3: CMRA / PO Box ──
    const cmraCheck = detectCMRA_POBox(input);
    allReasons.push(...cmraCheck.reasons);

    // ── Step 4: Location Type ──
    const typeResult = inferLocationType(input, cmraCheck);
    allReasons.push(...typeResult.reasons);

    // ── Step 5: Conflicts ──
    const conflictResult = await checkConflicts(geocodeResult.normalized, geocodeResult.hash, business_user_id, business_name);
    allReasons.push(...conflictResult.reasons);

    // ── Determine final status ──
    // Priority: cmra/po_box > conflict > mixed_use/place_mismatch > ok
    let finalStatus = 'ok';
    if (cmraCheck.status !== 'ok') {
      finalStatus = cmraCheck.status;
    } else if (conflictResult.status !== 'ok') {
      finalStatus = conflictResult.status;
    } else if (typeResult.status !== 'ok') {
      finalStatus = typeResult.status;
    } else if (roughly) {
      finalStatus = deliverability.status;
    }

    // ── Step 6: Capabilities ──
    // Fetch the business's actual identity verification rank (not location tier)
    let verificationRank = 0;
    if (business_user_id) {
      try {
        const { data: bizProfile } = await supabaseAdmin
          .from('BusinessProfile')
          .select('verification_status')
          .eq('business_user_id', business_user_id)
          .maybeSingle();
        const status = bizProfile?.verification_status || 'unverified';
        verificationRank = VERIFICATION_RANK[status] ?? 0;
      } catch (err) {
        logger.warn('Failed to fetch verification status for capabilities', { error: err.message, business_user_id });
      }
    }
    const capabilities = computeCapabilities(typeResult.location_type, verificationRank, allReasons);

    // ── Step 7: Required Verification ──
    const requiredVerification = determineRequiredVerification(typeResult.location_type, allReasons);

    // ── Upsert canonical address ──
    const canonicalId = await findOrCreateCanonicalAddress(
      geocodeResult.normalized, geocodeResult.hash, point,
      {
        is_multi_tenant: suiteCheck.needs_suite,
        is_cmra: cmraCheck.is_cmra,
        is_po_box: cmraCheck.is_po_box,
        provider: 'mapbox',
        granularity: geocodeResult.granularity,
      },
    );

    const verdict = {
      ...buildVerdict(
        canonicalId,
        geocodeResult.normalized,
        point,
        finalStatus,
        typeResult.location_type,
        capabilities,
        requiredVerification,
        allReasons,
        [],
      ),
      // Where the point came from and how near it is, as it is kept with the location.
      validation_provider: 'mapbox',
      geocode_accuracy: geocodeResult.granularity,
      // Good for its time zone, never for a pin.
      town_coordinates: point ? null : geocodeResult.coordinates,
    };

    await logDecision(input, verdict);
    return verdict;
  } catch (err) {
    logger.error('validateBusinessAddress pipeline failed', { error: err.message, stack: err.stack });

    return buildVerdict(
      null,
      { line1: input.address || '', line2: input.address2 || '', city: input.city || '', state: input.state || '', zip: input.zipcode || '', plus4: '' },
      null,
      'service_error',
      'unknown',
      { map_pin: false, show_in_nearby: false, receive_mail: false, enable_payouts: false },
      ['NONE'],
      ['SERVICE_ERROR'],
      [],
    );
  }
}

// ── Build Verdict Object ─────────────────────────────────────

function buildVerdict(canonicalAddressId, normalized, coordinates, status, locationType, capabilities, requiredVerification, reasons, candidates) {
  return {
    canonical_address_id: canonicalAddressId || null,
    normalized: {
      line1: normalized.line1 || '',
      line2: normalized.line2 || '',
      city: normalized.city || '',
      state: normalized.state || '',
      zip: normalized.zip || '',
      plus4: normalized.plus4 || '',
    },
    coordinates: coordinates || null,
    decision: {
      status,
      business_location_type: locationType,
      allowed_capabilities: capabilities,
      required_verification: requiredVerification,
      reasons,
    },
    candidates: candidates || [],
  };
}

// ── Exports ──────────────────────────────────────────────────

// ── Public view of a business ──────────────────────────────

// Columns a public reader selects for a business location; the last three drive the masking below.
const PUBLIC_LOCATION_COLUMNS = 'id, label, is_primary, address, address2, city, state, zipcode, country, location, '
  + 'timezone, phone, email, location_type, show_exact_location, display_location';

/**
 * What anyone outside the business may see of one location (raw row, geography not yet parsed). A
 * home-based business that keeps its address private (home_based_private without show_exact_location)
 * shows only its fuzzed point and no street address, and no point at all when the fuzzed one is missing. One that goes to
 * its customers, or a mailing address (HIDDEN_ADDRESS_TYPES), shows its city and no point.
 * Internal columns (address ids and hashes, verification, the masking fields) never leave the server.
 */
function toPublicBusinessLocation(loc) {
  if (!loc) return loc;
  const pub = {
    id: loc.id,
    label: loc.label,
    is_primary: loc.is_primary,
    address: loc.address,
    address2: loc.address2,
    city: loc.city,
    state: loc.state,
    zipcode: loc.zipcode,
    country: loc.country,
    location: loc.location ? parsePostGISPoint(loc.location) : null,
    timezone: loc.timezone,
    phone: loc.phone,
    email: loc.email,
  };
  if (HIDDEN_ADDRESS_TYPES.has(loc.location_type) && !loc.show_exact_location) {
    pub.address = null;
    pub.address2 = null;
    // Only a home-based business is drawn as a point nearby; there is nowhere to go for the others.
    pub.is_home_based = loc.location_type === INTENT_TO_TYPE.HOME_BASED_PRIVATE ? true : undefined;
    pub.location = pub.is_home_based && loc.display_location ? parsePostGISPoint(loc.display_location) : null;
  }
  return pub;
}

module.exports = {
  validateBusinessAddress,
  findOrCreateCanonicalAddress,
  PUBLIC_LOCATION_COLUMNS,
  toPublicBusinessLocation,
  // Exposed for unit testing
  normalizeAndGeocode,
  checkDeliverability,
  detectMissingSuite,
  detectCMRA_POBox,
  inferLocationType,
  checkConflicts,
  verifiedNameTakenAtOwnLocations,
  unverifiedSameNamePages,
  computeCapabilities,
  determineRequiredVerification,
};

/*
 * ── Test Cases ──────────────────────────────────────────────
 *
 * 1. "500 Broadway, New York, NY 10012" with no suite
 *    → status = 'need_suite', reasons includes 'MISSING_SECONDARY'
 *    (Broadway is not a multi-tenant keyword, but if Mapbox returns multiple
 *     sub-address features this would trigger. For keyword-based detection,
 *     use "500 Broadway Plaza" or similar.)
 *
 * 2. "6700 N Linder Ave, Skokie, IL 60077" (UPS Store address)
 *    → status = 'cmra_detected', reasons includes 'CMRA_FLAG'
 *    (Triggered when address line contains "UPS Store" or similar CMRA name.)
 *
 * 3. "PO Box 12345, Anytown, CA 90210"
 *    → status = 'po_box', reasons includes 'PO_BOX'
 *
 * 4. "123 Main St, Springfield, IL 62701" with intent = CUSTOMER_FACING
 *    → status = 'ok', business_location_type = 'storefront',
 *      capabilities.map_pin = true, required_verification includes 'MAIL_CODE'
 *
 * 5. "123 Main St, Springfield, IL 62701" where a verified business of the same name is already listed
 *    → status = 'conflict', reasons includes 'VERIFIED_SAME_NAME_BUSINESS'
 *    (another business there that isn't verified, or has a different name → status = 'ok')
 *
 * 6. Invalid/nonexistent address (e.g. "99999 Nonexistent Blvd, Nowhere, ZZ 00000")
 *    → status = 'undeliverable', reasons includes 'NO_GEOCODE_RESULTS'
 */
