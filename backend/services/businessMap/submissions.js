'use strict';

// Neighbor-submitted storefronts (`BusinessListingSubmission`, docs/product/business-catalog-v2 Step 6a):
//   - Mandatory server-side residential guard (Address Registry + Pantopus Home/HomeAddress address_hash).
//   - 100 m duplicate guard against existing catalog listings, Pantopus businesses, and open/approved submissions.
//   - Shapes approved `biz_sub_*` submissions into the exact row/place structures used by map.js, search.js,
//     listing.js, and businessClaim (`find.js`, `link.js`, `enrich.js`).

const crypto = require('node:crypto');
const logger = require('../../utils/logger');
const { encodeGeohash } = require('../../utils/geohash');
const { computeAddressHash } = require('../../utils/normalizeAddress');
const { escapeIlike } = require('../../utils/escapeIlike');
const { detectCMRA_POBox } = require('../../utils/poBoxDetect');
const { namesAgree, normalizeStreet, normalizePhone } = require('../../utils/businessTieRule');
const catalog = require('../businessCatalog');
const addressKey = require('../propertyRecords/addressKey');

// Lazy-load Supabase & Address Registry inside DB-hitting paths so offline catalog tools (`measure-map.cjs`)
// and worker threads can import pure shape helpers without requiring Supabase credentials.
const getSupabaseAdmin = () => require('../../config/supabaseAdmin');
const getAddressRegistry = () => require('../propertyRecords/registry');

const SUBMISSION_ID_RE = /^biz_sub_[a-z0-9]{1,32}$/;
const STATE_RE = /^[A-Z]{2}$/;
const ZIP_RE = /^[0-9]{5}$/;
const URL_RE = /^https?:\/\/[^\s/$.?#].[^\s]*$/i;

const CATEGORY_GROUPS = new Set([
  'food_drink', 'coffee', 'shops', 'groceries', 'home_services', 'health',
  'beauty', 'auto', 'fitness', 'pets', 'kids', 'professional', 'other',
]);

const GROUP_LABELS = {
  food_drink: 'Food & drink',
  coffee: 'Coffee',
  shops: 'Shop',
  groceries: 'Groceries',
  home_services: 'Home services',
  health: 'Health',
  beauty: 'Beauty',
  auto: 'Auto',
  fitness: 'Fitness',
  pets: 'Pets',
  kids: 'Kids',
  professional: 'Professional',
  other: 'Business',
};

const DUPLICATE_RADIUS_M = 100;
// All of a downtown block: some have over a thousand listings.
const DUPLICATE_READ_MOST = 6000;

// Where an approved listing comes from, as its card says it.
const SOURCE_LABEL = 'Suggested on Pantopus';

const SUBMISSION_COLUMNS = [
  'id', 'pantopus_id', 'submitter_user_id', 'name', 'category_group', 'category',
  'street', 'city', 'state', 'zipcode', 'address_hash', 'lat', 'lng', 'geohash6',
  'phone_e164', 'website', 'note', 'status', 'superseded_by_id',
  'created_at', 'reviewed_at', 'reviewed_by',
].join(', ');

function isSubmissionId(id) {
  return SUBMISSION_ID_RE.test(String(id || '').trim());
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2
    + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

function isUsCoord(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng)
    && ((lat > 17 && lat < 72 && lng > -180 && lng < -64)
      || (lat > -15 && lat < 21 && (lng > 144 || lng < -168)));
}

function domainOfWebsite(url) {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '') || null;
  } catch {
    return null;
  }
}

