'use strict';
// Wayne County, Ohio (Wooster): the Auditor's parcels with each one's dwelling card, on the ArcGIS Online of the Auditor's own GIS staff. The service states
// no terms; the Auditor's site gives its data as is, for reference only, and states no limit on use (read December 22, 2026, in the Internet Archive's
// July copy: the site itself refuses scripts and is never read). Year built, living area, bedrooms, baths, stories, style, condition, remodelling,
// acres and the Auditor's appraised values. A parcel with several dwellings lists each one's figures in one column, so it gives none of them. Owner
// columns are never asked for.

const path = require('node:path');
const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { getJson, layerRows, cached } = require('../lib/services.cjs');
const { year, isoDate, zipCode, onRecord } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { log } = require('../lib/log.cjs');

const FIPS = '39169';
const COUNTY = 'Wayne County';
const LAYER = 'https://services6.arcgis.com/WiOy9S7NUTWyXUe4/arcgis/rest/services/Parcel_Dwelling_Parcels/FeatureServer/0';
const COLUMNS = ['Parcel', 'PPAddress', 'PPClassCode', 'PPAcres', 'PPDwellCount', 'PPAmount', 'PPSaleDate', 'PPLandValue', 'PPImprValue', 'PPTotalValue', 'Tax_Year', 'Card', 'Type', 'Story_Height', 'Total_Rooms', 'Bed_Rooms', 'Full_Baths',
  'Half_Baths', 'Living_Area', 'RecRoom_Area', 'Fireplace_Openings', 'Grade', 'Year_Built_Human_Readable', 'Year_Remodeled', 'Year_Effective', 'Condition'];
// The line runs into its town with no comma ("... RD APPLE CREEK OH 44606"): the county's post offices whose names are two words.
const TWO_WORDS = /(?:APPLE CREEK|BIG PRAIRIE|CANAL FULTON|MOUNT EATON|MT EATON|NORTH LAWRENCE|WEST SALEM)$/;

// Ohio's land use codes: 510-515 a one-family dwelling (by lot size), 550 a condominium unit, 560 a mobile home, 520-525 and 530-535 two and three
// families, 401-403 apartments, 500-505 residential vacant land.
function useOf(code, unit, dwelling) {
  const c = String(code || '').trim();
  if (/^51[0-5]$/.test(c)) return ['property', 'house'];
  if (c === '550') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (c === '560') return ['property', 'mobile_home'];
  if (/^5[23][0-5]$/.test(c)) return ['building', 'multi_unit'];
  if (/^40[1-3]$/.test(c)) return ['building', 'apartment'];
  // Bedrooms in a building with a value, or a farm's living area: a home, of a kind the class doesn't say.
  if (dwelling) return [unit ? 'unit' : 'property', null];
  if (/^50[0-5]$/.test(c)) return ['parcel', null];
  return ['other', null];
}

const inRange = (value, most) => {
  const count = positive(value);
  return count && count <= most ? count : null;
};

/** "123 MAIN ST APPLE CREEK OH 44606" as its street, town and ZIP. A parcel at several addresses keeps the first. */
function siteOf(text) {
  const [, before, zip] = /^(.+?),? OH (\d{5})/.exec(String(text ?? '').split('|')[0].replace(/\s+/g, ' ').trim().toUpperCase()) || [];
  if (!before) return null;
  const town = TWO_WORDS.exec(before)?.[0] || before.split(' ').pop();
  // A half goes with its number: "123 MAIN ST 1/2" is 123 1/2 MAIN ST.
  const street = before.slice(0, -town.length).trim().replace(/^(\d+) (.+) 1\/2$/, '$1 1/2 $2');
  return { street, town: town.replace(/^MT /, 'MOUNT '), zip };
}

