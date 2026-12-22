'use strict';

/**
 * Asks a listing's own website where the business is (docs/product/business-catalog-v2/04-build-plan-and-step-specs.md
 * Step 7b).
 *
 * The monthly build flags a listing whose street isn't on record, whose pin it had to move, or that comes from a list
 * last updated in 2025 (`places.flag_reason`). Every night this reads the websites of the next NIGHTLY of them, in the
 * states of WEBSITE_CHECK_STATES. A site that states another address for the same business corrects the listing at once
 * (BusinessListingReport, override_source 'website_verified', shown on /app/admin/listings). Only where nothing shows
 * that the new address isn't somebody's home does the correction wait there for an admin.
 *
 * - Only what a page states as data counts (schema.org JSON-LD), and only when a visitor can read it there too: a site
 *   builder's settings often keep an address the business left years ago. No model is asked, so a run costs nothing.
 * - Politely: robots.txt first and PantopusBot/1.0 (services/businessEnrichment), one page at a time per site and
 *   SITE_GAP_MS apart, two pages a listing at most. A page is read again after REREAD_DAYS, and then only if it changed
 *   (If-Modified-Since, If-None-Match). A site that doesn't answer is left alone after GIVE_UP_AFTER pages. What each
 *   page stated is kept in website-pages.sqlite beside the catalog, which staging and production share.
 * - Never a head office in place of a branch (`placeOnSite`), never somebody's home or a mailbox (`problemWith`).
 * - A correction lasts as long as its site says so: each pass first reads the sites of its own corrections again, and
 *   takes back one whose site names another place or hasn't confirmed it for STANDS_DAYS (`keepUp`).
 * - An admin's word stands: a listing already corrected, hidden or claimed is left alone, and an address an admin
 *   refused or removed isn't given again.
 *
 * A new catalog file starts a new pass; when a pass is done the job rests until the next file. Logs counts, and the id
 * of a listing whose check failed.
 *
 * Checked by hand on December 22, 2026: 73,700 flagged listings of WA and OR gave 182 corrections, 136 in force at once
 * and 46 for an admin, and each was right by its own page. Three wrong ones came up on the way, and what made each is
 * refused now: a name that only reads as short for another business's, a dealer's service shop given its showroom's
 * address, and a winery's guest house moved onto the winery.
 */

const path = require('node:path');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { acquireSlot, releaseSlot } = require('../utils/safeFetch');
const { detectCMRA_POBox } = require('../utils/poBoxDetect');
const { namesAgree } = require('../utils/businessTieRule');
const { nameWords } = require('../utils/businessNameMatch');
const { haversineMeters } = require('../utils/geo');
const { computeAddressHash } = require('../utils/normalizeAddress');
const { normalizeUsNumber } = require('../services/fastCheck/phoneProvider');
const { stateCode, city: cityKey } = require('../services/propertyRecords/addressKey');
const { compactKey, sameHouse } = require('../services/propertyRecords/compactKey');
const addressRegistry = require('../services/propertyRecords/registry');
const { fetchPage, websiteUrl, reasonFor } = require('../services/businessEnrichment');
const { readLocations } = require('../services/businessEnrichment/jsonLd');
const { secondPage } = require('../services/businessEnrichment/links');
const { ownDomain } = require('../services/businessClaim/proofs');
const catalog = require('../services/businessCatalog');
const { withCatalog } = require('../services/businessCatalog/watcher');
const exclusions = require('../services/businessMap/exclusions');
const submissions = require('../services/businessMap/submissions');
const { withJobLock, readState, writeState } = require('./jobLock');

