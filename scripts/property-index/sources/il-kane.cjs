'use strict';
// Kane County, Illinois (Aurora, Elgin, St. Charles): the county GIS office's open parcels and condominiums, "provided 'as is' and for informational purposes
// only", with no limit on use (read December 22, 2026). Address, class and lot, with no values, years, sizes, bedrooms or sales. For the homes in the City of
// Elgin, the city's open address file adds the kind of home, year built, living area and stories: it states no terms, and in the part of Elgin that is
// in Cook County its sizes are the Cook County Assessor's living areas on 95 homes in 100. Owner and mailing columns are in the county's layers and never asked for.

const path = require('node:path');
const { getJson, layerRows, cached } = require('../lib/services.cjs');
const { homeRecord } = require('../lib/one-layer.cjs');
const { isoDate } = require('../lib/addresses.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { log } = require('../lib/log.cjs');

const [FIPS, COUNTY] = ['17089', 'Kane County'];
const HOST = 'https://services1.arcgis.com/oRKmdBXD6EbdmVgJ/arcgis/rest/services/';
const PARCELS = `${HOST}KaneCo_IL_Parcels/FeatureServer/0`;
const CONDOS = `${HOST}KaneCo_IL_Parcels_Condos/FeatureServer/1`;
const ELGIN = 'https://services5.arcgis.com/tsDpkyNqjjzAB8LP/arcgis/rest/services/ElginMasterAddressPlus_V2fgdb/FeatureServer/0';
const COLUMNS = ['PIN', 'SiteAddress', 'SiteCity', 'SiteZip', 'UseCode'];

// Elgin's words for a building with one home in it. A condominium's or an apartment house's size is the whole building's, so those aren't read.
const HOMES = { 'SINGLE FAMILY DETACHED': 'house', 'SINGLE FAMILY ATTACHED TOWNHOME': 'townhouse', 'MOBILE HOME': 'mobile_home' };

/** Elgin's homes by parcel, where the parcel has one address. */
async function elginHomes(work) {
  const homes = new Map();
  const where = `COUNTY = 'KANE'`;
  for await (const row of cached(path.join(work, 'il-kane', 'elgin.jsonl.gz'), () => layerRows(ELGIN, ['PIN', 'Sub_Bldg_Type', 'Number_of_Stories', 'Year_Built', 'Bldg_Sq_Footage'], { where }))) {
    const pin = String(row.PIN || '').replace(/\s/g, '');
    homes.set(pin, homes.has(pin) ? {} : { type: HOMES[row.Sub_Bldg_Type] || null, year: row.Year_Built, sqft: row.Bldg_Sq_Footage, stories: row.Number_of_Stories });
  }
  if (homes.size < 20000) throw new Error('Elgin\'s address file is no longer all there');
  return homes;
}

// Illinois's classes: 0011 a home on farmland, 0021 farmland, 0030 and 0032 a vacant lot, 0040 a lot with a home, 0050 vacant commercial land.
function kindOf(code, unit, condo, type) {
  if (/^00(40|41|43|11)$/.test(code)) {
    if (condo) return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
    return ['property', type || null];
  }
  return /^00[235]\d$/.test(code) ? ['parcel', null] : ['other', null];
}

async function* build({ work, today }) {
  const day = today.toISOString().slice(0, 10);
  const about = await getJson(`${PARCELS}?f=json`, 'The parcel layer\'s description');
  const asOf = isoDate(about.editingInfo?.dataLastEditDate || about.editingInfo?.lastEditDate) || day;
  const elgin = await elginHomes(work);
  const records = [];
  const seen = new Set();
  const add = (row, condo) => {
    const pin = String(row.PIN || '').trim();
    if (!pin || seen.has(pin)) return;
    seen.add(pin);
    const code = String(row.UseCode || '').trim();
    const home = condo ? {} : elgin.get(pin) || {};
    const built = home.type ? home : {};
    const made = homeRecord({
      fips: FIPS, county: COUNTY, number: pin, line: row.SiteAddress, city: row.SiteCity, zip: row.SiteZip, kind: (unit) => kindOf(code, unit, condo, built.type), code,
      words: condo ? 'Condominium' : { 11: 'Home on farmland', 21: 'Farmland', 30: 'Vacant land', 32: 'Vacant land', 40: 'Residential', 50: 'Vacant commercial land', 60: 'Commercial', 80: 'Industrial' }[Number(code)],
      year: built.year, sqft: built.sqft, stories: built.stories, acres: row.RecordedAcreage, shared: condo,
    }, day);
    if (made) records.push(made);
  };
  for await (const row of cached(path.join(work, 'il-kane', 'parcels.jsonl.gz'), () => layerRows(PARCELS, [...COLUMNS, 'RecordedAcreage']))) add(row, false);
  for await (const row of cached(path.join(work, 'il-kane', 'condos.jsonl.gz'), () => layerRows(CONDOS, COLUMNS))) add(row, true);
  log(`${COUNTY}: ${records.length} of ${seen.size} parcels and condominium units have an address`);
  if (records.length < 170000) throw new Error(`Only ${records.length} of ${COUNTY}'s parcels have an address: the layers have changed`);
  for (const building of condoBuildings(records, { fips: FIPS, county: COUNTY })) records.push(building);
  yield {
    fips: FIPS, state: 'IL', name: COUNTY, publisher: 'Kane County and the City of Elgin', dataset: 'parcels, condominiums and Elgin\'s addresses', method: 'county', source: 'il-kane', as_of: asOf > day ? day : asOf, stale_after_days: 450, records,
  };
}

module.exports = {
  build,
  dictionary: { layer: [PARCELS, CONDOS, ELGIN], facts: { year_built: 'Year_Built', living_sqft: 'Bldg_Sq_Footage', stories: 'Number_of_Stories', lot_acres: 'RecordedAcreage', county_use_code: 'UseCode' } },
};
