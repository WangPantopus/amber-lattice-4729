'use strict';

// Read-only admission for one ordinary saved-search alert. The caller must independently
// match a current search to the shown area and enforce consent, channels and deduplication.
const { hasOrdinaryTiming } = require('../urgentFanoutService');
const { isDeepStrictEqual } = require('node:util');
const db = require('../../config/supabaseAdmin');
const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');
const { isIsoTime, isUuid } = require('../../utils/pagingValues');
const parsePoint = require('../../utils/parsePostGISPoint');
const { gigShownPoint } = require('../../utils/locationPrivacy');
const { clinicalDirectoryOnly: directoryOnly } = require('../../utils/clinicalDirectory');
const { typedWords } = require('../../utils/typedWords');
const { checkHomePermission } = require('../../utils/homePermissions');
const { getActiveMembership, hasPermission } = require('../../utils/businessPermissions');
const { canonicalGigCategory, VALID_CATEGORIES } = require('../magicTaskService');
const { tellsTooMuch } = require('../publicSearchPages');
const eligibility = require('../gigEligibility');
const { needsOtherLicenseReview } = require('../dispatch/trades');

const COLUMNS = [
  'id, status, updated_at, scope_version, undo_expires_at, deadline, scheduled_start, schedule_end_at, time_window_end',
  'user_id, created_by, beneficiary_user_id, accepted_by, cancelled_at, origin_mode, origin_home_id',
  'visibility_scope, location_precision, reveal_policy, exact_location, task_format, preferred_helper_id',
  'time_window_start, source_flow, source_type, source_id, ref_listing_id, ref_post_id, remote_details',
  'is_urgent, starts_asap, response_window_minutes, urgent_details, engagement_mode, task_archetype, care_details',
  'service_type, pricing_notes, language_preference, title, scope_description, special_instructions, access_notes',
  'pickup_notes, dropoff_notes, tags, required_tools',
  'items, logistics_details, event_details, requires_insurance, price, pay_type, schedule_type, requirements',
  eligibility.LICENCE_COLUMNS,
].join(', ');

const timestamp = value => isIsoTime(value) && /(?:Z|[+-]\d\d:\d\d)$/.test(value);
const live = gig => [gig.deadline, gig.scheduled_start, gig.schedule_end_at, gig.time_window_end,
  gig.time_window_end === null ? gig.time_window_start : null,
  gig.event_details?.shiftStart ?? null, gig.event_details?.shiftEnd ?? null]
  .every(at => at === null || (timestamp(at) && Date.parse(at) > Date.now()));

// A Task can be finished and still count as a post. A private visit never
// counts, even after an invitation expires or the series itself is removed.
function withoutPrivateVisits(query) {
  return query
    .is('direct_invite_status', null).is('direct_invite_expires_at', null)
    .is('direct_invite_counter', null).is('series_id', null).is('series_occurrence_index', null);
}

function countPostedTasks(userId, since) {
  const { onlyReleasedGigs } = require('../gigSides');
  const posts = db.from('Gig').select('id', { count: 'exact', head: true })
    .eq('user_id', userId).gte('created_at', since);
  return withoutPrivateVisits(onlyReleasedGigs(posts));
}

async function released({ gigId, scopeVersion, expectedCutoff }) {
  // Compare the exact database timestamp too. JavaScript dates lose sub-millisecond changes.
  const query = withoutPrivateVisits(db.from('Gig').select(COLUMNS))
    .eq('id', gigId).eq('status', 'open').eq('scope_version', scopeVersion)
    .is('accepted_by', null).is('cancelled_at', null);
  // Only the existing Classic path has immediate posts. Never treat an
  // omitted or stale deadline as permission to alert during Undo.
  const classic = expectedCutoff === null;
  const { data, error } = await (classic
    ? query.eq('source_flow', 'classic').is('undo_expires_at', null)
    : query.eq('undo_expires_at', expectedCutoff).lte('undo_expires_at', 'now')).maybeSingle();
  if (error) throw new Error('Could not read Task publication');
  if (!data || data.id !== gigId || data.status !== 'open' || data.scope_version !== scopeVersion
    || data.accepted_by !== null || data.cancelled_at !== null || !live(data)) return null;
  return data;
}

