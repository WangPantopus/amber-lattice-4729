'use strict';

/**
 * Instant typeahead & expanded search for the Business Map, Discover Businesses, Order/Book/Shop,
 * and Universal Search (`GET /api/businesses/suggest`, plus fallback expansion for `GET /api/businesses/search`).
 *
 * Runs independent sources in parallel under a tight deadline:
 *   1. Published Pantopus business accounts (Postgres — text-filtered in SQL before any distance cap).
 *   2. National business catalog (`catalog.sqlite` via `places_fts` prefix='2', expanding nearby → town → state,
 *      plus a bounded local fuzzy/typo scan when FTS5 finds few local hits).
 *   3. Read-time OSM commercial storefront fallback (`venues.bin`, 100 ms fail-open, deduped).
 *   4. Category / group hints (instant in-memory prefix + synonym match).
 *   5. Optional street addresses, cities & ZIPs (`geoProvider.autocomplete`, cached via `geoCache`).
 *
 * Privacy invariants (CONTRACT.md §4):
 *   - Never returns `is_individual`, registry-only (`has_place_listing !== 1`), closed, non-commercial,
 *     or suppressed listings.
 *   - Home-like catalog listings (`serves_area: true`) and private-address Pantopus businesses never
 *     expose a street address or exact pin (`lat: null, lng: null, distance_m: null` for home-like listings).
 *   - Never exposes registry phones, owner names, or emails.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { geoCache } = require('../../utils/geoCache');
const { ilikeContains } = require('../../utils/escapeIlike');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');
const { namesAgree } = require('../../utils/businessTieRule');
const { PANTOPUS_VERIFIED_STATUSES, HIDDEN_ADDRESS_TYPES } = require('../../utils/businessConstants');
const catalog = require('../businessCatalog');
const { fold } = require('../businessCatalog/format');
const businessGroups = require('../businessCatalog/groups');
const geoProvider = require('../geo');
const exclusions = require('./exclusions');
const osmFallback = require('./osmFallback');
const { submissionToCatalogPlace } = require('./submissions');
const { openState } = require('./hours');

const MAX_LIMIT = 15;
const DEFAULT_LIMIT = 10;
const DEDUPE_METERS = 120;
const FUZZY_MAX_SCAN = 4500;
const FUZZY_RADIUS_M = 16000; // ~10 mi around focus point for typo fallback

/** Common search synonyms (bidirectional single/multi-word expansions for catalog FTS & category hints). */
const SYNONYMS = {
  coffee: ['cafe', 'espresso', 'roaster'],
  cafe: ['coffee'],
  bbq: ['barbecue'],
  barbecue: ['bbq'],
  vet: ['veterinarian', 'veterinary', 'animal hospital'],
  veterinarian: ['vet'],
  dentist: ['dental'],
  dental: ['dentist'],
  doctor: ['clinic', 'medical', 'physician'],
  doc: ['doctor', 'clinic'],
  mechanic: ['auto repair', 'car repair'],
  haircut: ['barber', 'hair salon', 'salon'],
  barber: ['haircut', 'hair salon'],
  salon: ['hair', 'beauty'],
  grocery: ['groceries', 'supermarket', 'market'],
  groceries: ['grocery', 'supermarket'],
  gym: ['fitness'],
  fitness: ['gym'],
  pizza: ['pizzeria'],
  pub: ['bar', 'tavern', 'brewery'],
  bar: ['pub', 'brewery', 'tavern'],
  plumber: ['plumbing'],
  plumbing: ['plumber'],
  electrician: ['electrical'],
  electrical: ['electrician'],
  roofer: ['roofing'],
  roofing: ['roofer'],
  cleaner: ['cleaning', 'maid'],
  cleaning: ['cleaner', 'janitorial'],
  mover: ['moving'],
  moving: ['mover'],
  handyman: ['home repair'],
  daycare: ['childcare', 'preschool'],
  childcare: ['daycare', 'preschool'],
  bakery: ['baker', 'pastry'],
  pet: ['pets', 'grooming', 'veterinarian'],
  sushi: ['japanese'],
  tacos: ['mexican', 'taqueria'],
  burger: ['burgers'],
  burgers: ['burger'],
};

