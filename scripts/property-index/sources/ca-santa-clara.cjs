'use strict';
// Santa Clara County, California (San Jose): the Planning Department's "Parcels Public View" on the county's ArcGIS Online, with each parcel's address, year
// built and recorded lot. Its terms: "There are no Use Constraints"; for information only, as is (read December 22, 2026). The Assessor sells the
// size, bedrooms and baths, which aren't in the layer, and neither is a value or the parcel's use: a parcel with a building on it is a home or a
// business, which the layer doesn't say, so it's filed as a parcel whose kind isn't known.

const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { year, onRecord } = require('../lib/addresses.cjs');
const { positive, put } = require('../lib/values.cjs');
const { oneLayer } = require('../lib/one-layer.cjs');

const FIPS = '06085';
const COUNTY = 'Santa Clara County';

// "123 N MAIN ST SAN JOSE CA 95112-1234": the county's towns, two words and more before one.
const TOWNS = ['LOS ALTOS HILLS', 'EAST PALO ALTO', 'REDWOOD ESTATES', 'MONTE SERENO', 'MOUNTAIN VIEW', 'MORGAN HILL', 'SANTA CLARA', 'SAN MARTIN', 'LOS ALTOS', 'LOS GATOS', 'PALO ALTO', 'SAN JOSE', 'MT HAMILTON', 'MOUNT HAMILTON', 'HOLY CITY', 'MENLO PARK',
  'PORTOLA VALLEY', 'CAMPBELL', 'CUPERTINO', 'GILROY', 'MILPITAS', 'SARATOGA', 'STANFORD', 'SUNNYVALE', 'ALVISO', 'COYOTE', 'LIVERMORE', 'HOLLISTER', 'WATSONVILLE', 'FREMONT', 'UNINCORPORATED'];
function siteOf(text) {
  const [, before, zip = ''] = /^(\d.*?),?\s+CA(?:\s+(\d{5})(?:-\d{4})?)?$/.exec(String(text ?? '').toUpperCase().replace(/\s+/g, ' ').trim()) || [];
  const town = before && TOWNS.find((name) => before.endsWith(` ${name}`));
  return town ? { line: before.slice(0, -town.length).trim().replace(/,$/, ''), city: town === 'UNINCORPORATED' ? '' : town, zip } : null;
}

module.exports = oneLayer({
  fips: FIPS, state: 'CA', name: COUNTY, publisher: COUNTY, dataset: 'parcels', source: 'ca-santa-clara',
  layer: 'https://services2.arcgis.com/tcv2cMrq63AgvbHF/arcgis/rest/services/Parcels_Public_View/FeatureServer/0',
  columns: ['APN', 'Year_Built', 'Acres_Rec', 'Sq_Ft_Rec', 'Situs_Address_Full'],
  read: { oid: 'OBJECTID_1' },
  least: 400000,
  key: (row) => row.APN,
  record: (row) => {
    const site = siteOf(row.Situs_Address_Full);
    const address = site && parse(site.line);
    if (!address?.name) return null;
    const built = year(row.Year_Built);
    const kind = built ? 'property' : 'parcel';
    const facts = { parcel_number: String(row.APN).replace(/^(\d{3})(\d{2})(\d{3})$/, '$1-$2-$3'), county: COUNTY, fips: FIPS };
    put(facts, 'address_on_record', onRecord(site.line));
    put(facts, 'year_built', built);
    // A unit's recorded square feet are its floor's or its share of the land's: a condominium has no lot of its own.
    if (!address.unit) put(facts, 'lot_sqft', positive(row.Sq_Ft_Rec) ? Math.round(positive(row.Sq_Ft_Rec)) : null);
    return { id: `pp:${kind}:${FIPS}:${row.APN}`, kind: address.unit && built ? 'unit' : kind, home_type: address.unit && built ? 'condo' : null, address: { ...address, city: site.city, zip: site.zip }, facts };
  },
  facts: { year_built: 'Year_Built', lot_sqft: 'Sq_Ft_Rec' },
});
