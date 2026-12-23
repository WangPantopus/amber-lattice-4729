'use strict';
// Polk County, Iowa (Des Moines, Ankeny, West Des Moines): the Des Moines area's regional copy of the Assessor's parcels, which the City of Des Moines standardizes, as
// the City of Norwalk's planning office posted it in May 2026: "as is", with no limit on use (read December 22, 2026). Address, class, the Assessor's full values
// and a lot measured from the parcel map. No year built, size, bedrooms or sales. The Assessor's and the county's own sites turn scripts away, so nothing on them
// is read. The layer has no owner columns; its second set of values, which look like taxable ones, isn't asked for.

const { newestService } = require('../lib/services.cjs');
const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');
const { word } = require('../lib/values.cjs');

const [FIPS, COUNTY] = ['19153', 'Polk County'];

module.exports = oneLayer({
  fips: FIPS, state: 'IA', name: COUNTY, publisher: 'Polk County Assessor and the Des Moines Area Regional GIS', dataset: 'parcels', source: 'ia-polk',
  // One day's copy, "PolkParcelsValues5_28_2026", with no promise of a next one.
  layer: async () => {
    const { url, date } = await newestService('https://services.arcgis.com/lcU85Lh3UvDs5Naw/arcgis/rest/services', (name) => {
      const [, month, day, year] = /^PolkParcelsValues(\d{1,2})_(\d{1,2})_(\d{4})$/.exec(name) || [];
      return year && `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    });
    return { url: `${url}/0`, date };
  },
  columns: ['PIN', 'FullAddres', 'UnitType', 'UnitNbr', 'City', 'Zip', 'Class', 'ClassDesc', 'LandValue', 'BldgValue', 'TotalValue', 'AcresCalc'],
  read: { oid: 'FID' },
  asOf: (about, posted) => posted,
  stale_after_days: 800,
  least: 170000,
  key: (row) => row.PIN,
  record: (row, { today, pieces }) => {
    const built = row.BldgValue > 0;
    const kind = (unit) => {
      if (row.Class === 'M') return ['building', 'apartment'];
      // A farm, or a home no tax is paid on: its own class says no more, so what stands there isn't said.
      if (row.Class !== 'R' && /^(?:Exempt )?(?:Residential|Agriculture)$/.test(row.ClassDesc || '') && row.BldgValue >= 20000) return [unit ? 'unit' : 'property', null];
      if (row.Class !== 'R' && row.ClassDesc !== 'Ag Dwelling') return ['other', null];
      if (!built) return ['parcel', null];
      // The class covers houses, townhouses and pairs of homes alike.
      return unit ? ['unit', 'condo'] : ['property', null];
    };
    const [what, home] = kind(word(row.UnitNbr));
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.PIN, line: row.FullAddres, unit: word(row.UnitNbr) && /UNIT|APT|^$/.test(word(row.UnitType) || '') ? row.UnitNbr : '', city: row.City, zip: row.Zip, kind,
      // Which owners are excused a tax isn't said.
      words: { condo: 'Condominium', apartment: 'Apartments' }[home] || { property: /Agriculture$/.test(row.ClassDesc || '') ? 'Agriculture' : 'Residential', parcel: 'Vacant land' }[what] || String(row.ClassDesc || '').replace(/^Exempt /, ''), code: row.Class === 'E' ? null : row.Class,
      market: row.TotalValue, land: row.LandValue, building: row.BldgValue, drawnAcres: pieces === 1 ? row.AcresCalc : null, shared: home === 'condo',
    }, today);
  },
  facts: { market_value: 'TotalValue', market_land_value: 'LandValue', market_building_value: 'BldgValue', lot_acres: 'AcresCalc', county_use_code: 'Class' },
});