/** Popular searchable categories surfaced as quick `kind: 'category'` suggestions. */
const CATEGORY_HINTS = [
  { key: 'coffee', label: 'Coffee & Cafés', query: 'coffee', group: 'coffee', keywords: ['coffee', 'cafe', 'espresso', 'latte', 'tea'] },
  { key: 'food_drink', label: 'Food & Drink', query: 'restaurant', group: 'food_drink', keywords: ['food', 'drink', 'restaurant', 'dining', 'eat'] },
  { key: 'bakery', label: 'Bakeries', query: 'bakery', group: 'food_drink', keywords: ['bakery', 'bakeries', 'bread', 'pastry', 'donuts'] },
  { key: 'pizza', label: 'Pizza', query: 'pizza', group: 'food_drink', keywords: ['pizza', 'pizzeria'] },
  { key: 'groceries', label: 'Groceries', query: 'grocery', group: 'groceries', keywords: ['grocery', 'groceries', 'supermarket', 'market'] },
  { key: 'shops', label: 'Shops & Retail', query: 'shop', group: 'shops', keywords: ['shop', 'shops', 'store', 'retail', 'boutique'] },
  { key: 'home_services', label: 'Home Services', query: 'home services', group: 'home_services', keywords: ['home services', 'contractor', 'repair', 'remodel'] },
  { key: 'plumbing', label: 'Plumbing', query: 'plumber', group: 'home_services', keywords: ['plumber', 'plumbing', 'drain', 'pipe'] },
  { key: 'handyman', label: 'Handyman', query: 'handyman', group: 'home_services', keywords: ['handyman', 'home repair', 'fix'] },
  { key: 'cleaning', label: 'Cleaning', query: 'cleaning', group: 'home_services', keywords: ['cleaning', 'cleaner', 'house cleaning', 'maid'] },
  { key: 'electrician', label: 'Electricians', query: 'electrician', group: 'home_services', keywords: ['electrician', 'electrical'] },
  { key: 'health', label: 'Health & Medical', query: 'health', group: 'health', keywords: ['health', 'medical', 'clinic', 'doctor', 'pharmacy'] },
  { key: 'dentist', label: 'Dentists', query: 'dentist', group: 'health', keywords: ['dentist', 'dental', 'orthodontist'] },
  { key: 'beauty', label: 'Beauty & Salons', query: 'salon', group: 'beauty', keywords: ['beauty', 'salon', 'hair', 'haircut', 'barber', 'nails', 'spa'] },
  { key: 'auto', label: 'Auto & Repair', query: 'auto repair', group: 'auto', keywords: ['auto', 'mechanic', 'car repair', 'tires', 'oil change', 'car wash'] },
  { key: 'fitness', label: 'Fitness & Gyms', query: 'gym', group: 'fitness', keywords: ['fitness', 'gym', 'yoga', 'pilates', 'workout'] },
  { key: 'pets', label: 'Pets & Vets', query: 'vet', group: 'pets', keywords: ['pet', 'pets', 'vet', 'veterinarian', 'grooming', 'dog'] },
  { key: 'kids', label: 'Kids & Childcare', query: 'childcare', group: 'kids', keywords: ['kids', 'childcare', 'daycare', 'tutoring', 'preschool'] },
  { key: 'professional', label: 'Professional Services', query: 'professional', group: 'professional', keywords: ['professional', 'accountant', 'lawyer', 'insurance', 'real estate', 'bank'] },
];

function metres(lat1, lng1, lat2, lng2) {
  if (![lat1, lng1, lat2, lng2].every(Number.isFinite)) return null;
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2
    + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return Math.round(6371000 * 2 * Math.asin(Math.min(1, Math.sqrt(a))));
}

function inView(lat, lng, view) {
  return Boolean(view) && Number.isFinite(lat) && Number.isFinite(lng)
    && lat >= view.south && lat <= view.north && lng >= view.west && lng <= view.east;
}

/**
 * Split glued letter/digit tokens ("feast316" -> "feast 316") and return up to 3 folded query variants
 * (original folded, split letter-digit if different, and primary synonym if single-word).
 */
function queryVariants(raw) {
  const base = fold(raw);
  if (!base) return [];
  const out = [base];
  const split = base
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  if (split && split !== base) out.push(split);
  const words = base.split(' ').filter(Boolean);
  if (words.length === 1 && SYNONYMS[words[0]]) {
    out.push(SYNONYMS[words[0]][0]);
  }
  return out;
}

/** True when the typed text strongly looks like a street address ("316 NE Dallas") or US ZIP ("98607"). */
function looksLikeAddressOrZip(raw) {
  const trimmed = String(raw || '').trim();
  if (/^\d{5}(-\d{4})?$/.test(trimmed)) return true;
  if (/^\d{1,6}\s+[A-Za-z0-9]/.test(trimmed)) return true;
  return /\b(st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|ct|court|way|pkwy|parkway|cir|circle|pl|place|hwy|highway)\b/i.test(trimmed)
    && /\d/.test(trimmed);
}

