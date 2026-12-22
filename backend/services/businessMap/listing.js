'use strict';

// One catalog listing's card (CONTRACT.md §6): the public fields of its row (with any accepted admin override applied),
// hours from the listing or from the map's venues index (OpenStreetMap, joined at read time as Find's prefill does),
// and official lines only when the catalog tied the listing to the official record and only the good ones (a listing
// nobody has claimed can't answer a bad one yet). Never a registry's phone, an owner's name or an email; a home-like
// listing never has a street or a point.
//
// L1 cache (cache.js): caches the base card, resolved OSM hours, official_lines and claimedBy for 15 minutes
// (evicted immediately via LISTEN/NOTIFY on override/claim/report), while recomputing `open_now` and `open_line`
// dynamically on every request so open status is always exact to the minute.

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const metrics = require('../../utils/metrics');
const tracing = require('../../utils/tracing');
const catalog = require('../businessCatalog');
const sources = require('../businessClaim/sources');
const { recordFromCatalog } = require('../businessClaim/proofs');
const { osmHoursNear, rememberVenuePoint } = require('../businessClaim/osmHours');
const exclusions = require('./exclusions');
const osmFallback = require('./osmFallback');
const submissions = require('./submissions');
const cache = require('./cache');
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
 * A live catalog row or read-time OSM storefront fallback the business map may show (CONTRACT.md §4), or null:
 * a place listing of a live business or a storefront pinned from a public permit, not an individual, not closed, not a
 * kind that is never on the map, not hidden by an accepted report or by a home at its address. `near`: the point the app
 * has a storefront at, for finding it again after a restart.
 */
