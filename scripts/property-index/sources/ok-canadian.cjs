'use strict';
// Canadian County, Oklahoma (Yukon, El Reno, west Oklahoma City): "Canadian County Parcel Data (Public)", the Assessor's own public view, for information
// and planning only, with no warranty and no limit on use (read December 22, 2026). Address, class, the Assessor's fair market values and, in the country, acres. No
// year built, size, bedrooms or baths. A third of the addresses have a ZIP and all have a town. Owner, exemption and senior freeze columns are in the
// layer and never asked for.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');

const [FIPS, COUNTY] = ['40017', 'Canadian County'];

module.exports = oneLayer({
  fips: FIPS, state: 'OK', name: COUNTY, publisher: 'Canadian County Assessor', dataset: 'parcels', source: 'ok-canadian',
  layer: 'https://services2.arcgis.com/0NjdXxmJp53hZWPd/arcgis/rest/services/ParcelDataService_2_view/FeatureServer/3',
  columns: ['account', 'situs', 'situs_city', 'situs_zip', 'parcel_size', 'parcel_size_units', 'prop_class', 'land_val', 'bldg_val', 'mh_val', 'total_val', 'Shape__Area'],
  least: 65000,
  key: (row) => row.account,
  record: (row, { today }) => {
    // UR and RR: residential in and out of town, RA: farm, UC and RC: commercial, EX: public and church land.
    const use = String(row.prop_class || '').trim();
    const kind = () => {
      if (/^[UR]R$|^[RU]A$/.test(use) && row.bldg_val > 0) return ['property', 'house'];
      if (row.mh_val > 0) return ['property', 'mobile_home'];
      return /^[UR][RA]$/.test(use) ? ['parcel', null] : ['other', null];
    };
    const [what, home] = kind();
    const town = String(row.situs_city || '').toUpperCase();
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.account, line: row.situs, city: town === 'UNINCORPORATED' ? '' : town, zip: row.situs_zip, kind, words: { house: 'Residential', mobile_home: 'Manufactured home' }[home] || (what === 'parcel' ? 'Vacant land' : null), code: use,
      market: row.total_val, land: row.land_val, building: row.bldg_val, acres: /^acres$/i.test(row.parcel_size_units || '') ? row.parcel_size : null,
    }, today);
  },
  facts: { market_value: 'total_val', market_land_value: 'land_val', market_building_value: 'bldg_val', lot_acres: 'parcel_size', county_use_code: 'prop_class' },
});
