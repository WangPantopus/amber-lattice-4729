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
 *   sold      a house like this one in the neighborhood the county values this home in, since a street rarely has three. Only a
 *             sale the county's file doesn't mark as other than market value, of that house alone (facts.js `sale_market`), within
 *             a year of the day this home's value is for. Like this one means more here than on the street: within 15% of its
 *             living area, half its lot size, 10 years of its age and one grade of its quality, in the same condition, with as
 *             many stories, a basement if it has one, finished if its own is, and within one bathroom (`closeTo`). The ten closest by all of that and by
 *             the date (`howFar`), never by price. Fewer than three don't point anywhere.
 *             A release from before December 2026 keeps only a sale's size, lot and age: then it is the ten nearest in time by
 *             those (`close: false`), for a screen only. No packet is made from them.
 *   strong    whether they are evidence enough to sell somebody a packet (`pointsLower`): stricter than pointing lower.
 *
 * A screen gets how many there are and how far the county's value of this home is from their typical price, never a price. The
 * packet's PDF has each sale on the lines of the board's own worksheet, with its street address (the founder's decision of
 * December 26, 2026), never an owner's name.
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
// A sale beside a home is evidence only as far as the houses are alike, and nobody adjusts these prices for what differs.
const SALE_SIZE_WITHIN = 0.15;
const SALE_AGE_WITHIN_YEARS = 10;
const SALE_GRADES_WITHIN = 1;
const SALE_BATHS_WITHIN = 1;
// A board's petition asks what the owner paid when they bought within this many years (Washington's REV 64 0075, item 8).
const OWN_SALE_YEARS = 5;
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

/** The county's value of this home by itself, with nothing beside it: its own numbers only. */
const ownFigures = (own, basis, state) => ({
  state,
  basis: basis.value,
  value_year: own.facts.value_year || null,
  yours_per_sqft: Math.round(own.facts[basis.value] / own.facts[basis.size]),
  lots: Boolean(positive(own.facts.lot_sqft)),
  yours: Math.round(own.facts[basis.value]),
});

/**
 * The same with no street to set it beside, for what houses like it sold for: a board that goes by sales doesn't ask how many
 * neighbors a home has. `homes: 0` and no `stance`, so nothing is said about its street.
 */
function withoutStreet(own, state) {
  const basis = own.kind === 'property' && own.facts ? basisOf(own.facts, state) : null;
  return basis ? { ...ownFigures(own, basis, state), homes: 0, pct: null, stance: null } : null;
}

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
    ...ownFigures(own, basis, state),
    homes: homes.length,
    typical_per_sqft: Math.round(typical),
    low_per_sqft: Math.round(perSqft[0]),
    high_per_sqft: Math.round(perSqft[perSqft.length - 1]),
    pct,
    stance,
    // What the typical figure comes to for a home its size: a number about this home, no neighbor's.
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

// The county's words for quality, lowest first; each has a MINUS and a PLUS a step to either side ("FAIR PLUS" is next to "AVERAGE MINUS").
const GRADES = ['LOW', 'FAIR', 'AVERAGE', 'GOOD', 'VERY GOOD', 'EXCELLENT'];
function gradeOf(word) {
  const [, name, side] = /^(.*?)(?: (MINUS|PLUS))?$/.exec(String(word || '').trim().toUpperCase());
  const at = GRADES.indexOf(name);
  return at < 0 ? null : at * 3 + (side === 'PLUS' ? 1 : side === 'MINUS' ? -1 : 0);
}

/** How many grades one house's quality is above (or below) another's; null where the words can't be set side by side. */
function gradesApart(one, other) {
  if (!one || !other) return null;
  if (one === other) return 0;
  const [a, b] = [gradeOf(one), gradeOf(other)];
  return a === null || b === null ? null : a - b;
}

const amount = (value) => positive(value) || 0;
const bathsOf = (facts) => positive(facts.bathrooms) || amount(facts.full_baths) + 0.75 * amount(facts.three_quarter_baths) + 0.5 * amount(facts.half_baths);
const finishedOf = (facts) => amount(facts.basement_finished_sqft);
const unfinishedOf = (facts) => Math.max(amount(facts.basement_sqft) - finishedOf(facts), 0);