const NAME = 'verifyFlaggedListings';
const LOCK_SECONDS = 4 * 60 * 60;
const RUN_MS = 3 * 60 * 60 * 1000;
const NIGHTLY = 3000;
const CHUNK = 500;
const SITES_AT_ONCE = 8;
const SITE_GAP_MS = 3000;
// Nobody is waiting for the page: a builder's site took 8 seconds to answer.
const PAGE_DEADLINE_MS = 30 * 1000;
// A site that didn't answer this many times in a row is left for the next pass, and one that answered that the page is
// gone this many times: a chain's old pages go one by one.
const GIVE_UP_AFTER = 3;
const GIVE_UP_AFTER_GONE = 20;
// A listing whose check fails (a page nobody foresaw) is counted and passed over; more than this many among the CHUNK
// asked for at once mean that something else is wrong, and the night's run stops.
const MOST_ERRORS = 20;
const NOT_OPENED = new Set(['fetch_failed', 'timeout']);
const NO_ANSWER = new Set([...NOT_OPENED, 'robots_disallowed']);
// The registry can't say: it has no release for the county now, or one past its date.
const CANT_SAY = new Set(['no_release', 'withdrawn', 'release_past_date']);
// The street addresses kept of one page's words.
const MOST_STREETS = 3000;
const REREAD_DAYS = 30;
// A correction its site hasn't confirmed for this long no longer stands.
const STANDS_DAYS = 180;
// A page that didn't open is tried again sooner.
const RETRY_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
// A business that moved farther than this and to another town is more likely another branch.
const SAME_TOWN_M = 5000;
// The site's own point and the registry's for one address can't be further apart than this.
const POINTS_AGREE_M = 1000;
// How near other businesses have to be, and how many, to show that an address isn't somebody's home: one alone can be
// somebody else working from home.
const NEARBY_M = 60;
const NEARBY = 3;
// The listing's own house number this near is the address it already shows, with its street written right.
const SAME_PLACE_M = 150;
const TOLL_FREE = /^\+18(00|33|44|55|66|77|88)/;
const BOX_NUMBER = /#\s*\d/;
// "Ste 104, Unit 5568": a box at a mail shop, whichever one it is.
const BOX_IN_A_SUITE = /(?:\b(?:suite|ste|unit|apt)\b\.?|#)\s*[\w-]+\W+(?:(?:suite|ste|unit|apt)\b\.?|#)\s*\d{3,}/i;
const MAIL_SHOP = /\b(post office|postal|ups store|shipping center|mail ?box(es)?|postnet|pak ?mail|mail (center|plus|stop))\b/i;
const SUITE = /\b(suite|ste|building|bldg|floor)\b/i;
const APARTMENT = /\b(apt|apartment)\b/i;

const SMALL_WORDS = new Set(['a', 'and', 'at', 'by', 'for', 'in', 'of', 'on', 'to', 'with']);
// One spelling for the words a street's name may start with.
const ONE_SPELLING = {
  north: 'n', south: 's', east: 'e', west: 'w', northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw',
  first: '1st', second: '2nd', third: '3rd', fourth: '4th', fifth: '5th', sixth: '6th', seventh: '7th', eighth: '8th',
  ninth: '9th', tenth: '10th', saint: 'st', mount: 'mt', highway: 'hwy',
};
const DIRECTIONS = new Set(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']);
const STREET_KINDS = new Set(['st', 'street', 'ave', 'avenue', 'rd', 'road', 'dr', 'drive', 'ln', 'lane', 'blvd', 'way', 'ct', 'pl', 'pkwy']);

const states = () => (process.env.WEBSITE_CHECK_STATES || 'WA,OR').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
// When each site was last asked for a page, in this run.
const askedAt = new Map();
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// ---------------------------------------------------------------- what each page stated

/**
 * The pages read so far, in a file of their own: { get(url), put(url, page), close() }. `shown`: where the page led;
 * `said`: the street addresses in its words (streetsIn).
 */
function openPages(file) {
  // As the catalog's reader asks for it (services/businessCatalog).
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(file);
  // The wait first: staging's server and production's can open the file at the same moment.
  db.exec(`PRAGMA busy_timeout = 15000; PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS pages (url TEXT PRIMARY KEY, read_at INTEGER NOT NULL, outcome TEXT NOT NULL,
      last_modified TEXT, etag TEXT, shown TEXT, said TEXT NOT NULL, locations TEXT NOT NULL)`);
  const get = db.prepare('SELECT read_at, outcome, last_modified, etag, shown, said, locations FROM pages WHERE url = ?');
  const put = db.prepare('INSERT OR REPLACE INTO pages (url, read_at, outcome, last_modified, etag, shown, said, locations) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  return {
    get(url) {
      const row = get.get(url);
      return row ? { ...row, said: JSON.parse(row.said), locations: JSON.parse(row.locations) } : null;
    },
    put: (url, page) => put.run(url, Date.now(), page.outcome, page.last_modified ?? null, page.etag ?? null, page.shown ?? null,
      JSON.stringify(page.locations.length ? page.said : []), JSON.stringify(page.locations)),
    close: () => db.close(),
  };
}

/** One page under the guards of the website reader: { outcome, page?, last_modified, etag }. */
async function readPage(url, kept) {
  // One site's listings are checked one after another, so the last request to it is over.
  const since = Date.now() - (askedAt.get(url.hostname) || 0);
  if (since < SITE_GAP_MS) await wait(SITE_GAP_MS - since);
  await acquireSlot(NAME, AbortSignal.timeout(RUN_MS));
  const signal = AbortSignal.timeout(PAGE_DEADLINE_MS);
  try {
    const headers = {
      ...(kept?.last_modified ? { 'If-Modified-Since': kept.last_modified } : {}),
      ...(kept?.etag ? { 'If-None-Match': kept.etag } : {}),
    };
    const { page, lastModified, etag } = await fetchPage(url, { signal, headers, deadlineMs: PAGE_DEADLINE_MS });
    return { outcome: 'read', page, last_modified: lastModified, etag };
  } catch (err) {
    // Some sites answer 304 to whoever asks first, too: that is no page.
    if (err.code === 'bad_status' && err.httpStatus === 304 && kept) return { outcome: 'unchanged' };
    if (err.code === 'bad_status' && [404, 410].includes(err.httpStatus)) return { outcome: 'page_gone' };
    return { outcome: reasonFor(err) };
  } finally {
    releaseSlot(NAME);
    askedAt.set(url.hostname, Date.now());
  }
}

/** The street addresses in a text, each as its number and the start of the street's name: "8087 NE Mauzey Ct" -> "8087 mauz". */
function streetsIn(text) {
  const spelled = (word) => ONE_SPELLING[word] || word;
  // The words are only looked at, not used up: "Suite 8 1402 Fairchild" is 1402 Fairchild too.
  const found = String(text || '').toLowerCase().replace(/\./g, '')
    .matchAll(/\b(\d{1,6})[a-z]?(?=\s+([a-z0-9]+)(?:\s+([a-z0-9]+))?)/g);
  return [...new Set(Array.from(found, ([, number, one, two]) => {
    // "303 E Street" is on E Street, "303 E Main" on Main.
    const name = DIRECTIONS.has(spelled(one)) && two && !STREET_KINDS.has(two) ? two : one;
    return `${number} ${spelled(name).slice(0, 4)}`;
  }))].slice(0, MOST_STREETS);
}

const says = (said, street) => said.includes(streetsIn(street)[0]);

/**
 * The places a listing's web address states, from what is kept or from the site: { outcome, shown, said, locations }.
 * When the page itself states none, or none that can be read on it, the one page it links to about where it is (contact,
 * locations, visit) is read too.
 */
async function placesAt(url, pages) {
  const kept = pages.get(url.href);
  const days = NOT_OPENED.has(kept?.outcome) ? RETRY_DAYS : REREAD_DAYS;
  if (kept && Date.now() - kept.read_at < days * DAY_MS) return kept;
  const first = await readPage(url, kept);
  if (first.outcome === 'unchanged') {
    pages.put(url.href, kept);
    return kept;
  }
  let locations = first.page ? readLocations(first.page.jsonLd) : [];
  let said = streetsIn(first.page?.text);
  let { outcome } = first;
  let shown = first.page?.url;
  const readable = locations.some((location) => says(said, location.address.street));
  const next = first.page && !readable ? secondPage(first.page.links, first.page.url, { needs: { hours: true } }) : null;
  const second = next ? await readPage(websiteUrl(next.url).url) : null;
  if (second?.page) {
    outcome = 'read_second';
    said = [...said, ...streetsIn(second.page.text)];
    if (!locations.length) {
      locations = readLocations(second.page.jsonLd);
      shown = second.page.url;
    }
  }
  // With something from the second page, an unchanged first page doesn't mean all is unchanged: it is read whole next time.
  const again = outcome === 'read' ? { last_modified: first.last_modified, etag: first.etag } : {};
  const page = { outcome, shown, said, locations, ...again };
  pages.put(url.href, page);
  return page;
}

// ---------------------------------------------------------------- which of them is this listing's

const pageOf = (website) => {
  const url = websiteUrl(website)?.url;
  return url ? `${url.hostname.replace(/^www\./, '')}${url.pathname.replace(/\/+$/, '')}`.toLowerCase() : null;
};
const lastPart = (website) => pageOf(website)?.split('/').pop();
const siteOf = (website) => pageOf(website)?.split('/')[0].split('.').slice(-2).join('.');

/**
 * The place the site states for this listing: { place } or { why }.
 * @param {object} listing
 * @param {object} read      placesAt's answer for its web address
 * @param {object[]} others  the other listings with a page on the same site
 */
function placeOnSite(listing, { shown, said, locations }, others) {
  const here = locations.map((location) => {
    const state = stateCode(location.address.state);
    return { ...location, state, key: compactKey(location.address.street, location.address.zipcode, state), phone: normalizeUsNumber(location.telephone) };
  }).filter((location) => location.key && location.state === listing.state);
  if (!here.length) return { why: 'no_address' };
  const mine = compactKey(listing.street, listing.zipcode, listing.state);
  // Whatever the ZIP says: a wrong one on either side isn't a move.
  if (mine && here.some((location) => sameHouse(location.key, mine))) return { why: 'agrees' };
  // The page still gives the listing's address to whoever reads it, whatever its data says.
  if (says(said, listing.street)) return { why: 'page_agrees' };
  // ".../locations/273-e-idaho-ave-tire-store" is about number 273, whatever else is on it.
  if (mine && pageOf(listing.website)?.split('/').slice(1).join('/').split(/[^a-z0-9]+/).includes(mine.house_num.toLowerCase())) return { why: 'page_agrees' };

  // A site with several of our listings is a company with branches (or an office with several people): its name alone
  // says nothing about which one. The listing's own phone does, or a page that is only this listing's; not when that page
  // is gone and led to another one.
  const { phone_e164: phone } = listing;
  const ownPhone = phone && !TOLL_FREE.test(phone) && !others.some((other) => other.phone_e164 === phone);
  const ownPage = !others.length || (pageOf(listing.website)?.includes('/') && lastPart(shown) === lastPart(listing.website)
    && !others.some((other) => pageOf(other.website) === pageOf(listing.website)));
  // "CHI Health" also reads as short for "Life and Health Chiropractic": the first word of one has to be in the other.
  const startsIn = (name, other) => nameWords(other).includes(nameWords(name).find((word) => !SMALL_WORDS.has(word)));
  const named = ({ name }) => Boolean(name) && [listing.name, listing.brand].some((ours) => ours && namesAgree(name, ours)
    && (startsIn(ours, name) || startsIn(name, ours)));
  // The words only this listing has among the site's: "Hoquiam", not "Harbor Regional Health".
  const shared = new Set(others.flatMap((other) => nameWords(other.name)));
  const own = nameWords(listing.name).filter((word) => !shared.has(word) && !SMALL_WORDS.has(word) && /[aeiouy]/.test(word));
  // A phone passes to others: an agent's to a successor, a website's to the shop that took it over. The place has to be
  // called something of the listing's own, or just after its town.
  const moved = siteOf(shown) !== siteOf(listing.website);
  const same = (location) => {
    const theirs = nameWords(location.name);
    const known = own.length ? own : nameWords(`${listing.name} ${listing.brand || ''}`);
    return !theirs.length || known.some((word) => theirs.includes(word)) || cityKey(location.name) === cityKey(location.address.city || '');
  };
  const usable = here.filter((location) => !location.department);
  const byPhone = ownPhone ? usable.filter((location) => location.phone === phone && (moved ? named(location) : same(location))) : [];
  // On a company's page an Organization's address, or one under the company's name alone, is its head office.
  const branch = (location) => !location.organization && own.length > 0 && own.every((word) => nameWords(location.name).includes(word));
  const byName = ownPage ? usable.filter((location) => named(location) && (!others.length || branch(location))) : [];
  const fits = byPhone.length ? byPhone : byName;
  if (!fits.length) return { why: 'not_this_listing' };
  if (fits.some((location) => !sameHouse(location.key, fits[0].key))) return { why: 'several_places' };
  if (!says(said, fits[0].address.street)) return { why: 'not_shown' };
  return { place: { ...fits[0], matched_by: byPhone.length ? 'phone' : 'name' } };
}

/** The registry's answer, however long it takes (no screen waits for it), or null while its storage can't be read. */
async function onRecord(address) {
  try {
    return await addressRegistry.lookup(address, { serves: () => true });
  } catch (err) {
    if (err instanceof addressRegistry.StorageUnavailable) return null;
    throw err;
  }
}

/** Why the place can't be the listing's new address, or { point, alone }: `alone` when nothing shows it isn't a home. */
async function problemWith(listing, place) {
  const { street, city, zipcode } = place.address;
  const box = detectCMRA_POBox({ address: street });
  if (box.is_po_box || box.is_cmra || BOX_IN_A_SUITE.test(street)) return { why: 'mail_drop' };
  const found = await onRecord({ line1: street, city, state: place.state, zip: zipcode });
  if (!found || CANT_SAY.has(found.reason)) return { why: 'registry_unavailable' };
  const [lng, lat] = Array.isArray(found.record?.point) ? found.record.point.map(Number) : [];
  if (!['exact', 'building_only'].includes(found.match) || !Number.isFinite(lat) || !Number.isFinite(lng)) return { why: 'not_on_record' };
  if (found.record.use === 'r') return { why: 'home' };
  if (place.point && haversineMeters(lat, lng, place.point.lat, place.point.lng) > POINTS_AGREE_M) return { why: 'points_disagree' };
  const sameTown = zipcode === listing.zipcode || (city && cityKey(city) === cityKey(listing.city || ''))
    || (listing.lat != null && haversineMeters(lat, lng, listing.lat, listing.lng) <= SAME_TOWN_M);
  if (!sameTown) return { why: 'another_town' };
  const beside = catalog.placesBeside(lat, lng, NEARBY_M).filter((row) => row.pantopus_id !== listing.pantopus_id);
  // "1102 A St #1744" at a post office, or "Ste C-8 #131" at a mail shop: a box, not where the business is.
  if (BOX_NUMBER.test(street) && beside.some((row) => MAIL_SHOP.test(`${row.category} ${row.name}`))) return { why: 'mail_drop' };
  if (await submissions.isPantopusHome({ street, city, state: place.state, zipcode }, found.record)) return { why: 'home' };
  // The business may be listed at its new address already, by this name or by the one its site gives: then this listing
  // is the old one, or another place of theirs (a winery's guest house), and not one to move there.
  const addressHash = computeAddressHash(street, '', city, place.state, zipcode, 'US');
  for (const name of new Set([listing.name, place.name].filter(Boolean))) {
    if (await submissions.findDuplicateNearby({ name, lat, lng, addressHash, except: listing.pantopus_id })) return { why: 'listed_there' };
  }
  const mine = compactKey(listing.street, listing.zipcode, listing.state);
  const shownAlready = mine?.house_num === compactKey(street, zipcode, place.state)?.house_num
    && listing.lat != null && haversineMeters(lat, lng, listing.lat, listing.lng) <= SAME_PLACE_M;
  const among = beside.filter((row) => row.category_group).length;
  const alone = !shownAlready && !found.record.use && among < NEARBY && !SUITE.test(street);
  return { point: { lat, lng }, alone: alone || APARTMENT.test(street) };
}

/** The correction the site makes to one listing, of the site's `onSite`: { why } or { place, point }. */
async function correctionFor(listing, onSite, pages) {
  const url = websiteUrl(listing.website)?.url;
  if (!url) return { why: 'no_website' };
  // A directory's or a booking site's page isn't the business's own word.
  if (!ownDomain(listing.website)) return { why: 'not_its_own_site' };
  const read = await placesAt(url, pages);
  if (!read.locations.length) return { why: read.outcome.startsWith('read') ? 'no_address' : read.outcome };
  const { why, place } = placeOnSite(listing, read, onSite.filter((other) => other.pantopus_id !== listing.pantopus_id));
  if (why) return { why };
  const checked = await problemWith(listing, place);
  return checked.why ? { why: checked.why, place } : { place, ...checked };
}

// ---------------------------------------------------------------- the run

/** What admins already decided about these listings: Map(id -> [{ status, override_street, override_zipcode }]). */
async function decisionsOn(ids) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabaseAdmin.from('BusinessListingReport')
      .select('pantopus_id, status, reviewed_by, override_street, override_state, override_zipcode').not('override_source', 'is', null)
      .in('pantopus_id', ids.slice(i, i + 200));
    if (error) throw error;
    for (const row of data || []) out.set(row.pantopus_id, [...(out.get(row.pantopus_id) || []), row]);
  }
  return out;
}

