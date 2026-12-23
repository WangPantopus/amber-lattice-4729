'use strict';
// Alaska boroughs whose own maps have an address, a value and a lot (read December 23, 2026). Alaska assesses at full market value. Both ask whoever uses their data to answer for claims that come of it, which the
// founder accepted.
//   Kenai Peninsula (Kenai, Soldotna, Homer, Seward): the borough's "redacted" parcels, with what each is used as, and their buildings, with year and finished area. No sales
//   Juneau: the parcels of the borough's public viewer, with year built and living area
// Owner, attention and mailing columns are never asked for, nor the taxable or exempt value.
//   Matanuska-Susitna (Palmer, Wasilla): the borough's open parcels and addresses. They're its copyright, for a business to use and to make other data from; passing the original on "without value added" needs its written word,
//     and what's made from it carries its citation, which every record here does. Its net tax gives away an exemption and is never asked for, nor its owners' names, which some asked it to hide
//   Sitka: the borough's own parcels of March 2026, with use, value and lot; its website's terms, for personal or non-commercial use, speak of the website, which the founder said that day may be read so. Its exempt and taxable values are
//     never asked for

//   Wrangell: the borough's own parcels, "for planning purposes only", with use, value and lot. Dillingham: the city's own parcels, only disclaimers, on a site it calls open data, with use, value and lot; the villages around it aren't in them

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped, withoutUnit } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { buildingTable } = require('../lib/building-table.cjs');

/** Kenai's uses, by number: 100, 105 and 190 land and sheds, 110 a house, 112 two to four homes, 120 and 122 cabins, 130 and 132 manufactured homes, 140 a condominium, 310 apartments. */
const KENAI = {
  100: ['parcel', null, 'Vacant land'], 105: ['parcel', null, 'Land with improvements'], 190: ['parcel', null, 'Land with an outbuilding'], 110: ['property', 'house', 'Single-family home'], 112: ['building', 'multi_unit', 'Two to four homes'], 120: ['property', 'house', 'Cabin'],
  122: ['building', 'multi_unit', 'Two to four cabins'], 130: ['property', 'mobile_home', 'Manufactured home'], 132: ['building', 'multi_unit', 'Two to four manufactured homes'], 140: ['property', null, 'Condominium'], 310: ['building', 'apartment', 'Apartments'], 600: ['parcel', null, 'Vacant land'],
  610: ['property', null, 'Residential'], 620: ['property', null, 'Cabin'],
};
const kenai = (row) => { const [code] = /^\d{3}/.exec(String(row.USAGE_ASSESS ?? '').trim()) || []; return KENAI[code] || [code ? 'other' : 'property', null, null]; };
/** "123 MAIN ST, 125 MAIN ST": each address of a parcel that has several, and none where it says NONE. */
const several = (column, mark) => ({ columns: [column], of: (row) => String(row[column] ?? '').split(mark).map((text) => text.replace(/\s+/g, ' ').trim()).filter((text) => /^\d/.test(text)) });
const plain = (text) => String(text ?? '').trim();
const amount = (column) => ({ columns: [column], of: (row) => Number(String(row[column] ?? '').replace(/[$,\s]/g, '')) || null });

const MATSU = 'https://maps.matsugov.us/map/rest/services/OpenData/';
/** Matanuska-Susitna's uses: RES a home, DPLX two, MLTF several, COND a condominium, VACL land. LIHT, housing with an income limit, says who lives there, so it reads as a home alone. */
function matsu(row, unit) {
  const said = String(row.LANDUSE ?? '').trim();
  if (said === 'RES') return Number(row.BLDGVALUE) > 0 ? ['property', null, 'Residential'] : ['parcel', null, 'Vacant land'];
  if (said === 'COND') return [...(unit ? ['unit', 'condo'] : ['property', null]), 'Condominium'];
  return { DPLX: ['building', 'multi_unit', 'Duplex'], MLTF: ['building', 'apartment', 'Apartments'], VACL: ['parcel', null, 'Vacant land'], LIHT: ['property', null, null] }[said] || [said ? 'other' : 'property', null, null];
}

