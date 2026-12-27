'use strict';
// ============================================================
// COUNTY RECORD SERIALIZER — a home's ATTOM record as labeled rows.
//
// Property details shows a verified owner what ATTOM told us about their
// home: the /property/detail record kept for the Home, and ATTOM's value
// estimate when one is already cached. This turns that vendor JSON into
// sections of { label, value } rows that web, iOS and Android draw as
// they come, so the three apps show the same words.
//
// ATTOM spells keys both ways (livingsize / livingSize) and leaves out
// what it doesn't know, but it also sends 0 and "TYPE UNKNOWN" for facts
// the county never recorded: those rows are dropped. A key with no label
// here still shows under a readable name, so a field ATTOM adds later
// isn't lost. Only ATTOM's plumbing (match codes, geo-ID lists, internal
// codes, coordinates) stays out; the map shows where the home is.
//
// serializePropertyRecord does the same from a Home's own copy of its
// county record (services/propertyRecords), with an allowlist instead:
// only the facts in propertyRecords/facts.js exist. A condo gets "Your
// unit" and "Building" groups, and a building's figures never read as a
// unit's. The apps draw whatever sections come, so this reaches the
// builds already in the stores.
// ============================================================

const { estimateRows, estimateNote } = require('../services/homeValueCard');
const { FACTS, SECTIONS: RECORD_SECTIONS } = require('../services/propertyRecords/facts');
const { AGREED_FACTS } = require('../services/propertyRecords/identity');

const { coversMoreThanHome, COVERS_MORE_NOTE } = require('../services/propertyRecords/salePrice');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// A record is vendor data (and, for older Homes, whatever the app sent at
// setup), so its size is bounded before it reaches a screen.
const MAX_TEXT = 300;
const MAX_ROWS = 80;
const MAX_DEPTH = 4;
// ATTOM's words for "not recorded".
const UNKNOWN = new Set(['', 'TYPE UNKNOWN', 'UNKNOWN', 'UNK', 'N/A', 'NA', 'NOT AVAILABLE']);
// Abbreviations that stay capitalized when ATTOM's capitals are lowered.
const ACRONYMS = new Set(['AC', 'HVAC', 'SFR', 'MFR', 'PUD', 'HOA', 'REO', 'LPG', 'PVC', 'II', 'III', 'IV', 'ISD', 'CISD']);

const SECTIONS = [
  ['building', 'Building'],
  ['construction', 'Construction'],
  ['utilities', 'Heating, cooling & utilities'],
  ['parking', 'Parking'],
  ['lot', 'Lot'],
  ['records', 'Parcel & records'],
  ['assessment', 'Assessment & taxes'],
  ['sale', 'Last sale'],
];

