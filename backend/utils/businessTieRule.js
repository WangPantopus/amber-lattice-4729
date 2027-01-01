'use strict';

/**
 * Are two business records the same business? The tie rule of fast business onboarding (plan Layer D), measured on
 * Clark County in docs/product/business-graph/07-data-design.md section 3:
 *
 *  - tied  : the names read as the same AND (the same phone OR the same street address and ZIP). Right 53 times in
 *            53 in the hand check. A name that says it is inside another place ("Labcorp at Walgreens") is that place
 *            only with the same phone.
 *  - offer : only the phone agrees, or only the exact name agrees in the same town. Shown to the owner as
 *            "Is this also you?" and never published on its own (one owner's phone can serve two businesses).
 *  - none  : anything else. A fuzzy name alone never ties: across a county it was wrong 19 times in 20.
 *
 * "The names read as the same" is sameBusinessName (utils/businessNameMatch.js) or the shortened-word rule for state
 * files, which shorten long names to fit 30 letters ("CERTIFIED ENVIRNMTL CNSLTG LLC" for "Certified Environmental
 * Consulting"). Used by the record search, the catalog build and the merged "Find your business" list alike, so the
 * three never disagree.
 */

const { sameBusinessName, nameWords } = require('./businessNameMatch');
const { expandAbbreviations } = require('./normalizeAddress');

/** The name as stored for search (PublicBusinessRecord.name_folded): its telling words, lowercase, one space apart. */
function foldName(name) {
  return nameWords(name).join(' ');
}

/** Does `short` read as a shortening of `word`? The same word, a beginning of it, or its letters in order. */
function shortens(short, word) {
  if (short === word) return true;
  if (short.length > word.length || short[0] !== word[0]) return false;
  // A word of one or two letters ties only to itself: "co", "a", "jd".
  if (short.length < 3) return false;
  if (word.startsWith(short)) return true;
  // Letters in order with some dropped ("envirnmtl" in "environmental", "cnsltg" in "consulting"); numbers must
  // match whole.
  if (/\d/.test(short) || /\d/.test(word)) return false;
  let at = 0;
  for (const letter of word) {
    if (letter === short[at]) at += 1;
    if (at === short.length) return true;
  }
  return false;
}

/**
 * Is every word of the state's shortened name a shortening of its own word in the listing's name? Each listing word
 * is used once; the listing may have more words. A name with fewer than two telling words never ties this way (one
 * short word shortens too much).
 */
function shortenedNameMatch(stateName, listingName) {
  const shortWords = nameWords(stateName);
  const longWords = nameWords(listingName);
  if (shortWords.length < 2 || longWords.length < shortWords.length) return false;
  const used = new Set();
  const place = (index) => {
    if (index === shortWords.length) return true;
    for (let j = 0; j < longWords.length; j += 1) {
      if (used.has(j) || !shortens(shortWords[index], longWords[j])) continue;
      used.add(j);
      if (place(index + 1)) return true;
      used.delete(j);
    }
    return false;
  };
  return place(0);
}

/** Do two names read as the same business, either way round? */
function namesAgree(a, b) {
  if (!a || !b) return false;
  return sameBusinessName(a, b) || shortenedNameMatch(a, b) || shortenedNameMatch(b, a);
}

// "Labcorp at Walgreens", "AFC Sushi @ Fred Meyer", "Toss'd (in U.S. Bank Centre)": the shop, then the place it is in.
const INSIDE = /^(.+?)(?:\s+(?:at|inside)\s+|\s*@\s*|\s*\((?:at|in|inside)\s+)/i;
const SMALL_WORDS = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'in', 'of', 'on', 'to', 'with']);

/** Does one of two names say it is a shop inside the place the other names? In 2026, with two phones, it was one of its own 56 times in 60. */
function insideOther(a, b) {
  const shopIn = (name, place) => {
    const shop = nameWords((INSIDE.exec(name || '') || [])[1]).filter((word) => !SMALL_WORDS.has(word));
    const words = new Set(nameWords(place));
    return shop.length > 0 && !shop.some((word) => words.has(word));
  };
  return shopIn(a, b) || shopIn(b, a);
}

/** A US phone typed any common way, as E.164 (+1XXXXXXXXXX), or null. Same rule as the phone check's. */
function normalizePhone(input) {
  const digits = String(input || '').replace(/\D/g, '');
  const national = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(national)) return null;
  return `+1${national}`;
}

const UNIT = /\b(?:suite|ste|unit|apt|apartment|bldg|building|floor|fl|rm|room|#)\b.*$|#.*$/;

/**
 * A key for "the same street address": house number, the street's words with "St"/"Street" and "NE"/"Northeast"
 * folded alike, and the five-digit ZIP; no suite or unit. Null without a house number or a ZIP (a PO box has none).
 */
function normalizeStreet(street, zipcode) {
  const zip = (String(zipcode || '').match(/\d{5}/) || [])[0];
  if (!zip) return null;
  let line = String(street || '').toLowerCase().normalize('NFKD').replace(/\p{M}+/gu, '');
  if (/\b(?:p\.?\s*o\.?\s*box|post office box)\b/.test(line)) return null;
  line = line.replace(/[.,]/g, ' ').replace(UNIT, ' ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const house = line.match(/^(\d+[a-z]?)\s+(.+)$/);
  if (!house) return null;
  const words = expandAbbreviations(house[2]).replace(/\s+/g, ' ').trim();
  return words ? `${house[1]} ${words}|${zip}` : null;
}

const sameTown = (a, b) => {
  const zipA = (String(a.zipcode || '').match(/\d{5}/) || [])[0];
  const zipB = (String(b.zipcode || '').match(/\d{5}/) || [])[0];
  if (zipA && zipB) return zipA === zipB;
  const cityA = String(a.city || '').trim().toLowerCase();
  const stateA = String(a.state || '').trim().toUpperCase();
  return Boolean(cityA) && cityA === String(b.city || '').trim().toLowerCase()
    && Boolean(stateA) && stateA === String(b.state || '').trim().toUpperCase();
};

/**
 * @param {{ name: string, phone_e164?: string, phone?: string, street?: string, address?: string,
 *           city?: string, state?: string, zipcode?: string }} a
 * @param {typeof a} b
 * @returns {'tied'|'offer'|'none'}
 */
function tie(a, b) {
  if (!a || !b) return 'none';
  const phoneA = normalizePhone(a.phone_e164 || a.phone);
  const samePhone = Boolean(phoneA) && phoneA === normalizePhone(b.phone_e164 || b.phone);
  const streetA = normalizeStreet(a.street ?? a.address, a.zipcode);
  const sameStreet = Boolean(streetA) && streetA === normalizeStreet(b.street ?? b.address, b.zipcode);
  if ((samePhone || (sameStreet && !insideOther(a.name, b.name))) && namesAgree(a.name, b.name)) return 'tied';
  if (samePhone) return 'offer';
  const folded = foldName(a.name);
  if (folded && folded === foldName(b.name) && sameTown(a, b)) return 'offer';
  return 'none';
}

module.exports = { tie, namesAgree, insideOther, shortenedNameMatch, foldName, normalizePhone, normalizeStreet };
