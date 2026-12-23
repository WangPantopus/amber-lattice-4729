'use strict';
// Kansas counties from parcel layers on their own ArcGIS Online accounts (all read December 22, 2026). The Appraisers' values are market values. K.S.A. 45-230 bars using any of them to
// sell to the people listed; owner and mailing columns are never asked for.
//   Montgomery (Independence, Coffeyville): the county's parcels, with year built, value and the last sale
//   Geary (Junction City), Ford (Dodge City), Harvey (Newton): the county's parcels, the first and last with values
//   Franklin (Ottawa): the county's parcels, whose lots are measured on the map
//   Cowley (Winfield, Arkansas City): the county's parcels on the City of Arkansas City's account, with year built and value
//   Atchison: the county's parcels, with values
//   McPherson (McPherson, Lindsborg): the county's parcels
//   Leavenworth (Leavenworth, Lansing, Basehor): the county's parcels, with value. The county also sells its layers, with no words on their use
//   Jefferson (Oskaloosa, Valley Falls): the county's parcels with the Appraiser's facts: year built, size, bedrooms, baths and value
//   Sumner (Wellington): the county's homes of June 2023, with year built, bedrooms and baths
//   Butler (El Dorado, Andover, Augusta) and Dickinson (Abilene): the counties' parcels, any lawful use, with credit on the data sources page
//   Nemaha (Seneca, Sabetha) on the City of Sabetha's account, Mitchell (Beloit) and Harper (Anthony): the counties' parcels, the first and last with value (read December 23, 2026)
//   Finney (Garden City): the county's parcels, with value (read December 23, 2026). Its land and building values don't add up to it, so they aren't read
// None of them limits use, on the layer or on the county's own pages. No bedrooms or baths but in Jefferson and Sumner.
// Read December 23, 2026. Both ask whoever uses the data to answer for claims that come of it, which the founder accepted that day:
//   Ellis (Hays): the county's parcels on the account it shares with the city, with class, appraised value and lot. Its users also promise not to solicit from its names and addresses, as Kansas law asks: owners' names are never asked for
//   Cloud (Concordia): the parcels of the county's public map, with kind and lot
//   Reno (Hutchinson), Saline (Salina) and Seward (Liberal), read December 23, 2026: each county's own parcels, with class, lot and in Saline appraised value. The first two counties' website terms, a site builder's template, speak of the
//     websites, and Seward has users hold it harmless; the founder accepted both that day

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped, wholeAddress } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { kindInWords } = require('../lib/state-classes.cjs');
const { word } = require('../lib/values.cjs');

/** Kansas's property classes, by their letter: R residential, V a vacant lot, F a farmstead home, M a manufactured home on someone else's land, A farmland. */
const byLetter = (column) => ({ columns: [column], of: (row, unit) => {
  const said = String(row[column] || '').trim().toUpperCase();
  const letter = /^[A-Z]\b/.exec(said)?.[0];
  return letter ? { R: ['property', null], F: ['property', null], M: ['property', 'mobile_home'], V: ['parcel', null], A: ['parcel', null] }[letter] || ['other', null] : kindInWords(said, unit);
} });

/** What stands on it, by the American Planning Association's function codes (LBCS), as in Shawnee County: 1101 a house, 1102 to 1109 and 1180 a few homes together, 117x apartments, 9010 and 99xx land. */
function byFunction(row, unit) {
  const code = String(row.flbcsfunc ?? '');
  if (code === '1101') return ['property', 'house'];
  if (code === '1150') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (code === '1160') return ['property', 'mobile_home'];
  if (/^110[2-9]$|^1180$/.test(code)) return ['building', 'multi_unit'];
  if (/^117\d$/.test(code)) return ['building', 'apartment'];
  if (/^9020$|^1199$/.test(code)) return ['property', null];
  return /^(?:99\d\d|9010|9050)$/.test(code) ? ['parcel', null] : ['other', null];
}

const cloud = wholeAddress('SitusAddress', 'KS');

const KANSAS_WORDS = { R: 'Residential', F: 'Farm home', V: 'Vacant land', A: 'Agricultural' };

