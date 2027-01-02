'use strict';

/**
 * Pool C of Real-World Dispatch (Stage 2, Sub-Wave 2A): which claimed local businesses a requester may privately ask
 * for a quote, in what order, and the one they could simply rebook.
 *
 * Order (nobody can pay to move up; there is no paid ranking):
 *   1. businesses this requester has paid before (the business's customer record), most recently paid first
 *   2. businesses holding an active licence
 *   3. nearer first, in half-mile bands; then better rated; then more reviewed
 *
 * Never listed: a business blocked by the requester or that blocked them; an unpublished business; the requester's own
 * business or one whose team they are on; one more than 25 miles away (50 for a business they ask to rebook); and, for
 * a job that needs a licence (trades.js), any business without an active one. "Active licence" is read where the
 * business page's trust lines read it (publicRecords.trustLinesFor: a `licence` line whose state is good or warn);
 * a business with no machine-readable record is not eligible for such a job (fail closed).
 *
 * Distances are given rounded to half a mile, never under half a mile: the list says "about 2.5 mi", not where.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { blockedUserIds } = require('../blockService');
const { money } = require('../businessMoney/shared');
const trades = require('./trades');
const { unavailable, same } = require('./errors');

const MILE = 1609.344;
const RADIUS_MILES = 25;
const REBOOK_RADIUS_MILES = 50;
// How many of the nearest published businesses are read. They come nearest first and of every kind (shops and
// restaurants too), so the read is wide: in a dense place a narrow one would drop the trades a few miles out. The read
// for businesses named by the requester (a selection, a rebook up to 50 miles) is wider still.
const NEARBY_READ = 500;
const NEARBY_READ_NAMED = 1500;
const LICENCE_CHECKS = 24;   // the nearest matches whose licence is read for a job that needs one
const SHOWN = 5;
const PRESELECTED = 3;

/** Half-mile bands, never under half a mile. */
function distanceOf(metres) {
  const miles = Math.max(0.5, Math.round((Number(metres) || 0) / MILE * 2) / 2);
  return { miles, text: `about ${miles} mi` };
}

const refOf = (row) => ({ id: row.business_user_id, name: row.name || row.username, username: row.username, avatar_url: row.profile_picture_url || null });

/**
 * Published businesses with a place within `miles` of the point, nearest first as the database lists them, each by its nearest
 * place. `mainOnly`: by their main place alone, so that those with only a branch here use up none of `limit`.
 */
async function nearby({ lat, lon }, miles, limit = NEARBY_READ, { mainOnly = false } = {}) {
  const { data, error } = await supabaseAdmin.rpc('find_businesses_nearby', {
    p_center_lat: lat, p_center_lon: lon, p_radius_meters: Math.round(miles * MILE), p_viewer_home_id: null,
    p_categories: null, p_rating_min: null, p_limit: limit, p_entity_types: null, ...(mainOnly ? { p_main_only: true } : {}),
  });
  if (error) {
    logger.warn('dispatch.candidates_unread', { error: error.message });
    throw unavailable("We couldn't look for businesses right now. Please try again.");
  }
  // A pop-up is somewhere for a few days: never a business a home's work is put to.
  return (data || []).filter((row) => row.business_type !== 'pop_up_temporary');
}

/** The requester's customer records at these businesses that carry a payment: business id → { last_paid_at, paid_count }. */
async function paidBefore(userId, businessIds) {
  if (!businessIds.length) return new Map();
  const { data, error } = await supabaseAdmin.from('BusinessCustomer').select('business_user_id, paid_count, paid_cents, last_paid_at')
    .eq('user_id', userId).in('business_user_id', businessIds).gt('paid_count', 0);
  if (error) throw unavailable();
  return new Map((data || []).map((row) => [String(row.business_user_id).toLowerCase(), row]));
}

/** Businesses that did a job of this kind at this home, by the home's own record (a written-back dispatch, a task). */
async function workedHere(homeId, businessIds, trade) {
  if (!homeId || !businessIds.length || !trade?.log) return new Set();
  const { data, error } = await supabaseAdmin.from('HomeMaintenanceLog').select('performed_by').eq('home_id', homeId)
    .eq('category', trade.log).in('performed_by', businessIds).limit(50);
  if (error) {
    logger.warn('dispatch.home_history_unread', { error: error.message });
    return new Set();
  }
  return new Set((data || []).map((row) => String(row.performed_by).toLowerCase()));
}

