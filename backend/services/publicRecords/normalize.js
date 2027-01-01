'use strict';

/**
 * The shared rules every registry reader uses to turn a source row into a PublicBusinessRecord row (contract §2):
 * dates, money, ZIP codes, the stored name fold and address hash, and the two privacy flags.
 *
 * is_home_like (a street never shown; plan rule 2, 07-data-design §8): any of
 *   - a PO box, private mailbox or commercial mail receiver (businessAddressService's own check);
 *   - a residence signal: the record is held in a person's own name, or the street names an apartment, lot or space;
 *   - a service-area trade (the source says the work happens at the customer's: every contractor licence, and a
 *     carrier or registration with no sign of a commercial premises, since most small ones are run from home);
 *   - a Pantopus home at the same address_hash (the loader checks that in the database).
 */

const { computeAddressHash } = require('../../utils/normalizeAddress');
const { foldName, normalizePhone } = require('../../utils/businessTieRule');
const { detectCMRA_POBox } = require('../../utils/poBoxDetect');

const clean = (value) => {
  const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  return text || null;
};

const MONTH_ABBREVIATIONS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * 'MM/DD/YYYY', 'YYYY-MM-DD…', 'YYYYMMDD', 'MMDDYYYY' (Florida), 'YYYY Mon DD …' (Oregon) → 'YYYY-MM-DD'; anything
 * else (blank, "Until Canceled") → null.
 */