// Only the ordinary city audience has enough context here. In particular a radius-limited
// audience needs the matching search center, and a hidden or remote place is not a local match.
const ORDINARY_KINDS = new Set([null, 'general', 'quick_help', 'delivery_errand', 'home_service', 'event_shift', 'pro_service_quote']);
function ordinary(gig) {
  if (gig.visibility_scope !== 'city' || !['in_person', 'drop_off'].includes(gig.task_format)
    || !['approx_area', 'neighborhood_only'].includes(gig.location_precision)
    || !['after_assignment', 'never_public'].includes(gig.reveal_policy)
    || !['home', 'address', 'current'].includes(gig.origin_mode)
    || (gig.origin_mode === 'home' && !gig.origin_home_id)
    || gig.preferred_helper_id !== null || gig.care_details !== null || gig.remote_details !== null
    || !['classic', 'magic'].includes(gig.source_flow) || gig.source_type !== null || gig.source_id !== null
    || gig.ref_listing_id !== null || gig.ref_post_id !== null
    || !ORDINARY_KINDS.has(gig.task_archetype)
    || !hasOrdinaryTiming(gig)
    || gig.requires_insurance !== false || typeof gig.requires_license !== 'boolean') return false;

  if (typeof gig.title !== 'string' || !gig.title.trim() || typeof gig.description !== 'string' || !gig.description.trim()
    || !Array.isArray(gig.items) || !gig.items.every(item => typeof item?.name === 'string'
      && (item.budgetCap == null || item.budgetCap === '' ||
        (['string', 'number'].includes(typeof item.budgetCap) && /^\d+(?:\.\d{1,2})?$/.test(String(item.budgetCap)))))
    || !Array.isArray(gig.tags) || !Array.isArray(gig.required_tools)) return false;
  const category = canonicalGigCategory(gig.category);
  if (!VALID_CATEGORIES.includes(category) || ['Child Care', 'Home Inspector'].includes(category)) return false;
  const point = parsePoint(gig.exact_location);
  return Boolean(point && Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90
    && Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180
    && (point.latitude !== 0 || point.longitude !== 0) && gigShownPoint(point, gig));
}

// Only authored words, in order. Never forward a row, address, identifier or attachment.
function authored(gig) {
  const words = [gig.title, gig.description, gig.scope_description, gig.special_instructions, gig.access_notes,
    gig.pickup_notes, gig.dropoff_notes, gig.pricing_notes, gig.license_type, gig.service_type, gig.language_preference,
    ...gig.tags, ...gig.required_tools];
  for (const item of gig.items) words.push(item.name, item.notes, item.preferredStore);
  const logistics = gig.logistics_details;
  const event = gig.event_details;
  words.push(logistics?.vehicleType, ...(logistics?.toolsNeeded || []), logistics?.accessInstructions,
    event?.dressCode, event?.venueDetails, gig.category);
  return words.filter(text => typeof text === 'string' && text.trim());
}

async function ordinaryWork(gig, clinicalDirectoryOnly, question) {
  const words = authored(gig);
  if (question !== undefined) {
    if (typeof question !== 'string' || !question.trim() || tellsTooMuch(question.normalize('NFKC'))) return false;
    // Read the service noun at the end of a question like the existing "haul away".
    // Keep the message itself, other fields and sentence boundaries intact.
    words.push(question.replace(/\bhaul[-\u2010\u2011]away(?=[ \t]*(?:[?.!,]|$))/gi, 'haul away'));
  }
  if (await clinicalDirectoryOnly(...words) !== false
    || tellsTooMuch([gig.title, gig.description, gig.scope_description].join(' '))) return false;
  // Separate fields can accidentally form an exempt phrase when joined.
  // A title ending in "haul" must not mask "Away for two weeks" in the description.
  for (const word of words) {
    if (suggestsAbsence(word) || await clinicalDirectoryOnly(word) !== false) return false;
  }
  const work = words.join(' ').normalize('NFKC');
  if (suggestsAbsence(work) || needsOtherLicenseReview(work)) return false;
  if (/\b(?:baby[\s-]*sit\w*|nann(?:y|ies)|(?:child|elder|senior|patient|personal|respite)[\s-]*care|care[\s-]*giv\w*)\b/i.test(work)
    || /\b(?:(?:home|house|property)[\s-]*inspect\w*|inspect\w* (?:my |our |this |a |the )?(?:home|house|property))\b/i.test(work)) return false;
  return work;
}

