// ============================================================
// PLACE INTELLIGENCE SERVICE
//
// Composes the PlaceIntelligence section-envelope contract (W0.1) for
// a claimed home by REUSING existing data services — it does not
// re-implement any provider fetching:
//   Today              providerOrchestrator.getHubToday (weather/AQI/alerts)
//   Risk & Readiness   neighborhoodProfileService.fetchFloodZone (FEMA flood,
//                      for the home's own point)
//   Your Block         neighborhoodProfileService (Census tract context)
//                      + NeighborhoodPreview table (k-anon density bucket)
//   Your Home (Band B) propertyIntelligenceService.getProfile: the county
//                      record or a copy the Home already holds; with neither
//                      and no household facts, `unavailable` (never a 500)
//   Money Signals      Current household/month SQL snapshot (peer comparison)
//
// Every section degrades INDEPENDENTLY: a thrown/failed source yields
// that section's `error`/`unavailable` status — it never fails the
// whole response, and a public-data section that runs past its time
// budget can't hold it up. Bands are respected: Band B/C/D are gated by tier
// (derived from the caller's home access), Band A is always visible.
//
// See docs/design/place + the product design doc §8.2 / §8.3 / §9.
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { encodeGeohash } = require('../utils/geohash');
const { NON_RESIDENT_ROLES, UNPROVEN_SOURCES, resolveHomeRole } = require('../utils/homeAccessPolicy');
const claimsConfig = require('../config/householdClaims');
const claimsPolicy = require('./homeClaimRoutingService');
const { checkHomePermission, fastVerified, fastVerifyOn } = require('../utils/homePermissions');
const homeListService = require('./homeListService');
const mailVendorService = require('./addressValidation/mailVendorService');
const {
  PLACE_SECTION_IDS,
  PLACE_SECTION_META,
  serializePlaceSection,
  serializePlaceIntelligence,
} = require('../serializers/placeIntelligenceSerializer');

const providerOrchestrator = require('./context/providerOrchestrator');
const neighborhoodProfileService = require('./ai/neighborhoodProfileService');
const propertyIntelligenceService = require('./ai/propertyIntelligenceService');
const placeSectionAdapters = require('./placeSectionAdapters');
const addressCalendarService = require('./addressCalendarService');
const { getHomePrivacy } = require('./homePrivacyService');
const { buildGoodDayTiles } = require('./goodDayEngine');
const { getDensityBucket } = require('./place/densityReader');
const { resolveHouse, houseFromEstimate } = require('./place/houseShape');
const { getSystemsLedger } = require('./homeSystemsService');
const nfipPremiumService = require('./nfipPremiumService');
const { isConnecticutPlanningRegion } = require('../data/connecticutTowns');
const exemptionCheckService = require('./exemptionCheckService');
const propertyRecordsConfig = require('../config/propertyRecords');
const propertyEstimates = require('./propertyRecords/estimates');
const { serializeEstimate, isThin } = require('../serializers/countyRecordSerializer');
const homeRecords = require('./propertyRecords/homeRecord');
const similarHomes = require('./propertyRecords/similarHomes');
const propertyRecordsRouter = require('./propertyRecords/router');
const homeInsuranceCheck = require('./homeInsuranceCheck');
const appealPacket = require('./appealPacket');
const { appealForState } = require('../data/appealPrograms');
const { stateCode: recordStateCode } = require('./propertyRecords/addressKey');
const recordVocabulary = require('./recordVocabulary');
const homeValueCard = require('./homeValueCard');
const areaTrend = require('./propertyRecords/areaTrend');
const realRentService = require('./realRentService');
const householdFacts = require('./householdFacts');
const { locationFromCoordinates, inferTimezone } = require('./context/locationResolver');

const HOME_SELECT =
  'id, owner_id, address, address2, city, state, zipcode, map_center_lat, map_center_lng, year_built, sq_ft, bedrooms, bathrooms, lot_sq_ft, home_type, move_in_date';
// The sections that read the property record's columns: Your home (propertyIntelligenceService.getProfile), the
// exemption check and a renter's rent sections. Those columns come with Place's row when the response can show one,
// and never reach the row the composers get, which may go into a payload.
const RECORD_SELECT = `${HOME_SELECT}, address_id, niche_data`;
const RECORD_SECTIONS = ['your_home', 'exemption_check', 'rent_band', 'real_rent'];

// k-anon density bucket labels (mirror @pantopus/types PLACE_DENSITY_LABELS).
const DENSITY_LABELS = {
  none: 'No activity shown yet',
  forming: 'Your block is starting to form',
  few: 'A few verified homes nearby',
  growing: 'Growing activity near this area',
};

// ── Trust tier from the caller's home access (§3) ────────────
// The endpoint requires home access, so the caller is claimed (T3+);
// a verified occupancy lifts them to T4.
// `fast` is homePermissions.fastVerified(access.occupancy), looked up by the caller (it is async): a claim with a
// standing fast check is Verified (FASTVERIFY), so it reads as T4 here, as isVerified says.
function resolveTier(access, fast = false) {
  if (!access || !access.hasAccess) return 'T1';
  const vs = access.occupancy && access.occupancy.verification_status;
  // Household consent and claims are verified household access, not address proof (T3, "Claimed").
  if (vs === 'verified' && !UNPROVEN_SOURCES.has(access.occupancy.verification_source)) return 'T4';
  if (fast === true) return 'T4';
  return 'T3';
}

// Guests and service providers can't verify residency (postcard, letters), so
// they get no verify prompts or verify-only locked reasons.
function nonResidentViewer(access) {
  return NON_RESIDENT_ROLES.has(resolveHomeRole(access && access.occupancy));
}

// ── Who is looking (the founder's Place rules, October 8, 2026) ──
// The role decides which sections apply at all:
//   owner        Home value and the property-tax exemption; no rent sections
//   renter       the rent band and what the block pays; no value or exemption
//   member       other household roles: public facts and the Home's facts
//   nonresident  guests and service providers: public facts only
// The stage decides what is locked: before verification (a private setup)
// the household sections wait for verifying the address by mail (for someone
// whose claim is in review, for its approval), and while ownership is pending
// the owner-only items wait for it to be confirmed.
const OWNER_ONLY_SECTIONS = new Set(['exemption_check']);
const RENTER_ONLY_SECTIONS = new Set(['rent_band', 'real_rent']);
const MONEY_SECTIONS = new Set(['bill_benchmark', 'incentives', 'rent_band', 'real_rent', 'exemption_check']);
const HOME_RECORD_SECTIONS = new Set(['your_home', 'home_systems']);
const VERIFY_BY_MAIL_REASONS = {
  your_home: "Verify your address by mail to see your home's details.",
  home_systems: "Verify your address by mail to keep your home's maintenance record.",
  bill_benchmark: "Verify your address by mail to compare your bills with homes near you.",
  exemption_check: 'Verify your address by mail to check for property-tax exemptions.',
  real_rent: 'Verify your address by mail to see what your block actually pays.',
};
// With home_fast_verify on for the viewer (FASTVERIFY), a fast check opens these, so the words don't say mail.
const VERIFY_FAST_REASONS = {
  your_home: "Verify you live here to see your home's details.",
  home_systems: "Verify you live here to keep your home's maintenance record.",
  bill_benchmark: 'Verify you live here to compare your bills with others near you.',
  exemption_check: 'Verify you live here to check for property-tax exemptions.',
  real_rent: 'Verify you live here to see what others near you pay.',
};
// While postcards can't go out (a hosted server without Lob), the locks don't promise mail.
const NOT_BY_MAIL_REASON = 'Available once your address is verified.';
const verifyReason = (id, fastWords = false) => (fastWords ? VERIFY_FAST_REASONS[id]
  : mailVendorService.canSendPostcards() ? VERIFY_BY_MAIL_REASONS[id] : NOT_BY_MAIL_REASON);
const OWNERSHIP_PENDING_REASON = 'Available once your ownership is confirmed.';
const CLAIM_REVIEW_REASON = 'Available once your claim is approved.';
const VALUE_FIELDS = ['estimated_value', 'value_low', 'value_high', 'assessed_value', 'value_source', 'value_title', 'value_card'];

function resolveViewer(access, tier, ownershipPending) {
  const base = (access && (access.effective_role_base || access.role_base)) || null;
  let role = 'member';
  if (nonResidentViewer(access)) role = 'nonresident';
  else if ((access && access.isOwner) || base === 'owner' || ownershipPending) role = 'owner';
  else if (base === 'lease_resident') role = 'renter';
  const stage = tier === 'T4' ? 'verified' : tier === 'T3' ? 'claimed' : 'setup';
  const ownership = access && access.isOwner ? 'confirmed' : role === 'owner' ? 'pending' : 'none';
  return { role, stage, ownership };
}

function sectionApplies(id, viewer) {
  if (viewer.role === 'nonresident') return !MONEY_SECTIONS.has(id) && !HOME_RECORD_SECTIONS.has(id);
  if (viewer.role === 'member') return !MONEY_SECTIONS.has(id);
  if (OWNER_ONLY_SECTIONS.has(id)) return viewer.role === 'owner';
  if (RENTER_ONLY_SECTIONS.has(id)) return viewer.role === 'renter';
  return true;
}

/**
 * One true line about this home for an owner who hasn't verified the address yet (propertyRecords/similarHomes.js):
 * how the county's value compares with similar houses on the street, from the copy the Home already holds, so no
 * lookup is made for a locked section. Never a dollar figure. It leads the locked Your home card, where the comparison
 * itself shows once the address is verified and the ownership confirmed. Null when there is nothing to say.
 */
async function similarHomesTeaser(recordRow) {
  try {
    const { data: stored } = await recordRow();
    const found = stored ? await similarHomes.forHome(stored, await homeRecords.liveCopy(stored)) : null;
    return found ? similarHomes.teaser(found) : null;
  } catch (err) {
    logger.warn('placeIntelligence: similar homes teaser failed', { error: err.message });
    return null;
  }
}

/**
 * The property tax check: the county's value beside similar houses on the street, and for a home above them, how its
 * state says a value is reviewed (data/appealPrograms.js). From the copy the Home holds. `on` says whether the Home
 * Money Check is switched on for the home's county, which is also where the insurance check introduces itself.
 */
/** The packet's web page: a full https address for the phones, or the page's own path where this server's web isn't https (a local rig). */
function appealPacketLink(homeId) {
  const web = String(process.env.PUBLIC_WEB_URL || process.env.APP_URL || 'https://pantopus.com').trim().replace(/\/+$/, '');
  return web.startsWith('https://') ? `${web}/app/homes/${homeId}/appeal-packet` : `/homes/${homeId}/appeal-packet`;
}

async function propertyTaxCheck(recordRow, userId, surface) {
  const { data: stored } = await recordRow();
  const copy = stored ? await homeRecords.liveCopy(stored) : null;
  const on = Boolean(copy && propertyRecordsRouter.similarHomesFor(copy.jurisdiction));
  const found = copy ? await similarHomes.forHome(stored, copy) : null;
  if (!found) return { on, cards: [] };
  const card = { ...similarHomes.card(found), source: homeRecords.provenanceOf(copy).label };
  // Above similar homes: how the state says a value is reviewed, in its own words, with its page.
  const appeal = found.stance === 'above' ? appealForState(recordStateCode(stored.state)) : null;
  if (appeal) {
    card.notes = [...card.notes, appeal.note];
    card.action = { label: `Official page: ${appeal.source.name}`, url: appeal.source.url };
  }
  // The packet to file it oneself, where the county is switched on for it and this home has what its state's boards go by, or
  // this owner has already bought it. It is on the web, so a phone opens the page there.
  const packet = await appealPacket.card(stored, appealPacket.SELLS_ON.has(surface) ? appealPacketLink(stored.id) : null, userId).catch((err) => {
    logger.warn('placeIntelligence: appeal packet card failed', { error: err.message });
    return null;
  });
  return { on, cards: packet ? [card, packet] : [card] };
}