function fromRow(row) {
  const site = siteOf(row.PPAddress);
  const address = site && /^[1-9]/.test(site.street) ? parse(site.street) : null;
  const parcel = word(row.Parcel);
  if (!address || !parcel) return null;
  const [kind, homeType] = useOf(row.PPClassCode, address.unit, positive(row.PPImprValue) && (positive(row.Bed_Rooms) || (/^\s*1/.test(row.PPClassCode) && positive(row.Living_Area))));
  const facts = { parcel_number: parcel, county: COUNTY, fips: FIPS };
  const home = kind === 'property' || kind === 'unit';
  const one = Number(row.PPDwellCount) === 1;
  put(facts, 'address_on_record', onRecord(site.street));
  put(facts, 'county_use_code', word(row.PPClassCode));
  if (one && (home || kind === 'building')) {
    put(facts, 'year_built', year(row.Year_Built_Human_Readable));
    put(facts, 'effective_year_built', year(row.Year_Effective));
    put(facts, 'stories', inRange(row.Story_Height, 4));
    // "01-SINGLE FAMILY", "4 AV-AVERAGE": the number is the card's own code.
    put(facts, 'style', word(row.Type)?.replace(/^\d+-/, ''));
    put(facts, 'condition', word(row.Condition)?.replace(/^\d+ [A-Z]+-/, ''));
  }
  if (one && home) {
    put(facts, 'living_sqft', positive(row.Living_Area));
    put(facts, 'basement_finished_sqft', positive(row.RecRoom_Area));
    put(facts, 'bedrooms', inRange(row.Bed_Rooms, 15));
    put(facts, 'rooms', inRange(row.Total_Rooms, 40));
    put(facts, 'fireplaces', inRange(row.Fireplace_Openings, 10));
    const [full, half] = [inRange(row.Full_Baths, 12), inRange(row.Half_Baths, 6)];
    if (full) {
      facts.full_baths = full;
      facts.bathrooms = full + (half ? half * 0.5 : 0);
      put(facts, 'half_baths', half);
    }
  } else if (one && kind === 'building') put(facts, 'gross_sqft', positive(row.Living_Area));
  if (positive(row.PPDwellCount) > 1) facts.buildings_on_parcel = positive(row.PPDwellCount);
  if (kind !== 'unit' && String(row.PPClassCode ?? '').trim() !== '550') put(facts, 'lot_acres', positive(row.PPAcres));
  put(facts, 'market_value', positive(row.PPTotalValue));
  put(facts, 'market_land_value', positive(row.PPLandValue));
  put(facts, 'market_building_value', positive(row.PPImprValue));
  return { id: `pp:${kind}:${FIPS}:${parcel}`, kind, home_type: homeType, address: { ...address, city: site.town, zip: zipCode(site.zip) }, facts };
}

async function* build({ work }) {
  const info = await getJson(`${LAYER}?f=json`, 'The parcel layer\'s description');
  const asOf = isoDate(info.editingInfo?.dataLastEditDate || info.editingInfo?.lastEditDate);
  if (!asOf) throw new Error('The parcel layer no longer says when it changed');
  const records = new Map();
  let noAddress = 0;
  let repeated = 0;
  for await (const row of cached(path.join(work, 'oh-wayne', 'parcels.jsonl.gz'), () => layerRows(LAYER, COLUMNS))) {
    const record = fromRow(row);
    if (!record) noAddress += 1;
    else if (records.has(record.id)) repeated += 1;
    else records.set(record.id, record);
  }
  const list = [...records.values()];
  log(`${COUNTY}: ${list.length} parcels, ${noAddress} without a street number, ${repeated} repeated`);
  for (const building of condoBuildings(list, { fips: FIPS, county: COUNTY })) list.push(building);
  yield {
    fips: FIPS, state: 'OH', name: COUNTY, publisher: 'Wayne County Auditor', dataset: 'parcels with dwelling data', method: 'county', source: 'oh-wayne', as_of: asOf, stale_after_days: 450, records: list,
  };
}

// The parcel layer's own shapes, by the parcel number each record carries (the same columns): what lib/measure.cjs
// measures a lot's area and counts its buildings on (measured rows, held off until the county's measured_rows switch is on).
const parcelShapes = { url: LAYER, fields: ['Parcel'], key: (row) => word(row.Parcel) };

module.exports = {
  parcelShapes,
  build,
  dictionary: {
    layer: LAYER,
    facts: { year_built: 'Year_Built_Human_Readable', effective_year_built: 'Year_Effective', living_sqft: 'Living_Area', gross_sqft: 'Living_Area', basement_finished_sqft: 'RecRoom_Area', bedrooms: 'Bed_Rooms', bathrooms: 'Full_Baths + Half_Baths / 2', full_baths: 'Full_Baths', half_baths: 'Half_Baths', rooms: 'Total_Rooms', fireplaces: 'Fireplace_Openings', stories: 'Story_Height', lot_acres: 'PPAcres', market_value: 'PPTotalValue', market_land_value: 'PPLandValue', market_building_value: 'PPImprValue' },
  },
};