/** Saves a correction: in force at once, or, when nothing shows that the address isn't a home, waiting for an admin. */
async function correct(listing, { place, point, alone }) {
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin.from('BusinessListingReport').insert({
    pantopus_id: listing.pantopus_id,
    kind: 'wrong_place',
    note: `Its website (${listing.website_domain}) gives this address.${alone ? ' Nothing shows that it isn’t a home: check that first.' : ''}`,
    override_street: place.address.street.slice(0, 200),
    override_city: (place.address.city || listing.city || '').slice(0, 120) || null,
    override_state: place.state,
    override_zipcode: place.address.zipcode,
    override_lat: point.lat,
    override_lng: point.lng,
    override_source: 'website_verified',
    ...(alone ? {} : { status: 'accepted', reviewed_at: now, override_updated_at: now }),
  });
  // Another server was first: a listing has one correction from its website (business_listing_report_website_once_idx).
  if (error?.code === '23505') return 'corrected_already';
  if (error) throw error;
  if (alone) return 'proposed';
  exclusions.invalidate(listing.pantopus_id);
  return 'corrected';
}

async function change(correction, fields) {
  const { error } = await supabaseAdmin.from('BusinessListingReport').update(fields).eq('id', correction.source_report_id).eq('status', 'accepted');
  if (error) throw error;
  exclusions.invalidate(correction.pantopus_id);
}

