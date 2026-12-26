'use strict';

/**
 * A house's county value beside similar houses on its street, from the same county release: the first check of the
 * Home Money Check. It answers one question an owner can't answer from their own record: does the county value this
 * home higher, per square foot, than the houses most like it?
 *
 *   similar   a house on the same street and in the same ZIP (or town), within 25% of this home's living area,
 *             15 years of its age and, where the record has lots, half its lot size, valued for the same year. The
 *             nearest ten by house number; fewer than five says nothing.
 *   value     the county's own market value where its record has one. An assessed value only where state law makes it
 *             market value or one fixed share of it (data/valuePractice.js): a capped or town-set assessment differs
 *             between neighbors because the law says so, which is no finding.
 *
 * Only counts and per-square-foot figures leave this file for a screen: the typical similar house, the range and how
 * many there were. Never a neighbor's address or value. A record taken down at someone's request, a restricted one and
 * a fact its county withholds are left out, as on every other screen.
 *
 * One exception, decided by the founder on November 10, 2026: the appeal packet's PDF (services/appealPacket.js), for
 * the home's confirmed owner who bought it, lists each similar house by parcel number, living area, year built and
 * county value (`{ list: true }`), because a review board asks for specific homes and these are the county's public
 * record. Never a street address or an owner's name, and never on a screen or in an API answer.
 *
 * In some states boards don't count these values at all, only what similar homes sold for (data/appealPrograms.js
 * `evidence`). For a packet there, `{ sales: true }` also reads the houses like this one that sold (`sold`):
 *
 *   sold      a house like this one, by the same size, age and lot, in the neighborhood the county values this home in,
 *             since a street rarely has three. Only a sale the county's file doesn't mark as other than market value, of that
 *             house alone (facts.js `sale_market`), within a year of the day this home's value is for: the ten closest to it.
 *             Fewer than three don't point anywhere.
 *
 * The same rule holds for them: the PDF lists each by parcel number, sale date, price, living area and year built, and a
 * screen gets how many there are and how far the county's value of this home is from their typical price, never a price.
 *
 * Off until the founder turns it on for a live county, in that environment's switch file (router.js, `similar_homes`):
 * one command, no release, and off again the same way. It answers null rather than wait or fail.
 */

const logger = require('../../utils/logger');
const config = require('../../config/propertyRecords');
const reader = require('./reader');
const router = require('./router');
const { addressSuppressed, parcelSuppressed } = require('./suppressions');
const { parse, sortKey, zip5, city: cityKey, stateCode } = require('./addressKey');
const { valueDateOf } = require('./valueModel');
const { ASSESSMENT_SHARE, ASSESSED_AT_FULL_VALUE } = require('../../data/valuePractice');
const { appealForState } = require('../../data/appealPrograms');

const MIN_HOMES = 5;
const MAX_HOMES = 10;
// Clark County's board gives the most weight to the sales closest to January 1, before or after it, and its Assessor's own
// values rest on the year before.
const MIN_SALES = 3;
const SALE_WITHIN_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;
const SIZE_WITHIN = 0.25;
const AGE_WITHIN_YEARS = 15;
// A county's value takes in the land, so a house on a lot twice the size isn't like this one.
const LOT_WITHIN = 0.5;
// The same band the county's own two figures are read with (exemptionCheckService.assessmentSignal).
const NEAR_PCT = 5;
// How long a screen waits. What was read stays in memory, so the next ask answers at once.
const SCREEN_WAIT_MS = 800;

const positive = (value) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);
const agrees = (a, b) => !a || !b || a === b;
const money = (n) => `$${Math.round(n).toLocaleString('en-US')}`;