/** Whether a sold house is like this one on every line that moves a price and the county's file has. One it can't say for isn't. */
function closeTo(own, basis) {
  const like = likeThis(own, basis);
  const mine = own.facts;
  return (record) => {
    if (!like(record)) return false;
    const theirs = record.facts;
    const grades = gradesApart(theirs.quality, mine.quality);
    return !mine.percent_complete && !theirs.percent_complete
      && Math.abs(theirs[basis.size] - mine[basis.size]) <= mine[basis.size] * SALE_SIZE_WITHIN
      && Math.abs(theirs.year_built - mine.year_built) <= SALE_AGE_WITHIN_YEARS
      && grades !== null && Math.abs(grades) <= SALE_GRADES_WITHIN
      && Boolean(mine.condition) && theirs.condition === mine.condition
      && (theirs.stories || null) === (mine.stories || null)
      && Boolean(positive(theirs.basement_sqft)) === Boolean(positive(mine.basement_sqft))
      && Boolean(finishedOf(theirs)) === Boolean(finishedOf(mine))
      && Math.abs(bathsOf(theirs) - bathsOf(mine)) <= SALE_BATHS_WITHIN;
  };
}

/**
 * How far a sold house is from this one, all told, to say which are closest: each part is about 1 where the difference is one an
 * owner would have to answer for. The price has no part in it.
 */
function howFar(own, record, basis, days) {
  const [mine, theirs] = [own.facts, record.facts];
  const size = mine[basis.size];
  const lot = positive(mine.lot_sqft);
  const year = (facts) => facts.effective_year_built || facts.year_built;
  const differs = (name) => (Boolean(mine[name]) === Boolean(theirs[name]) ? 0 : 0.5);
  return Math.abs(theirs[basis.size] - size) / (size * 0.1)
    + (lot ? Math.abs(theirs.lot_sqft - lot) / (lot * 0.25) : 0)
    + Math.abs(year(theirs) - year(mine)) / 7.5
    + Math.abs(gradesApart(theirs.quality, mine.quality))
    + Math.abs(bathsOf(theirs) - bathsOf(mine))
    + Math.abs(amount(theirs.bedrooms) - amount(mine.bedrooms)) / 2
    + (Math.abs(finishedOf(theirs) - finishedOf(mine)) + Math.abs(unfinishedOf(theirs) - unfinishedOf(mine)) / 2) / (size * 0.1)
    + Math.abs(amount(theirs.garage_sqft) - amount(mine.garage_sqft)) / 400
    + differs('other_structures') + differs('pool')
    + (mine.subdivision && mine.subdivision === theirs.subdivision ? 0 : 0.5)
    + days / SALE_WITHIN_DAYS;
}

// The lines of a board's worksheet, as the county's file has them, for the packet's PDF (services/appealPacket.js).
const WORKSHEET_FACTS = ['parcel_number', 'address_on_record', 'lot_sqft', 'lot_acres', 'zoning', 'year_built', 'quality', 'condition', 'style', 'stories',
  'basement_sqft', 'basement_finished_sqft', 'bedrooms', 'full_baths', 'three_quarter_baths', 'half_baths', 'garage', 'garage_sqft', 'carport_sqft',
  'other_structures', 'pool'];

function worksheetOf({ address, facts }, basis) {
  const at = address ? Object.fromEntries(['number', 'pre', 'name', 'suffix', 'post', 'unit'].map((part) => [part, address[part] || ''])) : null;
  return {
    ...Object.fromEntries(WORKSHEET_FACTS.filter((name) => facts[name] !== undefined && facts[name] !== null).map((name) => [name, facts[name]])),
    size_sqft: Math.round(facts[basis.size]),
    // Its address in the index's own parts, so a home taken down at someone's request can be left out of a packet printed again.
    at,
  };
}

/**
 * Whether these sales are evidence enough to sell a packet (the founder's rule of December 26, 2026: not enough evidence, no charge).
 * The three closest each sold for less than the county's value of this home, both as they stand and for a house its size; their middle
 * is more than 5% less both ways; at least two of them are of its grade or a better one, since a plainer house selling for less proves
 * nothing; and all the close sales together say the same.
 * Measured on Clark County's own file, on houses that sold in 2024, 2025 and 2026 with only other houses' sales to go by: see
 * docs/product/appeal-packet-evidence.md.
 */
function strongEvidence(prices, value, pct) {
  const three = prices.slice(0, MIN_SALES);
  if (three.length < MIN_SALES) return false;
  const under = (list) => median([...list].sort((a, b) => a - b)) < value * (1 - NEAR_PCT / 100);
  return three.every(({ price, scaled }) => price < value && scaled < value)
    && under(three.map(({ price }) => price)) && under(three.map(({ scaled }) => scaled))
    && three.filter(({ grades }) => grades >= 0).length >= 2
    && pct > NEAR_PCT;
}