async function showableRow(id, near = null) {
  const osmParsed = osmFallback.parseOsmListingId(id);
  if (osmParsed) {
    const osm = await osmFallback.getOsmListing(osmParsed.canonicalId, near);
    if (!osm) return null;
    const ex = await exclusions.current();
    if (ex.suppressed.has(osm.id)) return null;
    return { osm, row: { pantopus_id: osm.id }, group: osm.group, ex };
  }
  if (submissions.isSubmissionId(id)) {
    const ex = await exclusions.current();
    if (ex.suppressed.has(id)) return null;
    const sub = ex.submissions?.get(id) || await submissions.getApprovedSubmission(id);
    if (!sub) return null;
    return { submission: sub, row: submissions.submissionToRow(sub), group: sub.category_group || 'other', ex };
  }
  const found = catalog.rawById(id);
  if (!found) return null;
  const { handle, row, group } = found;
  if (!catalog.onMap(handle, row)) return null;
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
      // The label already says "Registration".
      value: line.kind === 'registration' ? line.text.replace(/ registration ·/, ' ·') : line.text,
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

function buildEtag(release, id, overrideUpdatedAt, claimedBusinessId) {
  const ovStamp = overrideUpdatedAt ? String(Date.parse(overrideUpdatedAt) || overrideUpdatedAt) : '0';
  const claimTag = claimedBusinessId ? String(claimedBusinessId).slice(0, 8) : '0';
  return `W/"${release || 'none'}-${id}-${ovStamp}-${claimTag}"`;
}

function materializeCard(entry) {
  const open = entry.hours
    ? openState(entry.hours, entry.openLat, entry.openLng)
    : { open_now: null, open_line: null };
  return {
    card: {
      listing: {
        ...entry.baseListing,
        open_now: open.open_now,
        open_line: open.open_line,
      },
      attribution: ATTRIBUTION,
    },
    etag: entry.etag,
  };
}

/** @returns {Promise<{ card: { listing, attribution }, etag: string } | null>} null: answer 404. `near`: showableRow's */
async function listingCardWithMeta(id, near = null) {
  const started = performance.now();
  const span = tracing.startChildSpan('business_map.card');
  try {
    const found = await showableRow(id, near);
    if (!found) {
      metrics.observeBusinessMap('card', 'card', 'ok', (performance.now() - started) / 1000);
      tracing.endSpan(span, false);
      return null;
    }
    if (found.osm) {
      const osm = found.osm;
      const { ex } = found;
      const liveId = osm.id;
      const ov = ex.overrides?.get(liveId) || null;
      const overrideUpdatedAt = ov?.updated_at || null;
      const claimedBusinessId = ex.claimed.get(liveId) || null;
      const key = cache.cardKey('osm', liveId);

      const hit = cache.cards.get(key);
      if (hit && hit.overrideUpdatedAt === overrideUpdatedAt && hit.claimedBusinessId === claimedBusinessId) {
        const result = materializeCard(hit);
        metrics.observeBusinessMap('card', 'card', 'ok', (performance.now() - started) / 1000);
        tracing.endSpan(span, false);
        return result;
      }

      const flightKey = `${key}:${overrideUpdatedAt || '0'}:${claimedBusinessId || '0'}`;
      const entry = await cache.flights.card.run(flightKey, async () => {
        const { claimedBy, addressPrivate } = await claimedByOf(ex, liveId);
        const servesArea = ov?.serves_area === true || addressPrivate;
        const effectiveLat = ov?.lat != null ? ov.lat : osm.lat;
        const effectiveLng = ov?.lng != null ? ov.lng : osm.lng;
        rememberVenuePoint(osm.osmRef, effectiveLat, effectiveLng);
        const baseListing = {
          id: liveId,
          name: ov?.name || osm.name,
          brand: null,
          group: osm.group,
          category: osm.category,
          street: servesArea ? null : (ov?.street ?? osm.street),
          city: ov?.city ?? osm.city,
          state: ov?.state ?? osm.state,
          zipcode: ov?.zipcode ?? osm.zipcode,
          lat: servesArea ? null : effectiveLat,
          lng: servesArea ? null : effectiveLng,
          serves_area: servesArea,
          phone_e164: ov?.phone_e164 ?? null,
          website: ov?.website ?? null,
          socials: {},
          hours: osm.hours,
          hours_source: osm.hours_source,
          official_lines: [],
          source_label: 'OpenStreetMap',
          source_date: overrideUpdatedAt ? String(overrideUpdatedAt).slice(0, 10) : null,
          claim_candidate_id: ex.claimed.has(liveId) ? null : osm.claimCandidateId,
          claimed_by: claimedBy,
        };
        const built = {
          baseListing,
          hours: osm.hours,
          openLat: effectiveLat,
          openLng: effectiveLng,
          overrideUpdatedAt,
          claimedBusinessId,
          etag: buildEtag('osm', liveId, overrideUpdatedAt, claimedBusinessId),
        };
        cache.cards.set(key, built);
        return built;
      }, { onCoalesced: () => cache.cards.noteCoalesced() });

      const result = materializeCard(entry);
      metrics.observeBusinessMap('card', 'card', 'ok', (performance.now() - started) / 1000);
      tracing.endSpan(span, false);
      return result;
    }

    if (found.submission) {
      const sub = found.submission;
      const { ex } = found;
      const liveId = sub.pantopus_id;
      const ov = ex.overrides?.get(liveId) || null;
      const overrideUpdatedAt = ov?.updated_at || sub.reviewed_at || sub.created_at || null;
      const claimedBusinessId = ex.claimed.get(liveId) || null;
      const key = cache.cardKey('sub', liveId);

      const hit = cache.cards.get(key);
      if (hit && hit.overrideUpdatedAt === overrideUpdatedAt && hit.claimedBusinessId === claimedBusinessId) {
        const result = materializeCard(hit);
        metrics.observeBusinessMap('card', 'card', 'ok', (performance.now() - started) / 1000);
        tracing.endSpan(span, false);
        return result;
      }

      const flightKey = `${key}:${overrideUpdatedAt || '0'}:${claimedBusinessId || '0'}`;
      const entry = await cache.flights.card.run(flightKey, async () => {
        const place = submissions.submissionToCatalogPlace(sub);
        const effective = exclusions.applyOverrideToPlace(place, ov);
        const { claimedBy, addressPrivate } = await claimedByOf(ex, liveId);
        const servesArea = Boolean(effective.home_like) || addressPrivate;
        const baseListing = {
          id: liveId,
          name: effective.name,
          brand: null,
          group: sub.category_group || 'other',
          category: effective.category,
          street: servesArea ? null : effective.street,
          city: effective.city,
          state: effective.state,
          zipcode: effective.zipcode,
          lat: servesArea ? null : effective.lat,
          lng: servesArea ? null : effective.lng,
          serves_area: servesArea,
          phone_e164: effective.phone_e164,
          website: effective.website,
          socials: {},
          hours: null,
          hours_source: null,
          official_lines: [],
          source_label: submissions.SOURCE_LABEL,
          source_date: effective.source_date,
          claim_candidate_id: ex.claimed.has(liveId) ? null : `cat:${liveId}`,
          claimed_by: claimedBy,
        };
        const built = {
          baseListing,
          hours: null,
          openLat: effective.lat,
          openLng: effective.lng,
          overrideUpdatedAt,
          claimedBusinessId,
          etag: buildEtag('sub', liveId, overrideUpdatedAt, claimedBusinessId),
        };
        cache.cards.set(key, built);
        return built;
      }, { onCoalesced: () => cache.cards.noteCoalesced() });

      const result = materializeCard(entry);
      metrics.observeBusinessMap('card', 'card', 'ok', (performance.now() - started) / 1000);
      tracing.endSpan(span, false);
      return result;
    }

    const { handle, place, group, ex } = found;
    const liveId = place.pantopus_id;
    const release = handle.release || 'none';
    const ov = ex.overrides?.get(liveId) || null;
    const overrideUpdatedAt = ov?.updated_at || null;
    const claimedBusinessId = ex.claimed.get(liveId) || null;
    const key = cache.cardKey(release, liveId);

    const hit = cache.cards.get(key);
    if (hit && hit.overrideUpdatedAt === overrideUpdatedAt && hit.claimedBusinessId === claimedBusinessId) {
      const result = materializeCard(hit);
      metrics.observeBusinessMap('card', 'card', 'ok', (performance.now() - started) / 1000);
      tracing.endSpan(span, false);
      return result;
    }

    const flightKey = `${key}:${overrideUpdatedAt || '0'}:${claimedBusinessId || '0'}`;
    const entry = await cache.flights.card.run(flightKey, async () => {
      const effective = exclusions.applyOverrideToPlace(place, ov);
      const { claimedBy, addressPrivate } = await claimedByOf(ex, liveId);
      const servesArea = Boolean(effective.home_like) || addressPrivate;
      const [{ hours, source }, lines] = await Promise.all([
        hoursOf(effective, servesArea),
        officialLines(effective),
      ]);
      const baseListing = {
        id: liveId,
        name: effective.name,
        brand: effective.brand,
        group,
        category: effective.category,
        street: servesArea ? null : effective.street,
        city: effective.city,
        state: effective.state,
        zipcode: effective.zipcode,
        lat: servesArea ? null : effective.lat,
        lng: servesArea ? null : effective.lng,
        serves_area: servesArea,
        phone_e164: effective.phone_e164,
        website: effective.website,
        socials: effective.socials || {},
        hours,
        hours_source: source,
        official_lines: lines,
        source_label: effective.source_label || 'Business listing',
        source_date: effective.source_date,
        // A listing somebody has claimed is nobody else's to claim.
        claim_candidate_id: ex.claimed.has(liveId) ? null : `cat:${liveId}`,
        claimed_by: claimedBy,
      };
      const built = {
        baseListing,
        hours,
        openLat: effective.lat,
        openLng: effective.lng,
        overrideUpdatedAt,
        claimedBusinessId,
        etag: buildEtag(release, liveId, overrideUpdatedAt, claimedBusinessId),
      };
      cache.cards.set(key, built);
      return built;
    }, { onCoalesced: () => cache.cards.noteCoalesced() });

    const result = materializeCard(entry);
    metrics.observeBusinessMap('card', 'card', 'ok', (performance.now() - started) / 1000);
    tracing.endSpan(span, false);
    return result;
  } catch (err) {
    metrics.observeBusinessMap('card', 'card', 'error', (performance.now() - started) / 1000);
    tracing.endSpan(span, true);
    throw err;
  }
}

/** @returns {Promise<{ listing, attribution } | null>} null: answer 404 */
async function listingCard(id) {
  const result = await listingCardWithMeta(id);
  return result ? result.card : null;
}

module.exports = { listingCard, listingCardWithMeta, showableRow };