/** Bounded Damerau-Levenshtein distance (returns maxDist + 1 early if exceeded). */
function editDistanceBounded(a, b, maxDist = 2) {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > maxDist) return maxDist + 1;
  if (a === b) return 0;
  let prev2 = new Array(n + 1).fill(0);
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  let curr = new Array(n + 1).fill(0);
  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    let rowMin = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, prev2[j - 2] + 1);
      }
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    [prev2, prev, curr] = [prev, curr, prev2];
  }
  return prev[n];
}

/** Match quality score (0..100) for a business name/brand/category against folded query words. */
function textScore(name, brand, category, queryFold, queryWords, { fuzzy = false } = {}) {
  const n = fold(name);
  if (!n) return 0;
  if (n === queryFold) return 100;
  if (n.startsWith(queryFold)) return 88;
  const nNoSpace = n.replace(/\s+/g, '');
  const qNoSpace = queryFold.replace(/\s+/g, '');
  if (qNoSpace.length >= 3 && nNoSpace.startsWith(qNoSpace)) return 84;
  const padded = ` ${n} `;
  if (queryWords.every((w) => padded.includes(` ${w}`))) return 72;
  if (queryWords.every((w) => n.includes(w))) return 58;
  const extra = ` ${fold([brand, category].filter(Boolean).join(' '))} `;
  if (queryWords.every((w) => extra.includes(` ${w}`))) return 46;
  if (fuzzy && queryWords.length >= 1) {
    const nameTokens = n.split(' ').filter(Boolean);
    const allClose = queryWords.every((qw) => {
      if (qw.length < 4) return padded.includes(` ${qw}`);
      const maxD = qw.length >= 6 ? 2 : 1;
      return nameTokens.some((tok) => {
        if (tok.startsWith(qw)) return true;
        const prefix = tok.slice(0, Math.min(tok.length, qw.length + 1));
        return editDistanceBounded(qw, prefix, maxD) <= maxD;
      });
    });
    if (allClose) return 38;
  }
  return 0;
}

/** Distance + viewport + Pantopus lift composite ranking score. */
function compositeRank({ textPts, distanceM, insideView, onPantopus, verified, confidence }) {
  const distKm = Number.isFinite(distanceM) ? distanceM / 1000 : 120;
  const distPts = 42 / (1 + distKm / 5);
  const viewPts = insideView ? 8 : 0;
  const pantopusPts = onPantopus ? (verified ? 18 : 12) : 0;
  const confPts = Math.min(4, Math.max(0, (Number(confidence) || 0.5) * 4));
  return textPts + distPts + viewPts + pantopusPts + confPts;
}

function formatSubtitle(parts) {
  return parts.filter((p) => typeof p === 'string' && p.trim().length > 0).join(' · ') || null;
}

function formatAddressLine(street, city, state) {
  const loc = [city, state].filter(Boolean).join(', ');
  return [street, loc].filter(Boolean).join(', ') || null;
}

/** Match category hints for instant category pills/rows. */
function matchCategoryHints(rawQuery, wantedGroups) {
  const q = fold(rawQuery);
  if (!q || q.length < 2) return [];
  const words = q.split(' ').filter(Boolean);
  const out = [];
  for (const hint of CATEGORY_HINTS) {
    if (wantedGroups && !wantedGroups.includes(hint.group)) continue;
    const matched = hint.keywords.some((kw) => kw.startsWith(q) || words.every((w) => kw.includes(w)))
      || fold(hint.label).startsWith(q);
    if (!matched) continue;
    const exact = hint.keywords.includes(q) || fold(hint.label) === q;
    out.push({
      id: `category:${hint.key}`,
      kind: 'category',
      title: hint.label,
      subtitle: 'Category · Search nearby',
      category: hint.label,
      group: hint.group,
      query_text: hint.query,
      lat: null,
      lng: null,
      distance_m: null,
      serves_area: false,
      open_now: null,
      on_pantopus: false,
      verified: false,
      business_user_id: null,
      username: null,
      listing_id: null,
      place_id: null,
      _score: exact ? 92 : 64,
    });
  }
  out.sort((a, b) => b._score - a._score);
  return out.slice(0, 2);
}

/**
 * Search published Pantopus business accounts directly in Postgres by text (never truncated by a
 * pre-text distance cap) and enrich with primary location & verification metadata.
 */
