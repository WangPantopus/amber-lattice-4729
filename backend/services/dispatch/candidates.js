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
const NEARBY_READ = 200;
const LICENCE_CHECKS = 24;   // the nearest matches whose licence is read for a job that needs one
const SHOWN = 5;
const PRESELECTED = 3;

/** Half-mile bands, never under half a mile. */
function distanceOf(metres) {
  const miles = Math.max(0.5, Math.round((Number(metres) || 0) / MILE * 2) / 2);
  return { miles, text: `about ${miles} mi` };
}

const refOf = (row) => ({ id: row.business_user_id, name: row.name || row.username, username: row.username, avatar_url: row.profile_picture_url || null });

/** Published businesses with a place within `miles` of the point, nearest first as the database lists them. */
async function nearby({ lat, lon }, miles) {
  const { data, error } = await supabaseAdmin.rpc('find_businesses_nearby', {
    p_center_lat: lat, p_center_lon: lon, p_radius_meters: Math.round(miles * MILE), p_viewer_home_id: null,
    p_categories: null, p_rating_min: null, p_limit: NEARBY_READ, p_entity_types: null,
  });
  if (error) {
    logger.warn('dispatch.candidates_unread', { error: error.message });
    throw unavailable("We couldn't look for businesses right now. Please try again.");
  }
  return data || [];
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

/**
 * Whether a business holds an active licence, and what its licence lines say it does. Read where the business page
 * reads its trust lines; no linked record, or an unread one, is "no" (fail closed).
 */
async function licenceOf(businessId) {
  try {
    const trust = await require('../publicRecords').trustLinesFor(businessId);
    const lines = (trust?.trust_lines || []).filter((line) => line.kind === 'licence');
    return { active: lines.some((line) => line.state === 'good' || line.state === 'warn'), words: lines.map((line) => line.text) };
  } catch (err) {
    logger.warn('dispatch.licence_unread', { businessId, error: err.message });
    return { active: false, words: [] };
  }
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

/** What the requester last paid this business, for "you paid them $180 last fall": or null. Never throws. */
async function lastPaid(userId, businessId, record) {
  try {
    const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('total_cents, paid_at, line_items, quote_id')
      .eq('business_user_id', businessId).eq('recipient_user_id', userId).eq('status', 'paid')
      .order('paid_at', { ascending: false }).limit(1);
    if (error) throw error;
    const invoice = data?.[0];
    const cents = Number(invoice?.total_cents) || Number(record?.paid_cents) || 0;
    const at = invoice?.paid_at || record?.last_paid_at || null;
    if (!cents || !at) return null;
    const title = String(invoice?.line_items?.[0]?.description || '').replace(/^Deposit for /, '').slice(0, 120) || null;
    return { last_paid_cents: cents, last_paid_text: money(cents), last_paid_at: new Date(at).toISOString(), job_title: title };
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
 * @returns {Promise<{ candidates: object[], rebook: object|null }>} candidates as CandidatePreviewDTO (kind 'business');
 *   `rebook` is the one among them they have paid before for this kind of work (or asked for), or null
 */
async function poolC({ userId, home, category, licenseRequired, rebookBusinessId = null, only = null }) {
  const trade = trades.tradeOf(category);
  if (!trade || trade.key === 'buy_item' || !Number.isFinite(home?.lat) || !Number.isFinite(home?.lon)) return { candidates: [], rebook: null };
  const wanted = only ? new Set(only.map((id) => String(id).toLowerCase())) : null;
  const asked = rebookBusinessId ? String(rebookBusinessId).toLowerCase() : null;

  let rows = await nearby(home, asked || wanted ? REBOOK_RADIUS_MILES : RADIUS_MILES);
  const idOf = (row) => String(row.business_user_id).toLowerCase();
  if (wanted) rows = rows.filter((row) => wanted.has(idOf(row)));
  if (!rows.length) return { candidates: [], rebook: null };

  const ids = rows.map((row) => row.business_user_id);
  const [blocked, own, paid] = await Promise.all([blockedUserIds(userId), ownBusinesses(userId, ids), paidBefore(userId, ids)]);
  const blockedIds = new Set([...blocked].map((id) => String(id).toLowerCase()));
  rows = rows.filter((row) => !blockedIds.has(idOf(row)) && !own.has(idOf(row)));
  const here = await workedHere(home.id, rows.filter((row) => paid.has(idOf(row))).map((row) => row.business_user_id), trade);

  // What a business says it does: its categories, its name and the start of its description.
  const says = (row) => trades.businessDoes(trade.key, [...(row.categories || []), row.name, String(row.description || '').slice(0, 300)]);
  const far = (row) => Number(row.distance_meters) > RADIUS_MILES * MILE;
  let matches = rows.map((row) => {
    const id = idOf(row);
    const rebook = id === asked ? Boolean(paid.get(id)) : false;
    return { row, id, paid: paid.get(id) || null, rebookAsked: rebook, fits: says(row) || here.has(id) };
  // A business farther than the usual range is only there because they asked to rebook it (and have paid it before).
  }).filter((entry) => entry.rebookAsked || (!far(entry.row) && (entry.fits || (wanted && !licenseRequired && entry.paid))));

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
  const licences = await Promise.all(toCheck.map((entry) => licenceOf(entry.row.business_user_id)));
  toCheck.forEach((entry, index) => {
    entry.licensed = licences[index].active;
    // A licence that names the trade counts as the business saying so.
    if (!entry.fits && trades.businessDoes(trade.key, licences[index].words)) entry.fits = true;
  });
  if (licenseRequired) matches = toCheck.filter((entry) => entry.licensed);
  matches.sort(rank);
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
  return { candidates, rebook: rebook && rebook.paid_before ? rebook : null };
}

/**
 * Which of these businesses the requester may ask for this job right now (route time): the same rules as the list,
 * for exactly these ids. Answers the ids that passed, in the order asked.
 */
async function eligible({ userId, home, category, licenseRequired, businessIds, rebookBusinessId = null }) {
  const { candidates } = await poolC({ userId, home, category, licenseRequired, rebookBusinessId, only: businessIds });
  const passed = new Set(candidates.map((candidate) => String(candidate.business.id).toLowerCase()));
  return businessIds.filter((id) => passed.has(String(id).toLowerCase()));
}

module.exports = { poolC, eligible, distanceOf, licenceOf, RADIUS_MILES };