/**
 * The Home Money Check's cards for the money page, the confirmed owner's: the property tax check, then the home
 * insurance check (homeInsuranceCheck.js), which is the household's own policy page as the assistant read it. Each
 * check stands alone: one that fails or has nothing to say is no card, and the other still shows.
 */
async function ownerMoneyCards(recordRow, { home, userId, surface }) {
  const taxRead = propertyTaxCheck(recordRow, userId, surface).catch((err) => {
    logger.warn('placeIntelligence: property tax check failed', { error: err.message });
    return { on: false, cards: [] };
  });
  // Read beside the tax check, so the second card costs the page no time of its own.
  const insuranceRead = homeInsuranceCheck.forHome({ homeId: home.id, userId, timeZone: placeTimeZone(home), invited: taxRead.then((tax) => tax.on) }).catch((err) => {
    logger.warn('placeIntelligence: insurance check failed', { error: err.message });
    return [];
  });
  const [tax, insurance] = await Promise.all([taxRead, insuranceRead]);
  return [...tax.cards, ...insurance];
}

// A claim still in progress: not decided, withdrawn or merged into another.
const isOpenClaim = (claim) => (claimsConfig.flags.v2ReadPaths
  ? claimsPolicy.isClaimActiveRecord(claim) : claimsPolicy.isLegacyStateActive(claim.state));

// The viewer's own pending ownership of this Home (a pending owner row or an
// ownership claim still in progress). A renter's residency document is not
// one: it never makes them an owner. A failed read counts as none.
async function hasPendingOwnership(homeId, userId) {
  try {
    const [owners, claims] = await Promise.all([
      supabaseAdmin.from('HomeOwner').select('id').eq('home_id', homeId).eq('subject_type', 'user')
        .eq('subject_id', userId).eq('owner_status', 'pending').limit(1),
      supabaseAdmin.from('HomeOwnershipClaim').select('id, state, claim_phase_v2, merged_into_claim_id')
        .eq('home_id', homeId).eq('claimant_user_id', userId).neq('claim_type', 'resident'),
    ]);
    if ((owners.data || []).length) return true;
    return (claims.data || []).some(isOpenClaim);
  } catch (err) {
    logger.warn('placeIntelligence: pending ownership read failed', { homeId, error: err.message });
    return false;
  }
}

// Which claims of the viewer's own on this Home are open: an ownership claim, a
// renter's residency document, or both. Throws when the claims can't be read.
async function openClaims(homeId, userId) {
  const { data, error } = await supabaseAdmin.from('HomeOwnershipClaim')
    .select('id, claim_type, state, claim_phase_v2, merged_into_claim_id')
    .eq('home_id', homeId).eq('claimant_user_id', userId);
  if (error) throw new Error(error.message || 'Could not read claims');
  const open = (data || []).filter(isOpenClaim);
  return { ownership: open.some((claim) => claim.claim_type !== 'resident'), residency: open.some((claim) => claim.claim_type === 'resident') };
}

async function hasOpenClaim(homeId, userId) {
  const open = await openClaims(homeId, userId);
  return open.ownership || open.residency;
}

// Who may read a Home's Place sections (GET /api/homes/:id/intelligence and the
// assistant's place read). The household reads them with its own access. The
// person who set the Home up privately, and someone whose claim on it is still
// open, get its public view (T1): public facts, the household's sections locked.
// Null for anyone else, and for a claim on a closed Home (frozen, disputed,
// archived or merged). `privateSetup` is the access state a private setup was
// let in on, for the route's re-check.
async function readAccess(homeId, userId) {
  const access = await checkHomePermission(homeId, userId, 'home.view');
  if (access.hasAccess) return { access, privateSetup: null, claimant: false };
  let state;
  try {
    state = await homeListService.readAccessState(homeId, userId);
  } catch (err) {
    // A deleted Home is nobody's: refused like any other, not a "please retry" that can never work.
    if (await homeListService.homeDeleted(err, homeId)) return null;
    throw err;
  }
  if (state.mode === 'private_setup') return { access, privateSetup: state, claimant: false };
  if (!state.blocked && await hasOpenClaim(homeId, userId)) return { access, privateSetup: null, claimant: true };
  return null;
}

// ── Band × tier → section access (§9.2) ──────────────────────
function bandAccess(band, tier) {
  if (band === 'A') return 'available';
  if (band === 'B' || band === 'C') return tier === 'T3' || tier === 'T4' ? 'available' : 'locked';
  if (band === 'D') return tier === 'T4' ? 'available' : 'locked';
  return 'locked';
}

// ── Location → geohash-6 (matches NeighborhoodPreview / BillBenchmark) ──
function homeLatLng(home) {
  if (home.map_center_lat == null || home.map_center_lng == null
    || String(home.map_center_lat).trim() === '' || String(home.map_center_lng).trim() === '') return null;
  const lat = Number(home.map_center_lat);
  const lng = Number(home.map_center_lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng };
  return null;
}

// The Home's IANA time zone from its coordinates (the same inference Today uses), or null without them.
function placeTimeZone(home) {
  const ll = homeLatLng(home);
  return ll ? inferTimezone(ll.lat, ll.lng, null) : null;
}

// ── Provider value → contract union mappers (best-effort) ────
const CONDITION_CODES = new Set([
  'clear', 'partly_cloudy', 'cloudy', 'fog', 'rain', 'snow', 'sleet', 'thunderstorm', 'wind',
]);
// Every provider code lands in its own family, however the provider spells it: WeatherKit sends
// "mostlyclear" and "wintrymix", Open-Meteo "mostly_clear". Flurries and a blizzard are snow, a
// wintry mix is sleet, a hurricane or tornado is a storm, smoke and dust veil the sky like fog.
// Before, those and WeatherKit's "mostlyclear" fell through to 'clear' and drew a plain sunny sky.
function mapConditionCode(code) {
  const raw = String(code || '').toLowerCase();
  if (CONDITION_CODES.has(raw)) return raw;
  const c = raw.replace(/[^a-z]/g, '');
  const has = (...words) => words.some((word) => c.includes(word));
  if (has('thunder', 'storm', 'hurricane', 'tornado')) return 'thunderstorm';
  if (has('sleet', 'hail', 'wintry', 'rainandsnow')) return 'sleet';
  if (has('snow', 'flurr', 'blizzard')) return 'snow';
  if (has('rain', 'drizzle', 'shower')) return 'rain';
  if (has('fog', 'mist', 'haze', 'smok', 'dust')) return 'fog';
  if (has('partly', 'mostlysunny', 'mostlyclear')) return 'partly_cloudy';
  if (has('cloud', 'overcast')) return 'cloudy';
  if (has('wind')) return 'wind';
  return 'clear';
}

function mapAqiCategory(category) {
  const c = String(category || '').toLowerCase();
  if (c.includes('hazard')) return 'hazardous';
  if (c.includes('very')) return 'very_unhealthy';
  if (c.includes('sensitive')) return 'unhealthy_sensitive';
  if (c.includes('unhealthy')) return 'unhealthy';
  if (c.includes('moderate')) return 'moderate';
  if (c.includes('good')) return 'good';
  return 'good';
}

const AQI_CATEGORY_LABELS = {
  good: 'Good',
  moderate: 'Moderate',
  unhealthy_sensitive: 'Unhealthy for sensitive groups',
  unhealthy: 'Unhealthy',
  very_unhealthy: 'Very unhealthy',
  hazardous: 'Hazardous',
};
const AQI_HEALTH_MESSAGES = {
  good: 'Air quality is good. A fine day to be active outdoors.',
  moderate: 'Air quality is acceptable. Unusually sensitive people should consider limiting prolonged exertion.',
  unhealthy_sensitive: 'Sensitive groups should limit time outdoors. It is fine for most people.',
  unhealthy: 'Limit time outdoors, especially if you are sensitive.',
  very_unhealthy: 'Avoid prolonged time outdoors.',
  hazardous: 'Stay indoors and keep windows closed where possible.',
};

// NWS names every product by its level ("Dense Fog Advisory", "Flood Watch", "Winter Storm Warning"), and
// that is the level people read; the CAP severity is about the hazard ("Severe" for a thunderstorm watch).
// The event name decides when it carries a level; the severity only when it doesn't.
function mapAlertSeverity(sev, event = '') {
  const name = String(event || '').trim().toLowerCase();
  if (/\bwarning$/.test(name)) return 'warning';
  if (/\bwatch$/.test(name)) return 'watch';
  if (/\b(advisory|statement)$/.test(name)) return 'advisory';
  const s = String(sev || '').toLowerCase();
  if (s.includes('warn') || s.includes('severe') || s.includes('extreme')) return 'warning';
  if (s.includes('watch')) return 'watch';
  return 'advisory';
}

// The original bulletin's own fields for an alert's full detail (null when the provider doesn't say).
function alertDetail(a) {
  const text = (value) => (typeof value === 'string' && value.trim() ? value : null);
  return {
    sent: text(a.sent),
    effective: text(a.effective),
    expires: text(a.bulletin_expires),
    sender_name: text(a.sender_name) || text(a.source),
    area: text(a.area),
    original_description: text(a.full_description),
    original_instruction: text(a.full_instruction),
    details_url: text(a.details_url),
  };
}

// FEMA zone → qualitative risk.
function floodInSfha(zone) {
  const z = String(zone || '').toUpperCase();
  return z.startsWith('A') || z.startsWith('V');
}
// `subtype`: FEMA's ZONE_SUBTY. Zone X is shaded (moderate) or not (minimal) only by its subtype; Zone D is a place FEMA
// hasn't studied, and open water is neither, so both are 'undetermined' (the apps draw an unknown level as the zone).
function floodRiskLevel(zone, subtype = null) {
  const z = String(zone || '').trim().toUpperCase();
  if (floodInSfha(z)) return 'high';
  if (z === 'D' || z === 'OPEN WATER') return 'undetermined';
  if (z.includes('0.2') || z.includes('X500') || z.includes('SHADED') || z === 'B') return 'moderate';
  if (z === 'X' && /0\.2\s*PCT|1 PCT|LEVEE/i.test(String(subtype || ''))) return 'moderate';
  return 'minimal';
}


function censusSummary(profile) {
  const parts = [];
  if (profile.median_year_built) parts.push(`most homes here were built around ${profile.median_year_built}`);
  if (profile.median_home_value) {
    parts.push(`the typical one is valued near $${Math.round(profile.median_home_value).toLocaleString('en-US')}`);
  }
  if (!parts.length) return 'Census tract context for your area.';
  return `${parts.join(', and ')}.`.replace(/^./, (m) => m.toUpperCase());
}

// ════════════════════════════════════════════════════════════
// Section composers — each returns an array of serialized
// envelopes and NEVER throws (failures degrade to a per-section
// error/unavailable status).
// ════════════════════════════════════════════════════════════