/** Shape a `BusinessListingSubmission` row into the compact snapshot object cached by `exclusions.js`. */
function shapeSubmission(row) {
  const lat = Number(row.lat);
  const lng = Number(row.lng);
  const geohash6 = row.geohash6 || encodeGeohash(lat, lng, 6);
  return {
    id: row.id,
    pantopus_id: row.pantopus_id,
    name: row.name,
    category_group: row.category_group,
    category: row.category || GROUP_LABELS[row.category_group] || 'Business',
    street: row.street,
    city: row.city,
    state: row.state,
    zipcode: row.zipcode,
    lat,
    lng,
    geohash6,
    geohash5: geohash6.slice(0, 5),
    phone_e164: row.phone_e164 || null,
    website: row.website || null,
    created_at: row.created_at || null,
    reviewed_at: row.reviewed_at || null,
  };
}

/** Convert a shaped submission into the SQLite-row-compatible object consumed by `map.js` / `search.js`. */
function submissionToRow(sub) {
  return {
    pantopus_id: sub.pantopus_id,
    name: sub.name,
    brand: null,
    category: sub.category || GROUP_LABELS[sub.category_group] || 'Business',
    categories_json: null,
    street: sub.street,
    city: sub.city,
    state: sub.state,
    zipcode: sub.zipcode,
    lat: sub.lat,
    lng: sub.lng,
    geohash6: sub.geohash6,
    hours_json: null,
    confidence: 0.9,
    phone_e164: sub.phone_e164 || null,
    phone_is_registry: 0,
    website: sub.website || null,
    website_domain: domainOfWebsite(sub.website),
    is_home_like: 0,
    has_place_listing: 1,
    is_individual: 0,
    open_status: 'open',
    category_group: sub.category_group,
    address_status: 'verified',
    source_date: (sub.reviewed_at || sub.created_at) ? String(sub.reviewed_at || sub.created_at).slice(0, 10) : null,
  };
}

/** Convert a shaped submission into the `catalog.byId()` place shape used by `businessClaim` (`find`, `link`, `enrich`). */
function submissionToCatalogPlace(sub) {
  return {
    pantopus_id: sub.pantopus_id,
    source: 'neighbor_submission',
    source_label: SOURCE_LABEL,
    name: sub.name,
    brand: null,
    category: sub.category || GROUP_LABELS[sub.category_group] || 'Business',
    categories: sub.category ? [sub.category] : [],
    street: sub.street,
    city: sub.city,
    state: sub.state,
    zipcode: sub.zipcode,
    lat: sub.lat,
    lng: sub.lng,
    phone_e164: sub.phone_e164 || null,
    phone_is_registry: false,
    website: sub.website || null,
    website_domain: domainOfWebsite(sub.website),
    socials: {},
    hours: null,
    open_status: 'open',
    confidence: 0.9,
    source_date: (sub.reviewed_at || sub.created_at) ? String(sub.reviewed_at || sub.created_at).slice(0, 10) : null,
    home_like: false,
    has_place_listing: true,
    on_map: true,
    is_individual: false,
    registry: null,
  };
}

/** Look up an approved `biz_sub_*` submission by pantopus_id (direct DB read for claim/enrichment/card fallback). */
async function getApprovedSubmission(pantopusId) {
  const clean = String(pantopusId || '').trim().replace(/^cat:/, '');
  if (!isSubmissionId(clean)) return null;
  const supabaseAdmin = getSupabaseAdmin();
  const { data, error } = await supabaseAdmin
    .from('BusinessListingSubmission')
    .select(SUBMISSION_COLUMNS)
    .eq('pantopus_id', clean)
    .eq('status', 'approved')
    .maybeSingle();
  if (error) {
    if (error.code === '42P01' || /BusinessListingSubmission/i.test(String(error.message || ''))) return null;
    throw error;
  }
  return data ? shapeSubmission(data) : null;
}

const STREET_PARTS = ['number', 'pre', 'name', 'suffix', 'post'];

/** Where an address may have its number last ("Calle Luna 123"), or a road's kilometer ("Carr. 2 Km 14.7"). */
const inPuertoRico = (state, zip) => state === 'PR' || /^00[679]/.test(zip || '');