async function searchPantopusSuggestions({
  q, center, view, groups, verified, limit = 8,
}) {
  const trimmed = String(q || '').trim();
  if (trimmed.length < 2) return [];
  const variants = queryVariants(trimmed);
  const primaryWord = (variants[0] || trimmed.toLowerCase()).split(' ').filter(Boolean)[0] || trimmed;
  const fullTerm = ilikeContains(trimmed);
  const wordTerm = ilikeContains(primaryWord);

  try {
    const { data: users, error: userErr } = await supabaseAdmin
      .from('User')
      .select('id, username, name, profile_picture_url, city, state, average_rating, review_count')
      .eq('account_type', 'business')
      .or(`name.ilike.${fullTerm},username.ilike.${fullTerm},name.ilike.${wordTerm},username.ilike.${wordTerm}`)
      .limit(80);
    if (userErr || !users || !users.length) return [];

    const ids = users.map((u) => u.id);
    const [{ data: profiles }, { data: locations }] = await Promise.all([
      supabaseAdmin
        .from('BusinessProfile')
        .select('business_user_id, categories, description, business_type, verification_status, is_published')
        .in('business_user_id', ids)
        .eq('is_published', true),
      supabaseAdmin
        .from('BusinessLocation')
        .select('business_user_id, address, city, state, location, display_location, location_type, show_exact_location')
        .in('business_user_id', ids)
        .eq('is_active', true)
        .eq('is_primary', true),
    ]);

    const profileMap = new Map((profiles || []).map((p) => [p.business_user_id, p]));
    const locMap = new Map((locations || []).map((l) => [l.business_user_id, l]));
    const qFold = variants[0];
    const qWords = qFold.split(' ').filter(Boolean);

    const out = [];
    for (const u of users) {
      const p = profileMap.get(u.id);
      if (!p) continue;
      const isVerified = PANTOPUS_VERIFIED_STATUSES.has(p.verification_status);
      if (verified && !isVerified) continue;
      const group = businessGroups.groupOf(p.categories) || 'other';
      if (groups && !groups.includes(group)) continue;

      const loc = locMap.get(u.id);
      const addressPrivate = Boolean(loc && HIDDEN_ADDRESS_TYPES.has(loc.location_type) && loc.show_exact_location !== true);
      const rawPt = loc ? parsePostGISPoint(addressPrivate ? (loc.display_location || loc.location) : loc.location) : null;
      const lat = rawPt?.latitude ?? null;
      const lng = rawPt?.longitude ?? null;
      const dist = center && lat != null && lng != null ? metres(center.lat, center.lng, lat, lng) : null;
      // Round private business distances to 100 m (matches find_businesses_nearby privacy invariant).
      const safeDist = dist != null && addressPrivate ? Math.round(dist / 100) * 100 : dist;

      const catLabel = Array.isArray(p.categories) && p.categories.length ? p.categories[0] : null;
      const tScore = textScore(u.name, u.username, [catLabel, p.description].filter(Boolean).join(' '), qFold, qWords, { fuzzy: true });
      if (tScore <= 0) continue;

      const street = addressPrivate ? null : (loc?.address || null);
      const city = loc?.city || u.city || null;
      const state = loc?.state || u.state || null;

      out.push({
        id: `business:${u.id}`,
        kind: 'business',
        title: u.name || u.username,
        subtitle: formatAddressLine(street, city, state) || formatSubtitle([catLabel, 'On Pantopus']),
        category: catLabel,
        group,
        lat: addressPrivate ? null : lat,
        lng: addressPrivate ? null : lng,
        distance_m: safeDist,
        serves_area: addressPrivate,
        open_now: null,
        on_pantopus: true,
        verified: isVerified,
        business_user_id: u.id,
        username: u.username || null,
        listing_id: null,
        place_id: null,
        _score: compositeRank({
          textPts: tScore,
          distanceM: safeDist,
          insideView: inView(lat, lng, view),
          onPantopus: true,
          verified: isVerified,
          confidence: 0.95,
        }),
      });
    }

    out.sort((a, b) => b._score - a._score);
    return out.slice(0, limit);
  } catch (err) {
    logger.warn('business_map.suggest_pantopus_failed', { error: err.message });
    return [];
  }
}