// Number(null) and Number('') are both 0, which is finite — so a plain
// Number.isFinite check silently turns a missing reading into a real 0°F.
// Anything not already a usable number becomes null here.
function finiteNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// The contract's hourly strip wants { time, temp_f, condition_code,
// precip_chance, wind_mph }; the provider speaks { datetime_utc, temp_f,
// condition_code, precip_chance_pct, wind_mph }. Rows without a usable
// timestamp or temperature are dropped rather than rendered as gaps in the strip.
function mapWeatherHours(hourly) {
  if (!Array.isArray(hourly)) return [];
  const out = [];
  for (const h of hourly) {
    if (!h || !h.datetime_utc) continue;
    const tempF = finiteNumber(h.temp_f);
    if (tempF === null) continue;
    out.push({
      time: h.datetime_utc,
      temp_f: tempF,
      condition_code: mapConditionCode(h.condition_code),
      // The contract types this as a non-null number, so the rendered strip
      // keeps 0. The ENGINE input below deliberately keeps null instead —
      // that is where an absent probability was being read as "dry".
      precip_chance: finiteNumber(h.precip_chance_pct) ?? 0,
      // null when the provider gave no speed: unknown, never "calm".
      wind_mph: finiteNumber(h.wind_mph),
    });
  }
  return out;
}

// Both providers report where the wind comes FROM as a 16-point compass
// label ("SW"); anything else reads as unknown.
const COMPASS_POINTS = new Set([
  'N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
  'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW',
]);
function compassOrNull(direction) {
  const d = String(direction || '').trim().toUpperCase();
  return COMPASS_POINTS.has(d) ? d : null;
}

// The contract types high_f/low_f as non-null numbers, so a day missing
// either bound is dropped rather than emitted with a hole in it.
function mapWeatherDays(daily) {
  if (!Array.isArray(daily)) return [];
  const out = [];
  for (const d of daily) {
    if (!d || !d.date) continue;
    const highF = finiteNumber(d.high_f);
    const lowF = finiteNumber(d.low_f);
    if (highF === null || lowF === null) continue;
    out.push({
      date: d.date,
      condition_code: mapConditionCode(d.condition_code),
      high_f: highF,
      low_f: lowF,
      precip_chance: finiteNumber(d.precip_chance_pct) ?? 0,
    });
  }
  return out;
}

// AirNow reports the pollutant as a display name ("PM2.5", "O3"); the
// contract wants a stable machine token.
const POLLUTANT_TOKENS = {
  'pm2.5': 'pm25',
  pm25: 'pm25',
  pm10: 'pm10',
  o3: 'ozone',
  ozone: 'ozone',
  no2: 'no2',
  so2: 'so2',
  co: 'co',
};
function mapDominantPollutant(pollutant) {
  const raw = String(pollutant || '').trim().toLowerCase();
  if (!raw) return null;
  return POLLUTANT_TOKENS[raw] || raw.replace(/[^a-z0-9]+/g, '');
}

// NOAA carries both a description (≤500 chars) and a protective-action
// instruction (≤300). The instruction is the actionable half, so it is
// kept rather than dropped — but never at the cost of the description.
function alertBody(a) {
  const description = String(a.description || '').trim();
  const instruction = String(a.instruction || '').trim();
  if (description && instruction) return `${description}\n\n${instruction}`;
  return description || instruction || String(a.title || '');
}

// The verdict engine wants the provider's richer hourly rows — wind and,
// where the provider supplies it, per-hour feels-like — which the narrower
// contract strip drops. Same source array, one extra projection.
/** Sunrise and sunset per local date, so a run window keeps to daylight. */
function engineSun(daily) {
  if (!Array.isArray(daily)) return [];
  return daily
    .filter((d) => d && d.date && d.sunrise_utc && d.sunset_utc)
    .map((d) => ({ date: d.date, sunrise_utc: d.sunrise_utc, sunset_utc: d.sunset_utc }));
}

function engineHours(hourly) {
  if (!Array.isArray(hourly)) return [];
  const out = [];
  for (const h of hourly) {
    if (!h || !h.datetime_utc) continue;
    const tempF = finiteNumber(h.temp_f);
    if (tempF === null) continue;
    out.push({
      time: h.datetime_utc,
      temp_f: tempF,
      feels_like_f: finiteNumber(h.feels_like_f),
      wind_mph: finiteNumber(h.wind_mph),
      precip_chance: finiteNumber(h.precip_chance_pct),
    });
  }
  return out;
}

// Provider identity is independent of the live/cache transport marker.
function todayProviderLabel(provider) {
  switch (provider) {
    case 'WEATHERKIT': return 'Apple WeatherKit';
    case 'OPEN_METEO': return 'Open-Meteo';
    case 'NOAA': return 'National Weather Service';
    default: return 'Source unavailable';
  }
}

// AirNow's NowCast is hourly; a reading older than this reads as stale.
const AQI_STALE_MS = 3 * 60 * 60 * 1000;

// Shared Today envelope builder. `weather` / `aqi` are the Hub-shaped
// blocks (or null → unavailable); `alerts` is an array (or null →
// unavailable; an EMPTY array is still "ready": "No active alerts").
// `aqiMissing` says why `aqi` is null: 'error' when the provider failed
// (a retryable error, never a coverage claim), 'no_reading' when it answered
// with no monitor near the point, otherwise unknown. `weatherMissing` and
// `alertsMissing` = 'error' do the same for those two.
// `hub` / `home` feed the good-day verdicts and are absent for the
// anonymous point snapshot (that section then reads unavailable and the
// preview simply does not list it).
function buildTodayEnvelopes({
  weather, aqi, aqiMissing = null, weatherMissing = null, alerts, alertsMissing = null, goodDayMissing = null,
  weatherProvider, alertsProvider, asOf = null, alertsCheckedAt = null, hub = null, home = null,
}) {
  const out = [];

  if (weather) {
    out.push(serializePlaceSection('weather', {
      access: 'available',
      asOf,
      source: todayProviderLabel(weatherProvider),
      data: {
        current_temp_f: weather.current_temp_f,
        condition_code: mapConditionCode(weather.condition_code),
        condition_label: weather.condition_label,
        feels_like_f: weather.feels_like_f ?? null,
        high_f: weather.high_f,
        low_f: weather.low_f,
        wind_mph: finiteNumber(weather.wind_mph),
        wind_direction: compassOrNull(weather.wind_direction),
        hourly: mapWeatherHours(weather.hourly),
        daily: mapWeatherDays(weather.daily),
      },
    }));
  } else {
    out.push(serializePlaceSection('weather', {
      access: 'available', status: weatherMissing === 'error' ? 'error' : 'unavailable',
    }));
  }

  if (aqi) {
    const category = mapAqiCategory(aqi.category);
    // The reading's own hour, not the fetch time, so an old reading never
    // looks current.
    const observedMs = aqi.observed_at ? Date.parse(aqi.observed_at) : NaN;
    const observed = Number.isFinite(observedMs);
    out.push(serializePlaceSection('air_quality', {
      access: 'available',
      asOf: observed ? aqi.observed_at : asOf,
      ...(observed && Date.now() - observedMs > AQI_STALE_MS ? { status: 'stale' } : {}),
      // Names the monitor (it can be miles away) or the model estimate.
      ...(aqi.source_label ? { source: aqi.source_label } : {}),
      ...(aqi.is_estimate ? { coverage: 'partial' } : {}),
      data: {
        index: aqi.index,
        category,
        category_label: aqi.category || AQI_CATEGORY_LABELS[category],
        dominant_pollutant: mapDominantPollutant(aqi.dominant_pollutant ?? aqi.pollutant),
        health_message: aqi.is_estimate
          ? `${AQI_HEALTH_MESSAGES[category]} No monitor reports near this address, so this is NOAA's forecast model estimate.`
          : AQI_HEALTH_MESSAGES[category],
      },
    }));
  } else if (aqiMissing === 'error') {
    out.push(serializePlaceSection('air_quality', { access: 'available', status: 'error' }));
  } else {
    out.push(serializePlaceSection('air_quality', {
      access: 'available',
      status: 'unavailable',
      unavailableReason: aqiMissing === 'no_reading' ? 'No air quality monitor reports near this address.' : null,
    }));
  }

  if (Array.isArray(alerts)) {
    const active = alerts.map((a) => ({
      id: String(a.id),
      event: a.title,
      severity: mapAlertSeverity(a.severity, a.title),
      headline: a.headline || a.title,
      description: alertBody(a),
      onset: a.starts_at || null,
      ends: a.ends_at || null,
      ...alertDetail(a),
    }));
    // As of when the alert list was read from its provider, so "checked 9:41 AM" is that read.
    out.push(serializePlaceSection('alerts', {
      access: 'available', asOf: alertsCheckedAt || asOf, source: todayProviderLabel(alertsProvider), status: 'ready', data: { active },
    }));
  } else {
    out.push(serializePlaceSection('alerts', {
      access: 'available', status: alertsMissing === 'error' ? 'error' : 'unavailable',
    }));
  }

  // Verdicts, derived from what the two sections above already fetched —
  // no additional provider call. Omitted entirely when the forecast is
  // thin enough that every answer would be a guess.
  const goodDay = hub && hub.weather
    ? buildGoodDayTiles({
      // The engine reads the provider's richer hourly rows (wind, and
      // feels-like where the provider supplies it), not the narrower
      // contract shape.
      weather: {
        hourly: engineHours(hub.weather.hourly),
        daily: mapWeatherDays(hub.weather.daily),
        sun: engineSun(hub.weather.daily),
      },
      aqi: hub.aqi
        ? {
          index: hub.aqi.index,
          category_label: hub.aqi.category || AQI_CATEGORY_LABELS[mapAqiCategory(hub.aqi.category)],
        }
        : null,
      timezone: (hub.location && hub.location.timezone) || null,
      homeType: home && home.home_type,
    })
    : null;

  if (goodDay) {
    out.push(serializePlaceSection('good_day_to', { access: 'available', asOf, data: goodDay }));
  } else {
    out.push(serializePlaceSection('good_day_to', {
      access: 'available', status: goodDayMissing === 'error' ? 'error' : 'unavailable',
    }));
  }

  return out;
}

// The hub payload is fetched ONCE in composeHomeIntelligence and passed
// down (it used to be re-fetched per composer; the memo never absorbed it).
async function composeToday(userId, home, hub) {
  const located = Boolean(hub) && !(hub.location && hub.location.source === 'none');
  // A provider that failed or ran out of its time (getHubToday's providerBudgetMs) is a retryable error on its own
  // card ("Couldn't load this · Try again"), as on the preview, never "not available for your area".
  const failed = new Set(located ? (hub.meta && hub.meta.partial_failures) || [] : []);
  // An alerts list is only an all-clear when the alerts fetch worked. On a failed fetch the orchestrator still returns
  // `alerts: []` (with 'alerts' in meta.partial_failures), and its empty result (no location, or an unexpected error)
  // never asked a provider; both read as "No active alerts" before.
  const alertsChecked = located && !failed.has('alerts');
  return buildTodayEnvelopes({
    weather: hub && hub.weather ? hub.weather : null,
    weatherMissing: failed.has('weather') ? 'error' : null,
    // "Good day to…" is read from the same forecast.
    goodDayMissing: failed.has('weather') ? 'error' : null,
    aqi: hub && hub.aqi ? hub.aqi : null,
    aqiMissing: located ? (failed.has('aqi') ? 'error' : 'no_reading') : null,
    alerts: alertsChecked ? (hub.alerts || []) : null,
    alertsMissing: failed.has('alerts') ? 'error' : null,
    weatherProvider: hub?.meta?.section_providers?.weather,
    alertsProvider: hub?.meta?.section_providers?.alerts,
    asOf: (hub && hub.fetched_at) || null,
    alertsCheckedAt: hub?.meta?.alerts_checked_at || null,
    hub,
    home,
  });
}

