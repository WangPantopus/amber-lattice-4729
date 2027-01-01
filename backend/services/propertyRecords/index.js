'use strict';

/**
 * Pantopus's own property lookup: an address's subject and facts from the county
 * records in the property index, answered without any outside call.
 *
 *   lookup(address)  what the record says about an address, per the identity
 *                    contract (identity.js); throws reader.StorageUnavailable
 *                    when the index can't be read just now, so callers say
 *                    "Looking up…" and keep what they have
 *   shadow(address)  the same lookup for counties being watched: logs counts,
 *                    returns nothing, never throws
 *
 * Which counties serve is the router's answer (router.js), per FIPS.
 * Addresses, record IDs and Home IDs never go in the log: county, answer, time.
 */

const crypto = require('crypto');
const logger = require('../../utils/logger');
const router = require('./router');
const counts = require('./counts');
const reader = require('./reader');
const identity = require('./identity');
const registry = require('./registry');
const { suppressionHash, addressSuppressed, parcelSuppressed } = require('./suppressions');
const { municipalRelease } = require('./format');
const { parse, otherRoadNames, otherGridRoads, sortKey, zip5, city: cityKey, stateCode, stateOfCounty } = require('./addressKey');

const MATCH_RANK = { exact: 0, building_only: 1, parcel_only: 2, ambiguous: 3, restricted: 4, unsupported: 5, stale: 6 };

/** Counties a state's file says this address can be in: by ZIP, else by city. */
function countiesFor(stateFile, zip, city) {
  return stateFile.zips?.[zip] || stateFile.cities?.[city] || [];
}

// A source can write a government where the town goes: "CITY OF MADISON" is Madison.
const townOf = (city) => String(city || '').replace(/^(?:CITY|TOWN|VILLAGE|BOROUGH) OF /, '');

/**
 * Some counties' files carry no ZIP, so their records answer for every ZIP the county reaches, and where one number and
 * street stands in two towns the other town's home could answer. When no record here says the person's ZIP or town, the
 * address registry says which ZIP the line stands in, and the identity contract decides by it as for any other county.
 * Many homes have a mailing town that isn't their city, so a different town alone changes nothing, and neither does a line
 * the registry doesn't list. The build does the same from the parcel's point (scripts/property-index/lib/address-places.cjs).
 * @returns {Promise<object[]|null>} The records, those with no ZIP given the one they stand in; null when it could be either of two places
 */
async function withListedZip(query, records, fips, state) {
  const here = query.zip ? identity.onStreet(query, records) : [];
  if (!here.length || here.some(({ address }) => address.zip || (query.city && townOf(address.city) === townOf(query.city)))) return records;
  const listings = await registry.listingsOf(state, query);
  const listed = listings.get(fips) || [];
  if (!listed.length) {
    // The registry has this line under the person's ZIP in the county next door, and not here: that's their home, and this isn't.
    const nextDoor = [...listings.values()].some((places) => places.some(({ zip }) => zip === query.zip));
    return nextDoor ? records.filter((record) => !here.includes(record)) : records;
  }
  const towns = new Set(here.map(({ address }) => townOf(address.city)).filter(Boolean));
  const inTown = listed.filter(({ city }) => towns.has(townOf(city)));
  const zips = [...new Set((inTown.length ? inTown : listed).map(({ zip }) => zip))];
  if (zips.length > 1 && zips.includes(query.zip)) return null;
  return records.map((record) => (here.includes(record) ? { ...record, address: { ...record.address, zip: zips[0] } } : record));
}

