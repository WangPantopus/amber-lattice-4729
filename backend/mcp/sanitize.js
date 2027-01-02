'use strict';

/**
 * Text a business wrote, made safe to hand to someone else's model (M-INV-5), and the last check on what leaves.
 *
 * Every name, description, label and note in a tool result goes through `text`: tags and entities become plain text
 * and control, zero-width and direction characters are dropped (catalogImport/normalize.htmlText), then it is cut to
 * its cap. It is still a business's words, never instructions: results say so with the data-boundary marker.
 */

const { htmlText } = require('../services/catalogImport/normalize');

const MAX_NAME = 120;
const MAX_DESCRIPTION = 300;

/** Plain text of at most `max` characters, or null. */
function text(value, max) {
  const plain = htmlText(value, max + 1);
  if (!plain) return null;
  return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain;
}

const name = (value) => text(value, MAX_NAME);
const description = (value) => text(value, MAX_DESCRIPTION);

/** A business's own website, only as a plain http(s) address. */
function website(value) {
  if (typeof value !== 'string' || value.length > 300) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(value.trim()) ? value.trim() : `https://${value.trim()}`);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !url.hostname.includes('.')) return null;
    return text(url.toString(), 200);
  } catch {
    return null;
  }
}

// Keys that must never be in a tool result, whatever a row read from the database carried (M-INV-2, M-INV-3). The contact a
// shop shows on its public page goes out only as business.publicContact writes it, under names of its own.
const NEVER = /^(stock_quantity|available|sms_alert_phone_e164|sms_alert_enabled|email|public_email|phone|public_phone|lat|lon|lng|latitude|longitude|display_location|coordinates|address2?|zipcode|stripe_.*|.*_token|token|external_id|business_user_id|user_id|owner_id)$/i;

/**
 * The last check before a result leaves: throws when any key, at any depth, is one that must never be public, so a
 * mistake in a tool fails closed instead of leaking. Results are built field by field, so this should never fire.
 */
function assertPublic(value, path = 'result') {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertPublic(entry, `${path}[${index}]`));
  } else if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      if (NEVER.test(key)) throw new Error(`mcp: private key in a tool result at ${path}.${key}`);
      assertPublic(inner, `${path}.${key}`);
    }
  }
  return value;
}

module.exports = { MAX_NAME, MAX_DESCRIPTION, text, name, description, website, assertPublic };