// A licence that the registry itself says is in force. A status that is missing, pending, on probation or anything
// else is not "active" here, whatever a public page may show.
const LICENCE_IN_FORCE = /^(active|current|licensed|issued|in good standing|good standing)$/i;
const LICENCE_PULLED = /(suspend|revok|denied|surrender)/i;
const today = () => new Date().toISOString().slice(0, 10);
const ended = (date, day) => Boolean(date) && String(date).slice(0, 10) < day;

// Registries whose `contractor_licence` rows are non-construction professions (CPAs, auto dealers/repairers).
const NON_CONTRACTOR_SOURCES = new Set(['wa_cpa', 'ct_auto']);
// Construction & home-project licences: waLni.js stores type "Construction Contractor" for EVERY WA contractor
// (including specialty painters and flooring), so matching "construction" via businessDoes would let any WA specialty
// contractor pass `structural`. Require an explicit general/building contractor licence instead.
const GENERAL_CONTRACTOR = /\b(general contractor|building contractor|residential general|commercial general|builder)\b/i;
// "General" somewhere in a word is not enough ("General Electrical", "General Plumbing" are specialties): a general
// licence is one that says so in a general contractor's own words, or whose specialty is exactly "General" (how a
// contractor registry writes it). Anything else is no.
const isGeneralLicence = (words) => words.some((text) => GENERAL_CONTRACTOR.test(text) || /^\s*general\s*$/i.test(text));

/**
 * Whether a business holds a contractor's licence that is in force FOR THIS TRADE (D2-INV-1), and what that licence
 * says it covers. Read from the business's OWN linked registry records only (never a record that merely shares its
 * tax number), and it is "yes" only when all of this holds:
 *   - a contractor-licence record from a construction/trade registry whose registry status is explicitly in force and
 *     whose term has not ended;
 *   - that licence names the trade (its type or a specialty; for construction and a home project of no named trade,
 *     only a general/building contractor's licence, never a specialty contractor's blanket "Construction Contractor"
 *     type, and a general licence never covers plumbing, electrical, heating, roofing, trees or gas by itself);
 *   - the bond and the insurance the same record carries are not cancelled, impaired or ended;
 *   - no contractor licence of the business is suspended, revoked, denied or surrendered.
 * `tradeKey` null: any regulated trade (for a badge with no job to judge by). No record, or an unread one, is "no".
 * @returns {Promise<{ active: boolean, words: string[] }>}
 */
async function licenceOf(businessId, tradeKey = null) {
  try {
    const { data, error } = await supabaseAdmin.from('PublicBusinessRecord')
      .select('id, source, kind, status, valid_until, facts').eq('business_user_id', businessId).is('gone_at', null).limit(50);
    if (error) throw error;
    const day = today();
    const own = (data || []).filter((row) => row.kind === 'contractor_licence' && !NON_CONTRACTOR_SOURCES.has(row.source));
    if (own.some((row) => LICENCE_PULLED.test(String(row.status || row.facts?.licence?.status || '')))) return { active: false, words: [] };
    const wordsOf = (row) => [row.facts?.licence?.type, ...(Array.isArray(row.facts?.licence?.specialties) ? row.facts.licence.specialties : [])]
      .filter((text) => typeof text === 'string' && text.trim());
    const regulated = trades.TRADES.filter((trade) => trade.licenseRequired && trade.business).map((trade) => trade.key);
    const covers = (row, key) => {
      const words = wordsOf(row);
      if (['structural', 'home_other'].includes(key)) return isGeneralLicence(words);
      return trades.businessDoes(key, words);
    };
    const good = own.filter((row) => {
      const status = String(row.status || row.facts?.licence?.status || '').trim();
      if (!LICENCE_IN_FORCE.test(status)) return false;
      if (ended(row.facts?.licence?.expires || row.valid_until, day)) return false;
      for (const kind of ['bond', 'insurance']) {
        const fact = row.facts?.[kind];
        if (fact && (['cancelled', 'impaired', 'expired'].includes(fact.status) || ended(fact.expires, day))) return false;
      }
      return tradeKey ? covers(row, tradeKey) : regulated.some((key) => covers(row, key));
    });
    return { active: good.length > 0, words: good.flatMap(wordsOf) };
  } catch (err) {
    logger.warn('dispatch.licence_unread', { businessId, error: err.message });
    return { active: false, words: [] };
  }
}

