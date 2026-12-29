'use strict';

// "Is this you?" → the prefill (contract §5.2): every public fact about the chosen business, each with its source and
// date, ordered by the plan's provenance rule (an official record tied by number → the listing with the newest date →
// the business's own website → the AI draft of it). Nothing here is saved: the owner confirms or fixes each line.

const { tie, normalizePhone, namesAgree } = require('../../utils/businessTieRule');
const sources = require('./sources');
const { recordIdOf, catalogRefOf } = require('./link');
const { domainOf, displayPhone, isoDay, httpsUrl, categoryOfRecord, recordFromCatalog } = require('./proofs');
const { osmHoursNear, osmHoursFor } = require('./osmHours');
const { websiteOfCandidate } = require('./fromWebsite');

const CACHE_TTL_MS = 15 * 60 * 1000;
const CACHE_MAX = 500;
// The reader fetches for up to ~6 s and its Claude draft can take up to 12 s more; the apps call this in the
// background ("This is my business") and use it at "Confirm or fix".
const WEBSITE_DEADLINE_MS = 20000;
const cache = new Map();

function cached(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

function remember(key, value) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, { at: Date.now(), value });
}

const day = isoDay;
const yearOf = (value) => {
  const match = String(isoDay(value) || '').match(/^(\d{4})/);
  return match ? Number(match[1]) : null;
};

const LISTING_SOURCES = { overture: 'overture', foursquare: 'foursquare', alltheplaces: 'alltheplaces' };

// ─── Official lines from a record (before it is linked) ────────────────────

// The state that issued a record, from its source ('or_ccb' → Oregon): never the business's mailing address, which
// can be anywhere (an Oregon licence held by a contractor in Missouri).
const ISSUING_STATES = {
  wa: 'Washington', or: 'Oregon', ny: 'New York', co: 'Colorado', ct: 'Connecticut', fl: 'Florida', ca: 'California',
  pa: 'Pennsylvania', tx: 'Texas', de: 'Delaware', mo: 'Missouri', la: 'Louisiana', dc: 'District of Columbia',
  md: 'Maryland', ma: 'Massachusetts',
};
function issuingState(source) {
  return ISSUING_STATES[String(source || '').split('_')[0]] || null;
}

/** S1's trust-line builder for one record when it has one; otherwise the licence/nonprofit status in plain words. */
async function officialLines(record) {
  // No `today`: the records module takes the day in the record's own state, as YYYY-MM-DD (a Date never matched).
  const { ok, value } = await sources.call('records', 'trustLinesForRecord', [record, {}], null);
  // The records module's own lines for this record: the same words and states as the public page's (P1).
  const fromModule = Array.isArray(value) ? value : value?.trust_lines;
  if (ok && Array.isArray(fromModule)) {
    return fromModule.map((line) => ({ kind: line.kind, text: line.text, state: line.state,
      source_label: line.source_label || value?.trust_source || null, checked_on: line.checked_on || value?.trust_checked_on || null }));
  }
  const label = record.source_label || 'Public record';
  const checked = record.checked_on || day(record.fetched_at);
  const lines = [];
  const licence = record.facts?.licence;
  if (licence?.number || record.identifiers?.licence) {
    const status = String(licence?.status || record.status || '').toLowerCase();
    const since = yearOf(licence?.since || record.valid_from);
    lines.push({
      kind: 'licence',
      text: `${issuingState(record.source) ? `${issuingState(record.source)} ` : ''}contractor license ${licence?.number || record.identifiers.licence}`
        + `${status ? ` · ${status[0].toUpperCase()}${status.slice(1)}` : ''}${since ? ` since ${since}` : ''}`,
      state: status === 'active' ? 'good' : 'warn',
      source_label: label,
      checked_on: checked,
    });
  }
  if (record.kind === 'nonprofit' && record.facts?.nonprofit?.subsection) {
    lines.push({
      kind: 'nonprofit',
      text: record.facts.nonprofit.subsection === '03' ? 'Tax-exempt 501(c)(3) nonprofit' : 'Tax-exempt organization',
      state: 'good', source_label: label, checked_on: checked,
    });
  }
  return lines;
}

function entityTypeOf(record) {
  if (!record) return null;
  if (record.kind === 'nonprofit') return record.facts?.nonprofit?.subsection === '03' ? 'nonprofit_501c3' : null;
  if (record.kind === 'contractor_licence') return 'home_service';
  return null;
}

// ─── Fields ─────────────────────────────────────────────────────────────────