/** Bounded local fuzzy scan around `center` when exact FTS5 yields too few local hits (handles typos). */
function fuzzyNearbyCatalog(rawQuery, center, { groups, ex, limit = 8 }) {
  const map = catalog.mapHandle();
  if (!map || !center) return [];
  const qFold = fold(rawQuery);
  const qWords = qFold.split(' ').filter(Boolean);
  if (!qWords.length || qWords.every((w) => w.length < 4)) return [];

  const dLat = FUZZY_RADIUS_M / 111320;
  const dLng = FUZZY_RADIUS_M / (111320 * Math.max(0.1, Math.cos((center.lat * Math.PI) / 180)));
  const box = catalog.viewOf({
    south: center.lat - dLat,
    north: center.lat + dLat,
    west: center.lng - dLng,
    east: center.lng + dLng,
  });
  if (!box) return [];

  // Tight cap: never scan huge metro cores synchronously for typos.
  const { rows } = catalog.listRows(map.handle, box, { stems: [], groups, most: FUZZY_MAX_SCAN });
  const scored = [];
  for (const { row: rawRow, group } of rows) {
    if (exclusions.hides(ex, rawRow.pantopus_id)) continue;
    const ov = ex.overrides?.get(rawRow.pantopus_id);
    const row = ov ? exclusions.applyOverrideToRow(rawRow, ov) : rawRow;
    const tScore = textScore(row.name, row.brand, row.category, qFold, qWords, { fuzzy: true });
    if (tScore <= 0) continue;
    const servesArea = row.is_home_like === 1;
    const dist = servesArea ? null : metres(center.lat, center.lng, row.lat, row.lng);
    scored.push({
      place: {
        pantopus_id: row.pantopus_id,
        name: row.name,
        brand: row.brand || null,
        category: row.category || null,
        street: null,
        city: row.city || null,
        state: null,
        lat: row.lat,
        lng: row.lng,
        home_like: servesArea,
        hours: row.hours_json ? (() => { try { return JSON.parse(row.hours_json); } catch { return null; } })() : null,
        confidence: row.confidence ?? 0.5,
        open_status: 'open',
        has_place_listing: true,
        is_individual: false,
      },
      group,
      tScore,
      dist,
    });
  }
  scored.sort((a, b) => b.tScore - a.tScore || (a.dist ?? Infinity) - (b.dist ?? Infinity));
  return scored.slice(0, limit);
}

/**
 * Search `catalog.sqlite` via `places_fts` (progressive nearby → town → state → nationwide),
 * with exclusions, overrides, privacy rules, variant expansion, and local typo fallback.
 */
async function searchCatalogSuggestions({
  q, center, view, groups, openNow, onPantopus, verified, ex, now = new Date(), limit = 15,
}) {
  if (onPantopus || verified || !catalog.status().available) return [];
  const variants = queryVariants(q);
  if (!variants.length) return [];

  const qFold = variants[0];
  const qWords = qFold.split(' ').filter(Boolean);
  const seen = new Set();
  const candidates = [];

  // Primary FTS5 query (+ variant if glued digits or synonym).
  const searches = variants.slice(0, 2).map((variant) => catalog.search({
    q: variant,
    lat: center?.lat ?? null,
    lng: center?.lng ?? null,
    limit: Math.max(20, limit * 2),
    placeOnly: true,
  }).catch(() => []));
  const batches = await Promise.all(searches);

  // What the catalog's own words can't find: approved suggestions, and listings an admin renamed.
  const says = (name) => textScore(name, null, null, qFold, qWords) > 0;
  batches.push([...(ex.submissions?.values() || [])].filter((sub) => says(sub.name))
    .map((sub) => ({ ...submissionToCatalogPlace(sub), category_group: sub.category_group })));
  const renamed = [...(ex.overrides || [])].filter(([, ov]) => ov.name && says(ov.name)).slice(0, 5);
  batches.push(await Promise.all(renamed.map(([id]) => catalog.byId(id).catch(() => null))));

  for (const list of batches) {
    for (const place of list) {
      if (!place || !place.pantopus_id || seen.has(place.pantopus_id)) continue;
      if (place.is_individual || place.has_place_listing === false || place.open_status === 'closed') continue;
      if (exclusions.hides(ex, place.pantopus_id)) continue;
      const ov = ex.overrides?.get(place.pantopus_id);
      const eff = ov ? exclusions.applyOverrideToPlace(place, ov) : place;
      const group = eff.category_group || businessGroups.groupOf([eff.category, ...(eff.categories || [])]);
      if (!group) continue;
      if (groups && !groups.includes(group)) continue;

      const servesArea = Boolean(eff.home_like);
      const open = Array.isArray(eff.hours) && eff.hours.length && Number.isFinite(eff.lat) && Number.isFinite(eff.lng)
        ? openState(eff.hours, eff.lat, eff.lng, now).open_now
        : null;
      if (openNow && open !== true) continue;

      const dist = !servesArea && center && Number.isFinite(eff.lat) && Number.isFinite(eff.lng)
        ? metres(center.lat, center.lng, eff.lat, eff.lng)
        : null;
      const tScore = Math.max(
        textScore(eff.name, eff.brand, eff.category, qFold, qWords),
        ...variants.slice(1).map((v) => textScore(eff.name, eff.brand, eff.category, v, v.split(' ').filter(Boolean)) * 0.9),
      );
      if (tScore <= 0) continue;

      seen.add(eff.pantopus_id);
      candidates.push({
        id: `listing:${eff.pantopus_id}`,
        kind: 'listing',
        title: eff.name,
        subtitle: servesArea
          ? formatSubtitle([[eff.city, eff.state].filter(Boolean).join(', '), 'Serves this area'])
          : (formatAddressLine(eff.street, eff.city, eff.state) || eff.category),
        category: eff.category || null,
        group,
        lat: servesArea ? null : (Number.isFinite(eff.lat) ? eff.lat : null),
        lng: servesArea ? null : (Number.isFinite(eff.lng) ? eff.lng : null),
        distance_m: dist,
        serves_area: servesArea,
        open_now: open,
        on_pantopus: false,
        verified: false,
        business_user_id: null,
        username: null,
        city_raw: eff.city || null,
        listing_id: eff.pantopus_id,
        place_id: null,
        _score: compositeRank({
          textPts: tScore,
          distanceM: dist,
          insideView: !servesArea && inView(eff.lat, eff.lng, view),
          onPantopus: false,
          verified: false,
          confidence: eff.confidence,
        }),
      });
    }
  }

  // Local typo fallback when exact FTS5 returned fewer than 4 close hits.
  const closeHits = candidates.filter((c) => c.distance_m != null && c.distance_m <= FUZZY_RADIUS_M);
  if (closeHits.length < 4 && center) {
    const fuzzyHits = fuzzyNearbyCatalog(q, center, { groups, ex, limit: 6 });
    for (const { place: eff, group, tScore, dist } of fuzzyHits) {
      if (seen.has(eff.pantopus_id)) continue;
      const servesArea = Boolean(eff.home_like);
      const open = Array.isArray(eff.hours) && eff.hours.length && Number.isFinite(eff.lat) && Number.isFinite(eff.lng)
        ? openState(eff.hours, eff.lat, eff.lng, now).open_now
        : null;
      if (openNow && open !== true) continue;
      seen.add(eff.pantopus_id);
      candidates.push({
        id: `listing:${eff.pantopus_id}`,
        kind: 'listing',
        title: eff.name,
        subtitle: servesArea
          ? formatSubtitle([eff.city, 'Serves this area'])
          : formatSubtitle([eff.city, eff.category]),
        category: eff.category || null,
        group,
        lat: servesArea ? null : eff.lat,
        lng: servesArea ? null : eff.lng,
        distance_m: dist,
        serves_area: servesArea,
        open_now: open,
        on_pantopus: false,
        verified: false,
        business_user_id: null,
        username: null,
        city_raw: eff.city || null,
        listing_id: eff.pantopus_id,
        place_id: null,
        _score: compositeRank({
          textPts: tScore,
          distanceM: dist,
          insideView: !servesArea && inView(eff.lat, eff.lng, view),
          onPantopus: false,
          verified: false,
          confidence: eff.confidence,
        }),
      });
    }
  }

  candidates.sort((a, b) => b._score - a._score);
  return candidates.slice(0, limit);
}

