'use strict';

/**
 * Published businesses on Pantopus by what somebody typed: their name, what kind they are, what they sell or how they
 * describe themselves, wherever they are, best and nearest first (SQL find_businesses_by_text). Shared by the
 * suggestions (businessMap/suggest.js), business search (publicSearch.js), GET /businesses/discover and Pulse, which
 * read the words the same way the catalog's listings are found (businessMap/searchWords.js).
 *
 * A row has what the business shows to everybody: a business that keeps its address private comes without a street and
 * a point, and its distance is to the nearest 100 m.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { fold } = require('../businessCatalog/format');
const searchWords = require('../businessMap/searchWords');
const { searchText, lookFor } = require('../storefrontItems');

async function ask(params, { center, radiusMeters, limit, towns, categories, ratingMin, entityTypes }) {
  const { data, error } = await supabaseAdmin.rpc('find_businesses_by_text', {
    ...params,
    p_center_lat: center ? center.lat : null,
    p_center_lon: center ? center.lng : null,
    p_radius_meters: radiusMeters,
    p_limit: limit,
    p_towns: towns,
    p_categories: categories,
    p_rating_min: ratingMin,
    p_entity_types: entityTypes,
  });
  if (error) throw new Error(error.message);
  return data || [];
}

/** The businesses that hold every typed word, or a word that means the same. */
function holding(q, { typing, ...where }) {
  const terms = searchWords.readTerms(q, { typing });
  if (!terms.length) return [];
  return ask({
    // A longer word counts anywhere in a name ("crumb" finds GoldenCrumb).
    p_terms: terms.map(({ text, own, forms }) => ({ own, forms, inside: /^[a-z]{4,}$/.test(text) ? text : null })),
    p_text: q,
    p_items: lookFor(searchText(q)),
  }, where);
}

/** Is every typed word in the name, or one nobody uses that is a letter or two off from a word in it? */
function closeEnough(row, words, { typing }) {
  const name = ` ${fold([row.name, row.username].join(' '))} `;
  const about = ` ${fold([...(row.categories || []), row.primary_city, row.primary_state].filter(Boolean).join(' '))} `;
  const said = name.split(' ').filter(Boolean);
  // A word of four letters is too close to too many others, unless the rest of the name is right.
  const least = words.some((word) => word.length >= 4 && name.includes(` ${word}`)) ? 4 : 5;
  return words.every((word, i) => {
    if (name.includes(` ${word}`) || about.includes(` ${word}`)) return true;
    if (word.length < least || searchWords.isKnown(word)) return false;
    const most = word.length >= 9 ? 3 : word.length >= 6 ? 2 : 1;
    const half = typing && i === words.length - 1;
    return said.some((other) => (half && other.length > word.length ? [other.slice(0, word.length), other.slice(0, word.length + 1)] : [other])
      .some((beside) => beside[0] === word[0] && searchWords.editDistance(word, beside, most) <= most));
  });
}

/**
 * @param {object} args
 * @param {string} args.q
 * @param {{ lat: number, lng: number }|null} [args.center]  nearer ones come first
 * @param {number|null} [args.radiusMeters]  only those this near the center
 * @param {number} [args.limit]
 * @param {boolean} [args.typing]  the last word may be half typed
 * @param {boolean} [args.towns]  the words may be nothing but a town, state or ZIP: every business there, last
 * @param {string[]|null} [args.categories]  only businesses of one of these kinds, however either is spelled
 * @param {number|null} [args.ratingMin]
 * @param {string[]|null} [args.entityTypes]  only these types of business
 * @param {boolean} [args.loose=true]  with nothing found, read the words again: without "best" and "in", then as somebody
 *   may have mistyped them
 * @returns {Promise<object[]>} find_businesses_by_text's rows; `matched_by` is name, kind, item, about, town or typo
 * @throws when the businesses can't be read
 */
async function businessesByText({ q, center = null, radiusMeters = null, limit = 40, typing = false, towns = false,
  categories = null, ratingMin = null, entityTypes = null, loose = true }) {
  const text = String(q || '').trim().slice(0, 100);
  if (text.length < 2) return [];
  const where = { center, radiusMeters, limit, towns, categories, ratingMin, entityTypes };
  const found = await holding(text, { typing, ...where });
  if (found.length || !loose) return found;
  const plain = searchWords.withoutFiller(text);
  if (plain) {
    const again = await holding(plain, { typing, ...where });
    if (again.length) return again;
  }
  const words = searchWords.readQuery(plain || text).split(' ').filter(Boolean);
  if (!words.some((word) => word.length >= 4 && !searchWords.isKnown(word))) return [];
  const close = (await ask({ p_words: words, p_text: text }, where)).filter((row) => closeEnough(row, words, { typing }));
  if (close.length) return close;
  // A mistyped kind of business ("barbeqeu").
  const meant = searchWords.closestKnown(plain || text);
  return meant ? holding(meant, { typing: false, ...where }) : [];
}

module.exports = { businessesByText };