/**
 * A licence in force for EVERY one of these trades (D2-INV-1): a request whose words name two regulated trades goes
 * only to a business licensed for both. One trade (or none) is `licenceOf` itself.
 */
async function licenceForAll(businessId, tradeKeys) {
  const keys = [...new Set((tradeKeys || []).filter(Boolean))];
  if (keys.length <= 1) return licenceOf(businessId, keys[0] || null);
  const each = await Promise.all(keys.map((key) => licenceOf(businessId, key)));
  return { active: each.every((one) => one.active), words: each.flatMap((one) => one.words) };
}

/** The businesses a person is on the team of, or is (their own business account), among these ids. */
async function ownBusinesses(userId, businessIds) {
  if (!businessIds.length) return new Set();
  const { data, error } = await supabaseAdmin.from('BusinessTeam').select('business_user_id').eq('user_id', userId).eq('is_active', true)
    .in('business_user_id', businessIds);
  if (error) throw unavailable();
  const own = new Set((data || []).map((row) => String(row.business_user_id).toLowerCase()));
  if (businessIds.some((id) => same(id, userId))) own.add(String(userId).toLowerCase());
  return own;
}

/**
 * What the whole job of this bill cost, in cents, or null when its payments don't say so. A quote can have two bills, its deposit and its final bill:
 * they count together, and a deposit alone is the price only when it covers all of it. What a booking left to pay isn't the whole. After any refund, the
 * sum that was paid isn't what the job cost either (a bill refunded in full is void).
 */
async function paidForJob(invoice) {
  const [parts, quote, booking] = await Promise.all([
    invoice.quote_id ? supabaseAdmin.from('BusinessInvoice').select('status, total_cents, refunded_cents, quote_part').eq('quote_id', invoice.quote_id).not('paid_at', 'is', null) : { data: [invoice] },
    invoice.quote_id ? supabaseAdmin.from('BusinessQuote').select('total_cents').eq('id', invoice.quote_id).maybeSingle() : { data: null },
    supabaseAdmin.from('Booking').select('id').eq('balance_invoice_id', invoice.id).limit(1),
  ]);
  const failed = parts.error || quote.error || booking.error;
  if (failed) throw failed;
  const bills = parts.data;
  if (booking.data.length || bills.some((bill) => bill.status !== 'paid' || Number(bill.refunded_cents) > 0)) return null;
  const sum = bills.reduce((all, bill) => all + (Number(bill.total_cents) || 0), 0);
  const whole = !invoice.quote_id || bills.some((bill) => bill.quote_part === 'balance') || (quote.data && sum >= Number(quote.data.total_cents));
  return whole && sum ? sum : null;
}

/**
 * What the requester last paid this business, for "you paid them $180 last fall": or null. The sum is one whole job's, or there is none
 * (`last_paid_cents` null): then only when, and what for. Never throws.
 */
async function lastPaid(userId, businessId, record) {
  try {
    const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('id, status, total_cents, refunded_cents, paid_at, line_items, quote_id')
      .eq('business_user_id', businessId).eq('recipient_user_id', userId).eq('status', 'paid')
      .order('paid_at', { ascending: false }).limit(1);
    if (error) throw error;
    const invoice = data?.[0];
    // Paid in another way than by a bill: the customer record only has the sum of everything they ever paid there, which is no job's price.
    const cents = invoice ? await paidForJob(invoice) : null;
    const at = invoice?.paid_at || record?.last_paid_at || null;
    if (!at) return null;
    const title = String(invoice?.line_items?.[0]?.description || '').replace(/^(Deposit|Balance) for /, '').slice(0, 120) || null;
    return { last_paid_cents: cents, last_paid_text: cents ? money(cents) : null, last_paid_at: new Date(at).toISOString(), job_title: title };
  } catch (err) {
    logger.warn('dispatch.last_paid_unread', { businessId, error: err.message });
    return null;
  }
}

