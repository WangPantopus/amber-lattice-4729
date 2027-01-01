'use strict';
// Pennsylvania counties with an open parcel layer of their own (all read December 22, 2026):
//   Lackawanna (Scranton), its own map server: no terms stated on it, and the county site's terms page is blank
//   Northumberland (Sunbury, Shamokin), "County-wide address and parcel data" for tax year 2027: no terms stated; the county's websites ask scripts to stay out and aren't read
//   Bedford: the county's parcels on its ArcGIS Online, no terms stated there or on the county's GIS and assessment pages, with year built, living area and the last sale
//   Adams (Gettysburg, Hanover's edge), its own map server: only disclaimers. The county also sells the parcels ($300), with no words on their use
//   Lycoming (Williamsport), its own map server: address and lot, only disclaimers
//   Union (Lewisburg, Mifflinburg): the county's parcels with year built, size and the last sale; the state's clearinghouse gives the county's parcels as CC0
//   Forest (Tionesta, Marienville): the county's parcels, for reference
//   Fulton (McConnellsburg): the county's parcels, no terms stated. The county also sells its data, with no words on its use
//   Northampton (Easton, Bethlehem's east, Nazareth): the county's own map server, with the Assessor's facts: year built, living area, stories, bedrooms, baths, assessed value (half of its 1995 value) and the last sale. No terms
//     stated on it. The county also sells the same parcels by letter ($6,240), with no words on their use
//   Centre (State College, Bellefonte): the county's own "standard parcel file PLUS sale price and assessed value" and its address points, "as is" (read December 23, 2026), with living area and the last sale. The
//     CC-BY-SA tag on its data site's own entry is what the site software writes there, and none of its data says it
//   Bradford (Towanda, Sayre): the county's tax parcels, posted again under a new date now and then, with only disclaimers, and its address list as the state's clearinghouse gives it, with no constraint stated
//     (read December 23, 2026), with lot and the last sale. The county also sells its data, with no words on its use
//   Blair (Altoona, Hollidaysburg): the parcels on the county's own map server, as its public Parcel Viewer shows them, "as is" (read December 23, 2026), with living area, stories, the assessment of its base
//     year, 2017, and the last sale. The county also sells its data ($1,442.89 at the most), with no words on its use. The clearinghouse's copy asks for an indemnity and isn't read
//   Butler (Cranberry, Butler, Zelienople): the county's own map server, only disclaimers (read December 23, 2026). The county also sells its data, with no words on its use
//   Clinton (Lock Haven, Mill Hall): the county's own map server, no terms stated (read December 23, 2026). The county also sells a subscription to its assessment pages, with no words on its use
// Address, kind (Northumberland, Union, Butler), the assessment of each county's own base year (not Adams, Fulton or Lycoming), lot, and the last sale in Northumberland, Bedford, Adams, Union, Northampton, Butler and Clinton. Rooms only in Northampton, and year and size only there and in Bedford and Union. ZIPs come from the Census
// Bureau's ZIP areas. Owner, billing, residency and exemption columns are never asked for.
// Read December 23, 2026, after the founder's yes of that day:
//   Washington: the county GIS's parcels, with class and lot. Perry (New Bloomfield): the county's parcels with its assessment's facts (year built, living area, last sale, lot); its columns called fair market value don't agree with its
//     sales and aren't read. Both ask whoever uses them to answer for claims. Names, owners' addresses and farm tax breaks are never asked for
//   Jefferson (Punxsutawney): the county's parcels on the regional planning commission's account, given for a brownfields inventory, with class and lot
//   Indiana (Indiana, Blairsville): the county's parcels of November 2023, which it gives the state's open catalog with "Use Constraints: None" (read December 23, 2026), with living area and lot. No year; its values and sales are
//     too old to show
//   Somerset: the county's own parcels, with class, assessed value, last sale and lot (read December 23, 2026). Its GIS page, parcel map and this layer only disclaim accuracy; the notice on its real estate search limits what that search
//     gives, which isn't read, and the founder said that day that the pages about the map may be followed. Names, and the town and ZIP, which are the owner's, are never asked for
//   Snyder (Selinsgrove, Middleburg): the parcels of the county's public map, July 2025, with class, assessed value, last sale and lot (read December 23, 2026); its terms ask whoever uses them to answer for claims, which the founder
//     accepted that day. Its farm tax break is never asked for
//   Cambria (Johnstown, Ebensburg), Columbia (Bloomsburg), Montour (Danville) and Venango (Oil City, Franklin): the parcels and addresses each county gives the state's open catalog, where their use has no constraint but, in Cambria, a
//     disclaimer (read December 23, 2026), with address and lot. Lehigh's, of 2021, isn't read
//   Bucks (Levittown, Doylestown), Chester (West Chester, Phoenixville) and Fayette (Uniontown, Connellsville): the same, where each file's page says "Use Constraints: None". The counties' own copies say otherwise: Bucks's "Not for commercial
//     use or resale", Chester's non-commercial and share-alike, and Fayette's property search "solely for personal use". The founder said on December 23, 2026 to use the catalog's; the counties' own are never read. Bucks has assessed value
//     and lot, Chester those and the last sale, Fayette lot. Chester's columns ADDR and ZIP1 are the owner's mail, and its farm values and the exempt codes say who has a tax break: none is asked for or kept

//   Dauphin (Harrisburg, Hershey, Middletown): the county's "Parcel Boundaries", "for reference use only", with assessed value and lot (read December 23, 2026). The county ties a license that passes its own terms on to every later user
//     to other items (its Tax Roll Table, its list of use codes, its buildings), and those aren't read. One of the codes that pay no tax holds some 560 ordinary houses, so no code is kept and none of them is called anything but a home