// Settles with the provider's answer, or rejects once `ms` has passed. The
// provider call itself keeps running and fills its cache for the next look.
function withinBudget(promise, ms) {
  if (!(ms > 0)) return promise;
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('over budget')), ms);
    if (timer && typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Each provider-backed section's time budget, on the anonymous preview and
// a saved home's Place alike (PLACE_PREVIEW_SECTION_BUDGET_MS, default 3.5 s).
const DEFAULT_SECTION_BUDGET_MS = 3500;

function sectionBudgetMs() {
  const n = Number(process.env.PLACE_PREVIEW_SECTION_BUDGET_MS);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_SECTION_BUDGET_MS;
}

// A lookup a section can ship without (NFIP premiums beside the flood zone)
// ends a little before the section's budget does, as Ballot's boundary lookup
// does, so the section still has time to answer with what it has.
function supportingLookupMs(budgetMs) {
  return budgetMs > 0 ? Math.max(Math.floor(budgetMs / 2), budgetMs - 500) : null;
}

// Race a composer against the budget. On timeout OR rejection the
// fallback envelopes are returned; the composer itself keeps running so
// its read-through cache still fills.
function withBudget(run, ms, fallback) {
  let timer = null;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(fallback()), ms);
    if (timer && typeof timer.unref === 'function') timer.unref();
  });
  const attempt = Promise.resolve()
    .then(run)
    .then(
      (value) => { clearTimeout(timer); return Array.isArray(value) ? value : fallback(); },
      () => { clearTimeout(timer); return fallback(); },
    );
  return Promise.race([attempt, timeout]);
}

// A section that ran out of time or failed is a retryable error ("Couldn't
// load this · Try again" on every client), not "not available for your area":
// the source covers the point, it just didn't answer in time, and its fetch
// keeps running, so a retry a moment later usually finds it cached.
const failedSections = (ids, tier = 'T1') =>
  () => ids.map((id) => serializePlaceSection(id, {
    access: bandAccess(PLACE_SECTION_META[id].band, tier), status: 'error',
  }));

// Today for a POINT (no user, no home) — the anonymous preview's daily
// snapshot. Calls the same providers the Hub uses, straight from a
// lat/lng; each degrades on its own. Never throws.
//
// `budgetMs` (the preview's per-section budget) applies to each provider on
// its own, so one slow source fails only its own section: on October 8 the
// Weather Service's alerts hung until their 5 s timeout and took weather and
// air quality down with them. A provider that failed or ran out of time reads
// as a retryable error, never as "not available for your area".
async function composeTodayForPoint(lat, lng, { budgetMs = null } = {}) {
  // Required lazily: the providers pull in WeatherKit's JWT/logger chain,
  // which the dashboard route's test harness doesn't load — and the
  // preview is the only caller that needs them from here.
  const { fetchWeather } = require('./context/weatherProvider');
  const { fetchAQI } = require('./context/aqiProvider');
  const { fetchAlerts } = require('./context/alertsProvider');
  const [weatherResult, aqiResult, alertsResult] = await Promise.allSettled([
    withinBudget(fetchWeather(lat, lng), budgetMs),
    withinBudget(fetchAQI(lat, lng), budgetMs),
    withinBudget(fetchAlerts(lat, lng), budgetMs),
  ]);
  const w = weatherResult.status === 'fulfilled' ? weatherResult.value : null;
  const a = aqiResult.status === 'fulfilled' ? aqiResult.value : null;
  const al = alertsResult.status === 'fulfilled' ? alertsResult.value : null;

  const weather = w && w.current && w.source !== 'error'
    ? {
        current_temp_f: w.current.temp_f ?? null,
        condition_code: w.current.condition_code,
        condition_label: w.current.condition_label,
        feels_like_f: w.current.feels_like_f ?? null,
        high_f: (w.daily && w.daily[0] && w.daily[0].high_f) ?? null,
        low_f: (w.daily && w.daily[0] && w.daily[0].low_f) ?? null,
        wind_mph: w.current.wind_mph ?? null,
        wind_direction: w.current.wind_direction ?? null,
        hourly: w.hourly,
        daily: w.daily,
      }
    : null;
  const aqi = a && a.aqi != null
    ? {
      index: a.aqi,
      category: a.category,
      dominant_pollutant: a.pollutant,
      observed_at: a.observed_at ?? null,
      source_label: a.source_label ?? null,
      is_estimate: a.is_estimate === true,
    }
    : null;
  const aqiMissing = !a || a.source === 'error' || a.source === 'unavailable' ? 'error' : 'no_reading';
  const alerts = al && al.source !== 'error' && Array.isArray(al.alerts)
    ? al.alerts.map((x) => ({
        id: x.id,
        title: x.event || x.headline,
        severity: x.severity,
        headline: x.headline,
        description: x.description,
        instruction: x.instruction,
        starts_at: x.onset,
        ends_at: x.expires,
        sent: x.sent,
        effective: x.effective,
        bulletin_expires: x.bulletin_expires,
        sender_name: x.sender_name,
        area: x.area,
        full_description: x.full_description,
        full_instruction: x.full_instruction,
        details_url: x.details_url,
        source: x.source,
      }))
    : null;

  return buildTodayEnvelopes({
    weather,
    aqi,
    aqiMissing,
    weatherMissing: !w || w.source === 'error' ? 'error' : null,
    alerts,
    alertsMissing: !al || al.source === 'error' ? 'error' : null,
    weatherProvider: w?.provider,
    alertsProvider: al?.provider,
    asOf: (w && w.fetchedAt) || (a && a.fetchedAt) || new Date().toISOString(),
    alertsCheckedAt: (alerts && al.fetchedAt) || null,
  });

}

// heat_cold needs the same temperature forecast the Today group fetches.
//
// It used to call getHubToday itself on the assumption that the 2-minute
// memo would absorb it. It does not: the cache entry is written only after
// the whole pipeline completes, and the composers run inside one
// Promise.all, so both calls always missed and every request made two full
// provider round-trips. The hub payload is now fetched ONCE in
// composeHomeIntelligence and passed down, still loading: the card's heat
// reads don't need it, so only its freeze half waits for the forecast.
// The weather section's provider, as the Heat & cold card credits it.
const WEATHER_SOURCE_LABELS = { WEATHERKIT: 'Apple Weather', OPEN_METEO: 'Open-Meteo' };

async function composeHeatCold(home, hubPromise) {
  const forecast = Promise.resolve(hubPromise).then((hub) => {
    const provider = hub && hub.meta && hub.meta.section_providers && hub.meta.section_providers.weather;
    return hub && hub.weather
      ? {
        hourly: mapWeatherHours(hub.weather.hourly),
        daily: mapWeatherDays(hub.weather.daily),
        timezone: (hub.location && hub.location.timezone) || null,
        source_label: WEATHER_SOURCE_LABELS[provider] || null,
      }
      : null;
  });

  const sections = await placeSectionAdapters.composeHeatCold(home, forecast);
  // With no forecast because the weather provider failed or ran out of time,
  // the card is a retryable error like the weather card, not "No temperature
  // forecast for this area".
  const hub = await hubPromise;
  const weatherFailed = Boolean(hub && hub.meta && (hub.meta.partial_failures || []).includes('weather'));
  return weatherFailed
    ? sections.map((s) => (s.status === 'unavailable' ? { ...s, status: 'error', unavailable_reason: null } : s))
    : sections;
}

// Wedge Phase 2 (D6) — the address calendar. Never throws; a home with no
// city/state (or no rules in scope yet) is `unavailable`, not an error.
// `countyReads` is the request's shared county-rules read (see composeHomeIntelligence).
async function composeAddressCalendar(home, countyReads) {
  if (!home || !home.state || !home.city) {
    return [serializePlaceSection('address_calendar', {
      status: 'unavailable',
      unavailableReason: 'We need this home\'s city to look up its calendar.',
    })];
  }
  try {
    const data = await addressCalendarService.composeForHome(home, { countyReads });
    if (!data.rule_count) {
      // Where towns or counties set the tax dates, say where to look.
      const taxNote = addressCalendarService.taxDateGuidance(home.state);
      const base = home.id
        ? `No calendar for ${home.city} yet. Set your pickup day and it starts here.`
        : `No public calendar for ${home.city} yet.`;
      return [serializePlaceSection('address_calendar', {
        status: 'unavailable',
        unavailableReason: taxNote ? `${base} ${taxNote}` : base,
      })];
    }
    return [serializePlaceSection('address_calendar', { asOf: new Date().toISOString(), data })];
  } catch (err) {
    logger.warn('placeIntelligence: address_calendar failed', { homeId: home.id, error: err.message });
    return [serializePlaceSection('address_calendar', { status: 'error' })];
  }
}

// A cached NFIP benchmark as the flood section ships it.
function nfipPayload(benchmark, scope) {
  return {
    scope,
    policy_count: benchmark.data.policy_count,
    premium_p25: benchmark.data.premium_p25,
    premium_median: benchmark.data.premium_median,
    premium_p75: benchmark.data.premium_p75,
    full_risk_median: benchmark.data.full_risk_median ?? null,
    window_months: benchmark.data.window_months,
    coverage: benchmark.data.coverage,
    as_of: benchmark.fetchedAt || null,
  };
}

// The tract to read NFIP premiums for. OpenFEMA still files Connecticut
// policies under the eight old counties (09001–09015), but the geocoder
// now places a Connecticut home in a planning region (09110–09190). The
// 2022 change kept the tract codes, so the home's town names the old county
// and the tract keeps its six digits. Null when the town can't be read.
async function nfipTractId(home, tractId) {
  const id = String(tractId);
  if (!isConnecticutPlanningRegion(id.slice(0, 5))) return id;
  const legacy = await placeSectionAdapters.connecticutLegacyCounty(home);
  return legacy ? `${legacy.county_fips}${id.slice(5)}` : null;
}

// Flood: FEMA's zone at the home's own map point, asked directly and
// alongside the Census tract lookup (as Scout does). It used to come from the
// tract's cached neighborhood profile, so it waited for the Census geocoder
// before FEMA was even asked, one point's zone stood for every home in the
// tract for 90 days, and a FEMA timeout read "not available" for a day.
// FEMA's answer is kept 90 days per point (readResponse).
async function composeFlood(home, budgetMs = null) {
  const ll = homeLatLng(home);
  if (!ll) return [serializePlaceSection('flood', { access: 'available', status: 'unavailable' })];
  const zoneLookup = neighborhoodProfileService.fetchFloodZone(ll.lat, ll.lng, { throwOnFailure: true });
  // The NFIP figures also need the tract. They're optional, so a slow Census
  // geocoder costs the figures, not the zone.
  const premiums = withinBudget(floodPremiums(home, ll, zoneLookup), supportingLookupMs(budgetMs))
    .catch(() => null);
  let zone;
  try {
    zone = await zoneLookup;
  } catch (err) {
    // FEMA didn't answer: retryable, and asked again on the next load.
    logger.warn('placeIntelligence: flood zone lookup failed', { homeId: home.id, error: err.message });
    return [serializePlaceSection('flood', { access: 'available', status: 'error' })];
  }
  if (!zone || !zone.flood_zone) {
    return [serializePlaceSection('flood', { access: 'available', status: 'unavailable' })];
  }
  return [serializePlaceSection('flood', {
    access: 'available',
    // FEMA couldn't be asked again: the zone it gave before, marked as older.
    status: zone.stale ? 'stale' : 'ready',
    asOf: zone.fetched_at || null,
    data: {
      zone: zone.flood_zone,
      zone_label: `Zone ${zone.flood_zone}`,
      risk_level: floodRiskLevel(zone.flood_zone, zone.flood_zone_subtype),
      in_sfha: floodInSfha(zone.flood_zone),
      insurance_required: floodInSfha(zone.flood_zone),
      plain_meaning: zone.flood_zone_description || '',
      ...(await premiums),
    },
  })];
}