function median(sorted) {
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Which of a record's values can be set beside a neighbor's, and which of its areas: null when neither can. */
function basisOf(facts, state) {
  const size = positive(facts.living_sqft) ? 'living_sqft' : positive(facts.usable_sqft) ? 'usable_sqft' : null;
  if (!size) return null;
  if (positive(facts.market_value)) return { value: 'market_value', size };
  if (positive(facts.assessed_value) && (ASSESSED_AT_FULL_VALUE.has(state) || ASSESSMENT_SHARE[state])) return { value: 'assessed_value', size };
  return null;
}

/** Whether a record is a house like this one, wherever it stands: its kind, its size, its lot and its age. */
function likeThis(own, basis) {
  const size = own.facts[basis.size];
  const lot = positive(own.facts.lot_sqft);
  return (record) => {
    if (record.id === own.id || record.kind !== 'property' || record.restricted) return false;
    const { facts } = record;
    if (!facts || !agrees(record.home_type, own.home_type)) return false;
    if (!positive(facts[basis.size]) || Math.abs(facts[basis.size] - size) > size * SIZE_WITHIN) return false;
    if (lot && (!positive(facts.lot_sqft) || Math.abs(facts.lot_sqft - lot) > lot * LOT_WITHIN)) return false;
    return Number.isInteger(facts.year_built) && Math.abs(facts.year_built - own.facts.year_built) <= AGE_WITHIN_YEARS;
  };
}

/** Whether a record on the street is a house like this one, valued for the same year. */
function similarTo(own, basis, query) {
  const like = likeThis(own, basis);
  return (record) => {
    const { address, facts } = record;
    if (!address || !like(record)) return false;
    if (!agrees(address.pre, query.pre) || !agrees(address.suffix, query.suffix) || !agrees(address.post, query.post)) return false;
    // The same street name in two towns of a county: ZIP decides, and the town where a source has no ZIP.
    if (address.zip ? address.zip !== query.zip : !address.city || address.city !== query.city) return false;
    return (facts.value_year || null) === (own.facts.value_year || null) && Boolean(positive(facts[basis.value]));
  };
}

/** A home's parcel number as the PDF lists it, or null. */
const parcelOf = (facts) => (typeof facts.parcel_number === 'string' && facts.parcel_number.trim() ? facts.parcel_number.trim() : null);

/**
 * @param {object} own      This home's record in the release
 * @param {object[]} street The release's records on its street
 * @param {object} query    The home's parsed address with its ZIP and town
 * @param {string} state
 * @param {object} [options]
 * @param {boolean} [options.list]  For the appeal packet's PDF only: also the houses themselves (see the note above)
 * @returns {object|null}
 */
function compare(own, street, query, state, { list = false } = {}) {
  if (own.kind !== 'property' || !own.facts || !Number.isInteger(own.facts.year_built)) return null;
  const basis = basisOf(own.facts, state);
  if (!basis) return null;
  const number = Number.parseInt(own.address?.number, 10);
  const distance = (record) => {
    const theirs = Number.parseInt(record.address.number, 10);
    return Number.isFinite(number) && Number.isFinite(theirs) ? Math.abs(theirs - number) : Infinity;
  };
  const homes = street.filter(similarTo(own, basis, query)).sort((a, b) => distance(a) - distance(b)).slice(0, MAX_HOMES);
  if (homes.length < MIN_HOMES) return null;
  const perSqft = homes.map(({ facts }) => facts[basis.value] / facts[basis.size]).sort((a, b) => a - b);
  const yours = own.facts[basis.value] / own.facts[basis.size];
  const typical = median(perSqft);
  const pct = Math.round(((yours - typical) / typical) * 100);
  let stance = 'near';
  if (pct > NEAR_PCT) stance = 'above';
  else if (pct < -NEAR_PCT) stance = 'below';
  return {
    state,
    basis: basis.value,
    value_year: own.facts.value_year || null,
    homes: homes.length,
    yours_per_sqft: Math.round(yours),
    typical_per_sqft: Math.round(typical),
    lots: Boolean(positive(own.facts.lot_sqft)),
    low_per_sqft: Math.round(perSqft[0]),
    high_per_sqft: Math.round(perSqft[perSqft.length - 1]),
    pct,
    stance,
    // The county's value of this home, and what the typical figure comes to for a home its size: this home's own numbers, no neighbor's.
    yours: Math.round(own.facts[basis.value]),
    at_typical: Math.round(typical * own.facts[basis.size]),
    ...(list ? {
      list: homes.map(({ facts }) => ({
        parcel_number: parcelOf(facts),
        size_sqft: Math.round(facts[basis.size]),
        year_built: facts.year_built,
        value: Math.round(facts[basis.value]),
        per_sqft: Math.round(facts[basis.value] / facts[basis.size]),
      })),
    } : {}),
  };
}

/**
 * What houses like this one sold for near the day its county value is for (see the note above).
 * @param {object} own      This home's record in the release
 * @param {object[]} sales  The release's market sales in its neighborhood, around that day
 * @param {object} basis    Which of its values and areas are compared (basisOf)
 * @param {string} valueDate  The day its value is for, YYYY-MM-DD
 * @param {object} [options]
 * @param {boolean} [options.list]  For the appeal packet's PDF only: also the sales themselves
 * @returns {object|null}  `points_lower`: whether enough of them say this home would sell for less than the county's value
 */
function sold(own, sales, basis, valueDate, { list = false } = {}) {
  const day = Date.parse(valueDate);
  const daysOff = ({ facts }) => Math.abs(Date.parse(facts.sale_date) - day) / DAY_MS;
  const homes = sales.filter(likeThis(own, basis))
    .filter((record) => positive(record.facts.sale_price) && daysOff(record) <= SALE_WITHIN_DAYS)
    .sort((a, b) => daysOff(a) - daysOff(b)).slice(0, MAX_HOMES);
  if (!homes.length) return null;
  const perSqft = homes.map(({ facts }) => facts.sale_price / facts[basis.size]).sort((a, b) => a - b);
  const value = own.facts[basis.value];
  const typical = median(perSqft);
  const pct = Math.round(((value / own.facts[basis.size] - typical) / typical) * 100);
  // This home's own sale near that day says more than any other: at the county's value or more, the rest don't argue with it.
  const ownPrice = own.facts.sale_market && daysOff(own) <= SALE_WITHIN_DAYS ? positive(own.facts.sale_price) : null;
  return {
    homes: homes.length,
    value_date: valueDate,
    typical_per_sqft: Math.round(typical),
    low_per_sqft: Math.round(perSqft[0]),
    high_per_sqft: Math.round(perSqft[perSqft.length - 1]),
    pct,
    // What the typical price comes to for a home its size. For the PDF: a screen gets no figure made from prices.
    at_typical: Math.round(typical * own.facts[basis.size]),
    points_lower: homes.length >= MIN_SALES && pct > NEAR_PCT && !(ownPrice >= value),
    // Why they don't, for the words: too few of them, or this home's own sale says otherwise.
    enough: homes.length >= MIN_SALES,
    own_sale_at_value: ownPrice >= value,
    ...(list ? {
      neighborhood: own.facts.neighborhood,
      list: homes.map(({ facts }) => ({
        parcel_number: parcelOf(facts),
        sale_date: facts.sale_date,
        price: Math.round(facts.sale_price),
        size_sqft: Math.round(facts[basis.size]),
        year_built: facts.year_built,
        per_sqft: Math.round(facts.sale_price / facts[basis.size]),
      })),
    } : {}),
  };
}

async function read(home, copy, options) {
  const fips = copy.jurisdiction;
  const state = stateCode(home.state);
  const parsed = parse(home.address, home.address2, { state, zip: home.zipcode });
  if (!parsed) return null;
  const stateFile = await reader.stateFile(state);
  const county = stateFile?.jurisdictions?.[fips];
  // Stops at the release's date even where the county's past_date switch keeps its facts on screen (router.js): a
  // comparison of county values, and the appeal packet built on it, is only as good as a roll we know is current.
  if (!county || county.status === 'withdrawn' || (county.stale_after && Date.now() > Date.parse(county.stale_after))) return null;
  const query = { ...parsed, zip: zip5(home.zipcode), city: cityKey(home.city) };
  const [street, suppressions] = await Promise.all([reader.recordsNear(fips, county.release, sortKey(parsed)), reader.suppressions(fips)]);
  // The home's own record as this release has it, so both sides of the comparison come from one roll.
  const own = street.find((record) => record.id === copy.subject?.id && record.kind === copy.subject?.kind);
  if (!own || own.restricted) return null;
  const withheld = router.withholding(fips);
  const showable = (records) => records
    .filter((record) => !addressSuppressed(suppressions, fips, record.address) && !parcelSuppressed(suppressions, fips, record.facts?.parcel_number))
    .map((record) => (withheld && record.facts ? { ...record, facts: Object.fromEntries(Object.entries(record.facts).filter(([name]) => !withheld.has(name))) } : record));
  const shown = showable(street);
  const mine = shown.find((record) => record.id === own.id);
  const found = mine ? compare(mine, shown, query, state, options) : null;
  if (!found) return null;
  // The day the county's value is for, which says when it could be questioned (data/appealPrograms.js filingDate).
  const valueDate = found.value_year ? valueDateOf(mine.facts, fips, county.as_of) : null;
  let sales = null;
  // Only from a release that says which sales were at market value (scripts/property-index/lib/release.cjs writeSales).
  if (options?.sales && county.market_sales && mine.facts.neighborhood && valueDate) {
    const near = await reader.recordsNear(fips, `${county.release}/sales`, `${mine.facts.neighborhood}\u0000${valueDate}`);
    sales = sold(mine, showable(near), basisOf(mine.facts, state), valueDate, options);
  }
  return { ...found, value_date: valueDate, ...(options?.sales ? { sales } : {}), publisher: county.publisher, as_of: county.as_of };
}

/**
 * The comparison for a Home's stored copy of its county record (homeRecord.js), or null: the county isn't switched on,
 * the copy isn't one house's own record, too few houses are like it, or the index can't be read in time.
 * @param {object} home  The Home's row: address, address2, city, state, zipcode
 * @param {object|null} copy  Its served copy
 * @param {object} [options]  For the appeal packet only (see the note at the top)
 * @param {boolean} [options.sales]   also `sales`, what houses like it sold for; null where none did
 * @param {boolean} [options.list]    also the houses and the sales themselves, for its PDF
 * @param {number} [options.waitMs]   how long its own page and PDF wait
 * @returns {Promise<object|null>}
 */
async function forHome(home, copy, options) {
  if (!config.enabled() || !home || !copy || copy.match !== 'exact' || copy.subject?.kind !== 'property') return null;
  if (!router.similarHomesFor(copy.jurisdiction)) return null;
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), options?.waitMs || SCREEN_WAIT_MS); });
  const answer = read(home, copy, options).catch((err) => {
    if (!(err instanceof reader.StorageUnavailable)) logger.warn('property_records.similar_homes_failed', { fips: copy.jurisdiction, error: err.name });
    return null;
  });
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}