module.exports = severalLayers('ks-counties', [
  mapped({
    fips: '20125', state: 'KS', name: 'Montgomery County', publisher: 'Montgomery County', dataset: 'parcels',
    layer: 'https://services8.arcgis.com/NlV1tPHJ1eShmjwO/arcgis/rest/services/MontgomeryCountyKS_BeaconUpdated/FeatureServer/2', zones: () => censusZones('673'), least: 12000,
    number: 'ParcelID', line: 'Situs', city: 'SitusCity', market: 'Value', year: 'YearBuilt', acres: 'Acreage', areas: '3420', kind: byLetter('Class'), sale: { price: 'SalePrice', date: 'SaleDate', good: { columns: ['ValidSale'], of: (row) => /^(?:Y|V|1|TRUE)/i.test(row.ValidSale || '') } },
  }),
  mapped({
    fips: '20061', state: 'KS', name: 'Geary County', publisher: 'Geary County', dataset: 'parcels',
    layer: 'https://services6.arcgis.com/FV7KF2rCsQjt0P3e/arcgis/rest/services/GeCo_Parcel_Ownership/FeatureServer/0', zones: () => censusZones('664', '674', '668'), least: 8000,
    number: 'PIN', ...wholeAddress('PROPADDR', 'KS'), unit: 'UNITNUMBER', market: 'FINALVALUE', acres: 'TOTACRES', kind: byLetter('PROPTYPE'),
  }),
  mapped({
    fips: '20057', state: 'KS', name: 'Ford County', publisher: 'Ford County', dataset: 'parcels',
    layer: 'https://services7.arcgis.com/QfD34vvHtHcH5kGh/arcgis/rest/services/Parcels_/FeatureServer/2', zones: () => censusZones('678'), least: 9000,
    number: 'ParcelID', line: 'siteaddres', city: 'PROP_CITY', zip: 'PROP_ZIP', acres: 'Acres', kind: byLetter('PROPCLASS'),
  }),
  mapped({
    fips: '20079', state: 'KS', name: 'Harvey County', publisher: 'Harvey County', dataset: 'parcels',
    layer: 'https://services2.arcgis.com/NYSVwQ7Ci1T1U8La/arcgis/rest/services/HV_Parcels_CRS/FeatureServer/243', read: { oid: 'FID' }, zones: () => censusZones('670', '671', '674', '668'), least: 12000,
    number: 'PIDNO', ...wholeAddress('SitusAddre', 'KS'), acres: 'TotalAcres', market: 'FTV', land: 'FLV', building: 'FBV', kind: { columns: ['flbcsfunc'], of: byFunction },
    words: { columns: ['PropertyTy'], of: (row) => (/^(?:Residential|Agricultural|Farm|Commercial|Vacant)/.test(row.PropertyTy || '') ? row.PropertyTy : null) },
  }),
  mapped({
    fips: '20059', state: 'KS', name: 'Franklin County', publisher: 'Franklin County', dataset: 'parcels',
    layer: 'https://services5.arcgis.com/pGKexH20POOTuMnI/arcgis/rest/services/Franklin_Parcels_NoPII/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('660', '665'), areas: '3420', least: 9000,
    number: 'PropertyNu', ...wholeAddress('SitusAddre', 'KS'),
  }),
  mapped({
    fips: '20015', state: 'KS', name: 'Butler County', publisher: 'Butler County GIS Department and Butler County Appraiser\u2019s Office', dataset: 'parcels',
    layer: 'https://ww1.bucoks.com/bucogis1/rest/services/PublicOutreach/Parcels_Data_BldgLL_Condos_v2/FeatureServer/0', read: { oid: 'FID', pageSize: 1000 }, zones: () => censusZones('670', '671', '672', '668'), least: 24000,
    number: 'PropertyNu', line: [{ columns: ['Situs_No'], of: (row) => String(row.Situs_No ?? '').replace(/^0+/, '') }, 'Situs_Dir', 'Situs_St', 'Situs_Type', 'Situs_Sfx'], city: 'Situs_City', zip: 'Situs_Zip', acres: 'Acres_1', drawnAcres: 'ACRES', kind: byLetter('Class'),
  }),
  mapped({
    fips: '20035', state: 'KS', name: 'Cowley County', publisher: 'Cowley County and the City of Arkansas City', dataset: 'parcels',
    layer: 'https://services2.arcgis.com/duYcbdxVVOdnGdbq/arcgis/rest/services/Parcels/FeatureServer/0', zones: () => censusZones('670', '671', '673', '740', '746'), least: 14000,
    number: 'PIN', line: 'Situs', city: 'SitusCity', market: 'Value', year: 'YearBuilt', acres: 'Acreage', drawnAcres: 'AREA_ACRES', kind: byLetter('Class'),
  }),
  mapped({
    fips: '20041', state: 'KS', name: 'Dickinson County', publisher: 'Dickinson County, Kansas (GIS)', dataset: 'parcels',
    layer: 'https://services6.arcgis.com/XBUaJ9z59sKeDhyY/arcgis/rest/services/Data_Dictionary/FeatureServer/15', zones: () => censusZones('674', '668', '664', '669'), least: 8000,
    number: 'PropertyNumber', ...wholeAddress('SitusAddress', 'KS'), acres: 'vproplevel_TotalAcres', kind: { columns: ['PropTypeDesc'], of: (row, unit) => (/^Farm|^Resid/.test(row.PropTypeDesc || '') ? ['property', null] : /^Agri|^Vacant/.test(row.PropTypeDesc || '') ? ['parcel', null] : kindInWords(row.PropTypeDesc, unit)) },
    words: 'PropTypeDesc',
  }),
  mapped({
    fips: '20005', state: 'KS', name: 'Atchison County', publisher: 'Atchison County', dataset: 'parcels',
    layer: 'https://services3.arcgis.com/gP4crPvPyCTHFhOo/arcgis/rest/services/AT24_Parcel/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('660', '664', '665'), least: 6500,
    number: 'PropertyNu', ...wholeAddress('SitusAddre', 'KS'), market: 'RP_AprTot', land: 'RP_AprLand', building: 'RP_AprBldg', drawnSqft: 'SqFt', kind: byLetter('fpropclass'),
  }),
  mapped({
    fips: '20113', state: 'KS', name: 'McPherson County', publisher: 'McPherson County', dataset: 'parcels',
    layer: 'https://services8.arcgis.com/5ehLV5DLlzhyV3k5/arcgis/rest/services/Ownership_Online_Map/FeatureServer/1', read: { oid: 'FID' }, zones: () => censusZones('674', '671', '675'), least: 9000,
    number: 'ParcelNum', ...wholeAddress('PropAddres', 'KS'), acres: 'Acres', drawnAcres: 'Area_Acres', kind: byLetter('PropertyTy'), words: { columns: ['Property_1'], of: (row) => (/^(?:Residential|Agricultural|Farm|Commercial|Vacant)/.test(row.Property_1 || '') ? row.Property_1 : null) },
  }),
  mapped({
    fips: '20103', state: 'KS', name: 'Leavenworth County', publisher: 'Leavenworth County', dataset: 'parcels',
    layer: 'https://services9.arcgis.com/YvdlPN5z971EmeG3/arcgis/rest/services/Parcel_Boundaries/FeatureServer/0', zones: () => censusZones('660', '661'), least: 24000,
    number: 'PID', ...wholeAddress('SiteAddr', 'KS'), market: 'RP_AprTot', drawnAcres: 'ACRES',
    // What it's used for, in the words of the American Planning Association's functions.
    kind: { columns: ['LBCS'], of: (row, unit) => (/farm|agri/i.test(row.LBCS || '') ? ['property', null] : word(row.LBCS) ? kindInWords(row.LBCS, unit) : ['property', null]) },
  }),
  mapped({
    fips: '20087', state: 'KS', name: 'Jefferson County', publisher: 'Jefferson County', dataset: 'parcels',
    layer: 'https://services1.arcgis.com/tpr1e2h7Rmn9C5oc/arcgis/rest/services/AGOL_JFKSBaseMapLayers/FeatureServer/3', zones: () => censusZones('660', '665', '664'), least: 7000,
    number: 'PID', ...wholeAddress('PropertyAddress', 'KS'), market: 'RP_AprTot', land: 'RP_AprLand', building: 'RP_AprBldg', acres: 'Acres_1', drawnAcres: 'ACRES', year: 'fyrblt', sqft: 'ftla', beds: 'frmbed', full: 'fbathfull', half: 'fbathhalf',
    kind: { columns: ['PropertyTypeCode', 'frmbed', 'RP_AprBldg'], of: (row, unit) => (Number(row.frmbed) > 0 || (row.PropertyTypeCode === 'A' && Number(row.RP_AprBldg) >= 20000) ? ['property', null] : byLetter('PropertyTypeCode').of(row, unit)) },
  }),
  mapped({
    fips: '20191', state: 'KS', name: 'Sumner County', publisher: 'Sumner County', dataset: 'homes of June 2023',
    layer: 'https://services6.arcgis.com/1T9VnnU2vFIMRmpS/arcgis/rest/services/Parcels_ResNoMulti/FeatureServer/0', zones: () => censusZones('671', '670', '672'), least: 6500, slow: true,
    number: 'PID', ...wholeAddress('PropAddr', 'KS'), drawnAcres: 'GIS_Acres', year: 'YearBuilt', beds: 'Bedrooms', full: 'FullBaths', half: 'HalfBaths', stories: { columns: ['MSStyle'], of: (row) => ({ '1 Story': 1, '1 1/2 Story Finished': 1.5, '1 1/2 Story Unfinished': 1.5, '2 Story': 2 }[row.MSStyle] || null) },
    kind: { columns: ['ArchStyle'], of: () => ['property', null] },
  }),
  mapped({
    fips: '20055', state: 'KS', name: 'Finney County', publisher: 'Finney County', dataset: 'parcels',
    layer: 'https://services2.arcgis.com/PRSAN33Jrc6Rh3tB/arcgis/rest/services/Taxing_Units/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('678', '679'), areas: '3420', least: 10000,
    number: 'ParcelID', ...wholeAddress('SitusAddre', 'KS'), market: 'FinalTotal', kind: byLetter('SUBCLASS'),
  }),
  mapped({
    fips: '20131', state: 'KS', name: 'Nemaha County', publisher: 'Nemaha County and the City of Sabetha', dataset: 'parcels of January 2026',
    layer: 'https://services7.arcgis.com/agXTwtJstuufpe9j/arcgis/rest/services/Parcels_Public/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('664', '665', '660'), areas: '3419', least: 4500,
    number: 'KSPID', ...wholeAddress('PropertyAd', 'KS'), market: 'FinalTotal', acres: 'Acres', kind: byLetter('PropertyTy'),
  }),
  mapped({
    fips: '20123', state: 'KS', name: 'Mitchell County', publisher: 'Mitchell County', dataset: 'parcels',
    layer: 'https://services5.arcgis.com/Acs1p0HMMkJAKf35/arcgis/rest/services/MC_PARCEL/FeatureServer/1310', zones: () => censusZones('674', '676', '669', '675'), least: 3000,
    number: 'PropertyNumber', ...wholeAddress('SitusAddress', 'KS'), acres: 'ACREAGE', kind: byLetter('fpropclass'),
  }),
  mapped({
    fips: '20077', state: 'KS', name: 'Harper County', publisher: 'Harper County', dataset: 'parcels',
    layer: 'https://services6.arcgis.com/GKq4RnDdbsaLi3mo/arcgis/rest/services/Parcels/FeatureServer/0', zones: () => censusZones('670', '671'), areas: '3420', least: 3300,
    number: 'PID', ...wholeAddress('PropertyAddress', 'KS'), market: 'FinalTotal', land: 'FinalLand', building: 'FinalBuilding', valueYear: 'TaxYr1', acres: 'Acres', kind: byLetter('PropertyTypeCode'),
  }),
  mapped({
    fips: '20051', state: 'KS', name: 'Ellis County', publisher: 'Ellis County and the City of Hays', dataset: 'parcels',
    layer: 'https://services7.arcgis.com/SS8n1Cwx5lEASI6w/arcgis/rest/services/PW_Map_Data/FeatureServer/7', zones: () => censusZones('676', '675'), least: 10200,
    number: 'QuickRefID', ...wholeAddress('SitusAddre', 'KS'), acres: 'Size_Acres', market: 'AppraisedT', land: 'AppraisedL', building: 'AppraisedB', kind: byLetter('PropertyTy'),
    words: { columns: ['PropertyTy'], of: (row) => ({ R: 'Residential', F: 'Farm home', V: 'Vacant land', A: 'Agricultural' }[String(row.PropertyTy ?? '').trim()] || null) },
  }),
  mapped({
    fips: '20029', state: 'KS', name: 'Cloud County', publisher: 'Cloud County', dataset: 'parcels',
    layer: 'https://services9.arcgis.com/yGerJCngvNpaN2km/arcgis/rest/services/CloudCoKSwebGIS_gdb/FeatureServer/6', zones: () => censusZones('669', '674', '672'), least: 6500,
    // "123 N 80TH RD / US81HWY": the road's other name after a slash.
    number: 'QuickRefID', ...cloud, line: { columns: cloud.line.columns, of: (row) => cloud.line.of(row).replace(/\s*\/.*$/, '') }, acres: 'ACRES',
    kind: { columns: ['PropTypeDesc'], of: (row) => (/^(?:Residential|Farm Homesite)$/.test(row.PropTypeDesc || '') ? ['property', null] : /^(?:Vacant|Agricultural Use)$/.test(row.PropTypeDesc || '') ? ['parcel', null] : ['other', null]) },
    words: { columns: ['PropTypeDesc'], of: (row) => ({ Residential: 'Residential', 'Farm Homesite': 'Farm home', Vacant: 'Vacant land', 'Agricultural Use': 'Agricultural' }[row.PropTypeDesc] || null) },
  }),
  mapped({
    fips: '20155', state: 'KS', name: 'Reno County', publisher: 'Reno County', dataset: 'parcels',
    layer: 'https://services6.arcgis.com/Z4v2bMJenWjCbO4R/arcgis/rest/services/EH_Project_Updates_view/FeatureServer/7', zones: () => censusZones('675', '670', '671'), least: 22300,
    number: 'QuickRefNum', ...wholeAddress('PROPADD', 'KS'), acres: 'ACRES', kind: byLetter('CLASS'), words: { columns: ['CLASS'], of: (row) => KANSAS_WORDS[String(row.CLASS ?? '').trim()] || null },
  }),
  mapped({
    fips: '20169', state: 'KS', name: 'Saline County', publisher: 'Saline County', dataset: 'parcels',
    layer: 'https://services2.arcgis.com/cuBVqVP04yYSBGZ9/arcgis/rest/services/Parcels_1/FeatureServer/0', read: { oid: 'FID', pageSize: 1000 }, zones: () => censusZones('674', '672'), least: 19200,
    number: 'QUICKREFID', line: 'SITUSADDRE', city: 'SITUSCITY', zip: 'SITUSZIP', acres: 'CLACRE', market: 'TOTALVAL', land: 'LANDVAL', building: 'BUILDVAL', kind: byLetter('PROPCL'), words: { columns: ['PROPCL'], of: (row) => KANSAS_WORDS[String(row.PROPCL ?? '').trim()] || null },
  }),
  mapped({
    fips: '20175', state: 'KS', name: 'Seward County', publisher: 'Seward County and the City of Liberal', dataset: 'parcels',
    layer: 'https://services6.arcgis.com/nRkmtZHjCBp13izw/arcgis/rest/services/Parcels_CityDec032024/FeatureServer/31', read: { oid: 'FID' }, zones: () => censusZones('679', '678'), least: 6000,
    number: 'QuickRef_1', line: 'SitusAdd_1', acres: 'ACREAGE',
  }),
]);
