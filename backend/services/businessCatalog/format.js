'use strict';

/**
 * The national business catalog's search files (`catalog.sqlite` and optional sibling `registries.sqlite`), shared by
 * the build (scripts/business-catalog) and the reader (./index.js): the schema version both must agree on, the folding
 * of words for search, and the place a point's map cell comes from.
 *
 * When split into two files (Wave 2A), `catalog.sqlite` holds every row the map can show: those with a place listing
 * (`has_place_listing = 1`, including their tied registry metadata), and the storefronts known only from a public permit
 * (`has_place_listing = 0` with a `permit_key`). `registries.sqlite` holds every other registry-only business and
 * individual credential, using the exact same schema v2 tables so both files stay well under the 14 GB swap ceiling and
 * single-file builds remain 100% compatible.
 *
 * Tables (07-data-design.md section 7.2; the plan's section 3.C; Wave 1/2 schema v2):
 *   places            one row per business: pantopus_id, place source ids, name, brand, category and alternates,
 *                     street (null when home-like or individual), city, state, zipcode, lat/lng & geohash6 (null for
 *                     registry-only or individual rows; ZIP middle for home-like places), phone_e164, website,
 *                     website_domain, socials_json, hours_json, store_url, open_status, confidence, source,
 *                     source_date, is_home_like, has_place_listing, is_individual, phone_is_registry, name_fold,
 *                     category_group (the business map's group, ./groups.js; null for a row never on the map; files
 *                     from December 2026 on, still schema 2), address_status, permit_key (the address of a storefront
 *                     pinned from a public permit, propertyRecords/compactKey.js#permitKey; null for every other row)
 *   registry_meta     one row per business with an official registry record (NPPES, FMCSA, IRS EO-BMF, state SOS,
 *                     state trade licences): reg_source, reg_source_id, kind, status, since, licence,
 *                     identifiers_json, facts_json, reg_phone_e164 (server-only when distinct from place phone)
 *   business_numbers  WITHOUT ROWID lookup (num, rid) for exact NPI/USDOT/EIN/licence/UBI/entity-id search
 *   places_fts        FTS5 over folded name, city, brand and category (non-individual rows only; prefix='2')
 *   other_ids         extra source keys folded into a business beyond its primary place and registry ids
 *   aliases           Pantopus ids that were folded into another business, and the id they live on as
 *   cell_counts       the business map's count bubbles: (precision, cell, category_group, n, lat, lng) for live,
 *                     pinnable listings at geohash precisions 3 to 6 (files from December 2026 on; a reader that
 *                     doesn't know it reads the file as before)
 *   known_names       the names people know companies by, and the row of each one's headquarters: (name folded, company,
 *                     weight, rid), from backend/data/known-companies.ndjson (files from December 28, 2026 on)
 *   meta              key/value: release, built_at, rows, scope, sources, schema
 * No emails, no owner names, no OpenStreetMap data.
 */

const SCHEMA_VERSION = 2;
const MAX_SCHEMA_VERSION = 2;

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

module.exports = { SCHEMA_VERSION, MAX_SCHEMA_VERSION, fold, stateWord };