// [path, label, kind, group]. Rows sharing a label in one section are
// alternatives: the first one on file shows. Rows sharing a group show
// only when their values differ (ATTOM repeats one area under several
// names).
const FIELDS = {
  building: [
    ['summary.yearbuilt', 'Year built', 'year'],
    ['building.summary.yearbuilteffective', 'Effective year built', 'year'],
    ['building.size.livingsize', 'Living area', 'sqft', 'area'],
    ['building.size.bldgsize', 'Building area', 'sqft', 'area'],
    ['building.size.grosssize', 'Gross area', 'sqft', 'area'],
    ['building.size.grosssizeadjusted', 'Adjusted gross area', 'sqft', 'area'],
    ['building.size.universalsize', 'Standard area', 'sqft', 'area'],
    ['building.size.groundfloorsize', 'Ground floor area', 'sqft'],
    ['building.size.atticsize', 'Attic area', 'sqft'],
    ['building.summary.levels', 'Stories', 'count'],
    ['building.summary.storydesc', 'Story type', 'text'],
    ['building.rooms.roomstotal', 'Total rooms', 'count'],
    ['building.rooms.beds', 'Bedrooms', 'count'],
    ['building.rooms.bathstotal', 'Bathrooms', 'baths', 'baths'],
    ['building.rooms.bathscalc', 'Bathrooms (calculated)', 'baths', 'baths'],
    ['building.rooms.bathsfull', 'Full baths', 'count'],
    ['building.rooms.baths3qtr', 'Three-quarter baths', 'count'],
    ['building.rooms.bathshalf', 'Half baths', 'count'],
    ['building.rooms.baths1qtr', 'Quarter baths', 'count'],
    ['building.rooms.bathspartial', 'Partial baths', 'count'],
    ['building.rooms.bathfixtures', 'Bath fixtures', 'count'],
    ['building.interior.bsmttype', 'Basement', 'text'],
    ['building.interior.bsmtsize', 'Basement area', 'sqft'],
    ['building.interior.bsmtfinishedpercent', 'Basement finished', 'percent'],
    ['building.interior.fplccount', 'Fireplaces', 'count'],
    ['building.interior.fplcind', 'Fireplaces', 'flag'],
    ['building.interior.fplctype', 'Fireplace type', 'text'],
    ['building.summary.archstyle', 'Architectural style', 'text'],
    ['summary.archstyle', 'Architectural style', 'text'],
    ['building.summary.bldgtype', 'Building type', 'text'],
    ['building.summary.imprtype', 'Improvement type', 'text'],
    ['building.construction.condition', 'Condition', 'text'],
    ['building.summary.quality', 'Quality', 'text'],
    ['building.construction.quality', 'Quality', 'text'],
    ['building.summary.view', 'View', 'view', 'view'],
    ['area.loctype', 'Location', 'view', 'view'],
    ['building.summary.unitscount', 'Units', 'count'],
    ['building.summary.bldgsnum', 'Buildings on the parcel', 'count'],
    ['building.summary.mobilehome', 'Mobile home', 'flag'],
    ['building.summary.mobilehomeind', 'Mobile home', 'flag'],
  ],
  construction: [
    ['building.construction.constructiontype', 'Construction', 'text'],
    ['building.construction.frametype', 'Frame', 'text'],
    ['building.construction.foundationtype', 'Foundation', 'text'],
    ['building.construction.walltype', 'Exterior walls', 'text'],
    ['utilities.walltype', 'Exterior walls', 'text'],
    ['building.construction.roofcover', 'Roof cover', 'text'],
    ['building.construction.roofshape', 'Roof shape', 'text'],
  ],
  utilities: [
    ['utilities.heatingtype', 'Heating', 'text'],
    ['utilities.heatingfuel', 'Heating fuel', 'text'],
    ['utilities.coolingtype', 'Cooling', 'text'],
    ['utilities.energytype', 'Energy', 'text'],
    ['utilities.watertype', 'Water', 'text'],
    ['utilities.sewertype', 'Sewer', 'text'],
  ],
  parking: [
    ['building.parking.garagetype', 'Garage', 'text'],
    ['building.parking.prkgtype', 'Parking type', 'text'],
    ['building.parking.prkgspaces', 'Parking spaces', 'count'],
    ['building.parking.prkgsize', 'Parking area', 'sqft'],
  ],
  lot: [
    ['lot.lotsize1', 'Lot size', 'acres'],
    ['lot.lotsize2', 'Lot area', 'sqft'],
    ['lot.depth', 'Lot depth', 'feet'],
    ['lot.frontage', 'Lot frontage', 'feet'],
    ['lot.zoningtype', 'Zoning', 'text'],
    ['lot.sitezoningident', 'Zoning code', 'code'],
    ['lot.pooltype', 'Pool', 'text'],
    ['lot.poolind', 'Pool', 'flag'],
    ['lot.lotnum', 'Lot number', 'code'],
    ['area.blocknum', 'Block', 'code'],
  ],
  records: [
    ['identifier.apn', 'Parcel number (APN)', 'code', 'apn'],
    ['identifier.apnorig', 'Parcel number (county format)', 'code', 'apn'],
    ['area.countrysecsubd', 'County', 'name'],
    ['identifier.fips', 'County code (FIPS)', 'code'],
    ['area.munname', 'Municipality', 'name'],
    ['area.subdname', 'Subdivision', 'name'],
    ['area.taxcodearea', 'Tax code area', 'code'],
    ['area.censustractident', 'Census tract', 'code'],
    ['area.srvytownship', 'Survey township', 'code'],
    ['area.srvyrange', 'Survey range', 'code'],
    ['area.srvysection', 'Survey section', 'code'],
    ['summary.propertytype', 'Property type', 'text'],
    ['summary.proptype', 'Property type', 'text'],
    ['summary.propclass', 'Property class', 'text'],
    ['summary.propsubtype', 'Property subtype', 'text'],
    ['summary.proplanduse', 'Land use', 'text'],
    ['area.countyuse1', 'County use code', 'code'],
    ['summary.absenteeind', 'Occupancy', 'occupancy'],
    ['summary.legal1', 'Legal description', 'raw'],
    ['summary.reoflag', 'Bank-owned (REO)', 'flag'],
    ['summary.quitclaimflag', 'Last transfer by quitclaim deed', 'flag'],
    ['identifier.attomid', 'ATTOM ID', 'code'],
    ['identifier.id', 'ATTOM ID', 'code'],
    ['identifier.obpropid', 'ATTOM ID', 'code'],
  ],
  assessment: [
    ['assessment.assessed.assdttlvalue', 'Assessed value', 'money'],
    ['assessment.assessed.assdlandvalue', 'Assessed land value', 'money'],
    ['assessment.assessed.assdimprvalue', 'Assessed improvement value', 'money'],
    ['assessment.assessed.assdttlpersizeunit', 'Assessed value per sq ft', 'moneySqft'],
    ['assessment.assessed.assdlandpersizeunit', 'Assessed land value per sq ft', 'moneySqft'],
    ['assessment.assessed.assdimprpersizeunit', 'Assessed improvement value per sq ft', 'moneySqft'],
    ['assessment.market.mktttlvalue', 'County market value', 'money'],
    ['assessment.market.mktlandvalue', 'County market land value', 'money'],
    ['assessment.market.mktimprvalue', 'County market improvement value', 'money'],
    ['assessment.appraised.apprttlvalue', 'Appraised value', 'money'],
    ['assessment.appraised.apprlandvalue', 'Appraised land value', 'money'],
    ['assessment.appraised.apprimprvalue', 'Appraised improvement value', 'money'],
    ['assessment.tax.taxamt', 'Property tax', 'money'],
    ['assessment.tax.taxyear', 'Tax year', 'year'],
    ['assessment.tax.taxpersizeunit', 'Tax per sq ft', 'moneySqft'],
  ],
  sale: [
    ['sale.amount.saleamt', 'Sale price', 'money'],
    ['sale.saletransdate', 'Sale date', 'date'],
    ['sale.amount.salerecdate', 'Recorded', 'date'],
    ['sale.amount.saletranstype', 'Sale type', 'text'],
    ['sale.amount.saledocnum', 'Document number', 'code'],
    ['sale.calculation.pricepersizeunit', 'Price per sq ft', 'moneySqft'],
    ['sale.calculation.priceperbed', 'Price per bedroom', 'money'],
  ],
};