async function authorized(gig, recipientId) {
  const owner = gig.user_id;
  const actor = gig.created_by;
  if (!isUuid(owner) || !isUuid(actor) || [owner, actor].includes(recipientId)
    || (gig.beneficiary_user_id !== null && gig.beneficiary_user_id !== owner)) return false;

  const { data, error } = await db.from('User').select('id, account_type')
    .in('id', [...new Set([owner, actor, recipientId])]);
  if (error || !Array.isArray(data)) return false;
  const kinds = new Map(data.map(row => [row.id, row.account_type]));
  if (kinds.get(actor) !== 'individual' || kinds.get(recipientId) !== 'individual') return false;
  if (owner !== actor) {
    if (kinds.get(owner) !== 'business' || gig.beneficiary_user_id !== owner
      || await hasPermission(owner, actor, 'gigs.post', { throwOnError: true }) !== true
      || await getActiveMembership(owner, recipientId, { throwOnError: true }) !== null) return false;
  }
  return permittedPoster(gig);
}

async function permittedPoster(gig) {
  const actor = gig.created_by;
  if (gig.origin_home_id !== null) {
    if (!isUuid(gig.origin_home_id)) return false;
    const home = await db.from('Home').select('id, home_status').eq('id', gig.origin_home_id).maybeSingle();
    if (home.error || home.data?.home_status !== 'active'
      || (await checkHomePermission(gig.origin_home_id, actor, 'home.view')).hasAccess !== true) return false;
  }
  return await eligibility.adultRefusal(actor, 'post a task') === null;
}