const VALUE_WORDS = { market_value: 'market value', assessed_value: 'assessed value' };
const valueWords = (found) => `the county's ${found.value_year ? `${found.value_year} ` : ''}${VALUE_WORDS[found.basis]}`;

const standing = (found) => (found.stance === 'near' ? 'within 5% of' : `${Math.abs(found.pct)}% ${found.stance}`);

/** The value card's rows (services/homeValueCard.js): this home and the houses like it, per square foot. */
function rows(found) {
  return [
    { id: 'similar_homes_yours', label: 'This home, per square foot', value: money(found.yours_per_sqft) },
    { id: 'similar_homes_typical', label: `Typical of ${found.homes} similar homes on this street`, value: money(found.typical_per_sqft) },
    { id: 'similar_homes_range', label: 'Their range', value: `${money(found.low_per_sqft)} – ${money(found.high_per_sqft)}` },
  ];
}

/**
 * What was compared, and what it does and doesn't mean. Whether similar homes' values are a reason to ask for a review differs
 * by state, so for a home above them it says what the home's own state says (data/appealPrograms.js), or nothing.
 */
function note(found) {
  const evidence = found.stance === 'above' ? appealForState(found.state)?.evidence : null;
  return `By ${valueWords(found)} per square foot, this home is ${standing(found)} the typical similar home on its street. Similar homes are houses on the same street, within 25% of this home's living area${found.lots ? ', 50% of its lot size' : ''} and 15 years of its age, from ${found.publisher}'s records.${evidence ? ` ${evidence.note}` : ''} This is information, not tax advice.`;
}

const CHIP_TONES = { above: 'warning', near: 'neutral', below: 'success' };

/**
 * The money page's "Property tax check" card, in words the apps draw as they come (serializers/placeIntelligenceSerializer.js
 * `money_cards`): the answer as a chip and one line, then the value card's rows and note.
 */
function card(found) {
  return {
    id: 'property_tax_check',
    title: 'Property tax check',
    chip: { tone: CHIP_TONES[found.stance], text: found.stance === 'near' ? 'Within 5%' : `${Math.abs(found.pct)}% ${found.stance}` },
    lead: `The county values this home ${standing(found)} similar homes on its street, per square foot.`,
    rows: rows(found),
    notes: [note(found)],
  };
}

/** One true line for someone who hasn't verified the address yet: how it compares only when it is above, and never a dollar figure. */
function teaser(found) {
  if (found.stance === 'above') return `The county values this home ${found.pct}% above similar homes on its street, per square foot.`;
  return `We compared the county's value for this home with ${found.homes} similar homes on its street.`;
}

module.exports = { forHome, compare, sold, rows, note, card, teaser };
