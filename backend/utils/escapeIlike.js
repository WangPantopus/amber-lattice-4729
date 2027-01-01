/**
 * Escape special characters for PostgREST ILIKE patterns.
 * Prevents filter injection via commas, dots, parens in user input.
 *
 * Apply it to the user's text only, before adding the surrounding `%`
 * wildcards and before the text enters an `.or(...)` / `.ilike` filter.
 * Inside `.or(...)`, also wrap the finished pattern in quoteFilterValue
 * (or use ilikeContains), since a logic filter ends a value at a comma or
 * a closing parenthesis whatever precedes it.
 */
function escapeIlike(str) {
  // Escape PostgREST special chars: backslash, percent, underscore
  // Also escape commas and dots which are PostgREST filter syntax
  // PostgREST reads every `*` in a like pattern as `%` and has no escape for it, so a `*` becomes `_` (any one
  // character): it still matches itself, and never stands for a run of text.
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/%/g, '\\%')
    .replace(/_/g, '\\_')
    .replace(/,/g, '\\,')
    .replace(/\./g, '\\.')
    .replace(/\*/g, '_');
}

/**
 * A value for a PostgREST logic filter (`.or(...)`, `and(...)`, `not.or(...)`): in double quotes, with `\` and `"`
 * escaped, so commas, dots, parentheses and quotes in it stay part of the value.
 */
function quoteFilterValue(value) {
  return `"${String(value).replace(/[\\"]/g, '\\$&')}"`;
}

/**
 * The quoted `%text%` pattern for an `ilike` inside `.or(...)`: `text` anywhere in the column, as typed. An apostrophe
 * matches any apostrophe (iPhones type ’, keyboards '), and an accented letter also its plain one.
 */
function ilikeContains(text) {
  const loose = escapeIlike(String(text).normalize('NFC')).replace(/['‘’ʼ`´]/g, '_')
    .replace(/[^\x00-\x7F]/g, (letter) => (/\p{M}/u.test(letter.normalize('NFD')) ? '_' : letter));
  return quoteFilterValue(`%${loose}%`);
}

module.exports = { escapeIlike, quoteFilterValue, ilikeContains };