/** Search local OSM commercial storefronts (`venues.bin`, 100 ms fail-open) around `center`. */
async function searchOsmSuggestions({
  q, center, view, groups, openNow, onPantopus, verified, ex, now = new Date(),
}) {
  if (onPantopus || verified || !center) return [];
  const dLat = 8000 / 111320;
  const dLng = 8000 / (111320 * Math.max(0.1, Math.cos((center.lat * Math.PI) / 180)));
  const searchBox = catalog.viewOf({
    south: center.lat - dLat,
    north: center.lat + dLat,
    west: center.lng - dLng,
    east: center.lng + dLng,
  });
  if (!searchBox) return [];
  try {
    const rows = await osmFallback.fallbackListingsForSearch({
      q,
      view: searchBox,
      center,
      groups,
      openNow,
      existingListings: [],
      pantopusResults: [],
      ex,
      now,
      maxAdd: 8,
    });
    const qFold = fold(q);
    const qWords = qFold.split(' ').filter(Boolean);
    return rows.map((row) => ({
      id: `listing:${row.id}`,
      kind: 'listing',
      title: row.name,
      subtitle: formatSubtitle([row.city, row.category]),
      category: row.category || null,
      group: row.group,
      lat: row.serves_area ? null : row.lat,
      lng: row.serves_area ? null : row.lng,
      distance_m: row.distance_m,
      serves_area: Boolean(row.serves_area),
      open_now: row.open_now,
      on_pantopus: false,
      verified: false,
      business_user_id: null,
      username: null,
      city_raw: row.city || null,
      listing_id: row.id,
      place_id: null,
      _score: compositeRank({
        textPts: Math.max(50, textScore(row.name, null, row.category, qFold, qWords)),
        distanceM: row.distance_m,
        insideView: !row.serves_area && inView(row.lat, row.lng, view),
        onPantopus: false,
        verified: false,
        confidence: 0.65,
      }),
    }));
  } catch (err) {
    logger.warn('business_map.suggest_osm_failed', { error: err.message });
    return [];
  }
}

