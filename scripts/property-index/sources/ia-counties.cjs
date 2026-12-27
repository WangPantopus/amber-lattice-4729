'use strict';
// Iowa counties from their parcels' own map layer (read December 22, 2026). An Iowa assessment is the property's full market value, by law.
//   Cerro Gordo (Mason City, Clear Lake): the county GIS office's parcels from its Tyler tax system: only "as is" disclaimers are stated
//   Winneshiek (Decorah): the county's parcels, with class and acres, and no limit on use stated on them or on the county's own pages
//   Buchanan (Independence): the county's parcels as the City of Independence posts them, with class and acres, no terms stated
//   Van Buren (Keosauqua): the county's parcels, with class and value, no terms stated
//   Wapello (Ottumwa) and Mahaska (Oskaloosa): the counties' parcels on their county seats' accounts, and Floyd (Charles City) on its own: no terms stated on any. Wapello and Mahaska also sell theirs, with no
//     words on their use
//   Black Hawk (Waterloo, Cedar Falls): the county's parcels, with class and value, with only a disclaimer stated
//   Dallas (West Des Moines, Waukee, Adel): the parcels on the county's own map server, with class, value, living area and stories, no terms stated
//   Warren (Indianola, Norwalk, Carlisle): the county's parcels on its own map server, with class, value and the last sale, no terms stated (read December 23, 2026)
//   Marshall (Marshalltown) and Jasper (Newton): the counties' own map servers, with class, and value in Marshall: only disclaimers (read December 23, 2026). Marshall also sells its parcels, with no words on their use
//   Grundy (Grundy Center): the county's "public cadastral parcel layer", with class (read December 23, 2026)
//   Chickasaw (New Hampton): the county's parcels as the City of New Hampton posts them, no terms stated, with lot measured on the map (read December 23, 2026)
//   Decatur (Leon, Lamoni): the parcels of June 2026 that the county's public map draws, no terms stated, with class and value (read December 23, 2026). The county is moving to another map, so this copy may stop
// Address and lot in all of them, and value in Cerro Gordo, Van Buren, Black Hawk, Dallas, Warren, Marshall and Decatur. No year built, bedrooms or baths, size only in Dallas and sales only in Warren. The deed and contract holders' columns are never asked for.
// Read December 23, 2026, after the founder's yes of that day:
//   Pottawattamie (Council Bluffs): the county GIS's public parcels and the assessor's sales, with value and lot; its terms ask whoever uses them to answer for claims. Crawford (Denison): the county's official public map, with value;
//     its website's terms speak of the website. Monroe (Albia): the parcels the county's public viewer draws, no terms stated, with class, value and lot. Jones (Anamosa): parcels and addresses of July 2023 as Linn County posts them, for address and lot

const path = require('node:path');
const { layerRows, cached } = require('../lib/services.cjs');
const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped, wholeAddress } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

const sum = (...columns) => ({ columns, of: (row) => columns.reduce((total, name) => total + (Number(row[name]) || 0), 0) || null });
/** The town and ZIP of "WATERLOO, IA 50701". */
const townLine = (column) => ({ city: { columns: [column], of: (row) => /^\s*(.*?),?\s+IA\b/i.exec(row[column] || '')?.[1] || '' }, zip: { columns: [column], of: (row) => /\b(5\d{4})\b/.exec(row[column] || '')?.[1] || '' } });
/** What an Iowa class letter and the dwelling's own value say: R homes, A farms, M three homes and more, C business, I industry. A home or a farm with no dwelling is land. */
const lettered = (column, dwelling) => ({
  kind: { columns: [column, dwelling], of: (row) => {
    const letter = String(row[column] ?? '').trim()[0]?.toUpperCase();
    if (letter === 'M') return ['building', 'apartment'];
    return /^[RA]$/.test(letter || '') ? [Number(row[dwelling]) > 0 ? 'property' : 'parcel', null] : ['other', null];
  } },
  words: { columns: [column], of: (row) => ({ R: 'Residential', A: 'Agricultural', M: 'Apartments', C: 'Commercial', I: 'Industrial' }[String(row[column] ?? '').trim()[0]?.toUpperCase()] || null) },
});

