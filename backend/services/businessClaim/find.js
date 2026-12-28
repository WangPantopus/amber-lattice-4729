'use strict';

// "Find your business" (contract §5.1): one list from the public records, the national catalog and the map's venues,
// merged by the tie rule. At most 8 results. Nothing private leaves here: registry phones are masked, private_people
// is never read, and a home-like record or PO box never shows a street.

const supabaseAdmin = require('../../config/supabaseAdmin');
const directDb = require('../../config/directDb');
const logger = require('../../utils/logger');
const { tie, namesAgree, foldName, normalizePhone, normalizeStreet } = require('../../utils/businessTieRule');
const sources = require('./sources');
const { availableProofs, maskPhone, displayPhone, domainOf, isoDay, categoryOfRecord } = require('./proofs');
const { chainDomainsOf } = require('./link');
const { rememberVenuePoint } = require('./osmHours');
const { PUBLIC_LOCATION_COLUMNS, toPublicBusinessLocation } = require('../businessAddressService');

const MAX_RESULTS = 8;
const MAP_DEADLINE_MS = 400;
// OSM venues carry no phone or ZIP, so a map place ties to a listing by name within this distance instead.
const MAP_SAME_PLACE_M = 100;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the search box holds: a phone, a business number (licence, UBI, EIN, NPI, USDOT) or a name. */
function readQuery(raw) {
  const text = String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 100);
  const compact = text.replace(/[\s().+-]/g, '');
  const phone = /^\+?[\d\s().-]{10,18}$/.test(text) ? normalizePhone(text) : null;
  const number = /^[A-Za-z0-9]{4,20}$/.test(compact) && (compact.match(/\d/g) || []).length >= 3
    && !/\s[A-Za-z]{3,}/.test(text) ? compact.toUpperCase() : null;
  const digitsOnly = Boolean(number) && /^\d+$/.test(number);
  return { text, phone, number, isName: text.length >= 2 && !phone && !digitsOnly };
}

/**
 * The record searches a query needs (run together, merged by id). The records module reads a typed `q` itself (a name,
 * a phone, or a licence/UBI/EIN/NPI/USDOT number); a phone or licence given on its own is an exact search.
 */
function recordSearches(query, { state, city, phone, licence }) {
  const searches = [];
  // serverFields: the records module adds each candidate's phone and street for the tie rule (stripped before answering).
  const base = { state: state || undefined, city: city || undefined, limit: MAX_RESULTS, serverFields: true };
  const tel = normalizePhone(phone);
  if (tel) searches.push({ search: { ...base, phone: tel }, exact: true });
  if (licence) searches.push({ search: { ...base, licence: String(licence).trim().toUpperCase() }, exact: true });
  if (query.isName || query.number || query.phone) {
    searches.push({ search: { ...base, q: query.text }, exact: Boolean(query.phone && !query.isName) });
  }
  return searches;
}

/** Did this record come up by its number (the query names its licence, UBI, EIN, NPI or USDOT)? */
function matchesNumber(candidate, number) {
  if (!number) return false;
  const digits = number.replace(/\D/g, '');
  const values = [candidate.licence, ...Object.values(candidate.identifiers_public || {})]
    .filter(Boolean).map((v) => String(v).replace(/[\s-]/g, '').toUpperCase());
  return values.includes(number) || (digits.length >= 5 && values.includes(digits));
}

/**
 * The tie rule needs a record's phone and street, which the safe candidate never carries. The records module adds them
 * as `_server` when asked (serverFields); for a candidate without them, or without a category, read the server record
 * (getRecord, a direct Postgres read). Kept server-side only.
 */
async function attachTieFields(candidates) {
  const missing = candidates.filter((c) => !c._server || (!c.category && !c._server.category)).slice(0, 16);
  const full = await Promise.all(missing.map((c) => sources.call('records', 'getRecord', [c.id], null)));
  missing.forEach((c, i) => {
    const record = full[i].value;
    if (record) {
      c._server = c._server || {
        phone_e164: record.phone_e164 || null,
        address: record.address || null,
        zipcode: record.zipcode || null,
        source_id: record.source_id || null,
        identifiers: record.identifiers || {},
      };
      c._category = categoryOfRecord(record);
    }
  });
}

function withDeadline(promise, ms) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((resolve) => { timer = setTimeout(() => resolve({ timedOut: true }), ms); }),
  ]);
}