// Wave 2 — what flood policies here actually COST: the tract's NFIP
// premium benchmark, cache-only (the nfipTractWarm job owns the slow
// OpenFEMA fetch; a miss marks the tract pending and ships nothing).
// Optional field: absent while warming/suppressed, so older clients
// and thin tracts degrade to today's zone-only card. Read only for a
// point FEMA placed in a zone.
async function floodPremiums(home, ll, zoneLookup) {
  try {
    const [zone, tract] = await Promise.all([
      // A failed zone lookup is the flood section's to report.
      zoneLookup.catch(() => null),
      neighborhoodProfileService.geocodeToTractCached(ll.lat, ll.lng),
    ]);
    if (!zone || !zone.flood_zone || !tract || !tract.tractId) return null;
    const tractId = await nfipTractId(home, tract.tractId);
    const nfip = tractId ? await nfipPremiumService.getTractBenchmark(tractId) : { status: 'unavailable' };
    if (nfip.status === 'ready') return { nfip: nfipPayload(nfip, 'tract') };
    if (nfip.status === 'suppressed') {
      // Too few policies in the tract to compare: the county's, labeled
      // county-wide. A separate field, so builds that call every
      // benchmark "your census tract" never show a county one.
      const county = await nfipPremiumService.getCountyBenchmark(tractId.slice(0, 5));
      if (county.status === 'ready') return { nfip_area: nfipPayload(county, 'county') };
    }
  } catch (err) {
    logger.warn('placeIntelligence: nfip benchmark failed', { homeId: home.id, error: err.message });
  }
  return null;
}

// Homes here: the Census tract's medians. Only the tract and its figures are
// asked for: the whole neighborhood profile also waits for FEMA and gives the
// street address to Walk Score, and this card shows nothing from either.
async function composeCensusContext(home) {
  const ll = homeLatLng(home);
  let profile = null;
  if (ll) {
    try {
      profile = await neighborhoodProfileService.getTractMedians(ll.lat, ll.lng);
    } catch (err) {
      logger.warn('placeIntelligence: census medians failed', { homeId: home.id, error: err.message });
      return [serializePlaceSection('census_context', { access: 'available', status: 'error' })];
    }
  }

  if (profile && (profile.median_year_built != null || profile.median_home_value != null)) {
    return [serializePlaceSection('census_context', {
      access: 'available',
      asOf: profile.cached_at || null,
      data: {
        median_year_built: profile.median_year_built ?? null,
        median_home_value: profile.median_home_value ?? null,
        tract_name: profile.tract_id ? `Census tract ${profile.tract_id}` : null,
        summary: censusSummary(profile),
      },
    })];
  }
  return [serializePlaceSection('census_context', { access: 'available', status: 'unavailable' })];
}

async function composeDensity(home) {
  const ll = homeLatLng(home);
  if (!ll) return [serializePlaceSection('block_density', { access: 'available', status: 'unavailable' })];

  try {
    const geohash = encodeGeohash(ll.lat, ll.lng, 6);
    // Goes through the audited k-anon helper rather than a second inline
    // copy of the same flooring. Two implementations of one privacy
    // primitive is itself a leak — the same cell reporting different
    // buckets on two surfaces narrows the count by comparison.
    // The raw count never leaves the reader.
    const { bucket } = await getDensityBucket(geohash);
    return [serializePlaceSection('block_density', {
      access: 'available',
      data: { bucket, label: DENSITY_LABELS[bucket] },
    })];
  } catch (err) {
    logger.warn('placeIntelligence: density failed', { homeId: home.id, error: err.message });
    return [serializePlaceSection('block_density', { access: 'available', status: 'error' })];
  }
}

// Where the your_home facts came from, said plainly: the household's own
// entries are never labeled as county records. Profiles cached before
// `county_record` existed keep the default label.
function yourHomeProvenance(profile) {
  if (profile.source === 'fallback') return { source: 'Details your household entered', coverage: 'partial' };
  // A record that names its source is never labeled as ATTOM's.
  if (profile.provenance) return { source: profile.provenance.publisher };
  const ownFacts = Array.isArray(profile.household_fields) && profile.household_fields.length > 0;
  if (profile.county_record === false) {
    // ATTOM answered with a value model or the ZIP trend only.
    return {
      source: ownFacts ? 'Details your household entered · value estimate from ATTOM' : 'Value estimate · ATTOM',
      coverage: 'partial',
    };
  }
  if (ownFacts) return { source: 'County records · ATTOM, with details your household entered', coverage: 'partial' };
  return {};
}

// A first lookup runs in the background (it never holds Place); the card
// fills in when the record lands, as the Home's change signal re-reads Place
// on every app.
const YOUR_HOME_LOOKING_UP = "Looking up this home's county record. It fills in here by itself.";
const VALUE_FRESH_MS = propertyIntelligenceService.CACHE_TTL_DAYS * 24 * 60 * 60 * 1000;

async function composeYourHome(home, tier, viewerAccess, wantsRecordVocabulary, recordRow, attomReads) {
  const access = bandAccess('B', tier);
  if (access === 'locked') {
    return [serializePlaceSection('your_home', {
      access: 'locked',
      unavailableReason: "Claim your place to see your home's exact details and value.",
    })];
  }
  let result = null;
  try {
    // With no index, getProfile never reaches the record's lookup, so this visit is counted here.
    if (!propertyRecordsConfig.enabled()) homeRecords.noteLookup('home', homeRecords.homeAddress(home), null);
    const { data: row } = await recordRow();
    result = await propertyIntelligenceService.getProfile(home.id, { home: row, reads: attomReads });
  } catch (err) {
    logger.warn('placeIntelligence: propertyIntelligence failed', { homeId: home.id, error: err.message });
    return [serializePlaceSection('your_home', { access, status: 'error' })];
  }
  const profile = result && result.profile;
  if (!profile || result.source === 'error') {
    return [serializePlaceSection('your_home', { access, status: 'unavailable' })];
  }
  // Nothing from the county yet and no facts the household entered (the kind
  // of home alone is Add Home's default): say the record is on its way, or (a
  // lookup that just failed) offer Try again.
  const nothingYet = profile.source === 'fallback'
    && !(profile.household_fields || []).some((field) => field !== 'property_type');
  // No record to show, and the address has several homes: someone who can change this Home is asked which is theirs.
  const unitQuestion = profile.source === 'fallback' && viewerAccess?.permissions?.includes('home.edit')
    ? await homeRecords.unitQuestion(home)
    : null;
  // The value card is the confirmed owner's, and nobody else's read waits on its area figures.
  const neighborhood = wantsRecordVocabulary && viewerAccess?.isOwner && profile.area ? await areaTrend.neighborhood(profile.area) : null;
  const ownerValueCard = async () => (wantsRecordVocabulary && viewerAccess?.isOwner && profile.area
    ? homeValueCard.build(profile, { trend: await areaTrend.lookup(profile.area), lookup: result.lookup, neighborhood })
    : null);
  // No record of this home: the labeled estimates, never in a field below. New builds draw them; the sky's outline
  // uses the footprint on every build that gets this section's data.
  // Beside a county's record with no year built or no size they stay, for the rows it doesn't answer.
  const onRecord = profile.provenance ? { year_built: profile.year_built, living_sqft: profile.sqft ?? profile.size_on_record, bedrooms: profile.bedrooms } : null;
  const wantsFloor = onRecord ? isThin(onRecord) : profile.source === 'fallback' && result.lookup !== 'pending';
  const floor = wantsFloor ? await propertyEstimates.forHome(home) : null;
  const floorEstimate = floor ? serializeEstimate(floor, home, onRecord || {}) : null;
  const estimateData = floorEstimate ? { title: floorEstimate.sections[0].title, rows: floorEstimate.sections[0].rows, note: floorEstimate.sections[0].note, footer: floorEstimate.footer } : null;
  if (nothingYet && estimateData && wantsRecordVocabulary) {
    return [serializePlaceSection('your_home', {
      access,
      status: 'ready',
      // Its own sources, never the section's default, which names county records.
      source: floorEstimate.footer,
      data: {
        year_built: null, sqft: null, bedrooms: null, bathrooms: null, lot_sqft: null, home_type: profile.property_type ?? null,
        estimated_value: null, value_low: null, value_high: null, assessed_value: null,
        house: resolveHouse(houseFromEstimate(floor.structure), home.home_type),
        ...recordVocabulary.placeValueFields(profile, await ownerValueCard()),
        estimate: estimateData,
      },
    })];
  }
  if (nothingYet && !process.env.ATTOM_API_KEY && result.lookup !== 'pending' && !neighborhood) {
    return [serializePlaceSection('your_home', {
      access,
      status: 'unavailable',
      unavailableReason: `${unitQuestion ? `${unitQuestion.label} ` : ''}We can't read county property records yet, so exact details and value aren't shown here.`,
    })];
  }
  if (nothingYet && result.lookup === 'pending') {
    return [serializePlaceSection('your_home', { access, status: 'unavailable', unavailableReason: YOUR_HOME_LOOKING_UP })];
  }
  if (nothingYet && result.lookup === 'failed') {
    return [serializePlaceSection('your_home', { access, status: 'error' })];
  }
  // A value estimate past its 30 days (ATTOM had nothing newer, or the refresh
  // is still running) is kept and shown with its own date, to whoever sees it.
  const valueAge = Date.now() - Date.parse(profile.value_as_of);
  // A county's value keeps its own date: an annual roll isn't out of date at 30 days.
  const oldValue = !profile.provenance && Boolean(viewerAccess && viewerAccess.isOwner) && profile.estimated_value != null && valueAge >= VALUE_FRESH_MS;
  const valueCard = await ownerValueCard();

  return [serializePlaceSection('your_home', {
    access,
    asOf: (oldValue ? profile.value_as_of : profile.cached_at) || null,
    // 'cache_stale' = ATTOM was unreachable and an expired row served
    // instead (database-first resilience) — surfaced as a stale envelope.
    status: result.source === 'cache_stale' || oldValue ? 'stale' : 'ready',
    ...yourHomeProvenance(profile),
    ...(wantsRecordVocabulary && profile.provenance ? { provenance: profile.provenance } : {}),
    // The apps draw this line in place of the source's, so it says both.
    ...(wantsRecordVocabulary && unitQuestion ? { provenance: { ...unitQuestion, label: `${unitQuestion.label} ${yourHomeProvenance(profile).source}.` } } : {}),
    data: {
      year_built: profile.year_built ?? null,
      sqft: profile.sqft ?? null,
      bedrooms: profile.bedrooms ?? null,
      bathrooms: profile.bathrooms ?? null,
      lot_sqft: profile.lot_sqft ?? null,
      home_type: profile.property_type ?? null,
      estimated_value: profile.estimated_value ?? null,
      value_low: profile.value_range_low ?? null,
      value_high: profile.value_range_high ?? null,
      assessed_value: profile.assessed_value ?? null,
      // The home's outline for the Today sky: the county record's, with the
      // kind of home the household chose over it.
      house: resolveHouse(profile.house || houseFromEstimate(floor?.structure), home.home_type),
      ...(wantsRecordVocabulary ? recordVocabulary.placeValueFields(profile, valueCard) : {}),
      ...(wantsRecordVocabulary && estimateData ? { estimate: estimateData } : {}),
    },
  })];
}

// Bill types worth comparing against neighbors. Deliberately the
// area-service bills only: rent and mortgage are wildly home-specific, so
// a peer comparison tells the resident nothing useful (and rent already
// has its own `rent_band` section from HUD FMRs). HOA and insurance are
// property-specific for the same reason.
const BENCHMARKABLE_BILL_TYPES = ['electric', 'gas', 'water', 'sewer', 'trash', 'internet', 'cable'];