/** The uses Sitka, Wrangell and Dillingham write: "R - Residential", "V - Vacant Land", "M - Mobile Home", "A - Apartment", "Condominiums". */
const southeast = (text) => {
  const said = String(text ?? '').trim();
  return { R: ['property', null, 'Residential'], V: ['parcel', null, 'Vacant land'], M: ['property', 'mobile_home', 'Manufactured home'], A: ['building', 'apartment', 'Apartments'], MP: ['property', null, null] }[/^([A-Z]{1,2}) -/.exec(said)?.[1]] || (/^Condo/.test(said) ? ['property', null, 'Condominium'] : [said ? 'other' : 'property', null, null]);
};
/** "123 MAIN ST DILLINGHAM, AK 99576", with or without its commas, up to the town. An address in another town is the owner's. */
const upTo = (town, column) => ({ columns: [column], of: (row) => { const text = String(row[column] ?? '').replace(/\s+/g, ' ').trim(); return /\bANCHORAGE\b/i.test(text) ? '' : text.replace(new RegExp(`[\\s,]+${town}\\b.*$`, 'i'), ''); } });
const usedAs = (column) => ({ kind: { columns: [column], of: (row) => southeast(row[column]).slice(0, 2) }, words: { columns: [column], of: (row) => southeast(row[column])[2] } });

const kenaiHomes = buildingTable({
  fips: '02122', layer: 'https://services.arcgis.com/ba4DH9pIcqkXJVfl/arcgis/rest/services/KPB_Redacted_Parcels_AOB/FeatureServer/1', columns: ['IMPTYPE', 'YEAR_BUILT', 'FINISHED_AREA'], parcel: 'PARCEL_ID', key: 'PARCEL_ID', least: 24000,
  home: (row) => /^(?:Dwelling|MobileHome)$/.test(plain(row.IMPTYPE)) && Number(row.FINISHED_AREA) > 0,
});
// Sitka's own map of when its buildings went up, of 2023, writes a parcel's number without its dashes.
const sitkaHomes = buildingTable({
  fips: '02220', layer: 'https://services7.arcgis.com/EozEvrS4g3SEhtG3/arcgis/rest/services/Building_Years_Map/FeatureServer/4', columns: ['MSYEARBLT'], parcel: 'MSPARCELID', key: 'Parcel_Num', least: 1700, read: { oid: 'FID' },
  same: (text) => String(text ?? '').replace(/\D/g, '').replace(/^0+/, ''), home: (row) => Number(row.MSYEARBLT) > 1700,
});