/**
 * Whether somebody on Pantopus lives at this street address: however the line is written, with or without a ZIP, and
 * with a unit added to a house's own address. A home in a unit doesn't count against the shop on the ground floor.
 * @param {{street: string, city: string, state: string, zipcode?: string|null}} place
 * @param {object|null} [record]  the address registry's record for it, when there is one
 */
async function isPantopusHome({ street, city, state, zipcode }, record = null) {
  const zip = zipcode || record?.address?.zip || null;
  if (zip && await isPantopusHomeAddress(computeAddressHash(street, '', city, state, zip, 'US'))) return true;
  const asked = addressKey.parse(street, '', { state, zip });
  if (!asked) return false;
  const number = escapeIlike(asked.number.replace(/^KM/, ''));
  const homes = getSupabaseAdmin().from('Home').select('address, address2').ilike('address', inPuertoRico(state, zip) ? `%${number}%` : `${number} %`);
  const { data, error } = await (zip ? homes.like('zipcode', `${zip}%`) : homes.ilike('city', escapeIlike(city))).limit(500);
  if (error) throw error;
  const written = [asked, record?.address].filter(Boolean);
  return (data || []).some((home) => {
    const lives = addressKey.parse(home.address, home.address2 || '', { state, zip });
    if (!lives || (lives.unit && lives.unit !== asked.unit)) return false;
    return written.some((key) => STREET_PARTS.every((part) => (key[part] || '') === (lives[part] || '')));
  });
}

/** Check whether `addressHash` matches an existing Pantopus Home or residential-only HomeAddress. */
async function isPantopusHomeAddress(addressHash) {
  const supabaseAdmin = getSupabaseAdmin();
  const [homeRes, addrRes] = await Promise.all([
    supabaseAdmin.from('Home').select('id').eq('address_hash', addressHash).limit(1),
    supabaseAdmin.from('HomeAddress').select('id, place_type, building_type').eq('address_hash', addressHash).limit(1),
  ]);
  if (homeRes.error) throw homeRes.error;
  if ((homeRes.data || []).length > 0) return true;
  if (!addrRes.error && (addrRes.data || []).length > 0) {
    const row = addrRes.data[0];
    const pt = String(row.place_type || '').toLowerCase();
    const bt = String(row.building_type || '').toLowerCase();
    if (bt === 'single_family' || bt === 'residential' || pt === 'residential' || pt === 'single_family') {
      return true;
    }
  }
  return false;
}

/** Check for an existing duplicate business within 100 m with an agreeing name. */
async function findDuplicateNearby({ name, lat, lng, addressHash, except = null }) {
  // 1. Check catalog SQLite (~150 m bounding box around the point)
  const dLat = 0.0014;
  const dLng = 0.0014 / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const map = catalog.mapHandle();
  if (map) {
    const view = catalog.viewOf({ south: lat - dLat, north: lat + dLat, west: lng - dLng, east: lng + dLng });
    if (view) {
      const { rows } = catalog.rowsInView(map.handle, view, { most: DUPLICATE_READ_MOST });
      for (const { row } of rows) {
        if (row.open_status === 'closed' || row.pantopus_id === except) continue;
        if (!Number.isFinite(row.lat) || !Number.isFinite(row.lng)) continue;
        if (haversineMeters(lat, lng, row.lat, row.lng) <= DUPLICATE_RADIUS_M && namesAgree(name, row.name)) {
          return row.pantopus_id;
        }
      }
    }
  }

  // 2. Check open/approved neighbor submissions at the same address_hash or nearby geohash5
  const supabaseAdmin = getSupabaseAdmin();
  const gh5 = encodeGeohash(lat, lng, 5);
  const { data: subs, error: subErr } = await supabaseAdmin
    .from('BusinessListingSubmission')
    .select('pantopus_id, name, lat, lng, address_hash')
    .in('status', ['open', 'approved'])
    .or(`address_hash.eq.${addressHash},geohash6.like.${gh5}%`)
    .limit(100);
  if (subErr) throw subErr;
  for (const s of subs || []) {
    if (haversineMeters(lat, lng, Number(s.lat), Number(s.lng)) <= DUPLICATE_RADIUS_M && namesAgree(name, s.name)) {
      return s.pantopus_id;
    }
  }

  // 3. Check active Pantopus BusinessLocation rows at the same address_hash
  const { data: locs, error: locErr } = await supabaseAdmin
    .from('BusinessLocation')
    .select('business_user_id, label')
    .eq('address_hash', addressHash)
    .eq('is_active', true)
    .limit(20);
  if (!locErr && (locs || []).length > 0) {
    const bizIds = [...new Set(locs.map((l) => l.business_user_id).filter(Boolean))];
    if (bizIds.length > 0) {
      const { data: users } = await supabaseAdmin.from('User').select('id, name').in('id', bizIds);
      for (const u of users || []) {
        if (namesAgree(name, u.name)) return u.id;
      }
    }
  }
  return null;
}