// Resolve the full county before this check, so removing a neighboring town cannot manufacture an exact match.
function exactMunicipalAnswer(answer, query, fips, county, municipality) {
  const roll = county.municipal_rolls?.[municipality];
  const record = answer.record;
  const site = record?.address;
  const unavailable = { match: 'unsupported', reason: 'no_release' };
  if (answer.match !== 'exact' || !site || !roll) return unavailable;
  if (cityKey(record.facts?.municipality) !== municipality || !query.zip || query.zip !== site.zip) return unavailable;
  const postalMatch = query.city === cityKey(site.city) && roll.postal_aliases?.includes(query.city);
  if (query.city !== municipality && !postalMatch) return unavailable;
  if (['pre', 'post', 'suffix', 'building', 'unit'].some((part) => (query[part] || '') !== (site[part] || ''))) return unavailable;
  const house = record.kind === 'property' && (record.home_type === 'house' || record.home_type === 'mobile_home');
  const condo = record.kind === 'unit' && record.home_type === 'condo' && Boolean(query.unit);
  if (!(house || condo) || (answer.building && cityKey(answer.building.facts?.municipality) !== municipality)) return unavailable;
  const scoped = municipalRelease(county, municipality);
  if (!scoped) return unavailable;
  const source = { jurisdiction: fips, municipality, county: scoped };
  if (Date.now() > Date.parse(scoped.stale_after)) return { match: 'stale', reason: 'release_past_date', ...source };
  return { ...answer, ...source };
}

/**
 * @param {object} address { line1, unit, city, state, zip }
 * @param {object} [options]
 * @param {(fips: string) => boolean} [options.serves] Which counties may answer; by default the ones that are live
 * @returns {Promise<object>} { match, jurisdiction, county, release, ... } (identity.js)
 */
async function lookup(address, { serves = router.serves } = {}) {
  const state = stateCode(address.state);
  const parsed = parse(address.line1, address.unit, { state, zip: address.zip });
  if (!parsed) return { match: 'unsupported', reason: 'unreadable_address' };
  const stateFile = await reader.stateFile(state);
  if (!stateFile) return { match: 'unsupported', reason: 'no_release' };
  const zip = zip5(address.zip);
  const counties = countiesFor(stateFile, zip, cityKey(address.city)).filter((fips) => serves(fips) && stateFile.jurisdictions[fips]);
  if (!counties.length) return { match: 'unsupported', reason: 'no_release' };

  const query = { ...parsed, zip, city: cityKey(address.city) };
  const answer = await answerAt(query, counties, stateFile);
  if (answer.match !== 'unsupported' || answer.reason !== 'no_record') return answer;
  return await onRoadByAnotherName(query, state, counties, stateFile) || answer;
}

/**
 * What a numbered road's other names answer (addressKey.js otherRoadNames and otherGridRoads), when nothing is on record at the person's line. Only where no county asked has a road by the name the
 * person used, so a house missing from a road the county has stays missing; and only when one name alone answers. Null otherwise.
 */
async function onRoadByAnotherName(query, state, counties, stateFile) {
  const others = [...otherRoadNames(query.name, state).map((name) => ({ name })), ...otherGridRoads(query)];
  if (!others.length) return null;
  const read = counties.filter((fips) => stateFile.jurisdictions[fips].status !== 'withdrawn');
  const roads = await Promise.all(read.map((fips) => reader.recordsNear(fips, stateFile.jurisdictions[fips].release, sortKey(query))));
  if (roads.some((records) => records.length)) return null;
  const answers = await Promise.all(others.map((road) => answerAt({ ...query, ...road }, counties, stateFile)));
  const found = answers.filter(({ match, reason }) => match !== 'unsupported' || reason !== 'no_record');
  return found.length === 1 ? found[0] : null;
}