module.exports = severalLayers('ak-boroughs', [
  mapped({
    fips: '02122', state: 'AK', name: 'Kenai Peninsula Borough', publisher: 'Kenai Peninsula Borough', dataset: 'parcels',
    layer: 'https://services.arcgis.com/ba4DH9pIcqkXJVfl/arcgis/rest/services/Redacted_Parcels_view/FeatureServer/0', zones: () => censusZones('995', '996'), least: 38800, before: kenaiHomes.before,
    number: 'PARCEL_ID', lines: several('PHYSICAL_ADDRESSES', ','), acres: 'ACREAGE', market: 'ASSESSED_VALUE', land: 'LAND_VALUE', building: 'IMPROVEMENT_VALUE', year: kenaiHomes.says('YEAR_BUILT'), sqft: kenaiHomes.says('FINISHED_AREA'),
    kind: { columns: ['USAGE_ASSESS'], of: (row) => kenai(row).slice(0, 2) }, words: { columns: ['USAGE_ASSESS'], of: (row) => kenai(row)[2] },
  }),
  mapped({
    fips: '02110', state: 'AK', name: 'Juneau City and Borough', publisher: 'City and Borough of Juneau', dataset: 'parcels of the public parcel viewer',
    layer: 'https://services6.arcgis.com/BWss3QchpgiQNW02/arcgis/rest/services/Temp_Parcel_Viewer_WFL1/FeatureServer/1', zones: () => censusZones('998'), least: 11200,
    number: 'tax_id', lines: several('site_addrs', ';'), acres: amount('prc_acres'), year: amount('AE_YRBUILT'), sqft: amount('AE_LIVAREA'), market: amount('AE_CAMAVAL'), land: amount('AE_LANDVAL'), building: amount('AE_BLDGVAL'), valueYear: amount('AE_TAXYR'),
  }),
  mapped({
    fips: '02170', state: 'AK', name: 'Matanuska-Susitna Borough', publisher: 'Matanuska-Susitna Borough', dataset: 'cadastral parcels and public safety addresses',
    notice: 'Cadastral Parcels was originally obtained from the Matanuska-Susitna Borough Office of Information Technology and was used to create this product; its addresses, uses and lot sizes are rewritten here',
    layer: `${MATSU}Cadastral_Parcels/FeatureServer/0`, zones: () => censusZones('996', '995'), least: 56000,
    number: 'ACCOUNT', acres: 'ACRES', market: { columns: ['LANDVALUE', 'BLDGVALUE'], of: (row) => (Number(row.LANDVALUE) || 0) + (Number(row.BLDGVALUE) || 0) || null }, land: 'LANDVALUE', building: 'BLDGVALUE',
    kind: { columns: ['LANDUSE', 'BLDGVALUE'], of: (row, unit) => matsu(row, unit).slice(0, 2) }, words: { columns: ['LANDUSE', 'BLDGVALUE'], of: (row) => matsu(row, '')[2] },
    list: { layer: `${MATSU}PublicSafety_Addresses/FeatureServer/0`, columns: ['ACCOUNT', 'ADDRESS', 'unitid'], parcel: (row) => row.ACCOUNT, line: (row) => withoutUnit(row.ADDRESS, row.unitid), unit: (row) => row.unitid },
  }),
  mapped({
    fips: '02220', state: 'AK', name: 'Sitka City and Borough', publisher: 'City and Borough of Sitka', dataset: 'parcels of March 2026',
    layer: 'https://services7.arcgis.com/EozEvrS4g3SEhtG3/arcgis/rest/services/CBS_Parcels_March_2026/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('998'), areas: '102631', least: 2800, before: sitkaHomes.before,
    number: 'Parcel_Num', line: ['House_Numb', 'Pre_Direct', 'Street_Nam', 'Post_Type', 'Post_Direc'], unit: 'Unit', market: amount('Total_Asse'), land: amount('Land_Asses'), building: amount('Improved_A'), valueYear: amount('Tax_Year'), year: sitkaHomes.says('MSYEARBLT'),
    ...usedAs('Use_Code'),
  }),
  mapped({
    fips: '02275', state: 'AK', name: 'Wrangell City and Borough', publisher: 'City and Borough of Wrangell', dataset: 'parcels',
    layer: 'https://services7.arcgis.com/7cBSaoaaRaH5ojZy/arcgis/rest/services/Parcels/FeatureServer/0', zones: () => censusZones('999'), areas: '102631', least: 700,
    number: 'PARCELNUM', line: upTo('WRANGELL', 'ST_ADDRES'), market: 'TOTAL_VALUE', land: 'LAND_VALUE', building: 'IMPR_VALUE', ...usedAs('USE_CODE'),
  }),
  mapped({
    fips: '02070', state: 'AK', name: 'Dillingham Census Area', publisher: 'City of Dillingham', dataset: 'parcels',
    layer: 'https://services3.arcgis.com/gdLTz4xpy5IxwbSz/arcgis/rest/services/ParcelsOnline/FeatureServer/0', zones: () => censusZones('995'), least: 900,
    number: 'ParcelID', line: upTo('DILLINGHAM', 'StreetAddress'), acres: 'Acres', market: 'TotalValue', land: 'LandValue', building: 'ImprovedValue', ...usedAs('LandUse'),
  }),
]);
