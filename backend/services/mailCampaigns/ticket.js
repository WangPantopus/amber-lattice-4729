'use strict';

/**
 * What a resident's ticket says about the business behind an offer (Wave E), for the shelf row and the open offer:
 * where it is, how far from their home, whether it is open, its stars and what its verification is.
 *
 * Nothing here is new information about the business: every field is what its public page already shows anyone
 * (GET /api/businesses/public/:username). The place and hours come with the creative (creativeCache); the official
 * lines (a licence, a registration) are the page's trust lines (services/businessClaim/trust), shown under the same
 * switch as there.
 */

const logger = require('../../utils/logger');
const { openState } = require('../businessMap/hours');

const LINES_TTL_MS = 15 * 60 * 1000;
const LINES_MAX = 2000;
const linesCache = new Map(); // business id -> { until, lines }

function miles(a, b) {
  if (!a || !b) return null;
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(3958.8 * 2 * Math.asin(Math.sqrt(h)) * 10) / 10;
}

/**
 * The campaign's location for Directions: { location_id, label, address, city, state, zipcode, latitude, longitude,
 * approximate }, or null when the campaign has none (a customer note from a business without a published location).
 */
function placeOf(creative) {
  if (!creative?.place) return null;
  return {
    ...creative.place,
    latitude: creative.location?.lat ?? null,
    longitude: creative.location?.lng ?? null,
  };
}

/** Miles from the resident's home ({ lat, lng }) to the business; null when either point is unknown. */
function distanceOf(creative, homePoint) {
  return miles(homePoint || null, creative?.location || null);
}

/** { open_now, open_line } from the location's weekly hours ("Open · closes 6 PM"); null when it lists none. */
function hoursOf(creative, now = new Date()) {
  if (!creative?.hours?.length || !creative.location) return null;
  const state = openState(creative.hours, creative.location.lat, creative.location.lng, now);
  return state.open_line ? state : null;
}

// The ticket's short second half ("Verified business · State license on file"), from the first official line in good
// standing. A line that is bad news is the page's to explain, never the ticket's.
const DETAILS = [
  [/licen[cs]e/, 'State license on file'],
  [/^health_credential$/, 'Health credential on file'],
  [/^registration$/, 'State registration on file'],
  [/^nonprofit$/, 'IRS nonprofit on file'],
  [/^carrier$/, 'USDOT number on file'],
  [/^insurance$/, 'Insurance on file'],
  [/^bond$/, 'Bond on file'],
];

function detailOf(lines) {
  const good = lines.filter((line) => line.state === 'good' || line.state === 'warn');
  for (const [kind, words] of DETAILS) if (good.some((line) => kind.test(line.kind))) return words;
  return null;
}

async function trustLines(businessId, viewer) {
  const hit = linesCache.get(businessId);
  if (hit && hit.until > Date.now()) return hit.lines;
  // eslint-disable-next-line global-require
  const trust = await require('../businessClaim/trust').trustFor(businessId, viewer);
  // Null: the page's switch is off for this viewer, so nothing is kept for the next one.
  if (!trust) return [];
  const lines = (trust.trust_lines || []).map((line) => ({ kind: line.kind, text: line.text, state: line.state }));
  if (linesCache.size >= LINES_MAX) linesCache.delete(linesCache.keys().next().value);
  linesCache.set(businessId, { until: Date.now() + LINES_TTL_MS, lines });
  return lines;
}

/**
 * What the business's verification is: null for a business Pantopus has not verified, else
 * { status, label, detail, text, lines }. `lines` are the page's official lines (empty while that switch is off for
 * the viewer, or when no record is linked); `text` is the ticket's one line. Never throws.
 */
async function verificationOf(business, viewer) {
  if (!business?.verified) return null;
  let lines = [];
  try {
    // eslint-disable-next-line global-require
    if (await require('../featureFlagService').isFeatureEnabled('business_claim', viewer || null)) {
      lines = await trustLines(business.id, viewer || null);
    }
  } catch (err) {
    logger.warn('mailCampaigns.trust_lines_unreadable', { error: err.message });
  }
  const label = 'Verified business';
  const detail = detailOf(lines);
  return {
    status: business.verification_status || 'document_verified',
    label,
    detail,
    text: detail ? `${label} · ${detail}` : label,
    lines,
  };
}

/** Several businesses' verification at once (the shelf): Map<businessId, verification|null>. */
async function verificationsOf(businesses, viewer) {
  const unique = new Map((businesses || []).filter(Boolean).map((business) => [business.id, business]));
  const entries = await Promise.all([...unique.values()].map(async (business) => [business.id, await verificationOf(business, viewer)]));
  return new Map(entries);
}

module.exports = { miles, placeOf, distanceOf, hoursOf, verificationOf, verificationsOf };
