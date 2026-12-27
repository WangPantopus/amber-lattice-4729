'use strict';

/**
 * The `prefill` value of a checkout link (Wave 1 contract addendum, C2): which things and how many, and nothing else.
 *
 *   base64url, no padding, of the JSON array [{ "id": "<item uuid>", "qty": 2, "mods": ["<option id>", …] }, …]
 *
 * It carries no price, no name, no note and nothing about a person. The storefront that opens it checks every entry
 * against the business's live catalog and the server prices the bag again, so it is not signed: there is nothing in
 * it worth forging.
 */

const MAX_PREFILL_CHARS = 1200;
const MAX_ENTRIES = 20;

/** Lines ({ itemId, quantity, optionIds }) → the `prefill` value, or null when it would be longer than a link may carry. */
function encodePrefill(lines) {
  const entries = lines.slice(0, MAX_ENTRIES).map((line) => ({
    id: String(line.itemId).toLowerCase(),
    qty: line.quantity,
    ...(line.optionIds.length ? { mods: line.optionIds.map(String) } : {}),
  }));
  const value = Buffer.from(JSON.stringify(entries), 'utf8').toString('base64url');
  return lines.length <= MAX_ENTRIES && value.length <= MAX_PREFILL_CHARS ? value : null;
}

/** The value back as entries, or null for anything that is not one (for checks; the apps have their own readers). */
function decodePrefill(value) {
  if (typeof value !== 'string' || !value || value.length > MAX_PREFILL_CHARS || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const entries = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    return Array.isArray(entries) && entries.length >= 1 && entries.length <= MAX_ENTRIES ? entries : null;
  } catch {
    return null;
  }
}

module.exports = { MAX_PREFILL_CHARS, MAX_ENTRIES, encodePrefill, decodePrefill };