const BILL_LABELS = {
  electric: 'electric',
  gas: 'gas',
  water: 'water',
  sewer: 'sewer',
  trash: 'trash',
  internet: 'internet',
  cable: 'cable',
};

/**
 * Pick which bill to benchmark.
 *
 * This used to be hardcoded to `electric` on BOTH reads, while the refresh
 * job has always grouped by bill_type — so benchmarks for gas, water,
 * internet and the rest were computed and then ignored. A resident whose
 * only logged bill was internet saw "unavailable" on a block that had an
 * internet benchmark sitting right there.
 *
 * Preference order, most useful first:
 *   1. a type where the resident has bills AND the block has a band — the
 *      only state that can show a comparison, which is the whole point;
 *   2. otherwise the band backed by the largest cohort (most reliable);
 *   3. otherwise nothing.
 */
function pickBillType(benchmarkRows, ownBillTypes) {
  const byType = new Map();
  for (const row of benchmarkRows) {
    if (!BENCHMARKABLE_BILL_TYPES.includes(row.bill_type)) continue;
    const entry = byType.get(row.bill_type) || { rows: [], households: 0 };
    entry.rows.push(row);
    entry.households = Math.max(entry.households, Number(row.household_count) || 0);
    byType.set(row.bill_type, entry);
  }
  if (byType.size === 0) return null;

  const comparable = [...byType.entries()].filter(([type]) => ownBillTypes.has(type));
  const pool = comparable.length ? comparable : [...byType.entries()];

  pool.sort((a, b) => b[1].households - a[1].households);
  const [type, entry] = pool[0];
  return { type, rows: entry.rows };
}

async function composeBillBenchmark(home, access, userId) {
  // SQL resolves the authoritative geometry, with map-center fallback only
  // when geometry is absent. Missing coordinates yield no peer cohort.
  let snapshot;
  try {
    const { getHomeBillComparison } = require('./homeBillComparisonService');
    snapshot = await getHomeBillComparison(home.id, userId, 'USD');
  } catch (err) {
    logger.warn('placeIntelligence: current bill comparison failed', { homeId: home.id, errorCode: err.code });
    return [serializePlaceSection('bill_benchmark', { access: 'available', status: 'error' })];
  }
  const peers = snapshot.peer_months.filter(row => row.household_count >= 10);
  const canReadOwnBills = access?.hasAccess === true && access.permissions?.includes('finance.view') === true && snapshot.can_view_finance;
  const ownByType = new Map();
  if (canReadOwnBills) {
    for (const row of snapshot.own_months) {
      if (!BENCHMARKABLE_BILL_TYPES.includes(row.bill_type)) continue;
      const months = ownByType.get(row.bill_type) || new Map();
      months.set(row.month, row.amount); ownByType.set(row.bill_type, months);
    }
  }
  const comparableTypes = new Set(peers.filter(row => ownByType.get(row.bill_type)?.has(row.month)).map(row => row.bill_type));
  const picked = pickBillType(peers, comparableTypes);
  if (!picked) {
    // Say why, instead of a bare "unavailable": the comparison waits for
    // enough neighbors (no count — small cohorts stay undisclosed).
    return [serializePlaceSection('bill_benchmark', {
      access: 'available',
      status: 'unavailable',
      unavailableReason: 'Not enough households near you have shared bills yet. Comparisons start once 10 nearby households share the same kind of bill.',
    })];
  }
  const own = ownByType.get(picked.type);
  const common = own ? picked.rows.filter(row => own.has(row.month)) : [];
  const selected = common.length ? common : picked.rows;
  const amounts = selected.map(row => row.avg_amount);
  const rounded = amount => Math.round((amount + Number.EPSILON) * 100) / 100;
  const bandLow = Math.min(...amounts), bandHigh = Math.max(...amounts);
  const bandMid = amounts.reduce((sum, amount) => sum + amount, 0) / amounts.length;
  const yourAmount = common.length ? rounded(common.reduce((sum, row) => sum + own.get(row.month), 0) / common.length) : null;
  const periods = selected.map(row => row.month).sort();
  const periodLabel = `${selected.length} ${common.length ? 'matching ' : ''}month${selected.length === 1 ? '' : 's'} · ${periods[0]}${periods.length > 1 ? ' to ' + periods.at(-1) : ''} · USD`;

  const label = BILL_LABELS[picked.type] || picked.type;
  let comparison = 'typical';
  let comparisonPct = 0;
  let summary;
  if (yourAmount != null && bandMid > 0) {
    comparisonPct = Math.round(((yourAmount - bandMid) / bandMid) * 100);
    comparison = comparisonPct > 5 ? 'higher' : comparisonPct < -5 ? 'lower' : 'typical';
    const dir = comparison === 'higher' ? 'above' : comparison === 'lower' ? 'below' : 'in line with';
    summary = comparison === 'typical' ? `Your ${label} bills are in line with the comparison average` : `Your ${label} bills average ${Math.abs(comparisonPct)}% ${dir} the comparison average`;
  } else {
    summary = `Nearby ${label} bills average about $${Math.round(bandMid).toLocaleString('en-US')}/mo`;
  }

  return [serializePlaceSection('bill_benchmark', {
    access: 'available',
    data: {
      utility: picked.type,
      your_amount: yourAmount,
      band_low: bandLow,
      band_high: bandHigh,
      comparison,
      comparison_pct: comparisonPct,
      period: periodLabel,
      summary,
    },
  })];
}

// ── home_systems (Band C — the household's own record) ───────
// A system's last service, from the Home's maintenance log (Home tools → Maintenance): the newest completed
// entry whose category is that system's. Only these three categories name one system; "plumbing" could be the
// water heater or the sewer line, so those systems (and windows) have no service record here.
const SERVICE_CATEGORY_SYSTEMS = { hvac: 'hvac', roof: 'roof', electrical: 'electrical_panel' };