/**
 * What houses like this one sold for near the day its county value is for (see the note above).
 * @param {object} own      This home's record in the release
 * @param {object[]} sales  The release's market sales in its neighborhood, around that day
 * @param {object} basis    Which of its values and areas are compared (basisOf)
 * @param {string} valueDate  The day its value is for, YYYY-MM-DD
 * @param {object} [options]
 * @param {boolean} [options.list]  For the appeal packet's PDF only: also the sales themselves
 * @returns {object|null}  `points_lower`: whether they are evidence enough that this home would sell for less than the county's value
 */
function sold(own, sales, basis, valueDate, { list = false } = {}) {
  const day = Date.parse(valueDate);
  const daysOff = ({ facts }) => Math.abs(Date.parse(facts.sale_date) - day) / DAY_MS;
  // Whether this release has a worksheet's lines for its sales (scripts/property-index/lib/release.cjs SALE_FACTS).
  const close = sales.some(({ facts }) => Boolean(facts.address_on_record));
  const far = close ? (record) => howFar(own, record, basis, daysOff(record)) : daysOff;
  const matched = sales.filter(close ? closeTo(own, basis) : likeThis(own, basis))
    .filter((record) => positive(record.facts.sale_price) && daysOff(record) <= SALE_WITHIN_DAYS);
  const homes = matched.sort((a, b) => far(a) - far(b)).slice(0, MAX_HOMES);
  if (!homes.length) return null;
  const size = own.facts[basis.size];
  const prices = homes.map(({ facts }) => ({
    price: facts.sale_price, scaled: (facts.sale_price / facts[basis.size]) * size, grades: gradesApart(facts.quality, own.facts.quality),
  }));
  const perSqft = homes.map(({ facts }) => facts.sale_price / facts[basis.size]).sort((a, b) => a - b);
  const value = own.facts[basis.value];
  const typical = median(perSqft);
  const pct = Math.round(((value / size - typical) / typical) * 100);
  // This home's own sale near that day says more than any other: at the county's value or more, the rest don't argue with it.
  const ownPrice = own.facts.sale_market && daysOff(own) <= SALE_WITHIN_DAYS ? positive(own.facts.sale_price) : null;
  const boughtLately = own.facts.sale_market && positive(own.facts.sale_price) && day - Date.parse(own.facts.sale_date) <= OWN_SALE_YEARS * 366 * DAY_MS;
  return {
    homes: homes.length,
    close,
    value_date: valueDate,
    typical_per_sqft: Math.round(typical),
    low_per_sqft: Math.round(perSqft[0]),
    high_per_sqft: Math.round(perSqft[perSqft.length - 1]),
    pct,
    points_lower: close && strongEvidence(prices, value, pct) && !(ownPrice >= value),
    // Why they don't, for the words: too few of them, or this home's own sale says otherwise.
    enough: homes.length >= MIN_SALES,
    own_sale_at_value: ownPrice >= value,
    ...(list ? {
      neighborhood: own.facts.neighborhood,
      matched: matched.length,
      own: {
        ...worksheetOf(own, basis),
        kind: own.home_type || null,
        land_value: positive(own.facts.market_land_value),
        building_value: positive(own.facts.market_building_value),
        ...(boughtLately ? { sale_date: own.facts.sale_date, price: Math.round(own.facts.sale_price) } : {}),
      },
      list: homes.map((record, index) => ({
        ...worksheetOf(record, basis),
        // The ones a packet rests on: they stay those three when a kept packet is printed again without one that was taken down.
        closest: index < MIN_SALES,
        sale_date: record.facts.sale_date,
        price: Math.round(record.facts.sale_price),
        per_sqft: Math.round(record.facts.sale_price / record.facts[basis.size]),
        // What its price per square foot comes to for a house this home's size.
        scaled: Math.round(prices[index].scaled),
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
  const found = mine ? compare(mine, shown, query, state, options) || (options?.sales ? withoutStreet(mine, state) : null) : null;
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
 * @param {boolean} [options.sales]   also `sales`, what houses like it sold for; null where none did. Then a home with too few like it
 *                                    on its street has an answer too, with `homes: 0` and no `stance`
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

module.exports = { forHome, compare, sold, gradesApart, rows, note, card, teaser, MIN_SALES };