const year = (value) => {
  if (value == null) return null;
  if (typeof value === 'number') return value;
  const match = String(isoDay(value) || '').match(/^(\d{4})/);
  return match ? Number(match[1]) : null;
};
const day = isoDay;

// ─── One entry per source row, in one shape ────────────────────────────────

function fromRecord(c, exact) {
  const server = c._server || {};
  const identifiers = { ...(c.identifiers_public || {}), ...(server.identifiers || {}) };
  return {
    candidate_id: `rec:${c.id}`,
    source: 'public_record',
    source_label: c.source_label || 'Public record',
    kind: c.kind,
    name: c.name,
    category: c.category || c._server?.category || c._category || null,
    street: c.is_home_like || c.is_individual ? null : (c.street || null),
    city: c.city || null,
    state: c.state || null,
    zipcode: c.zipcode || null,
    distance_m: null,
    licence: c.licence || identifiers.licence || null,
    status: c.status || null,
    since: year(c.since),
    phone_hint: c.phone_hint || maskPhone(server.phone_e164) || null,
    has_phone: Boolean(c.has_phone || server.phone_e164),
    has_registry_phone: Boolean(c.has_phone || server.phone_e164),
    public_phone: null,
    website_domain: c.website_domain || null,
    website: null,
    checked_on: day(c.checked_on),
    claimed_by: c.claimed ? (c.claimed_business_user_id || 'someone') : null,
    home_like: Boolean(c.is_home_like || c.is_individual),
    reg_source: c.source || null,
    reg_source_id: server.source_id || null,
    reg_identifiers: identifiers,
    exact,
    tie: { name: c.name, phone_e164: server.phone_e164 || null, street: server.address || c.street || null,
      zipcode: server.zipcode || c.zipcode, city: c.city, state: c.state },
  };
}

function fromCatalog(p, exact) {
  const reg = p.registry || null;
  const hasListing = p.has_place_listing !== false;
  const isRegistry = Boolean(reg);
  const regPhone = reg?.phone_e164 || null;
  const publicPhone = p.phone_e164 || null;
  return {
    candidate_id: `cat:${p.pantopus_id}`,
    source: isRegistry ? 'public_record' : 'catalog',
    source_label: isRegistry ? (reg.source_label || 'Public record') : (p.source_label || 'Business listing'),
    kind: isRegistry ? reg.kind : 'place',
    name: p.name,
    category: p.category || null,
    street: p.home_like || p.is_individual ? null : (p.street || null),
    city: p.city || null,
    state: p.state || null,
    zipcode: p.zipcode || null,
    distance_m: Number.isFinite(p.distance_m) ? Math.round(p.distance_m) : null,
    licence: reg?.licence || null,
    status: reg?.status || null,
    since: year(reg?.since),
    phone_hint: maskPhone(regPhone) || null,
    has_phone: isRegistry ? Boolean(regPhone || publicPhone) : Boolean(publicPhone),
    has_registry_phone: Boolean(regPhone),
    public_phone: publicPhone,
    website_domain: p.website_domain || domainOf(p.website),
    website: p.website || null,
    brand: p.brand || null,
    checked_on: day(p.source_date),
    claimed_by: null,
    home_like: Boolean(p.home_like || p.is_individual),
    has_place_listing: hasListing,
    headquarters: p.headquarters === true,
    reg_source: reg?.source || null,
    reg_source_id: reg?.source_id || null,
    reg_identifiers: reg?.identifiers || null,
    lat: p.lat,
    lng: p.lng,
    ids: { pantopus_id: p.pantopus_id, overture_id: p.ids?.overture_id || null, fsq_id: p.ids?.fsq_id || null },
    exact,
    tie: {
      name: p.name,
      phone_e164: publicPhone || regPhone || null,
      street: p.home_like || p.is_individual ? null : p.street,
      zipcode: p.zipcode,
      city: p.city,
      state: p.state,
    },
  };
}

function fromVenue(v) {
  return {
    candidate_id: v.place_id,
    source: 'map_place',
    source_label: 'Map place',
    kind: 'place',
    name: v.name,
    category: v.category || null,
    street: v.address && /^\d/.test(v.address) ? v.address : null,
    city: null,
    state: null,
    zipcode: null,
    distance_m: Number.isFinite(v.distance_m) ? v.distance_m : null,
    licence: null,
    status: null,
    since: null,
    phone_hint: null,
    has_phone: false,
    public_phone: null,
    website_domain: null,
    website: null,
    checked_on: null,
    claimed_by: null,
    home_like: false,
    lat: v.center?.lat,
    lng: v.center?.lng,
    exact: false,
    tie: { name: v.name },
  };
}

