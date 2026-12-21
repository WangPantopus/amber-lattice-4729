'use strict';

// One catalog listing's card (CONTRACT.md §6): the public fields of its row, hours from the listing or from the map's
// venues index (OpenStreetMap, joined at read time as Find's prefill does), and official lines only when the catalog
// tied the listing to the official record and only the good ones (a listing nobody has claimed can't answer a bad
// one yet). Never a registry's phone, an owner's name or an email; a home-like listing never has a street or a point.

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const metrics = require('../../utils/metrics');
const tracing = require('../../utils/tracing');
const catalog = require('../businessCatalog');
const sources = require('../businessClaim/sources');
const { recordFromCatalog } = require('../businessClaim/proofs');
const { osmHoursNear } = require('../businessClaim/osmHours');
const exclusions = require('./exclusions');
const { openState } = require('./hours');
const { ATTRIBUTION } = require('./map');
const { PUBLIC_LOCATION_COLUMNS, toPublicBusinessLocation } = require('../businessAddressService');

const LINE_LABELS = {
  licence: 'Licence',
  bond: 'Bond',
  insurance: 'Insurance',
  nonprofit: 'Nonprofit',
  health_credential: 'Health credential',
  childcare_licence: 'Childcare licence',
  liquor_licence: 'Liquor licence',
  carrier: 'Carrier',
  registration: 'Registration',
  inspection: 'Food inspection',
  food_inspection: 'Food inspection',
};

// How long the card waits for the venues index's hours.
const OSM_WAIT_MS = 600;

/**
 * A live catalog row the business map may show (CONTRACT.md §4), or null: a place listing of a live business, not an
 * individual, not closed, not a kind that is never on the map, not hidden by an accepted report.
 */
async function showableRow(id) {
  const found = catalog.rawById(id);
  if (!found) return null;
  const { handle, row, group } = found;
  if (handle.schema >= 2 && (row.has_place_listing !== 1 || row.is_individual === 1)) return null;
  if (row.open_status === 'closed' || !group) return null;
  const ex = await exclusions.current();
  if (ex.suppressed.has(row.pantopus_id)) return null;
  return { ...found, ex };
}

async function officialLines(place) {
  const record = recordFromCatalog(place);
  if (!record) return [];
  const { value } = await sources.call('records', 'trustLinesForRecord', [record, {}], null);
  return (value?.trust_lines || [])
    .filter((line) => line.state === 'good')
    // An inspection shows only a plain pass: a bare score or a "conditional" result is a doubt, and in doubt, no line.
    .filter((line) => line.kind !== 'inspection'
      || (/\b(pass(ed)?|satisfactory|approved|compliant|in compliance)\b/i.test(line.text)
        && !/(unsatisfactory|conditional|fail|closed|re-?inspect)/i.test(line.text)))
    .map((line) => ({
      label: LINE_LABELS[line.kind] || 'Official record',
      value: line.text,
      source_label: line.source_label || value.trust_source || null,
      checked_on: line.checked_on || value.trust_checked_on || null,
    }));
}

async function hoursOf(place, servesArea) {
  if (Array.isArray(place.hours) && place.hours.length) return { hours: place.hours, source: 'alltheplaces' };
  if (servesArea || !Number.isFinite(place.lat) || !Number.isFinite(place.lng)) return { hours: null, source: null };
  let timer;
  const osm = await Promise.race([
    osmHoursNear({ name: place.name, lat: place.lat, lng: place.lng }, { overpass: false }),
    new Promise((resolve) => { timer = setTimeout(() => resolve(null), OSM_WAIT_MS); }),
  ]).finally(() => clearTimeout(timer));
  return osm?.hours?.length ? { hours: osm.hours, source: 'openstreetmap' } : { hours: null, source: null };
}

/**
 * The business that claimed a listing: { claimedBy, addressPrivate }. One whose page isn't public is never named, and a
 * home-based business that keeps its address private keeps it here too. What can't be read counts as private.
 */
async function claimedByOf(ex, pantopusId) {
  const businessUserId = ex.claimed.get(pantopusId);
  if (!businessUserId) return { claimedBy: null, addressPrivate: false };
  const [user, profile, locations] = await Promise.all([
    supabaseAdmin.from('User').select('id, username').eq('id', businessUserId).maybeSingle(),
    supabaseAdmin.from('BusinessProfile').select('is_published').eq('business_user_id', businessUserId).maybeSingle(),
    supabaseAdmin.from('BusinessLocation').select(PUBLIC_LOCATION_COLUMNS).eq('business_user_id', businessUserId).eq('is_active', true),
  ]);
  const error = user.error || profile.error || locations.error;
  if (error) logger.warn('business_map.claimed_by_failed', { error: error.message });
  return {
    claimedBy: !error && profile.data?.is_published ? { business_user_id: businessUserId, username: user.data?.username || null } : null,
    addressPrivate: Boolean(error) || (locations.data || []).some((l) => toPublicBusinessLocation(l).is_home_based === true),
  };
}

/** @returns {Promise<{ listing, attribution } | null>} null: answer 404 */
async function listingCard(id) {
  const started = performance.now();
  const span = tracing.startChildSpan('business_map.card');
  try {
    const found = await showableRow(id);
    if (!found) {
      metrics.observeBusinessMap('card', 'card', 'ok', (performance.now() - started) / 1000);
      tracing.endSpan(span, false);
      return null;
    }
    const { place, group, ex } = found;
    const { claimedBy, addressPrivate } = await claimedByOf(ex, place.pantopus_id);
    const servesArea = Boolean(place.home_like) || addressPrivate;
    const [{ hours, source }, lines] = await Promise.all([
      hoursOf(place, servesArea),
      officialLines(place),
    ]);
    const open = hours ? openState(hours, place.lat, place.lng) : { open_now: null, open_line: null };
    const card = {
      listing: {
        id: place.pantopus_id,
        name: place.name,
        brand: place.brand,
        group,
        category: place.category,
        street: servesArea ? null : place.street,
        city: place.city,
        state: place.state,
        zipcode: place.zipcode,
        lat: servesArea ? null : place.lat,
        lng: servesArea ? null : place.lng,
        serves_area: servesArea,
        phone_e164: place.phone_e164,
        website: place.website,
        socials: place.socials || {},
        hours,
        hours_source: source,
        open_now: open.open_now,
        open_line: open.open_line,
        official_lines: lines,
        source_label: place.source_label || 'Business listing',
        source_date: place.source_date,
        // A listing somebody has claimed is nobody else's to claim.
        claim_candidate_id: ex.claimed.has(place.pantopus_id) ? null : `cat:${place.pantopus_id}`,
        claimed_by: claimedBy,
      },
      attribution: ATTRIBUTION,
    };
    metrics.observeBusinessMap('card', 'card', 'ok', (performance.now() - started) / 1000);
    tracing.endSpan(span, false);
    return card;
  } catch (err) {
    metrics.observeBusinessMap('card', 'card', 'error', (performance.now() - started) / 1000);
    tracing.endSpan(span, true);
    throw err;
  }
}

module.exports = { listingCard, showableRow };
