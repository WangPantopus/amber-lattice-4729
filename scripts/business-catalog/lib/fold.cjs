'use strict';
// One way of folding text for search, used where the search file is built (DuckDB SQL) and where it is read (the
// catalog reader, backend/services/businessCatalog): lowercase, accents off, apostrophes and dots dropped ("Joe's" is
// "joes", "L.L.C." is "llc"), "&" read as "and", anything else that isn't a letter or digit a space.

/** DuckDB SQL folding the SQL expression `column`. */
function foldSql(column) {
  return `trim(regexp_replace(regexp_replace(replace(lower(strip_accents(coalesce(${column}, ''))), '&', ' and '), `
    + `'[''’.]', '', 'g'), '[^\\p{L}\\p{N}]+', ' ', 'g'))`;
}

module.exports = { foldSql };