function metersBetween(a, b) {
  if (![a.lat, a.lng, b.lat, b.lng].every(Number.isFinite)) return Infinity;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const cleanId = (v) => String(v || '').replace(/[\s-]/g, '').toUpperCase();

function idKeysOf(entry) {
  const exact = new Set();
  const shared = new Set();
  const ids = entry.reg_identifiers || {};
  const scope = entry.reg_source || entry.state || '';
  if (entry.reg_source && entry.reg_source_id) {
    exact.add(`src:${entry.reg_source}:${cleanId(entry.reg_source_id)}`);
  }
  if (ids.npi) exact.add(`npi:${cleanId(ids.npi)}`);
  if (ids.usdot) exact.add(`usdot:${cleanId(ids.usdot)}`);
  if (ids.licence || entry.licence) {
    const lic = cleanId(ids.licence || entry.licence);
    if (lic && scope) exact.add(`lic:${scope}:${lic}`);
  }
  if (ids.state_entity_id && scope) {
    exact.add(`ent:${scope}:${cleanId(ids.state_entity_id)}`);
  }
  if (ids.ein) shared.add(`ein:${cleanId(ids.ein)}`);
  if (ids.ubi) shared.add(`ubi:${cleanId(ids.ubi)}`);
  return { exact, shared };
}

/** The tie rule, with the map's stand-in: a map place and a listing tie by name within 100 m. */
/** An entry's tie keys, worked out once: its phone, its street key, its folded name, and its official ids. */
function keysOf(entry) {
  if (!entry.keys) {
    entry.keys = {
      phone: normalizePhone(entry.tie.phone_e164),
      street: normalizeStreet(entry.tie.street, entry.tie.zipcode),
      folded: foldName(entry.name),
      ids: idKeysOf(entry),
    };
  }
  return entry.keys;
}

function tieOf(a, b) {
  if (a.source === 'map_place' || b.source === 'map_place') {
    if (a.source === 'map_place' && b.source === 'map_place') return 'none';
    return metersBetween(a, b) <= MAP_SAME_PLACE_M && namesAgree(a.name, b.name) ? 'tied' : 'none';
  }
  // Exact shared official numbers tie at once (so a Postgres public record and its copy in catalog.sqlite never split).
  const ka = keysOf(a);
  const kb = keysOf(b);
  for (const key of ka.ids.exact) if (kb.ids.exact.has(key)) return 'tied';
  for (const key of ka.ids.shared) if (kb.ids.shared.has(key) && namesAgree(a.name, b.name)) return 'tied';
  // The tie rule answers 'tied' or 'offer' only when the phone, the street key or the folded name is the same; the
  // rest is 'none' without asking it (a search's 20 entries make 200 pairs).
  const maybe = (ka.phone && ka.phone === kb.phone) || (ka.street && ka.street === kb.street)
    || (ka.folded && ka.folded === kb.folded);
  return maybe ? tie(a.tie, b.tie) : 'none';
}

// ─── Ranking: exact numbers first, then nearby → city → state → US ─────────

/** Does the name hold every typed word, as a word of its own? */
function holdsWords(entry, query) {
  const name = ` ${foldName(entry.name)} `;
  return foldName(query.text).split(' ').every((word) => name.includes(` ${word} `));
}

/** `known`: what is around here only begins like what was typed ("Metal Coat Tile" for "meta"), so the company itself leads. */
function rankOf(entry, { query, city, state, known = false }) {
  let place = 3;
  if (known && entry.headquarters) place = -1;
  else if (entry.distance_m != null && entry.distance_m <= 25000) place = 0;
  else if (city && entry.city && entry.city.toLowerCase() === String(city).toLowerCase()) place = 1;
  else if (state && entry.state && entry.state.toUpperCase() === String(state).toUpperCase()) place = 2;
  const folded = foldName(query.text);
  const name = foldName(entry.name);
  // A known company's headquarters, then the very name, one that starts with it as a word, one that only begins that way.
  const nameScore = !query.isName ? 1 : entry.headquarters ? -1 : name === folded ? 0 : name.startsWith(`${folded} `) ? 1 : name.startsWith(folded) ? 2 : 3;
  return [entry.exact ? 0 : 1, place, nameScore, entry.distance_m ?? Infinity];
}

function compareRanks(a, b) {
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

// Of a tied group, a live Postgres record leads (nightly bond/insurance), then a catalog registry record, then a
// business listing, then a map place.
function leadOrder(m) {
  if (m.candidate_id.startsWith('rec:')) return 0;
  if (m.source === 'public_record') return 1;
  if (m.source === 'catalog') return 2;
  return 3;
}

function groupEntries(entries) {
  const groups = [];
  for (const entry of entries) {
    let placed = false;
    for (const group of groups) {
      const verdicts = group.members.map((member) => tieOf(member, entry));
      if (verdicts.includes('tied')) {
        group.members.push(entry);
        placed = true;
        break;
      }
    }
    if (placed) continue;
    const offeredTo = groups.find((group) => group.members.some((member) => tieOf(member, entry) === 'offer'));
    if (offeredTo) {
      const samePhone = offeredTo.members.some((m) => keysOf(m).phone && keysOf(m).phone === keysOf(entry).phone);
      offeredTo.maybe.push({ entry, reason: samePhone ? 'same_phone' : 'same_name' });
      continue;
    }
    groups.push({ members: [entry], maybe: [] });
  }
  return groups;
}

// ─── Already claimed ───────────────────────────────────────────────────────

const LINKED_SQL = `SELECT business_user_id,
  attributes->'catalog_ids'->>'pantopus_id' AS pantopus_id, attributes->'catalog_ids'->>'osm_ref' AS osm_ref
  FROM public."BusinessProfile" JOIN public."User" ON "User".id = business_user_id AND account_type = 'business'
  WHERE attributes ? 'claim'
    AND (attributes->'catalog_ids'->>'pantopus_id' = ANY($1::text[]) OR attributes->'catalog_ids'->>'osm_ref' = ANY($2::text[]))`;

/**
 * Catalog and map ids some business still on Pantopus already proved, as Map(id → business id). With DIRECT_DB_READS on, one direct
 * Postgres read (a few ms; the Data API costs 60-80 ms a call in production), else the Data API.
 */
async function linkedPlaces(entries) {
  const pantopusIds = entries.map((e) => e.ids?.pantopus_id).filter(Boolean);
  // attributes.catalog_ids.osm_ref holds the OSM ref ('node/123'); the candidate id is 'osm:node/123'.
  const osmRefs = entries.filter((e) => e.source === 'map_place').map((e) => e.candidate_id.slice(4));
  const linked = new Map();
  if (!pantopusIds.length && !osmRefs.length) return linked;
  const keep = (rows) => {
    for (const row of rows || []) {
      if (row.pantopus_id && pantopusIds.includes(row.pantopus_id)) linked.set(`cat:${row.pantopus_id}`, row.business_user_id);
      if (row.osm_ref && osmRefs.includes(row.osm_ref)) linked.set(`osm:${row.osm_ref}`, row.business_user_id);
    }
    return linked;
  };
  if (directDb.mode() === 'on') {
    try {
      return keep(await directDb.read('business_claim_linked_places', LINKED_SQL, [pantopusIds, osmRefs]));
    } catch (error) {
      directDb.fellBack('business_claim_linked_places', error);
    }
  }
  const ask = async (path, ids, key) => {
    if (!ids.length) return [];
    const { data, error } = await supabaseAdmin.from('BusinessProfile')
      .select('business_user_id, attributes, account:business_user_id!inner(account_type)')
      .eq('account.account_type', 'business')
      .in(path, ids)
      .not('attributes->claim', 'is', null);
    if (error) throw error;
    return (data || []).map((row) => ({ business_user_id: row.business_user_id, [key]: row.attributes?.catalog_ids?.[key] }));
  };
  const [cat, osm] = await Promise.all([
    ask('attributes->catalog_ids->>pantopus_id', pantopusIds, 'pantopus_id'),
    ask('attributes->catalog_ids->>osm_ref', osmRefs, 'osm_ref'),
  ]);
  return keep([...cat, ...osm]);
}

// ─── The answer ────────────────────────────────────────────────────────────

function resultOf(group, businessId, chainDomains) {
  const members = [...group.members].sort((a, b) => leadOrder(a) - leadOrder(b));
  const lead = members[0];
  const homeLike = members.some((m) => m.home_like);
  // Claimed by a home-based business that keeps its address private: nobody else is shown where it is.
  const keptPrivate = members.some((m) => m.address_private && m.claimed_by !== businessId);
  const listingPhone = members.find((m) => m.public_phone)?.public_phone || null;
  const maskedHint = lead.phone_hint || members.find((m) => m.phone_hint)?.phone_hint || null;
  let phoneDisplay = null;
  let phoneMasked = false;
  if (lead.source === 'public_record' && lead.phone_hint) {
    phoneDisplay = lead.phone_hint;
    phoneMasked = true;
  } else if (listingPhone) {
    phoneDisplay = displayPhone(listingPhone);
  } else if (maskedHint) {
    phoneDisplay = maskedHint;
    phoneMasked = true;
  }
  const claimedBy = members.map((m) => m.claimed_by).filter(Boolean);
  const pick = (key) => members.map((m) => m[key]).find((value) => value != null && value !== '') ?? null;
  const also = [];
  for (const m of members.slice(1)) {
    // A catalog copy of the same Postgres public record needs no duplicate agency badge; if it also carries a place
    // listing, keep the "Business listing" badge so the client still has its catalog id for domain/postcard proofs.
    if (lead.candidate_id.startsWith('rec:') && m.candidate_id.startsWith('cat:')
      && m.reg_source && m.reg_source === lead.reg_source) {
      if (m.has_place_listing) also.push({ candidate_id: m.candidate_id, source_label: 'Business listing' });
      continue;
    }
    also.push({ candidate_id: m.candidate_id, source_label: m.source_label });
  }
  return {
    candidate_id: lead.candidate_id,
    source: lead.source,
    source_label: lead.source_label,
    kind: lead.kind,
    name: lead.name,
    category: pick('category'),
    street: homeLike || keptPrivate ? null : pick('street'),
    city: pick('city'),
    state: pick('state'),
    zipcode: pick('zipcode'),
    distance_m: keptPrivate ? null : pick('distance_m'),
    licence: pick('licence'),
    status: pick('status'),
    since: pick('since'),
    phone_display: phoneDisplay,
    phone_masked: phoneMasked,
    website_domain: pick('website_domain'),
    checked_on: pick('checked_on'),
    already_claimed: claimedBy.length > 0,
    claimed_by_this_business: Boolean(businessId) && claimedBy.includes(businessId),
    also,
    maybe_also: group.maybe.map(({ entry, reason }) => ({
      candidate_id: entry.candidate_id, name: entry.name, source_label: entry.source_label, reason,
    })),
    available_proofs: availableProofs(members.map((m) => ({ ...m, home_like: homeLike })), chainDomains),
  };
}

/** Marks the claimed entries whose business is home-based and keeps its address private; unread counts as private. */
async function markPrivate(entries) {
  const claimed = entries.filter((e) => e.claimed_by);
  if (!claimed.length) return;
  const { data, error } = await supabaseAdmin.from('BusinessLocation').select(`business_user_id, ${PUBLIC_LOCATION_COLUMNS}`)
    .in('business_user_id', [...new Set(claimed.map((e) => e.claimed_by))]).eq('is_active', true);
  if (error) logger.warn('businessClaim.find_private_unread', { error: error.message });
  const kept = new Set((data || []).filter((l) => toPublicBusinessLocation(l).is_home_based === true).map((l) => l.business_user_id));
  for (const entry of claimed) if (error || kept.has(entry.claimed_by)) entry.address_private = true;
}

/**
 * Exactly one catalog or OSM fallback candidate by its id (`cat:<pantopus_id>` or `osm:node/<id>`, the business
 * map's "Claim it"), in Find's own answer: that one result, or none. An individual's record is found only by its
 * number or phone, never by id.
 */
async function findCandidate(candidate, { businessId = null } = {}) {
  const id = String(candidate || '').trim();
  const empty = (catalogOk) => ({ results: [], sources: { records: 'ok', catalog: catalogOk ? 'ok' : 'unavailable', map: 'ok' } });
  if (/^osm:(?:(?:node|way|relation)\/[0-9]{1,20}|[nwr][0-9]{1,20})$/.test(id)) {
    // eslint-disable-next-line global-require
    const osmFallback = require('../businessMap/osmFallback');
    const osm = await osmFallback.getOsmListing(id);
    if (!osm) return empty(true);
    rememberVenuePoint(osm.osmRef, osm.lat, osm.lng);
    const entry = fromVenue({
      place_id: osm.claimCandidateId,
      name: osm.name,
      category: osm.category,
      address: osm.street,
      center: { lat: osm.lat, lng: osm.lng },
    });
    entry.city = osm.city || null;
    entry.state = osm.state || null;
    entry.zipcode = osm.zipcode || null;
    try {
      const linked = await linkedPlaces([entry]);
      if (linked.has(entry.candidate_id)) entry.claimed_by = linked.get(entry.candidate_id);
    } catch (err) {
      logger.warn('businessClaim.find_linked_failed', { error: err.message });
      entry.address_private = true;
    }
    await markPrivate([entry]);
    return { ...empty(true), results: [resultOf({ members: [entry], maybe: [] }, businessId, new Set())] };
  }
  if (/^cat:biz_sub_[a-z0-9]{1,32}$/.test(id)) {
    // eslint-disable-next-line global-require
    const submissions = require('../businessMap/submissions');
    const sub = await submissions.getApprovedSubmission(id);
    if (!sub) return empty(true);
    const place = submissions.submissionToCatalogPlace(sub);
    const entry = fromCatalog(place, true);
    try {
      const linked = await linkedPlaces([entry]);
      if (linked.has(entry.candidate_id)) entry.claimed_by = linked.get(entry.candidate_id);
    } catch (err) {
      logger.warn('businessClaim.find_linked_failed', { error: err.message });
      entry.address_private = true;
    }
    await markPrivate([entry]);
    const chainDomains = await chainDomainsOf([entry.website_domain]);
    return { ...empty(true), results: [resultOf({ members: [entry], maybe: [] }, businessId, chainDomains)] };
  }
  if (!/^cat:biz_[a-z0-9]{1,40}$/.test(id)) return empty(true);
  const { ok, value: place } = await sources.call('catalog', 'byId', [id], null);
  if (!ok) return empty(false);
  if (!place || !place.pantopus_id || place.is_individual) return empty(true);
  const entry = fromCatalog(place, true);
  try {
    const linked = await linkedPlaces([entry]);
    if (linked.has(entry.candidate_id)) entry.claimed_by = linked.get(entry.candidate_id);
  } catch (err) {
    logger.warn('businessClaim.find_linked_failed', { error: err.message });
    entry.address_private = true; // claimed or not isn't known
  }
  await markPrivate([entry]);
  const chainDomains = await chainDomainsOf([entry.website_domain]);
  return { ...empty(true), results: [resultOf({ members: [entry], maybe: [] }, businessId, chainDomains)] };
}

/**
 * @param {{ q?, lat?, lng?, state?, city?, phone?, licence?, business_id?, candidate?, individuals? }} params
 *   `individuals: false` leaves out every individual's record, one found by its number too (the signed-out search)
 * @returns {Promise<{ results: object[], sources: { records, catalog, map } }>}
 */
async function find(params) {
  if (params.candidate != null && params.candidate !== '') {
    const businessId = UUID.test(String(params.business_id || '')) ? String(params.business_id) : null;
    return findCandidate(params.candidate, { businessId });
  }
  const query = readQuery(params.q);
  const lat = Number(params.lat);
  const lng = Number(params.lng);
  const hasPoint = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const state = /^[A-Za-z]{2}$/.test(String(params.state || '')) ? String(params.state).toUpperCase() : null;
  const city = params.city ? String(params.city).trim().slice(0, 80) : null;
  const businessId = UUID.test(String(params.business_id || '')) ? String(params.business_id) : null;
  const phone = normalizePhone(params.phone) || query.phone;
  const empty = { results: [], sources: { records: 'ok', catalog: 'ok', map: 'ok' } };
  if (!query.isName && !query.number && !phone && !params.licence) return empty;

  const searches = recordSearches(query, { state, city, phone: params.phone, licence: params.licence });
  const recordCalls = searches.map(({ search, exact }) => sources.call('records', 'searchRecords', [search], [])
    .then(async (r) => {
      const candidates = (r.value || []).filter((c) => c && c.id);
      await attachTieFields(candidates);
      return { ...r, value: candidates, exact };
    }));

  const catalogCalls = [];
  if (query.isName) {
    catalogCalls.push(sources.call('catalog', 'search', [{ q: query.text, lat: hasPoint ? lat : undefined,
      lng: hasPoint ? lng : undefined, state: state || undefined, city: city || undefined, limit: MAX_RESULTS }], [])
      .then((r) => ({ ...r, exact: false })));
  }
  if (phone) {
    catalogCalls.push(sources.call('catalog', 'byPhone', [phone, { limit: MAX_RESULTS }], []).then((r) => ({ ...r, exact: true })));
  }
  const numbers = [...new Set([params.licence && String(params.licence).trim(), query.number].filter(Boolean))];
  for (const num of numbers) {
    catalogCalls.push(sources.call('catalog', 'byNumber', [num, { limit: MAX_RESULTS }], []).then((r) => ({ ...r, exact: true })));
  }
  if (query.isName && query.text.includes('.') && domainOf(query.text)) {
    catalogCalls.push(sources.call('catalog', 'byDomain', [domainOf(query.text), { limit: 5 }], []).then((r) => ({ ...r, exact: true })));
  }

  const mapCall = query.isName && hasPoint
    ? withDeadline(require('../geo/venues').searchVenues({ q: query.text, latitude: lat, longitude: lng,
      limit: MAX_RESULTS }).then((value) => ({ ok: true, value }), () => ({ ok: false })), MAP_DEADLINE_MS)
    : Promise.resolve({ ok: true, value: { places: [] } });

  const [recordAnswers, catalogAnswers, mapAnswer] = await Promise.all([
    Promise.all(recordCalls), Promise.all(catalogCalls), mapCall,
  ]);

  const entries = [];
  const seen = new Set();
  const add = (entry) => {
    if (!entry || seen.has(entry.candidate_id)) {
      if (entry && entry.exact) {
        const existing = entries.find((e) => e.candidate_id === entry.candidate_id);
        if (existing) existing.exact = true;
      }
      return;
    }
    seen.add(entry.candidate_id);
    entries.push(entry);
  };
  for (const answer of recordAnswers) {
    for (const c of answer.value || []) if (params.individuals !== false || !c.is_individual) add(fromRecord(c, answer.exact || matchesNumber(c, query.number)));
  }
  for (const answer of catalogAnswers) for (const p of answer.value || []) {
    if (p && p.pantopus_id && (params.individuals !== false || !p.is_individual)) add(fromCatalog(p, answer.exact));
  }
  for (const v of (mapAnswer.ok && mapAnswer.value?.places) || []) {
    if (!v || !v.place_id) continue;
    // A prefill by this id alone reads the venues index around where it was seen.
    rememberVenuePoint(v.place_id.replace(/^osm:/, ''), v.center?.lat, v.center?.lng);
    add(fromVenue(v));
  }

  // Records a business proved already say so; catalog and map ids are linked in profiles.
  try {
    const linked = await linkedPlaces(entries);
    for (const entry of entries) if (linked.has(entry.candidate_id)) entry.claimed_by = linked.get(entry.candidate_id);
  } catch (err) {
    logger.warn('businessClaim.find_linked_failed', { error: err.message });
    // Claimed or not isn't known, so neither is whether its business keeps the address private.
    for (const entry of entries) if (!entry.candidate_id.startsWith('rec:')) entry.address_private = true;
  }
  await markPrivate(entries);

  const known = entries.some((e) => e.headquarters)
    && !entries.some((e) => !e.headquarters && rankOf(e, { query, city, state })[1] < 3 && holdsWords(e, query));
  const ranks = new Map(entries.map((e) => [e, rankOf(e, { query, city, state, known })]));
  entries.sort((a, b) => compareRanks(ranks.get(a), ranks.get(b)));
  const groups = groupEntries(entries).slice(0, MAX_RESULTS);
  const chainDomains = await chainDomainsOf(groups.flatMap((g) => g.members.map((m) => m.website_domain)));

  const recordsOk = recordAnswers.length ? recordAnswers.some((a) => a.ok) : Boolean(sources.records());
  // Without its file (still being copied after a release) the catalog answers nothing found: that is unavailable too.
  const catalogOk = (!catalogAnswers.length || catalogAnswers.some((a) => a.ok)) && await sources.catalogAvailable();
  return {
    results: groups.map((group) => resultOf(group, businessId, chainDomains)),
    sources: {
      records: recordsOk ? 'ok' : 'unavailable',
      catalog: catalogOk ? 'ok' : 'unavailable',
      map: mapAnswer.ok ? 'ok' : 'unavailable',
    },
  };
}

module.exports = { find, findCandidate, readQuery, recordSearches, tieOf, groupEntries };