/** Cached street address / city / ZIP suggestions via `geoProvider.autocomplete`. */
async function searchAddressSuggestions({ q, center, limit = 4 }) {
  const trimmed = String(q || '').trim();
  if (trimmed.length < 3) return [];
  const near = center && Number.isFinite(center.lat) && Number.isFinite(center.lng)
    ? { lat: Number(center.lat.toFixed(2)), lng: Number(center.lng.toFixed(2)) }
    : null;
  const cacheKey = `ac:${trimmed.toLowerCase()}${near ? `:${near.lat.toFixed(2)},${near.lng.toFixed(2)}` : ''}`;

  try {
    let suggestions;
    const cached = geoCache.get(cacheKey);
    if (cached && Array.isArray(cached.suggestions)) {
      suggestions = cached.suggestions.map((s) => ({
        suggestion_id: s.suggestion_id || s.place_id,
        primary_text: s.primary_text || s.text || s.label,
        secondary_text: s.secondary_text || '',
        label: s.label || '',
        center: Array.isArray(s.center) ? { lng: s.center[0], lat: s.center[1] } : s.center,
        kind: s.kind || 'place',
      }));
    } else {
      const result = await geoProvider.autocomplete(trimmed, {
        limit: 6,
        country: 'us',
        ...(near ? { proximity: near } : {}),
      });
      suggestions = result?.suggestions || [];
      const legacySuggestions = suggestions.map((s) => ({
        place_id: s.suggestion_id,
        label: s.label,
        center: s.center ? [s.center.lng, s.center.lat] : undefined,
        text: s.primary_text,
        suggestion_id: s.suggestion_id,
        primary_text: s.primary_text,
        secondary_text: s.secondary_text,
        kind: s.kind,
      }));
      geoCache.set(cacheKey, { suggestions: legacySuggestions }, 60_000);
    }

    const out = [];
    const seen = new Set();
    for (const s of suggestions) {
      const lat = s.center?.lat;
      const lng = s.center?.lng;
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) continue;
      const title = String(s.primary_text || s.label || '').trim();
      if (!title) continue;
      const key = `${title.toLowerCase()}|${String(s.secondary_text || '').toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const isAddress = s.kind === 'address';
      const dist = center ? metres(center.lat, center.lng, lat, lng) : null;
      const titleFold = fold(title);
      const qFold = fold(trimmed);
      const exactTitle = titleFold === qFold;
      const farNoise = !isAddress && !exactTitle && dist != null && dist > 150_000;
      const baseScore = isAddress ? 82 : (farNoise ? 32 : 70);
      out.push({
        id: `${isAddress ? 'address' : 'place'}:${s.suggestion_id || key}`,
        kind: isAddress ? 'address' : 'place',
        title,
        subtitle: String(s.secondary_text || s.label || '').trim() || (isAddress ? 'Address' : 'Area'),
        category: isAddress ? 'Address' : 'Place',
        group: null,
        lat,
        lng,
        distance_m: dist,
        serves_area: false,
        open_now: null,
        on_pantopus: false,
        verified: false,
        business_user_id: null,
        username: null,
        listing_id: null,
        place_id: s.suggestion_id || null,
        _score: baseScore,
      });
      if (out.length >= limit) break;
    }
    return out;
  } catch (err) {
    logger.warn('business_map.suggest_geo_failed', { error: err.message });
    return [];
  }
}

/** Deduplicate Pantopus + catalog + OSM rows within 120 m when names agree (keeping Pantopus first). */
function dedupeBusinessSuggestions(items) {
  const kept = [];
  for (const item of items) {
    const dup = kept.some((existing) => {
      if (existing.listing_id && item.listing_id && existing.listing_id === item.listing_id) return true;
      if (existing.business_user_id && item.business_user_id && existing.business_user_id === item.business_user_id) return true;
      if (!namesAgree(existing.title, item.title)) return false;
      if (existing.lat != null && existing.lng != null && item.lat != null && item.lng != null) {
        return metres(existing.lat, existing.lng, item.lat, item.lng) <= DEDUPE_METERS;
      }
      return existing.serves_area && item.serves_area;
    });
    if (!dup) kept.push(item);
  }
  return kept;
}

function stripScore(item) {
  const { _score, city_raw, ...rest } = item;
  return rest;
}

function withDeadline(promise, ms, fallback = []) {
  let timer;
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback),
    new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), ms); }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Unified instant typeahead suggestions across businesses, catalog listings, categories, and addresses/places.
 */
async function suggest({
  q = '',
  center = null,
  view = null,
  groups = null,
  openNow = false,
  onPantopus = false,
  verified = false,
  includeAddresses = false,
  catalogOn = false,
  limit = DEFAULT_LIMIT,
  now = new Date(),
} = {}) {
  const raw = String(q || '').trim().slice(0, 100);
  if (raw.length < 2) return { query: raw, suggestions: [] };

  const want = Math.max(1, Math.min(Number(limit) || DEFAULT_LIMIT, MAX_LIMIT));
  const addressFirst = looksLikeAddressOrZip(raw);
  const ex = catalogOn ? await withDeadline(exclusions.current(), 600, {
    claimed: new Map(), byBusiness: new Map(), suppressed: new Set(), overrides: new Map(),
  }) : null;

  const [pantopusRows, catalogRows, osmRows, addressRows] = await Promise.all([
    withDeadline(searchPantopusSuggestions({ q: raw, center, view, groups, verified, limit: 8 }), 1200, []),
    catalogOn
      ? withDeadline(searchCatalogSuggestions({ q: raw, center, view, groups, openNow, onPantopus, verified, ex, now, limit: 15 }), 1400, [])
      : Promise.resolve([]),
    catalogOn
      ? withDeadline(searchOsmSuggestions({ q: raw, center, view, groups, openNow, onPantopus, verified, ex, now }), 250, [])
      : Promise.resolve([]),
    includeAddresses
      ? withDeadline(searchAddressSuggestions({ q: raw, center, limit: addressFirst ? 5 : 3 }), 1200, [])
      : Promise.resolve([]),
  ]);

  // Rank & dedupe all business-type hits together (Pantopus rows get tie-break priority).
  const allBusinesses = [...pantopusRows, ...catalogRows, ...osmRows]
    .sort((a, b) => (b._score - a._score) || (Number(b.on_pantopus) - Number(a.on_pantopus)));
  const businesses = dedupeBusinessSuggestions(allBusinesses);
  const categories = addressFirst ? [] : matchCategoryHints(raw, groups);

  let merged;
  if (addressFirst) {
    // Street address / ZIP typed: addresses lead, followed by matching businesses.
    merged = [...addressRows.slice(0, 5), ...businesses.slice(0, Math.max(3, want - addressRows.length))];
  } else {
    // Business / category query: top businesses first, then categories, then matching nearby/exact places/addresses.
    const cleanAddresses = businesses.length >= 2
      ? addressRows.filter((a) => (a._score || 0) >= 50)
      : addressRows;
    const addrReserve = cleanAddresses.length ? Math.min(cleanAddresses.length, businesses.length >= 6 ? 2 : 3) : 0;
    const catReserve = categories.length ? Math.min(categories.length, businesses.length >= 6 ? 1 : 2) : 0;
    const bizSlots = Math.max(1, want - addrReserve - catReserve);
    merged = [
      ...businesses.slice(0, bizSlots),
      ...categories.slice(0, catReserve),
      ...cleanAddresses.slice(0, addrReserve),
    ];
  }

  return {
    query: raw,
    suggestions: merged.slice(0, want).map(stripScore),
  };
}

/**
 * Expanded FTS5 catalog search fallback used by `GET /api/businesses/search?listings=1` when
 * searching inside the current viewport/box returns 0 matches (so a match 1.7 mi outside the
 * panned frame is still found instead of returning an empty screen).
 */
async function expandedCatalogSearch({
  q = '', center, groups = null, openNow = false, onPantopus = false, verified = false,
  pageSize = 20, ex: given = null, now = new Date(),
}) {
  if (!center || !q || onPantopus || verified || !catalog.status().available) {
    return { listings: [], listings_total: 0, listings_page: 1, listings_has_more: false };
  }
  const ex = given || await exclusions.current().catch(() => ({
    claimed: new Map(), byBusiness: new Map(), suppressed: new Set(), overrides: new Map(),
  }));
  const [catHits, osmHits] = await Promise.all([
    searchCatalogSuggestions({
      q, center, view: null, groups, openNow, onPantopus, verified, ex, now, limit: Math.min(pageSize, 50),
    }),
    searchOsmSuggestions({ q, center, view: null, groups, openNow, onPantopus, verified, ex, now }),
  ]);
  const deduped = dedupeBusinessSuggestions([...catHits, ...osmHits].sort((a, b) => b._score - a._score))
    .slice(0, Math.min(pageSize, 50));

  const listings = deduped.map((item) => ({
    id: item.listing_id,
    name: item.title,
    group: item.group,
    category: item.category,
    city: item.city_raw || null,
    lat: item.serves_area ? null : item.lat,
    lng: item.serves_area ? null : item.lng,
    serves_area: item.serves_area,
    open_now: item.open_now,
    distance_m: item.serves_area ? null : item.distance_m,
  }));

  return {
    listings,
    listings_total: listings.length,
    listings_page: 1,
    listings_has_more: false,
  };
}

module.exports = {
  suggest,
  expandedCatalogSearch,
  queryVariants,
  looksLikeAddressOrZip,
  editDistanceBounded,
  SYNONYMS,
};