/** What the counties a ZIP reaches say of one address, as addressKey.js reads it, with its `zip` and `city`. */
async function answerAt(query, counties, stateFile) {
  const answers = await Promise.all(counties.map(async (fips) => {
    const county = stateFile.jurisdictions[fips];
    const facts = { jurisdiction: fips, county };
    if (county.status === 'withdrawn') return { match: 'unsupported', reason: 'withdrawn', ...facts };
    // Past its date a county's answer can't be vouched for, unless its past_date switch keeps it answering from the
    // release it serves (router.js): homeRecord.js then says how old that release is.
    if (county.stale_after && Date.now() > Date.parse(county.stale_after) && !router.pastDateFor(fips)) return { match: 'stale', reason: 'release_past_date', ...facts };
    const suppressions = await reader.suppressions(fips);
    if (addressSuppressed(suppressions, fips, query)) return { match: 'restricted', ...facts };
    const stored = await reader.recordsAt(fips, county.release, sortKey(query));
    // Keep a protected candidate in identity resolution so removing it cannot select a different home.
    const candidates = suppressions?.parcel_hashes?.[fips]?.length
      ? stored.map(record => parcelSuppressed(suppressions, fips, record.facts?.parcel_number) ? { ...record, restricted: true } : record)
      : stored;
    const placed = await withListedZip(query, candidates, fips, stateOfCounty(fips));
    if (!placed) return { match: 'ambiguous', reason: 'two_places', ...facts };
    const records = router.listedUnitsFor(fips) ? identity.withListedUnits(placed) : placed;
    const answer = identity.resolve(query, records, {
      sharedFacts: router.sharedFactsFor(fips), protectUnitSites: identity.protectsUnitSites(fips),
    });
    const municipality = router.municipalityFor(fips);
    if (!municipality) return { ...answer, ...facts };

    return exactMunicipalAnswer(answer, query, fips, county, municipality);
  }));
  // Another county routed by this ZIP cannot disambiguate accounts at the protected unit.
  const protectedSite = answers.find((answer) => answer.reason === 'restricted_unit_site');
  if (protectedSite) {
    const { reason: _reason, ...restricted } = protectedSite;
    return restricted;
  }
  answers.sort((a, b) => MATCH_RANK[a.match] - MATCH_RANK[b.match]);
  // A ZIP across a county line: two counties each claiming this address can't both be right.
  if (answers.length > 1 && answers[0].match === answers[1].match && ['exact', 'building_only', 'parcel_only'].includes(answers[0].match)) {
    return { match: 'ambiguous', reason: 'two_counties', jurisdiction: answers[0].jurisdiction, county: answers[0].county };
  }
  // What one county's records at an address agree on says nothing about another county's records there.
  if (answers[0].agreed && answers.slice(1).some((other) => other.match !== 'unsupported')) {
    const { agreed: _agreed, ...answer } = answers[0];
    return answer;
  }
  return answers[0];
}

// One answer per address an hour is all watching needs: screens read a Home's profile far more often than that.
const SHADOW_EVERY_MS = 60 * 60 * 1000;
const SHADOW_REMEMBERED = 5000;
const shadowed = new Map();

function shadowDue(address) {
  const key = crypto.createHash('sha256').update(JSON.stringify([address.line1, address.unit, address.zip])).digest('hex');
  const now = Date.now();
  if (now - (shadowed.get(key) || 0) < SHADOW_EVERY_MS) return false;
  shadowed.delete(key);
  shadowed.set(key, now);
  if (shadowed.size > SHADOW_REMEMBERED) shadowed.delete(shadowed.keys().next().value);
  return true;
}

/** Watches a county: what the record would have answered. No facts leave this function. */
async function shadow(address) {
  if (!router.anyShadow() || !shadowDue(address)) return;
  const started = Date.now();
  try {
    const result = await lookup(address, { serves: (fips) => router.modeFor(fips) === 'shadow' });
    if (result.jurisdiction) {
      counts.noteShadow(result.jurisdiction, result.match);
      logger.info('property_records.shadow', {
        fips: result.jurisdiction,
        match: result.match,
        reason: result.reason || null,
        facts: result.record ? Object.keys(result.record.facts || {}).length : 0,
        ms: Date.now() - started,
      });
    }
  } catch (err) {
    logger.info('property_records.shadow', { match: 'unavailable', error: err.name, ms: Date.now() - started });
  }
}

module.exports = { lookup, shadow, suppressionHash, StorageUnavailable: reader.StorageUnavailable };