const VALUE_FIELDS = [
  ['avm.amount.value', 'Estimated value', 'money'],
  ['avm.amount.scr', 'Confidence score', 'score'],
  ['avm.calculations.persizeunit', 'Value per sq ft', 'moneySqft'],
  ['avm.condition.avmpoorvalue', 'Value in poor condition', 'money'],
  ['avm.condition.avmgoodvalue', 'Value in good condition', 'money'],
  ['avm.condition.avmexcellentvalue', 'Value in excellent condition', 'money'],
  ['avm.eventdate', 'Estimate date', 'date'],
];

// Read into rows of their own (address, ZIP+4) or kept out on purpose.
const HIDDEN = new Set([
  'address.country', 'address.countrysubd', 'address.line1', 'address.line2', 'address.locality',
  'address.matchcode', 'address.oneline', 'address.postal1', 'address.postal2', 'address.postal3',
  'summary.propindicator', 'area.muncode', 'building.size.sizeind', 'building.summary.viewcode',
  'sale.salesearchdate', 'sale.amount.saledisclosuretype',
]);
// Coordinates and geo IDs (the map shows where the home is); the record's
// dates go in the footer.
const HIDDEN_BLOCKS = new Set(['location', 'vintage']);
const BLOCK_SECTIONS = {
  identifier: 'records', area: 'records', address: 'records', summary: 'records',
  lot: 'lot', utilities: 'utilities', assessment: 'assessment', sale: 'sale',
};
const MONO = new Set(['sqft', 'acres', 'feet', 'count', 'year', 'baths', 'money', 'moneySqft', 'percent', 'score', 'code']);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// ATTOM spells keys both ways, so a lowercase path finds either.
function child(node, key) {
  if (!isObject(node)) return undefined;
  if (Object.hasOwn(node, key)) return node[key];
  const found = Object.keys(node).find((name) => name.toLowerCase() === key);
  return found === undefined ? undefined : node[found];
}

function at(root, path) {
  return path.split('.').reduce((node, key) => child(node, key), root);
}

function cleanText(value) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
  return UNKNOWN.has(text.toUpperCase()) ? null : text;
}

const keepAcronyms = (text) => text.replace(/\b[A-Za-z]+\b/g, (word) => (ACRONYMS.has(word.toUpperCase()) ? word.toUpperCase() : word)).replace(/\ba\/c\b/g, 'A/C');