/**
 * Validate a neighbor's missing-business submission, enforce residential & duplicate guards, and persist it.
 * Returns `{ status, body }`.
 */
async function createSubmission({ userId, body }) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { status: 400, body: { error: 'Invalid submission payload.', code: 'invalid_submission' } };
  }

  const name = String(body.name || '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 160) {
    return { status: 400, body: { error: 'Enter the business name (2–160 characters).', code: 'invalid_name' } };
  }

  const categoryGroup = String(body.category_group || '').trim().toLowerCase();
  if (!CATEGORY_GROUPS.has(categoryGroup)) {
    return { status: 400, body: { error: 'Choose a business category.', code: 'invalid_category_group' } };
  }

  const category = body.category == null || String(body.category).trim() === ''
    ? null
    : String(body.category).trim().slice(0, 80);

  const street = String(body.street || '').trim().replace(/\s+/g, ' ');
  const city = String(body.city || '').trim().replace(/\s+/g, ' ');
  const state = String(body.state || '').trim().toUpperCase();
  const zipcode = String(body.zipcode || '').trim();

  if (street.length < 3 || street.length > 200) {
    return { status: 400, body: { error: 'Enter a valid street address.', code: 'invalid_street_address' } };
  }
  if (city.length < 2 || city.length > 120) {
    return { status: 400, body: { error: 'Enter the city.', code: 'invalid_city' } };
  }
  if (!STATE_RE.test(state)) {
    return { status: 400, body: { error: 'Enter a 2-letter US state code (e.g. WA).', code: 'invalid_state' } };
  }
  if (!ZIP_RE.test(zipcode)) {
    return { status: 400, body: { error: 'Enter a 5-digit ZIP code.', code: 'invalid_zipcode' } };
  }

  // Reject PO boxes, CMRAs, and addresses without a house number
  const poCheck = detectCMRA_POBox({ address: street });
  const numbered = normalizeStreet(street, zipcode)
    || (inPuertoRico(state, zipcode) && ['street', 'kilometer'].includes(addressKey.parse(street, '', { state, zip: zipcode })?.form));
  if (poCheck.is_po_box || poCheck.is_cmra || !numbered) {
    return {
      status: 422,
      body: {
        error: 'Enter a physical storefront street address with a building number (no PO boxes or mail drops).',
        code: 'invalid_street_address',
      },
    };
  }

  let phoneE164 = null;
  if (body.phone !== undefined && body.phone !== null && String(body.phone).trim() !== '') {
    phoneE164 = normalizePhone(String(body.phone));
    if (!phoneE164) {
      return { status: 400, body: { error: 'Enter a valid 10-digit US phone number.', code: 'invalid_phone' } };
    }
  }

  let website = null;
  if (body.website !== undefined && body.website !== null && String(body.website).trim() !== '') {
    let rawUrl = String(body.website).trim();
    if (!/^https?:\/\//i.test(rawUrl)) rawUrl = `https://${rawUrl}`;
    if (rawUrl.length > 500 || !URL_RE.test(rawUrl)) {
      return { status: 400, body: { error: 'Enter a valid website URL.', code: 'invalid_website' } };
    }
    website = rawUrl;
  }

  const note = body.note == null || String(body.note).trim() === ''
    ? null
    : String(body.note).trim().slice(0, 500);

  // Mandatory Residential Guard #1: Address Registry lookup
  const addressRegistry = getAddressRegistry();
  let geo = null;
  try {
    geo = await addressRegistry.lookupQuickly(
      { line1: street, city, state, zip: zipcode },
      { serves: () => true },
    );
  } catch (err) {
    logger.warn('business_submission.registry_lookup_failed', { error: err.message });
  }

  if (geo && geo.record && geo.record.use === 'r') {
    return {
      status: 422,
      body: {
        error: 'This looks like a residential home address. Only public commercial storefronts can be suggested.',
        code: 'residential_address',
      },
    };
  }

  // Mandatory Residential Guard #2: somebody's home on Pantopus
  const addressHash = computeAddressHash(street, '', city, state, zipcode, 'US');
  const isHome = await isPantopusHome({ street, city, state, zipcode }, geo?.record);
  if (isHome) {
    return {
      status: 422,
      body: {
        error: 'This looks like a residential home address. Only public commercial storefronts can be suggested.',
        code: 'residential_address',
      },
    };
  }

  // Resolve verified coordinates from Address Registry (falling back to caller-supplied US coords only if registry lacks coverage)
  let lat = null;
  let lng = null;
  if (geo && (geo.match === 'exact' || geo.match === 'building_only') && Array.isArray(geo.record?.point)) {
    const pLng = Number(geo.record.point[0]);
    const pLat = Number(geo.record.point[1]);
    if (isUsCoord(pLat, pLng)) {
      lat = pLat;
      lng = pLng;
    }
  }
  if ((lat == null || lng == null) && body.lat != null && body.lng != null) {
    const cLat = Number(body.lat);
    const cLng = Number(body.lng);
    if (isUsCoord(cLat, cLng)) {
      lat = cLat;
      lng = cLng;
    }
  }
  if (lat == null || lng == null) {
    return {
      status: 422,
      body: {
        error: 'We couldn\u2019t find that street address on the map. Check the street number, city, state, and ZIP code.',
        code: 'address_not_found',
      },
    };
  }

  // 100 m duplicate guard
  const existingId = await findDuplicateNearby({ name, lat, lng, addressHash });
  if (existingId) {
    return {
      status: 409,
      body: {
        error: 'This business already looks like it\u2019s listed on Pantopus.',
        code: 'already_listed',
        existing_id: existingId,
      },
    };
  }

  const supabaseAdmin = getSupabaseAdmin();
  const pantopusId = `biz_sub_${crypto.randomBytes(8).toString('hex')}`;
  const geohash6 = encodeGeohash(lat, lng, 6);
  const { data: created, error } = await supabaseAdmin
    .from('BusinessListingSubmission')
    .insert({
      pantopus_id: pantopusId,
      submitter_user_id: userId,
      name,
      category_group: categoryGroup,
      category,
      street,
      city,
      state,
      zipcode,
      address_hash: addressHash,
      lat,
      lng,
      geohash6,
      phone_e164: phoneE164,
      website,
      note,
      status: 'open',
    })
    .select('id, pantopus_id, status, created_at')
    .single();
  if (error) throw error;

  return { status: 201, body: { submission: created } };
}

module.exports = {
  SUBMISSION_ID_RE,
  CATEGORY_GROUPS,
  GROUP_LABELS,
  SOURCE_LABEL,
  SUBMISSION_COLUMNS,
  isSubmissionId,
  shapeSubmission,
  submissionToRow,
  submissionToCatalogPlace,
  getApprovedSubmission,
  isPantopusHome,
  findDuplicateNearby,
  createSubmission,
};