/**
 * The businesses this requester may ask for this job, best first, each with why it ranks there.
 *
 * @param {object} args
 * @param {string} args.userId            the requester
 * @param {{ id: string, lat: number, lon: number }} args.home  where the job is (never leaves this file)
 * @param {string} args.category          a key of trades.js
 * @param {boolean} args.licenseRequired
 * @param {string|null} [args.rebookBusinessId]  a business they asked to rebook: kept whatever its category, if eligible
 * @param {string[]|null} [args.only]     only these ids (to check a selection at route time); no limit on the count then
 * @param {string} [args.cleaningPrompt]  the original task wording, independent of an edited question
 * @returns {Promise<{ candidates: object[], rebook: object|null, locations?: Map }>} candidates as CandidatePreviewDTO (kind
 *   'business'); `rebook` is the one among them they have paid before for this kind of work (or asked for), or null;
 *   `locations` is the location each was found by (business id → location id), never sent to anyone
 */
async function poolC({ userId, home, category, licenseRequired, rebookBusinessId = null, only = null, words = [], cleaningPrompt = words[0] }) {
  const trade = trades.tradeOf(category);
  if (!trade || trade.key === 'buy_item' || !Number.isFinite(home?.lat) || !Number.isFinite(home?.lon)) return { candidates: [], rebook: null };
  const wanted = only ? new Set(only.map((id) => String(id).toLowerCase())) : null;
  const asked = rebookBusinessId ? String(rebookBusinessId).toLowerCase() : null;

  let rows = await nearby(home, asked || wanted ? REBOOK_RADIUS_MILES : RADIUS_MILES, asked || wanted ? NEARBY_READ_NAMED : NEARBY_READ);
  const idOf = (row) => String(row.business_user_id).toLowerCase();
  if (wanted) rows = rows.filter((row) => wanted.has(idOf(row)));
  if (!rows.length) return { candidates: [], rebook: null };

  const ids = rows.map((row) => row.business_user_id);
  const [blocked, own, paid] = await Promise.all([blockedUserIds(userId), ownBusinesses(userId, ids), paidBefore(userId, ids)]);
  const blockedIds = new Set([...blocked].map((id) => String(id).toLowerCase()));
  rows = rows.filter((row) => !blockedIds.has(idOf(row)) && !own.has(idOf(row)));
  const here = await workedHere(home.id, rows.filter((row) => paid.has(idOf(row))).map((row) => row.business_user_id), trade);

  // What a business says it does: its categories, its name and the start of its description.
  const household = trade.key === 'cleaning' && trades.asksForHouseCleaning(cleaningPrompt);
  const far = (row) => Number(row.distance_meters) > RADIUS_MILES * MILE;
  // Apply the same fit before ranking and on the selected-id recheck. Previous
  // work alone isn't consent to rebook a specialist for a household clean.
  let matches = rows.flatMap((row) => {
    const id = idOf(row);
    const history = paid.get(id) || null;
    const rebookAsked = id === asked && Boolean(history);
    const listing = [...(row.categories || []), row.name, String(row.description || '').slice(0, 300)];
    if (!rebookAsked && household && !trades.offersHouseCleaning(listing)) return [];
    const fits = trades.businessDoes(trade.key, listing) || here.has(id);
    if (!rebookAsked && (far(row) || !(fits || (wanted && !licenseRequired && history)))) return [];
    return [{ row, id, paid: history, rebookAsked, fits }];
  });

  // The licence: read for every match of a job that needs one (the nearest, to keep the work bounded), and for the
  // ones about to be shown otherwise (the badge).
  const rank = (a, b) => (Number(b.rebookAsked) - Number(a.rebookAsked))
    || (Number(Boolean(b.paid)) - Number(Boolean(a.paid)))
    || (a.paid && b.paid ? Date.parse(b.paid.last_paid_at || 0) - Date.parse(a.paid.last_paid_at || 0) : 0)
    || (Number(b.licensed || false) - Number(a.licensed || false))
    || (distanceOf(a.row.distance_meters).miles - distanceOf(b.row.distance_meters).miles)
    || ((Number(b.row.average_rating) || 0) - (Number(a.row.average_rating) || 0))
    || ((Number(b.row.review_count) || 0) - (Number(a.row.review_count) || 0))
    || a.id.localeCompare(b.id);
  matches.sort(rank);
  const toCheck = licenseRequired ? matches.slice(0, LICENCE_CHECKS) : matches.slice(0, wanted ? matches.length : SHOWN + 3);
  // A job that needs a licence needs one for every regulated trade its words name, not only the one it is filed under.
  const needed = licenseRequired ? trades.tradesToLicense(trade.key, ...words) : [trade.key];
  const licences = await Promise.all(toCheck.map((entry) => licenceForAll(entry.row.business_user_id, needed)));
  toCheck.forEach((entry, index) => {
    entry.licensed = licences[index].active;
    // A licence that covers the trade counts as the business saying so.
    if (!entry.fits && licences[index].active) entry.fits = true;
  });
  if (licenseRequired) matches = toCheck.filter((entry) => entry.licensed);
  matches.sort(rank);
  // Nobody asks their own business: its team was left out above; anyone else inside it (a seat, a bound seat) is
  // left out here by the rule every business payment uses (public.business_insider). Read for the few that are
  // about to be shown or were named; a check that can't be made refuses the request, never guesses.
  const shortlist = wanted ? matches : matches.slice(0, SHOWN + 3);
  const insider = await Promise.all(shortlist.map((entry) => require('../businessMoney/shared').isBusinessInsider(entry.row.business_user_id, userId)));
  const inside = new Set(shortlist.filter((entry, index) => insider[index]).map((entry) => entry.id));
  matches = matches.filter((entry) => !inside.has(entry.id));
  if (!wanted) matches = matches.slice(0, SHOWN);

  const rebookEntry = matches.find((entry) => entry.rebookAsked) || matches.find((entry) => entry.paid && entry.fits) || null;
  const paidFacts = new Map(await Promise.all(matches.filter((entry) => entry.paid).map(async (entry) => [entry.id, await lastPaid(userId, entry.row.business_user_id, entry.paid)])));
  const candidates = matches.map((entry, index) => {
    const distance = distanceOf(entry.row.distance_meters);
    const rating = Number(entry.row.average_rating);
    return {
      kind: 'business',
      business: refOf(entry.row),
      rating: Number(entry.row.review_count) > 0 && Number.isFinite(rating) ? Math.round(rating * 10) / 10 : null,
      review_count: Number(entry.row.review_count) || 0,
      license_verified: Boolean(entry.licensed),
      distance_miles: distance.miles,
      distance_text: distance.text,
      paid_before: entry.paid ? paidFacts.get(entry.id) || null : null,
      reason: entry.paid ? 'paid_before' : entry.licensed ? 'licensed' : 'nearby',
      // The one to rebook alone; otherwise the first two or three.
      preselected: rebookEntry ? entry === rebookEntry : index < PRESELECTED,
    };
  });
  const rebook = rebookEntry ? candidates[matches.indexOf(rebookEntry)] : null;
  // A rebook leads the list; the rest follow in their order, for "Get other quotes instead".
  if (rebook) candidates.sort((a, b) => Number(b === rebook) - Number(a === rebook));
  // Which of its locations each was found by, for the server's own records. Apart from the candidates: they go to the customer.
  const locations = new Map(matches.map((entry) => [entry.row.business_user_id, entry.row.location_id || null]));
  return { candidates, rebook: rebook && rebook.paid_before ? rebook : null, locations };
}

/**
 * Which of these businesses the requester may ask for this job right now (route time): the same rules as the list,
 * for exactly these ids. Answers the ids that passed, in the order asked.
 */
async function eligible({ userId, home, category, licenseRequired, businessIds, rebookBusinessId = null, words = [] }) {
  const { candidates } = await poolC({ userId, home, category, licenseRequired, rebookBusinessId, only: businessIds, words });
  const passed = new Set(candidates.map((candidate) => String(candidate.business.id).toLowerCase()));
  return businessIds.filter((id) => passed.has(String(id).toLowerCase()));
}

module.exports = { poolC, eligible, nearby, ownBusinesses, distanceOf, licenceOf, licenceForAll, RADIUS_MILES };
