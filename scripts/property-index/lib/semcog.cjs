'use strict';
// Southeast Michigan's homes, from the buildings the Southeast Michigan Council of Governments (SEMCOG) keeps for its seven counties, "obtained from local assessing
// data", current to the end of 2024: each standing building's address, ZIP, kind, year, living area and stories, and each unit of an attached
// condominium. Its Copyright License Agreement grants a perpetual, royalty-free license to reproduce, change, publish and display them, on condition
// that its notice is shown, so every county that uses them carries it (read December 22, 2026; mi-oakland.cjs has read its years since November).
// The layer's `ref_name`, a business or an owner, is never asked for. No bedrooms, baths, values or lots.

const path = require('node:path');
const { layerRows, cached } = require('./services.cjs');
const { homeRecord } = require('./one-layer.cjs');

const HOST = 'https://gis.semcog.org/server/rest/services/Hosted/';
const COMMUNITIES = `${HOST}Community_Boundaries_2017/FeatureServer/56`;
const BUILDINGS = `${HOST}Buildings_2024/FeatureServer/2`;
const CONDOS = `${HOST}Condos_2024/FeatureServer/0`;
const NOTICE = 'year built, size and stories: Copyright \u00a9 2024 SEMCOG. All Rights Reserved. Reproduction or Use Without Permission is Prohibited.';
const AS_OF = '2024-12-31';

// SEMCOG's kinds of building.
const [HOUSE, ATTACHED, APARTMENTS, MOBILE] = [81, 82, 83, 84];
// It fills in a missing size with an estimate, which ends in two zeros. A real one ends that way once in a hundred.
const sizeOf = (sqft) => (sqft > 0 && sqft % 100 ? sqft : null);

/**
 * A county's homes as records.
 * @param {object} county  { dir: where its rows are kept while a build runs, fips, name, number: the county's as SEMCOG writes it (163), today,
 *   not: a community left out, for one with a file of its own; more: (apn) => what else the county says of a parcel (homeRecord's names) }
 */
async function semcogRecords({ dir, fips, name, number, today, not = null, more = () => ({}) }) {
  const communities = [];
  for await (const row of cached(path.join(dir, 'semcog-communities.jsonl.gz'), () => layerRows(COMMUNITIES, ['semmcd', 'county'], { oid: 'objectid' }))) if (row.county === number && row.semmcd !== not) communities.push(row.semmcd);
  if (!communities.length) throw new Error(`SEMCOG no longer lists ${name}'s communities`);
  const here = `city_id IN (${communities.join(',')})`;
  const sites = new Map();
  for await (const row of cached(path.join(dir, 'semcog-buildings.jsonl.gz'), () => layerRows(BUILDINGS, ['apn', 'city_id', 'build_type', 'res_sqft', 'year_built', 'stories', 'housing_units', 'address', 'zipcode'], { oid: 'objectid', where: `demolished IS NULL AND build_type IN (${HOUSE},${APARTMENTS},${MOBILE}) AND ${here}` }))) {
    // A corner building's two streets are split by " | ".
    const line = String(row.address || '').split(' | ')[0].trim().toUpperCase();
    const site = `${row.city_id}|${line}`;
    if (!sites.has(site)) sites.set(site, []);
    sites.get(site).push({ ...row, line });
  }
  const records = [];
  const used = new Set();
  const add = (row, said) => {
    const apn = String(row.apn || '').trim();
    const extra = more(apn);
    const id = used.has(apn) ? `${apn}-${said.line}-${said.unit || ''}`.replace(/[^A-Z0-9]+/gi, '-').replace(/-$/, '') : apn;
    const made = !used.has(id) && homeRecord({ fips, county: name, number: apn, id, zip: row.zipcode, year: row.year_built, ...extra, ...said }, today);
    if (!made) return;
    used.add(id);
    records.push(made);
  };
  for (const buildings of sites.values()) {
    const [first] = buildings;
    // Where several buildings share an address, which one it means isn't said.
    const one = buildings.length === 1;
    const homes = one ? Number(first.housing_units) || 1 : 0;
    const kind = first.build_type === APARTMENTS || homes > 4 ? ['building', 'apartment'] : homes > 1 ? ['building', 'multi_unit'] : ['property', first.build_type === MOBILE ? 'mobile_home' : 'house'];
    add(first, {
      line: first.line, kind: () => kind, words: { house: 'Single-family home', mobile_home: 'Manufactured home', multi_unit: 'Two to four homes', apartment: 'Apartments' }[kind[1]],
      ...(one ? { sqft: sizeOf(first.res_sqft), stories: first.stories } : { year: null }),
    });
  }
  for await (const row of cached(path.join(dir, 'semcog-condos.jsonl.gz'), () => layerRows(CONDOS, ['apn', 'city_id', 'res_sqft', 'year_built', 'loadd1', 'street1', 'unit1', 'zipcode'], { oid: 'objectid', where: here }))) {
    // "3/4" is a unit on the third floor of some towns and two units joined in others: only a plain one is a unit people write.
    const unit = /^#?([A-Z]?-?\d+[A-Z]?|[A-Z])$/.exec(String(row.unit1 || '').toUpperCase().trim())?.[1] || '';
    add(row, { line: `${row.loadd1 || ''} ${row.street1 || ''}`.trim().toUpperCase(), unit, kind: (own) => (own ? ['unit', 'condo'] : ['property', 'townhouse']), words: 'Condominium', sqft: sizeOf(row.res_sqft), shared: true });
  }
  return records;
}

module.exports = { semcogRecords, NOTICE, AS_OF, BUILDINGS };
