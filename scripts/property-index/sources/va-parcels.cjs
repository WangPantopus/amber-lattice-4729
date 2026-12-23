'use strict';
// Virginia: the state's parcel map, the table each county and city sends with its parcels, and the state's address points, which the Virginia
// Geographic Information Network publishes every quarter, all three under CC0 (read December 22, 2026). The tables keep each locality's own columns:
// some hold values, sales, year built, size, bedrooms and baths, some values only, some nothing past a parcel number. LOCALITIES says which column is
// what, and a locality it doesn't list gets its address and its lot. An address is the locality's own where it writes one, completed (ZIP, town, a
// missing street type) from the address point on the parcel; else it is that point's. Owner and mailing columns sit beside these in most tables: only
// the columns named here are ever decoded (lib/fgdb.cjs).

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { download } = require('../lib/tables.cjs');
const { catalog, rows } = require('../lib/fgdb.cjs');
const { getJson, layerRows, cached } = require('../lib/services.cjs');
const { streetParts, year, isoDate, zipCode, onRecord } = require('../lib/addresses.cjs');
const { put, word } = require('../lib/values.cjs');
const { measure, pointFinder, pointsAlone, addressFinder } = require('../lib/parcel-points.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { standing } = require('../lib/one-layer.cjs');
const { isHomeSale } = require('../lib/sales.cjs');
const { mapLot } = require('../lib/held.cjs');
const { legalText } = require('../lib/legal.cjs');
const { log } = require('../lib/log.cjs');

const ITEMS = 'https://www.arcgis.com/sharing/rest/content/items';
const PARCELS = '29627d7c051a47dc8ce71b4484531ab3';
const TABLES = '523d89ebf23d4d84957f9fe5b9158bd9';
const POINTS = 'https://vginmaps.vdem.virginia.gov/arcgis/rest/services/VA_Base_Layers/VA_Address_Points/FeatureServer/0';
const POINT_COLUMNS = ['ADDRNUM', 'ADDRNUMSUF', 'FULLNAME', 'UNITTYPE', 'UNITID', 'PO_NAME', 'ZIP_5', 'LAT', 'LONG'];

// These keep their own connectors, which have more.
const SERVED = new Set(['51041', '51087', '51095', '51121', '51137', '51145', '51161', '51540', '51760']);
// Their own terms limit reuse, so the state's copy isn't used either (the founder's rule of November 8): Albemarle, Arlington
// ("no part ... for commercial sale or use without prior written permission"), Fredericksburg and Salem. Fairfax County's terms limit use to internal purposes too; the founder decided on December 23, 2026 that the state's copy of it may be used.
// Lee's parcels carry no numbers, Martinsville's date from 2017, and Waynesboro's table comes from a data vendor.
const LEFT_OUT = new Set(['51003', '51013', '51630', '51775', '51105', '51690', '51820']);
// Four towns send their own parcels, which their counties' leave out.
const TOWNS = {
  5105544: { county: '51019', table: 'Bedford_Town', at: 'LocAddr', words: ['LandDes1'], use: 'PCDesc', lot: 'LegalAc', legal: 'legal_desc', price: 'Sale1Amt', sold: 'Sale1D' },
  5118400: { county: '51193' },
  5120752: { county: '51047', table: 'Culpeper_Town', at: ['ADDRESS1', 'ROADNAM1'], zoning: 'ZONE', sub: 'SUBDIVISON' },
  5127440: { county: '51147', table: 'Farmville_Town', at: ['Property', 'Street'], use: 'Use', lot: 'Acres', land: 'LandValue', building: ['BLDGValue'], total: 'TotalValue', zoning: 'Zoning' },
};

// The two layouts several localities share: a map viewer's in the southwest, and one appraisal system's cards.
const VIEWER = { id: 'Parc_id', at: 'Prop_Addr', legal: 'Descript', lot: 'ParcelSize', land: 'LandValue', building: 'BldgValue', total: 'TotalValue', price: 'SalePrice', sold: 'SaleDate' };
const CARD = { lot: 'MACRE_', land: 'MTOTLD', building: 'MIMPRV', total: 'MTOTPR', year: 'MYRBLT', beds: 'M_BR', full: 'M_FBTH', half: 'M_HBTH', rooms: 'M_ROOM', price: 'MSELLP' };

// Each locality's table and its columns. `at` the site address, in one column or its parts; `cls` the state's property class; `occ` the appraisal cards'
// occupancy code; `words` columns that name the kind of building; `codes` a locality's own codes, in `code`; `use` its land use in words; `market` a
// column and what it says of a valid sale; `hide` a column that marks a parcel its locality keeps off the internet; `condoUnit` where a condominium's
// description opens with its unit ("UNIT 9 BLDG 2"). A list is tried in order, except under
// `building` and `full`, where it adds up. York's and Henry's only sale columns are of the sale before the last, so they give none.
// Chesapeake's codes come without words. The state's first digit holds (1 and 2 one-family homes, 3 several, 5 and 6 farms), ending in 000 where nothing is built. The legal
// descriptions of 1060, 1061 and 1062 say condominium; the lots and addresses of the others marked home are those of homes.
const CHESAPEAKE = {
  ...Object.fromEntries([1000, 1070, 1071, 2000, 2070, 5000, 6000].map((code) => [code, 'land'])), 1010: 'house', 2010: 'house', ...Object.fromEntries([1060, 1061, 1062, 2061].map((code) => [code, 'condo'])),
  ...Object.fromEntries([1020, 1030, 1050, 2020, 2030, 5010, 6010, 7917, 7918, 7923, 7924].map((code) => [code, 'home'])), ...Object.fromEntries([3010, 3015, 3346, 3352, 3812].map((code) => [code, 'several'])),
};

const LOCALITIES = {
  51001: { table: 'Accomack_County', cls: 'PropClas', use: 'PCDesc', legal: 'Legal1', land: 'LandVal1', building: ['DwlgVal1'], total: 'TotVal1' },
  51005: { table: 'Alleghany_County', at: ['HSE_num', 'DIRCT', 'STRT', 'STTYP'], occ: 'OCCUP', lot: 'ACRE', land: 'TOTLD', building: ['IMPRV'], total: 'TOTPR', year: 'YRBLT', beds: 'numBR', full: 'numFBTH', half: 'numHBTH', rooms: 'numROOM', size: 'TOTA', stories: 'STOR_num', zoning: 'ZONE', price: 'SELLP', sold: ['YRSLD', 'MOSLD', 'DASLD'] },
  51007: { table: 'Amelia_County', id: 'MAPNO', at: ['PROPADDRNO', 'PROPADDRPRE', 'PROPADDRORAD'], lot: 'ACRES', land: 'LANDVAL', building: ['IMPVAL'], zoning: 'Zoning' },
  51009: { ...CARD, table: 'Amherst_County', at: 'ParcelAddr', cls: 'MLUSE', words: ['MLUSE'], use: 'MLUSE', size: 'CNS_AREA_L', stories: 'MSTOR_', building: ['MTOTB'], zoning: 'MZONE', walls: 'MEXWLL', heat: 'MHEAT', water: 'MWATER', sewer: 'MSEWER', legal: 'MDESC1', price: null },
  51011: { table: 'Appomattox_County', at: 'ParcelAddress1', cls: 'AMCLAS', use: 'AMCLAS', lot: 'AMAACR', land: 'AMLDVL', building: ['MAINSTRUCTURESVALUE', 'OTHERSTRUCTURESVALUE'], total: 'TOTALASSESSEDVALUE', legal: 'AMDSC1', price: 'AMCAMT', sold: 'AMCDAT' },
  51019: { table: 'Bedford_County', at: 'LocAddr', lot: 'LegalAc', legal: 'legal_desc', words: ['LandDes1'], use: 'PCDesc', price: 'Sale1Amt', sold: 'Sale1D' },
  51021: { ...VIEWER, table: 'Bland_County', land: null, building: null },
  51025: { table: 'Brunswick_County', at: ['HSE__', 'DIR', 'PHYS__ADDRESS'], cls: 'CL', lot: 'ACRES', land: 'LAND', building: ['IMP'], total: 'TOTAL', legal: 'DESCRIPTION_1', price: 'CONSID', sold: 'DATE' },
  51027: { ...VIEWER, table: 'Buchanan_County' },
  51029: { table: 'Buckingham_County', at: ['E911ADDR', 'PREFIX', 'ROADNAME'], lot: 'ACREAGE', land: 'LANDVAL', building: ['IMPVAL'], legal: 'DESC1' },
  51033: { table: 'Caroline_County', at: 'SITE_ADDR', cls: 'USE_CODE', words: ['STYLE'], lot: 'LOT_SIZE', land: 'LAND_VAL', building: ['BLDG_VAL', 'OTHER_VAL'], total: 'TOTAL_VAL', valueYear: 'FY', year: 'YEAR_BUILT', size: 'RES_AREA', stories: 'STORIES', rooms: 'NUM_ROOMS', zoning: 'ZONE', price: 'LS_PRICE', sold: 'LS_DATE2' },
  51035: { ...VIEWER, table: 'Carroll_County', cls: 'Class' },
  51037: { table: 'Charlotte_County', at: 'F911Address', cls: 'class', lot: 'acres', land: 'landvalue', building: ['improvvalue'], legal: 'description' },
  51043: { table: 'Clarke_County', lot: 'ACRE' },
  51045: { table: 'Craig_County', zoning: 'zoning' },
  51047: { table: 'Culpeper_County', zoning: 'ZONING', sub: 'Subdivision' },
  51049: { table: 'Cumberland_County', at: ['prop_addr_', 'prop_add00', 'prop_add01'], cls: 'class', words: ['dwelling_t', 'dwelling'], lot: 'acreage', land: 'land_value', building: ['home_value', 'imp_value', 'comm_value'], total: 'tot_value', year: 'yr_built', beds: 'beds', full: 'baths', half: 'halfbaths', rooms: 'rooms', zoning: 'zone' },
  51051: { ...VIEWER, table: 'Dickenson_County' },
  51053: { ...CARD, table: 'Dinwiddie_County', at: ['MHSE_', 'MDIRCT', 'MSTRT', 'MSTTYP'], words: ['MOCCUP_DES'], use: 'MOCCUP_DES', size: 'MTOTA', stories: 'MSTOR_', water: 'MWATER_DES', sewer: 'MSEWER_DES', legal: 'MDESC1', sold: 'DateSold' },
  51057: { table: 'Essex_County', at: 'Address', cls: 'PrimaryUse', lot: 'LegalAcre', land: 'TotalLand', building: ['TotalImp'], total: 'TotalParc', zoning: 'Zoning', legal: 'LegalDescr' },
  51061: { table: 'Fauquier_County', at: 'SITEADDRES', cls: 'Primary_Us', words: ['Style_DESC'], use: 'Primary__1', lot: 'ACREAGE', land: 'Land_Value', building: ['Building_V', 'Outbuildin'], total: 'Final_Valu', year: 'Year_Built', size: 'Living_Are', stories: 'Stories', style: 'Style_DESC', sub: 'Subdivis_1', legal: 'Legal_Desc', price: 'LASTSALEPR', sold: 'LASTSALEDA' },
  51063: { ...VIEWER, table: 'Floyd_County' },
  51065: { table: 'Fluvanna_County', at: 'FULLADDR', zoning: 'ZONING' },
  51067: { table: 'Franklin_County', at: 'FULLADDR', occ: 'occupancy1', use: 'land_use_1', lot: 'acreage', land: 'land_value', building: ['improvemen'], total: 'total_asse', zoning: 'zoning', legal: 'legal_desc', price: 'considerat', sold: 'consider_1' },
  51071: { ...VIEWER, table: 'Giles_County' },
  51073: { table: 'Gloucester_County', zoning: 'Zoning' },
  51075: { table: 'Goochland_County', sub: 'SUB_NAME' },
  51077: { ...VIEWER, table: 'Grayson_County', occ: 'Class' },
  51081: { table: 'Greensville_County', zoning: 'ZONING' },
  51083: { table: 'Halifax_County', at: ['PARCEL_LOCATION_NUMBER', 'PARCEL_LOCATION_STREET'], cls: 'AS_CODE_1', lot: 'TOTACRES', land: 'AS_LAND_VAL_1', building: ['AS_BLDG_VAL_1'], total: ['TOTAL_APPRAISED', 'AS_TOTAL_APR_VAL_1'], legal: 'LEGAL_DESCRIP', price: 'SALE_PRICE_1', sold: 'SALE_DATE_1', monthFirst: true, market: ['QUALIFIED_UNQUALIFIED_1', 'Q'] },
  51085: { table: 'Hanover_County', at: ['ADDRESS', 'ST_PREFIX', 'ST_NAME', 'ST_TYPE', 'ST_SUFFIX'], unit: 'APT', lot: 'LOT_ACRES', land: 'LAND_VALUE', building: ['IMPROVEMEN'], zoning: 'ZONING_LIS', sub: 'SUBDIVISIO', legal: 'LEGAL_DESC' },
  51089: { table: 'Henry_County', id: 'Map_Numb', at: 'PropAddr', lot: 'TotlAcre', land: 'TotlLVal', building: ['TotlIVal'], total: 'TotlMVal', year: 'YearBilt', beds: 'NumbBedr', rooms: 'NumbRoom', zoning: 'ZoneType', legal: 'LeglDesc' },
  51093: { table: 'Isle_of_Wight_County', at: 'ParclAddre', cls: 'Prop_Class', lot: 'TOT_ACR', land: 'TOT_LAND_V', building: ['TOT_IMP_VA'], total: 'TOT_VAL', zoning: 'ZONING', sub: 'SUBDIVISIO', legal: 'Legal_desc' },
  51097: { table: 'King_and_Queen_County', at: 'ParcelAddr', land: 'SumLandVal', building: ['SumBuildin', 'SumImprove', 'SumCommerc'], total: 'SumTotalVa', zoning: 'AMZONE' },
  51099: { table: 'King_George_County', at: ['HSENUM', 'STRT', 'STTYP'], lot: 'ACRE', land: 'TOTLD', building: ['IMPRV'], total: 'TOTPR', year: 'YRBLT', beds: 'NUMBR', full: 'NUMFBTH', half: 'NUMHBTH', rooms: 'NUMROOM', size: 'TOTA', stories: 'STORNUM', legal: 'DESC1', price: 'SELLP', sold: ['YRSLD', 'MOSLD', 'DASLD'] },
  51101: { table: 'King_William_County', at: 'REM_PRCL_LOCN', cls: 'REM_USE_CODE', words: ['VNS_STYLE_DESC'], lot: 'PRC_TTL_LND_AREA_ACRES', land: 'PRC_TTL_APPRAIS_LND', building: ['PRC_TTL_APPRAIS_IMPROVEMENTS'], total: 'PRC_TTL_APPRAIS', year: 'VNS_AYB', size: 'VNS_BLDG_AREA_LIVING', beds: 'VNS_NUM_BEDRM', full: 'VNS_NUM_BATHS', half: 'VNS_NUM_HBATHS', rooms: 'VNS_TOT_ROOMS', style: 'VNS_STYLE_DESC', walls: 'VNS_EXT_WALL1_DESC', roof: 'VNS_ROOF_COVER_DESC', heat: 'VNS_HEAT_TYPE_DESC', cool: 'VNS_AC_TYPE_DESC', legal: 'PRC_DESCRIPTION', price: 'SLH_PRICE', sold: 'SLH_DEED_DATE', hide: 'REM_INTRNL_SUPPRESS' },
  51103: { table: 'Lancaster_County', zoning: 'ZONING' },
  51107: { table: 'Loudoun_County', sub: 'PA_SUBD_NA', lot: 'PA_LEGAL_A' },
  51109: { table: 'Louisa_County', zoning: 'ZONING' },
  51111: { table: 'Lunenburg_County', at: 'Situs_Full_Address', cls: 'State_Class_Code', lot: 'Total_Acres', land: 'Crt_Land', building: ['Crt_Main_Structures', 'Crt_Other_Structures'], total: 'Crt_Total', valueYear: 'Assessment_Year', zoning: 'Zoning', legal: 'Legal_Description1', price: 'Most_Recent_Consideration', sold: 'Most_Recent_Sale_Date' },
  51115: { table: 'Mathews_County', at: 'ParcelAddress1', lot: 'Acres', land: 'LandVal1', building: ['DwlgVal1'], total: 'TotVal1', price: 'Sale1Amt', sold: 'Sale1D' },
  51117: { table: 'Mecklenburg_County', at: ['SitusAddressNumber', 'SitusAddressStreet'], cls: 'StateClassCode', use: 'StateClass', lot: 'TotalAcres', land: 'CrtLand', building: ['CrtMainStructures', 'CrtOtherStructures'], total: 'CrtTotal', valueYear: 'AssessmentYear', year: 'MainStructure1YearBuilt', size: 'MainStructure1HeatedSqFt', beds: 'MainStructure1Bedrooms', rooms: 'MainStructure1TotalRooms', stories: 'MainStructure1StoryHeight', walls: 'MainStructure1ExtFinish', roof: 'MainStructure1RoofMaterial', foundation: 'MainStructure1Foundation', heat: 'MainStructure1HVAC', zoning: 'ZoningCode', sub: 'Subdivision', legal: 'Legal1', price: 'Consideration', sold: 'TransferDate', market: ['SalesCode', 'Q'] },
  51119: { table: 'Middlesex_County', at: 'Location', cls: 'PrimaryUse', lot: 'LegalAcrea', land: 'LandValue', building: ['Improvemen'], total: 'TotalValue', zoning: 'Zone', legal: 'LegalDesc' },
  51125: { table: 'Nelson_County', at: 'PhysicalAddress', cls: 'PropertyClass', use: 'PropertyClassDescription', lot: 'Acres', land: 'LandValue', building: ['ImprovedValue'], total: 'TotalValue', year: 'YearBuilt', size: 'Size', beds: 'Bedrooms', full: 'FullBaths', half: 'HalfBaths', rooms: 'TotalNumberRooms', stories: 'Stories', roof: 'RoofCover', heat: 'HeatingType', legal: 'Description1' },
  51127: { table: 'New_Kent_County', at: 'REM_PRCL_L', words: ['VNS_STYLE_'], lot: 'PRC_TTL_LN', land: 'PRC_TTL__4', building: ['PRC_TTL__3'], total: 'PRC_TTL__5', beds: 'VNS_NUM_BE', full: 'VNS_NUM_BA', half: 'VNS_NUM_HB', rooms: 'VNS_TOT_RO', style: 'VNS_STYLE_', heat: 'VNS_HEAT_T', cool: 'VNS_AC_TYP', sub: 'SUBDIVISIO', price: 'SLH_PRICE', sold: 'SLH_SALE_D', market: ['SLH_QUALIF', 'Q'] },
  51131: { table: 'Northampton_County', at: 'SiteAddr', cls: 'CLASS_CODE', lot: 'Land_Acres', land: 'Total_Assessed_Land', building: ['Total_Assessed_Improvements'], total: 'Total_Assessed_Parcel_Value', legal: 'Parcel_Description' },
  51133: { table: 'Northumberland_County', at: ['E911STNO', 'E911STRN'], cls: 'CLASS', lot: 'ACRES', land: 'LAND_VALUE', building: ['IMPROVEMEN'], total: 'TOTAL_VALU', zoning: 'ZONING' },
  51135: { table: 'Nottoway_County', cls: 'CLASS', land: 'LANDVALUE', building: ['IMPVALUE'] },
  51139: { table: 'Page_County', zoning: 'ZONING', sub: 'Subdivision' },
  51141: { ...VIEWER, table: 'Patrick_County', cls: 'Class', at: null },
  51143: { table: 'Pittsylvania_County', cls: 'PC_CLASS_C', words: ['STYLE_DESC', 'USE_DESC'], lot: 'TOTAL_ACRE', year: 'BLDG_YR_BU', size: 'MA_BLDG_AR', style: 'STYLE_DESC', walls: 'EXTWALL_DE', roof: 'ROOF_DESC', foundation: 'FOUND_DESC', heat: 'HEAT_DESC', zoning: 'PC_ZONE_CO' },
  51149: { table: 'Prince_George_County', at: 'LocAddr', cls: 'PropClas', words: ['PCDesc'], use: 'PCDesc', lot: 'legal_acre', land: 'LandVal1', building: ['DwlgVal1'], total: 'TotVal1', year: 'YrBuilt', size: 'FinSize', beds: 'NumBdRms', full: ['Num3Baths', 'Num4Baths', 'Num5Baths'], half: 'Num2Baths', rooms: 'NumRms', stories: 'Stories', legal: 'Legal1', price: 'Sale1Amt', sold: 'Sale1D' },
  51153: { table: 'Prince_William_County', at: ['StreetNumb', 'StreetName', 'StreetType'], unit: 'UnitNumber', lot: 'Acreage', sub: 'Subdivisio' },
  51155: { ...VIEWER, table: 'Pulaski_County' },
  51159: { table: 'Richmond_County', at: 'WHERE_IS', cls: 'TAX_CLASS', lot: 'NACRES', land: 'LANDVALFM', building: ['BLDGVAL'], valueYear: 'TAXYEAR', zoning: 'ZONING' },
  51163: { table: 'Rockbridge_County', at: ['MHSE_', 'MDIRCT', 'MSTRT', 'MSTTYP'], lot: 'MACRE_', land: 'MTOTLD', building: ['MIMPRV'], total: 'TOTAL', legal: 'MDESC1' },
  51167: { ...VIEWER, table: 'Russell_County' },
  51169: { ...VIEWER, table: 'Scott_County' },
  51171: { ...CARD, table: 'Shenandoah_County', at: 'MSTRT', occ: 'MOCCUP', lot: 'MACRE', size: 'MTOTA', stories: 'MSTORY', walls: 'MEXWLL', heat: 'MHEAT', water: 'MWATER', sewer: 'MSEWER', legal: 'MDESC1', sold: 'MMOSLD' },
  51173: { ...VIEWER, table: 'Smyth_County' },
  51175: { table: 'Southampton_County', at: 'SITE_ADDR', cls: 'USE_CODE', words: ['STYLE'], lot: 'LOT_SIZE', land: 'LAND_VAL', building: ['BLDG_VAL', 'OTHER_VAL'], total: 'TOTAL_VAL', valueYear: 'FY', year: 'YEAR_BUILT', size: 'RES_AREA', stories: 'STORIES', rooms: 'NUM_ROOMS', zoning: 'ZONE', price: 'LS_PRICE', sold: 'LS_DATE' },
  51177: { table: 'Spotsylvania_County', sub: 'SUBDIVISIO' },
  51179: { table: 'Stafford_County', at: ['STNO', 'STNAME', 'SUFFIX', 'POSTDIR'], code: 'DUTYPE', codes: { SF: 'house', TH: 'townhouse', CONDO: 'condo', DUPLEX: 'several', MF: 'several', APT: 'apartment', MH: 'mobile' } },
  51181: { table: 'Surry_County', at: ['Situs_Address_Number', 'Situs_Address_Number_Suffix', 'Situs_Address_Street_Name'], cls: 'State_Class', lot: 'Total_Acres', land: 'Current_Land_Value', building: ['Total_Improvements_Value'], total: 'Current_Total_Value', zoning: 'ZONING', legal: 'Legal_Description1', price: 'Consideration', sold: 'Sale_Date' },
  51183: { table: 'Sussex_County', cls: 'CLASS_CODE1', lot: 'Acres', land: 'LAND_VALUE___I', building: ['MPROV__VALUE'], zoning: 'zoning', legal: 'DESC_1' },
  51185: { ...VIEWER, table: 'Tazewell_County' },
  51187: { table: 'Warren_County', zoning: 'zoning', sub: 'subdivision' },
  51191: { ...VIEWER, table: 'Washington_County' },
  51193: { table: 'Westmoreland_County', lot: 'REACRE', zoning: 'ZONE' },
  51195: { ...VIEWER, table: 'Wise_County', cls: 'Class' },
  51197: { ...VIEWER, table: 'Wythe_County', cls: 'Class' },
  51199: { table: 'York_County', at: 'ADDRESS', code: 'useCode', codes: { SI: 'house', WI: 'house', LI: 'house', MD: 'house', TI: 'townhouse', DI: 'condo', XI: 'several', APTS: 'apartment', NCON: 'home', SVL: 'land', WV: 'land', OV: 'land' }, use: 'useDescrip', lot: 'legalAcres', land: 'LVAL2026', building: ['IVAL2026', 'OVAL2026'], total: 'MVAL2026', valueYear: 2026, year: 'yearBuilt', size: 'livingArea', beds: 'bedroomCou', full: 'fullBathCo', half: 'halfBathCo', rooms: 'roomCount', stories: 'storyCount', style: 'buildingSt', walls: 'exteriorWa', roof: 'roofCover', foundation: 'foundation', heat: 'heatSystem', zoning: 'zoneType', sub: 'SUBDIVISIO', legal: 'legalDescr' },
  51510: { table: 'Alexandria_City', at: 'ADDRESS_GI', words: ['LANDDESC'], use: 'LANDDESC', lotSqft: 'LAND_SF', zoning: 'ZONING' },
  51520: { ...VIEWER, table: 'Bristol_City', cls: 'Class' },
  51530: { table: 'Buena_Vista_City', id: 'MAPNUM', at: ['ADDRESS', 'DIRECTION', 'STREET'], cls: 'CLASS', lot: 'ACRES', land: 'LANDVALUE', building: ['IMPVALUE'], total: 'TotalPropV', zoning: 'ZONING', legal: 'LEGAL1' },
  51550: { table: 'Chesapeake_City', at: 'ADDRESS', unit: 'UNIT', code: 'PROPCLASS', codes: CHESAPEAKE, legal: 'LEGAL' },
  51570: { table: 'Colonial_Heights_City', at: 'Street_Address', cls: 'LandUseCode', words: ['BldgType1'], lot: 'TotalAcres', land: 'TotalLandValue', building: ['TotalBldgValue'], total: 'TotalAssessedValue', year: 'YearBuilt', gross: 'GrossBuildingArea', zoning: 'ZoningCode' },
  51580: { table: 'Covington_City', zoning: 'ZONINGDES' },
  51590: { table: 'Danville_City', at: 'ADDRESS', cls: 'PROPCLASS', lot: 'ACRES', land: 'LAND', building: ['IMPROV'], total: 'TOTAL', valueYear: 2024, year: 'YEARBUILT', zoning: 'ZONING', legal: 'LEGAL', price: 'SALEPRICE', sold: 'SALEDATE' },
  51595: { table: 'Emporia_City', at: ['StrtNumb', 'StrtName'], words: ['PropDesc', 'PUseCode'], use: 'PUseCode', lot: 'Acres', land: 'TotlLVal', building: ['TotlIVal'], year: 'YearBilt', beds: 'NumbBedr', rooms: 'NumbRoom', stories: 'NumbStor', walls: 'ExtrType', roof: 'RoofType', foundation: 'FondType', zoning: 'ZoneType', legal: 'LeglDesc', price: 'SaleAmount', sold: 'SaleDate' },
  51600: { table: 'Fairfax_City', code: 'ELU', codes: { 'Residential - Single Detached': 'house', 'Residential - Single Attached': 'townhouse', 'Residential - Multifamily': 'home' }, use: 'ELU', zoning: 'ZONE1' },
  51610: { table: 'Falls_Church_City', lot: 'Acres' },
  51620: { table: 'Franklin_City', at: 'REM_PRCL_LOCN', cls: 'REM_USE_CODE', lot: 'REM_LEGAL_AREA', beds: 'CNS_NUM_BEDRM', full: 'CNS_NUM_BATHRM', half: 'CNS_NUM_HALF_BATHS', rooms: 'CNS_NUM_RMS', stories: 'CNS_STORIES_DESC', walls: 'CNS_EXT_WALL_1_DESC', roof: 'CNS_ROOF_COVER_DESC', foundation: 'CNS_FOUNDATION_DESC', heat: 'CNS_HEAT_TYPE_DESC', cool: 'CNS_AC_TYPE_DESC', zoning: 'Zoning', hide: ['REM_INET_SUPPRESS', 'REM_INTRNL_SUPPRESS'] },
  51640: { ...VIEWER, table: 'Galax_City', cls: 'Class' },
  51650: { table: 'Hampton_City', at: 'SITUS', lotSqft: 'SQFT', sub: 'Sub_Div' },
  51670: { table: 'Hopewell_City', at: 'Situs_Addr', code: 'UseCode', codes: { 1: 'house', 2: 'several', APARTRES: 'apartment', RESSF: 'house' }, lot: 'Legal_Acre', land: 'Land_Val', building: ['Improv_Val'], total: 'Tot_Assem', year: 'YrBuilt', size: 'FinSize', beds: 'NumBdRms', full: ['Num3Baths', 'Num4Baths', 'Num5Baths'], half: 'Num2Baths', rooms: 'NumRms', stories: 'Stories', zoning: 'Zoning', legal: 'Legal_Desc', price: 'Sale1Amt', sold: 'Sale1D' },
  51678: { table: 'Lexington_City', at: 'REM_PRCL_L', words: ['MOCCUP'], lot: 'PRC_TTL_LN', land: 'PRC_TTL_AP', building: ['PRC_TTL__1', 'PRC_TTL__2'], total: 'PRC_TTL__3', year: 'VNS_AYB', beds: 'VNS_NUM_BE', full: 'VNS_NUM_BA', half: 'VNS_NUM_HB', rooms: 'VNS_TOT_RO', stories: 'VNS_STORIE', zoning: 'MZONE', price: 'SLH_PRICE', sold: 'SLH_SALE_D' },
  51680: { table: 'Lynchburg_City', at: 'LocAddr', words: ['PCDesc'], use: 'PCDesc', lot: 'LegalAc', land: 'Current_La', building: ['Current_Im'], total: 'Current_To', valueYear: 2026, year: 'YrBuilt', size: 'TotalFin', sub: 'Neighbor_1', legal: 'Legal1', price: 'Sale1Amt', sold: 'Sale1dt' },
  51683: { table: 'Manassas_City', at: ['ST_NUM', 'ST_NAME', 'ST_TYPE'], unit: 'UNIT_NUM' },
  51685: { table: 'Manassas_Park_City', at: 'PROPERTY_LOCATION', cls: 'STATE_CLASS', lot: 'TOTAL_ACRES', total: 'TOTAL_ASSESSED', year: 'YEAR_BUILT', zoning: 'ZONING', price: 'SALE_PRICE_1', sold: 'SALE_DATE_1' },
  51700: { table: 'Newport_News_City', at: 'SITEADDRES', condoUnit: 'PRPRTYDSCR', words: ['USEDSCRP'], use: 'USEDSCRP', land: 'CNTLNDVAL', building: ['CNTIMPVAL'], year: 'RESYRBLT', size: 'RESFLRAREA', stories: 'FLOORCOUNT', style: 'RESSTRTYP', walls: 'RESEXTWALL', zoning: 'ZONE', sub: 'SUBDIVDSCR', price: 'LASTSALEPR', sold: 'LASTSALEDA' },
  51720: { ...VIEWER, table: 'Norton_City', at: null },
  51730: { table: 'Petersburg_City', at: 'Street_Nam' },
  51735: { table: 'Poquoson_City', lot: 'ACRES', land: 'ASSESS_LAND', building: ['ASSESS_IMPROVEMENTS'], total: 'ASSESS_TOTAL', price: 'SALE_PRICE', sold: 'SALE_DATE', market: ['QUALIFIED', 'Q'] },
  51740: { table: 'Portsmouth_City', at: 'SITE_ADDRE', unit: 'SUITE', words: ['BLDG_TYPE', 'TYPE_PROP'], lot: 'ACRES', land: 'LAND_VAL', building: ['BLDG_VAL'], total: 'TOTAL_VAL', year: 'BLDG_DATE', size: 'TOT_SQ_FT', style: 'BLDG_TYPE', zoning: 'ZONING', sub: 'NEIGHBORHD', price: 'SALE_PRICE', sold: 'SALE_DATE' },
  51750: { ...VIEWER, table: 'Radford_City' },
  51770: { table: 'Roanoke_City', at: 'LOCADDR', cls: 'PROPERTYDE', words: ['PROPERTYDE'], use: 'PROPERTYDE', lot: 'ACRES', land: 'LANDVAL1', building: ['DWELLINGVA'], total: 'TOTALVAL1', valueYear: 2026, zoning: 'ZONEDESC', legal: 'LEGALDESC', price: 'SALEAMT1', sold: 'SALEDATE1' },
  51790: { table: 'Staunton_City', at: 'P_ADDRESS', words: ['USE_CODE'], use: 'USE_CODE', lot: 'AC', zoning: 'ZONING', legal: 'LEGAL_DESC' },
  51800: { table: 'Suffolk_City', at: ['NTI_STREETNUMBER', 'NTI_STREETDIRECTION', 'NTI_STREETNAME', 'NTI_STREETMD', 'NTI_STREETSUFFIX'], code: 'REF_CLASS', codes: { Residential: 'home', Multifamily: 'several' }, lot: 'NTI_ACREAGE', sub: 'SUBDIVISION' },
  51810: { table: 'Virginia_Beach_City', at: ['ST_NUM', 'ST_DIR', 'ST_NAME', 'ST_TYPE'], code: 'PROP_CLASS', codes: { 100: 'land', 101: 'house', 103: 'townhouse', 200: 'land', 201: 'house' }, words: ['LAND_USE'], use: 'LAND_USE', zoning: 'ZONING', sub: 'SUBDIVISIO' },
  51840: { ...CARD, table: 'Winchester_City', at: ['MHSE_', 'MDIRCT', 'MSTRT', 'MSTTYP'], occ: 'MOCCUP', lot: 'MACRE', size: 'MTOTA', walls: 'EXWALLDESC', heat: 'HEATDESC', zoning: 'MZONE', sold: 'DATESOLD' },
};

const KINDS = {
  house: ['property', 'house'], townhouse: ['property', 'townhouse'], mobile: ['property', 'mobile_home'], home: ['property', null], several: ['building', 'multi_unit'],
  apartment: ['building', 'apartment'], land: ['parcel', null], other: ['other', null],
};

// The appraisal cards' occupancy codes, as Dinwiddie's table spells them out: 10 dwelling, 11 apartment, 15 vacant land, 20 townhouse or condominium,
// 21, 22 and 24 a mobile home of one, two or three widths, 28 a manufactured home, 23 a lot with a mobile home that isn't the lot's; 5 and 25 vacant (exempt, commercial);
// 13, 14, 17 and 26 business or exempt. Franklin County's 29 is a condominium, by its land use.
const OCCUPANCY = { 5: 'land', 10: 'house', 11: 'apartment', 15: 'land', 20: 'condo', 21: 'mobile', 22: 'mobile', 23: 'home', 24: 'mobile', 25: 'land', 28: 'mobile', 29: 'condo' };
const BUSINESS = new Set([13, 14, 17, 26, 30]);

/** What a locality's words for a building say it is, or null. */
function kindInWords(text) {
  const t = String(text ?? '').toUpperCase().replace(/\s+/g, ' ');
  // A lot by the lake or with a view, in Bedford; and homes no tax is paid on, which a record never says.
  if (/^RESIDENTIAL - COMMERCIAL ZONED|HOMESITE|W\/MOBILE|SINGLE FAMILY OR DUPLEX|^F[LV] |\bDAV\b|HOUS(?:ING|\.) ?AUTH/.test(t)) return 'home';
  if (/OFFICE|RETAIL|COMMERCIAL|MASTER CARD|COMMON AREA|COM AREA|NONLIVING|EXEMPT/.test(t)) return 'other';
  if (/CONDO/.test(t)) return 'condo';
  if (/TOWN ?HO(USE|ME)|TWNHS|\bATTACHED|SEMI-DETACHED|^VILLA/.test(t)) return 'townhouse';
  if (/(DOUBLE|SINGLE|TRIPLE) ?-?WIDE|MOBILE HOME|MANUFACTURED|\bSW\b/.test(t)) return 'mobile';
  if (/DUPLEX|TRIPLEX|TWO-FAMILY|[2-4] (UNITS|OR \d UNITS)/.test(t)) return 'several';
  if (/APARTMENT|\bAPTS?\b|LOW-RISE MUL|MULTI-? ?FAM/.test(t)) return 'apartment';
  if (/VACANT|\bVAC$|UNDEVELOPED|RESIDENTIAL LAND|LOT SITE|FRONT(AGE)? LOT|RURAL LAND|WOODLAND/.test(t)) return 'land';
  if (/SINGLE.?FAM\w* DETACHED|SNG FAM|DETACHED|DWELLING, SINGLE|RESIDENTIAL.SINGLE FAMILY|DWELLING|RANCH|CAPE|COLONIAL|DUTCH|BUNGALOW|CONVENTIONAL|CONTEMP|SPLIT|TRADITIONAL|TRANSITIONAL|COTTAGE|CABIN|VICTORIAN|FARMHOUSE|LOG|MODULAR|CRAFTSMAN|MODERN|\d ?(\d\/\d )?ST(OR)?Y|^CONV$/.test(t)) return 'house';
  return null;
}

/** The kind of property a row is. The state's classes: 1 and 2 a one-family residence (town, suburb), 3 more families; "200R" has a building, "200V" none. */
function kindOf(row, columns, { built, dwelling, worth }) {
  // A code nobody explains, or none, with a building worth $20,000 or more: what stands there isn't said.
  const unexplained = worth >= 20000 ? 'home' : 'other';
  if (columns.occ) return OCCUPANCY[Number(row[columns.occ])] || (BUSINESS.has(Number(row[columns.occ])) ? 'other' : unexplained);
  const said = (columns.words || []).map((name) => kindInWords(row[name])).find(Boolean);
  if (columns.code) return columns.codes[String(row[columns.code] ?? '').trim()] || said || (word(row[columns.code]) ? 'other' : unexplained);
  if (said && said !== 'land') return said;
  const stated = String(row[columns.cls] ?? '').trim().toUpperCase();
  const [, digit, letter] = /^0?(\d)\d*\s*([A-Z])?/.exec(stated) || [];
  const empty = said === 'land' || letter === 'V' || (!letter && !built);
  if (/^[12]$/.test(digit) || /^SINGLE.FAM/.test(stated)) return empty ? 'land' : 'house';
  if ((digit === '3' || /^MULTI/.test(stated)) && !empty) return 'several';
  // "400R" is a home on land classed for business; Portsmouth calls a flat or a house made into flats residential; and New Kent's card can be of a barn beside the house.
  if (built && (/^\d+ *R$/.test(stated) || (columns.words || []).some((name) => /^(?:EXEMPT )?RESIDENTIAL$/i.test(word(row[name]) || '') || (worth >= 20000 && /^(?:OUTBUILDING|STABLE|BARN)S?$/i.test(word(row[name]) || ''))))) return 'home';
  // A farm's or an unclassed parcel's card with bedrooms is a home's.
  if (said || (dwelling && !/^[47]/.test(digit))) return said || 'home';
  // The table says what's built on a parcel, and nothing is on this one.
  const bare = !built && Boolean(list(columns.building).length) && Boolean(number(row[columns.land]));
  // 5 and 6 are farms and undeveloped land: with a building, what stands there isn't said. Nor is it by a locality that states no class for any parcel.
  if (/^[56]$/.test(digit) || /^AGR/.test(stated)) return built ? 'home' : bare ? 'land' : 'other';
  // Nor by a row that leaves its class and words empty.
  if (!stated && !(columns.words || []).some((name) => word(row[name]))) return bare ? 'land' : 'home';
  return 'other';
}

// What a locality says of a property it doesn't tax: a church, a school, and a home whose owner is a disabled veteran. A record never says so.
const UNTAXED = /EXEMPT|DAV\b|VETERAN|NON-?TAX|^E?7\d|^7-/i;
const taxed = (value) => (UNTAXED.test(String(value ?? '')) ? null : word(value));

const list = (columns) => (Array.isArray(columns) ? columns : [columns]).filter(Boolean);
const number = (value) => {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').replace(/[$,]/g, '').trim() || NaN);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const inRange = (value, least, most) => {
  const n = number(value);
  return n && n >= least && n <= most ? n : null;
};
// "02 CONVENTIONAL": the number is the card's code.
const text = (value) => {
  const said = word(value)?.replace(/^\d\d? (?=[A-Z])/i, '') || '';
  return /^(NONE|NOT? .*|N\/?A|OTHER|UNKNOWN.*|BUILDING|VACANT.*|[A-Z]?\d*)$/i.test(said) ? null : said;
};

/** A sale's date, however a locality writes it: a time, a line of text, 20170831, or its year, month and day apart. */
function saleDate(row, columns) {
  const names = list(columns.sold);
  let date = null;
  if (names.length === 3) {
    const [y, m, d] = names.map((name) => Number(row[name]));
    date = y > 1900 && m >= 1 && m <= 12 ? isoDate(`${y}-${String(m).padStart(2, '0')}-${String(d >= 1 && d <= 31 ? d : 1).padStart(2, '0')}`) : null;
  } else if (names.length) {
    const value = row[names[0]];
    // "8312017" in Halifax.
    const [, month, day, y] = (columns.monthFirst && /^(\d\d?)(\d\d)(\d{4})$/.exec(String(value ?? '').trim())) || [];
    if (y) date = isoDate(`${y}-${month.padStart(2, '0')}-${day}`);
    else date = isoDate(typeof value === 'number' && value > 17000000 && value < 21000000 ? String(value) : value);
  }
  return date && date > '1900' && date <= new Date().toISOString().slice(0, 10) ? date : null;
}

/** The home facts of a locality's row. */
function factsOf(row, columns, kind) {
  const facts = {};
  const [home, building] = [kind === 'property' || kind === 'unit', kind === 'building'];
  const code = row[columns.code || columns.cls || columns.occ];
  // "2-single family subur": the number is the class again.
  if (taxed(code) || !word(code)) put(facts, 'land_use', taxed(row[columns.use])?.replace(/^\d+\s*-?\s*(?=[A-Z])/i, ''));
  if (columns.code !== columns.use && columns.cls !== columns.use) put(facts, 'county_use_code', taxed(code));
  put(facts, 'zoning', text(row[columns.zoning]));
  put(facts, 'subdivision', text(row[columns.sub]));
  put(facts, 'legal_description', legalText(row[columns.legal]));
  if (home || building) {
    put(facts, 'year_built', year(Math.round(number(row[columns.year]) || 0)));
    put(facts, 'stories', inRange(row[columns.stories], 1, 4));
    put(facts, 'style', text(row[columns.style]));
    put(facts, 'exterior_walls', text(row[columns.walls]));
    put(facts, 'roof_cover', text(row[columns.roof]));
    put(facts, 'foundation', text(row[columns.foundation]));
    put(facts, 'heating', text(row[columns.heat]));
    put(facts, 'cooling', text(row[columns.cool]));
  }
  const size = Math.round(inRange(row[columns.size], 150, 40000) || 0) || null;
  if (home) {
    put(facts, 'living_sqft', size);
    put(facts, 'bedrooms', inRange(row[columns.beds], 1, 15));
    put(facts, 'rooms', inRange(row[columns.rooms], 1, 40));
    const full = list(columns.full).reduce((sum, name) => sum + (inRange(row[name], 1, 12) || 0), 0);
    if (full && Number.isInteger(full)) {
      const half = inRange(row[columns.half], 1, 6);
      facts.full_baths = full;
      facts.bathrooms = full + (half ? half * 0.5 : 0);
      put(facts, 'half_baths', half);
    }
  }
  put(facts, 'gross_sqft', building && size ? size : inRange(row[columns.gross], 150, 1e7));
  put(facts, 'water_source', /WELL|PUBLIC WATER$|^PUBLIC$|CISTERN|SPRING/i.test(row[columns.water] ?? '') ? word(row[columns.water]) : null);
  put(facts, 'sewer', /SEPTIC|PUBLIC SEWER$|^PUBLIC$/i.test(row[columns.sewer] ?? '') ? word(row[columns.sewer]) : null);
  // Virginia assesses at market value.
  const land = number(row[columns.land]);
  const buildings = list(columns.building).reduce((sum, name) => sum + (number(row[name]) || 0), 0) || null;
  const total = list(columns.total).map((name) => number(row[name])).find(Boolean) || (land || 0) + (buildings || 0) || null;
  put(facts, 'market_value', total);
  put(facts, 'market_land_value', land);
  put(facts, 'market_building_value', buildings);
  if (total) put(facts, 'value_year', year(number(typeof columns.valueYear === 'number' ? columns.valueYear : row[columns.valueYear])));
  const price = number(row[columns.price]);
  const date = isHomeSale(price) ? saleDate(row, columns) : null;
  if (date) {
    facts.sale_price = Math.round(price);
    facts.sale_date = date;
    if (columns.market && String(row[columns.market[0]] ?? '').trim() === columns.market[1]) facts.sale_market = true;
  }
  return facts;
}

/** Longitude and latitude in the map's own coordinates: Virginia Lambert, in meters. */
const toMap = (() => {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const eccentricity = Math.sqrt(0.0066943800229);
  const around = (latitude) => Math.cos(latitude) / Math.sqrt(1 - (eccentricity * Math.sin(latitude)) ** 2);
  const upward = (latitude) => Math.tan(Math.PI / 4 - latitude / 2) / (((1 - eccentricity * Math.sin(latitude)) / (1 + eccentricity * Math.sin(latitude))) ** (eccentricity / 2));
  const [south, north, origin, meridian] = [37, 39.5, 36, -79.5].map(radians);
  const cone = Math.log(around(south) / around(north)) / Math.log(upward(south) / upward(north));
  const scale = (6378137 * around(south)) / (cone * upward(south) ** cone);
  const top = scale * upward(origin) ** cone;
  return (longitude, latitude) => {
    const distance = scale * upward(radians(latitude)) ** cone;
    const angle = cone * (radians(longitude) - meridian);
    return [distance * Math.sin(angle), top - distance * Math.cos(angle)];
  };
})();

const SQUARE = 200;
const ACRE = 4046.8564224;
const FOOT = 0.3048;
const LEAST_ACRES = 0.005;
// A number on more shapes than this names no parcel (a road, a common area).
const MOST_PIECES = 5;

/** A locality's address points, as lib/parcel-points.cjs reads them: `on` the map, and x and y in feet. */
async function addressPoints(dir, fips) {
  const points = [];
  const where = `FIPS='${fips}'`;
  for await (const row of cached(path.join(dir, `points-${fips}.jsonl.gz`), () => layerRows(POINTS, POINT_COLUMNS, { where, pageSize: 32000, standard: true }))) {
    const zip = zipCode(row.ZIP_5);
    if (!row.LAT || !row.LONG || !zip || !row.ADDRNUM) continue;
    // Virginia Beach, York and Williamsburg write a building's apartments after its number: 100, "-12" is apartment 12.
    const after = word(row.ADDRNUMSUF) || '';
    const apartment = /^-\d/.test(after) ? after.slice(1) : '';
    const address = streetParts({ number: row.ADDRNUM, numberSuffix: apartment ? '' : after, name: word(row.FULLNAME) || '', unit: [word(row.UNITTYPE), word(row.UNITID) || apartment].filter(Boolean).join(' ') });
    if (!address) continue;
    const on = toMap(row.LONG, row.LAT);
    points.push({ ...address, zip, city: String(word(row.PO_NAME) || '').toUpperCase(), on, x: on[0] / FOOT, y: on[1] / FOOT, line: onRecord(`${row.ADDRNUM}${apartment || !after ? after : ` ${after}`} ${word(row.FULLNAME)}`) });
  }
  return points;
}

/**
 * A locality's parcels: its shapes' areas, middles and address points by parcel number, with its table's row. A parcel in several pieces is their sum.
 * @param {object[]} shapes  [{ key, number, other, rings }]: `number` and `other` are the map's two number columns
 * @param {Map} table        The locality's rows, by the shapes' key
 * @param {Function} pointsIn  (rings, box) => the address points inside, by place in the list
 */
function parcelsOf(shapes, columns, table, pointsIn) {
  // A locality fills one number column or both; the one that tells more parcels apart is the parcel's.
  const distinct = (column) => new Set(shapes.map((shape) => shape[column])).size;
  const column = distinct('other') > distinct('number') ? 'other' : 'number';
  const parcels = new Map();
  for (const { key, rings, ...numbers } of shapes) {
    const row = table.get(key);
    const parcel = String((columns.id && word(row?.[columns.id])) || numbers[column] || '').replace(/\s+/g, ' ').trim();
    if (!/\d/.test(parcel)) continue;
    const { area, box } = measure(rings);
    const here = pointsIn(rings, box);
    const held = parcels.get(parcel);
    if (held) Object.assign(held, { row: held.row || row, area: held.area + area, pieces: held.pieces + 1, here: [...held.here, ...here] });
    else parcels.set(parcel, { parcel, columns, row, area, pieces: 1, here, middle: [(box[0] + box[2]) / 2 / FOOT, (box[1] + box[3]) / 2 / FOOT] });
  }
  pointsAlone([...parcels.values()]);
  return parcels;
}

/** What a parcel's account is worth and last sold for, to tell two parcels of one account from two homes; '' where nothing is said. */
const worthOf = ({ facts }) => Object.keys(facts).filter((name) => /^(?:market|assessed)_|^sale_(?:price|date)$/.test(name)).sort().map((name) => facts[name]).join('|');

/**
 * A home on several parcels has its address on each of them, and a locality with one account for them repeats the account's values on each too (nine parcels in ten of those that share an address in Smyth, Wythe
 * and Emporia). The parcel the address point stands on is the home's, or else the largest. The account's others are left out, and one that nothing is said of is land.
 * @param {object[]} found  A locality's records
 * @param {{ point: boolean, area: number }[]} sites  For each, whether its address's own point stands on it, and its area
 */
function oneHome(found, sites) {
  const groups = new Map();
  found.forEach((record, i) => {
    if (record.kind !== 'property' || record.restricted) return;
    const key = ['number', 'pre', 'name', 'suffix', 'post', 'unit'].map((part) => record.address[part] || '').join('|');
    if (groups.has(key)) groups.get(key).push(i);
    else groups.set(key, [i]);
  });
  const repeated = new Set();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const standing = group.filter((i) => sites[i].point);
    const [home] = [...(standing.length ? standing : group)].sort((a, b) => sites[b].area - sites[a].area);
    const worth = worthOf(found[home]);
    for (const i of group) {
      if (i === home) continue;
      const theirs = worthOf(found[i]);
      if (worth && theirs === worth) repeated.add(i);
      else if (!theirs && standing.length === 1) Object.assign(found[i], { id: found[i].id.replace(':property:', ':parcel:'), kind: 'parcel', home_type: null });
    }
  }
  return found.filter((record, i) => !repeated.has(i));
}

