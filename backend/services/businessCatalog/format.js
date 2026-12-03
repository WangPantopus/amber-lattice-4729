'use strict';

/**
 * The national business catalog's search file (catalog.sqlite), shared by its build (scripts/business-catalog) and its
 * reader (./index.js): the schema version both must agree on, the folding of words for search, and the place a
 * point's map cell comes from.
 *
 * Tables (07-data-design.md section 7.2; the plan's section 3.C):
 *   places      one row per business: pantopus_id, the source ids, name, brand, category and its codes, street (null
 *               when home-like), city, state, zipcode, lat/lng (the ZIP's middle when home-like), geohash6, phone_e164,
 *               website, website_domain, socials_json, hours_json (AllThePlaces), store_url, open_status, confidence,
 *               source, source_date, is_home_like, and name_fold (the folded words of name, brand and category, for
 *               the nearby match)
 *   places_fts  FTS5 over folded name, city, brand and category, with 2-, 3- and 4-letter prefixes; contentless
 *               (rowid = places.rid), detail=column and columnsize=0 (no phrases, no bm25). The city column also
 *               holds the state as one word, 'us' and its code (stateWord), so a search within a state or a town is
 *               one word-index lookup.
 *   other_ids   every source id folded into a business beyond the three on its row
 *   aliases     Pantopus ids that were folded into another business, and the id they live on as
 *   meta        key/value: release, built_at, rows, scope, sources, schema
 * No emails, no owner names, no OpenStreetMap data.
 */

const SCHEMA_VERSION = 1;

/**
 * Folds text the way the search file was built (scripts/business-catalog/lib/fold.cjs is the same rule in SQL):
 * lowercase, accents off, apostrophes and dots dropped, "&" read as "and", anything else not a letter or digit a
 * space.
 */
function fold(text) {
  return String(text == null ? '' : text)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/&/g, ' and ')
    .replace(/['’.]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The word the search file's city column holds for a state: 'usor' for Oregon. */
const stateWord = (state) => `us${String(state || '').trim().toLowerCase()}`;

module.exports = { SCHEMA_VERSION, fold, stateWord };