// Do not announce that a household will be empty. Preserve ordinary removal
// requests such as “haul away the leaves” while still checking the rest.
function suggestsAbsence(text) {
  // Strip only uninterrupted removal phrases. Erasing punctuation first
  // would also erase the start of "Need a junk haul. Away until Friday."
  const words = text.normalize('NFKC').toLowerCase().replace(/\p{Cf}/gu, '')
    .replace(/\b(?:haul|take|carry|throw|cart)(?:[ \t]+(?:it|them))?[ \t]+away\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ');
  return /\b(?:away|out of (?:town|the country)|house ?sit\w*|(?:on|during|for) (?:our |my |a )?(?:vacation|holiday|trip))\b/.test(words)
    || /\b(?:we|i)(?: re| m| are| am| ll be| will be) (?:gone|not (?:at )?home|not there)\b/.test(words)
    || /\b(?:aren ?t|isn ?t|ain ?t|not) (?:at home|home|there)\b/.test(words)
    || /\b(?:won ?t|will not|can ?t|cannot|not going to|not gonna) be (?:at home|home|there)\b/.test(words)
    || /\b(?:no ?(?:one|body)|none of us)(?: is| s| will be| is going to be)? (?:at home|home|there|in)\b/.test(words)
    || /\b(?:(?:vacant|empty|unoccupied) (?:house|home|apartment)|(?:house|home|apartment) (?:is|will be|s) (?:vacant|empty|unoccupied))\b/.test(words);
}

function intakeChecks(gigId, withOffers = false) {
  return [
    // Suppress outreach as soon as an offer or checkout can be in flight. Do not
    // infer expiry, rejection or release from an open Task alone.
    // `withOffers`: for a business the task was already shown to, an offer still waiting for an answer is no end.
    db.from('GigBid').select('id').eq('gig_id', gigId)
      .in('status', [...(withOffers ? [] : ['pending', 'countered']), 'pending_payment', 'accepted']).limit(1),
    db.from('GigPaymentAcceptance').select('id').eq('gig_id', gigId)
      .in('state', ['initializing', 'pending', 'canceling']).limit(1),
    // A Home conversion has a receipt even when origin_home_id is null. It needs its own release rules.
    db.from('HomeTaskGigReceipt').select('gig_id').eq('gig_id', gigId).limit(1),
  ];
}

// The current poster may ask a business about an ordinary Task. Keep the
// loaded snapshot inside the service. It contains private fields.
async function inquiryTask(gigId, actorId, version, question, { withOffers = false } = {}) {
  if (isLaunchFeatureEnabled('open_gigs') !== true || !isUuid(gigId) || !isUuid(actorId)) return null;
  const { data: row, error } = await db.from('Gig').select('scope_version, undo_expires_at')
    .eq('id', gigId).eq('user_id', actorId).eq('created_by', actorId).eq('status', 'open').maybeSingle();
  if (error) throw error;
  if (!row || !Number.isSafeInteger(row.scope_version) || row.scope_version < 1
    || (version != null && row.scope_version !== version)) return null;

  const key = { gigId, scopeVersion: row.scope_version, expectedCutoff: row.undo_expires_at };
  const gig = await released(key);
  if (!gig || !gig.updated_at || gig.user_id !== actorId || gig.created_by !== actorId
    || (gig.beneficiary_user_id !== null && gig.beneficiary_user_id !== actorId) || !ordinary(gig)) return null;
  const { data: actor, error: unread } = await db.from('User').select('id').eq('id', actorId)
    .eq('account_type', 'individual').maybeSingle();
  if (unread) throw unread;
  if (!actor || !(await permittedPoster(gig)) || !(await openForQuestions(gigId, withOffers))) return null;
  const work = await ordinaryWork(gig, require('../../utils/clinicalDirectory').clinicalDirectoryOnly, question);
  if (!work) return null;
  return {
    category: gig.category, title: gig.title, description: gig.description, work,
    scopeVersion: key.scopeVersion, updatedAt: gig.updated_at, licences: eligibility.licencesNeeded(gig),
    point: gigShownPoint(parsePoint(gig.exact_location), gig),
    shown: { price: gig.price, pay_type: gig.pay_type, schedule_type: gig.schedule_type, scheduled_start: gig.scheduled_start,
      time_window_start: gig.time_window_start, time_window_end: gig.time_window_end },
    excludes: businessId => excluded(gig, businessId, false),
    current: async () => isDeepStrictEqual(gig, await released(key)) && await openForQuestions(gigId, withOffers)
      && isLaunchFeatureEnabled('open_gigs') === true,
  };
}

async function openForQuestions(gigId, withOffers) {
  const reads = await Promise.all(intakeChecks(gigId, withOffers));
  if (reads.some(({ error, data }) => error || !Array.isArray(data))) throw new Error('Task availability unavailable');
  return reads.every(({ data }) => data.length === 0);
}

// Query the two parties directly. A cached or truncated block list cannot prove absence.
async function excluded(gig, recipientId, checkIntake = true) {
  const posters = [...new Set([gig.user_id, gig.created_by])];
  const reads = await Promise.all([
    db.from('UserBlock').select('id').eq('blocker_user_id', recipientId).in('blocked_user_id', posters).limit(1),
    db.from('UserBlock').select('id').in('blocker_user_id', posters).eq('blocked_user_id', recipientId).limit(1),
    db.from('dismissed_gigs').select('gig_id').eq('gig_id', gig.id).eq('user_id', recipientId).limit(1),
    db.from('GigBid').select('id').eq('gig_id', gig.id).eq('user_id', recipientId)
      .eq('status', 'withdrawn').gte('withdrawn_at', new Date(Date.now() - 5 * 60_000).toISOString()).limit(1),
    ...(checkIntake ? intakeChecks(gig.id) : []),
  ]);
  if (reads.some(({ data, error }) => error || !Array.isArray(data) || data.length !== 0)) return true;
  const { data, error, count } = await db.from('user_hidden_categories')
    .select('category', { count: 'exact' }).eq('user_id', recipientId);
  return Boolean(error || !Array.isArray(data) || count !== data.length
    || data.some(row => canonicalGigCategory(row.category) === canonicalGigCategory(gig.category)));
}

function releaseKey({ gigId, scopeVersion, expectedCutoff }) {
  if (isLaunchFeatureEnabled('open_gigs') !== true || !isUuid(gigId)
    || !Number.isSafeInteger(scopeVersion) || scopeVersion < 1
    || (expectedCutoff !== null && (!timestamp(expectedCutoff) || Date.parse(expectedCutoff) > Date.now()))) return null;
  return { gigId: gigId.toLowerCase(), scopeVersion, expectedCutoff };
}

/** Boolean only. No send, release, claim or reservation. The directory guard is a trusted server function. */
async function mayAlert(input) {
  try {
    const { recipientId, clinicalDirectoryOnly } = input;
    const key = releaseKey(input);
    if (!key || typeof clinicalDirectoryOnly !== 'function' || !isUuid(recipientId)) return false;
    const recipient = recipientId.toLowerCase();
    const gig = await released(key);
    if (!gig || !ordinary(gig)) return false;
    const work = await ordinaryWork(gig, clinicalDirectoryOnly);
    if (!work) return false;
    if (!(await authorized(gig, recipient)) || await excluded(gig, recipient)) return false;
    const trade = { id: gig.id, category: gig.category, title: gig.title, description: work,
      requires_license: gig.requires_license, license_type: gig.license_type };
    if (await eligibility.takeRefusal(recipient, trade) !== null
      || await eligibility.payeeRefusal(recipient) !== null) return false;

    // Title, price and audience edits need not advance scope_version. Reject any change during these reads.
    const latest = await released(key);
    return isDeepStrictEqual(gig, latest) && live(latest) && isLaunchFeatureEnabled('open_gigs') === true;
  } catch {
    return false;
  }
}

// Group by recipient across page breaks. Seek on both UUIDs, since several
// searches for one person can straddle a page and pauses can remove rows.
async function* activeSearches(point, recipient) {
  let cursor;
  for (;;) {
    // Even the largest saved radius (100 miles) fits this latitude band.
    // The precise check below uses the shown point and each search's radius.
    let query = db.from('GigSavedSearch')
      .select('id, user_id, name, category, search, min_price, max_price, schedule_type, pay_type, latitude, longitude, radius_miles')
      .eq('notify', true)
      .gte('latitude', point.latitude - 100 / 69).lte('latitude', point.latitude + 100 / 69)
      .order('user_id').order('id').limit(200);
    if (recipient) query = query.eq('user_id', recipient);
    if (cursor) {
      const { user_id: user, id } = cursor;
      query = query.or(`user_id.gt.${user},and(user_id.eq.${user},id.gt.${id})`);
    }
    const { data, error } = await query;
    if (error || !Array.isArray(data)) throw new Error('Could not read Task searches');
    if (!data.length) return; // A server can return fewer rows than requested.
    for (const row of data) {
      if (!isUuid(row.id) || !isUuid(row.user_id) || (recipient && row.user_id !== recipient)
        || (cursor && (row.user_id < cursor.user_id || (row.user_id === cursor.user_id && row.id <= cursor.id)))) {
        throw new Error('Invalid Task search page');
      }
      cursor = row;
      yield row;
    }
  }
}

function matchesSearch({ name, id, user_id, ...criteria }, task, point, matches) {
  const { category, search, latitude, longitude, radius_miles: radius } = criteria;
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180
    || !(radius > 0 && radius <= 100) || (search && !typedWords(search).length)) return false;
  const fields = [name, search, category];
  if (directoryOnly(...fields) || fields.some(field => directoryOnly(field))) return false;
  return matches(criteria, task, point.latitude, point.longitude) === true;
}