function recordFields(record) {
  const base = { source: record.source, source_label: record.source_label || 'Public record',
    checked_on: record.checked_on || day(record.fetched_at), official: true };
  const fields = [
    { key: 'name', value: record.name, ...base },
    { key: 'legal_name', value: record.name, ...base },
  ];
  if (!record.is_home_like && !record.is_individual && record.address) {
    fields.push({ key: 'address', value: { street: record.address, city: record.city || null, state: record.state || null,
      zipcode: record.zipcode || null }, ...base });
  }
  if (record.website_domain) fields.push({ key: 'website', value: `https://${record.website_domain}`, ...base });
  // The year the business was formed, from a state registration only (a licence's first year is not that).
  const founded = yearOf(record.facts?.registration?.formed);
  if (founded) fields.push({ key: 'founded_year', value: founded, ...base });
  const entity = entityTypeOf(record);
  if (entity) fields.push({ key: 'entity_type', value: entity, ...base });
  const category = categoryOfRecord(record);
  if (category && record.kind !== 'nonprofit') fields.push({ key: 'categories', value: [category], ...base });
  return fields;
}

function placeFields(place) {
  const base = { source: LISTING_SOURCES[place.source] || 'overture', source_label: place.source_label || 'Business listing',
    checked_on: day(place.source_date), official: false };
  const fields = [{ key: 'name', value: place.name, ...base }];
  if (!place.home_like && place.street) {
    fields.push({ key: 'address', value: { street: place.street, city: place.city || null, state: place.state || null,
      zipcode: place.zipcode || null }, ...base });
  }
  if (place.phone_e164) fields.push({ key: 'public_phone', value: displayPhone(place.phone_e164), ...base });
  if (httpsUrl(place.website)) fields.push({ key: 'website', value: httpsUrl(place.website), ...base });
  const socials = place.socials && Object.fromEntries(Object.entries(place.socials).filter(([, v]) => v));
  if (socials && Object.keys(socials).length) fields.push({ key: 'social_links', value: socials, ...base });
  const categories = Array.isArray(place.categories) && place.categories.length ? place.categories
    : place.category ? [place.category] : [];
  if (categories.length) fields.push({ key: 'categories', value: categories.slice(0, 5), ...base });
  return fields;
}

// ─── What the candidate ties to ────────────────────────────────────────────

/** The listings tied to a record (same phone or street and the names agree), newest first. */
async function listingsForRecord(record) {
  const calls = [];
  if (record.phone_e164) calls.push(sources.call('catalog', 'byPhone', [record.phone_e164, { limit: 5 }], []));
  if (record.website_domain) calls.push(sources.call('catalog', 'byDomain', [record.website_domain, { limit: 5 }], []));
  const found = (await Promise.all(calls)).flatMap((r) => r.value || []);
  const recordTie = { name: record.name, phone_e164: record.phone_e164, street: record.address, zipcode: record.zipcode };
  const seen = new Set();
  return found.filter((p) => {
    if (!p || p.has_place_listing === false || seen.has(p.pantopus_id)) return false;
    seen.add(p.pantopus_id);
    const byPhone = tie(recordTie, {
      name: p.name,
      phone_e164: p.phone_e164 || p.registry?.phone_e164 || null,
      street: p.street,
      zipcode: p.zipcode,
    });
    const byDomain = record.website_domain && p.website_domain === record.website_domain && namesAgree(record.name, p.name);
    return byPhone === 'tied' || byDomain;
  }).sort((a, b) => String(b.source_date || '').localeCompare(String(a.source_date || '')));
}

/** The records tied to a listing by its phone. */
async function recordsForPlace(place) {
  const phone = normalizePhone(place.phone_e164 || place.registry?.phone_e164);
  if (!phone) return [];
  const { value } = await sources.call('records', 'searchRecords', [{ phone, limit: 5 }], []);
  const ids = (value || []).map((c) => c.id).filter(Boolean);
  const full = await Promise.all(ids.map((id) => sources.call('records', 'getRecord', [id], null)));
  return full.map((r) => r.value).filter((r) => r && tie(
    { name: r.name, phone_e164: r.phone_e164, street: r.address, zipcode: r.zipcode },
    { name: place.name, phone_e164: phone, street: place.street, zipcode: place.zipcode },
  ) === 'tied');
}

// ─── The answer ─────────────────────────────────────────────────────────────