/** Monroe's classes in words. A home's own value is with its buildings', a farmhouse's in a column of its own. */
const monroe = (row) => {
  const said = String(row.CLASS ?? '').trim();
  if (said === 'Residential') return [Number(row.TOTAL_BLDVAL) > 0 ? 'property' : 'parcel', null, 'Residential'];
  if (said === 'Agricultural') return [Number(row.TOTAL_DWLVAL) > 0 ? 'property' : 'parcel', null, 'Agricultural'];
  return /^(?:Res 3\+|Multiple)$/.test(said) ? ['building', null, null] : ['other', null, said || null];
};

const DALLAS = 'https://gis.dallascountyiowa.gov/arcgis/rest/services/';
const letters = lettered('PropertyClass', 'FullDwellingValue');
// Dallas's homes are in a layer of their own: parcel number -> its living area and style. Where a parcel has several, which one the address means isn't said.
const dallas = new Map();
async function dallasHomes(work) {
  dallas.clear();
  const homes = () => layerRows(`${DALLAS}Assessor/ResidentialParcelInfo/MapServer/70`, ['PARCELID', 'TotalLivingArea', 'StoryHeight', 'RecCount'], { pageSize: 1000 });
  for await (const row of cached(path.join(work, 'ia-counties', '19049', 'homes.jsonl.gz'), homes)) if (Number(row.RecCount) === 1) dallas.set(row.PARCELID, row);
  if (dallas.size < 30000) throw new Error('Dallas County\'s list of homes is no longer all there');
}

const JONES = 'https://services.arcgis.com/i14SLLmXo7Hn9vNc/arcgis/rest/services/Jones_County_Data/FeatureServer/';
const POTTAWATTAMIE = 'https://gis.pottcounty-ia.gov/arcgis/rest/services/PublicDataEnterprise/';
// Pottawattamie's sales, by parcel: the newest of those its assessor calls normal.
const sold = new Map();
async function pottawattamieSales(work) {
  sold.clear();
  const rows = () => layerRows(`${POTTAWATTAMIE}PublicData_Assessor_Sale/FeatureServer/0`, ['GISNUM', 'NUTCODE', 'SLSAMT', 'SLSDATE']);
  for await (const row of cached(path.join(work, 'ia-counties', '19155', 'sales.jsonl.gz'), rows)) {
    const key = String(row.GISNUM ?? '').trim();
    if (/^0+\b/.test(row.NUTCODE || '') && !(sold.get(key)?.SLSDATE >= row.SLSDATE)) sold.set(key, row);
  }
}