/**
 * The corrections made from websites in earlier months, against what the sites say now. One the site still gives stands
 * with today's date. One it no longer gives, that the listing doesn't need any more, or that nothing confirmed for half a
 * year is taken back; the site's newer address is then a correction of its own.
 */
async function keepUp(pages, count, until) {
  const { overrides } = await exclusions.current();
  const own = [...overrides.values()].filter((correction) => correction.source === 'website_verified');
  const settled = new Set();
  await checkListings(catalog.listingsById(own.map((correction) => correction.pantopus_id)), pages, async (listing, result) => {
    const correction = overrides.get(listing.pantopus_id);
    const now = new Date().toISOString();
    // It was on record when it was made: a registry that can't say just now is no reason to bring the old address back.
    const given = (result.point || result.why === 'registry_unavailable')
      && sameHouse(result.place.key, compactKey(correction.street, correction.zipcode, correction.state));
    if (given) {
      await change(correction, { override_updated_at: now });
      count('still_right');
    } else if (result.place || ['agrees', 'page_agrees'].includes(result.why)) {
      await change(correction, { status: 'rejected', reviewed_at: now, reviewed_by: null });
      count(result.point ? await correct(listing, result) : 'taken_back');
    } else return;
    settled.add(correction);
  }, until);
  for (const correction of own) {
    if (settled.has(correction) || Date.now() - Date.parse(correction.updated_at) < STANDS_DAYS * DAY_MS) continue;
    await change(correction, { status: 'rejected', reviewed_at: new Date().toISOString(), reviewed_by: null });
    count('taken_back');
  }
}