// "COMPOSITION SHINGLE" → "Composition shingle", "CENTRAL AC" → "Central AC";
// words ATTOM already cased stay as they are.
function sentenceCase(text) {
  if (/[a-z]/.test(text)) return text;
  const lower = keepAcronyms(text.toLowerCase());
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

// "WOODLAND MANOR PH II" → "Woodland Manor Ph II".
function titleCase(text) {
  if (/[a-z]/.test(text)) return text;
  return keepAcronyms(text.toLowerCase().replace(/(^|[\s\-/(.])([a-z])/g, (_, before, letter) => before + letter.toUpperCase()));
}

function positive(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const grouped = (n, digits = 0) => n.toLocaleString('en-US', { maximumFractionDigits: digits });
const money = (n) => `$${grouped(n)}`;

// ATTOM dates are "2016-12-7" or ISO timestamps; a date alone needs no time zone.
function isoDate(value) {
  const match = typeof value === 'string' && /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(value.trim());
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function dateLabel(value) {
  const iso = isoDate(value);
  if (!iso) return null;
  const [year, month, day] = iso.split('-').map(Number);
  return `${MONTHS[month - 1]} ${day}, ${year}`;
}

function flag(value) {
  if (value === true) return 'Yes';
  if (value === false) return 'No';
  const text = cleanText(value);
  if (!text) return null;
  if (['Y', 'YES', 'TRUE'].includes(text.toUpperCase())) return 'Yes';
  if (['N', 'NO', 'FALSE'].includes(text.toUpperCase())) return 'No';
  return sentenceCase(text);
}

function format(kind, value) {
  switch (kind) {
    case 'text': {
      if (typeof value === 'number') return positive(value) === null ? null : String(value);
      const text = cleanText(value);
      return text && sentenceCase(text);
    }
    case 'name': {
      const text = cleanText(value);
      return text && titleCase(text);
    }
    case 'raw':
      return cleanText(value);
    case 'view': {
      // "VIEW - NONE" → "None".
      const text = cleanText(value);
      const view = text && cleanText(text.replace(/^VIEW\s*-\s*/i, ''));
      return view && sentenceCase(view);
    }
    case 'occupancy': {
      // "ABSENTEE(MAIL AND SITUS NOT =)" → "Absentee".
      const text = cleanText(value);
      const occupancy = text && cleanText(text.replace(/\s*\(.*\)\s*$/, ''));
      return occupancy && sentenceCase(occupancy);
    }
    case 'code': {
      if (typeof value === 'number') return positive(value) === null ? null : String(value);
      const text = cleanText(value);
      return text && text !== '0' ? text : null;
    }
    case 'flag':
      return flag(value);
    case 'date':
      return dateLabel(value);
    default:
      break;
  }
  const n = positive(value);
  if (n === null) return null;
  switch (kind) {
    case 'sqft': return `${grouped(Math.round(n))} sq ft`;
    case 'acres': return `${grouped(n, 2)} ${n === 1 ? 'acre' : 'acres'}`;
    case 'feet': return `${grouped(Math.round(n))} ft`;
    case 'count': return grouped(Math.round(n));
    case 'year': return n >= 1000 && n <= 2200 ? String(Math.round(n)) : null;
    case 'baths': return grouped(n, 2);
    case 'money': return money(Math.round(n));
    case 'moneySqft': return `$${n >= 10 ? grouped(Math.round(n)) : grouped(n, 2)} per sq ft`;
    case 'percent': return `${grouped(n, 1)}%`;
    case 'score': return `${Math.round(n)} out of 100`;
    default: return null;
  }
}

// A field with no label of ours: booleans, numbers and text as they come.
function formatLoose(value) {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return positive(value) === null ? null : String(value);
  if (Array.isArray(value)) {
    const parts = value.map((item) => (typeof item === 'object' ? null : formatLoose(item))).filter(Boolean);
    return parts.length ? parts.join(', ').slice(0, MAX_TEXT) : null;
  }
  const text = cleanText(value);
  return text && text !== '0' ? sentenceCase(text) : null;
}

// "censusBlockGroup" → "Census block group".
function humanize(key) {
  const words = String(key)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[_\-.\s]+/g, ' ')
    .trim()
    .toLowerCase()
    .slice(0, 60);
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : '';
}

class Section {
  constructor(id, title) {
    this.id = id;
    this.title = title;
    this.rows = [];
    this.groups = new Map();
    this.note = null;
  }

  add(id, label, value, mono, group, tag = null) {
    if (!value || !label || this.rows.length >= MAX_ROWS) return false;
    if (this.rows.some((row) => row.label === label)) return false;
    if (group) {
      const shown = this.groups.get(group) || new Set();
      if (shown.has(value)) return false;
      shown.add(value);
      this.groups.set(group, shown);
    }
    // `tag` says where a row came from when it isn't the footer's source; the apps draw it under the value.
    this.rows.push(tag ? { id, label, value, mono, tag } : { id, label, value, mono });
    return true;
  }
}

function addFields(section, root, fields, used) {
  for (const [path, label, kind, group] of fields) {
    const raw = at(root, path);
    used.add(path);
    if (raw === undefined || raw === null) continue;
    section.add(path, label, format(kind, raw), MONO.has(kind), group);
  }
}

function leaves(node, path, depth, out) {
  for (const [key, value] of Object.entries(node)) {
    const next = [...path, key];
    if (isObject(value)) {
      if (depth < MAX_DEPTH) leaves(value, next, depth + 1, out);
    } else {
      out.push([next, value]);
    }
  }
  return out;
}

function propertyFrom(attomPayload) {
  if (!isObject(attomPayload)) return null;
  const first = attomPayload.full_response?.property?.[0];
  if (isObject(first)) return first;
  return isObject(attomPayload.property) ? attomPayload.property : null;
}

function recordSections(property) {
  const sections = new Map(SECTIONS.map(([id, title]) => [id, new Section(id, title)]));
  const used = new Set();

  // The address as the county has it, which can read differently from
  // the Home's ("4529 WINONA CT" for "4529 Winona Court").
  const address = cleanText(at(property, 'address.oneline'))
    || [at(property, 'address.line1'), at(property, 'address.line2')].map(cleanText).filter(Boolean).join(', ');
  sections.get('records').add('address.oneline', 'Address on record', address, false);
  const zip = format('code', at(property, 'address.postal1'));
  const plus4 = format('code', at(property, 'address.postal2'));
  if (zip && plus4) sections.get('records').add('address.zip4', 'ZIP+4', `${zip}-${plus4}`, true);

  for (const [id, fields] of Object.entries(FIELDS)) addFields(sections.get(id), property, fields, used);

  // Everything else ATTOM sent, under its own name.
  for (const [path, value] of leaves(property, [], 1, [])) {
    const lowered = path.map((key) => key.toLowerCase());
    const key = lowered.join('.');
    if (used.has(key) || HIDDEN.has(key) || HIDDEN_BLOCKS.has(lowered[0])) continue;
    // A block we have no section for gets its own, after ours.
    let id = BLOCK_SECTIONS[lowered[0]] || `block.${lowered[0]}`;
    let base = 1;
    if (path.length === 1) {
      id = 'records';
      base = 0;
    } else if (lowered[0] === 'building') {
      id = path.length > 2 ? { construction: 'construction', parking: 'parking' }[lowered[1]] || 'building' : 'building';
      base = path.length > 2 ? 2 : 1;
    }
    if (!sections.has(id)) sections.set(id, new Section(id, humanize(path[0])));
    const label = path.slice(base).map(humanize).filter(Boolean).join(' · ');
    sections.get(id).add(key, label, formatLoose(value), false);
  }

  return [...sections.values()];
}

function valueSection(avm) {
  const section = new Section('value', 'Value');
  if (!isObject(avm)) return section;
  const root = { avm };
  const [estimate, ...rest] = VALUE_FIELDS;
  addFields(section, root, [estimate], new Set());
  const low = positive(at(root, 'avm.amount.low'));
  const high = positive(at(root, 'avm.amount.high'));
  if (low && high && high >= low) section.add('avm.range', 'Estimate range', `${money(Math.round(low))} – ${money(Math.round(high))}`, true);
  addFields(section, root, rest.slice(0, 2), new Set());
  // Last month's change, when ATTOM measured one: "+$1,200 (+0.4%)".
  const change = Number(at(root, 'avm.calculations.monthlychgvalue'));
  const percent = Number(at(root, 'avm.calculations.monthlychgpct'));
  if (Number.isFinite(change) && change !== 0) {
    const sign = change > 0 ? '+' : '−';
    const share = Number.isFinite(percent) && percent !== 0 ? ` (${sign}${grouped(Math.abs(percent), 1)}%)` : '';
    section.add('avm.monthly', 'Change in the last month', `${sign}${money(Math.round(Math.abs(change)))}${share}`, true);
  }
  addFields(section, root, rest.slice(2), new Set());
  section.note = 'ATTOM’s automated estimate from public records and recent sales. It isn’t an appraisal.';
  return section;
}

/**
 * A verified owner's county record for Property details: the ATTOM
 * record kept for the Home and ATTOM's cached value estimate, as labeled
 * sections. Null when ATTOM told us nothing about this home.
 *
 * @param {object|null} attomPayload  The stored bundle ({ property, full_response, fetched_at })
 * @param {object|null} avm           /attomavm/detail property[0].avm, from the cache
 * @returns {{ sections: object[], footer: string|null, as_of: string|null }|null}
 */
function serializeCountyRecord(attomPayload, avm = null) {
  const property = propertyFrom(attomPayload);
  const sections = [...(property ? recordSections(property) : []), valueSection(avm)]
    .filter((section) => section.rows.length > 0)
    .map(({ id, title, rows, note }) => ({ id, title, rows, note }));
  if (!sections.length) return null;
  const asOf = property
    ? isoDate(at(property, 'vintage.lastmodified')) || isoDate(at(property, 'vintage.pubdate'))
      || isoDate(attomPayload.fetched_at)
    : null;
  let footer = null;
  if (property) footer = asOf ? `From county records via ATTOM · updated ${dateLabel(asOf)}` : 'From county records via ATTOM';
  return { sections, footer, as_of: asOf };
}

// ── A Home's own copy of its county record ──────────────────

// The county's figures a measured one stands in for: shown, they keep the measured one off the page.
const MEASURED_GIVES_WAY = { outline_sqft: ['ground_floor_sqft'], lot_sqft: ['lot_acres'], lot_acres: ['lot_sqft'] };

function factValue(kind, value) {
  if (kind === 'stories') {
    const n = positive(value);
    return n === null ? null : grouped(n, 1);
  }
  return format(kind, value);
}

/**
 * Adds the facts of these table groups that `keep` allows, in the table's order. `derived` names the rows the record
 * implies rather than states (scripts/property-index/lib/derive.cjs), each with what it came from, which shows under its
 * value; a county's 0 among them reads "None".
 */
function addFacts(section, facts, groups, keep = () => true, derived = null) {
  for (const [name, fact] of Object.entries(FACTS)) {
    if (!groups.includes(fact.section) || !fact.label || facts?.[name] === undefined || !keep(fact)) continue;
    const from = derived && typeof derived[name] === 'string' ? derived[name] : null;
    const none = from && facts[name] === 0 && fact.format === 'count';
    section.add(name, fact.label, none ? 'None' : factValue(fact.format, facts[name]), MONO.has(fact.format) && !none, undefined, from);
  }
}

// "County market value, 2026" and the years before it; "Property tax, 2026" and the years before it.
function addAssessment(section, facts) {
  const withYear = (label, year) => (year ? `${label}, ${year}` : label);
  section.add('market_value', withYear(FACTS.market_value.label, facts.value_year), format('money', facts.market_value), true);
  for (const [year, value] of facts.value_history || []) {
    section.add(`market_value_${year}`, `${FACTS.market_value.label}, ${year}`, format('money', value), true);
  }
  addFacts(section, facts, ['assessment'], (fact) => !['County market value', 'Value year', 'Property tax', 'Tax year'].includes(fact.label));
  section.add('tax_amount', withYear(FACTS.tax_amount.label, facts.tax_year), format('money', facts.tax_amount), true);
  for (const [year, value] of facts.tax_history || []) {
    section.add(`tax_amount_${year}`, `${FACTS.tax_amount.label}, ${year}`, format('money', value), true);
  }
}

// A home's recorded history may name this many lines (the release keeps no more: scripts/property-index/lib/sales.cjs).
const MOST_HISTORY_ROWS = 30;

/**
 * Recorded history (facts.js `recorded_history`, a confirmed owner's only, as all of Property details is): one row per line
 * of the county's sales table, newest first, in the county's words. A sale shows its price, for all the accounts its deed
 * covers where there are several; no other line has one. The document number goes under the value. Its rows are built here,
 * not through Section.add, since one home can have two sales or two quit claims.
 */
function historySection(history, many) {
  const section = new Section('history', RECORD_SECTIONS.find(([key]) => key === 'history')[1]);
  const lines = Array.isArray(history?.lines) ? history.lines.slice(0, MOST_HISTORY_ROWS) : [];
  let newestSale = true;
  lines.forEach((line, index) => {
    const date = dateLabel(line?.date);
    if (!date || (!line.sale && !cleanText(line.word))) return;
    const label = cleanText(line.word) || 'Sale';
    // The newest sale is the Last sale row's, whose price stays off screens when its deed covers more than this home.
    let price = line.sale && !(newestSale && many) ? format('money', line.price) : null;
    if (line.sale) newestSale = false;
    if (price && line.parcels > 1) price = `${price} for ${grouped(line.parcels)} parcels`;
    const document = format('code', line.document);
    section.rows.push({ id: `recorded_history_${index}`, label, value: price ? `${price} \u00b7 ${date}` : date, mono: false,
      ...(document ? { tag: `Document ${document}` } : {}) });
  });
  if (section.rows.length) {
    const since = /^\d{4}$/.test(String(history.since || '')) ? ` since ${history.since}, when its table begins` : '';
    section.note = `The county\u2019s lines for this home${since}. No names are kept.`;
  }
  return section;
}

// A home's permits may name this many (the release keeps no more: scripts/property-index/sources/wa-clark.cjs).
const MOST_PERMIT_ROWS = 30;

/**
 * Permits (facts.js `permits`, a confirmed owner's only): one row per permit, newest first, the system it dates or the
 * county's word for its kind, and the month it was issued; its number under the value. Never an applicant's words.
 */
function permitsSection(permits) {
  const section = new Section('permits', RECORD_SECTIONS.find(([key]) => key === 'permits')[1]);
  const lines = Array.isArray(permits?.lines) ? permits.lines.slice(0, MOST_PERMIT_ROWS) : [];
  lines.forEach((line, index) => {
    const date = dateLabel(line?.issued);
    const label = cleanText(line?.word);
    if (!date || !label) return;
    const [month, , year] = date.split(' ');
    const number = format('code', line.number);
    section.rows.push({ id: `permits_${index}`, label: sentenceCase(label), value: `${month} ${year}`, mono: false,
      ...(number ? { tag: `Permit ${number}` } : {}) });
  });
  if (section.rows.length) {
    const from = cleanText(permits.from);
    section.note = `${from ? `From ${from}.` : 'From the county\u2019s permit records.'} Other cities in the county list only their new buildings here.`;
  }
  return section;
}

function estimateSection(estimate) {
  const section = new Section('value', 'Value');
  for (const row of estimateRows(estimate)) section.add(row.id, row.label, row.value, true);
  section.note = estimateNote(estimate);
  return section;
}

const BUILDING_NOTES = {
  unit_needed: 'These are the building\u2019s facts. Add your unit to see your home\u2019s own details.',
  unit_not_recorded: 'These are the building\u2019s facts. The county doesn\u2019t keep a record for each apartment.',
  unit_not_found: 'These are the building\u2019s facts. We couldn\u2019t find your unit in the county\u2019s list.',
};
const AGREED_NOTE = 'More than one home is on record at this address. These are the details all of its records agree on; anything they differ on isn\u2019t shown.';

/**
 * A release past its date that still answers (`past_date`, propertyRecords/homeRecord.js dated): the first section says
 * how old the county's records are, plainly, ahead of any note it has. The footer keeps the source and its date.
 */
function withAge(sections, copy) {
  const date = copy.past_date ? dateLabel(copy.as_of) : null;
  if (!date || !sections.length) return sections;
  const age = `These county records are from ${date}, the newest we have. Some details may have changed since.`;
  const [first, ...rest] = sections;
  return [{ ...first, note: first.note ? `${age} ${first.note}` : age }, ...rest];
}

function recordFooter(copy) {
  const date = dateLabel(copy.as_of);
  const source = `From ${copy.publisher}\u2019s ${copy.dataset}`;
  const dated = copy.municipal_match ? 'assessed as of' : 'updated';
  const line = date ? `${source} \u00b7 ${dated} ${date}` : source;
  // A publisher whose terms ask for it: its notice goes wherever it's named as the source (homeRecord.js copyFromAnswer).
  return copy.notice ? `${line} \u00b7 ${copy.notice}` : line;
}

/**
 * A verified owner's county record for Property details, from the Home's copy
 * (services/propertyRecords/homeRecord.js). Null when it holds nothing to show.
 *
 * `estimate`: a Pantopus estimate, in a market it's on for (propertyRecords/valueEstimate.js).
 *
 * An address with several homes on record (`match: 'ambiguous'`, homeRecord.js agreedCopy) gets only what all of its
 * records agree on, in one section that says so: no values, lot, parcel or sale, and no estimate.
 *
 * @returns {{ sections: object[], footer: string|null, as_of: string|null }|null}
 */
function serializePropertyRecord(copy, estimate = null) {
  if (!copy || typeof copy !== 'object') return null;
  // Rows the record implies (scripts/property-index/lib/derive.cjs), present only while the county's derived_rows switch is
  // on (propertyRecords/router.js): shown here and nowhere else, so estimates and other screens read the county's own facts.
  // Only the facts derived for this home (or its building) carry a source: the county's own rows keep the footer's.
  const from = copy.derived?.from || {};
  const sourced = (held) => Object.fromEntries(Object.entries(held || {}).filter(([name]) => typeof from[name] === 'string'));
  const derivedFacts = sourced(copy.derived?.facts);
  const derivedBuilding = sourced(copy.derived?.building);
  let derived = copy.derived ? Object.fromEntries([...Object.keys(derivedBuilding), ...Object.keys(derivedFacts)].map((name) => [name, from[name]])) : null;
  let facts = { ...(copy.facts || {}), ...derivedFacts };
  const buildingFacts = copy.building || Object.keys(derivedBuilding).length ? { ...(copy.building || {}), ...derivedBuilding } : undefined;
  // Figures measured from public aerial data (scripts/property-index/lib/measure.cjs), present only while the county's
  // measured_rows switch is on: each only where neither the record nor a derived row has it, and never beside the figure it
  // stands in for (a building's footprint isn't shown where the county states its ground floor area). Each says what it
  // was measured from and when, under its value, as a derived row does.
  const measuredFrom = copy.measured?.from || {};
  const stated = (name) => facts[name] !== undefined || buildingFacts?.[name] !== undefined;
  const measured = Object.entries(copy.measured?.facts || {})
    .filter(([name]) => typeof measuredFrom[name] === 'string' && !stated(name) && !(MEASURED_GIVES_WAY[name] || []).some(stated));
  if (measured.length) {
    facts = { ...facts, ...Object.fromEntries(measured) };
    derived = { ...(derived || {}), ...Object.fromEntries(measured.map(([name]) => [name, measuredFrom[name]])) };
  }
  // A lot size the county's parcel map measured, not its recorded acreage, says so under its value while the county's
  // mapped_lots switch is on (router.js joinHeld): "Measured from Mecklenburg County's parcel map". Founder, Nov 15.
  const mapped = Object.entries(copy.mapped?.from || {})
    .filter(([name, words]) => typeof words === 'string' && (copy.facts?.[name] !== undefined || copy.building?.[name] !== undefined) && derived?.[name] === undefined);
  if (mapped.length) derived = { ...(derived || {}), ...Object.fromEntries(mapped) };
  const titled = (id) => new Section(id, RECORD_SECTIONS.find(([key]) => key === id)[1]);
  if (copy.match === 'ambiguous') {
    const building = titled('building');
    addFacts(building, Object.fromEntries(AGREED_FACTS.filter((name) => facts[name] !== undefined).map((name) => [name, facts[name]])), ['building']);
    if (!building.rows.length) return null;
    return { sections: withAge([{ id: building.id, title: building.title, rows: building.rows, note: AGREED_NOTE }], copy), footer: recordFooter(copy), as_of: copy.as_of || null };
  }
  const sections = [];
  const house = copy.match === 'exact' && copy.subject?.kind !== 'unit';

  if (copy.match === 'exact' && copy.subject?.kind === 'unit') {
    const unit = new Section('unit', 'Your unit');
    addFacts(unit, facts, ['building', 'utilities', 'parking', 'construction'], (fact) => fact.scope === 'unit', derived);
    const building = new Section('building', 'Building');
    addFacts(building, { ...buildingFacts, ...facts }, ['building', 'construction'], (fact) => fact.scope === 'building', derived);
    sections.push(unit, building);
  } else if (copy.match === 'building_only') {
    const building = new Section('building', 'Building');
    addFacts(building, facts, ['building', 'construction'], (fact) => fact.scope === 'building', derived);
    building.note = BUILDING_NOTES[copy.reason] || BUILDING_NOTES.unit_not_recorded;
    sections.push(building);
  } else if (house) {
    for (const id of ['building', 'construction', 'utilities', 'parking']) {
      const section = titled(id);
      addFacts(section, facts, [id], undefined, derived);
      sections.push(section);
    }
  }

  const lot = titled('lot');
  // A condo's account lists the complex's common land: never the unit's lot.
  const commonLand = copy.subject?.kind === 'unit' || copy.match === 'building_only';
  addFacts(lot, { ...buildingFacts, ...facts }, ['lot'], (fact) => !(commonLand && fact.label !== 'Zoning' && fact.scope === 'parcel'), derived);
  const records = titled('records');
  addFacts(records, { ...buildingFacts, ...facts }, ['records'], (fact) => copy.match !== 'building_only' || fact.scope === 'parcel', derived);
  // Pantopus's own ID for the home, where ATTOM's record showed its ID.
  if (copy.match === 'exact' && copy.subject?.id) records.add('pantopus_id', 'Pantopus ID', String(copy.subject.id), true);
  sections.push(lot, records);

  if (copy.match !== 'building_only') {
    const assessment = titled('assessment');
    addAssessment(assessment, facts);
    if (facts.value_source && assessment.rows.length) assessment.note = `Values from ${facts.value_source}`;
    const sale = titled('sale');
    // A deed's price for several homes isn't this home's (homeValueCard.js); its date still is.
    const many = coversMoreThanHome(facts);
    addFacts(sale, facts, ['sale'], (fact) => !(many && fact === FACTS.sale_price));
    if (many) sale.note = COVERS_MORE_NOTE;
    sections.push(assessment, sale);
    if (facts.recorded_history) sections.push(historySection(facts.recorded_history, many));
    if (facts.permits) sections.push(permitsSection(facts.permits));
  }
  if (estimate) sections.push(estimateSection(estimate));

  const shown = sections.filter((section) => section.rows.length > 0).map(({ id, title, rows, note }) => ({ id, title, rows, note }));
  if (!shown.length) return null;
  return { sections: withAge(shown, copy), footer: recordFooter(copy), as_of: copy.as_of || null };
}

const factIsMono = (kind) => MONO.has(kind);

// ── The national floor ──────────────────────────────────────

const ESTIMATE_TITLE = 'Estimate for similar homes nearby';
const ESTIMATE_NOTE = 'Modeled figures, not a record of this home. Anything you enter yourself replaces them.';
const roundTo = (value, step) => Math.round(value / step) * step;
const sizeOnRecord = (facts) => facts.living_sqft || facts.usable_sqft || facts.gross_sqft;
/** A record that doesn't say when the home was built or how big it is: the estimate stays beside it, so a thin county shows no less than no county. */
const isThin = (facts) => Boolean(facts) && !(facts.year_built && sizeOnRecord(facts));

/**
 * The estimate slot: one section with its own title, its own row ids and rounded
 * figures, so it can't be read as a record or fill a record's field. A home's own
 * entry replaces the matching row, a figure for a whole building isn't offered as a
 * home's, and a home in a building with a unit gets only the area's figures.
 *
 * @param {object|null} estimate  services/propertyRecords/estimates.js
 * @param {object} [home]         The Home's own columns
 * @param {object} [facts]        What the county's record says of the home, where there is one: its answers go first
 * @returns {{ sections: object[], footer: string, as_of: null, estimate: true }|null}
 */
function serializeEstimate(estimate, home = {}, facts = {}) {
  if (!estimate) return null;
  const rows = [];
  const add = (id, label, value) => { if (value) rows.push({ id: `estimate_${id}`, label, value, mono: false }); };
  const { structure, area } = estimate;
  const oneHome = structure && !home.address2 && structure.building_use !== 'Multifamily' && structure.structures_at_address === 1;
  if (oneHome) {
    if (structure.modeled_sqft >= 200 && home.sq_ft == null && !sizeOnRecord(facts)) add('size', 'Size', `About ${roundTo(structure.modeled_sqft, 100).toLocaleString('en-US')} sq ft`);
    if (structure.modeled_stories > 0 && !facts.stories) add('stories', 'Stories', `About ${grouped(Math.round(structure.modeled_stories), 0)}`);
  }
  if (area) {
    const where = area.scope === 'zip' ? 'in this ZIP code' : 'nearby';
    if (area.median_year_built && home.year_built == null && !facts.year_built) add('year', `Typical year built ${where}`, `Around ${area.median_year_built}`);
    if (area.median_rooms && !facts.rooms) add('rooms', `Typical rooms ${where}`, `About ${Math.round(area.median_rooms)}`);
    if (area.most_common_bedrooms != null && home.bedrooms == null && facts.bedrooms == null) {
      const count = area.most_common_bedrooms;
      add('bedrooms', `Most common ${where}`, `${count === 5 ? '5 or more' : count === 0 ? 'No separate' : count} ${count === 1 ? 'bedroom' : 'bedrooms'}`);
    }
  }
  if (!rows.length) return null;
  return {
    sections: [{ id: 'estimate', title: ESTIMATE_TITLE, rows, note: Object.keys(facts).length ? `Modeled figures from ${estimate.source}, not a record of this home. Anything you enter yourself replaces them.` : ESTIMATE_NOTE }],
    footer: `Estimates from ${estimate.source}, not a public record of this home`,
    as_of: null,
    estimate: true,
  };
}

module.exports = { serializeCountyRecord, serializePropertyRecord, serializeEstimate, isThin, factValue, factIsMono };
