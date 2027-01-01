'use strict';
// The fifty states, DC and the five territories: their codes, their names (a source sometimes spells a state out) and a
// box around each, padded half a degree, that lets a regional build read only the Parquet row groups near its states. A
// state the box table lacks (Alaska crosses the date line) makes the read take the whole country, which is only slower.

// The place sources file these under countries of their own, so a place there names its country and often no state.
const TERRITORIES = {
  AS: ['American Samoa', [-171.2, -14.6, -168.1, -11.0]],
  GU: ['Guam', [144.6, 13.2, 145.0, 13.7]],
  MP: ['Northern Mariana Islands', [144.8, 14.1, 146.1, 20.6]],
  PR: ['Puerto Rico', [-68.0, 17.8, -65.2, 18.6]],
  VI: ['U.S. Virgin Islands', [-65.1, 17.6, -64.5, 18.5]],
};

const STATES = {
  AL: ['Alabama', [-88.5, 30.1, -84.9, 35.0]],
  AK: ['Alaska', null],
  AZ: ['Arizona', [-114.9, 31.3, -109.0, 37.0]],
  AR: ['Arkansas', [-94.7, 33.0, -89.6, 36.5]],
  CA: ['California', [-124.5, 32.5, -114.1, 42.0]],
  CO: ['Colorado', [-109.1, 37.0, -102.0, 41.0]],
  CT: ['Connecticut', [-73.8, 40.9, -71.8, 42.1]],
  DE: ['Delaware', [-75.8, 38.4, -75.0, 39.9]],
  DC: ['District of Columbia', [-77.2, 38.8, -76.9, 39.0]],
  FL: ['Florida', [-87.7, 24.4, -80.0, 31.0]],
  GA: ['Georgia', [-85.7, 30.3, -80.8, 35.0]],
  HI: ['Hawaii', [-178.4, 18.9, -154.8, 28.5]],
  ID: ['Idaho', [-117.3, 41.9, -111.0, 49.0]],
  IL: ['Illinois', [-91.6, 36.9, -87.0, 42.5]],
  IN: ['Indiana', [-88.1, 37.7, -84.8, 41.8]],
  IA: ['Iowa', [-96.7, 40.3, -90.1, 43.6]],
  KS: ['Kansas', [-102.1, 36.9, -94.5, 40.0]],
  KY: ['Kentucky', [-89.6, 36.4, -81.9, 39.2]],
  LA: ['Louisiana', [-94.1, 28.9, -88.8, 33.1]],
  ME: ['Maine', [-71.1, 42.9, -66.9, 47.5]],
  MD: ['Maryland', [-79.5, 37.9, -75.0, 39.8]],
  MA: ['Massachusetts', [-73.6, 41.2, -69.9, 42.9]],
  MI: ['Michigan', [-90.5, 41.6, -82.1, 48.3]],
  MN: ['Minnesota', [-97.3, 43.4, -89.4, 49.4]],
  MS: ['Mississippi', [-91.7, 30.1, -88.1, 35.0]],
  MO: ['Missouri', [-95.8, 35.9, -89.1, 40.7]],
  MT: ['Montana', [-116.1, 44.3, -104.0, 49.0]],
  NE: ['Nebraska', [-104.1, 39.9, -95.3, 43.0]],
  NV: ['Nevada', [-120.1, 35.0, -114.0, 42.0]],
  NH: ['New Hampshire', [-72.6, 42.6, -70.6, 45.4]],
  NJ: ['New Jersey', [-75.6, 38.9, -73.8, 41.4]],
  NM: ['New Mexico', [-109.1, 31.3, -103.0, 37.0]],
  NY: ['New York', [-79.8, 40.4, -71.8, 45.1]],
  NC: ['North Carolina', [-84.4, 33.8, -75.4, 36.6]],
  ND: ['North Dakota', [-104.1, 45.9, -96.5, 49.0]],
  OH: ['Ohio', [-84.9, 38.4, -80.5, 42.4]],
  OK: ['Oklahoma', [-103.1, 33.6, -94.4, 37.0]],
  OR: ['Oregon', [-124.6, 41.9, -116.4, 46.3]],
  PA: ['Pennsylvania', [-80.6, 39.7, -74.7, 42.3]],
  RI: ['Rhode Island', [-71.9, 41.1, -71.1, 42.1]],
  SC: ['South Carolina', [-83.4, 32.0, -78.5, 35.3]],
  SD: ['South Dakota', [-104.1, 42.4, -96.4, 45.9]],
  TN: ['Tennessee', [-90.4, 34.9, -81.6, 36.7]],
  TX: ['Texas', [-106.7, 25.8, -93.5, 36.6]],
  UT: ['Utah', [-114.1, 36.9, -109.0, 42.0]],
  VT: ['Vermont', [-73.5, 42.7, -71.4, 45.1]],
  VA: ['Virginia', [-83.7, 36.5, -75.2, 39.5]],
  WA: ['Washington', [-124.9, 45.5, -116.9, 49.1]],
  WV: ['West Virginia', [-82.7, 37.2, -77.7, 40.7]],
  WI: ['Wisconsin', [-92.9, 42.4, -86.2, 47.4]],
  WY: ['Wyoming', [-111.1, 41.0, -104.0, 45.0]],
  ...TERRITORIES,
};

const CODES = Object.keys(STATES);