/** Checks these listings site by site; `onEach(listing, result)` hears every answer. */
async function checkListings(listings, pages, onEach, until = Infinity) {
  const sites = new Map();
  for (const listing of listings) sites.set(listing.website_domain, [...(sites.get(listing.website_domain) || []), listing]);
  const queue = [...sites.values()];
  let errors = 0;
  const answerFor = async (listing, onSite) => {
    try {
      return await correctionFor(listing, onSite, pages);
    } catch (err) {
      errors += 1;
      if (errors > MOST_ERRORS) throw err;
      logger.warn('business_catalog.website_check_error', { pantopus_id: listing.pantopus_id, error: err.message });
      return { why: 'error' };
    }
  };
  const worker = async () => {
    for (let site = queue.shift(); site; site = queue.shift()) {
      const onSite = catalog.listingsOnSite(site[0].website_domain);
      let silent = 0;
      let gone = 0;
      for (const listing of site) {
        if (Date.now() > until) return;
        // A site that is gone, or refuses us, isn't asked for every one of its pages.
        const givenUp = silent >= GIVE_UP_AFTER || gone >= GIVE_UP_AFTER_GONE;
        const result = givenUp ? { why: 'site_not_answering' } : await answerFor(listing, onSite);
        if (!givenUp) {
          silent = NO_ANSWER.has(result.why) ? silent + 1 : 0;
          gone = result.why === 'page_gone' ? gone + 1 : 0;
        }
        await onEach(listing, result);
      }
    }
  };
  await Promise.all(Array.from({ length: SITES_AT_ONCE }, worker));
}

