/**
 * Which addresses are a government's own, and which towns are in a county (Around you's four tiers, December 2026).
 *
 * Government sites come from data/localGovernments.json (counties by FIPS, towns by state + county subdivision code,
 * incorporated places by GEOID; each site opened and checked on 2026-10-15, see its notes) and from the parts of the
 * internet only governments can register: .gov, .mil, the locality namespace under a state's .us
 * (ci.camas.wa.us, co.clark.wa.us) and its school districts (k12.wa.us). A plain name.us or name.org counts only when
 * localGovernments.json lists it as a government's site.
 *
 * Towns in a county come from data/travelTowns.json (Census 2024 Gazetteer places, public domain) placed in their
 * county by the bundled county outlines (geoResolver.countyAt), largest first. School districts come from
 * data/schoolDistricts.json.gz (NCES Common Core of Data 2023-24, public domain: open regular districts with a
 * website), placed by their office's town. Nothing here calls an outside service.
 */

const geoResolver = require('./geoResolver');
const { siteOf } = require('./guardedFetch');

let governments = null; // { sites: Set<site>, byCounty: Map<fips, [{ url, level, geoid, name }]> }
let districts = null; // fips -> [{ leaid, name, city, state, url, geoid }]
let towns = null; // fips -> [{ geoid, name, rank }]

function hostOf(address) {
  try {
    return new URL(String(address)).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function governmentTable() {
  if (governments) return governments;
  const data = require('../../data/localGovernments.json');
  const sites = new Set();
  const byCounty = new Map();
  const add = (fips, entry) => {
    if (!byCounty.has(fips)) byCounty.set(fips, []);
    byCounty.get(fips).push(entry);
  };
  for (const [fips, url] of Object.entries(data.counties || {})) {
    const host = hostOf(url);
    if (!host) continue;
    sites.add(siteOf(host));
    add(fips, { url, level: 'county', geoid: fips, name: geoResolver.countyInfo(fips)?.name || null });
  }
  for (const url of Object.values(data.towns || {})) {
    const host = hostOf(url);
    if (host) sites.add(siteOf(host));
  }
  const placeNames = new Map(require('../../data/travelTowns.json').places.map((row) => [row[0], row]));
  for (const [geoid, url] of Object.entries(data.places || {})) {
    const host = hostOf(url);
    if (!host) continue;
    sites.add(siteOf(host));
    const place = placeNames.get(geoid);
    if (!place) continue;
    const fips = geoResolver.countyAt(place[3], place[4]);
    if (fips) add(fips, { url, level: 'place', geoid, name: place[1], rank: place[5] || 0 });
  }
  governments = { sites, byCounty };
  return governments;
}

/** True when the address's host is a government's by registration rules or by localGovernments.json. */
function isGovernmentAddress(address) {
  const host = hostOf(address);
  if (!host) return false;
  if (/\.(gov|mil)$/.test(host)) return true;
  // The locality namespace under a state's .us and its school districts: ci.<city>.<st>.us, co.<county>.<st>.us,
  // <district>.k12.<st>.us. A second-level name.us is anyone's.
  if (/(^|\.)(ci|co|city|town|vil|cty|twp|k12|lib|state)\.[a-z0-9-]+\.[a-z]{2}\.us$/.test(host)) return true;
  if (/(^|\.)k12\.[a-z]{2}\.us$/.test(host)) return true;
  return governmentTable().sites.has(siteOf(host));
}

/** The government sites of a county: its own, then its incorporated places' (largest first). */
function governmentSitesIn(fips) {
  const list = governmentTable().byCounty.get(String(fips || '')) || [];
  return [...list].sort((a, b) => (a.level === 'county' ? -1 : 0) - (b.level === 'county' ? -1 : 0)
    || (b.rank || 0) - (a.rank || 0));
}

function townTable() {
  if (towns) return towns;
  towns = new Map();
  for (const [geoid, name, , lat, lng, rank] of require('../../data/travelTowns.json').places) {
    const fips = geoResolver.countyAt(lat, lng);
    if (!fips) continue;
    if (!towns.has(fips)) towns.set(fips, []);
    towns.get(fips).push({ geoid, name, rank: rank || 0 });
  }
  for (const list of towns.values()) list.sort((a, b) => b.rank - a.rank || a.name.localeCompare(b.name));
  return towns;
}

/** The towns in a county, largest first (at most `limit`). */
function townsIn(fips, limit = 12) {
  return (townTable().get(String(fips || '')) || []).slice(0, limit);
}

function districtTable() {
  if (districts) return districts;
  districts = new Map();
  const zlib = require('zlib');
  const fs = require('fs');
  const path = require('path');
  const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'schoolDistricts.json.gz'))));
  for (const [leaid, name, city, state, url] of data.districts) {
    // A town's or county's school district, not a state-run special school ("School for the Blind").
    if (!/district|schools|\bisd\b|\busd\b|\bsd\b|unified|union|public school|board of education|community school/i.test(name)) continue;
    const geoid = geoResolver.placeIdFor(city, state);
    const place = geoid ? geoResolver.placeInfo(geoid) : null;
    if (!place?.county_fips) continue;
    if (!districts.has(place.county_fips)) districts.set(place.county_fips, []);
    districts.get(place.county_fips).push({ leaid, name, city, state, url, geoid });
  }
  return districts;
}

/** The open regular school districts with a website whose office is in a county (NCES CCD). */
function schoolDistrictsIn(fips) {
  return [...(districtTable().get(String(fips || '')) || [])];
}

module.exports = { isGovernmentAddress, governmentSitesIn, townsIn, schoolDistrictsIn, hostOf };