async function lastServiceBySystem(homeId) {
  const { data, error } = await supabaseAdmin
    .from('HomeMaintenanceLog')
    .select('category, task, performed_at')
    .eq('home_id', homeId)
    .eq('status', 'completed')
    .in('category', Object.keys(SERVICE_CATEGORY_SYSTEMS))
    .order('performed_at', { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);
  const out = {};
  for (const row of data || []) {
    const key = SERVICE_CATEGORY_SYSTEMS[row.category];
    const date = String(row.performed_at || '').slice(0, 10);
    if (!key || out[key] || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    out[key] = { date, source_label: 'Your maintenance log', title: row.task || null };
  }
  return out;
}

// The first section in Band C, so it is also the first thing on this
// endpoint that the trust ladder actually gates: `bandAccess` returns
// 'locked' below T3, and the client renders the locked card.
async function composeHomeSystems(home, tier, viewerAccess = null) {
  const access = bandAccess('C', tier);
  if (access !== 'available') {
    return [serializePlaceSection('home_systems', {
      access,
      status: 'unavailable',
      unavailableReason: 'Claim this home to keep its maintenance record.',
    })];
  }

  try {
    // Service dates only for someone who may read the maintenance log; for anyone else the field is left out.
    const seesLog = Boolean(viewerAccess && viewerAccess.hasAccess
      && (viewerAccess.permissions || []).includes('maintenance.view'));
    const [ledger, service] = await Promise.all([
      getSystemsLedger(home),
      seesLog ? lastServiceBySystem(home.id).catch((err) => {
        logger.warn('placeIntelligence: maintenance log read failed', { homeId: home.id, error: err.message });
        return null;
      }) : null,
    ]);
    if (!ledger) {
      return [serializePlaceSection('home_systems', { access, status: 'unavailable' })];
    }
    if (service) ledger.systems = ledger.systems.map((system) => ({ ...system, last_service: service[system.key] || null }));
    return [serializePlaceSection('home_systems', { access, data: ledger })];
  } catch (err) {
    logger.warn('placeIntelligence: home_systems failed', { homeId: home.id, error: err.message });
    return [serializePlaceSection('home_systems', { access, status: 'error' })];
  }
}

// ════════════════════════════════════════════════════════════
// exemption_check (Wave 2) — homestead exemption on the parcel line
// ════════════════════════════════════════════════════════════
// Band B like your_home: the answer lives on the exact parcel's
// assessor record. The service returns an honesty ladder
// (on_file / none_on_file / unknown, or not_checked when no parcel line
// was read); this maps its reasons onto the designed copy. Each reason
// says why the parcel wasn't checked — never that the area has no
// records, since a missing provider key is ours, not the county's.
const EXEMPTION_UNAVAILABLE_COPY = {
  ATTOM_NOT_CONFIGURED: "We can't read county exemption records yet, so we can't tell what's on file for this parcel.",
  ATTOM_UNAVAILABLE: "County exemption records aren't reachable right now, so we can't tell what's on file.",
  NO_PARCEL_MATCH: "We couldn't match this address to a county parcel record, so we can't tell what's on file.",
  NO_PROPERTY_FOUND: "We couldn't match this address to a county parcel record, so we can't tell what's on file.",
  LOOKUP_PENDING: "Checking the county's records for this parcel. This fills in by itself.",
};

// The Home's bedrooms, baths and size as its other screens show them (householdFacts.shownColumns), for a renter's
// rent band and block rent. The composers' row leaves niche_data out, so it comes from the record's row; a failed
// read keeps the row as it is.
async function withShownColumns(home, recordRow) {
  try {
    const { data: stored, error } = await recordRow();
    if (error || !stored) return home;
    const row = { ...home, niche_data: stored.niche_data };
    return { ...home, ...householdFacts.shownColumns(row, await homeRecords.liveCopy(row)) };
  } catch (err) {
    logger.warn('placeIntelligence: Home facts read failed', { homeId: home.id, error: err.message });
    return home;
  }
}

// Real Rent Benchmark (Wave 3) — what verified neighbors on this
// geohash-6 block actually pay, as opposed to `rent_band`'s HUD
// county-wide estimate. Band D: only a proven resident sees it,
// because only proven residents build it.
//
// Three honest states, and the middle one is the product:
//   locked   — not verified here yet;
//   building — verified, but the block is under the k>=10 floor. The
//              payload carries the PROGRESS (4 of 10 shared), which is
//              what the Block Founders meter and its invite CTA read;
//   ready    — the quartile band, plus the viewer's own standing when
//              they have contributed.
async function composeRealRent(home, tier, userId, canVerify = true, fastWords = false) {
  const access = bandAccess('D', tier);
  if (access === 'locked') {
    return [serializePlaceSection('real_rent', {
      access: 'locked',
      unavailableReason: canVerify ? verifyReason('real_rent', fastWords) : 'Shared with the verified residents of this block.',
    })];
  }
  try {
    const benchmark = await realRentService.getBlockBenchmark({ home, userId });
    if (!benchmark) {
      return [serializePlaceSection('real_rent', {
        access,
        status: 'unavailable',
        unavailableReason: 'We could not place this home on a block yet.',
      })];
    }

    if (benchmark.status === 'building') {
      // NOT an error and NOT empty: a real, true statement about the
      // block's progress toward its own benchmark.
      return [serializePlaceSection('real_rent', {
        access,
        status: 'partial',
        data: {
          state: 'building',
          reports: benchmark.reports,
          needed: benchmark.needed,
          your_rent: benchmark.your_rent,
          scope: null,
          bedrooms: null,
          sample_size: null,
          rent_p25: null,
          rent_median: null,
          rent_p75: null,
          standing: null,
          // "other homes": the viewer's own report is deliberately not
          // in the sample, so counting it here would overstate progress.
          summary: benchmark.reports === 0
            ? `Be the first: ${benchmark.needed} other verified homes on your block unlock what people here really pay.`
            : `${benchmark.reports} of ${benchmark.needed} other verified homes on your block have shared their rent.`,
        },
      })];
    }

    const scopeLabel = benchmark.scope === 'bedrooms' && benchmark.bedrooms != null
      ? (benchmark.bedrooms === 0 ? 'studios' : `${benchmark.bedrooms}-bedroom homes`)
      : 'homes of all sizes';
    const summary = `${benchmark.sample_size} other verified ${scopeLabel} on your block pay a median of $${benchmark.rent_median.toLocaleString('en-US')}/mo.`;

    return [serializePlaceSection('real_rent', {
      access,
      status: 'ready',
      data: {
        state: 'ready',
        reports: benchmark.sample_size,
        needed: realRentService.K_MIN,
        scope: benchmark.scope,
        bedrooms: benchmark.bedrooms,
        sample_size: benchmark.sample_size,
        rent_p25: benchmark.rent_p25,
        rent_median: benchmark.rent_median,
        rent_p75: benchmark.rent_p75,
        your_rent: benchmark.your_rent,
        standing: benchmark.standing,
        summary,
      },
    })];
  } catch (err) {
    logger.warn('placeIntelligence: real_rent failed', { homeId: home.id, error: err.message });
    return [serializePlaceSection('real_rent', { access, status: 'error' })];
  }
}

async function composeExemptionCheck(home, tier, wantsRecordVocabulary, recordRow, attomReads) {
  const access = bandAccess('B', tier);
  if (access === 'locked') {
    return [serializePlaceSection('exemption_check', {
      access: 'locked',
      unavailableReason: 'Claim your place to check for property-tax exemptions on file.',
    })];
  }
  try {
    // The check answers from the county record the Home stores. The composers'
    // row leaves niche_data out, so it comes from the record's row, for this
    // section only; without it the check asked ATTOM again and rewrote the
    // record on every load.
    const { data: stored, error } = await recordRow();
    if (error) throw error;
    const result = await exemptionCheckService.getExemptionCheck({
      ...home, niche_data: stored ? stored.niche_data : null, address_id: stored ? stored.address_id : null,
    }, { reads: attomReads });
    if (result.status === 'partial') {
      // not_checked: only the state's program is shown, so it is the source.
      return [serializePlaceSection('exemption_check', {
        access,
        status: 'partial',
        data: result.data,
        source: result.data.state_program.source_name || null,
        coverage: 'partial',
        unavailableReason: EXEMPTION_UNAVAILABLE_COPY[result.unavailableReason] || null,
      })];
    }
    if (result.status !== 'ready') {
      return [serializePlaceSection('exemption_check', {
        access,
        status: result.status === 'error' ? 'error' : 'unavailable',
        unavailableReason: EXEMPTION_UNAVAILABLE_COPY[result.unavailableReason] || null,
      })];
    }
    return [serializePlaceSection('exemption_check', {
      access,
      status: 'ready',
      data: result.data,
      // A record that names its source is never labeled as ATTOM's.
      ...(result.provenance ? { source: result.provenance.publisher } : {}),
      ...(wantsRecordVocabulary && result.provenance ? { provenance: result.provenance } : {}),
    })];
  } catch (err) {
    logger.warn('placeIntelligence: exemption_check failed', { homeId: home.id, error: err.message });
    return [serializePlaceSection('exemption_check', { access, status: 'error' })];
  }
}

// ════════════════════════════════════════════════════════════
// composeHomeIntelligence — the full grouped response
// ════════════════════════════════════════════════════════════

// Which launch-set sections each wired composer produces, so a
// `?sections=` subset request only runs (and only pays for) the
// composers it actually needs.
//
// Still BUILD_PENDING: `incentives` only (DSIRE's API is license-gated;
// curated federal copy would rot).
//
// `budget`: a section that can wait on an outside source, including weather,
// county calendar lookup and ATTOM property records. A provider's longer
// timeout must not hold the whole dashboard beyond its section budget.
// Household-only sections read our own data.
const COMPOSER_SECTIONS = [
  { ids: ['weather', 'air_quality', 'alerts', 'good_day_to'], budget: true, run: async ({ home, userId, hubPromise }) => composeToday(userId, home, await hubPromise) },
  { ids: ['sunrise_sunset'], budget: true, run: ({ home }) => placeSectionAdapters.composeSunriseSunset(home) },
  // A claimant gets the public calendar: without the Home id, the household's own pickup day isn't loaded.
  { ids: ['address_calendar'], budget: true, run: ({ home, claimant, countyReads }) => composeAddressCalendar(claimant ? { ...home, id: null } : home, countyReads) },
  { ids: ['flood'], budget: true, run: ({ home, budgetMs }) => composeFlood(home, budgetMs) },
  { ids: ['census_context'], budget: true, run: ({ home }) => composeCensusContext(home) },
  { ids: ['heat_cold'], budget: true, run: ({ home, hubPromise }) => composeHeatCold(home, hubPromise) },
  { ids: ['seismic'], budget: true, run: ({ home }) => placeSectionAdapters.composeSeismic(home) },
  { ids: ['wildfire'], budget: true, run: ({ home }) => placeSectionAdapters.composeWildfire(home) },
  { ids: ['lead_radon'], budget: true, run: ({ home }) => placeSectionAdapters.composeLeadRadon(home) },
  { ids: ['drinking_water'], budget: true, run: ({ home }) => placeSectionAdapters.composeDrinkingWater(home) },
  { ids: ['environmental_hazards'], budget: true, run: ({ home }) => placeSectionAdapters.composeEnvironmentalHazards(home) },
  { ids: ['block_density'], run: ({ home }) => composeDensity(home) },
  { ids: ['your_home'], budget: true, run: ({ home, tier, access, wantsRecordVocabulary, recordRow, attomReads }) => composeYourHome(home, tier, access, wantsRecordVocabulary, recordRow, attomReads) },
  { ids: ['home_systems'], run: ({ home, tier, access }) => composeHomeSystems(home, tier, access) },
  { ids: ['bill_benchmark'], run: ({ home, access, userId }) => composeBillBenchmark(home, access, userId) },
  { ids: ['exemption_check'], budget: true, run: ({ home, tier, wantsRecordVocabulary, recordRow, attomReads }) => composeExemptionCheck(home, tier, wantsRecordVocabulary, recordRow, attomReads) },
  { ids: ['rent_band'], budget: true, run: async ({ rentHome }) => placeSectionAdapters.composeRentBand(await rentHome) },
  { ids: ['real_rent'], run: async ({ rentHome, tier, userId, access, fastWords }) => composeRealRent(await rentHome, tier, userId, !nonResidentViewer(access), fastWords) },
  { ids: ['civic_districts'], budget: true, run: ({ home, ballot }) => placeSectionAdapters.composeCivicDistricts(home, { ballot }) },
  { ids: ['civic_election'], budget: true, run: ({ home, ballot, budgetMs }) => placeSectionAdapters.composeCivicElection(home, { ballot, budgetMs }) },
];

// ── Per-home privacy → the place address ref (§ homePrivacy) ──
// The endpoint is member-only, so most of the 9 Security toggles do not
// apply here by design: guest_approval / notification_previews /
// doc_lock / photo_blur / vault_auto_lock govern other surfaces, and
// member_name_visibility / activity_visibility / map_opt_out govern what
// OUTSIDERS see (this payload reaches members, and the public view a private
// setup or an open claim gets carries none of them). The one toggle that
// shapes THIS payload is `address_precision` ("Street only · hide unit
// number"): when ON, the unit (address2) is stripped from the ref.
//
// The Home.address column is often a fully-formatted geocoder string
// ("4080 NE Tacoma Ct, Camas, Washington 98607, United States"); the ref
// wants the street line, so everything after the first comma is dropped
// (serializePlaceAddressRef re-appends the city for the display label).
function buildPlaceRef(home, privacy) {
  const full = String(home.address || '');
  const street = (full.split(',')[0] || '').trim() || full;
  const unit = String(home.address2 || '').trim();
  const includeUnit = unit && !(privacy && privacy.address_precision);
  return {
    line1: includeUnit ? `${street} ${unit}` : street,
    city: home.city,
    state: home.state,
    zipcode: home.zipcode,
  };
}

/**
 * @param {object} params
 * @param {string} params.homeId
 * @param {string} params.userId
 * @param {object} params.access  Result of checkHomePermission (hasAccess, isOwner, occupancy).
 * @param {string[]} [params.sectionIds]  Optional subset of PLACE_SECTION_IDS to compose
 *                                        (already validated by the route); omitted ⇒ all.
 * @param {boolean} [params.ballot]  The request opted in to Ballot (`ballot=1`) AND `ballot_p0`
 *                                   is on for the user — decided once by the route, so the
 *                                   composers never read the flag (or the User row) themselves.
 *                                   Guests and service providers never get Ballot fields.
 * @param {boolean} [params.wantsRecordVocabulary]  The request asked for the new words (`vocabulary=2`,
 *                                                  services/recordVocabulary.js).
 * @param {boolean} [params.claimant]  The viewer only has an open claim on this Home
 *                                     (`readAccess`): the public view, about the address
 *                                     and not the household's own entries.
 * @param {string} [params.surface]  web, ios or android (utils/clientSurface.js): what a money card may link to there
 * @param {Promise<boolean>} [params.ownershipPendingRead]  hasPendingOwnership, started beside the access check.
 * @returns {Promise<object|null>} The PlaceIntelligence response, or null if the home is missing.
 * @throws When the Home couldn't be read: the apps drop their copy of a Home that is missing.
 */
// The Home row this response is composed from. The route starts it alongside
// its access check (one round trip fewer) and uses it only once access holds.
// Given the request's `sectionIds` (null: every section), the row carries the
// property record's columns when one of those sections reads them (`record`).
function readHome(homeId, { sectionIds } = {}) {
  const record = sectionIds !== undefined && (!sectionIds || sectionIds.some((id) => RECORD_SECTIONS.includes(id)));
  return Promise.resolve(supabaseAdmin
    .from('Home')
    .select(record ? RECORD_SELECT : HOME_SELECT)
    .eq('id', homeId)
    .maybeSingle())
    .then((result) => (record ? { ...result, record } : result))
    .catch((error) => ({ data: null, error }));
}

async function composeHomeIntelligence({ homeId, userId, access, sectionIds, ballot = false, wantsRecordVocabulary = false, homeRead = null, claimant = false, ownershipPendingRead = null, surface = 'web' }) {
  // Owner-only sections depend on whether the viewer's ownership is still
  // pending; read it alongside the Home. A confirmed owner's isn't, and a guest's changes nothing.
  const ownershipPending = access && (access.isOwner || nonResidentViewer(access))
    ? Promise.resolve(false) : ownershipPendingRead || hasPendingOwnership(homeId, userId);
  const { data: row, error, record } = await (homeRead || readHome(homeId));

  if (error) throw new Error(`Home read failed: ${error.message}`);
  if (!row) return null;
  // The record's sections read its columns from `recordRow`: this row when it
  // came with them, else one read for all of them. The composers get the row
  // without them.
  const { address_id: _addressId, niche_data: _nicheData, ...placeRow } = row;
  const home = record ? placeRow : row;
  let recordRead = record ? Promise.resolve({ data: row, error: null }) : null;
  const recordRow = () => (recordRead ??= Promise.resolve(supabaseAdmin.from('Home').select(RECORD_SELECT).eq('id', homeId).maybeSingle())
    .catch((err) => ({ data: null, error: err })));
  // Your home and the exemption check read the Home's ATTOM copies once between them.
  const attomReads = new Map();

  // FASTVERIFY: a claim with a standing fast check is Verified (T4) (no lookup without one).
  const fast = access && access.hasAccess ? await fastVerified(access.occupancy) : false;
  const tier = resolveTier(access, fast);
  const viewer = resolveViewer(access, tier, await ownershipPending);
  // Sections that can't apply to this viewer are left out entirely.
  const requested = new Set(
    (Array.isArray(sectionIds) && sectionIds.length ? sectionIds : PLACE_SECTION_IDS)
      .filter((id) => sectionApplies(id, viewer)),
  );
  // Before verification the household sections are locked outright, so
  // their providers (ATTOM, the household's bills) aren't asked at all.
  const setupLocked = viewer.stage === 'setup'
    ? Object.keys(VERIFY_BY_MAIL_REASONS).filter((id) => requested.has(id)) : [];
  // With home_fast_verify on for the viewer, the locked sections say "Verify you live here" instead of "by mail"
  // (FASTVERIFY). Read only when a lock that names a way to verify can show.
  const fastWords = (setupLocked.length > 0 || (tier !== 'T4' && requested.has('real_rent'))) && await fastVerifyOn(userId);

  // Compose only the composers that produce a requested section — plus the
  // home's privacy toggles — in parallel; each composer is self-contained
  // and resolves (never rejects), so one failure can't sink the response.
  const runs = COMPOSER_SECTIONS.filter(({ ids }) => ids.some((id) => requested.has(id) && !setupLocked.includes(id)));

  // The Today group and heat_cold both need the same provider payload.
  // Started ONCE here rather than inside each composer: the getHubToday memo
  // is written only after its whole pipeline completes, and the composers run
  // concurrently below, so two calls always missed the cache and doubled the
  // outbound WeatherKit/AirNow/NOAA traffic. Started, not awaited — the
  // weather pipeline runs alongside every other composer instead of in
  // front of them.
  //
  // Anchored to the REQUESTED home's coordinates: the default hub payload
  // is about wherever the viewer is (custom pin / primary home), which put
  // one city's freeze guidance on another city's dashboard. A home with no
  // coordinates gets no hub payload — its weather sections degrade to
  // unavailable rather than borrowing the viewer's city. A claimant's payload
  // is anchored to the point only, so the household's own records aren't read.
  //
  // The hub payload's calendar and the address calendar card are for the same
  // home: they share one read of its county rules (public data).
  //
  // These sections share one section budget (below), so each provider gets
  // only part of it: one that runs past that (AirNow, WeatherKit, the Weather
  // Service) fails its own card alone, as on the preview, rather than taking
  // weather, air quality, alerts and "Good day to…" down together.
  const countyReads = new Map();
  const HUB_SECTIONS = ['weather', 'air_quality', 'alerts', 'good_day_to', 'heat_cold'];
  let hubPromise = Promise.resolve(null);
  if (HUB_SECTIONS.some((id) => requested.has(id))) {
    const ll = homeLatLng(home);
    if (ll) {
      hubPromise = providerOrchestrator
        .getHubToday(userId, {
          detail: true,
          atLocation: { latitude: ll.lat, longitude: ll.lng, label: home.address || home.name, homeId: claimant ? null : home.id },
          countyReads,
          providerBudgetMs: supportingLookupMs(sectionBudgetMs()),
          // Place shows the providers' blocks only; its address calendar card reads the calendar itself.
          householdContext: false,
        })
        .catch((err) => {
          logger.warn('placeIntelligence: getHubToday failed', { userId, error: err.message });
          return null;
        });
    }
  }

  // An unreadable privacy row fails closed for the one toggle this payload
  // honors: the unit stays hidden, and the rest of Place still loads.
  // Ballot is the household's own card: "Your ballot", and "Moved this year?"
  // from the move-in date the household entered (a claimant's card leaves that
  // date out). Guests and service providers see public facts only, so they
  // keep the plain election row and districts.
  const ballotOn = Boolean(ballot) && viewer.role !== 'nonresident';
  const subject = claimant ? { ...home, move_in_date: null } : home;
  // A renter's rent band and block rent go by the Home's bedrooms as its other screens show them.
  const rentHome = viewer.role === 'renter' && propertyRecordsConfig.enabled() && (requested.has('rent_band') || requested.has('real_rent'))
    ? withShownColumns(subject, recordRow) : Promise.resolve(subject);
  // The response waits for every section, so a stalled source (the Census
  // geocoder, FEMA's flood map) held the whole Place for its 8 s cutoff. The
  // provider-backed sections get the preview's per-section budget: one that runs
  // past it is a retryable error, and its lookup keeps going to fill the
  // cache for the next look.
  const budgetMs = sectionBudgetMs();
  // Beside the composers, so the locked card's line costs the response no time of its own.
  const teaserRead = viewer.role === 'owner' && setupLocked.includes('your_home') && !claimant ? similarHomesTeaser(recordRow) : Promise.resolve(null);
  // The money page's cards ride with its sections, and only to the owner whose ownership is confirmed.
  // On the sections' budget too: the page never waits longer for a card than for the sections themselves.
  const moneyCardsRead = viewer.ownership === 'confirmed' && requested.has('exemption_check')
    ? withinBudget(ownerMoneyCards(recordRow, { home, userId, surface }), budgetMs).catch((err) => {
      logger.warn('placeIntelligence: money cards left out', { homeId, error: err.message });
      return [];
    }) : Promise.resolve([]);
  const late = [];
  // When the budget fallbacks ran (near budgetMs unless the process itself was
  // held up) and when every section had answered, for the over-budget log.
  const startedAt = Date.now();
  let firedMs = 0;
  const [privacy, ...groups] = await Promise.all([
    getHomePrivacy(homeId).catch(() => ({ address_precision: true })),
    ...runs.map(({ ids, budget, run }) => {
      const compose = () => run({ home: subject, rentHome, userId, tier, hubPromise, access, ballot: ballotOn, wantsRecordVocabulary, claimant, countyReads, budgetMs, recordRow, attomReads, fastWords });
      if (!budget) return compose();
      let over = false;
      // A section past its budget keeps running to fill its cache; its real
      // time is logged when it ends, so the slow source can be named.
      const timed = () => {
        const attempt = Promise.resolve().then(compose);
        attempt.then(
          () => { if (over) logger.warn('placeIntelligence: late section finished', { homeId, sections: ids, ms: Date.now() - startedAt }); },
          (err) => { if (over) logger.warn('placeIntelligence: late section failed', { homeId, sections: ids, ms: Date.now() - startedAt, error: err.message }); },
        );
        return attempt;
      };
      return withBudget(timed, budgetMs, () => {
        over = true;
        firedMs = Math.max(firedMs, Date.now() - startedAt);
        late.push(...ids);
        // Past its budget the ballot card still comes, from the checked
        // reference data alone (no boundary lookup or live count), so "This
        // season" stays on the page; the next load has the rest.
        const card = ballotOn && ids.includes('civic_election')
          ? placeSectionAdapters.composeCivicElectionFromReference(subject) : null;
        return card || failedSections(ids, tier)();
      });
    }),
  ]);
  if (late.length) {
    logger.warn('placeIntelligence: sections over budget', {
      homeId, sections: late, budgetMs, fired_ms: firedMs, total_ms: Date.now() - startedAt,
    });
  }

  const composed = {};
  for (const env of groups.flat()) composed[env.id] = env;
  const teaser = await teaserRead;
  for (const id of setupLocked) {
    const reason = claimant ? CLAIM_REVIEW_REASON : verifyReason(id, fastWords);
    composed[id] = serializePlaceSection(id, { access: 'locked', unavailableReason: id === 'your_home' && teaser ? `${teaser} ${reason}` : reason });
  }
  if (viewer.ownership === 'pending' && composed.exemption_check && !setupLocked.includes('exemption_check')) {
    composed.exemption_check = serializePlaceSection('exemption_check', {
      access: 'locked', unavailableReason: OWNERSHIP_PENDING_REASON,
    });
  }
  // The Home's value is the confirmed owner's; everyone else sees its facts.
  if (composed.your_home && composed.your_home.data && viewer.ownership !== 'confirmed') {
    composed.your_home = {
      ...composed.your_home,
      data: {
        ...composed.your_home.data,
        ...Object.fromEntries(VALUE_FIELDS.filter((field) => field in composed.your_home.data).map((field) => [field, null])),
      },
    };
  }

  // Emit the requested sections in canonical order; anything not yet wired
  // fills as `unavailable` so the full IA renders with section-by-section
  // degradation (turned on in later waves).
  const sections = PLACE_SECTION_IDS.filter((id) => requested.has(id)).map((id) => {
    if (composed[id]) return composed[id];
    const meta = PLACE_SECTION_META[id];
    return serializePlaceSection(id, { access: bandAccess(meta.band, tier), status: 'unavailable' });
  });

  return serializePlaceIntelligence({
    place: buildPlaceRef(home, privacy),
    tier,
    viewer,
    moneyCards: await moneyCardsRead,
    // A private setup verifies by mail too; guests and service providers can't,
    // and a claimant's next step is their claim's own.
    verifyAvailable: !claimant && (tier === 'T3' || viewer.stage === 'setup') && viewer.role !== 'nonresident',
    // Same gate as the Home detail it replaces for the movers card (home.view):
    // a private setup or another account's Home gets null.
    moveInDate: access && access.hasAccess ? home.move_in_date || null : null,
    timeZone: placeTimeZone(home),
    regionSupported: true,
    sections,
  });
}

// SavedPlace Today reuses only the public point composers. In particular its
// calendar has no Home id, so it cannot load household pickup overrides.
async function composeSavedPlaceToday(place) {
  const anchor = locationFromCoordinates({ latitude: place.latitude, longitude: place.longitude, label: place.label });
  if (!anchor) throw new Error('Saved place coordinates are unavailable');
  const address = {
    map_center_lat: anchor.latitude,
    map_center_lng: anchor.longitude,
    city: place.city,
    state: place.state,
    timezone: anchor.timezone,
  };
  // Weather, air, alerts and daylight only. A saved place has no household, so
  // it shows no address calendar: no city pickup days and no tax or council
  // dates (pilot brief WP2 and section 13).
  // Each source has the same time budget as on a Home's Place.
  const budgetMs = sectionBudgetMs();
  const sections = await Promise.all([
    composeTodayForPoint(anchor.latitude, anchor.longitude, { budgetMs }),
    withBudget(() => placeSectionAdapters.composeSunriseSunset(address), budgetMs, failedSections(['sunrise_sunset'])),
  ]);
  return serializePlaceIntelligence({
    place: { label: place.label, line1: place.label, city: place.city, state: place.state },
    tier: 'T1',
    timeZone: anchor.timezone,
    sections: sections.flat(),
  });
}

module.exports = {
  composeSavedPlaceToday,
  composeHomeIntelligence,
  // Pay & Wallet says how one bill compares, in the same numbers (services/insights/moneyPage).
  composeBillBenchmark,
  readAccess,
  // The home record page's promise names the viewer's own next step (services/homeRecord).
  hasPendingOwnership,
  hasOpenClaim,
  openClaims,
  readHome,
  composeTodayForPoint,
  // The per-section time budget, shared with the anonymous preview.
  sectionBudgetMs,
  withBudget,
  withinBudget,
  failedSections,
  // The nine weather kinds, shared with a Moment's weather stamp (moments/momentWeather.js).
  mapConditionCode,
  // Tax appeal asks the same questions of a Home (services/taxAppeal.js).
  resolveViewer,
  similarHomesTeaser,
  // Exported for unit testing.
  resolveTier,
  bandAccess,
  floodRiskLevel,
  mapAqiCategory,
  buildPlaceRef,
};