/** Each parcel's record. A town's parcels come first, so a point both cover is the town's. */
function recordsOf(parcels, points, { fips, name }) {
  const { complete, standing } = addressFinder(points);
  const count = { theirs: 0, matched: 0, points: 0, none: 0, crowded: 0, repeated: 0, agreement: [] };
  const found = [];
  const sites = [];
  for (const { parcel, prefix = '', columns, row = {}, area, pieces, here, alone, middle } of parcels) {
    if (pieces > MOST_PIECES) {
      count.crowded += 1;
      continue;
    }
    // Their own line, if it starts with a number: "0 MAIN ST" is a lot without one.
    const line = list(columns.at).map((part) => word(row[part])).filter(Boolean).join(' ').replace(/\s+/g, ' ');
    const described = columns.condoUnit && columns.words.some((name) => kindInWords(row[name]) === 'condo') ? /^UNIT .*/.exec(String(row[columns.condoUnit] ?? '').trim())?.[0] : '';
    const unit = word(row[columns.unit]) || described || '';
    const own = /^[1-9]/.test(line) ? parse(line, unit) : null;
    const place = own ? complete(own, here, middle) : standing(alone);
    if (!place) {
      count.none += 1;
      continue;
    }
    const { address } = place;
    count[own ? 'theirs' : 'points'] += 1;
    if (place.matched) count.matched += 1;
    sites.push({ point: !own || here.some((at) => points[at].number === address.number && points[at].name === address.name), area });
    const written = own ? onRecord(line, unit) : place.line;
    const built = list(columns.building).some((part) => number(row[part])) || number(row[columns.year]);
    const worth = list(columns.building).reduce((sum, part) => sum + (number(row[part]) || 0), 0);
    const type = kindOf(row, columns, { built, worth, dwelling: number(row[columns.beds]) });
    const [kind, homeType] = type === 'condo' ? (address.unit ? ['unit', 'condo'] : ['property', 'townhouse']) : KINDS[type];
    const record = { id: `pp:${kind}:${fips}:${prefix}${parcel}`, kind, home_type: homeType, address };
    if (list(columns.hide).some((part) => number(row[part]) || /^Y/i.test(String(row[part] ?? '')))) {
      found.push({ ...record, facts: {}, restricted: true });
      continue;
    }
    const facts = { parcel_number: parcel, county: name, fips };
    put(facts, 'address_on_record', written);
    Object.assign(facts, factsOf(row, columns, kind));
    // A condominium's shape is its building's or the complex's.
    let mapped = {};
    if (type !== 'condo') {
      const measured = area / ACRE;
      const acres = number(row[columns.lot]) || number(row[columns.lotSqft]) / 43560 || null;
      if (acres > LEAST_ACRES) count.agreement.push(acres / measured);
      // "0.000023" is one lot, written as one square foot; and a figure ten times off the shape on the map is a slip.
      if (acres > LEAST_ACRES && acres < measured * 10 && acres > measured / 10) facts.lot_acres = Math.round(acres * 10000) / 10000;
      else if (measured > LEAST_ACRES) {
        facts.lot_acres = Math.round(measured * 10000) / 10000;
        mapped = mapLot(facts, 'lot_acres');
      }
    }
    found.push({ ...record, facts, ...mapped });
  }
  const kept = oneHome(found, sites);
  count.repeated = found.length - kept.length;
  return { found: kept, count };
}