function isoDate(value, { order = 'ymd' } = {}) {
  const text = clean(value);
  if (!text) return null;
  let year;
  let month;
  let day;
  let match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (match) [, month, day, year] = match;
  else if ((match = text.match(/^(\d{4})-(\d{2})-(\d{2})/))) [, year, month, day] = match;
  else if (order === 'mdy' && (match = text.match(/^(\d{2})(\d{2})(\d{4})$/))) [, month, day, year] = match;
  else if ((match = text.match(/^(\d{4})(\d{2})(\d{2})$/))) [, year, month, day] = match;
  else if ((match = text.match(/^(\d{4}) ([A-Za-z]{3}) (\d{1,2})\b/)) && MONTH_ABBREVIATIONS.includes(match[2].toLowerCase())) {
    [, year, , day] = match;
    month = String(MONTH_ABBREVIATIONS.indexOf(match[2].toLowerCase()) + 1);
  } else return null;
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (y < 1800 || y > 9000 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** 'YYYYMM' (the IRS ruling date) → 'YYYY-MM', else null. */
function isoMonth(value) {
  const match = String(value || '').trim().match(/^(\d{4})(\d{2})$/);
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 12 || Number(match[1]) < 1800) return null;
  return `${match[1]}-${match[2]}`;
}

/** Dollars as printed ('1,000,000', '$15000.00') → whole cents, or null. */
function cents(value) {
  const text = String(value == null ? '' : value).replace(/[$,\s]/g, '');
  if (!text || !/^-?\d+(\.\d+)?$/.test(text)) return null;
  const amount = Math.round(Number(text) * 100);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

const toInt = (value) => {
  const text = String(value == null ? '' : value).replace(/[,\s]/g, '');
  return /^\d+$/.test(text) ? Number(text) : null;
};

/** The first five digits of a US ZIP; anything else (a Canadian postal code) as printed. */
function zipcode(value) {
  const text = clean(value);
  if (!text) return null;
  const match = text.match(/^(\d{5})(?:[-\s]?\d{4})?$/) || text.match(/^(\d{5})/);
  return match ? match[1] : text.toUpperCase();
}

const state = (value) => {
  const text = clean(value);
  return text ? text.toUpperCase().slice(0, 2) : null;
};

/** The stored fold (tie rule's foldName); a name with no words keeps its lowercase self. */
function nameFolded(name) {
  const folded = foldName(name);
  return folded || String(name || '').trim().toLowerCase();
}

// A private mailbox written after a street ("1234 Main St Ste 106 Box 150"), which businessAddressService's check (a
// "PO Box", or "Box" first) doesn't catch: 13 nonprofit records on 2026-12-02.
const BOX_NUMBER = /\bbox\s*#?\s*\d+/i;

function isPoBox(address) {
  if (!address) return false;
  if (BOX_NUMBER.test(address)) return true;
  const verdict = detectCMRA_POBox({ address });
  return verdict.is_po_box || verdict.is_cmra;
}

const APARTMENT = /\b(?:apt|apartment|lot|spc|space|trlr|trailer)\b\.?\s*#?\s*[a-z0-9-]+/i;
const COMMERCIAL = /\b(?:ste|suite|fl|floor|bldg|building|unit|dept|office|plaza|center|centre|tower|mall)\b/i;

/** The street key Home rows are hashed by (businessAddressService.normalizeAndGeocode), or null for a PO box. */
function addressHash({ address, address2, city, state: st, zipcode: zip }) {
  if (!address || isPoBox(address) || !zip) return null;
  return computeAddressHash(String(address).trim(), String(address2 || '').trim(), String(city || '').trim(), String(st || '').trim().toUpperCase(), String(zip).trim(), 'US');
}

/**
 * The home-like rule above, short of the database check. `serviceArea`: the source's trade is done at the customer's.
 * `premises`: the kind normally has a public premises (a clinic, a childcare center, a bar), so only a PO box, an
 * apartment or a person's own name makes it home-like.
 */
function homeLike({ address, address2, isIndividual, kind, serviceArea = false }) {
  const line = [address, address2].filter(Boolean).join(' ');
  if (!line) return true;
  if (isPoBox(line) || isIndividual || APARTMENT.test(line)) return true;
  if (serviceArea || kind === 'contractor_licence') return true;
  if (kind === 'registration' || kind === 'carrier' || kind === 'nonprofit') return !COMMERCIAL.test(line);
  return false;
}

// Words a business's name has and a person's hardly ever does.
const BUSINESS_WORDS = /\b(llc|l\.l\.c|inc|corp|corporation|co\.|company|ltd|limited|lp|llp|pllc|pc|p\.c|pa|p\.a|assoc|association|foundation|trust|partners|partnership|group|enterprises|services|service|solutions|consulting|studio|studios|shop|store|market|mart|cafe|coffee|bakery|grill|bar|pub|tavern|kitchen|pizza|sushi|taco|bbq|deli|bistro|restaurant|diner|catering|salon|spa|barber|beauty|nails|dental|clinic|medical|health|care|therapy|chiro|pharmacy|auto|motors|automotive|garage|repair|towing|construction|builders|contracting|roofing|plumbing|electric|electrical|hvac|heating|cooling|landscap|lawn|tree|cleaning|janitorial|painting|flooring|moving|storage|transport|trucking|logistics|realty|properties|property|insurance|accounting|tax|law|legal|design|media|tech|systems|labs|supply|supplies|wholesale|imports|exports|farms|ranch|nursery|hotel|motel|inn|lodge|apartments|church|school|academy|center|centre|club|gym|fitness|yoga|pet|vet|veterinary|printing|graphics|photo|photography|floral|flowers|jewelry|watches|optical|vision|hearing|travel|tours|events|music|records|books|games|toys|sports|golf|bikes|marine|boats|aviation|energy|solar|oil|gas|water|waste|security|pest|pool|glass|lock|key|signs|apparel|clothing|shoes|furniture|hardware|lumber|metal|steel|concrete|paving|drilling|welding|machine|tool|craft|art|gallery|vintage|thrift|antiques|liquor|wine|brewery|distillery|dispensary|smoke|vape|wireless|mobile|phone|computer|software|web|digital|marketing|agency|ventures|holdings|capital|financial|credit|bank|investments|management|productions|entertainment|studios|incorporated|brothers|sons|family|express|direct|plus|pro|pros|depot|house|world|zone|hub|lab|works|spot|corner|place|stop|way|line|point|view|park|plaza|square|village|heights|valley|creek|lake|river|bay|harbor|coast|pacific|northwest|cascade|puget|sound|emerald|rainier|olympic|metro|city|national|american|united|global|premier|elite|prime|quality|precision|custom|modern|classic|golden|silver|blue|green|red|star|sun|moon|eagle|lion|tiger|wolf|bear|oak|pine|cedar|maple)\b/i;

/**
 * Does this read as a person's own name (two to four words, no business word, no digit; "Ann & Bo Lee" too)? A sole
 * proprietor listed under their own name is an individual: found by number or phone, never by name. It errs toward
 * yes, which hides only a registry-only row from name search; a storefront listing stays.
 */
function looksLikePersonName(name) {
  const text = clean(name);
  if (!text || /[\d/@#]/.test(text) || BUSINESS_WORDS.test(text)) return false;
  const parts = text.split(/\s*&\s*/).map((part) => part.replace(/,/g, ' ').split(/\s+/).filter(Boolean));
  const tokens = parts.flat();
  if (!tokens.every((t) => /^\p{L}[\p{L}'.-]{0,18}$/u.test(t))) return false;
  return parts.every((part) => part.length >= 1 && part.length <= 4) && parts.some((part) => part.length >= 2);
}

/** A street line with its second line, as one line. */
function streetLine(address, address2) {
  return clean([address, address2].map(clean).filter(Boolean).join(' '));
}

/** Person names for private_people: [{ name, role }], blanks and repeats dropped. */
function people(entries) {
  const seen = new Set();
  const out = [];
  for (const entry of entries) {
    const name = clean(entry && entry.name);
    if (!name) continue;
    const key = `${name.toLowerCase()}|${entry.role || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry.role ? { name, role: entry.role } : { name });
  }
  return out;
}

/** An object without its null, undefined and empty-array values (facts stay small and every key optional). */
function compact(object) {
  const out = {};
  for (const [key, value] of Object.entries(object)) {
    if (value === null || value === undefined || value === '') continue;
    if (Array.isArray(value) && !value.length) continue;
    out[key] = value;
  }
  return out;
}

module.exports = {
  clean,
  isoDate,
  isoMonth,
  cents,
  toInt,
  zipcode,
  state,
  nameFolded,
  normalizePhone,
  isPoBox,
  addressHash,
  homeLike,
  looksLikePersonName,
  streetLine,
  people,
  compact,
};