// 2-digit Census FIPS state codes for the 50 states and DC (matches CBP, Nonemployer Statistics and TIGER).
const FIPS_TO_STATE = {
  '01': 'AL', '02': 'AK', '04': 'AZ', '05': 'AR', '06': 'CA', '08': 'CO', '09': 'CT', '10': 'DE', '11': 'DC',
  '12': 'FL', '13': 'GA', '15': 'HI', '16': 'ID', '17': 'IL', '18': 'IN', '19': 'IA', '20': 'KS', '21': 'KY',
  '22': 'LA', '23': 'ME', '24': 'MD', '25': 'MA', '26': 'MI', '27': 'MN', '28': 'MS', '29': 'MO', '30': 'MT',
  '31': 'NE', '32': 'NV', '33': 'NH', '34': 'NJ', '35': 'NM', '36': 'NY', '37': 'NC', '38': 'ND', '39': 'OH',
  '40': 'OK', '41': 'OR', '42': 'PA', '44': 'RI', '45': 'SC', '46': 'SD', '47': 'TN', '48': 'TX', '49': 'UT',
  '50': 'VT', '51': 'VA', '53': 'WA', '54': 'WV', '55': 'WI', '56': 'WY',
};
// The territories', which the Census counts in files of their own.
const FIPS_TO_TERRITORY = { 60: 'AS', 66: 'GU', 69: 'MP', 72: 'PR', 78: 'VI' };
const STATE_TO_FIPS = Object.fromEntries(Object.entries(FIPS_TO_STATE).map(([fips, code]) => [code, fips]));

/** Parses `--states WA,OR` into codes; refuses an unknown one. Null means the whole country. */
function parseStates(text) {
  if (!text) return null;
  const codes = String(text).split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  for (const code of codes) if (!STATES[code]) throw new Error(`Unknown state code ${code}`);
  return codes.length ? [...new Set(codes)].sort() : null;
}

/** One box around the states (west, south, east, north), padded half a degree; null when any lacks one. */
function boxAround(codes) {
  if (!codes) return null;
  let box = null;
  for (const code of codes) {
    const own = STATES[code][1];
    if (!own) return null;
    box = box
      ? [Math.min(box[0], own[0]), Math.min(box[1], own[1]), Math.max(box[2], own[2]), Math.max(box[3], own[3])]
      : [...own];
  }
  return [box[0] - 0.5, box[1] - 0.5, box[2] + 0.5, box[3] + 0.5];
}

/**
 * A DuckDB expression turning a source's state word (`US-WA`, `WA`, `wa`, `Washington`) into its code, or NULL.
 * `column` is SQL.
 */
function stateCodeSql(column) {
  const names = CODES.map((code) => `WHEN '${STATES[code][0].toUpperCase()}' THEN '${code}'`).join(' ');
  const word = `upper(trim(regexp_replace(${column}, '^US-', '', 'i')))`;
  return `(CASE WHEN ${word} IN (${CODES.map((c) => `'${c}'`).join(',')}) THEN ${word} ELSE (CASE ${word} ${names} ELSE NULL END) END)`;
}

const quoted = (codes) => codes.map((code) => `'${code}'`).join(', ');
/** SQL lists: the territories, and every country code a source files a United States place under. */
const TERRITORIES_SQL = quoted(Object.keys(TERRITORIES));
const COUNTRIES_SQL = quoted(['US', ...Object.keys(TERRITORIES)]);

/** SQL for a place's state as its source says it: a territory is known by the country. */
const placeStateSql = (country, region) => `CASE WHEN ${country} IN (${TERRITORIES_SQL}) THEN ${country} ELSE ${region} END`;

/**
 * SQL for a row's five-digit ZIP. A territory's is taken wherever it stands in the text ("PR 00647", "000820"), with the
 * two zeros a number loses put back ("667"), and only when it is one of that territory's: some rows say 00000 or another
 * state's.
 */
function zip5Sql(state, postcode) {
  const own = { AS: '96799', GU: '969[123][0-9]', MP: '9695[0-2]', PR: '00[679][0-9]{2}', VI: '008[0-9]{2}' };
  const short = { PR: '[679][0-9]{2}', VI: '8[0-9]{2}' };
  const cases = Object.entries(own).map(([code, zip]) => `WHEN '${code}' THEN coalesce(nullif(regexp_extract(${postcode}, '${zip}'), '')
        ${short[code] ? `, CASE WHEN regexp_full_match(trim(${postcode}), '${short[code]}') THEN '00' || trim(${postcode}) END` : ''})`);
  return `CASE ${state} ${cases.join('\n      ')}
      ELSE nullif(regexp_extract(${postcode}, '^\\s*(\\d{5})', 1), '') END`;
}

/**
 * SQL for the state a ZIP says, for a row that names none: `usual` is the state most rows with its first three digits
 * name. American Samoa shares 967 with Hawaii, and Guam 969 with the Northern Marianas and three other countries.
 */
const stateOfZipSql = (zip, usual) => `CASE WHEN ${zip} = '96799' THEN 'AS' WHEN ${zip} BETWEEN '96950' AND '96952' THEN 'MP'
      WHEN ${zip} BETWEEN '96910' AND '96932' THEN 'GU' WHEN ${zip} LIKE '969%' THEN NULL ELSE ${usual} END`;

module.exports = {
  STATES, CODES, TERRITORIES, TERRITORIES_SQL, COUNTRIES_SQL, FIPS_TO_STATE, FIPS_TO_TERRITORY, STATE_TO_FIPS,
  parseStates, boxAround, stateCodeSql, placeStateSql, zip5Sql, stateOfZipSql,
};