/**
 * Internal candidates only. Pass the existing savedSearchAlertService.matches
 * predicate. To recheck one person, supply recipientId. The delivery owner
 * still checks current consent, throttle, channels and claim before sending.
 */
async function* savedSearchAudience(input, matches) {
  const key = input && releaseKey(input);
  if (!key || typeof matches !== 'function') return;
  if (Object.hasOwn(input, 'recipientId') && !isUuid(input.recipientId)) return;
  const gig = await released(key);
  if (!gig || !ordinary(gig)) return;
  const words = authored(gig);
  if (directoryOnly(...words) || words.some(word => directoryOnly(word))) return;
  const point = gigShownPoint(parsePoint(gig.exact_location), gig);
  const { title, description, category, tags, price, schedule_type, pay_type } = gig;
  const task = { title, description, category, tags, price, schedule_type, pay_type };
  let previous;
  for await (const row of activeSearches(point, input.recipientId?.toLowerCase())) {
    const recipientId = row.user_id;
    if (recipientId === previous || !matchesSearch(row, task, point, matches)) continue;
    previous = recipientId;
    if (!(await mayAlert({ ...key, recipientId, clinicalDirectoryOnly: directoryOnly }))) continue;

    // Re-read the whole person's choices after eligibility checks. A paused
    // or removed row must not grant contact through another, unrelated alert.
    const searchIds = [];
    for await (const current of activeSearches(point, recipientId)) {
      if (matchesSearch(current, task, point, matches)) searchIds.push(current.id);
    }
    if (!isDeepStrictEqual(gig, await released(key)) || isLaunchFeatureEnabled('open_gigs') !== true) return;
    if (searchIds.length) yield { recipientId, searchIds };
  }
}

module.exports = { mayAlert, savedSearchAudience, inquiryTask, countPostedTasks };