module.exports = severalLayers('ia-counties', [
  mapped({
    fips: '19033', state: 'IA', name: 'Cerro Gordo County', publisher: 'Cerro Gordo County', dataset: 'tax parcels',
    layer: 'https://services7.arcgis.com/qyyoWTywHfayX67L/arcgis/rest/services/Tax_Parcels_Feature_Service/FeatureServer/0', zones: () => censusZones('504', '506'), least: 18000,
    number: 'PARCELID', line: 'Tyler_FullSitus', city: 'Tyler_SitusCityName', zip: 'Tyler_SitusPostalCode', acres: 'Tyler_FullAcres',
    market: 'Tyler_AssessedTotalValue', land: 'Tyler_AssessedLandValue', building: sum('Tyler_AssessedDwellingValue', 'Tyler_AssessedBuildingValue'),
  }),
  // Its class is a letter: R homes, A farms, C business, I industry. Those with none are exempt.
  mapped({
    fips: '19191', state: 'IA', name: 'Winneshiek County', publisher: 'Winneshiek County', dataset: 'parcels',
    layer: 'https://services2.arcgis.com/IwgfhtT0PgoXVtxM/arcgis/rest/services/WinneshiekParcels/FeatureServer/3', zones: () => censusZones('521', '520', '521'), areas: '102675', least: 7000,
    number: 'PIN', line: 'location', city: 'city', acres: 'grossacres',
    kind: { columns: ['class'], of: (row) => (/^[RA]$/.test(String(row.class ?? '').trim()) ? ['property', null] : ['other', null]) },
    words: { columns: ['class'], of: (row) => ({ R: 'Residential', A: 'Agricultural', C: 'Commercial', I: 'Industrial' }[String(row.class ?? '').trim()] || null) },
  }),
  // R homes, A bare farmland and "A, AD" with a farmhouse, M three homes and more, C business, I industry.
  mapped({
    fips: '19019', state: 'IA', name: 'Buchanan County', publisher: 'Buchanan County and the City of Independence', dataset: 'parcels',
    layer: 'https://services2.arcgis.com/tYzMC5F5v21mpREX/arcgis/rest/services/Independence_Parcels/FeatureServer/0', zones: () => censusZones('506', '523', '522'), areas: '3417', least: 8000,
    number: 'PIN', line: 'SitusAddress', city: 'Situs_City', acres: 'Acreage',
    kind: { columns: ['PropertyClass'], of: (row) => ({ R: ['property', null], A: ['parcel', null], 'A, AD': ['property', null], M: ['building', 'apartment'], 'C, R': ['building', null] }[String(row.PropertyClass ?? '').trim()] || ['other', null]) },
    words: { columns: ['PropertyClass'], of: (row) => ({ R: 'Residential', A: 'Agricultural', 'A, AD': 'Farm', M: 'Apartments', C: 'Commercial', I: 'Industrial' }[String(row.PropertyClass ?? '').trim()] || null) },
  }),
  mapped({
    fips: '19177', state: 'IA', name: 'Van Buren County', publisher: 'Van Buren County', dataset: 'parcels',
    layer: 'https://services7.arcgis.com/LyehP2GGSSSIG2rN/arcgis/rest/services/Master/FeatureServer/17', zones: () => censusZones('525', '526'), areas: '3418', least: 3500,
    number: 'PIN', ...wholeAddress('ADDRESS', 'IA', ['KEOSAUQUA', 'BONAPARTE', 'FARMINGTON', 'STOCKPORT', 'MILTON', 'DOUDS', 'LEANDO', 'CANTRIL', 'BIRMINGHAM', 'M(?:OUN)?T STERLING', 'SELMA', 'HILLSBORO', 'LIBERTYVILLE', 'ELDON', 'FAIRFIELD']), acres: 'TOTAL_ACRES', market: 'TOTAL_VALUE', land: 'TOTAL_LNDVAL', building: sum('TOTAL_DWLVAL', 'TOTAL_BLDVAL'),
    kind: { columns: ['CLASS', 'TOTAL_DWELLINGS', 'TOTAL_BLDVAL', 'TOTAL_DWLVAL'], of: (row) => {
      const built = Number(row.TOTAL_BLDVAL) > 0 || Number(row.TOTAL_DWLVAL) > 0;
      if (/^Res 3/.test(row.CLASS || '')) return ['building', 'apartment'];
      if (/^(?:Residential|Agricultural)$/.test(String(row.CLASS ?? '').trim())) return Number(row.TOTAL_DWELLINGS) > 0 ? ['property', null] : built && row.CLASS === 'Residential' ? ['property', null] : ['parcel', null];
      return ['other', null];
    } },
    words: { columns: ['CLASS'], of: (row) => (/^(?:Residential|Agricultural|Commercial|Industrial)$/.test(String(row.CLASS ?? '').trim()) ? row.CLASS : null) },
  }),
  mapped({
    fips: '19013', state: 'IA', name: 'Black Hawk County', publisher: 'Black Hawk County', dataset: 'parcels',
    layer: 'https://services5.arcgis.com/ya62ECiavqTkK0wv/arcgis/rest/services/ParcelFabricPublished_gdb/FeatureServer/15', zones: () => censusZones('506', '507'), least: 42000,
    number: 'parcel', line: 'propertyad', ...townLine('property_2'), acres: 'acres', market: sum('landval', 'bldgval', 'dwlgval'), land: 'landval', building: sum('dwlgval', 'bldgval'), ...lettered('class_subc', 'dwlgval'),
  }),
  mapped({
    fips: '19049', state: 'IA', name: 'Dallas County', publisher: 'Dallas County', dataset: 'parcels',
    layer: `${DALLAS}Public/Parcels/MapServer/0`, read: { pageSize: 1000, outlines: true }, before: dallasHomes, zones: () => censusZones('500', '502', '503', '501'), least: 36000,
    number: 'PARCELID', line: ['SitusStreetNumber', 'SitusPreDirection', 'SitusStreetName', 'SitusStreetType', 'SitusPostDirection'], unit: 'SitusUnit', city: 'SitusCityName', zip: 'SitusPostalCode', acres: 'NetAcres', market: 'FullTotalValue', land: 'FullLandValue',
    building: sum('FullDwellingValue', 'FullBuildingValue'), sqft: { columns: [], from: ['TotalLivingArea'], of: (row) => dallas.get(row.PARCELID)?.TotalLivingArea },
    stories: { columns: [], from: ['StoryHeight'], of: (row) => { const [, whole, top, of] = /^(\d)(?: (\d)\/(\d))? Story/.exec(dallas.get(row.PARCELID)?.StoryHeight || '') || []; return whole ? Number(whole) + (top ? top / of : 0) : null; } },
    kind: { columns: ['PropertyClass', 'FullDwellingValue'], of: (row) => {
      const style = dallas.get(row.PARCELID)?.StoryHeight || '';
      return /Townhouse/.test(style) ? ['property', 'townhouse'] : /^Mfd Home/.test(style) ? ['property', 'mobile_home'] : /Story|^Split/.test(style) ? ['property', 'house'] : letters.kind.of(row);
    } }, words: letters.words,
  }),
  mapped({
    fips: '19179', state: 'IA', name: 'Wapello County', publisher: 'Wapello County and the City of Ottumwa', dataset: 'parcels',
    layer: 'https://services3.arcgis.com/aLwLS213i9i4uE4V/arcgis/rest/services/Zoning_Districts/FeatureServer/1', read: { oid: 'FID' }, zones: () => censusZones('525', '526'), areas: '3418', least: 11000, slow: true,
    number: 'Parcel', line: [{ columns: ['HOUSENUM'], of: (row) => String(row.HOUSENUM ?? '').trim() }, 'ADDRESS'], acres: 'DEEDEDACRE',
  }),
  mapped({
    fips: '19123', state: 'IA', name: 'Mahaska County', publisher: 'Mahaska County and the City of Oskaloosa', dataset: 'parcels of September 2023',
    layer: 'https://services7.arcgis.com/zJyxPPclxiaGtLK4/arcgis/rest/services/Oskaloosa_Zoning_Map_WFL1/FeatureServer/6', read: { oid: 'FID' }, zones: () => censusZones('525', '501', '502', '500'), least: 6500, slow: true,
    number: 'PARCELID', line: 'LOCATION', acres: 'Acres',
    kind: { columns: ['CLASS'], of: (row) => ({ R: ['property', null], A: ['property', null], M: ['building', 'apartment'] }[String(row.CLASS ?? '').trim()[0]] || (row.CLASS ? ['other', null] : ['property', null])) },
  }),
  mapped({
    fips: '19067', state: 'IA', name: 'Floyd County', publisher: 'Floyd County', dataset: 'parcels',
    layer: 'https://services7.arcgis.com/FVmz1L0MP7r0hO4r/arcgis/rest/services/Parcels/FeatureServer/0', read: { pageSize: 1000 }, zones: () => censusZones('506', '504', '506'), areas: '3417', least: 4500,
    number: 'PARCELID', line: 'LOCATION', acres: 'NETACRES',
    kind: { columns: ['CLASS'], of: (row) => ({ R: ['property', null], A: ['property', null], M: ['building', 'apartment'] }[String(row.CLASS ?? '').trim()[0]] || (row.CLASS ? ['other', null] : ['property', null])) },
  }),
  // A sale's code is 0 when nothing about it was out of the ordinary; the state's other codes are family transfers, foreclosures, several parcels at once and the like, whose prices aren't read.
  mapped({
    fips: '19181', state: 'IA', name: 'Warren County', publisher: 'Warren County', dataset: 'parcels',
    layer: 'https://maps.warrencountyia.org/arcgis/rest/services/Pictometry/ParcelsWFS/MapServer/0', read: { pageSize: 1000, outlines: true }, zones: () => censusZones('501', '502', '500', '503'), least: 20000,
    number: 'PARCELID', line: 'ADDRESS', acres: 'NetAcres', market: 'TotalValue', land: 'Land', building: sum('Dwell', 'Building'), ...lettered('CLASS', 'Dwell'),
    sale: { price: { columns: ['SLSAMT', 'NUTC'], of: (row) => (row.NUTC === 0 ? row.SLSAMT : null) }, date: 'SLSDATE', good: { columns: ['NUTC'], of: (row) => row.NUTC === 0 } },
  }),
  mapped({
    fips: '19127', state: 'IA', name: 'Marshall County', publisher: 'Marshall County', dataset: 'parcels',
    layer: 'https://gis.marshallcountyia.gov/arcgis/rest/services/WebParcels/MapServer/0', read: { oid: 'OBJECTID_12', pageSize: 1000, outlines: true }, zones: () => censusZones('501', '500', '506', '502'), homeLots: 20000, least: 14500,
    number: 'parcel_number', line: 'property_address', ...townLine('property_csz'), acres: 'gross_acres', market: 'assessed_value',
    kind: { columns: ['property_class'], of: (row) => {
      const said = String(row.property_class ?? '').trim();
      return /^RES 3\+/.test(said) ? ['building', 'apartment'] : /^(?:COMMERCIAL|INDUSTRIAL)/.test(said) ? ['other', null] : ['property', null];
    } },
    words: { columns: ['property_class'], of: (row) => ({ RESIDENTIAL: 'Residential', AGRICULTURAL: 'Agricultural', 'RES ON AG LAND': 'Agricultural', 'RES 3+': 'Apartments', COMMERCIAL: 'Commercial', INDUSTRIAL: 'Industrial' }[String(row.property_class ?? '').trim()] || null) },
  }),
  // Its City column is partly the owner's, so the town comes from the map of ZIP codes.
  mapped({
    fips: '19099', state: 'IA', name: 'Jasper County', publisher: 'Jasper County', dataset: 'parcels',
    layer: 'https://gis.jasperia.org/arcgis/rest/services/Public/Parcels/MapServer/0', read: { pageSize: 1000, outlines: true }, zones: () => censusZones('502', '500', '501'), areas: '3418', least: 14100,
    number: 'ParcelID', line: 'FullSitus', acres: 'NetAcres', ...lettered('PropClass', 'NumOfDwell'),
  }),
  mapped({
    fips: '19075', state: 'IA', name: 'Grundy County', publisher: 'Grundy County', dataset: 'parcels',
    layer: 'https://services9.arcgis.com/OByJ3xhDbxAXgMbp/arcgis/rest/services/Parcels/FeatureServer/0', zones: () => censusZones('506', '504', '500'), areas: '3417', least: 5200,
    number: 'PARCELID', line: 'ADDRESS', acres: 'CMSGROSSAC',
    // "A" is farmland, "A, AD" a farm with a home on it, and "C, R" a business and a home.
    kind: { columns: ['CLASS'], of: (row) => ({ R: ['property', null], 'A, AD': ['property', null], A: ['parcel', null], M: ['building', 'apartment'], 'C, R': ['building', null], '': ['property', null] }[String(row.CLASS ?? '').trim()] || ['other', null]) },
    words: { columns: ['CLASS'], of: (row) => ({ R: 'Residential', 'A, AD': 'Farm with a home', A: 'Farmland', M: 'Apartments', C: 'Commercial', I: 'Industrial' }[String(row.CLASS ?? '').trim()] || null) },
  }),
  mapped({
    fips: '19037', state: 'IA', name: 'Chickasaw County', publisher: 'Chickasaw County and the City of New Hampton', dataset: 'parcels',
    layer: 'https://services6.arcgis.com/gTVQjOemHjQpAWul/arcgis/rest/services/Parcels/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('506', '521', '504'), areas: '3417', least: 5200,
    number: 'ParcelNum', line: 'Situs',
  }),
  mapped({
    fips: '19053', state: 'IA', name: 'Decatur County', publisher: 'Decatur County', dataset: 'parcels of June 2026',
    layer: 'https://services.arcgis.com/4YineAQdtmx0tv46/arcgis/rest/services/Parcel_Decatur/FeatureServer/0', zones: () => censusZones('501', '500', '502'), areas: '3418', least: 3100,
    number: 'ParcelNumber', line: ['SitusStreetNumber', 'SitusPreDirection', 'SitusStreetName', 'SitusStreetType', 'SitusPostDirection'], market: 'FullTotalValue', land: 'FullLandValue', building: sum('FullBuildingValue', 'FullDwellingValue'), acres: 'NetAcres', drawnAcres: 'Acreage',
    ...lettered('PropertyClass', 'FullDwellingValue'),
  }),
  mapped({
    fips: '19155', state: 'IA', name: 'Pottawattamie County', publisher: 'Pottawattamie County GIS and Assessor', dataset: 'parcels and assessor sales',
    layer: `${POTTAWATTAMIE}PublicData_Parcels/FeatureServer/0`, before: pottawattamieSales, zones: () => censusZones('515', '514', '516'), least: 29000,
    number: 'PIN', ...wholeAddress('ADDRESS', 'IA'), acres: 'NETACRES', market: 'TOTALVALUE', land: 'LANDVALUE', building: sum('DWELLVALUE', 'BLDGVALUE'), ...lettered('PROPCLASS', 'DWELLVALUE'),
    sale: { price: { columns: [], from: ['SLSAMT'], of: (row) => sold.get(String(row.PIN).trim())?.SLSAMT }, date: { columns: [], from: ['SLSDATE'], of: (row) => sold.get(String(row.PIN).trim())?.SLSDATE }, good: { columns: [], of: () => true } },
  }),
  mapped({
    fips: '19047', state: 'IA', name: 'Crawford County', publisher: 'Crawford County Assessor', dataset: 'parcels',
    layer: 'https://services.arcgis.com/4YineAQdtmx0tv46/arcgis/rest/services/Parcel_CrawfordIA/FeatureServer/0', read: { oid: 'ObjectId2' }, zones: () => censusZones('514', '515', '510'), areas: '3417', least: 6400,
    number: 'ParcelNumber', line: ['SitusStreetNumber', 'SitusStreetName'], city: 'SitusCityName', zip: 'SitusPostalCode', acres: 'NetAcres', market: 'AssessedTotalValue', land: 'AssessedLandValue', building: sum('AssessedDwellingValue', 'AssessedBuildingValue'),
    kind: { columns: ['AssessedDwellingValue', 'AssessedBuildingValue'], of: (row) => [Number(row.AssessedDwellingValue) > 0 ? 'property' : Number(row.AssessedBuildingValue) > 20000 ? 'other' : 'parcel', null] },
  }),
  mapped({
    fips: '19105', state: 'IA', name: 'Jones County', publisher: 'Jones County, as Linn County posts it', dataset: 'parcels and addresses of 2023',
    layer: `${JONES}1`, zones: () => censusZones('522', '523', '520'), areas: '3417', slow: true, least: 8000,
    number: 'PIN', list: { layer: `${JONES}0`, columns: ['Address', 'City', 'Zip'], line: (row) => row.Address, city: (row) => row.City, zip: (row) => row.Zip },
  }),
  mapped({
    fips: '19135', state: 'IA', name: 'Monroe County', publisher: 'Monroe County', dataset: 'parcels',
    layer: 'https://services3.arcgis.com/rPGIngGsuNJl5jbk/arcgis/rest/services/Monroe_Features/FeatureServer/0', zones: () => censusZones('525', '501', '500'), areas: '3418', least: 3300,
    number: 'PIN', ...wholeAddress('ADDRESS', 'IA', ['ALBIA', 'LOVILIA', 'MELROSE', 'MORAVIA', 'EDDYVILLE', 'BLAKESBURG', 'HITEMAN', 'BUSSEY', 'CHARITON', 'RUSSELL', 'KNOXVILLE', 'HAMILTON', 'TRACY', 'AVERY']), acres: 'TOTAL_ACRES', market: 'TOTAL_VALUE', land: 'TOTAL_LNDVAL', building: sum('TOTAL_DWLVAL', 'TOTAL_BLDVAL'),
    kind: { columns: ['CLASS', 'TOTAL_BLDVAL', 'TOTAL_DWLVAL'], of: (row) => monroe(row).slice(0, 2) }, words: { columns: ['CLASS', 'TOTAL_BLDVAL', 'TOTAL_DWLVAL'], of: (row) => monroe(row)[2] },
  }),
]);