async function run() {
  const { built_at: builtAt, path: file } = catalog.status();
  const kept = await readState(NAME);
  let after = kept?.built_at === builtAt ? kept.after : '';
  if (after === null) return { rests: true };
  const until = Date.now() + RUN_MS;
  const pages = openPages(path.join(path.dirname(file), 'website-pages.sqlite'));
  const answers = {};
  const count = (why) => { answers[why] = (answers[why] || 0) + 1; };
  let checked = 0;
  try {
    if (!after) await keepUp(pages, count, until);
    while (after !== null && checked < NIGHTLY && Date.now() < until) {
      const flagged = catalog.flaggedListings({ after, states: states(), most: CHUNK });
      const decisions = await decisionsOn(flagged.map((listing) => listing.pantopus_id));
      const ex = await exclusions.current();
      const open = flagged.filter(({ pantopus_id: id }) => !exclusions.hides(ex, id) && !ex.overrides.has(id)
        && !(decisions.get(id) || []).some((row) => row.status === 'open'));
      await checkListings(open, pages, async (listing, result) => {
        // What an admin refused once isn't brought up again.
        const refused = result.point && (decisions.get(listing.pantopus_id) || []).some((row) => {
          const key = compactKey(row.override_street, row.override_zipcode, row.override_state);
          return row.status === 'rejected' && row.reviewed_by && key && sameHouse(key, result.place.key);
        });
        count(result.why || (refused ? 'refused_before' : await correct(listing, result)));
      }, until);
      // Out of time in the middle of a chunk: it starts again tomorrow, from the pages kept.
      if (Date.now() >= until) break;
      checked += flagged.length;
      after = flagged.length < CHUNK ? null : flagged[flagged.length - 1].pantopus_id;
      await writeState(NAME, { built_at: builtAt, after });
    }
  } finally {
    pages.close();
    askedAt.clear();
  }
  logger.info('business_catalog.websites_checked', { checked, done: after === null, ...answers });
  return { checked, answers };
}

function verifyFlaggedListings() {
  return withCatalog(async () => (catalog.hasFlags() ? withJobLock(NAME, LOCK_SECONDS, run) : undefined));
}

module.exports = verifyFlaggedListings;
module.exports._parts = { openPages, checkListings, placeOnSite, streetsIn };