const path = require('node:path');
const { word } = require('../lib/values.cjs');
const { severalLayers, homeRecord } = require('../lib/one-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { mapped, withoutUnit } = require('../lib/mapped-layer.cjs');
const { getJson, newestService } = require('../lib/services.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { addressesByParcel } = require('../lib/address-lists.cjs');
const { positive } = require('../lib/values.cjs');

/** A year in two columns, its century ("20") and the rest ("7"). */
const wholeYear = (century, year) => (positive(century) ? `${century}${String(year ?? '').padStart(2, '0')}` : String(year ?? ''));

const number = (text) => Number(String(text ?? '').replace(/[$,\s]/g, '')) || null;

// Butler's own letters for a parcel's use, those that say it plainly; another's kind comes from whether anything is built there.
const BUTLER = {
  LRES: ['property', null, 'Residential'], FARM: ['property', null, 'Farm'], VAC: ['parcel', null, 'Vacant land'], VACT: ['parcel', null, 'Vacant land'], COND: ['property', 'townhouse', 'Condominium'], APT: ['building', 'apartment', 'Apartments'], DUPX: ['building', 'multi_unit', 'Duplex'],
  TRIX: ['building', 'multi_unit', 'Triplex'], COMM: ['other', null, 'Commercial'], COM: ['other', null, 'Commercial'], COM2: ['other', null, 'Commercial'], IND: ['other', null, 'Industrial'],
};
const BUTLER_OTHER = /^(?:COMX|CHUR|GOVN|T?CEM|CLUB|SCH|HANG|FIRE|HOTE|POST|GOLF|TOWR|PARK|GAME|CORT)$/;
const butlerKind = (row, unit) => {
  const code = String(row.LandUseCode ?? '').trim();
  if (code === 'COND' && unit) return ['unit', 'condo'];
  if (BUTLER_OTHER.test(code)) return ['other', null];
  return BUTLER[code]?.slice(0, 2) || [positive(row.AssessedLandValue) ? 'property' : 'parcel', null];
};

// "123 MAIN ST L 12 SCRANTON PA 18503": the lot on its plat and the town after a street, which its columns say too.
const LOT = /\s+(?:W?L-?\s?\d|WD\s?\d|REAR\b).*$/;
const TOWNS = ['SCRANTON', 'DUNMORE', 'CARBONDALE', 'OLD FORGE', 'S ABINGTON', 'SOUTH ABINGTON', 'ARCHBALD', 'SCOTT', 'DICKSON CITY', 'JEFFERSON', 'MOOSIC', 'JESSUP', 'CLARKS SUMMIT', 'CLARKS GREEN', 'OLYPHANT', 'TAYLOR', 'THROOP', 'BLAKELY', 'PECKVILLE', 'FELL', 'SIMPSON', 'NEWTON',
  'GREENFIELD', 'CLIFTON', 'SPRING BROOK', 'COVINGTON', 'ROARING BROOK', 'MAYFIELD', 'MADISON', 'JERMYN', 'RANSOM', 'DALTON', 'THORNHURST', 'BENTON', 'MOSCOW', 'VANDLING', 'WAVERLY', 'GLENBURN', 'LA PLUME', 'LAPLUME', 'N ABINGTON', 'NORTH ABINGTON', 'W ABINGTON', 'WEST ABINGTON', 'ELMHURST', 'CHINCHILLA', 'FACTORYVILLE', 'GOULDSBORO', 'LEHIGH', 'CARBONDALE'];
const TOWN = new RegExp(`\\s+(?:${TOWNS.join('|')})(?:\\s+(?:CITY|TWP|TOWNSHIP|BOROUGH|BORO))?$`);
function lackawannaLine(location) {
  const [, text, zip] = /^(.*?)(?:\s+PA(?:\s+(\d{5}))?)?$/.exec(String(location || '').toUpperCase().replace(/\s+/g, ' ').trim());
  return { line: text.replace(LOT, '').replace(TOWN, '').replace(LOT, ''), zip };
}

const CENTRE = 'https://services3.arcgis.com/HDjl48g0Y109Q9wX/arcgis/rest/services/';
/** Centre's letters have no list: a living area says a home, and without one L and V are land, C, I and U business. State College's apartments are a business too, so a parcel with several units isn't told apart. */
const centreKind = (row, units) => {
  if (units >= 3 || /^CA/.test(row.Type_ || '') || (positive(row.LivingArea) && !/^[CIU]/.test(row.Type_ || ''))) return ['property', null];
  return /^[LV]/.test(row.Type_ || '') ? ['parcel', null] : [/^[CIU]/.test(row.Type_ || '') ? 'other' : 'property', null];
};

let addresses = null;
const BLAIR = { house: 'Single-family home', multi_unit: 'Two or three homes', mobile_home: 'Manufactured home', apartment: 'Apartments' };
/** Blair's uses: 101 a one-family house, 102 and 103 two and three families, 108 a manufactured home. Its types: R, RT and T homes, A farms, RA apartments, V, L1 and L2 land. */
function blairKind(row) {
  const [use, type, lived] = [String(row.LAND_USE_CODE ?? '').trim(), String(row.PROPERTY_TYPE ?? '').trim(), Number(row.LIVING_AREA_SQFT) > 0];
  if (type === 'RA') return ['building', 'apartment'];
  if (lived && /^10[1238]$/.test(use)) return use === '101' ? ['property', 'house'] : use === '108' ? ['property', 'mobile_home'] : ['building', 'multi_unit'];
  if (/^(?:R|RT|RO|T|A)$/.test(type)) return [lived ? 'property' : 'parcel', null];
  return /^(?:V|L\d)$/.test(type) || !type ? ['parcel', null] : ['other', null];
}

// Washington's street column goes on with the town, cut short where the column ends: "MAIN ST CANONSBU".
const WASHINGTON = ['WASHINGTON', 'CANONSBURG', 'MCMURRAY', 'CHARLEROI', 'VENETIA', 'FINLEYVILLE', 'MCDONALD', 'HOUSTON', 'DONORA', 'MONONGAHELA', 'EIGHTY FOUR', 'BURGETTSTOWN', 'AVELLA', 'CLAYSVILLE', 'MARIANNA', 'HICKORY', 'BULGER', 'FREDERICKTOWN', 'FREDRICKTOWN', 'ALEXANDER',
  'COAL CENTER', 'MIDWAY', 'DAISYTOWN', 'BROWNSVILLE', 'BENTLEYVILLE', 'ELLSWORTH', 'PROSPERITY', 'COKEBURG', 'RICHEYVILLE', 'CECIL', 'LAWRENCE', 'MEADOWLANDS', 'NEW EAGLE', 'BRIDGEVILLE', 'ROSCOE', 'LANGELOTH', 'CLARKSVILLE', 'MUSE', 'VESTABURG', 'STRABANE', 'SCENERY HILL', 'PITTSBURGH',
  'FINLEY', 'STOCKDALE', 'SLOVAN', 'DUNLEVY', 'ELRAMA', 'ATLASBURG', 'MILLSBORO', 'AMITY', 'WESTLAND', 'CLINTON', 'DENBO', 'ELCO', 'VAN VOORHIS', 'JOFFRE', 'MIDDLETOWN', 'GASTONVILLE', 'CALIFORNIA', 'SOUTHVIEW', 'SOUTH PARK', 'LIBRARY', 'IMPERIAL', 'MONONGHAELA', 'EIGHTYFOUR', 'BEALLSVILLE', 'ALLENPORT', 'SPEERS'];
const STREET_END = /^(?:AVE|AVENUE|ST|STREET|RD|ROAD|DR|DRIVE|LN|LANE|CT|COURT|PL|PLACE|BLVD|WAY|CIR|CIRCLE|TER|TERRACE|PIKE|HWY|HIGHWAY|TRL|TRAIL|PKWY|LOOP|EXT|SQ|ALY|ALLEY|RUN|ROW|PLZ|XING|PATH)$/;
function washingtonLine(row) {
  const words = ['legdat_adrno', 'legdat_adrdir', 'legdat_adrstr', 'legdat_adrsuf'].map((name) => String(row[name] ?? '').trim().toUpperCase()).filter(Boolean).join(' ').split(/\s+/);
  for (const count of [3, 2, 1]) {
    const [street, town] = [words.slice(0, -count), words.slice(-count).join(' ').replace(/^(?:N|S|E|W|NORTH|SOUTH|EAST|WEST) (?=[A-Z])/, '')];
    const ends = STREET_END.test(street[street.length - 1] || '');
    // A town cut short counts only after a street's own last word; one in full also after any street's name ("BROADWAY CHARLEROI").
    if (town.length >= 4 && (ends ? WASHINGTON.some((name) => name.startsWith(town)) : WASHINGTON.includes(town) && street.length > 1 && /^[A-Z]{4,}$/.test(street[street.length - 1]) && !/^(?:PORT|FORT|MOUNT|LAKE|WEST|EAST|NORTH|SOUTH)$/.test(street[street.length - 1]))) return street.join(' ');
  }
  return words.join(' ');
}
/** Indiana's too. */
const indiana = (row) => ({ LAND_USE_CODE: row.LAND_USE_C, PROPERTY_TYPE: row.PROPERTY_T, LIVING_AREA_SQFT: row.LIVING_ARE });
/** Perry's columns say the same as Blair's, under names of their own. */
const perry = (row) => ({ LAND_USE_CODE: row.LAND_USE_C, PROPERTY_TYPE: row.PROPERTY_T, LIVING_AREA_SQFT: row.TOT_LIV_A });
/** Jefferson's letters: R homes, F and A farms, VA land. Its columns for values are empty, so whether a home stands there isn't said. */
function jefferson(row) {
  const letter = String(row.ParcelType ?? '').trim();
  if (!letter || /^(?:R|F|A|M|TR)$/.test(letter)) return ['property', null, { R: 'Residential', F: 'Farm', A: 'Agricultural' }[letter] || null];
  return letter === 'VA' ? ['parcel', null, 'Vacant land'] : ['other', null, null];
}

/** Somerset's uses, by their first letters: R homes, A farms, L and V land, C, I, E, P and U business, exempt land and utilities. A home or a farm with no building's value is land. */
function somerset(row) {
  const said = String(row.LNDUSE ?? '').trim(); const built = positive(row.ASSBLD);
  if (/^[RA]/.test(said)) return built ? ['property', null, said[0] === 'R' ? 'Residential' : 'Farm'] : ['parcel', null, 'Vacant land'];
  if (/^[LV]/.test(said)) return [built ? 'property' : 'parcel', null, built ? null : 'Vacant land'];
  return [said ? 'other' : 'property', null, null];
}

/** Snyder's letters: R homes, F and A farms, C, I, E and U business, exempt land and utilities. A home or a farm with no building's value is land. */
function snyder(row) {
  const letter = String(row.LandUseCod ?? '').trim(); const built = positive(row.CurImprVal);
  if (/^[RFA]$/.test(letter)) return built ? ['property', null, letter === 'R' ? 'Residential' : 'Farm'] : ['parcel', null, 'Vacant land'];
  return [letter ? 'other' : 'property', null, null];
}

const PASDA = 'https://mapservices.pasda.psu.edu/server/rest/services/pasda/';
/**
 * A county's file in the state's catalog by its name, which ends in its month ("Bucks County - Parcels 202605"): the newest, and that month's last day. Its place in the list can shift when a file is added, and Bucks keeps one
 * there, its Preserved Parcels, that isn't for business use: `title` is the whole name, so no other is ever read.
 */
const inCatalog = (county, title) => async () => {
  const { layers = [] } = await getJson(`${PASDA}${county}/MapServer?f=json`, 'The state catalog\'s list of a county\'s files');
  const [newest] = layers.map(({ id, name }) => ({ id, month: name.startsWith(`${title} `) ? /^(20\d\d)(0[1-9]|1[0-2])$/.exec(name.slice(title.length + 1)) : null })).filter(({ month }) => month).sort((a, b) => b.month[0] - a.month[0]);
  if (!newest) throw new Error(`The state's catalog no longer has "${title}"`);
  const [, year, month] = newest.month;
  const [last, today] = [new Date(Date.UTC(year, month, 0)), new Date()].map((day) => day.toISOString().slice(0, 10));
  return { url: `${PASDA}${county}/MapServer/${newest.id}`, date: last < today ? last : today };
};
const itsMonth = (about, posted) => posted;
/** "1 1/2 STORY" is 1.5. */
const floors = (text) => {
  const [, whole, half] = /^\s*(\d)( 1\/2)? STORY/.exec(text || '') || [];
  return whole ? Number(whole) + (half ? 0.5 : 0) : null;
};
/** Venango's types: R homes (RA apartments), A farms, V and L land, C, I and U business and utilities. */
function venango(row) {
  const said = String(row.PropertyTy ?? '').trim();
  if (said === 'RA') return ['building', 'apartment', 'Apartments'];
  if (/^[RA]/.test(said)) return ['property', null, said[0] === 'R' ? 'Residential' : 'Farm'];
  return /^(?:V|L\d|LX)/.test(said) ? ['parcel', null, 'Vacant land'] : [said ? 'other' : 'property', null, null];
}

/** Dauphin writes 0 for a blank, and a lot or a unit after the street ("MAIN ST L5", "OAK DR UT12"). */
const said = (text) => (String(text ?? '').trim() === '0' ? '' : String(text ?? '').trim());
const DAUPHIN_UNIT = /\s+(?:UT|UNIT)[\s-]*([A-Z0-9][A-Z0-9.-]*)$/;
const dauphinStreet = (row) => [said(row.house_numb), said(row.prefix_dir), said(row.street_nam).replace(DAUPHIN_UNIT, '').replace(/\s+(?:(?:L|LC|LI|P|T|TR|TRACT|LOT)[\s-]*\d.*|BLDG\s?\d.*|LA|-\s.*)$/, '').replace(/ WY$/, ' WAY'), said(row.street_suf).replace(/^WY$/, 'WAY'), /^[NSEW]$/.test(said(row.post_direc)) ? said(row.post_direc) : ''].filter(Boolean).join(' ');
/** Its codes' first letters: R homes, L land, C business. The rest pay no tax or aren't explained: what stands there isn't said. */
const dauphin = (row) => {
  const [letter] = said(row.py_used_co); const built = positive(row.building);
  if (letter === 'R') return [built ? 'property' : 'parcel', null, built ? 'Residential' : 'Vacant land'];
  if (letter === 'L') return ['parcel', null, null];
  return letter === 'C' ? ['other', null, 'Commercial'] : [built ? 'property' : 'parcel', null, null];
};

/** Bucks's codes: those in the 1000s are homes, in the 2000s land. The catalog doesn't explain the rest, so what stands there isn't said. */
const bucks = (row) => {
  const [first] = String(row.LAND_USE_C ?? '').trim(); const built = positive(row.BUILDING_V);
  if (first === '1') return [built ? 'property' : 'parcel', null, built ? 'Residential' : 'Vacant land'];
  return [built && first !== '2' ? 'property' : 'parcel', null, null];
};
const bucksAcres = (text) => { const [, size, unit] = /^\s*([\d.]+)\s*(AC|SQFT)\b/i.exec(text || '') || []; return size ? Number(size) / (/^AC/i.test(unit) ? 1 : 43560) : null; };
/** Chester's classes: R a home, F a farm, C, I and U business and utilities. E pays no tax and A isn't explained: what stands there isn't said. */
const chester = (row) => {
  const said = String(row.CLASS ?? '').trim(); const built = positive(row.PROP_ASSES);
  if (/^[RF]$/.test(said)) return [built ? 'property' : 'parcel', null, said === 'F' ? 'Farm' : built ? 'Residential' : 'Vacant land'];
  return /^[CIU]$/.test(said) ? ['other', null, null] : [built ? 'property' : 'parcel', null, null];
};
// Chester's own short street words.
const CHESTER = { LA: 'LN', AV: 'AVE', WY: 'WAY', CI: 'CIR', PK: 'PIKE', HW: 'HWY', BL: 'BLVD', RN: 'RUN' };
const chesterStreet = (row) => {
  const unit = String(row.UNIT_TYPE ?? '').trim();
  return (unit ? String(row.FULL_ADDRE ?? '').replace(new RegExp(`\\s+${unit}\\b.*$`), '') : String(row.FULL_ADDRE ?? '')).trim().replace(/ (?:APT|UNIT|STE)$/, '').replace(/ (LA|AV|WY|CI|PK|HW|BL|RN)(?= BLDG |$)/, (all, word) => ` ${CHESTER[word]}`);
};

module.exports = severalLayers('pa-counties', [
  {
    fips: '42027', state: 'PA', name: 'Centre County', publisher: 'Centre County', dataset: 'parcels with assessment data and address points',
    layer: `${CENTRE}ParcelsPlus/FeatureServer/0`,
    columns: ['TAXIDNUM', 'Type_', 'LivingArea', 'AssVal', 'Cama_acres', 'MAP_ACRES', 'SalePrice', 'DateSale'],
    least: 66000,
    before: async (work) => {
      addresses = await addressesByParcel(path.join(work, 'pa-counties', '42027', 'addresses.jsonl.gz'), `${CENTRE}AddressPoints/FeatureServer/1`, {
        columns: ['TaxID', 'ADDRESS', 'Unit', 'PostComm', 'Post_Code'], parcel: (row) => row.TaxID, least: 42000, address: (row) => ({ line: row.ADDRESS, unit: row.Unit, city: row.PostComm, zip: row.Post_Code }),
      });
    },
    key: (row) => row.TAXIDNUM,
    record: (row, { today, pieces }) => {
      const here = addresses.get(String(row.TAXIDNUM ?? '').trim()) || [];
      const kind = centreKind(row, here.filter(({ unit }) => String(unit ?? '').trim()).length);
      return parcelRecords({
        fips: '42027', county: 'Centre County', number: row.TAXIDNUM, kind: () => kind, words: kind[0] === 'parcel' ? 'Vacant land' : row.Type_ === 'R' ? 'Residential' : null, sqft: row.LivingArea, assessed: row.AssVal,
        acres: row.Cama_acres, drawnAcres: pieces === 1 ? row.MAP_ACRES : null, sale: { price: row.SalePrice, date: row.DateSale },
      }, here, today);
    },
    facts: { land_use: 'Type_', living_sqft: 'LivingArea', assessed_value: 'AssVal', lot_acres: ['Cama_acres', 'MAP_ACRES'], sale_price: 'SalePrice', sale_date: 'DateSale' },
  },
  {
    fips: '42069', state: 'PA', name: 'Lackawanna County', publisher: 'Lackawanna County', dataset: 'parcels',
    layer: 'https://gis.lackawannacounty.org/arcgis/rest/services/GISViewer/LandRecords/MapServer/85',
    columns: ['ParcelPIN', 'DwellingCode', 'LOCATION', 'Municipality', 'LandValue', 'ImprovedValue', 'TotalValue', 'ASSESSEDACRES'],
    // The server works no middles out.
    read: { outlines: true },
    zones: () => censusZones('184', '185', '186'),
    least: 70000,
    key: (row) => row.ParcelPIN,
    record: (row, { today }) => {
      // The dwelling codes have no list: nearly every home has 007 or 008, and the rest cover shops, cabins and more, so what stands there isn't said, but for those that are words
      // (GOV, CNT, MUN, STT and OTE, which no tax is paid on).
      const [code, building] = [word(row.DwellingCode), number(row.ImprovedValue)];
      const kind = [!building ? 'parcel' : /^(?:GOV|CNT|MUN|STT|OTE)$/.test(code || '') ? 'other' : 'property', null];
      const { line, zip } = lackawannaLine(row.LOCATION);
      return homeRecord({
        fips: '42069', county: 'Lackawanna County', number: row.ParcelPIN, line, zip, city: String(row.Municipality || '').replace(/ City$/i, (city) => (/dickson/i.test(row.Municipality) ? city : '')), kind: () => kind, words: !building ? 'Vacant land' : /^00[78]$/.test(code || '') ? 'Residential' : null,
        assessed: number(row.TotalValue), land: number(row.LandValue), building, acres: row.ASSESSEDACRES,
      }, today);
    },
    facts: { assessed_value: 'TotalValue', assessed_land_value: 'LandValue', assessed_building_value: 'ImprovedValue', lot_acres: 'ASSESSEDACRES' },
  },
  {
    fips: '42097', state: 'PA', name: 'Northumberland County', publisher: 'Northumberland County', dataset: 'parcels',
    layer: 'https://services5.arcgis.com/UJc8Z3gzSlWf0msD/arcgis/rest/services/NC_Parcels_2027/FeatureServer/2',
    columns: ['PIN', 'TYPE_LAND_USE', 'LAND_CATEGORY', 'LOCATION', 'DEED_ACRES', 'LAND_ASSESSED_VALUE', 'BLDG_ASSESSED_VALUE', 'TOTAL_ASSESSED_VALUE', 'SALE_DATE', 'SALE_PRICE'],
    zones: () => censusZones('170', '177', '178'),
    // Its state plane system is drawn in feet.
    areas: '2271',
    least: 33000,
    key: (row) => row.PIN,
    record: (row, { today }) => {
      const use = String(row.TYPE_LAND_USE || '').trim()[0];
      const built = row.BLDG_ASSESSED_VALUE > 0;
      const kind = { R: built ? ['property', null] : ['parcel', null], T: ['property', 'mobile_home'], A: built ? ['property', null] : ['parcel', null], V: ['parcel', null] }[use] || ['other', null];
      return homeRecord({
        fips: '42097', county: 'Northumberland County', number: row.PIN, line: row.LOCATION, kind: () => kind, words: use === 'E' ? null : { R: 'Residential', T: 'Mobile home', A: 'Agriculture', V: 'Vacant', C: 'Commercial', I: 'Industrial' }[use],
        assessed: row.TOTAL_ASSESSED_VALUE, land: row.LAND_ASSESSED_VALUE, building: row.BLDG_ASSESSED_VALUE, acres: row.DEED_ACRES, drawnSqft: row.area, sale: { price: number(row.SALE_PRICE), date: row.SALE_DATE },
      }, today);
    },
    facts: { assessed_value: 'TOTAL_ASSESSED_VALUE', assessed_land_value: 'LAND_ASSESSED_VALUE', assessed_building_value: 'BLDG_ASSESSED_VALUE', lot_acres: 'DEED_ACRES', sale_price: 'SALE_PRICE', sale_date: 'SALE_DATE' },
  },
  mapped({
    fips: '42009', state: 'PA', name: 'Bedford County', publisher: 'Bedford County', dataset: 'parcels',
    layer: 'https://services2.arcgis.com/tXFMtuwRfEDEFdnG/arcgis/rest/services/April2023Parcels/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('155', '166', '156'), least: 5000,
    number: 'taxidnum', line: 'SITUS_DESC', assessed: 'TOT_VAL', land: 'LAND_VAL', building: 'IMPROV_VAL', acres: 'ACRES', year: { columns: ['CENTURY_BU', 'YEAR_BUILT'], of: (row) => wholeYear(row.CENTURY_BU, row.YEAR_BUILT) }, sqft: 'GROSS_LIVI',
    sale: { price: 'SALE_AMT', date: { columns: ['SALE_CENTU', 'SALE_YEAR', 'SALE_MTH', 'SALE_DAY'], of: (row) => {
      const year = wholeYear(row.SALE_CENTU, row.SALE_YEAR);
      return /^(?:19|20)\d\d$/.test(year) && positive(row.SALE_MTH) ? `${year}-${String(row.SALE_MTH).padStart(2, '0')}-${String(positive(row.SALE_DAY) || 1).padStart(2, '0')}` : null;
    } } },
  }),
  // A dwelling is D, a business building B, and O the rest. A price of $1 is a transfer.
  mapped({
    fips: '42119', state: 'PA', name: 'Union County', publisher: 'Union County', dataset: 'parcels',
    layer: 'https://services1.arcgis.com/oX0kbxItOpLtURFa/arcgis/rest/services/TylerUpdateNextGen_gdb/FeatureServer/18', zones: () => censusZones('178', '177', '170'), least: 14000, slow: true,
    number: 'ParcelNumber', line: ['LocStreetNumber', 'LocStreetDirection', 'LocStreetName', 'LocStreetSuffix'], assessed: 'NewAssessedValue', land: 'NewAssessedLandValue', building: 'NewAssessedImprovementValue', acres: 'Acres', year: 'YearBuilt', sqft: 'FinishedArea',
    code: 'LandUseCode', sale: { price: 'SalePrice', date: 'SaleDate' },
    kind: { columns: ['MainBuildingType'], of: (row) => ({ D: ['property', null], B: ['other', null] }[String(row.MainBuildingType ?? '').trim()] || ['parcel', null]) },
  }),
  mapped({
    fips: '42053', state: 'PA', name: 'Forest County', publisher: 'Forest County', dataset: 'parcels',
    layer: 'https://services8.arcgis.com/3SC5aoxCO7AZDldv/arcgis/rest/services/10_12_26/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('163', '162', '158'), least: 6000,
    number: 'PARCEL', line: 'XL_situs', assessed: 'TOTAL_VALU', land: 'LAND_VALUE', building: 'BLDG_VALUE', acres: 'ACRES',
  }),
  mapped({
    fips: '42081', state: 'PA', name: 'Lycoming County', publisher: 'Lycoming County', dataset: 'parcels',
    layer: 'https://gis.lyco.org/arcgis/rest/services/Parcels/FeatureServer/4', zones: () => censusZones('177', '178', '169', '170'), least: 38000,
    number: 'PARCEL', line: 'SITUS', acres: 'DEED_ACRES',
  }),
  // Its kinds are letters without a list: R and A homes and farms, L and V lots and land, C and I business, and an X after any for what no tax is paid on.
  mapped({
    fips: '42001', state: 'PA', name: 'Adams County', publisher: 'Adams County', dataset: 'parcels',
    layer: 'https://mapping.adamscountypa.gov/arcgis/rest/services/AGOL/CAMA_Parcels/MapServer/0', read: { outlines: true }, zones: () => censusZones('173', '172', '170'), least: 30000,
    // "123 MAIN ST-1234": the road's own number, or the place's name, after the street.
    letters: true, number: 'Parcel_ID', line: { columns: ['COMBINED_SITUS'], of: (row) => String(row.COMBINED_SITUS ?? '').replace(/\s*-\s*(?:\d{3,4}[A-Z]{0,2}\s*\+?|[A-Z][A-Z ]*(?:#.*)?)\s*$/i, '').replace(/\s*\+\s*$/, '') }, acres: 'DEEDED_ACRES', sale: { price: 'SALE_PRICE', date: 'SALE_DATE' },
    kind: { columns: ['PROPERTY_TYPE'], of: (row) => {
      const said = String(row.PROPERTY_TYPE ?? '').trim();
      if (/^(?:L|V)/.test(said)) return ['parcel', null];
      return /^[RA]/.test(said) || !said ? ['property', null] : ['other', null];
    } },
  }),
  mapped({
    fips: '42057', state: 'PA', name: 'Fulton County', publisher: 'Fulton County', dataset: 'parcels',
    layer: 'https://services6.arcgis.com/pcp4UiBBXQK2kACC/arcgis/rest/services/Fulton_Parcels/FeatureServer/6', read: { oid: 'FID' }, zones: () => censusZones('172', '155', '166', '217'), least: 6000,
    number: 'Parcel_Num', line: 'Location', acres: 'Deeded_Acr',
  }),
  mapped({
    fips: '42095', state: 'PA', name: 'Northampton County', publisher: 'Northampton County', dataset: 'parcels with assessment data',
    layer: 'https://gis.northamptoncounty.org/arcgisweb/rest/services/Addressing/ParcelCAMA/MapServer/0', read: { pageSize: 1000, outlines: true }, zones: () => censusZones('180', '181', '183'), least: 95000,
    // A parcel with several accounts (a condominium's) has a row for each, told apart by the account's number. An "E" after it is about its taxes.
    letters: true, number: 'PARCEL_ID', id: { columns: ['CAMA_ID'], of: (row) => String(row.CAMA_ID ?? '').trim().replace(/E$/, '').replace(/\s+/g, '-') || null }, line: 'LOCATION', assessed: 'TOTAL_ASSESSED_VALUE', land: 'LAND_ASSESSMENT', building: 'BUILDING_ASSESSMENT', acres: 'ASMT_ACREAGE',
    drawnAcres: 'GIS_ACREAGE', year: 'RES_YEAR_BUILT', sqft: 'SQFT_LIVING_AREA', stories: 'NUMBER_OF_STORIES', beds: 'NUMBER_OF_BEDROOMS', full: 'NUMBER_OF_BATHS', half: 'NUMBER_HALF_BATHS', sale: { price: 'SALE_PRICE', date: 'SALE_DATE' },
  }),
  // Its use codes have no list, and its address, city, state and ZIP are the owner's. The clearinghouse's copy of the parcels asks for an indemnity and isn't read.
  {
    fips: '42015', state: 'PA', name: 'Bradford County', publisher: 'Bradford County', dataset: 'tax parcels and addresses',
    layer: async () => { const { url, date } = await newestService('https://services8.arcgis.com/bSNrOyyLV2jNLiBS/arcgis/rest/services', (name) => /^TaxParcels(\d\d)(\d\d)(\d{4})$/.exec(name)?.slice(1).join('-').replace(/^(\d\d)-(\d\d)-(\d{4})$/, '$3-$1-$2')); return { url: `${url}/1`, date }; },
    asOf: (about, posted) => posted,
    columns: ['ParcelJoin', 'ACREAGE', 'PRICE', 'SALEDATE', 'Instrument'],
    least: 28000,
    before: async (work) => {
      addresses = await addressesByParcel(path.join(work, 'pa-counties', '42015', 'addresses.jsonl.gz'), 'https://mapservices.pasda.psu.edu/server/rest/services/pasda/BradfordCounty/MapServer/0', {
        // A parcel number under 10 has lost its first zero.
        columns: ['PARCEL', 'FullAddr', 'UNITNUMB', 'PO', 'ZIP'], read: { oid: 'OBJECTID_1', pageSize: 1000 }, parcel: (row) => (Number(row.PARCEL) > 0 ? String(row.PARCEL).trim().padStart(16, '0') : null), least: 18000,
        address: (row) => ({ line: row.FullAddr, unit: row.UNITNUMB, city: row.PO, zip: row.ZIP }),
      });
    },
    key: (row) => row.ParcelJoin,
    record: (row, { today }) => parcelRecords({
      fips: '42015', county: 'Bradford County', number: row.ParcelJoin, kind: () => ['property', null], acres: row.ACREAGE, sale: { price: row.PRICE, date: row.SALEDATE, deed: row.Instrument },
    }, addresses.get(String(row.ParcelJoin ?? '').trim()) || [], today),
    facts: { lot_acres: 'ACREAGE', sale_price: 'PRICE', sale_date: 'SALEDATE', sale_document: 'Instrument' },
  },
  // The layer's two parts of the assessment have each other's names: its vacant land has a "building" value and no "land" value.
  mapped({
    fips: '42019', state: 'PA', name: 'Butler County', publisher: 'Butler County', dataset: 'parcels',
    layer: 'https://geo.co.butler.pa.us/server/rest/services/PAT/ParcelAndBoundary/MapServer/0', read: { pageSize: 1000, outlines: true }, zones: () => censusZones('160', '150', '161', '162'), areas: '2272', least: 69000,
    number: 'TaxMapNumber', line: 'PhysicalAddress', assessed: 'AssessedValue', land: 'AssessedBuildingValue', building: 'AssessedLandValue', sale: { price: 'LastSalePrice', date: 'LastSaleDate' },
    kind: { columns: ['LandUseCode', 'AssessedLandValue'], of: butlerKind }, words: { columns: ['LandUseCode'], of: (row) => BUTLER[String(row.LandUseCode ?? '').trim()]?.[2] || null }, code: 'LandUseCode',
  }),
  // One tax account often covers several of the map's parcels, each with all of its facts, so an account is one property. R homes, C business, I industry; what the other letters stand for isn't said. The
  // address lines, city, state and ZIP are the owner's.
  mapped({
    fips: '42035', state: 'PA', name: 'Clinton County', publisher: 'Clinton County', dataset: 'parcels',
    layer: 'https://gis.clintoncountypa.gov/server/rest/services/Boundary/County_Parcels/MapServer/0', read: { oid: 'esri_oid', outlines: true }, zones: () => censusZones('177', '178', '168'), least: 14500,
    number: 'parcel_id', id: 'taxrecordid', line: ['situsnumber', 'situsstreet'], assessed: 'totalvalue', land: 'landvalue', building: 'improvementvalue', acres: 'acresdeeded', sale: { price: 'saleprice', date: 'saledate' },
    kind: { columns: ['propertytype', 'improvementvalue'], of: (row) => (/^[CI]$/.test(String(row.propertytype ?? '').trim()) ? ['other', null] : [positive(row.improvementvalue) ? 'property' : 'parcel', null]) },
    words: { columns: ['propertytype', 'improvementvalue'], of: (row) => (row.propertytype === 'R' && !positive(row.improvementvalue) ? 'Vacant land' : { R: 'Residential', C: 'Commercial', I: 'Industrial' }[String(row.propertytype ?? '').trim()] || null) },
  }),
  mapped({
    fips: '42013', state: 'PA', name: 'Blair County', publisher: 'Blair County', dataset: 'parcels',
    layer: 'https://gis.blaircountypa.gov/server/rest/services/BCDES_CoWeb/MapServer/8', read: { outlines: true, pageSize: 1000 }, zones: () => censusZones('166', '168', '155', '159'), least: 45000,
    number: 'PAR_NUM', id: 'PAR_NUM', line: 'SITUS_ADD', assessed: 'NEW_MV_TOTAL', land: 'NEW_MV_LAND', building: 'NEW_MV_BLDG', acres: 'DEED_AC', sqft: 'LIVING_AREA_SQFT', stories: { columns: ['NUMBER_OF_STORIES'], of: (row) => Number(row.NUMBER_OF_STORIES) || null },
    sale: { price: 'SALE_PRICE', date: 'L_SALE_DATE' }, kind: { columns: ['LAND_USE_CODE', 'PROPERTY_TYPE', 'LIVING_AREA_SQFT'], of: blairKind }, words: { columns: ['LAND_USE_CODE', 'PROPERTY_TYPE', 'LIVING_AREA_SQFT'], of: (row, unit) => BLAIR[blairKind(row, unit)[1]] || null },
  }),
  mapped({
    fips: '42125', state: 'PA', name: 'Washington County', publisher: 'Washington County GIS and Department of Tax Revenue', dataset: 'parcels',
    layer: 'https://services2.arcgis.com/LgK9DpUhNjdU0HLy/arcgis/rest/services/Parcel_Boundaries_of_Washington_County_PA/FeatureServer/1', read: { where: "pardat_class <> 'Deleted'" }, zones: () => censusZones('150', '153', '154'), least: 78000,
    number: 'PIN', line: { columns: ['legdat_adrno', 'legdat_adrdir', 'legdat_adrstr', 'legdat_adrsuf'], of: washingtonLine }, zip: 'legdat_zip1', acres: 'parcel_acres',
    kind: { columns: ['pardat_class'], of: (row) => (/^(?:Residential|Agricultural|)$/.test(String(row.pardat_class ?? '').trim()) ? ['property', null] : ['other', null]) }, words: { columns: ['pardat_class'], of: (row) => /^(?:Residential|Agricultural)$/.exec(String(row.pardat_class ?? '').trim())?.[0] || null },
  }),
  mapped({
    fips: '42099', state: 'PA', name: 'Perry County', publisher: 'Perry County', dataset: 'parcels with assessment data',
    layer: 'https://services.arcgis.com/b1rOZp0BNgsXJwyv/arcgis/rest/services/Perry_Field_gdb/FeatureServer/3', zones: () => censusZones('170', '178', '172'), least: 16200,
    number: 'PIN', line: 'COMBINED_S', acres: 'DEEDED_ACR', year: 'YEAR_BUILT', sqft: 'TOT_LIV_A', sale: { price: 'SALE_PRICE', date: 'SALE_DATE' },
    kind: { columns: ['LAND_USE_C', 'PROPERTY_T', 'TOT_LIV_A'], of: (row) => blairKind(perry(row)) }, words: { columns: ['LAND_USE_C', 'PROPERTY_T', 'TOT_LIV_A'], of: (row) => { const [kind, home] = blairKind(perry(row)); return BLAIR[home] || (kind === 'parcel' ? 'Vacant land' : null); } },
  }),
  mapped({
    fips: '42065', state: 'PA', name: 'Jefferson County', publisher: 'Jefferson County and the North Central Pennsylvania Regional Planning and Development Commission', dataset: 'parcels',
    layer: 'https://services1.arcgis.com/qXvbYftT9ld1YWzi/arcgis/rest/services/Jefferson_County_Parcels_View/FeatureServer/0', zones: () => censusZones('157', '158', '162', '163'), areas: '2271', least: 18700,
    number: 'ParcelId', line: { columns: ['AdrLabel'], of: (row) => (/[A-Z]/i.test(row.AdrLabel || '') ? row.AdrLabel.replace(/\s+(?:&|PRESC[A-Z]*)\s*$/i, '') : '') }, zip: 'AdrZip5',
    kind: { columns: ['ParcelType'], of: (row) => jefferson(row).slice(0, 2) }, words: { columns: ['ParcelType'], of: (row) => jefferson(row)[2] },
  }),
  mapped({
    fips: '42063', state: 'PA', name: 'Indiana County', publisher: 'Indiana County EMA/9-1-1 and Pennsylvania Spatial Data Access', dataset: 'parcels of November 2023',
    layer: 'https://mapservices.pasda.psu.edu/server/rest/services/pasda/IndianaCounty/MapServer/5', read: { outlines: true, pageSize: 1000 }, zones: () => censusZones('157', '156', '159'), slow: true, asOf: () => '2023-11-30', least: 26400,
    number: 'PARCEL_ID', line: 'COMBINED_S', acres: 'ACRES', sqft: 'LIVING_ARE',
    kind: { columns: ['LAND_USE_C', 'PROPERTY_T', 'LIVING_ARE'], of: (row) => blairKind(indiana(row)) }, words: { columns: ['LAND_USE_C', 'PROPERTY_T', 'LIVING_ARE'], of: (row) => { const [kind, home] = blairKind(indiana(row)); return BLAIR[home] || (kind === 'parcel' ? 'Vacant land' : null); } },
  }),
  mapped({
    fips: '42111', state: 'PA', name: 'Somerset County', publisher: 'Somerset County', dataset: 'parcels',
    layer: 'https://services7.arcgis.com/3t8a8pNihhGS6bDO/arcgis/rest/services/Parcels/FeatureServer/0', read: { oid: 'FID', pageSize: 1000 }, zones: () => censusZones('155', '159', '154', '156'), areas: '2272', least: 28300,
    number: 'MAPNUM', line: 'LOCAT', assessed: 'ASSTOT', land: 'ASSLND', building: 'ASSBLD', kind: { columns: ['LNDUSE', 'ASSBLD'], of: (row) => somerset(row).slice(0, 2) }, words: { columns: ['LNDUSE', 'ASSBLD'], of: (row) => somerset(row)[2] },
    sale: { price: 'SPRICE', date: { columns: ['SYR', 'SMTH', 'SDAY'], of: (row) => (Number(row.SYR) > 1900 && Number(row.SMTH) > 0 ? `${row.SYR}-${String(row.SMTH).padStart(2, '0')}-${String(Number(row.SDAY) || 1).padStart(2, '0')}` : null) } },
  }),
  mapped({
    fips: '42109', state: 'PA', name: 'Snyder County', publisher: 'Snyder County', dataset: 'parcels with assessment data',
    layer: 'https://services1.arcgis.com/oX0kbxItOpLtURFa/arcgis/rest/services/SnyderOnlineParcels_July302025/FeatureServer/2', zones: () => censusZones('178', '170'), least: 15200,
    number: 'PIN', line: { columns: ['SitusDesc'], of: (row) => String(row.SitusDesc ?? '').replace(/^\s*(\d+)\s*&\s*\d+ /, '$1 ') }, acres: 'Acreage', assessed: 'CurTotlVal', land: 'CurLandVal', building: 'CurImprVal',
    kind: { columns: ['LandUseCod', 'CurImprVal'], of: (row) => snyder(row).slice(0, 2) }, words: { columns: ['LandUseCod', 'CurImprVal'], of: (row) => snyder(row)[2] },
    sale: { price: 'SaleAmt', date: { columns: ['SaleCn', 'SaleYr', 'SaleMo', 'SaleDa'], of: (row) => { const at = Number(wholeYear(row.SaleCn, row.SaleYr)); return at > 1900 && Number(row.SaleMo) > 0 ? `${at}-${String(row.SaleMo).padStart(2, '0')}-${String(Number(row.SaleDa) || 1).padStart(2, '0')}` : null; } } },
  }),
  mapped({
    fips: '42021', state: 'PA', name: 'Cambria County', publisher: 'Cambria County and Pennsylvania Spatial Data Access', dataset: 'parcels and address points',
    layer: inCatalog('CambriaCounty', 'Cambria County Parcels'), read: { outlines: true, pageSize: 1000 }, zones: () => censusZones('159', '155', '166', '156'), areas: '2272', asOf: itsMonth, least: 56700,
    number: 'PARCELID', list: { layer: inCatalog('CambriaCounty', 'Cambria County Address Points'), columns: ['FULLADDR'], line: (row) => row.FULLADDR, options: { pageSize: 1000 } },
  }),
  mapped({
    fips: '42037', state: 'PA', name: 'Columbia County', publisher: 'Columbia County GIS and Pennsylvania Spatial Data Access', dataset: 'tax parcels and site address points',
    layer: inCatalog('ColumbiaCounty', 'Columbia County Tax Parcels'), read: { outlines: true, pageSize: 1000 }, zones: () => censusZones('178', '179', '186', '180', '182'), areas: '2271', slow: true, asOf: itsMonth, least: 25100,
    number: 'PIN', list: { layer: inCatalog('ColumbiaCounty', 'Columbia County Site Address Points'), columns: ['fulladdr', 'unitid'], line: (row) => withoutUnit(row.fulladdr, row.unitid), unit: (row) => row.unitid, options: { pageSize: 1000, where: "status <> 'Retired'" } },
  }),
  mapped({
    fips: '42093', state: 'PA', name: 'Montour County', publisher: 'Montour County and Pennsylvania Spatial Data Access', dataset: 'tax parcels and site address points',
    layer: inCatalog('MontourCounty', 'Montour County Tax Parcels'), read: { outlines: true, pageSize: 1000 }, zones: () => censusZones('178', '177'), areas: '2271', slow: true, asOf: itsMonth, least: 7100,
    number: 'PIN', list: { layer: inCatalog('MontourCounty', 'Montour County Site Address Points'), columns: ['fulladdr', 'unitid'], line: (row) => withoutUnit(row.fulladdr, row.unitid), unit: (row) => row.unitid, options: { pageSize: 1000, where: "status = 'Current'" } },
  }),
  mapped({
    fips: '42121', state: 'PA', name: 'Venango County', publisher: 'Venango County and Pennsylvania Spatial Data Access', dataset: 'parcels',
    layer: inCatalog('VenangoCounty', 'Venango Parcels'), read: { outlines: true, pageSize: 1000 }, zones: () => censusZones('163', '160', '162', '164'), slow: true, asOf: itsMonth, least: 22000,
    number: 'ParcelNumb', line: 'Situs', acres: 'TotalDeede', kind: { columns: ['PropertyTy'], of: (row) => venango(row).slice(0, 2) }, words: { columns: ['PropertyTy'], of: (row) => venango(row)[2] },
  }),
  mapped({
    fips: '42043', state: 'PA', name: 'Dauphin County', publisher: 'Dauphin County', dataset: 'parcel boundaries',
    layer: 'https://services2.arcgis.com/EEtiX55QzkHKYQKY/arcgis/rest/services/DC_Parcels/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('170', '171', '178', '179'), least: 85000,
    number: 'PID', line: { columns: ['house_numb', 'prefix_dir', 'street_nam', 'street_suf', 'post_direc'], of: dauphinStreet }, unit: { columns: ['street_nam'], of: (row) => DAUPHIN_UNIT.exec(said(row.street_nam))?.[1] || '' },
    acres: 'acres', assessed: { columns: ['land', 'building'], of: (row) => (Number(row.land) || 0) + (Number(row.building) || 0) || null }, land: 'land', building: 'building',
    kind: { columns: ['py_used_co', 'building'], of: (row) => dauphin(row).slice(0, 2) }, words: { columns: ['py_used_co', 'building'], of: (row) => dauphin(row)[2] },
  }),
  mapped({
    fips: '42017', state: 'PA', name: 'Bucks County', publisher: 'Bucks County Planning Commission and Pennsylvania Spatial Data Access', dataset: 'parcels and site address points',
    layer: inCatalog('BucksCounty', 'Bucks County - Parcels'), read: { outlines: true, pageSize: 1000 }, zones: () => censusZones('189', '190', '194', '180', '181'), areas: '2272', slow: true, asOf: itsMonth, least: 190000,
    // A parcel the list has no numbered address for keeps its own.
    number: 'PARCEL_NUM', line: 'ADDRESS', acres: { columns: ['DEED_AREA'], of: (row) => bucksAcres(row.DEED_AREA) }, assessed: 'TOTAL_VALU', land: 'LAND_VALUE', building: 'BUILDING_V',
    kind: { columns: ['LAND_USE_C', 'BUILDING_V'], of: (row) => bucks(row).slice(0, 2) }, words: { columns: ['LAND_USE_C', 'BUILDING_V'], of: (row) => bucks(row)[2] },
    list: {
      layer: inCatalog('BucksCounty', 'Bucks County - Site Address Points'), columns: ['ParcelID', 'Full_Addr', 'Unit', 'Post_Comm', 'Post_Code'], parcel: (row) => row.ParcelID, options: { pageSize: 1000, where: "Add_Number <> '0'" },
      line: (row) => withoutUnit(row.Full_Addr, row.Unit), unit: (row) => row.Unit, city: (row) => row.Post_Comm, zip: (row) => row.Post_Code,
    },
  }),
  mapped({
    fips: '42029', state: 'PA', name: 'Chester County', publisher: 'Chester County and Pennsylvania Spatial Data Access', dataset: 'parcels and address points',
    layer: inCatalog('ChesterCounty', 'Chester County Parcels'), read: { oid: 'OBJECTID_1', outlines: true, pageSize: 1000 }, zones: () => censusZones('193', '194', '190', '195', '175', '196'), slow: true, asOf: itsMonth, least: 175600,
    number: 'UPI', acres: 'ACRE_PLAN_', assessed: 'TOT_ASSESS', land: 'LOT_ASSESS', building: 'PROP_ASSES', valueYear: 'TAXYR', sale: { price: 'LAST_SALE_', date: 'DEED_REC_D', deed: ['BOOK', 'PAGE'] },
    kind: { columns: ['CLASS', 'PROP_ASSES'], of: (row) => chester(row).slice(0, 2) }, words: { columns: ['CLASS', 'PROP_ASSES'], of: (row) => chester(row)[2] },
    list: {
      layer: inCatalog('ChesterCounty', 'Chester County Address Points'), columns: ['UPI', 'FULL_ADDRE', 'UNIT_TYPE', 'UNIT_ID', 'ZIP_CODE_S'], parcel: (row) => row.UPI, options: { pageSize: 1000 },
      line: chesterStreet, unit: (row) => (/^BLDG/.test(row.UNIT_TYPE || '') && row.UNIT_ID ? `BLDG ${row.UNIT_ID}` : row.UNIT_ID), zip: (row) => row.ZIP_CODE_S,
    },
  }),
  // Juniata (Mifflintown): the county's parcels and structures of August 2024 in the state's catalog, "For educational/demonstration purposes only"; the founder decided on December 23, 2026 that they may be used. Its
  // address list says how many floors a house has (1, 2, 3), MFC for a manufactured home, APT, and words for businesses and offices; a blank is mostly a home. Values and sales that old aren't kept, so none is asked for.
  mapped({
    fips: '42067', state: 'PA', name: 'Juniata County', publisher: 'Juniata County and Pennsylvania Spatial Data Access', dataset: 'parcels and structures of 2024',
    layer: inCatalog('JuniataCounty', 'Juniata County - Parcels'), read: { outlines: true, pageSize: 1000 }, zones: () => censusZones('170', '172', '178'), slow: true, asOf: itsMonth, least: 9900,
    number: 'PARCELID', year: 'Year_Built', sqft: 'Square_Foo', stories: { columns: ['Stories'], of: (row) => floors(row.Stories) }, acres: 'Assess_Acr', drawnAcres: 'Calc_AC',
    list: {
      layer: inCatalog('JuniataCounty', 'Juniata County - Structures'), columns: ['FULLADDR', 'Unit', 'Post_Comm', 'Post_Code', 'STRUCTURE'], options: { oid: 'OBJECTID_1', pageSize: 1000, where: "STATUS = 'Current'" },
      line: (row) => withoutUnit(row.FULLADDR, row.Unit), unit: (row) => row.Unit, city: (row) => row.Post_Comm, zip: (row) => row.Post_Code, use: (row) => String(row.STRUCTURE ?? '').trim() || 'HOME',
      homes: { 1: ['property', 'house'], 2: ['property', 'house'], 3: ['property', 'house'], MFC: ['property', 'mobile_home'], APT: ['building', 'apartment'], HOME: ['property', null] },
    },
  }),
  mapped({
    fips: '42051', state: 'PA', name: 'Fayette County', publisher: 'Fayette County and Pennsylvania Spatial Data Access', dataset: 'parcels and address points',
    layer: inCatalog('FayetteCounty', 'Fayette County Parcels region'), read: { outlines: true, pageSize: 1000 }, zones: () => censusZones('154', '150', '156', '155'), areas: '2272', slow: true, asOf: itsMonth, least: 56600,
    number: 'TAXIDNUM', list: {
      layer: inCatalog('FayetteCounty', 'Fayette County Address Points'), columns: ['FULL_ADDRE', 'Unit', 'Post_Comm', 'Post_Code'], options: { oid: 'OBJECTID_1', pageSize: 1000 },
      line: (row) => withoutUnit(row.FULL_ADDRE, row.Unit), unit: (row) => (/^REAR$/i.test(row.Unit || '') ? '' : row.Unit), city: (row) => row.Post_Comm, zip: (row) => row.Post_Code,
    },
  }),
]);