async function websitePart(url, userId, known, requestSignal) {
  if (!url) return { website: { url: null, fetched: false, reason: 'no_website' } };
  // Ends when the app hangs up, or at the deadline.
  const signal = requestSignal ? AbortSignal.any([requestSignal, AbortSignal.timeout(WEBSITE_DEADLINE_MS)])
    : AbortSignal.timeout(WEBSITE_DEADLINE_MS);
  const { ok, value } = await sources.call('enrichment', 'enrichFromWebsite', [{ url, userId, signal, ai: true, known }], null);
  if (!ok || !value) return { website: { url, fetched: false, reason: 'fetch_failed' } };
  return value;
}

/**
 * @param {{ candidate_id: string, website_url?: string }} body
 * @param {{ userId: string }} ctx
 */
async function enrichPreview(body, { userId, signal }) {
  const candidateId = String(body.candidate_id || '');
  // A business known only from the website its owner pasted (fromWebsite.js).
  const ownSite = websiteOfCandidate(candidateId);
  const websiteInput = ownSite || (body.website_url ? String(body.website_url).slice(0, 2048) : '');
  const key = `${userId}|${candidateId}|${websiteInput}`;
  const hit = cached(key);
  if (hit) return hit;

  let record = null;
  let place = null;
  let osmRef = null;
  if (ownSite) {
    // Nothing to look up: the site is all there is.
  } else if (candidateId.startsWith('rec:')) {
    const id = recordIdOf(candidateId);
    const { ok, value } = id ? await sources.call('records', 'getRecord', [id], null) : { ok: true, value: null };
    if (!ok) return { unavailable: true };
    record = value;
  } else {
    const ref = catalogRefOf(candidateId);
    if (ref?.pantopusId) {
      if (/^biz_sub_[a-z0-9]{1,32}$/.test(ref.pantopusId)) {
        // eslint-disable-next-line global-require
        const submissions = require('../businessMap/submissions');
        const sub = await submissions.getApprovedSubmission(ref.pantopusId);
        place = sub ? submissions.submissionToCatalogPlace(sub) : null;
      } else {
        const { ok, value } = await sources.call('catalog', 'byId', [ref.pantopusId], null);
        if (!ok) return { unavailable: true };
        place = value;
      }
      if (place) {
        try {
          const exclusions = require('../businessMap/exclusions');
          const ex = await exclusions.current();
          const ov = ex?.overrides?.get(place.pantopus_id);
          if (ov) place = exclusions.applyOverrideToPlace(place, ov);
        } catch {
          // Best-effort overlay: never block claim prefill if exclusions are unavailable.
        }
      }
    } else if (ref?.osmRef) {
      osmRef = ref.osmRef;
    }
  }
  if (!record && !place && !osmRef && !ownSite) return null;

  const [listings, records] = await Promise.all([
    record ? listingsForRecord(record) : Promise.resolve(place && place.has_place_listing !== false ? [place] : []),
    place ? recordsForPlace(place) : Promise.resolve(record ? [record] : []),
  ]);
  const officialRecord = records[0] || (place ? recordFromCatalog(place) : null);
  const listing = listings[0] || null;

  // Hours: the listing's (AllThePlaces), else a map place's opening_hours (the one chosen, or one by the listing).
  let suggestedHours = [];
  if (listing?.hours?.length) {
    suggestedHours = listing.hours.map((h) => ({ day_of_week: h.day_of_week, open_time: h.open_time,
      close_time: h.close_time, is_closed: false, source: listing.hours_source || 'alltheplaces',
      source_label: 'Business listing' }));
  }
  // A map place's opening hours (OSM), asked beside the website reader so its wait adds little. A map place chosen
  // without a website of its own waits for OSM first: OSM may name the website to read.
  let osm = null;
  // The venues index always (no network call: hours, wheelchair access, outdoor seating); OpenStreetMap itself only
  // while the hours are still missing.
  const needHours = !suggestedHours.length;
  const osmAsked = needHours && Boolean(osmRef || (listing && Number.isFinite(listing.lat)));
  const osmPromise = osmRef ? osmHoursFor(osmRef, { overpass: needHours })
    : listing && Number.isFinite(listing.lat) ? osmHoursNear(listing, { overpass: needHours }) : Promise.resolve(null);
  if (osmRef && !websiteInput) osm = await osmPromise;

  const websiteUrl = httpsUrl(websiteInput) || httpsUrl(listing?.website) || (officialRecord?.website_domain
    ? `https://${officialRecord.website_domain}` : null) || httpsUrl(osm?.website) || null;
  // What the website reader is told we already know (it reads the page either way; the AI draft fills only gaps).
  const sitePromise = websitePart(websiteUrl, userId, {
    phone_e164: listing?.phone_e164 || null,
    city: listing?.city || officialRecord?.city || null,
    has_hours: suggestedHours.length > 0,
    has_description: false,
  }, signal);
  const [site, osmAnswer] = await Promise.all([sitePromise, osm ? Promise.resolve(osm) : osmPromise]);
  osm = osm || osmAnswer;
  if (!suggestedHours.length && osm?.hours?.length) {
    suggestedHours = osm.hours.map((h) => ({ ...h, is_closed: false, source: 'osm', source_label: 'Map place' }));
  }
  // What mappers say about the place itself (apps that don't know these keys skip them).
  const osmBase = { source: 'osm', source_label: 'OpenStreetMap', checked_on: null, official: false };
  const osmFields = [
    ...(typeof osm?.wheelchair === 'boolean' ? [{ key: 'wheelchair_accessible', value: osm.wheelchair, ...osmBase }] : []),
    ...(typeof osm?.outdoor_seating === 'boolean' ? [{ key: 'outdoor_seating', value: osm.outdoor_seating, ...osmBase }] : []),
  ];
  if (!suggestedHours.length && Array.isArray(site.suggested_hours)) suggestedHours = site.suggested_hours;

  const websiteFields = (site.fields || [])
    .map((f) => (f.key === 'website' ? { ...f, value: httpsUrl(f.value) } : f))
    .filter((f) => f.key !== 'website' || f.value)
    .map((f) => ({ ...f, official: false }))
    .sort((a, b) => (a.source === 'website_ai_draft') - (b.source === 'website_ai_draft'));
  const fields = [
    ...(officialRecord ? recordFields(officialRecord) : []),
    ...listings.flatMap(placeFields),
    ...(osm?.name && !listing ? [{ key: 'name', value: osm.name, source: 'osm', source_label: 'Map place',
      checked_on: null, official: false }] : []),
    ...websiteFields,
    ...osmFields,
    ...(ownSite && site.website?.fetched ? [{ key: 'website', value: httpsUrl(site.website.final_url) || ownSite, source: 'website',
      source_label: 'Your website', checked_on: null, official: false }] : []),
  ];
  // The address a site gives for itself, when nothing else says where the business is.
  const siteAddress = ownSite ? websiteFields.find((f) => f.key === 'address')?.value || null : null;

  const homeLike = Boolean(officialRecord?.is_home_like || officialRecord?.is_individual || listing?.home_like);
  const street = homeLike ? null : (listing?.street || officialRecord?.address || siteAddress?.street || null);
  const answer = {
    candidate_id: candidateId,
    fields,
    official: officialRecord ? await officialLines(officialRecord) : [],
    suggested_hours: suggestedHours,
    suggested_catalog_items: (site.suggested_catalog_items || []).map((item) => ({
      ...item, source: item.source || 'website_ai_draft', source_label: item.source_label || 'Suggested from your website',
    })),
    suggested_categories: site.suggested_categories || [],
    suggested_entity_type: entityTypeOf(officialRecord) || site.suggested_entity_type || null,
    location: {
      street,
      city: listing?.city || officialRecord?.city || siteAddress?.city || null,
      state: listing?.state || officialRecord?.state || siteAddress?.state || null,
      zipcode: listing?.zipcode || officialRecord?.zipcode || siteAddress?.zipcode || null,
      lat: Number.isFinite(listing?.lat) ? listing.lat : (osm?.lat ?? null),
      lng: Number.isFinite(listing?.lng) ? listing.lng : (osm?.lng ?? null),
      home_like: homeLike,
      service_area_suggested: homeLike || officialRecord?.kind === 'contractor_licence',
    },
    website: { url: site.website?.final_url || site.website?.url || websiteUrl || null,
      fetched: Boolean(site.website?.fetched), reason: site.website?.reason ?? (websiteUrl ? null : 'no_website') },
  };
  if (!domainOf(answer.website.url)) answer.website.url = websiteUrl;
  // Not kept while OSM hasn't answered yet: its answer lands in its own cache, so the next ask has the hours.
  // Nor a pasted site that couldn't be opened: its owner tries again.
  if ((!osmAsked || osm) && !(ownSite && !answer.website.fetched)) remember(key, answer);
  return answer;
}

module.exports = { enrichPreview, recordFields, placeFields, officialLines, _cache: cache };