/** An item's geodatabase, unpacked. */
function geodatabase(dir, item) {
  const folder = path.join(dir, item.slice(0, 8));
  const there = () => (fs.existsSync(folder) ? fs.readdirSync(folder).find((file) => file.endsWith('.gdb')) : null);
  if (!there()) {
    const zip = path.join(dir, `${item.slice(0, 8)}.zip`);
    download(`${ITEMS}/${item}/data`, zip);
    fs.mkdirSync(folder, { recursive: true });
    execFileSync('unzip', ['-q', '-o', zip, '-d', folder], { maxBuffer: 1e9 });
    execFileSync('chmod', ['-R', 'u+w', folder]);
    fs.rmSync(zip, { force: true });
  }
  if (!there()) throw new Error('A Virginia file has no geodatabase');
  return catalog(path.join(folder, there()));
}

async function* build({ work, today }) {
  const only = (process.env.PROPERTY_INDEX_ONLY || '').split(',').filter(Boolean);
  const wanted = (fips) => /^51\d{3}$/.test(fips) && !SERVED.has(fips) && !LEFT_OUT.has(fips) && (!only.length || only.includes(fips));
  const dir = path.join(work, 'va-parcels');
  const about = await getJson(`${ITEMS}/${PARCELS}?f=json`, 'The parcel map\'s description');
  if (!about.modified) throw new Error('The parcel map\'s item no longer says when it changed');
  const tables = geodatabase(dir, TABLES);
  const map = geodatabase(dir, PARCELS).get('VA_Parcels');
  if (!map) throw new Error('The state\'s file no longer has its parcel table');

  /** A locality's table by the map's key, with only the columns named above. */
  const tableOf = ({ table, county, codes, valueYear, market = [], ...columns }) => {
    const byKey = new Map();
    if (!table) return byKey;
    const base = tables.get(`TBL_${table}`);
    if (!base) throw new Error(`Virginia's tables no longer have ${table}`);
    const names = new Set([...Object.values(columns).flat(), market[0], valueYear].filter((column) => typeof column === 'string'));
    for (const row of rows(base, ['VGIN_QPID', ...names])) byKey.set(row.VGIN_QPID, row);
    return byKey;
  };

  /** The map's localities, one after another as it holds them: { fips, name, shapes, newest }. */
  function* localities(which) {
    let here = null;
    for (const row of rows(map, ['FIPS', 'LOCALITY', 'VGIN_QPID', 'PARCELID', 'PTM_ID', 'LASTUPDATE', 'SHAPE'])) {
      if (row.FIPS !== here?.fips) {
        if (here?.shapes.length) yield here;
        // "Bristol City" is the City of Bristol.
        here = { fips: row.FIPS, name: String(row.LOCALITY || '').replace(/^(.+) City$/, 'City of $1'), shapes: [], newest: 0, wanted: which(row.FIPS) };
      }
      if (!here.wanted || !row.SHAPE) continue;
      here.newest = Math.max(here.newest, Number(row.LASTUPDATE) || 0);
      here.shapes.push({ key: row.VGIN_QPID, number: word(row.PARCELID) || '', other: word(row.PTM_ID) || '', rings: row.SHAPE });
    }
    if (here?.shapes.length) yield here;
  }

  const towns = new Map();
  for (const town of localities((fips) => wanted(TOWNS[fips]?.county))) towns.set(TOWNS[town.fips].county, town);
  for (const { fips, name, shapes, newest } of localities(wanted)) {
    const points = await addressPoints(dir, fips);
    if (!points.length) {
      log(`${name}: no address points, so its ${shapes.length} parcels have no address`);
      continue;
    }
    const pointsIn = pointFinder(points, SQUARE);
    const parcels = [];
    const town = towns.get(fips);
    if (town) {
      const columns = TOWNS[town.fips];
      for (const parcel of parcelsOf(town.shapes, columns, tableOf(columns), pointsIn).values()) parcels.push({ ...parcel, prefix: `${town.fips}-` });
    }
    const columns = LOCALITIES[fips] || {};
    for (const parcel of parcelsOf(shapes, columns, tableOf(columns), pointsIn).values()) parcels.push(parcel);
    const { found, count } = recordsOf(parcels, points, { fips, name });
    const agreed = count.agreement.sort((a, b) => a - b)[count.agreement.length >> 1];
    log(`${name}: ${parcels.length} parcels; ${count.theirs} with their own address (${count.matched} of them an address point's), ${count.points} with an address point's, ${count.none} with none, ${count.crowded} numbers that name no parcel, ${count.repeated} more parcels of a home's account left out${agreed ? `; their acres over the map's ${agreed.toFixed(2)}` : ''}`);
    if (!found.length) continue;
    for (const building of condoBuildings(found, { fips, county: name })) found.push(building);
    const asOf = isoDate(newest || about.modified);
    yield {
      fips, state: 'VA', name, publisher: `${name} and the Virginia Geographic Information Network`, dataset: 'the state\'s parcel map, with the locality\'s own table', method: 'state', source: 'va-parcels', title: 'State records', as_of: asOf, stale_after_days: standing(found, asOf, today.toISOString().slice(0, 10)),
      held_from: { mapped_lots: { lot_acres: 'Measured from the Commonwealth of Virginia\u2019s parcel map', lot_sqft: 'Measured from the Commonwealth of Virginia\u2019s parcel map' } }, records: found,
    };
  }
}

module.exports = { build };
