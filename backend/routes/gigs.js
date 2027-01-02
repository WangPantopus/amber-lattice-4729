const express = require('express');
const { isDeepStrictEqual } = require('node:util');
const { createHash } = require('node:crypto');
const router = express.Router();
const supabase = require('../config/supabase');
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const { requireAdmin } = verifyToken;
const validate = require('../middleware/validate');
const { samePress, forgetPresses, answerOnce } = require('../middleware/samePress');
const Joi = require('joi');
const { serverUtcForm } = require('../utils/echoedTimestamps');
const { getRequestSessionScope, requireExpectedSessionScope } = require('../utils/requestSessionScope');
const logger = require('../utils/logger');
const { emitPrivateGigUpdate } = require('../socket/chatSocketio');
const {
  createNotification,
  createBulkNotifications,
  notifyBidReceived,
  notifyBidAccepted,
} = require('../services/notificationService');
const {
  hasPermission,
  getBusinessIdsWithPermissions,
} = require('../utils/businessPermissions');
const { GIG_LIST } = require('../utils/columns');
const { addOnce, idFrom } = require('../utils/sentTwice');
const { postedOnce, wasPosted } = require('../services/gig/postedOnce');
const gigAnswers = require('../services/gigAnswers');
const {
  careDetailsSchema,
  logisticsDetailsSchema,
  remoteDetailsSchema,
  urgentDetailsSchema,
  eventDetailsSchema,
  gigAmountSchema,
  gigScheduleError,
} = require('../utils/moduleSchemas');
const stripeService = require('../stripe/stripeService');
const blockService = require('../services/blockService');
const { canActAsBusiness, canReplyAsBusiness, onBusinessSide } = require('../services/chatBusinessAccess');
const { typedWords, holdingWords } = require('../utils/typedWords');
const { publicPayment, payeePayment, publicGigFee } = require('../stripe/gigPaymentProof');
const paidGigAcceptance = require('../services/gigPaymentAcceptance');
const gigStop = require('../services/gigStopService');
const gigEligibility = require('../services/gigEligibility');
const gigPriceRules = require('../services/gigPriceRules');
const gigBidList = require('../services/gigBidList');
const jobScope = require('../services/deals/scope');
const takeHome = require('../services/deals/takeHome');
const compareBids = require('../services/deals/compare');
const dealReserve = require('../services/deals/reserve');
const taskBooking = require('../services/deals/spend/taskBooking');
const taskAddress = require('../services/taskAddress');
const needNow = require('../services/needNow');
const badges = require('../services/deals/badge');
const dealStore = require('../services/deals/store');
const dealInstructions = require('../services/deals/instructions');
const { DealError, scopeOn, scopeRoute, dealRoute, dealsOn } = require('../services/deals/switches');
const { tellOutdated } = require('../services/deals/outdated');
const dealTalks = require('../services/deals/talk/talks');
const { gigZone } = require('../services/deals/places');
const { dealQuestionLimiter, taskProblemLimiter } = require('../middleware/rateLimiter');
const { getGigOwnerAccess, sideOf, isPrivateVisit, getGigOwnerNotificationRecipients, tellPoster, releasedGig, releasedGigs, gigForViewer, withoutInviteAndSeries, withoutRequests } = require('../services/gigSides');
const { dollars } = require('../services/deals/words');
const { getUserExclusions, applyUserExclusions, excludeUserOwnedGigs, excludeBlockedPosters } = require('../services/gig/gigExclusions');
const gigNewPrice = require('../services/gigNewPrice');
const taskFee = require('../services/taskFee');
const { resolveGigPrecision, applyLocationPrecision } = require('../utils/locationPrivacy');
const { PAYMENT_STATES, getPaymentStateInfo } = require('../stripe/paymentStateMachine');
const browseCache = require('../services/gig/browseCacheService');
const affinityService = require('../services/gig/affinityService');
const rankingService = require('../services/gig/rankingService');
const optionalAuth = require('../middleware/optionalAuth');
const homeTaskGigService = require('../services/homeTaskGigService');
const gigPricingService = require('../services/gig/gigPricingService');
const { canonicalGigCategory, VALID_CATEGORIES } = require('../services/magicTaskService');
const liveCards = require('../services/liveCards');
const { hasOrdinaryTiming } = require('../services/urgentFanoutService');
const { alertMatchingSavedSearches } = require('../services/savedSearchAlertService');
const { haversineMiles } = require('../utils/geo');
const { hasUsableCoordinates } = require('../services/seederProvisioningService');
const { checkHomePermission } = require('../utils/homePermissions');
const {
  serializeGigAuthorForViewer,
  serializeLocalProfileForViewer,
  serializeUserAsLocalIdentity,
} = require('../serializers/identitySerializers');
const {
  hydrateListingCreatorIdentities,
  hydrateTaskPeople,
  loadTaskPersonName,
  loadTaskPosterFields,
  serializeTaskPerson,
  withoutAccountPoster,
} = require('../utils/listingCreatorIdentity');
const { isWritten, namingFor, shownName } = require('../utils/shownNames');
const { chosenUsernameOrNull } = require('../utils/personalUsername');
const { checkedSearchPeople } = require('../services/personSearch');

// ============ HELPERS ============

const stopActions = ['cancel', 'reopen_bidding', 'worker_release', 'close'];
const stopCommandSchema = Joi.object({
  requestId: Joi.string().uuid().required(),
  action: Joi.string().valid(...stopActions).required(),
  expectedActorId: Joi.string().uuid().required(),
  expectedSessionScope: Joi.string().pattern(/^[a-f0-9]{64}$/).required(),
  expectedTerms: Joi.object().min(1).required(),
  reason: Joi.string().valid('changed_plans', 'found_someone_else', 'too_expensive', 'emergency', 'other',
    'schedule_conflict', 'unable_to_complete', 'safety_concern', 'bigger_than_described').allow(null).default(null),
  reasonNote: Joi.when('reason', { is: 'other', then: Joi.string().min(1).max(1000).allow(null), otherwise: Joi.valid(null) }),
  reasonNoteHash: Joi.when('reason', { is: 'other', then: Joi.string().pattern(/^[a-f0-9]{64}$/).allow(null), otherwise: Joi.valid(null) }),
  rollbackMode: Joi.string().valid('payment_setup_aborted').allow(null).default(null),
  // A person looks at the late fee before it is charged (docs/product/deal-agent/09-commitment-contract.md, section 11.2).
  askAboutFee: Joi.boolean().default(false),
});
function stopError(res, error) {
  return res.status(error.statusCode || 503).json({ code: error.code || 'STOP_UNKNOWN',
    error: error.statusCode ? error.message : 'The stop request could not be checked. Keep its request ID and retry.',
    ...(error.code === 'STOP_ACTIVE' ? { activeRequestId: error.activeRequestId } : {}) });
}
function stopCommand(routeAction = null) {
  return async (req, res) => {
    const parsed = stopCommandSchema.validate(routeAction ? { ...req.body, action: routeAction } : req.body, { convert: false });
    if (parsed.error || (routeAction && req.body?.action && req.body.action !== routeAction)) {
      return res.status(409).json({ code: 'STOP_TERMS_REQUIRED', error: 'Refresh the stop preview before continuing.' });
    }
    if (parsed.value.expectedActorId !== req.user.id) return res.status(409).json({ code: 'SESSION_SCOPE_CHANGED', error: 'Your account changed. Reopen the task.' });
    // Android echoes the preview's acceptedAt with Z for +00:00; the frozen terms compare as text.
    if (typeof parsed.value.expectedTerms.acceptedAt === 'string') {
      parsed.value.expectedTerms = { ...parsed.value.expectedTerms, acceptedAt: serverUtcForm(parsed.value.expectedTerms.acceptedAt) };
    }
    if (!requireExpectedSessionScope({ user: req.user, session: req.session, cookies: req.cookies,
      headers: { ...req.headers, 'x-pantopus-session-scope': parsed.value.expectedSessionScope } }, res, { required: true })) return;
    try {
      const scope = getRequestSessionScope(req);
      const progress = await gigStop.execute({ gigId: req.params.gigId || req.params.id,
        actorId: scope.actor_id, sessionScope: scope.session_scope, user: req.user, ...parsed.value });
      if (progress.status === 'completed') emitGigUpdate(req, req.params.gigId || req.params.id, 'status-change');
      return res.status(progress.status === 'completed' ? 200 : 202).json({ ...progress, actorId: scope.actor_id, sessionScope: scope.session_scope });
    } catch (error) { return stopError(res, error); }
  };
}

function bindGigPaymentSnapshot(query, gig) {
  let scoped = query.eq('user_id', gig.user_id).eq('price', gig.price);
  scoped = gig.payment_id ? scoped.eq('payment_id', gig.payment_id) : scoped.is('payment_id', null);
  scoped = gig.accepted_by ? scoped.eq('accepted_by', gig.accepted_by) : scoped.is('accepted_by', null);
  // A free task can return to the same worker with identical payment terms.
  // Bind this assignment's timestamp as well as its worker and payment.
  return gig.accepted_at ? scoped.eq('accepted_at', gig.accepted_at) : scoped.is('accepted_at', null);
}

const START_TERM_FIELDS = ['expectedAcceptedAt', 'expectedPrice', 'expectedPaymentId'];
const startTermsSchema = Joi.object({
  expectedAcceptedAt: Joi.string().isoDate().allow(null),
  expectedPrice: Joi.number().min(0).allow(null),
  expectedPaymentId: Joi.string().max(200).allow(null),
});

// Displayed assignment terms a caller may send with POST /:gigId/start. Returns
// null when none were sent (existing behavior), false when malformed. When any
// field is present every field is bound; an absent field means the screen
// displayed no value for it.
function parseExpectedStartTerms(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const provided = START_TERM_FIELDS.filter(field => Object.prototype.hasOwnProperty.call(body, field));
  if (provided.length === 0) return null;
  const { value, error } = startTermsSchema.validate(
    Object.fromEntries(provided.map(field => [field, body[field]])), { convert: true });
  if (error) return false;
  return Object.fromEntries(START_TERM_FIELDS.map(field => [field, value[field] ?? null]));
}

function sameTimestamp(left, right) {
  if (left == null || right == null) return left == null && right == null;
  const a = Date.parse(left), b = Date.parse(right);
  return Number.isFinite(a) && Number.isFinite(b) ? a === b : String(left) === String(right);
}

function matchesExpectedStartTerms(gig, terms) {
  const price = gig.price == null ? null : Number(gig.price);
  const expectedPrice = terms.expectedPrice == null ? null : Number(terms.expectedPrice);
  const paymentId = gig.payment_id == null ? null : String(gig.payment_id);
  return sameTimestamp(gig.accepted_at, terms.expectedAcceptedAt)
    && (price == null ? expectedPrice == null : price === expectedPrice)
    && (paymentId == null ? terms.expectedPaymentId == null : paymentId === String(terms.expectedPaymentId));
}

function matchesWorkerStart(gig, userId) {
  return gig?.status === 'in_progress' && String(gig.accepted_by) === String(userId)
    && typeof gig.started_at === 'string' && Number.isFinite(Date.parse(gig.started_at));
}

function matchesWorkerCompletion(gig, userId, proof) {
  return gig?.status === 'completed' && String(gig.accepted_by) === String(userId)
    && typeof gig.worker_completed_at === 'string' && Number.isFinite(Date.parse(gig.worker_completed_at))
    && (gig.completion_note ?? null) === proof.completion_note
    && isDeepStrictEqual(gig.completion_photos ?? [], proof.completion_photos)
    && isDeepStrictEqual(gig.completion_checklist ?? [], proof.completion_checklist);
}

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif)(\?.*)?$/i;
const unavailableGigFeatureTables = new Set();
const GIG_START_REMINDER_TYPE = 'gig_start_reminder';
const GIG_START_REMINDER_COOLDOWN_MS = 15 * 60 * 1000;
const METERS_PER_MILE = 1609.34;
const DEFAULT_BROWSE_RADIUS_MILES = 100;
const MAX_BROWSE_RADIUS_MILES = 25000;
const DEFAULT_BROWSE_RADIUS_METERS = Math.round(DEFAULT_BROWSE_RADIUS_MILES * METERS_PER_MILE);
const MIN_BROWSE_RADIUS_METERS = 500;
const MAX_BROWSE_RADIUS_METERS = Math.round(MAX_BROWSE_RADIUS_MILES * METERS_PER_MILE);

/**
 * Extract the first image URL from an attachments array.
 * Returns a single URL string or null.
 */
function extractFirstImage(attachments) {
  if (!Array.isArray(attachments)) return null;
  for (const url of attachments) {
    if (typeof url === 'string' && IMAGE_EXT_RE.test(url)) return url;
  }
  return null;
}

function isMissingTableError(error, tableName) {
  const message = String(error?.message || '').toLowerCase();
  return (
    error?.code === 'PGRST205' ||
    message.includes(`relation "${String(tableName).toLowerCase()}" does not exist`) ||
    message.includes('could not find the table')
  );
}

function logMissingGigFeatureTableOnce(tableName, feature) {
  const key = `${tableName}:${feature}`;
  if (unavailableGigFeatureTables.has(key)) return;
  unavailableGigFeatureTables.add(key);

  logger.warn('Gig feature table unavailable; database migration likely not applied', {
    tableName,
    feature,
  });
}

/**
 * Try to extract userId from an optional Authorization header.
 * Returns userId string or null. Never throws, never blocks on failure.
 */
async function extractOptionalUserId(req) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice(7);
    const supabaseClient = require('../config/supabase');
    const { data } = await supabaseClient.auth.getUser(token);
    return data?.user?.id || null;
  } catch {
    return null;
  }
}

// On an open task, a withdrawn, rejected or expired bid is history. Keep
// checkout holds and the legacy spelling of accepted bids in the live total.
const HELD_OFFERS = ['pending_payment', 'accepted', 'assigned'];
const LIVE_OFFER_STATUSES = ['pending', 'countered', ...HELD_OFFERS];

function countUnavailable(res) {
  return res.status(503).json({ error: 'Could not check offers. Please try again.' });
}

async function displayedBids(gigs, withBidders = false) {
  const ids = (gigs || []).map((gig) => gig.id).filter(Boolean);
  if (!ids.length) return [];
  const open = new Set(gigs.filter((gig) => gig.status === 'open').map((gig) => gig.id));
  const fields = withBidders ? 'id, gig_id, status, expires_at, bid_amount, user_id, created_at' : 'id, gig_id, status, expires_at';
  const at = Date.now();
  const rows = [];
  // A list can exceed the server's row cap. Advance by the last id, even
  // when the server returned fewer rows than requested. Never show half a count.
  let cursor;
  for (;;) {
    let query = supabaseAdmin.from('GigBid').select(fields, { count: 'exact' }).in('gig_id', ids)
      .order('id').limit(500);
    if (cursor) query = query.gt('id', cursor);
    const { data, error, count } = await query;
    if (error || !Array.isArray(data) || !Number.isSafeInteger(count) || count < data.length) return null;
    for (const bid of data) {
      if (open.has(bid.gig_id)) {
        if (!LIVE_OFFER_STATUSES.includes(bid.status)) continue;
        if (!HELD_OFFERS.includes(bid.status) && bid.expires_at != null && !(Date.parse(bid.expires_at) > at)) continue;
      }
      rows.push(bid);
    }
    if (data.length === count) break;
    const next = data[data.length - 1]?.id;
    if (!next || (cursor && next <= cursor)) return null;
    cursor = next;
  }
  if (withBidders) rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  return rows;
}

async function bidCountsFor(gigs) {
  const bids = await displayedBids(gigs);
  if (!bids) return null;
  const counts = {};
  for (const bid of bids) {
    counts[bid.gig_id] = (counts[bid.gig_id] || 0) + 1;
  }
  return counts;
}

function summarizeGigBids(bids) {
  const byGigId = {};

  for (const bid of bids || []) {
    const gigId = String(bid?.gig_id || '');
    if (!gigId) continue;

    if (!byGigId[gigId]) {
      byGigId[gigId] = {
        bid_count: 0,
        top_bid_amount: null,
      };
    }

    byGigId[gigId].bid_count += 1;

    const amount = Number(bid?.bid_amount);
    if (Number.isFinite(amount)) {
      byGigId[gigId].top_bid_amount =
        byGigId[gigId].top_bid_amount == null
          ? amount
          : Math.max(byGigId[gigId].top_bid_amount, amount);
    }
  }

  return byGigId;
}

// ─── Bidder-stack helpers (T5.3.2 My tasks V2) ────────────────────────
//
// The My tasks V2 row design renders a 3-avatar "bidder stack" with a
// `+N` overflow tile next to the status chip. To avoid an N+1 fetch
// from the client, the `/api/gigs/my-gigs` handler inlines the top-3
// bidders per gig as a `top_bidders[≤3]: {id, initials, color}` array
// derived from the GigBid rows. Initials and tone are computed
// server-side so iOS, Android, and web all render identical avatars
// without each platform reinventing the derivation.

const BIDDER_TONES = ['sky', 'teal', 'amber', 'rose', 'violet', 'slate'];

// The initials of the name the bid list shows a bidder by (their Local Profile's), never their account's first and
// last name. Split by code point, so a name that starts with an emoji keeps it whole.
function bidderInitials(displayName) {
  const parts = String(displayName || '').trim().split(/\s+/).filter(Boolean).map((part) => Array.from(part));
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  if (parts.length === 1) return parts[0].slice(0, 2).join('').toUpperCase();
  return '?';
}

function bidderToneFromId(userId) {
  if (!userId) return BIDDER_TONES[0];
  const raw = String(userId);
  let hash = 0;
  for (let i = 0; i < raw.length; i += 1) {
    hash = (hash * 31 + raw.charCodeAt(i)) | 0;
  }
  const idx = Math.abs(hash) % BIDDER_TONES.length;
  return BIDDER_TONES[idx];
}

// Reuse the same newest-first snapshot as the count and top amount.
async function topBiddersByGig(bidRows) {
  const byGigId = {};
  for (const row of bidRows || []) {
    const gigId = String(row?.gig_id || '');
    if (!gigId) continue;
    if (!byGigId[gigId]) byGigId[gigId] = [];
    if (byGigId[gigId].length >= 3) continue;
    // De-dupe by user_id — a single bidder can re-bid via counters,
    // and the avatar stack should reflect distinct people.
    const userId = String(row?.user_id || '');
    if (!userId) continue;
    if (byGigId[gigId].some((b) => b.id === userId)) continue;
    byGigId[gigId].push({
      id: userId,
      initials: '?',
      color: bidderToneFromId(userId),
    });
  }

  // Each bidder is named by their Local Profile, as on the task's bid list. A bidder whose account can't be read
  // keeps '?'.
  const bidders = [...new Set(Object.values(byGigId).flat().map((b) => b.id))].map((id) => ({ user_id: id }));
  await hydrateListingCreatorIdentities(bidders);
  const initialsById = new Map(bidders.map((b) => [b.user_id, bidderInitials(serializeTaskPerson(b.creator)?.displayName)]));
  for (const bidder of Object.values(byGigId).flat()) bidder.initials = initialsById.get(bidder.id) || '?';
  return byGigId;
}

// `Gig.items` is jsonb. Older writers stored it as a JSON string ('[]' or '[{…}]'), which clients
// reading an array can't decode. Serve the array: a string that holds one is parsed, and any other
// value is served as no items. A missing or null value is left as it is.
function normalizeGigItems(items) {
  if (items == null || Array.isArray(items)) return items;
  if (typeof items === 'string') {
    try {
      const parsed = JSON.parse(items);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function redactGigTracking(gig, canViewPrivateWork = false, viewerId = null) {
  if (!gig) return null;
  const safe = withoutInviteAndSeries(gig);
  // Agreed between two people: it never opens for offers, so the apps don't offer that. Only these two are ever sent it.
  if (isPrivateVisit(gig)) safe.private_visit = true;
  if ('items' in safe) safe.items = normalizeGigItems(safe.items);
  // How its price works, for the apps to go by. Which saved card a hold goes on is the server's to know.
  if ('engagement_mode' in safe) safe.price_style = gigPriceRules.priceStyle(safe);
  // Its time is up: nobody reads "open" in the minute until it is closed.
  if (needNow.isOver(gig)) safe.status = 'cancelled';
  delete safe.hold_payment_method_id;
  // A suggestion to end it is read in the reader's own words (GET /:id), never as the row has it.
  delete safe.ending;
  // Only task detail can check the current assignment and who may read the helper's words.
  delete safe.worker_ack_note;
  // The helper sees only the area until the agreed time (services/deals/spend/taskBooking.js).
  delete safe.address_from;
  if (taskAddress.isHeldBack(gig, viewerId)) taskAddress.holdBack(safe);
  // Whoever took the task doesn't read that the poster had somebody else in mind for it.
  if (viewerId && String(gig.accepted_by) === String(viewerId) && String(gig.preferred_helper_id) !== String(viewerId)) delete safe.preferred_helper_id;
  // A task posted for a business (created_by is the team member who posted it) names the business, never the person
  // behind it: who posted or cancelled it reads as the business, except to that person themselves.
  if (safe.created_by && safe.user_id && String(safe.created_by) !== String(safe.user_id)) {
    const forBusiness = (id) => id && ![safe.user_id, gig.accepted_by, viewerId].some((known) => known && String(known) === String(id));
    if (forBusiness(safe.created_by)) safe.created_by = safe.user_id;
    if (forBusiness(safe.cancelled_by)) safe.cancelled_by = safe.user_id;
  }
  // An emergency or a safety concern is told to nobody but Pantopus.
  if (safe.cancellation_reason) safe.cancellation_reason = gigStop.shownReason(safe.cancellation_reason);
  // Share credentials belong only to the explicit share command. Exact helper
  // coordinates belong to the existing consent-gated active-status reader.
  for (const key of ['status_share_token', 'status_share_expires_at', 'helper_last_location']) delete safe[key];
  if (safe.urgent_details != null) {
    let urgent = safe.urgent_details;
    if (typeof urgent === 'string') {
      try { urgent = JSON.parse(urgent); } catch { urgent = null; }
    }
    safe.urgent_details = urgent && typeof urgent === 'object' && !Array.isArray(urgent) ? { ...urgent } : null;
    if (safe.urgent_details) {
      delete safe.urgent_details.helper_last_location;
      if (priorAssignment(gig, safe.urgent_details)) {
        delete safe.urgent_details.current_fulfillment_status;
        delete safe.urgent_details.fulfillment_status_updated_at;
      }
    }
  }
  const estimate = canViewPrivateWork && currentTripEstimate(gig, safe.urgent_details);
  if (estimate) safe.urgent_details.helper_eta_minutes = estimate.minutes;
  else if (safe.urgent_details) delete safe.urgent_details.helper_eta_minutes;
  // Manual minutes have no location observation. Do not manufacture one.
  if (!estimate || !estimate.located) {
    delete safe.helper_eta_minutes;
    delete safe.helper_location_updated_at;
  }
  return safe;
}

// The two private lists have always carried minutes inside urgent_details.
// Read the timestamped sample for consistency, without expanding their response.
function privateListGig(gig, canViewPrivateWork) {
  const shown = redactGigTracking(gig, canViewPrivateWork);
  delete shown.helper_eta_minutes;
  delete shown.helper_location_updated_at;
  return shown;
}

// A saved Gig row sent back by a write such as /start. Its raw PostGIS columns
// are EWKB hex strings, which the apps decode as location objects and reject;
// drop them (as the create reply does) with the tracking fields above. `viewerId`: who reads the answer. They read the
// address here only when the task's own page (GET /:id) shows it to them.
async function savedGigReply(saved, canViewPrivateWork = false, viewerId = null) {
  const [gig] = await taskAddress.fill([saved && { ...saved }], viewerId);
  const safe = redactGigTracking(gig, canViewPrivateWork, viewerId);
  if (safe) {
    for (const key of ['exact_location', 'approx_location', 'pickup_location', 'dropoff_location']) delete safe[key];
    const { precision, isOwner } = resolveGigPrecision(gig, viewerId);
    applyLocationPrecision(safe, precision, isOwner, { setUnlockedFlag: false });
  }
  return safe && withRequirements(safe);
}

// What the job includes, as everyone reads it. A task from before the list has neither field, as installed apps know it.
function withRequirements(gig) {
  const rows = jobScope.requirementRows(gig);
  if (rows) gig.requirements = rows;
  else {
    delete gig.requirements;
    delete gig.scope_version;
  }
  return gig;
}

function sendDealError(res, err) {
  return res.status(err.status).json({ error: err.message, code: err.code, ...err.more });
}

// Exact access and hand-off details, the worker's live acknowledgement, delivery proof and who
// cancelled, and why, stay with the poster (and their managers) and the assigned worker. So do the special instructions:
// the assistant fills them from what the poster said, and no form shows them.
const PRIVATE_TASK_FIELDS = ['access_notes', 'special_instructions', 'pickup_address', 'dropoff_address', 'pickup_notes', 'dropoff_notes',
  'remote_details', 'worker_ack_status', 'worker_ack_note', 'worker_ack_eta_minutes', 'worker_ack_updated_at',
  'last_worker_reminder_at', 'delivery_proof_qr', 'delivery_proof_photos', 'cancelled_by', 'cancellation_reason',
  'confirm_by', 'confirm_told_at', 'confirmed_by_time', 'completion_problem_at'];
// Once a worker is assigned, everyone else learns that someone was and which steps happened:
// not who, not the arrangement's details, and the day rather than the time.
const ASSIGNED_TASK_FIELDS = ['care_details', 'logistics_details', 'event_details'];
const TASK_LIFECYCLE_TIMES = ['accepted_at', 'started_at', 'worker_completed_at', 'owner_confirmed_at', 'cancelled_at', 'updated_at'];
const ASSIGNED_WORKER_HIDDEN = 'assigned';
// Where a task was entered from and whom its poster had in mind stay with the people of the task, taken or not. So does
// what they told the assistant: the draft repeats places in its own words, and only its price range is shown.
const TASK_ORIGIN_FIELDS = ['origin_home_id', 'origin_user_place_id', 'origin_place_id', 'preferred_helper_id',
  'geocode_provider', 'geocode_mode', 'geocode_accuracy', 'geocode_place_id', 'geocode_source_flow', 'geocode_created_at'];
function hideTaskOrigin(shown) {
  for (const key of TASK_ORIGIN_FIELDS) delete shown[key];
  if (!shown.locationUnlocked) delete shown.exact_zip;
  if (shown.ai_draft_json) shown.ai_draft_json = shown.ai_draft_json.budget_range ? { budget_range: shown.ai_draft_json.budget_range } : null;
}
// Who took a task, for a list: the poster and the helper read the account, everyone else only that somebody did.
const takenBy = (gig, viewerId) => (!gig.accepted_by || (viewerId && [gig.user_id, gig.accepted_by].some((id) => String(id) === String(viewerId)))
  ? gig.accepted_by : ASSIGNED_WORKER_HIDDEN);

// The calendar day in the app's default timezone, sent as that day's 19:00Z (midday Pacific) so
// every U.S. timezone shows the same date and no time of day leaves the server.
function taskDay(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
  return `${day}T19:00:00.000Z`;
}

// A task in a list, browsed or saved: what its own page keeps to its poster and worker (the pickup and drop-off
// addresses, who took it) is kept here too, as serializeGigForViewer does there. A list shows no more than the page.
function listedGig(gig, viewerId) {
  const partOfIt = Boolean(viewerId) && (gig.user_id === viewerId || gig.accepted_by === viewerId);
  const shown = redactGigTracking(gig, partOfIt, viewerId);
  if (partOfIt) return shown;
  for (const key of PRIVATE_TASK_FIELDS) delete shown[key];
  gigAnswers.hidePrivateAnswers(shown);
  hideTaskOrigin(shown);
  if (shown.accepted_by) {
    for (const key of ASSIGNED_TASK_FIELDS) delete shown[key];
    shown.accepted_by = ASSIGNED_WORKER_HIDDEN;
  }
  return shown;
}

function serializeGigForViewer(gig, { canViewPrivateWork = false, viewerId = null } = {}) {
  if (!gig) return null;
  const { creator, acceptedBy, ...safe } = withRequirements(redactGigTracking(gig, canViewPrivateWork, viewerId));
  if (!canViewPrivateWork) {
    // Payment details stay with the poster, their managers and the worker, as on GET /:gigId/payment.
    for (const key of ['completion_note', 'completion_photos', 'completion_checklist',
      'owner_confirmation_note', 'owner_satisfaction', 'payment_id', 'payment_status', 'cancellation_fee',
      ...PRIVATE_TASK_FIELDS]) delete safe[key];
    gigAnswers.hidePrivateAnswers(safe);
    hideTaskOrigin(safe);
    if (safe.accepted_by) {
      for (const key of ASSIGNED_TASK_FIELDS) delete safe[key];
      for (const key of TASK_LIFECYCLE_TIMES) if (safe[key]) safe[key] = taskDay(safe[key]);
      // Still truthy, so clients keep treating the task as taken; never a person.
      safe.accepted_by = ASSIGNED_WORKER_HIDDEN;
    }
  }
  return {
    ...safe,
    ...(canViewPrivateWork ? { completion_review: paidGigAcceptance.completionReview(gig) } : {}),
    creator: creator
      ? serializeTaskPerson(creator)
      : serializeGigAuthorForViewer({
          identity_context_type: 'local',
          creator: {
            id: gig.user_id,
            username: gig.creator_username,
            name: gig.creator_name,
            profile_picture_url: gig.profile_picture_url,
          },
        }),
    acceptedBy: canViewPrivateWork ? serializeTaskPerson(acceptedBy) : null,
  };
}

// On a business's task the answers are the business's: `business` (the task's owner) is named as the answerer, never
// the team member who wrote the answer. On a person's task the answerer is the poster. The asker and the poster are
// named by their Local Profile (hydrateTaskPeople, before this).
function serializeGigQuestionForViewer(question, { business = null } = {}) {
  if (!question) return null;
  const { asker, answerer, ...safe } = question;
  return {
    ...safe,
    asker: serializeTaskPerson(asker),
    answerer: serializeTaskPerson(business && answerer ? business : answerer),
  };
}

// The person who asked for a change, and the one who answered it, are named by their Local Profile, a business as the
// business (hydrateTaskPeople, before this).
function serializeGigChangeOrderForViewer(order) {
  if (!order) return null;
  const { requester, reviewer, ...safe } = order;
  return {
    ...safe,
    requester: serializeTaskPerson(requester),
    reviewer: serializeTaskPerson(reviewer),
  };
}

function normalizeArrayQueryParam(rawValue) {
  if (rawValue == null) return [];

  const values = Array.isArray(rawValue) ? rawValue : [rawValue];
  const normalized = [];

  for (const rawEntry of values) {
    if (rawEntry == null) continue;

    const entry = String(rawEntry).trim();
    if (!entry) continue;

    const unwrapped =
      entry.startsWith('[') && entry.endsWith(']') ? entry.slice(1, -1) : entry;
    const parts = unwrapped
      .split(',')
      .map((part) => part.trim().replace(/^['"]+|['"]+$/g, ''))
      .filter(Boolean);

    if (parts.length > 0) {
      normalized.push(...parts);
    } else {
      normalized.push(unwrapped.replace(/^['"]+|['"]+$/g, '').trim());
    }
  }

  return normalized.filter(Boolean);
}

function parseBooleanQuery(value, defaultValue = true) {
  if (value == null) return defaultValue;
  if (typeof value === 'boolean') return value;

  const normalized = String(value).trim().toLowerCase();
  if (['false', '0', 'no', 'off'].includes(normalized)) return false;
  if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
  return defaultValue;
}

function resolvePublicStatusFilter(query, defaultStatus = 'open') {
  const rawStatus = query.status ?? query['status[]'];
  const normalized = normalizeArrayQueryParam(rawStatus);
  const uniqueStatuses = Array.from(new Set(normalized));

  if (uniqueStatuses.length === 0) {
    return { status: defaultStatus, error: null };
  }

  if (uniqueStatuses.length > 1) {
    return {
      status: null,
      error: 'Public browse currently supports only one status at a time',
    };
  }

  return { status: uniqueStatuses[0], error: null };
}

function resolveBrowseRadiusMeters(maxDistanceRaw, radiusMilesRaw) {
  const rawMaxDistance = parseInt(maxDistanceRaw, 10);
  if (Number.isFinite(rawMaxDistance) && rawMaxDistance > 0) {
    return Math.min(rawMaxDistance, MAX_BROWSE_RADIUS_METERS);
  }

  const rawRadius = parseFloat(radiusMilesRaw);
  const miles = Number.isFinite(rawRadius)
    ? Math.max(1, Math.min(MAX_BROWSE_RADIUS_MILES, rawRadius))
    : DEFAULT_BROWSE_RADIUS_MILES;
  return Math.round(miles * METERS_PER_MILE);
}

async function getViewerSavedGigIds(userId, gigIds) {
  if (!userId || !Array.isArray(gigIds) || gigIds.length === 0) return new Set();

  const normalizedGigIds = Array.from(
    new Set(gigIds.map((gigId) => String(gigId)).filter(Boolean))
  );

  if (normalizedGigIds.length === 0) return new Set();

  const { data, error } = await supabaseAdmin
    .from('GigSave')
    .select('gig_id')
    .eq('user_id', userId)
    .in('gig_id', normalizedGigIds);

  if (error) {
    if (isMissingTableError(error, 'GigSave')) {
      logMissingGigFeatureTableOnce('GigSave', 'viewer_has_saved');
      return new Set();
    }
    logger.warn('Failed to load saved gig ids', {
      userId,
      gigCount: normalizedGigIds.length,
      error: error.message,
    });
    return new Set();
  }

  return new Set((data || []).map((row) => String(row.gig_id)));
}

// ============ GIG REAL-TIME HELPER ============

/**
 * Emit a real-time event to all clients viewing a gig detail page.
 * Payload is lightweight — clients refetch what they need.
 */
function emitGigUpdate(req, gigId, eventType) {
  // The task's live cards, on phones where the app may be closed.
  liveCards.followTask(gigId, eventType);
  const io = req.app.get('io');
  if (!io) return;
  io.to(`gig:${gigId}`).emit(`gig:${eventType}`, {
    gigId,
    eventType,
    timestamp: Date.now(),
  });
}

// ============ VALIDATION SCHEMAS ============

const bidAmountSchema = gigAmountSchema.custom((value, helpers) => value > 0 ? value : helpers.error('any.invalid'))
  .messages({ 'any.invalid': '{{#label}} must be between $0.50 and $999,999.99, with at most two decimal places.' });
// What the task's page gave a helper as `read_key`, sent back unchanged with what they answer: which version of the task they had read (21-hiring-hold-contract.md, section 5.3).
const readKey = Joi.string().hex().length(32).allow(null);
// A new offer from an app that says nothing has none, and nothing but their own answer ever writes it.
const readBy = (body) => ({ read_key: body?.read_key || null, read_at: new Date().toISOString() });
// The offer’s created_at remains the start of the conversation check, even after another read.
// A change of it, or a yes to a counter, from a page that didn't show the task leaves both as they are: what they had read is what they had read, and a task that changed since has another key.
const readAgainBy = (body) => (body?.read_key ? readBy(body) : {});
/** An offer's row for an answer: what its helper had read is between their app and the server. */
const withoutRead = ({ read_key: _key, read_at: _at, fee_terms: _fee, ...bid } = {}) => bid;
const bidFields = {
  read_key: readKey,
  bid_amount: bidAmountSchema,
  amount: bidAmountSchema,
  message: Joi.string().trim().max(2000).allow('', null),
  // This is a human-readable availability note, not an ISO timestamp.
  proposed_time: Joi.string().trim().max(500).allow('', null),
  // The helper's own time, and what the bid includes (docs/product/deal-agent/02-pilot-contract.md, section 4).
  starts_at: Joi.date().iso().allow(null),
  ends_at: Joi.date().iso().allow(null),
  scope: Joi.object({
    version: Joi.number().integer().min(1).required(),
    answers: Joi.array().max(6).items(Joi.object({ key: Joi.string().max(40).required(), answer: Joi.string().valid(...jobScope.ANSWERS).required() })).default([]),
    extras: Joi.array().max(4).items(Joi.object({
      key: Joi.string().max(40).required(), quantity: Joi.number().integer().min(1).max(100).default(1), amount_cents: Joi.number().integer().min(1).max(9999999).required(),
    })).default([]),
  }).allow(null),
};
// at_posted_price: a yes to the price on the screen, refused if the price has moved since instead of read as another one.
// `talk`: the bid is the terms both settled on (services/deals/talk); what the poster relies on then comes from the record.
const settledTalk = Joi.object({ id: Joi.string().uuid().required(), revision: Joi.number().integer().min(1).required() });
const createBidSchema = Joi.object({ ...bidFields, at_posted_price: Joi.boolean(), talk: settledTalk }).xor('bid_amount', 'amount');
const editBidSchema = Joi.object(bidFields).oxor('bid_amount', 'amount').or(...Object.keys(bidFields).filter((key) => key !== 'read_key'));
const includeKeys = Joi.array().max(6).items(Joi.string().max(40)).unique();
const counterBidSchema = Joi.object({ amount: bidAmountSchema.required(), message: bidFields.message, include: includeKeys });
const acceptCounterSchema = Joi.object({ include: includeKeys, read_key: readKey });
const bidPreviewSchema = Joi.object({
  ...bidFields,
  trip: Joi.object({
    minutes: Joi.number().integer().min(0).max(1440).default(0), miles: Joi.number().min(0).max(500).default(0),
    cents_per_mile: Joi.number().integer().min(0).max(1000).default(0), other_minutes: Joi.number().integer().min(0).max(1440).default(0),
  }),
}).xor('bid_amount', 'amount');
const requirementsSchema = Joi.array().max(6).items(Joi.object({ key: Joi.string().max(40).required(), by: Joi.string().valid('helper', 'poster').default('helper') })).allow(null);
const questionAttachmentsSchema = Joi.array().max(10).items(
  Joi.string().trim().max(4096).uri({ scheme: ['http', 'https'] })
).allow(null).default([]);
const questionSchema = Joi.object({
  question: Joi.string().trim().min(5).max(1000).required(),
  attachments: questionAttachmentsSchema,
});
const answerSchema = Joi.object({
  answer: Joi.string().trim().min(1).max(2000).required(),
  attachments: questionAttachmentsSchema,
});

function gigBiddingClosed(gig) {
  return gig.status !== 'open' || (gig.deadline && Date.parse(gig.deadline) <= Date.now());
}

// What POST /api/gigs answers of the new task.
const GIG_CREATED = `
      id,
      title,
      description,
      price,
      category,
      deadline,
      attachments,
      exact_location,
      approx_location,
      user_id,
      created_by,
      beneficiary_user_id,
      status,
      accepted_by,
      accepted_at,
      created_at,
      updated_at,
      estimated_duration,
      task_archetype,
      starts_asap,
      response_window_minutes,
      engagement_mode,
      schedule_type,
      pay_type,
      pickup_address,
      dropoff_address,
      requires_license,
      scope_description,
      care_details,
      logistics_details,
      remote_details,
      urgent_details,
      event_details,
      requirements,
      scope_version
`;
const createGigSchema = Joi.object({
  // One for each form: the same one again is the same task (services/gig/postedOnce.js).
  client_request_id: Joi.string().uuid().allow(null).optional(),
  home_task_source: Joi.object({
    home_id: Joi.string().uuid().required(), task_id: Joi.string().uuid().required(),
    request_id: Joi.string().uuid().required(), expected_updated_at: Joi.string().isoDate().raw().required(),
    reviewed: Joi.boolean().valid(true).required(),
  }).optional(),
  title: Joi.string().min(5).max(255).required(),
  description: Joi.string().min(10).required(),
  price: gigAmountSchema.when('home_task_source', { is: Joi.exist(), then: Joi.number().precision(2).max(999999.99).strict() }).required(),
  // Clients send an optional field they left empty as null; treat it as not provided.
  category: Joi.string().max(100).allow(null).optional(),
  deadline: Joi.date().iso().allow(null).when('home_task_source', { is: Joi.exist(), then: Joi.optional(), otherwise: Joi.date().min('now').allow(null).optional() }),
  estimated_duration: Joi.number().positive().allow(null).optional(), // hours
  attachments: Joi.array().items(Joi.string().uri()).max(10).optional(),

  // Proxy posting: post a gig on behalf of a business account
  beneficiary_user_id: Joi.string().uuid().allow(null).optional(),

  // Cancellation policy: flexible (free cancel), standard (grace window), strict (fee after accept)
  cancellation_policy: Joi.string()
    .valid('flexible', 'standard', 'strict')
    .default('standard')
    .optional(),

  // Scheduled start time (used for grace window calculations)
  scheduled_start: Joi.date().iso().allow(null).optional(),

  // Tasks surface: new fields
  location_precision: Joi.string()
    .valid('exact_place', 'approx_area', 'neighborhood_only', 'none')
    .default('approx_area')
    .optional(),
  reveal_policy: Joi.string()
    .valid('public', 'after_interest', 'after_assignment', 'never_public')
    .default('after_assignment')
    .optional(),
  visibility_scope: Joi.string()
    .valid('neighborhood', 'city', 'radius', 'global')
    .default('city')
    .optional(),
  radius_miles: Joi.number().min(1).max(25000).default(100).optional(),
  is_urgent: Joi.boolean().default(false).optional(),
  tags: Joi.array().items(Joi.string().max(50)).max(5).optional(),
  ref_listing_id: Joi.string().uuid().allow(null).optional(),

  // Magic Task fields (accepted on classic create too for consistency)
  schedule_type: Joi.string().valid('asap', 'today', 'scheduled', 'flexible').optional(),
  pay_type: Joi.string().valid('fixed', 'hourly', 'offers').optional(),
  time_window_start: Joi.date().iso().allow(null).optional(),
  time_window_end: Joi.date().iso().allow(null).optional(),
  source_flow: Joi.string().valid('magic', 'classic', 'template', 'context_shortcut').optional(),
  engagement_mode: Joi.string().valid('instant_accept', 'curated_offers', 'quotes').optional(),
  // The saved card a paid Need now task is held on when a helper accepts (a PaymentMethod id).
  hold_payment_method_id: Joi.string().uuid().allow(null).optional(),
  // T6.0b — helper-engagement format (orthogonal to engagement_mode).
  task_format: Joi.string().valid('in_person', 'drop_off', 'remote', 'hybrid').optional(),
  special_instructions: Joi.string().max(2000).allow('', null).optional(),
  access_notes: Joi.string().max(1000).allow('', null).optional(),
  required_tools: Joi.array().items(Joi.string().max(100)).max(10).optional(),
  language_preference: Joi.string().max(50).allow('', null).optional(),
  preferred_helper_id: Joi.string().uuid().allow(null).optional(),

  // Delivery module fields
  pickup_address: Joi.string().max(500).allow('', null).optional(),
  pickup_notes: Joi.string().max(1000).allow('', null).optional(),
  dropoff_address: Joi.string().max(500).allow('', null).optional(),
  dropoff_notes: Joi.string().max(1000).allow('', null).optional(),
  delivery_proof_required: Joi.boolean().optional(),

  // Task items for errand/pickup tasks
  items: Joi.array().items(Joi.object({
    name: Joi.string().required(),
    notes: Joi.string().allow('', null).optional(),
    budgetCap: Joi.alternatives().try(Joi.number(), Joi.string()).allow('', null).optional(),
    preferredStore: Joi.string().allow('', null).optional(),
  })).max(20).optional(),

  // Source link for conversions
  source_type: Joi.string().valid('listing', 'post', 'event').allow(null).optional(),
  source_id: Joi.string().uuid().allow(null).optional(),

  // Pro services module fields
  requires_license: Joi.boolean().optional(),
  license_type: Joi.string().max(200).allow('', null).optional(),
  requires_insurance: Joi.boolean().optional(),
  deposit_required: Joi.boolean().optional(),
  deposit_amount: Joi.number().min(0).allow(null).optional(),
  scope_description: Joi.string().max(5000).allow('', null).optional(),

  // Task archetype + module fields
  task_archetype: Joi.string().valid(
    'quick_help', 'delivery_errand', 'home_service', 'pro_service_quote',
    'care_task', 'event_shift', 'remote_task', 'recurring_service', 'general'
  ).optional(),
  starts_asap: Joi.boolean().optional(),
  response_window_minutes: Joi.number().integer().min(5).max(120).optional(),
  care_details: careDetailsSchema,
  logistics_details: logisticsDetailsSchema,
  remote_details: remoteDetailsSchema,
  urgent_details: urgentDetailsSchema,
  event_details: eventDetailsSchema,
  // What the job must include, from the category's list (GET /requirements).
  requirements: requirementsSchema.optional(),

  // For MVP we require an exact-ish location so the map can work.
  // Home posting is supported via origin_home_id.
  location: Joi.object({
    mode: Joi.string().valid('home', 'address', 'current', 'custom').required(),
    latitude: Joi.number().min(-90).max(90).required(),
    longitude: Joi.number().min(-180).max(180).required(),

    // Human-readable address bits (required for 'home'/'address'/'current')
    address: Joi.string().min(3).max(500).required(),
    city: Joi.string().allow('', null).optional(),
    state: Joi.string().allow('', null).optional(),
    zip: Joi.string().allow('', null).optional(),

    homeId: Joi.string().uuid().allow(null).optional(),
    place_id: Joi.string().allow('', null).optional(),
    geocode_provider: Joi.string().max(50).allow('', null).optional(),
    geocode_accuracy: Joi.string().max(50).allow('', null).optional(),
    geocode_place_id: Joi.string().max(255).allow('', null).optional(),
  }).required(),
});

// ============ CANCELLATION POLICY CONFIG ============
const CANCELLATION_POLICIES = {
  flexible: {
    label: 'Flexible',
    description: 'Free cancellation anytime before work starts.',
    grace_minutes_after_accept: null, // infinite grace
    fee_zone1_pct: 0, // no fee before start
    fee_zone2_pct: 0.1, // 10% after start
  },
  standard: {
    label: 'Standard',
    description: 'Free within 1 hour of acceptance. After that, 5% fee.',
    grace_minutes_after_accept: 60,
    fee_zone1_pct: 0.05, // 5% after grace
    fee_zone2_pct: 0.25, // 25% after start
  },
  strict: {
    label: 'Strict',
    description: 'Free within 10 minutes of acceptance. After that, 10% fee.',
    grace_minutes_after_accept: 10,
    fee_zone1_pct: 0.1, // 10% after grace
    fee_zone2_pct: 0.5, // 50% after start
  },
};

/**
 * Compute cancellation zone, fee, and grace status for a gig.
 * Returns { zone, zone_label, fee, in_grace, fee_pct }
 */
function computeCancellationInfo(gig, cancellingUserId) {
  const policyKey = gig.cancellation_policy || 'standard';
  const policy = CANCELLATION_POLICIES[policyKey] || CANCELLATION_POLICIES.standard;
  const isPoster = String(gig.user_id) === String(cancellingUserId);
  const gigPrice = parseFloat(gig.price) || 0;

  // Zone 0: Before any bid accepted (gig is 'open')
  if (gig.status === 'open') {
    return {
      zone: 0,
      zone_label: 'Before acceptance',
      fee: 0,
      fee_pct: 0,
      in_grace: true,
    };
  }

  // Zone 2: After work started (gig is 'in_progress')
  if (gig.status === 'in_progress') {
    const fee = Math.round(gigPrice * policy.fee_zone2_pct * 100) / 100;
    return {
      zone: 2,
      zone_label: 'After work started',
      fee,
      fee_pct: policy.fee_zone2_pct * 100,
      in_grace: false,
    };
  }

  // Zone 1: After acceptance, before start (gig is 'assigned')
  if (gig.status === 'assigned') {
    // Check grace window
    const acceptedAt = gig.accepted_at ? new Date(gig.accepted_at) : null;
    const graceMins = policy.grace_minutes_after_accept;

    if (graceMins === null) {
      // Flexible: always in grace before start
      return {
        zone: 1,
        zone_label: 'After acceptance, before start',
        fee: 0,
        fee_pct: 0,
        in_grace: true,
      };
    }

    // (After an automatic booking at least until its helper reads the address: gig_stop_terms charges by the same.)
    const inGrace = acceptedAt ? Date.now() - acceptedAt.getTime() < graceMins * 60 * 1000 || Date.parse(gig.address_from) > Date.now() : true;

    if (inGrace) {
      return {
        zone: 1,
        zone_label: 'After acceptance (within grace period)',
        fee: 0,
        fee_pct: 0,
        in_grace: true,
      };
    }

    const fee = Math.round(gigPrice * policy.fee_zone1_pct * 100) / 100;
    return {
      zone: 1,
      zone_label: 'After acceptance (grace period expired)',
      fee,
      fee_pct: policy.fee_zone1_pct * 100,
      in_grace: false,
    };
  }

  // Fallback
  return { zone: 0, zone_label: 'Unknown', fee: 0, fee_pct: 0, in_grace: true };
}

const updateGigSchema = Joi.object({
  // Echo the exact timestamp read when opening the editor, including database microseconds.
  expected_updated_at: Joi.string().isoDate().raw(),
  quiet_edit: Joi.boolean().strict(),
  requirements: requirementsSchema,
  title: Joi.string().min(5).max(255),
  description: Joi.string().min(10),
  price: gigAmountSchema,
  // null clears an optional field the editor emptied.
  category: Joi.string().max(100).allow(null),
  deadline: Joi.date().iso().min('now').allow(null),
  estimated_duration: Joi.number().positive().allow(null),
  attachments: Joi.array().items(Joi.string().uri()).max(10),
  cancellation_policy: Joi.string().valid('flexible', 'standard', 'strict'),
  is_urgent: Joi.boolean(),
  tags: Joi.array().items(Joi.string().max(50)).max(5),
  items: Joi.array()
    .items(
      Joi.object({
        name: Joi.string().allow('', null).optional(),
        notes: Joi.string().allow('', null).optional(),
        budgetCap: Joi.string().allow('', null).optional(),
        preferredStore: Joi.string().allow('', null).optional(),
      }).unknown(true)
    )
    .max(50),
  schedule_type: Joi.string().valid('asap', 'today', 'scheduled', 'flexible'),
  pay_type: Joi.string().valid('fixed', 'hourly', 'offers'),
  // P4 — V1 edit mode reschedules one-time gigs; mirrors createGigSchema.
  scheduled_start: Joi.date().iso().allow(null),
  time_window_start: Joi.date().iso().allow(null),
  time_window_end: Joi.date().iso().allow(null),
  special_instructions: Joi.string().max(2000).allow('', null),
  access_notes: Joi.string().max(1000).allow('', null),
  required_tools: Joi.array().items(Joi.string().max(100)).max(10),
  language_preference: Joi.string().max(50).allow('', null),
  preferred_helper_id: Joi.string().uuid().allow(null),
  location_precision: Joi.string().valid('exact_place', 'approx_area', 'neighborhood_only', 'none'),
  reveal_policy: Joi.string().valid('public', 'after_interest', 'after_assignment', 'never_public'),
  visibility_scope: Joi.string().valid('neighborhood', 'city', 'radius', 'global'),
  radius_miles: Joi.number().min(1).max(25000),
  location: Joi.object({
    mode: Joi.string().valid('home', 'address', 'current', 'custom').optional(),
    latitude: Joi.number().min(-90).max(90).required(),
    longitude: Joi.number().min(-180).max(180).required(),
    address: Joi.string().allow('', null).optional(),
    city: Joi.string().allow('', null).optional(),
    state: Joi.string().allow('', null).optional(),
    zip: Joi.string().allow('', null).optional(),
    homeId: Joi.string().uuid().allow(null).optional(),
    place_id: Joi.string().allow('', null).optional(),
  }),
}).with('quiet_edit', 'expected_updated_at').min(1);

const reportGigSchema = Joi.object({
  reason: Joi.string()
    .valid('spam', 'harassment', 'inappropriate', 'misinformation', 'safety', 'other')
    .required(),
  details: Joi.string().max(1000).optional(),
});

// ============ HELPER FUNCTIONS ============

/**
 * Calculate approximate location for privacy (rounds to ~11km accuracy)
 */
const calculateApproxLocation = (latitude, longitude) => {
  return {
    latitude: Math.round(latitude * 10) / 10,
    longitude: Math.round(longitude * 10) / 10,
  };
};

/**
 * Format location for PostGIS GEOGRAPHY type
 */
const formatLocationForDB = (latitude, longitude) => {
  return `POINT(${longitude} ${latitude})`;
};

/**
 * Parse PostGIS point to coordinates.
 * Handles GeoJSON objects, WKT strings, and WKB hex strings (as returned by Supabase).
 */
const parsePostGISPoint = (point) => {
  if (!point) return null;
  // GeoJSON: { type: "Point", coordinates: [lng, lat] }
  if (typeof point === 'object' && point.coordinates) {
    return { longitude: point.coordinates[0], latitude: point.coordinates[1] };
  }
  const str = String(point);
  // WKT: POINT(longitude latitude)
  const wktMatch = str.match(/POINT\(([^ ]+) ([^ ]+)\)/);
  if (wktMatch) {
    return { longitude: parseFloat(wktMatch[1]), latitude: parseFloat(wktMatch[2]) };
  }
  // WKB hex: Supabase returns geography/geometry columns as hex-encoded WKB.
  // A Point with SRID is 21 bytes = 42 hex chars; without SRID is 21 bytes = 42 hex chars.
  // With SRID flag: 01 01000020 E6100000 <16 hex lng> <16 hex lat> (total 50 hex chars)
  // Without SRID:   01 01000000 <16 hex lng> <16 hex lat> (total 42 hex chars)
  if (/^[0-9a-fA-F]+$/.test(str) && (str.length === 42 || str.length === 50)) {
    try {
      const buf = Buffer.from(str, 'hex');
      // byte 0: endianness (01 = little-endian, 00 = big-endian)
      const le = buf[0] === 1;
      // bytes 1-4: type (with possible SRID flag at bit 0x20000000)
      const wkbType = le ? buf.readUInt32LE(1) : buf.readUInt32BE(1);
      const hasSRID = (wkbType & 0x20000000) !== 0;
      const geomType = wkbType & 0xFF;
      if (geomType !== 1) return null; // not a Point
      const coordOffset = hasSRID ? 9 : 5; // skip 4-byte SRID if present
      const lng = le ? buf.readDoubleLE(coordOffset) : buf.readDoubleBE(coordOffset);
      const lat = le ? buf.readDoubleLE(coordOffset + 8) : buf.readDoubleBE(coordOffset + 8);
      if (Number.isFinite(lng) && Number.isFinite(lat)) {
        return { longitude: lng, latitude: lat };
      }
    } catch (_) {
      return null;
    }
  }
  return null;
};

// ============ ROUTES ============

/** What one of the two reads of a schedule beside its visit (services/gig/schedules.js), or null. Without it the page still opens, only without this line. */
const scheduleBeside = (gigId, readerId) => require('../services/gig/schedules').besideVisit({ id: gigId }, readerId)
  .catch((err) => { logger.warn('A visit is shown without its schedule', { gigId, error: err.message }); return null; });

router.get('/:gigId/stop-preview', verifyToken, async (req, res) => {
  if (!stopActions.includes(req.query.action)) return res.status(400).json({ code: 'STOP_ACTION_REQUIRED', error: 'Choose the stop action to preview.' });
  try {
    const scope = getRequestSessionScope(req);
    const result = await gigStop.preview({ gigId: req.params.gigId, actorId: scope.actor_id, action: req.query.action, reason: req.query.reason, user: req.user });
    // One visit of a schedule: the others stay, and where all of it ends.
    const schedule = await scheduleBeside(req.params.gigId, scope.actor_id);
    return res.json({ ...result, ...(schedule ? { schedule } : {}), actorId: scope.actor_id, sessionScope: scope.session_scope });
  } catch (error) { return stopError(res, error); }
});
router.get('/:gigId/stop-requests/:requestId', verifyToken, async (req, res) => {
  if (Joi.string().uuid().validate(req.params.requestId).error) return res.status(400).json({ code: 'STOP_REQUEST_REQUIRED', error: 'A valid stop request is required.' });
  try {
    const scope = getRequestSessionScope(req);
    const result = await gigStop.readRequest({ gigId: req.params.gigId, actorId: scope.actor_id, requestId: req.params.requestId });
    return res.json({ ...result, actorId: scope.actor_id, sessionScope: scope.session_scope });
  } catch (error) { return stopError(res, error); }
});
router.post('/:gigId/stop-requests', verifyToken, forgetPresses, stopCommand());
// IMPORTANT: Static routes MUST come before param routes like "/:id"

// -------------------- CANCELLATION POLICIES (static) --------------------

/**
 * GET /api/gigs/cancellation-policies
 * Returns available cancellation policy options for the gig creation form.
 */
router.get('/cancellation-policies', (req, res) => {
  const policies = Object.entries(CANCELLATION_POLICIES).map(([key, val]) => ({
    value: key,
    label: val.label,
    description: val.description,
  }));
  res.json({ policies });
});

// -------------------- CREATE --------------------

/** A new task as its poster is answered: its place as numbers, never as the database keeps it. */
function createdGig(gig, location) {
  const { exact_location: _exact, approx_location: _approx, ...shown } = withoutInviteAndSeries(gig);
  const response = { ...shown, location };
  response.price_style = gigPriceRules.priceStyle(response);
  withRequirements(response);
  return response;
}
const gigPostedOnce = postedOnce({ columns: GIG_CREATED, answer: (gig) => ({ gig: createdGig(gig, parsePostGISPoint(gig.exact_location)) }) });

/**
 * GET /api/gigs/posted/:clientRequestId
 * Whether this person's form with that id was posted: { posted: false }, or { posted: true, gig: { id, status }, already_posted }.
 */
router.get('/posted/:clientRequestId', verifyToken, wasPosted);

/**
 * POST /api/gigs
 * Create a new gig. With `client_request_id`, the same one again answers 200 with the task that was made and `already_posted`.
 */
router.post('/', verifyToken, gigPostedOnce, validate(createGigSchema), async (req, res) => {
  // Home-task publication has its own frozen command and replay validation;
  // an original retry must not start failing merely because time has passed.
  const scheduleError = !req.body.home_task_source && gigScheduleError(req.body);
  if (scheduleError) return res.status(400).json({ error: scheduleError, code: 'INVALID_SCHEDULE' });
  const {
    title,
    description,
    price,
    category,
    deadline,
    estimated_duration,
    attachments,
    location,
    beneficiary_user_id,
    cancellation_policy,
    scheduled_start,
    location_precision,
    reveal_policy,
    visibility_scope,
    radius_miles,
    is_urgent,
    tags,
    ref_listing_id,
    items,
    source_type,
    source_id,
    schedule_type,
    pay_type,
    time_window_start,
    time_window_end,
    source_flow,
    engagement_mode,
    task_format,
    special_instructions,
    access_notes,
    required_tools,
    language_preference,
    preferred_helper_id,
    pickup_address,
    pickup_notes,
    dropoff_address,
    dropoff_notes,
    delivery_proof_required,
    requires_license,
    license_type,
    requires_insurance,
    deposit_required,
    deposit_amount,
    scope_description,
    task_archetype,
    starts_asap,
    response_window_minutes,
    care_details,
    logistics_details,
    remote_details,
    urgent_details,
    event_details,
  } = req.body;
  const userId = req.user.id;

  const homeTaskSource = req.body.home_task_source;
  if (homeTaskSource) {
    // It has its own request, whose words are compared whole.
    delete req.body.client_request_id;
    res.set('Cache-Control', 'private, no-store');
    if (!requireExpectedSessionScope(req, res, { required: true })) return;
    if (beneficiary_user_id || source_type || source_id || ref_listing_id || location.homeId || location.mode === 'home'
      || !['after_assignment', 'never_public'].includes(reveal_policy)) {
      return res.status(400).json({ code: 'HOME_RECORD_INVALID', error: 'Review a personal Gig with an explicit location and private address reveal.' });
    }
  }
  // (0, 0) is the placeholder older app forms sent for a typed address: the task would sit in the
  // ocean, where no neighbor's feed or map ever shows it.
  if (!hasUsableCoordinates(location.latitude, location.longitude)) {
    return res.status(400).json({ code: 'LOCATION_UNRESOLVED', error: 'Pick an address from the suggestions.' });
  }
  logger.info('Creating gig', { userId, beneficiary_user_id });

  try {
    const refusal = await gigEligibility.adultRefusal(userId, 'post a task');
    if (refusal) return res.status(refusal.status).json(refusal.body);

    // Posting from a Home needs home.view there: its members see these tasks on the Home help card.
    if (location.homeId && !(await checkHomePermission(location.homeId, userId, 'home.view')).hasAccess) {
      return res.status(403).json({ error: "You can't post from that Home." });
    }

    // ─── Proxy posting (post as business) ───
    let effectiveUserId = userId; // who the gig belongs to
    let createdBy = userId; // who actually created it

    if (beneficiary_user_id && beneficiary_user_id !== userId) {
      // Verify beneficiary is a business and user has gigs.post permission
      const { data: beneficiary } = await supabaseAdmin
        .from('User')
        .select('id, account_type')
        .eq('id', beneficiary_user_id)
        .single();

      if (!beneficiary || beneficiary.account_type !== 'business') {
        return res.status(400).json({ error: 'Beneficiary must be a business account' });
      }

      // Check permission: user must be a team member with gigs.post
      const canPost = await hasPermission(beneficiary_user_id, userId, 'gigs.post');
      if (!canPost) {
        return res
          .status(403)
          .json({ error: 'You do not have permission to post gigs for this business' });
      }

      effectiveUserId = beneficiary_user_id;
    }

    const card = await gigPriceRules.cardFor({ engagement_mode, pay_type, price }, effectiveUserId, req.body.hold_payment_method_id);
    if (card.refusal) return res.status(card.refusal.status).json(card.refusal.body);
    const requirements = await scopeOn(req.user) ? jobScope.cleanRequirements(req.body.requirements, category) : undefined;

    const gigData = {
      ...(card.id ? { hold_payment_method_id: card.id } : {}),
      ...(requirements ? { requirements } : {}),
      title,
      description,
      price,
      category: canonicalGigCategory(category) || null,
      deadline: deadline || null,
      estimated_duration: estimated_duration || null,
      attachments: attachments || [],
      user_id: effectiveUserId,
      created_by: createdBy,
      beneficiary_user_id: beneficiary_user_id || null,
      status: 'open',
      cancellation_policy: cancellation_policy || 'standard',
      scheduled_start: scheduled_start || null,
      // Tasks surface fields
      location_precision: location_precision || 'approx_area',
      reveal_policy: reveal_policy || 'after_assignment',
      visibility_scope: visibility_scope || 'city',
      radius_miles: radius_miles || 100,
      is_urgent: is_urgent || false,
      tags: tags || [],
      ref_listing_id: ref_listing_id || null,
      items: Array.isArray(items) ? items : [],
      source_type: source_type || null,
      source_id: source_id || null,
      // Magic Task fields
      schedule_type: schedule_type || null,
      pay_type: pay_type || null,
      time_window_start: time_window_start || null,
      time_window_end: time_window_end || null,
      source_flow: source_flow || 'classic',
      engagement_mode: engagement_mode || null, // DB default 'curated_offers' applies when null
      // Send the required task format explicitly; SQL defaults do not apply to NULL.
      task_format: task_format || 'in_person',
      special_instructions: special_instructions || null,
      access_notes: access_notes || null,
      required_tools: required_tools || [],
      language_preference: language_preference || null,
      preferred_helper_id: preferred_helper_id || null,
      // Delivery module fields
      pickup_address: pickup_address || null,
      pickup_notes: pickup_notes || null,
      dropoff_address: dropoff_address || null,
      dropoff_notes: dropoff_notes || null,
      delivery_proof_required: delivery_proof_required ?? false,
      // Pro services module fields
      requires_license: requires_license ?? false,
      license_type: license_type || null,
      requires_insurance: requires_insurance ?? false,
      deposit_required: deposit_required ?? false,
      deposit_amount: deposit_amount || null,
      scope_description: scope_description || null,
      // Task archetype + module fields
      task_archetype: task_archetype || null,
      starts_asap: starts_asap ?? false,
      response_window_minutes: response_window_minutes || null,
      care_details: care_details || null,
      logistics_details: logistics_details || null,
      remote_details: remote_details || null,
      urgent_details: urgent_details || null,
      event_details: event_details || null,
    };
    gigData.deadline = needNow.closesAt(gigData);

    // Handle location (required)
    const { mode, latitude, longitude, address, city, state, zip, homeId, place_id,
      geocode_provider, geocode_accuracy, geocode_place_id } = location;

    const approx = calculateApproxLocation(latitude, longitude);

    gigData.origin_mode = (mode === 'custom' ? 'address' : mode) || 'address';
    gigData.origin_home_id = homeId || null;
    gigData.origin_place_id = place_id || null;

    gigData.exact_address = address || null;
    gigData.exact_city = city || null;
    gigData.exact_state = state || null;
    gigData.exact_zip = zip || null;

    gigData.exact_location = formatLocationForDB(latitude, longitude);
    gigData.approx_location = formatLocationForDB(approx.latitude, approx.longitude);

    // Geocode provenance
    gigData.geocode_provider = geocode_provider || 'mapbox';
    gigData.geocode_mode = 'temporary';
    gigData.geocode_accuracy = geocode_accuracy || 'address';
    gigData.geocode_place_id = geocode_place_id || place_id || null;
    gigData.geocode_source_flow = 'gig_create';
    gigData.geocode_created_at = new Date().toISOString();

    // Conversion shares all ordinary preparation above. Its insert, private
    // backlink, receipt and audit commit in one current-authority transaction.
    let conversion;
    const created = homeTaskSource
      ? await homeTaskGigService.publish({ actorId: userId, source: homeTaskSource, command: req.body, gigData })
        .then(result => { conversion = result; return { data: result.gig, error: null }; })
      : req.postedOnce ? await supabaseAdmin.from('Gig').insert({ id: req.postedOnce.id, ...gigData }).select(GIG_CREATED).single()
      : await addOnce(['gig', userId, req.body], {
        add: (id) => supabaseAdmin.from('Gig').insert({ id, ...gigData }).select(GIG_CREATED).single(),
        read: (ids) => supabaseAdmin.from('Gig').select(GIG_CREATED).in('id', ids),
        // A helper can have taken it meanwhile. Only a task that was called off makes room for the same one.
        same: (row) => row.status !== 'cancelled',
      });

    const { data: gig, error } = created;
    // The same form, sent twice at once: the other one was faster.
    if (error?.code === '23505' && req.postedOnce && await req.postedOnce.answered()) return;
    // Sent twice: the task is there, and everybody has been told.
    const replayed = Boolean(conversion?.replayed || created.repeated);
    if (error) {
      logger.error('Error creating gig', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to create gig' });
    }

    const response = createdGig(gig, conversion ? parsePostGISPoint(gig.exact_location)
      : location ? { latitude: location.latitude, longitude: location.longitude } : null);

    logger.info('Gig created', { gigId: gig.id, userId });

    // The new-task banner reaches every connection, including people who
    // have not asked for urgent requests.
    const announce = !replayed && hasOrdinaryTiming(gigData);
    const io = req.app.get('io');
    if (io && announce) {
      io.emit('gig:new', {
        id: gig.id,
        title: gig.title,
        category: gig.category,
        price: gig.price,
        created_at: gig.created_at,
        userId: effectiveUserId,
      });
    }

    // Invalidate browse cache near this gig's location
    if (!replayed && location && Number.isFinite(location.latitude) && Number.isFinite(location.longitude)) {
      browseCache.invalidateNear(location.latitude, location.longitude);
      // P6 — saved-search alerts. Fire-and-forget: a fan-out failure
      // must never fail the post.
      if (announce) {
        const shownAs = { location_precision: gigData.location_precision, reveal_policy: gigData.reveal_policy };
        alertMatchingSavedSearches({ ...gig, ...shownAs }, location).catch(() => {});
        void require('../services/gig/businessLeads').showToBusinesses(gig); // never throws
      }
    }

    res.status(replayed ? 200 : 201).json({
      message: conversion?.replayed ? 'Original Gig publication confirmed' : 'Gig created successfully',
      ...(conversion ? { publication_receipt: conversion.receipt, replayed: conversion.replayed,
        task_session: { ...getRequestSessionScope(req), home_id: homeTaskSource.home_id } } : {}),
      gig: response,
    });
  } catch (err) {
    if (err instanceof DealError) return sendDealError(res, err);
    if (homeTaskSource) return homeTaskGigService.sendError(res, err);
    logger.error('Gig creation error', { error: err.message, userId });
    res.status(500).json({ error: 'Failed to create gig' });
  }
});

// -------------------- LIST / SEARCH (STATIC) --------------------

/**
 * GET /api/gigs/nearby
 * Get gigs near a location (geospatial query)
 */
router.get('/nearby', async (req, res) => {
  try {
    const { latitude, longitude, radius = 5000, limit = 20, status = 'open' } = req.query;

    if (!latitude || !longitude) {
      return res.status(400).json({ error: 'Latitude and longitude are required' });
    }

    const lat = parseFloat(latitude);
    const lon = parseFloat(longitude);
    const radiusMeters = parseInt(radius);
    const resultLimit = parseInt(limit);

    const { data: gigs, error } = await supabase.rpc('find_gigs_nearby', {
      user_lat: lat,
      user_lon: lon,
      radius_meters: radiusMeters,
      gig_status: status,
    });

    if (error) {
      logger.error('Error finding nearby gigs', { error: error.message });
      return res.status(500).json({ error: 'Failed to find nearby gigs' });
    }

    const limitedGigs = (gigs || []).slice(0, resultLimit);

    // Apply location privacy per viewer
    const viewerId = req.user?.id || null;
    const { resolveGigPrecision: _resolveNearby, applyLocationPrecision: _applyNearby } = require('../utils/locationPrivacy');

    // Batch-fetch exact coordinates for unlocked gigs (exact pin on map)
    await taskAddress.fill(limitedGigs, viewerId);
    const unlockedNearbyIds = limitedGigs.filter((g) => _resolveNearby(g, viewerId).locationUnlocked).map((g) => g.id).filter(Boolean);
    const exactCoordsByGigIdNearby = new Map();
    if (unlockedNearbyIds.length > 0) {
      const { data: exactNearbyRows } = await supabaseAdmin.from('Gig').select('id, exact_location').in('id', unlockedNearbyIds);
      for (const row of exactNearbyRows || []) {
        const coords = parsePostGISPoint(row.exact_location);
        if (coords) exactCoordsByGigIdNearby.set(String(row.id), coords);
      }
    }

    for (const g of limitedGigs) {
      const { precision, isOwner, locationUnlocked } = _resolveNearby(g, viewerId);
      _applyNearby(g, precision, isOwner);
      g.locationUnlocked = locationUnlocked;
      const exactCoords = locationUnlocked ? exactCoordsByGigIdNearby.get(String(g.id)) : null;
      if (exactCoords) {
        g.latitude = exactCoords.latitude;
        g.longitude = exactCoords.longitude;
        if (g.approx_latitude != null) g.approx_latitude = exactCoords.latitude;
        if (g.approx_longitude != null) g.approx_longitude = exactCoords.longitude;
      }
    }

    res.json({
      gigs: limitedGigs.map(withoutAccountPoster),
      total: limitedGigs.length,
      searchCenter: { latitude: lat, longitude: lon },
      radiusMeters,
    });
  } catch (err) {
    logger.error('Nearby gigs error', { error: err.message });
    res.status(500).json({ error: 'Failed to find nearby gigs' });
  }
});

/**
 * GET /api/gigs/user/me
 * Get current user's gigs
 */
router.get('/user/me', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const userId = req.user.id;
    const { status } = req.query;

    // The service client: the anon role lost table reads on September 30, so the anon
    // client answered "permission denied" here. The owner filter is this query's own.
    let query = withoutRequests(supabaseAdmin
      .from('Gig')
      .select(`${GIG_LIST}, helper_eta_minutes, helper_location_updated_at`))
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (status) {
      query = query.eq('status', status);
    }

    const { data: gigs, error } = await query;

    if (error) {
      logger.error('Error fetching user gigs', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to fetch your gigs' });
    }

    res.json({ gigs: (gigs || []).map(gig => privateListGig(gig, gig.user_id === userId)) });
  } catch (err) {
    logger.error('User gigs fetch error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to fetch your gigs' });
  }
});

/**
 * GET /api/gigs/assignments/me
 * Get current user's accepted gigs (assignments)
 */
router.get('/assignments/me', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;

    // The service client, for the same reason as GET /user/me above.
    const { data: assignments, error } = await supabaseAdmin
      .from('Assignment')
      .select(
        `
        *,
        gig:gig_id (
          id,
          title,
          description,
          price,
          category,
          deadline,
          status,
          user_id,
          creator:user_id (
            username,
            name
          )
        )
      `
      )
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      logger.error('Error fetching user assignments', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to fetch your assignments' });
    }

    await hydrateListingCreatorIdentities((assignments || []).map((assignment) => assignment.gig).filter(Boolean));
    res.json({
      assignments: (assignments || []).map((assignment) => ({
        ...assignment,
        gig: serializeGigForViewer(assignment.gig),
      })),
    });
  } catch (err) {
    logger.error('User assignments fetch error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to fetch your assignments' });
  }
});

/**
 * GET /api/gigs/my-gigs
 * Get current user's posted gigs
 */
router.get('/my-gigs', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const userId = req.user.id;
    const { limit = 100, status } = req.query;

    logger.info('Fetching user gigs', { userId, limit, status });

    // Include personal gigs and gigs posted under businesses this user can manage.
    const managedBusinessIds = await getBusinessIdsWithPermissions(userId, [
      'gigs.manage',
      'gigs.post',
    ]);
    const ownerIds = Array.from(new Set([userId, ...managedBusinessIds]));
    let query = withoutRequests(supabaseAdmin
      .from('Gig')
      .select(`${GIG_LIST}, helper_eta_minutes, helper_location_updated_at, attachments, payment_id, started_at, worker_completed_at, owner_confirmed_at, completion_note, completion_photos, completion_checklist`))
      .in('user_id', ownerIds)
      .order('created_at', { ascending: false })
      .limit(parseInt(limit));

    // Filter by status if provided
    if (status && Array.isArray(status)) {
      query = query.in('status', status);
    } else if (status) {
      query = query.eq('status', status);
    }

    const { data: gigs, error } = await query;

    if (error) {
      logger.error('Error fetching user gigs', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to fetch your gigs' });
    }

    const safeGigs = gigs || [];
    const bidRows = await displayedBids(safeGigs, true);
    if (!bidRows) return countUnavailable(res);
    const bidStatsByGigId = summarizeGigBids(bidRows);
    const topBiddersByGigId = await topBiddersByGig(bidRows);

    const enrichedGigs = safeGigs.map((gig) => {
      const bidStats = bidStatsByGigId[String(gig.id)] || {
        bid_count: 0,
        top_bid_amount: null,
      };
      const topBidders = topBiddersByGigId[String(gig.id)] || [];

      const { completion_note, completion_photos, completion_checklist, ...listedGig } = gig;
      return {
        ...privateListGig(listedGig, ownerIds.includes(listedGig.user_id)),
        completion_review: paidGigAcceptance.completionReview(gig),
        bid_count: bidStats.bid_count,
        bidsCount: bidStats.bid_count,
        top_bid_amount: bidStats.top_bid_amount,
        top_bidders: topBidders,
        first_image: extractFirstImage(gig.attachments),
      };
    });

    res.json({
      gigs: enrichedGigs,
      total: enrichedGigs.length,
    });
  } catch (err) {
    logger.error('My gigs fetch error', { error: err.message, userId: req.user.id });
    // The businesses' permissions couldn't be read: listing their tasks could show one a deny hides.
    if (err.code === 'AUTHORIZATION_UNAVAILABLE') return res.status(503).json({ error: err.message, code: err.code });
    res.status(500).json({ error: 'Failed to fetch your gigs' });
  }
});

/**
 * POST /api/gigs/:gigId/boost
 * T5.3.2 My tasks V2 — poster promotes their gig in the feed.
 *
 * Sets `boosted_at = now()` and `boost_expires_at = now() + 24h`.
 * Re-boosting an already-boosted gig simply extends the window. Only
 * the gig poster (or a teammate with `gigs.manage` on the owning
 * business) can call this; open gigs only — once a gig is assigned,
 * boosting it would mislead bidders.
 */
router.post('/:gigId/boost', verifyToken, async (req, res) => {
  try {
    const { gigId } = req.params;
    const userId = req.user.id;

    const { data: gig, error: gigError } = await supabaseAdmin
      .from('Gig')
      .select('id, user_id, status')
      .eq('id', gigId)
      .single();

    if (gigError || !gig) return res.status(404).json({ error: 'Gig not found' });

    const ownerAccess = await getGigOwnerAccess(gig.user_id, userId, 'gigs.manage');
    if (!ownerAccess.allowed) {
      return res.status(403).json({ error: 'Only the gig poster can boost this task' });
    }

    if (gig.status !== 'open') {
      return res
        .status(400)
        .json({ error: `Only open gigs can be boosted (current: ${gig.status})` });
    }

    const now = new Date();
    const expires = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    const { data: updated, error: updateError } = await supabaseAdmin
      .from('Gig')
      .update({
        boosted_at: now.toISOString(),
        boost_expires_at: expires.toISOString(),
        updated_at: now.toISOString(),
      })
      .eq('id', gigId)
      .select('id, boosted_at, boost_expires_at')
      .single();

    if (updateError) {
      logger.error('Boost gig update failed', { gigId, userId, error: updateError.message });
      return res.status(500).json({ error: 'Failed to boost gig' });
    }

    logger.info('Gig boosted', { gigId, userId });
    return res.json({
      gig: updated,
      boost_expires_at: updated.boost_expires_at,
    });
  } catch (err) {
    logger.error('Boost gig error', { error: err.message, gigId: req.params.gigId });
    return res.status(500).json({ error: 'Failed to boost gig' });
  }
});

/**
 * GET /api/gigs/my-bids
 * Get current user's placed bids
 */
router.get('/my-bids', verifyToken, async (req, res) => {
  const userId = req.user.id;

  try {
    // Support BOTH:
    //   ?status=pending
    //   ?status[]=pending&status[]=accepted
    const rawStatus = req.query.status ?? req.query['status[]'];
    const { limit = 100 } = req.query;

    const statusFilter =
      rawStatus === undefined ? null : Array.isArray(rawStatus) ? rawStatus : [rawStatus];

    logger.info('Fetching user bids (no join)', { userId, limit, statusFilter });

    // Their offers whose time is up lapse before they see the list.
    await gigPriceRules.lapseOffers({ userId }).catch((err) => logger.warn('Offers not lapsed', { userId, error: err.message }));

    // 1) Fetch bids (NO nested relation)
    let q = supabaseAdmin
      .from('GigBid')
      .select(
        `
        id,
        gig_id,
        user_id,
        bid_amount,
        posted_price,
        message,
        proposed_time,
        status,
        created_at,
        updated_at,
        expires_at,
        counter_amount,
        counter_message,
        countered_at,
        counter_status,
        withdrawal_reason,
        withdrawn_at,
        starts_at,
        ends_at,
        scope,
        scope_version,
        counter_include,
        sent_by_rule,
        by_hand_at
      `
      )
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(parseInt(limit, 10));

    if (statusFilter && statusFilter.length > 0) {
      q = q.in('status', statusFilter);
    }

    const { data: bids, error: bidsErr } = await q;

    if (bidsErr) {
      logger.error('Error fetching bids', {
        userId,
        message: bidsErr.message,
        details: bidsErr.details,
        hint: bidsErr.hint,
        errorCode: bidsErr.code,
      });
      return res.status(500).json({ error: 'Failed to fetch your bids' });
    }

    let safeBids = bids || [];
    const gigIds = [...new Set(safeBids.map((b) => b.gig_id).filter(Boolean))];

    // 2) Fetch related gigs (separate query)
    let gigsById = {};
    if (gigIds.length > 0) {
      const { data: gigs, error: gigsErr } = await supabaseAdmin
        .from('Gig')
        .select('id, title, description, price, category, status, user_id, accepted_by, accepted_at, started_at, payment_id, payment_status, owner_confirmed_at, requirements, scope_version, direct_invite_status')
        .in('id', gigIds);

      if (gigsErr) {
        logger.error('Error fetching gigs for bids', {
          userId,
          message: gigsErr.message,
          details: gigsErr.details,
          hint: gigsErr.hint,
          errorCode: gigsErr.code,
        });
        // Still return bids even if gig fetch fails
        gigsById = {};
      } else {
        // What the two agreed in a private request is no offer until the visit is booked; the request has its own page.
        const requests = new Set((gigs || []).filter((g) => g.status === 'draft' && g.direct_invite_status).map((g) => g.id));
        safeBids = safeBids.filter((b) => !requests.has(b.gig_id));
        for (const { direct_invite_status: _private, ...g } of gigs || []) gigsById[g.id] = g;
      }
    }

    // 3) Attach gig object to each bid for frontend compatibility
    //    Normalize 'assigned' → 'accepted' for backwards compat.
    //    The assignment terms bound at start and completion
    //    belong to the assigned worker only; other bidders receive them as null.
    const kept = await dealReserve.keptAmong(safeBids.filter((b) => Array.isArray(gigsById[b.gig_id]?.requirements)));
    const mayWithdraw = await taskBooking.withdrawable(safeBids, userId);
    const merged = safeBids.map((b) => {
      const gig = gigsById[b.gig_id] || null;
      const viewerIsWorker = Boolean(gig?.accepted_by) && String(gig.accepted_by) === String(userId);
      // How the payment stands is only read for the badge of a bid.
      const { requirements: _asked, scope_version: _version, payment_status: _payment, owner_confirmed_at: confirmedAt, ...shown } = gig || {};
      return {
        ...ownBid(gig, b, 'helper', { reserved: kept.has(b.id) }),
        // While their offer is being paid, where it says so (taskBooking.withdrawable).
        ...(mayWithdraw.has(b.gig_id) ? { can_withdraw: true } : {}),
        status: b.status === 'assigned' ? 'accepted' : b.status,
        gig: gig ? {
          ...shown,
          accepted_at: viewerIsWorker ? gig.accepted_at ?? null : null,
          started_at: viewerIsWorker ? gig.started_at ?? null : null,
          payment_id: viewerIsWorker ? gig.payment_id ?? null : null,
          // The helper's own: done and not confirmed yet is money still to come.
          owner_confirmed_at: viewerIsWorker ? confirmedAt ?? null : null,
        } : null,
      };
    });

    return res.json({
      bids: merged,
      total: merged.length,
    });
  } catch (err) {
    logger.error('My bids fetch error', { userId, error: err?.message, stack: err?.stack });
    return res.status(500).json({ error: 'Failed to fetch your bids' });
  }
});

/**
 * GET /api/gigs/bid-stats
 * Get bidding metrics for the current user
 */
router.get('/bid-stats', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;

    const { data: allBids, error } = await supabaseAdmin
      .from('GigBid')
      .select('status')
      .eq('user_id', userId);

    if (error) {
      logger.error('Error fetching bid stats', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch bid stats' });
    }

    const bids = allBids || [];
    const stats = {
      bids_submitted: bids.length,
      bids_pending: bids.filter((b) => b.status === 'pending').length,
      bids_accepted: bids.filter((b) => b.status === 'accepted' || b.status === 'assigned').length,
      bids_rejected: bids.filter((b) => b.status === 'rejected').length,
      bids_withdrawn: bids.filter((b) => b.status === 'withdrawn').length,
      bids_expired: bids.filter((b) => b.status === 'expired').length,
      accept_rate:
        bids.length > 0
          ? Math.round(
              (bids.filter((b) => b.status === 'accepted' || b.status === 'assigned').length /
                bids.length) *
                100
            )
          : 0,
    };

    res.json(stats);
  } catch (err) {
    logger.error('Bid stats error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch bid stats' });
  }
});

/**
 * GET /api/gigs/reliability/:userId
 * Get public reliability stats for a user (for profile badges).
 */
router.get('/reliability/:userId', optionalAuth, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    // A signed-in reader's blocks and preview permissions depend on their identity.
    // Keep a failed sign-in check distinct from someone opening a public link.
    const viewer = req.user?.id || null;
    const staleWebSession = req.cookies?.pantopus_session === '1'
      && !req.cookies?.pantopus_access && !req.headers.authorization;
    if (!viewer && (req.authRejected || staleWebSession)) {
      return res.status(401).json({ error: 'Invalid or expired token', code: 'SESSION_REFRESH_REQUIRED' });
    }
    if (!viewer && req.authUnavailable) {
      return res.status(503).json({ error: 'Could not check your sign-in right now. Please try again.', code: 'AUTH_UNAVAILABLE' });
    }

    const { previewAudience, previewProfileAccess } = require('../utils/profilePreview');
    const { isSearchable, isScopedBlocked, isUnpublishedBusiness } = require('../utils/visibilityPolicy');
    const linkRule = require('../services/profilePage/oldReads');
    const { data: user, error } = await supabaseAdmin
      .from('User')
      .select(
        'id, profile_visibility, account_type, no_show_count, late_cancel_count, gigs_completed, gigs_posted, reliability_score, average_rating, review_count'
      )
      .eq('id', req.params.userId)
      .maybeSingle();

    if (error && error.code !== '22P02') throw error;
    if (!user || await isUnpublishedBusiness(user.id)) {
      return res.status(404).json({ error: 'User not found' });
    }
    const preview = previewAudience(req, user.id);
    if (preview.refusal) return res.status(preview.refusal.status).json(preview.refusal.body);
    if (preview.audience || viewer !== user.id) {
      const hidden = () => res.status(403).json({ error: 'This profile is private' });
      if (user.account_type === 'system') return hidden();
      if (preview.audience) {
        if (!(await previewProfileAccess(preview.audience, user)).canOpen) return hidden();
      } else {
        const visibility = user.profile_visibility || 'public';
        if (visibility !== 'public' && !(viewer && visibility === 'registered')) return hidden();
        if (!await isSearchable(viewer, user.id)) return hidden();
        if (viewer) {
          if (await isScopedBlocked(viewer, user.id, 'any')) return hidden();
          const blockers = await supabaseAdmin.from('UserBlock').select('blocker_user_id')
            .eq('blocker_user_id', user.id).eq('blocked_user_id', viewer).limit(1);
          if (blockers.error || !Array.isArray(blockers.data)) throw blockService.blockCheckUnavailable();
          if (blockers.data.length) return hidden();
        }
      }
    }

    // The main profile link controls work and review visibility separately.
    // A badge or completion rate would reconstruct hidden reliability data.
    if (linkRule.appliesTo(req, preview.audience)) {
      const parts = await linkRule.savedLinkParts(user.id);
      if (parts) {
        const visible = linkRule.limitPublicProfile(user, parts, new Map());
        return res.json({
          user_id: user.id,
          reliability_score: null,
          completion_rate: null,
          no_show_count: 0,
          late_cancel_count: 0,
          gigs_completed: visible.gigs_completed ?? 0,
          gigs_posted: visible.gigs_posted ?? 0,
          average_rating: visible.review_count > 0 ? visible.average_rating ?? 0 : 0,
          review_count: visible.review_count ?? 0,
          badge: null,
          badge_label: null,
        });
      }
    }

    // Compute completion rate from gig data
    const totalAttempted =
      (user.gigs_completed || 0) + (user.no_show_count || 0) + (user.late_cancel_count || 0);
    const completionRate =
      totalAttempted > 0 ? Math.round(((user.gigs_completed || 0) / totalAttempted) * 100) : 100;

    // Determine badge
    let badge = null;
    const score = user.reliability_score || 100;
    if (totalAttempted >= 5 && score >= 95) badge = 'gold';
    else if (totalAttempted >= 3 && score >= 85) badge = 'silver';
    else if (totalAttempted >= 1 && score >= 70) badge = 'bronze';

    res.json({
      user_id: user.id,
      reliability_score: score,
      completion_rate: completionRate,
      no_show_count: user.no_show_count || 0,
      late_cancel_count: user.late_cancel_count || 0,
      gigs_completed: user.gigs_completed || 0,
      gigs_posted: user.gigs_posted || 0,
      average_rating: user.average_rating || 0,
      review_count: user.review_count || 0,
      badge,
      badge_label: badge
        ? {
            gold: '⭐ Top Rated — 95%+ completion',
            silver: '🥈 Reliable — 85%+ completion',
            bronze: '🥉 Active — 70%+ completion',
          }[badge]
        : null,
    });
  } catch (err) {
    logger.warn('Reliability unavailable', { errorCode: err.code });
    res.status(503).json({
      error: "This profile can't be loaded right now. Please try again.",
      code: 'PROFILE_UNAVAILABLE',
    });
  }
});

/**
 * GET /api/gigs/received-offers
 * Get bids/offers placed on gigs the current user posted.
 * Basically "offers I received from other people".
 */
router.get('/received-offers', verifyToken, async (req, res) => {
  const userId = req.user.id;

  try {
    const rawStatus = req.query.status ?? req.query['status[]'];
    const { limit = 100 } = req.query;

    const statusFilter =
      rawStatus === undefined ? null : Array.isArray(rawStatus) ? rawStatus : [rawStatus];

    // 1) Resolve all owner IDs user can act for (self + managed businesses)
    const managedBusinessIds = await getBusinessIdsWithPermissions(userId, [
      'gigs.manage',
      'gigs.post',
    ]);
    const ownerIds = Array.from(new Set([userId, ...managedBusinessIds]));

    // Filter through the current owner before limiting. Listing every Task ID in
    // the request can exceed the URL limit and miss offers beyond the first page.
    let q = supabaseAdmin
      .from('GigBid')
      .select(
        'id, gig_id, user_id, bid_amount, message, proposed_time, status, created_at, updated_at, '
        + 'gig:Gig!GigBid_gig_id_fkey!inner(id, title, description, price, category, status, user_id)'
      )
      .in('gig.user_id', ownerIds)
      .or('direct_invite_status.is.null,status.neq.draft', { referencedTable: 'gig' }) // as withoutRequests (gigSides.js)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(parseInt(limit, 10));

    if (statusFilter && statusFilter.length > 0) {
      q = q.in('status', statusFilter);
    }

    const { data: bids, error: bidsErr } = await q;

    if (bidsErr) {
      logger.error('Error fetching received offers', { error: bidsErr.message });
      return res.status(500).json({ error: 'Failed to fetch offers' });
    }

    const safeBids = bids || [];

    // Keep profile requests bounded even when the caller asks for a larger page.
    const bidders = safeBids.map((b) => ({ user_id: b.user_id }));
    const batchSize = 80;
    for (let i = 0; i < bidders.length; i += batchSize) {
      await hydrateListingCreatorIdentities(bidders.slice(i, i + batchSize));
    }

    const merged = safeBids.map((b, i) => ({
      ...b,
      bidder: serializeTaskPerson(bidders[i].creator),
    }));

    return res.json({ offers: await taskBooking.asListed(merged, { badge: false }), total: merged.length });
  } catch (err) {
    logger.error('Received offers error', { error: err?.message });
    if (err?.code === 'AUTHORIZATION_UNAVAILABLE') return res.status(503).json({ error: err.message, code: err.code });
    return res.status(500).json({ error: 'Failed to fetch received offers' });
  }
});

/**
 * GET /api/gigs/autocomplete
 * Lightweight autocomplete for the search bar.
 * Returns matching gig titles and categories.
 *
 * Query:
 *   q     (required, min 1 char) — search prefix
 *   limit (default 5, max 10)
 */
router.get('/autocomplete', async (req, res) => {
  // A withdrawn title must disappear on the next search, even for the same words.
  res.set('Cache-Control', 'private, no-store');
  try {
    const q = (req.query.q || '').trim().toLowerCase();
    if (!q) return res.json({ titles: [], categories: [] });

    const limit = Math.min(Math.max(parseInt(req.query.limit) || 5, 1), 10);

    const { data: titleRows, error: titleError } = await holdingWords(
      releasedGigs('title').eq('status', 'open'), typedWords(q), ['title'])
      .order('created_at', { ascending: false })
      .limit(limit * 4);
    if (titleError) throw new Error(titleError.message);

    // Deduplicate titles (case-insensitive)
    const seenTitles = new Set();
    const titles = [];
    for (const row of titleRows || []) {
      const lower = row.title.toLowerCase();
      if (!seenTitles.has(lower)) {
        seenTitles.add(lower);
        titles.push(row.title);
      }
      if (titles.length >= limit) break;
    }

    // Match categories from the fixed list
    const allCategories = [
      'Handyman',
      'Cleaning',
      'Moving',
      'Pet Care',
      'Child Care',
      'Tutoring',
      'Photography',
      'Cooking',
      'Delivery',
      'Tech Support',
      'Gardening',
      'Event Help',
      'Other',
    ];
    const categories = allCategories.filter((c) => c.toLowerCase().includes(q));

    return res.json({ titles, categories });
  } catch (err) {
    logger.error('Autocomplete error', { error: err?.message });
    return res.status(500).json({ error: 'Autocomplete failed' });
  }
});

/**
 * GET /api/gigs/search
 * Tasks that hold every word typed, in the title, description, category or tags; title matches first, then the newest.
 *
 * Query:
 *   q        (required, min 2 chars) — search query
 *   limit    (default 20, max 50)
 *   offset   (default 0)
 *   category (optional) — filter by category
 *   status   (default 'open')
 */
router.get('/search', verifyToken, async (req, res) => {
  try {
    const {
      q = '',
      limit = 20,
      offset = 0,
      category: rawCategory,
      status = 'open',
      latitude,
      longitude,
      radiusMiles,
    } = req.query;
    const category = canonicalGigCategory(rawCategory);
    const queryText = String(q || '').trim();
    const safeLimit = Math.min(parseInt(limit) || 20, 50);
    const safeOffset = Math.max(parseInt(offset) || 0, 0);

    if (queryText.length < 2) {
      return res.status(400).json({ error: 'Query must be at least 2 characters' });
    }

    const lat = parseFloat(latitude);
    const lon = parseFloat(longitude);
    const hasLocation = Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
    const rawRadius = parseFloat(radiusMiles);
    const miles = Number.isFinite(rawRadius) ? Math.max(1, Math.min(100, rawRadius)) : 25;

    // Every word typed, title matches first (holds_words). Without a place: tasks anywhere.
    const { data, error } = await supabaseAdmin.rpc('find_gigs_nearby_v2', {
      user_lat: hasLocation ? lat : null,
      user_lon: hasLocation ? lon : null,
      p_radius_meters: Math.round(miles * 1609.34),
      p_category: category || null,
      p_min_price: null,
      p_max_price: null,
      p_search: queryText,
      p_sort: 'relevance',
      p_limit: safeLimit + 1,
      p_offset: safeOffset,
      p_include_remote: true,
      gig_status: status || 'open',
    });
    if (error) {
      logger.error('Gig search error', { error: error.message });
      return res.status(500).json({ error: 'Failed to search gigs' });
    }

    const page = (data || []).slice(0, safeLimit);
    const hasMore = (data || []).length > safeLimit;
    const rows = await excludeBlockedPosters(page, req.user.id);

    const bidCountsByGigId = await bidCountsFor(rows);
    if (!bidCountsByGigId) return countUnavailable(res);
    const posterFields = await loadTaskPosterFields(rows);
    const result = rows.map((g) => ({
      id: g.id,
      title: g.title,
      description: g.description,
      price: g.price,
      category: g.category,
      deadline: g.deadline,
      estimated_duration: g.estimated_duration,
      user_id: g.user_id,
      status: g.status,
      accepted_by: takenBy(g, req.user.id),
      created_at: g.created_at,
      ...posterFields(g),
      bidsCount: bidCountsByGigId[String(g.id)] || 0,
      distance_meters: g.distance_meters,
      exact_city: g.exact_city,
      exact_state: g.exact_state,
      is_urgent: g.is_urgent,
      tags: g.tags,
    }));

    // `total`: what there is up to here, one more when there is another page.
    return res.json({ gigs: result, total: safeOffset + page.length + (hasMore ? 1 : 0), has_more: hasMore });
  } catch (err) {
    logger.error('Gig search error', { error: err.message });
    if (res.headersSent) return;
    return res.status(500).json({ error: 'Failed to search gigs' });
  }
});

/**
 * GET /api/gigs
 * Get all gigs with filtering, sorting, and pagination
 *
 * NOTE:
 * This endpoint is intentionally public (no verifyToken) because it powers the main browsing feed.
 * We enrich each gig with bidsCount (number of bids/offers).
 */
router.get('/', optionalAuth, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const {
      limit = 20,
      offset,
      page,
      category: rawCategory,
      minPrice,
      maxPrice,
      price_min,
      price_max,
      sort,
      sortBy,
      sortOrder,
      userId,
      user_id, // accept both naming conventions
      latitude,
      longitude,
      radiusMiles,
      includeRemote,
      engagement_mode,
      schedule_type,
      pay_type,
      max_distance, // meters — alternative to radiusMiles
      deadline, // 'today' | 'tomorrow' | 'this_week'
      search, // search query (forwarded to RPC)
      task_archetype, // archetype filter
    } = req.query;
    const category = canonicalGigCategory(rawCategory);

    const { status, error: statusError } = resolvePublicStatusFilter(req.query, 'open');
    if (statusError) {
      return res.status(400).json({ error: statusError });
    }

    const requestedUserId = userId || user_id;
    const currentUserId = req.user?.id || null; // optionalAuth: Bearer (native) or session cookie (web)
    const shouldExcludeOwnGigs = Boolean(currentUserId && !requestedUserId);

    // Resolve pagination: support both page (1-based) and offset
    const parsedLimit = Math.max(1, Math.min(100, parseInt(limit) || 20));
    let parsedOffset = 0;
    if (offset != null) {
      parsedOffset = Math.max(0, parseInt(offset) || 0);
    } else if (page != null) {
      parsedOffset = Math.max(0, parseInt(page) - 1) * parsedLimit;
    }

    // Resolve price filters: accept both naming conventions (dollars)
    const resolvedMinPrice = price_min || minPrice;
    const resolvedMaxPrice = price_max || maxPrice;

    // ── Spatial path: when latitude & longitude are provided, use find_gigs_nearby_v2 ──
    const lat = parseFloat(latitude);
    const lon = parseFloat(longitude);
    const hasLocation =
      Number.isFinite(lat) &&
      Number.isFinite(lon) &&
      lat >= -90 &&
      lat <= 90 &&
      lon >= -180 &&
      lon <= 180;

    if (hasLocation) {
      const radiusMeters = resolveBrowseRadiusMeters(max_distance, radiusMiles);
      const includeRemoteFlag = parseBooleanQuery(includeRemote, true);

      // Resolve search query
      const searchQuery = (search || '').trim() || null;

      // Map convenience sort names to the RPC's p_sort values
      const RPC_SORT_MAP = {
        newest: 'newest',
        oldest: 'newest', // RPC only supports newest; we'll keep newest as default
        price_low: 'price_asc',
        price_high: 'price_desc',
        distance: 'distance',
        price_asc: 'price_asc',
        price_desc: 'price_desc',
        best_match: 'newest', // fetch broadly, re-rank client-side
        urgency: 'newest', // urgency sort: newest as proxy (deadline filter handles the rest)
        quick: 'price_asc', // quick jobs: cheapest first
      };
      const isBestMatchSort = sort === 'best_match';
      const rpcSort = RPC_SORT_MAP[sort] || 'newest';

      // For best_match, fetch a larger window to re-rank properly
      const rpcLimit = isBestMatchSort ? Math.max(200, parsedLimit + parsedOffset) : parsedLimit;
      const rpcOffset = isBestMatchSort ? 0 : parsedOffset;

      const { data, error } = await supabaseAdmin.rpc('find_gigs_nearby_v2', {
        user_lat: lat,
        user_lon: lon,
        p_radius_meters: radiusMeters,
        p_category: category || null,
        p_min_price: resolvedMinPrice ? parseFloat(resolvedMinPrice) : null,
        p_max_price: resolvedMaxPrice ? parseFloat(resolvedMaxPrice) : null,
        p_search: searchQuery,
        p_sort: rpcSort,
        p_limit: rpcLimit,
        p_offset: rpcOffset,
        p_include_remote: includeRemoteFlag,
        gig_status: status || 'open',
      });

      if (error) {
        logger.error('Error fetching gigs nearby', { error: error.message });
        return res.status(500).json({ error: 'Failed to fetch gigs' });
      }

      let rows = data || [];

      try {
        rows = await excludeBlockedPosters(rows, currentUserId);
      } catch (blockErr) {
        logger.warn('Gig list block check unavailable', { error: blockErr.message });
        return res.status(503).json({ error: 'Failed to fetch gigs' });
      }

      if (shouldExcludeOwnGigs) {
        rows = excludeUserOwnedGigs(rows, currentUserId);
      }

      // Filter by task_archetype if provided
      if (task_archetype) {
        rows = rows.filter((g) => g.task_archetype === task_archetype);
      }

      // Apply deadline window filter (today/tomorrow/this_week narrowing)
      // Note: the RPC already excludes gigs whose deadline has passed
      if (deadline) {
        const now = new Date();
        let deadlineCutoff = null;
        if (deadline === 'today') {
          deadlineCutoff = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate(),
            23,
            59,
            59,
            999
          );
        } else if (deadline === 'tomorrow') {
          deadlineCutoff = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate() + 1,
            23,
            59,
            59,
            999
          );
        } else if (deadline === 'this_week') {
          const daysUntilSunday = 7 - now.getDay();
          deadlineCutoff = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate() + daysUntilSunday,
            23,
            59,
            59,
            999
          );
        }
        if (deadlineCutoff) {
          rows = rows.filter((g) => {
            if (g.deadline && new Date(g.deadline) <= deadlineCutoff) return true;
            // Include urgent tasks for 'today' filter even without explicit deadline
            if (deadline === 'today' && g.is_urgent) return true;
            return false;
          });
        }
      }

      // ── Exclude dismissed gigs and hidden categories ──
      if (currentUserId) {
        try {
          const excl = await getUserExclusions(currentUserId);
          rows = applyUserExclusions(rows, excl);
        } catch {}
      }

      // ── best_match re-ranking ──
      if (isBestMatchSort && rows.length > 0) {
        let affinities = [];
        if (currentUserId) {
          try {
            affinities = await affinityService.getUserAffinities(currentUserId);
          } catch {}
        }
        const ranked = rankingService.rankGigs(rows, {
          maxRadius: radiusMeters,
          affinities,
        });
        rows = ranked
          .slice(parsedOffset, parsedOffset + parsedLimit)
          .map(({ _relevanceScore, ...rest }) => rest);
      }

      // Enrich with bid counts
      const gigIds = rows.map((g) => g.id).filter(Boolean);
      const bidCountsByGigId = await bidCountsFor(rows);
      if (!bidCountsByGigId) return countUnavailable(res);
      const savedGigIds = await getViewerSavedGigIds(currentUserId, gigIds);

      // Batch-fetch exact coordinates for unlocked gigs so list/map can show exact pin (Gap 2)
      const { resolveGigPrecision: resolveForFetch } = require('../utils/locationPrivacy');
      await taskAddress.fill(rows, currentUserId);
      const unlockedGigIds = rows
        .filter((g) => resolveForFetch(g, currentUserId).locationUnlocked)
        .map((g) => g.id)
        .filter(Boolean);
      const exactCoordsByGigId = new Map();
      if (unlockedGigIds.length > 0) {
        const { data: exactRows } = await supabaseAdmin
          .from('Gig')
          .select('id, exact_location')
          .in('id', unlockedGigIds);
        for (const row of exactRows || []) {
          const coords = parsePostGISPoint(row.exact_location);
          if (coords) exactCoordsByGigId.set(String(row.id), coords);
        }
      }

      const posterFields = await loadTaskPosterFields(rows);
      const gigsWithCounts = rows.map((g) => {
        // Apply per-viewer location privacy
        const { precision, isOwner, locationUnlocked } = resolveGigPrecision(g, currentUserId);

        let approxLat = g.approx_latitude;
        let approxLng = g.approx_longitude;
        let exactCity = g.exact_city;
        let exactState = g.exact_state;
        let exactAddress = null;

        if (locationUnlocked) {
          // Viewer is owner or accepted worker — use exact coords when available for list/map pin
          const exactCoords = exactCoordsByGigId.get(String(g.id));
          if (exactCoords) {
            approxLat = exactCoords.latitude;
            approxLng = exactCoords.longitude;
          }
          exactAddress = g.exact_address || null;
        } else {
          // Blur the coordinates through the standard privacy function
          const locObj = { latitude: approxLat, longitude: approxLng };
          applyLocationPrecision(locObj, precision, isOwner, { stripAddress: false, setUnlockedFlag: false });
          approxLat = locObj.latitude;
          approxLng = locObj.longitude;
          // Strip exact address for non-authorized viewers
          exactAddress = null;
        }

        return {
          id: g.id,
          title: g.title,
          description: g.description,
          price: g.price,
          category: g.category,
          deadline: g.deadline,
          estimated_duration: g.estimated_duration,
          user_id: g.user_id,
          status: g.status,
          accepted_by: takenBy(g, currentUserId),
          created_at: g.created_at,
          ...posterFields(g),
          bid_count: bidCountsByGigId[String(g.id)] || 0,
          bidsCount: bidCountsByGigId[String(g.id)] || 0,
          viewer_has_saved: savedGigIds.has(String(g.id)),
          // Location fields (privacy-enforced)
          distance_meters: g.distance_meters,
          exact_city: exactCity,
          exact_state: exactState,
          exact_address: exactAddress,
          approx_latitude: approxLat,
          approx_longitude: approxLng,
          location_precision: g.location_precision,
          visibility_scope: g.visibility_scope,
          locationUnlocked,
          is_urgent: g.is_urgent,
          tags: g.tags,
          items: normalizeGigItems(g.items),
          scheduled_start: g.scheduled_start,
          attachments: g.attachments,
          first_image: extractFirstImage(g.attachments),
        };
      });

      return res.json({
        gigs: gigsWithCounts,
        pagination: {
          limit: parsedLimit,
          offset: parsedOffset,
          hasMore: rows.length === parsedLimit,
        },
        // Keep legacy top-level fields for backward compat
        total: null,
        limit: parsedLimit,
        offset: parsedOffset,
        page: Math.floor(parsedOffset / parsedLimit) + 1,
      });
    }

    // ── Non-spatial path: existing query logic (backward-compatible) ──

    // Resolve sort: accept convenience 'sort' param or explicit sortBy/sortOrder
    const SORT_MAP = {
      newest: { field: 'created_at', ascending: false },
      oldest: { field: 'created_at', ascending: true },
      price_low: { field: 'price', ascending: true },
      price_high: { field: 'price', ascending: false },
      ending_soon: { field: 'deadline', ascending: true },
      distance: { field: 'created_at', ascending: false }, // distance sort requires lat/lng; falls back to newest
      best_match: { field: 'created_at', ascending: false }, // best_match ranking implemented in Phase 3
      urgency: { field: 'deadline', ascending: true }, // alias for ending_soon
      quick: { field: 'price', ascending: true }, // quick jobs: cheapest first
    };
    let resolvedSortField = 'created_at';
    let resolvedAscending = false;
    if (sort && SORT_MAP[sort]) {
      resolvedSortField = SORT_MAP[sort].field;
      resolvedAscending = SORT_MAP[sort].ascending;
    } else {
      const validSortFields = ['created_at', 'price', 'deadline', 'title'];
      resolvedSortField = validSortFields.includes(sortBy) ? sortBy : 'created_at';
      resolvedAscending = sortOrder === 'asc';
    }

    // Public reads should not depend on RLS.
    let query = supabaseAdmin.from('Gig').select(
      `
        id,
        title,
        description,
        price,
        category,
        deadline,
        estimated_duration,
        user_id,
        status,
        accepted_by,
        created_at,
        engagement_mode,
        schedule_type,
        pay_type,
        attachments,
        task_archetype,
        starts_asap,
        response_window_minutes,
        pickup_address,
        dropoff_address,
        requires_license,
        scope_description,
        care_details,
        logistics_details,
        remote_details,
        urgent_details,
        event_details
      `,
      { count: 'exact' }
    );

    // Apply the database cutoff before counting and paging, then recheck the returned rows.
    query = query.neq('status', 'draft').or('undo_expires_at.is.null,undo_expires_at.lte.now');
    if (status) query = query.eq('status', status);
    if (category) query = query.eq('category', category);
    const filterUserId = requestedUserId;
    if (filterUserId) query = query.eq('user_id', filterUserId);
    if (!filterUserId && shouldExcludeOwnGigs) query = query.neq('user_id', currentUserId);
    if (resolvedMinPrice) query = query.gte('price', parseFloat(resolvedMinPrice));
    if (resolvedMaxPrice) query = query.lte('price', parseFloat(resolvedMaxPrice));
    if (engagement_mode) query = query.eq('engagement_mode', engagement_mode);
    if (schedule_type) query = query.eq('schedule_type', schedule_type);
    if (pay_type) query = query.eq('pay_type', pay_type);
    if (task_archetype) query = query.eq('task_archetype', task_archetype);

    // Exclude gigs whose deadline has already passed (non-spatial path)
    query = query.or('deadline.is.null,deadline.gt.' + new Date().toISOString());

    // Search filter (non-spatial path)
    const searchTerm = (search || '').trim();
    if (searchTerm) {
      query = holdingWords(query, typedWords(searchTerm), ['title', 'description', 'category']);
    }

    // Deadline filter (non-spatial path)
    if (deadline) {
      const now = new Date();
      let deadlineCutoff = null;
      if (deadline === 'today') {
        deadlineCutoff = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate(),
          23,
          59,
          59,
          999
        );
      } else if (deadline === 'tomorrow') {
        deadlineCutoff = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate() + 1,
          23,
          59,
          59,
          999
        );
      } else if (deadline === 'this_week') {
        const daysUntilSunday = 7 - now.getDay();
        deadlineCutoff = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate() + daysUntilSunday,
          23,
          59,
          59,
          999
        );
      }
      if (deadlineCutoff) {
        if (deadline === 'today') {
          // Include tasks with deadline today OR flagged as urgent
          query = query.or(`deadline.lte.${deadlineCutoff.toISOString()},is_urgent.eq.true`);
        } else {
          query = query.lte('deadline', deadlineCutoff.toISOString());
        }
      }
    }

    query = query.order(resolvedSortField, { ascending: resolvedAscending });

    query = query.range(parsedOffset, parsedOffset + parsedLimit - 1);

    const { data: fetchedGigs, error, count } = await query;

    if (error) {
      logger.error('Error fetching gigs', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch gigs' });
    }

    let gigs;
    try {
      gigs = await excludeBlockedPosters(fetchedGigs || [], currentUserId);
    } catch (blockErr) {
      logger.warn('Gig list block check unavailable', { error: blockErr.message });
      return res.status(503).json({ error: 'Failed to fetch gigs' });
    }

    const gigIdsFromGigs = (gigs || []).map((g) => g.id).filter(Boolean);

    const bidCountsByGigId = await bidCountsFor(gigs);
    if (!bidCountsByGigId) return countUnavailable(res);
    const savedGigIds = await getViewerSavedGigIds(currentUserId, gigIdsFromGigs);

    const posterFields = await loadTaskPosterFields(gigs);
    await taskAddress.fill(gigs, currentUserId);
    const gigsWithCounts = (gigs || []).map((g) => {
      return {
        ...listedGig(g, currentUserId),
        ...posterFields(g),
        bid_count: bidCountsByGigId[String(g.id)] || 0,
        bidsCount: bidCountsByGigId[String(g.id)] || 0,
        viewer_has_saved: savedGigIds.has(String(g.id)),
        first_image: extractFirstImage(g.attachments),
      };
    });

    return res.json({
      gigs: gigsWithCounts,
      total: count,
      limit: parsedLimit,
      offset: parsedOffset,
      page: Math.floor(parsedOffset / parsedLimit) + 1,
    });
  } catch (err) {
    logger.error('Gig fetch error', { error: err.message });
    if (res.headersSent) return;
    return res.status(500).json({ error: 'Failed to fetch gigs' });
  }
});

const MAP_ROWS = 100; // the most tasks one look at the map answers
const MAP_SEARCH_ROWS = 5000; // how many the database goes through for the ones of a kind it can't name
// How far to look and at how many: more each time, because the nearest may all be from people who are blocked.
const NEAREST = [[50000, 20], [500000, 200], [20100000, 500]];
// "Other" is also every task with no category, or with one that isn't on the list.
const OTHER_CATEGORY = `category.is.null,category.eq.Other,category.not.in.(${VALID_CATEGORIES.map((name) => `"${name}"`).join(',')})`;
/** A map function's question for one kind (or all), at most `rows` answers. */
const mapQuery = (name, args, category, rows) => (category === 'Other'
  ? supabaseAdmin.rpc(name, { ...args, p_category: null, p_limit: MAP_SEARCH_ROWS }).or(OTHER_CATEGORY).limit(rows)
  : supabaseAdmin.rpc(name, { ...args, p_category: category, p_limit: rows }));

/** The nearest place with a task the map would show this viewer, of the chosen kind; null when there is none. */
async function nearestTaskPlace({ latitude, longitude, category, status, viewerId }) {
  for (const [radius, rows] of NEAREST) {
    const { data, error } = await mapQuery('find_gigs_nearby_v2', {
      user_lat: latitude,
      user_lon: longitude,
      p_radius_meters: radius,
      p_sort: 'distance',
      p_include_remote: false,
      gig_status: status,
    }, category, rows);
    if (error) throw error;
    const [nearest] = await excludeBlockedPosters((data || []).filter((gig) => gig.approx_latitude != null), viewerId);
    if (nearest) return { latitude: nearest.approx_latitude, longitude: nearest.approx_longitude };
  }
  return null;
}

/**
 * GET /api/gigs/in-bounds
 * Return gig “pins” for the current map viewport using privacy-safe approx_location.
 * Query params:
 *  - min_lat, min_lon, max_lat, max_lon (required)
 *  - status (optional, default 'open')
 */
router.get('/in-bounds', optionalAuth, async (req, res) => {
  const startTime = process.hrtime.bigint();
  try {
    const min_lat = parseFloat(req.query.min_lat);
    const min_lon = parseFloat(req.query.min_lon);
    const max_lat = parseFloat(req.query.max_lat);
    const max_lon = parseFloat(req.query.max_lon);

    const { status, error: statusError } = resolvePublicStatusFilter(req.query, 'open');
    if (statusError) {
      return res.status(400).json({ error: statusError });
    }
    const includeRemote = parseBooleanQuery(req.query.includeRemote, true);
    const category = canonicalGigCategory(req.query.category) || null;
    const currentUserId = req.user?.id || null; // optionalAuth: Bearer (native) or session cookie (web)

    if (![min_lat, min_lon, max_lat, max_lon].every(Number.isFinite)) {
      return res
        .status(400)
        .json({ error: 'min_lat, min_lon, max_lat, max_lon are required numbers' });
    }

    const boundsArea = Math.abs((max_lat - min_lat) * (max_lon - min_lon));
    const zoomLevel = req.query.zoom ? parseFloat(req.query.zoom) : null;
    logger.info('viewport_request', {
      endpoint: '/api/gigs/in-bounds',
      bounds_area_sq_deg: Math.round(boundsArea * 10000) / 10000,
      zoom_level: zoomLevel,
    });

    // Use v2 RPC with remote gig support and enriched columns
    const find = (withRemote) => mapQuery('find_gigs_in_bounds_v2', {
      min_lat,
      min_lon,
      max_lat,
      max_lon,
      gig_status: status,
      p_include_remote: withRemote,
    }, category, MAP_ROWS);
    let { data, error } = await find(includeRemote);
    // Tasks without a place come from everywhere and count in the same newest 100. When that is full, they
    // push tasks out of the area being looked at: those come first then.
    if (!error && data?.length >= MAP_ROWS && data.some((gig) => gig.is_remote)) {
      const placed = await find(false);
      error = placed.error;
      data = [...(placed.data || []), ...data.filter((gig) => gig.is_remote)];
    }

    if (error) {
      logger.error('Error fetching gigs in bounds', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch gigs in bounds' });
    }

    let rows;
    try {
      rows = await excludeBlockedPosters(data || [], currentUserId);
    } catch (blockErr) {
      logger.warn('Gig map block check unavailable', { error: blockErr.message });
      return res.status(503).json({ error: 'Failed to fetch gigs in bounds' });
    }
    const savedGigIds = await getViewerSavedGigIds(
      currentUserId,
      rows.map((gig) => gig.id).filter(Boolean)
    );

    // Batch-fetch exact coordinates for unlocked gigs (exact pin on map)
    const { resolveGigPrecision: _resolveBoundsPre } = require('../utils/locationPrivacy');
    await taskAddress.fill(rows, currentUserId);
    const unlockedBoundsIds = rows.filter((g) => _resolveBoundsPre(g, currentUserId).locationUnlocked).map((g) => g.id).filter(Boolean);
    const exactCoordsByGigIdBounds = new Map();
    if (unlockedBoundsIds.length > 0) {
      const { data: exactBoundsRows } = await supabaseAdmin.from('Gig').select('id, exact_location').in('id', unlockedBoundsIds);
      for (const row of exactBoundsRows || []) {
        const coords = parsePostGISPoint(row.exact_location);
        if (coords) exactCoordsByGigIdBounds.set(String(row.id), coords);
      }
    }

    const posterFields = await loadTaskPosterFields(rows);
    const { resolveGigPrecision: _resolveBounds, applyLocationPrecision: _applyBounds } = require('../utils/locationPrivacy');
    const enriched = rows.map((gig) => {
      // Apply location privacy per viewer
      const { precision, isOwner, locationUnlocked } = _resolveBounds(gig, currentUserId);
      _applyBounds(gig, precision, isOwner);

      const exactCoords = locationUnlocked ? exactCoordsByGigIdBounds.get(String(gig.id)) : null;
      const out = {
        ...withoutAccountPoster(gig),
        ...posterFields(gig),
        viewer_has_saved: savedGigIds.has(String(gig.id)),
        locationUnlocked,
      };
      if (exactCoords) {
        out.latitude = exactCoords.latitude;
        out.longitude = exactCoords.longitude;
      }
      return out;
    });

    const elapsed = Number(process.hrtime.bigint() - startTime) / 1e6;
    logger.info('viewport_response', {
      endpoint: '/api/gigs/in-bounds',
      status: 200,
      result_count: enriched.length,
      response_time_ms: Math.round(elapsed * 100) / 100,
      bounds_area_sq_deg: Math.round(boundsArea * 10000) / 10000,
      zoom_level: zoomLevel,
    });

    // When nothing in the viewport can be pinned, say where the nearest task of this kind is
    let nearest_activity_center = null;
    if (!enriched.some((gig) => gig.latitude != null)) {
      nearest_activity_center = await nearestTaskPlace({
        latitude: (min_lat + max_lat) / 2,
        longitude: (min_lon + max_lon) / 2,
        category,
        status,
        viewerId: currentUserId,
      }).catch((err) => {
        logger.warn('Nearest task not found', { error: err.message });
        return null;
      });
    }

    // Response is pin-shaped + poster display fields.
    res.json({ gigs: enriched, nearest_activity_center });
  } catch (err) {
    const elapsed = Number(process.hrtime.bigint() - startTime) / 1e6;
    logger.error('Gig in-bounds fetch error', {
      error: err.message,
      response_time_ms: Math.round(elapsed * 100) / 100,
    });
    res.status(500).json({ error: 'Failed to fetch gigs in bounds' });
  }
});

/**
 * GET /api/gigs/saved
 * Current user's saved/bookmarked gigs.
 * MUST be before /:id route so "saved" is not matched as a gig ID.
 * Returns empty array when user has no saved gigs (not 404).
 */
router.get('/saved', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const userId = req.user.id;
    const { data: savedRows, error: savedErr } = await supabaseAdmin
      .from('GigSave')
      .select('gig_id, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (savedErr) {
      if (isMissingTableError(savedErr, 'GigSave')) {
        logMissingGigFeatureTableOnce('GigSave', 'saved_list');
        return res.json({ gigs: [], total: 0 });
      }
      logger.error('Saved gigs fetch error', { error: savedErr.message, userId });
      return res.status(500).json({ error: 'Failed to fetch saved gigs' });
    }

    const savedGigIds = Array.from(
      new Set((savedRows || []).map((row) => String(row.gig_id)).filter(Boolean))
    );

    if (savedGigIds.length === 0) {
      return res.json({ gigs: [], total: 0 });
    }

    const { data: gigs, error: gigsErr } = await releasedGigs(`
          id,
          title,
          description,
          price,
          category,
          deadline,
          estimated_duration,
          user_id,
          status,
          accepted_by,
          created_at,
          attachments,
          is_urgent,
          tags,
          items,
          engagement_mode,
          schedule_type,
          pay_type,
          task_archetype,
          starts_asap,
          response_window_minutes,
          pickup_address,
          dropoff_address,
          requires_license,
          scope_description,
          care_details,
          logistics_details,
          remote_details,
          urgent_details,
          event_details,
          User:user_id ( account_type )
        `).in('id', savedGigIds);

    if (gigsErr) {
      logger.error('Saved gigs fetch error', { error: gigsErr.message, userId });
      return res.status(500).json({ error: 'Failed to fetch saved gigs' });
    }

    const bidCountsByGigId = await bidCountsFor(gigs);
    if (!bidCountsByGigId) return countUnavailable(res);
    const savedOrder = new Map(savedGigIds.map((gigId, index) => [String(gigId), index]));
    const savedAt = new Map((savedRows || []).map((row) => [String(row.gig_id), row.created_at]));
    await taskAddress.fill(gigs, userId);
    const posterFields = await loadTaskPosterFields(gigs);
    const enriched = (gigs || [])
      .map(({ User: poster, ...gig }) => {
        return {
          ...listedGig(gig, userId),
          ...posterFields(gig),
          poster_account_type: poster?.account_type || null,
          bid_count: bidCountsByGigId[String(gig.id)] || 0,
          bidsCount: bidCountsByGigId[String(gig.id)] || 0,
          viewer_has_saved: true,
          saved_at: savedAt.get(String(gig.id)) || null,
          first_image: extractFirstImage(gig.attachments),
        };
      })
      .sort(
        (a, b) =>
          (savedOrder.get(String(a.id)) ?? Number.MAX_SAFE_INTEGER) -
          (savedOrder.get(String(b.id)) ?? Number.MAX_SAFE_INTEGER)
      );

    res.json({ gigs: enriched, total: enriched.length });
  } catch (err) {
    logger.error('Saved gigs fetch error', { error: err.message, userId: req.user?.id });
    res.status(500).json({ error: 'Failed to fetch saved gigs' });
  }
});

// A suggestion shows only the identity the helper makes public. A missing Local Profile
// permits a chosen handle alone. Never fill a missing name or photo from the account.
async function pastHelpers(viewerId, workerIds) {
  const [people, ratings] = await Promise.all([
    checkedSearchPeople({ viewerId, candidates: workerIds.map(userId => ({ userId })) }),
    supabaseAdmin.from('User').select('id, average_rating').in('id', workerIds),
  ]);
  if (ratings.error || !Array.isArray(ratings.data)) throw new Error('Could not read past helpers');
  const byId = new Map(ratings.data.map(worker => [worker.id, worker.average_rating]));
  const workers = new Map();
  for (const { userId: id, account, profile } of people) {
    if (!byId.has(id) || profile?.deleted_at || profile?.archived_at || (profile?.status && profile.status !== 'active')) continue;
    const type = account.account_type === 'business' ? 'business' : 'local';
    const label = chosenUsernameOrNull(profile?.display_name) || chosenUsernameOrNull(profile ? profile.handle : account.username);
    if (!label) continue;
    const displayName = shownName(id, label, { chosen: type === 'business' || isWritten(label, account) });
    workers.set(id, { type, id, displayName, avatarUrl: profile?.avatar_url || null, rating: byId.get(id) ?? null });
  }
  return workers;
}

/**
 * GET /api/gigs/rebookable
 * Suggested past helpers only. A receipt grants no permission to invite or pay.
 * Deduplicates by worker + category, keeping the most recent.
 * MUST be before /:gigId routes so "rebookable" is not matched as a gig ID.
 */
router.get('/rebookable', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const userId = req.user.id;
    const sixMonthsAgo = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000).toISOString();

    // 1. Fetch completed gigs posted by the user within the last 6 months
    const { data: gigs, error: gigsErr } = await supabaseAdmin
      .from('Gig')
      .select('id, title, category, price, accepted_by, owner_confirmed_at, exact_city, exact_state')
      .eq('user_id', userId)
      .eq('status', 'completed')
      .not('accepted_by', 'is', null)
      .gte('owner_confirmed_at', sixMonthsAgo)
      .order('owner_confirmed_at', { ascending: false })
      .limit(50);

    if (gigsErr) {
      logger.error('Rebookable gigs query error', { error: gigsErr.message, userId });
      return res.status(500).json({ error: 'Failed to fetch rebookable gigs' });
    }

    if (!gigs || gigs.length === 0) {
      return res.json({ rebookable: [] });
    }

    // 2. Deduplicate by worker + category (keep most recent, already sorted desc)
    const seen = new Set();
    const deduped = [];
    for (const gig of gigs) {
      if (!gig.accepted_by || gig.accepted_by === userId) continue;
      const key = `${gig.accepted_by}::${gig.category}`;
      if (!seen.has(key)) {
        seen.add(key);
        deduped.push(gig);
      }
    }
    if (!deduped.length) return res.json({ rebookable: [] });

    // Scope both directions to these helpers so unrelated blocks cannot fill the result page.
    const candidates = [...new Set(deduped.map(g => g.accepted_by))];
    const ids = candidates.join(',');
    const { data: blocks, error: blockErr, count } = await supabaseAdmin
      .from('UserBlock')
      .select('blocker_user_id, blocked_user_id', { count: 'exact' })
      .or(`and(blocker_user_id.eq.${userId},blocked_user_id.in.(${ids})),` +
        `and(blocked_user_id.eq.${userId},blocker_user_id.in.(${ids}))`);
    if (blockErr || !Array.isArray(blocks) || count !== blocks.length) {
      return res.status(503).json({ error: 'Could not check past helpers. Please retry.' });
    }
    const blocked = blockService.blockedIdsFromRows(userId, blocks);

    // 3. Fetch workers: each is named by their Local Profile, as the task names them, with their rating
    const workerIds = candidates.filter(id => !blocked.has(id));
    if (!workerIds.length) return res.json({ rebookable: [] });
    let workerMap;
    try {
      workerMap = await pastHelpers(userId, workerIds);
    } catch {
      return res.status(503).json({ error: 'Could not check past helpers. Please retry.' });
    }
    const limited = deduped.filter(gig => workerMap.has(gig.accepted_by)).slice(0, 10);
    if (!limited.length) return res.json({ rebookable: [] });

    // 4. Fetch poster's reviews for these gigs (batch)
    const gigIds = limited.map(g => g.id);
    const { data: reviews, error: reviewsErr } = await supabaseAdmin
      .from('Review')
      .select('gig_id, rating, comment')
      .in('gig_id', gigIds)
      .eq('reviewer_id', userId);

    if (reviewsErr) {
      logger.error('Rebookable reviews query error', { error: reviewsErr.message });
    }

    const reviewMap = {};
    for (const r of (reviews || [])) {
      reviewMap[r.gig_id] = { rating: r.rating, comment: r.comment };
    }

    // 5. Build response
    const rebookable = limited.map(gig => {
      return {
        id: gig.id,
        title: gig.title,
        category: gig.category,
        price: gig.price,
        completedAt: gig.owner_confirmed_at,
        worker: workerMap.get(gig.accepted_by),
        myReview: reviewMap[gig.id] || null,
        city: gig.exact_city,
        state: gig.exact_state,
      };
    });

    res.json({ rebookable });
  } catch (err) {
    logger.error('Rebookable gigs fetch error', { error: err.message, userId: req.user?.id });
    res.status(500).json({ error: 'Failed to fetch rebookable gigs' });
  }
});

/**
 * GET /api/gigs/price-benchmark
 * Returns price intelligence for a given gig/task category.
 * Query params: category (required), lat, lng, duration_hours (then a typical range stands in where nothing is finished yet)
 * MUST be before /:gigId routes so "price-benchmark" is not matched as a gig ID.
 */
router.get('/price-benchmark', optionalAuth, async (req, res) => {
  try {
    const { category, lat, lng, radiusMiles, duration_hours: durationHours } = req.query;

    if (!category) {
      return res.status(400).json({ error: 'category is required' });
    }

    const benchmark = await gigPricingService.getGigPriceBenchmark({
      category: canonicalGigCategory(category),
      latitude: typeof lat === 'string' && lat.trim() ? Number(lat) : undefined,
      radiusMiles: radiusMiles === undefined ? undefined : Number(radiusMiles),
      longitude: typeof lng === 'string' && lng.trim() ? Number(lng) : undefined,
      durationHours: durationHours === undefined ? undefined : Number(durationHours),
    });

    res.json({ benchmark });
  } catch (err) {
    logger.error('Gig price benchmark error', { error: err.message });
    res.status(500).json({ error: 'Failed to get price benchmark' });
  }
});

/**
 * GET /api/gigs/requirements?category&text
 * What a job of this kind can include, for the composer and the bid form.
 * MUST be before /:gigId routes so "requirements" is not matched as a gig ID.
 */
/** The rows this person let Pantopus tick for them, and one that could be remembered (services/deals/learn); neither without that switch. */
async function requirementsOf(user, category, text) {
  const { use, ...learn } = { use: require('../services/deals/learn/use'), ...require('../services/deals/learn') };
  const live = await use.liveFor(user);
  if (!live) return jobScope.catalogue(category, text);
  const list = jobScope.catalogue(category, text, use.includes(jobScope.catalogue(category).category, live));
  const now = require('../services/deals/words').at(Date.now(), await require('../services/ai/plainTimes').zoneFor(user.id));
  return { ...list, suggestion: await learn.suggestionFor(user, (one) => one.key === 'task_includes' && one.scope === list.category, now, now.zoneName).catch(() => null) };
}

router.get('/requirements', verifyToken, scopeRoute(async (req, res) => {
  if (typeof req.query.category !== 'string' || !req.query.category) return res.status(400).json({ error: 'category is required' });
  return res.json(await requirementsOf(req.user, req.query.category, typeof req.query.text === 'string' ? req.query.text : ''));
}));

/** POST /api/gigs/requirements { category, text }: the same with the task's words, which don't belong in an address. */
router.post('/requirements', verifyToken, dealQuestionLimiter, validate(Joi.object({
  category: Joi.string().max(100).required(), text: Joi.string().max(5000).allow('', null),
}), { hide: ['text'] }), scopeRoute(async (req, res) => res.json(await requirementsOf(req.user, req.body.category, req.body.text || ''))));

/**
 * POST /api/gigs/:gigId/save
 * Save/bookmark a gig for the current user.
 */
router.post('/:gigId/save', verifyToken, async (req, res) => {
  try {
    const { gigId } = req.params;
    const userId = req.user.id;

    const { data: gig, error: gigErr } = await releasedGig(gigId, 'id');

    if (gigErr) {
      logger.error('Gig save lookup error', { gigId, userId, error: gigErr.message });
      return res.status(500).json({ error: 'Failed to save gig' });
    }

    if (!gig) {
      return res.status(404).json({ error: 'Gig not found' });
    }

    const { data: existingSave, error: existingErr } = await supabaseAdmin
      .from('GigSave')
      .select('id')
      .eq('gig_id', gigId)
      .eq('user_id', userId)
      .maybeSingle();

    if (existingErr) {
      if (isMissingTableError(existingErr, 'GigSave')) {
        logMissingGigFeatureTableOnce('GigSave', 'save');
        return res.status(503).json({
          error: 'Save feature is unavailable until database migrations are applied',
        });
      }
      logger.error('Gig save lookup error', { gigId, userId, error: existingErr.message });
      return res.status(500).json({ error: 'Failed to save gig' });
    }

    if (!existingSave) {
      const { error: insertErr } = await supabaseAdmin.from('GigSave').insert({
        gig_id: gigId,
        user_id: userId,
      });

      // 23505: saved by another tap at the same moment.
      if (insertErr && insertErr.code !== '23505') {
        if (isMissingTableError(insertErr, 'GigSave')) {
          logMissingGigFeatureTableOnce('GigSave', 'save');
          return res.status(503).json({
            error: 'Save feature is unavailable until database migrations are applied',
          });
        }
        logger.error('Gig save insert error', { gigId, userId, error: insertErr.message });
        return res.status(500).json({ error: 'Failed to save gig' });
      }
    }

    res.json({ message: 'Gig saved', saved: true });
  } catch (err) {
    logger.error('Gig save error', { error: err.message, gigId: req.params.gigId });
    res.status(500).json({ error: 'Failed to save gig' });
  }
});

/**
 * DELETE /api/gigs/:gigId/save
 * Remove a saved gig for the current user.
 */
router.delete('/:gigId/save', verifyToken, async (req, res) => {
  try {
    const { gigId } = req.params;
    const userId = req.user.id;

    const { error } = await supabaseAdmin
      .from('GigSave')
      .delete()
      .eq('gig_id', gigId)
      .eq('user_id', userId);

    if (error) {
      if (isMissingTableError(error, 'GigSave')) {
        logMissingGigFeatureTableOnce('GigSave', 'unsave');
        return res.status(503).json({
          error: 'Save feature is unavailable until database migrations are applied',
        });
      }
      logger.error('Gig unsave error', { gigId, userId, error: error.message });
      return res.status(500).json({ error: 'Failed to unsave gig' });
    }

    res.json({ message: 'Gig unsaved', saved: false });
  } catch (err) {
    logger.error('Gig unsave error', { error: err.message, gigId: req.params.gigId });
    res.status(500).json({ error: 'Failed to unsave gig' });
  }
});

/**
 * POST /api/gigs/:gigId/report
 * Report a gig for moderation review.
 */
router.post('/:gigId/report', verifyToken, samePress, validate(reportGigSchema), async (req, res) => {
  try {
    const { gigId } = req.params;
    const { reason, details } = req.body;
    const userId = req.user.id;

    // Posters, their authorized team and the assigned worker can still report a private task.
    const { data: gig, error: gigErr } = await gigForViewer(gigId, 'id, user_id, accepted_by', userId);

    if (gigErr) {
      logger.error('Gig report lookup error', { gigId, userId, error: gigErr.message });
      return res.status(500).json({ error: 'Failed to report gig' });
    }

    if (!gig) {
      return res.status(404).json({ error: 'Gig not found' });
    }

    const { data: existingReport, error: existingErr } = await supabaseAdmin
      .from('GigReport')
      .select('id')
      .eq('gig_id', gigId)
      .eq('reported_by', userId)
      .maybeSingle();

    if (existingErr) {
      if (isMissingTableError(existingErr, 'GigReport')) {
        logMissingGigFeatureTableOnce('GigReport', 'report');
        return res.status(503).json({
          error: 'Report feature is unavailable until database migrations are applied',
        });
      }
      logger.error('Gig report lookup error', { gigId, userId, error: existingErr.message });
      return res.status(500).json({ error: 'Failed to report gig' });
    }

    if (!existingReport) {
      const { data: inserted, error: insertErr } = await supabaseAdmin.from('GigReport').insert({
        gig_id: gigId,
        reported_by: userId,
        reason,
        details: details || null,
      }).select('id').maybeSingle();

      if (insertErr) {
        if (isMissingTableError(insertErr, 'GigReport')) {
          logMissingGigFeatureTableOnce('GigReport', 'report');
          return res.status(503).json({
            error: 'Report feature is unavailable until database migrations are applied',
          });
        }
        logger.error('Gig report insert error', { gigId, userId, error: insertErr.message });
        return res.status(500).json({ error: 'Failed to report gig' });
      }
      require('../services/adminAlerts').notifyReportToReview({ kind: 'gig', reason, reportId: inserted?.id }).catch(() => {});
    }

    res.json({
      message: existingReport
        ? 'Gig already reported. We will review it shortly.'
        : 'Gig reported successfully. We will review it shortly.',
      already_reported: Boolean(existingReport),
    });
  } catch (err) {
    logger.error('Gig report error', { error: err.message, gigId: req.params.gigId });
    res.status(500).json({ error: 'Failed to report gig' });
  }
});

// ============ BROWSE SECTIONS ENDPOINT ============

const { getGigClusters } = require('../services/gig/clusterService');

/**
 * GET /api/gigs/browse
 * Returns pre-sectioned data for the task browse feed.
 * Query params: lat, lng (required), radius (optional, meters, default 100mi)
 */
router.get('/browse', optionalAuth, async (req, res) => {
  // Even guest sections can change when Undo expires or a Task disappears.
  res.set('Cache-Control', 'private, no-store');
  const startTime = Date.now();
  try {
    const lat = parseFloat(req.query.lat);
    const lng = parseFloat(req.query.lng);

    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return res.status(400).json({ error: 'Valid lat and lng query parameters are required' });
    }

    const radius = Math.min(
      Math.max(parseInt(req.query.radius, 10) || DEFAULT_BROWSE_RADIUS_METERS, MIN_BROWSE_RADIUS_METERS),
      MAX_BROWSE_RADIUS_METERS
    );
    const taskArchetype = req.query.task_archetype || null;
    const userId = req.user?.id || null; // optionalAuth: Bearer (native) or session cookie (web)

    // Fetch all open gigs in radius (generous batch for sectioning)
    const fetchStart = Date.now();
    const { data: allGigs, error: rpcError } = await supabaseAdmin.rpc('find_gigs_nearby_v2', {
      user_lat: lat,
      user_lon: lng,
      p_radius_meters: radius,
      p_category: null,
      p_min_price: null,
      p_max_price: null,
      p_search: null,
      p_sort: 'newest',
      p_limit: 500,
      p_offset: 0,
      p_include_remote: true,
      gig_status: 'open',
    });

    const fetchMs = Date.now() - fetchStart;
    if (rpcError) {
      logger.error('Browse RPC error', { error: rpcError.message });
      return res.status(500).json({ error: 'Failed to fetch gigs' });
    }

    let unblockedGigs;
    try {
      unblockedGigs = await excludeBlockedPosters(allGigs || [], userId);
    } catch (blockErr) {
      logger.warn('Browse block check unavailable', { error: blockErr.message });
      return res.status(503).json({ error: 'Failed to fetch gigs' });
    }
    const visibleGigs = excludeUserOwnedGigs(unblockedGigs, userId);

    // ── Fetch user context (optional, non-blocking) ──
    let userAffinities = [];
    let exclusions = { dismissedGigIds: new Set(), hiddenCategories: new Set() };
    if (userId) {
      try {
        [userAffinities, exclusions] = await Promise.all([
          affinityService.getUserAffinities(userId),
          getUserExclusions(userId),
        ]);
      } catch {
        // Non-fatal — ranking falls back to distance + recency only
      }
    }

    // ── Apply user exclusions (dismissed gigs + hidden categories) ──
    let filteredGigs = applyUserExclusions(visibleGigs, exclusions);

    // ── Filter by task_archetype if provided ──
    if (taskArchetype) {
      filteredGigs = filteredGigs.filter((g) => g.task_archetype === taskArchetype);
    }

    const totalActive = filteredGigs.length;

    // ── Batch-fetch exact coordinates for unlocked gigs (exact pin on map) ──
    const { resolveGigPrecision: _resolveBrowsePre } = require('../utils/locationPrivacy');
    await taskAddress.fill(filteredGigs, userId);
    const unlockedBrowseIds = filteredGigs.filter((g) => _resolveBrowsePre(g, userId).locationUnlocked).map((g) => g.id).filter(Boolean);
    const exactCoordsByGigIdBrowse = new Map();
    if (unlockedBrowseIds.length > 0) {
      const { data: exactBrowseRows } = await supabaseAdmin.from('Gig').select('id, exact_location').in('id', unlockedBrowseIds);
      for (const row of exactBrowseRows || []) {
        const coords = parsePostGISPoint(row.exact_location);
        if (coords) exactCoordsByGigIdBrowse.set(String(row.id), coords);
      }
    }

    // ── Apply location privacy to all gigs ──
    const { resolveGigPrecision: _resolveBrowse, applyLocationPrecision: _applyBrowse } = require('../utils/locationPrivacy');
    for (const g of filteredGigs) {
      const { precision, isOwner, locationUnlocked } = _resolveBrowse(g, userId);
      _applyBrowse(g, precision, isOwner);
      g.locationUnlocked = locationUnlocked;
      const exactCoords = locationUnlocked ? exactCoordsByGigIdBrowse.get(String(g.id)) : null;
      if (exactCoords) {
        g.latitude = exactCoords.latitude;
        g.longitude = exactCoords.longitude;
        if (g.approx_latitude != null) g.approx_latitude = exactCoords.latitude;
        if (g.approx_longitude != null) g.approx_longitude = exactCoords.longitude;
      }
    }

    // ── Build sections in parallel ──
    const sectionStart = Date.now();

    const [clusters, bestMatches, urgent, highPaying, newToday, quickJobs] = await Promise.all([
      // clusters — from the already-filtered browse set
      getGigClusters({ gigs: filteredGigs, limit: 6 }).catch((err) => {
        logger.warn('Browse: clusters failed', { error: err.message });
        return [];
      }),

      // best_matches — ranked by composite relevance score
      Promise.resolve().then(() => {
        const ranked = rankingService.rankGigs(filteredGigs, {
          maxRadius: radius,
          affinities: userAffinities,
        });
        return ranked.slice(0, 5).map(({ _relevanceScore, ...rest }) => rest);
      }),

      // urgent — deadline today/tomorrow or urgency keywords
      Promise.resolve().then(() => {
        const now = new Date();
        const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2, 0, 0, 0, 0);
        const urgencyWords = /\b(asap|urgent|today|immediately|emergency|rush)\b/i;

        const matches = filteredGigs.filter((g) => {
          if (g.is_urgent) return true;
          if (g.deadline && new Date(g.deadline) < tomorrow) return true;
          if (urgencyWords.test(g.title || '')) return true;
          return false;
        });

        // Sort by deadline ASC (soonest first), nulls last
        matches.sort((a, b) => {
          const da = a.deadline ? new Date(a.deadline).getTime() : Infinity;
          const db = b.deadline ? new Date(b.deadline).getTime() : Infinity;
          return da - db;
        });
        return matches.slice(0, 5);
      }),

      // high_paying — above 65th percentile price
      Promise.resolve().then(() => {
        const prices = filteredGigs
          .map((g) => parseFloat(g.price))
          .filter((p) => Number.isFinite(p))
          .sort((a, b) => a - b);

        if (prices.length < 5) return []; // too few to compute percentile

        const p65Index = Math.floor(prices.length * 0.65);
        const p65 = prices[p65Index];

        const matches = filteredGigs
          .filter((g) => parseFloat(g.price) >= p65)
          .sort((a, b) => parseFloat(b.price) - parseFloat(a.price))
          .slice(0, 5);

        return matches.length >= 3 ? matches : [];
      }),

      // new_today — posted in last 24h
      Promise.resolve().then(() => {
        const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
        return filteredGigs
          .filter((g) => g.created_at && new Date(g.created_at) >= cutoff)
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
          .slice(0, 10);
      }),

      // quick_jobs — under $100
      Promise.resolve().then(() => {
        const matches = filteredGigs
          .filter((g) => parseFloat(g.price) < 100)
          .sort((a, b) => parseFloat(a.price) - parseFloat(b.price))
          .slice(0, 5);
        return matches.length >= 2 ? matches : [];
      }),
    ]);

    const sectionMs = Date.now() - sectionStart;
    const totalMs = Date.now() - startTime;

    logger.info('Browse sections built', {
      totalMs,
      fetchMs,
      sectionMs,
      totalActive,
      counts: {
        best_matches: bestMatches.length,
        urgent: urgent.length,
        clusters: clusters.length,
        high_paying: highPaying.length,
        new_today: newToday.length,
        quick_jobs: quickJobs.length,
      },
    });

    // Enrich gigs with first_image for thumbnails
    const addFirstImage = (gigs) =>
      gigs.map((g) => ({
        ...withoutAccountPoster(g),
        first_image: extractFirstImage(g.attachments),
      }));

    const result = {
      sections: {
        best_matches: addFirstImage(bestMatches),
        urgent: addFirstImage(urgent),
        clusters,
        high_paying: addFirstImage(highPaying),
        new_today: addFirstImage(newToday),
        quick_jobs: addFirstImage(quickJobs),
      },
      total_active: totalActive,
      radius_used: radius,
    };

    res.json(result);
  } catch (err) {
    logger.error('Browse endpoint error', { error: err.message, stack: err.stack });
    res.status(500).json({ error: 'Failed to build browse feed' });
  }
});

// ============================================================
// HIDDEN CATEGORIES (static routes — must come before /:id)
// ============================================================

/**
 * GET /api/gigs/hidden-categories
 * Get current user's hidden categories.
 */
router.get('/hidden-categories', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { data, error } = await supabaseAdmin
      .from('user_hidden_categories')
      .select('category, hidden_at')
      .eq('user_id', userId);

    if (error) {
      logger.error('Get hidden categories error', { error: error.message });
      return res.status(500).json({ error: 'Failed to get hidden categories' });
    }

    return res.json({ categories: (data || []).map((r) => r.category) });
  } catch (err) {
    logger.error('Hidden categories error', { error: err.message });
    return res.status(500).json({ error: 'Failed to get hidden categories' });
  }
});

/**
 * POST /api/gigs/hidden-categories
 * Hide a category.
 */
router.post('/hidden-categories', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { category } = req.body;

    if (!category || typeof category !== 'string') {
      return res.status(400).json({ error: 'Category is required' });
    }

    const { error } = await supabaseAdmin.from('user_hidden_categories').upsert(
      {
        user_id: userId,
        category: canonicalGigCategory(category.trim()),
        hidden_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,category' }
    );

    if (error) {
      logger.error('Hide category error', { error: error.message });
      return res.status(500).json({ error: 'Failed to hide category' });
    }

    return res.json({ success: true });
  } catch (err) {
    logger.error('Hide category error', { error: err.message });
    return res.status(500).json({ error: 'Failed to hide category' });
  }
});

/**
 * DELETE /api/gigs/hidden-categories/:category
 * Unhide a category.
 */
router.delete('/hidden-categories/:category', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { category } = req.params;

    await supabaseAdmin
      .from('user_hidden_categories')
      .delete()
      .eq('user_id', userId)
      .in('category', [...new Set([category, canonicalGigCategory(category)])]);

    return res.json({ success: true });
  } catch (err) {
    logger.error('Unhide category error', { error: err.message });
    return res.status(500).json({ error: 'Failed to unhide category' });
  }
});

// -------------------- PARAM ROUTES (MUST COME AFTER STATIC) --------------------

/** Current personal poster only. A suggestion neither contacts a business nor holds a time. */
router.get('/:id/outreach', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { businessChoices } = require('../services/gig/outreach');
    const view = await businessChoices(req.params.id, req.user.id);
    if (!view) return res.status(404).json({ error: 'No business suggestions for this task.' });
    // Still a 404: every app and older page shows no card for it. The reason is for a page that was open from before.
    if (!view.asking && !view.businesses.length) {
      return res.status(404).json({ error: 'Someone has offered to do this task, so you can’t ask businesses here.', code: 'TASK_NOT_ASKING' });
    }
    const scope = getRequestSessionScope(req);
    return res.json({ ...view, gigId: req.params.id, actorId: scope.actor_id, sessionScope: scope.session_scope });
  } catch {
    return res.status(503).json({ error: 'Could not check for local businesses. Try again.' });
  }
});

/**
 * GET /api/gigs/:id
 * Get a single gig by ID. optionalAuth resolves the viewer from a Bearer token (native) or the web
 * session cookie; a revoked session reads as anonymous, as on the app's other soft-auth reads.
 */
router.get('/:id', optionalAuth, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { id } = req.params;
    const currentUserId = req.user?.id || null;

    // The owner's and the worker's view differs from everyone else's (who the worker is,
    // access details, exact times). A rejected token (expired, invalid or revoked) or the
    // web's session flag without its access cookie gets a 401, as verifyToken would, so the
    // client refreshes and asks again instead of showing the worker a stranger's view. An
    // unreachable auth service still falls back to the anonymous view.
    const staleWebSession = req.cookies?.pantopus_session === '1'
      && !req.cookies?.pantopus_access && !req.headers.authorization;
    if (!currentUserId && (req.authRejected || staleWebSession)) {
      return res.status(401).json({ error: 'Invalid or expired token', code: 'SESSION_REFRESH_REQUIRED' });
    }

    const { data: gig, error, isParticipant: canViewPrivateWork = false } = await gigForViewer(id, `
        *,
        creator:user_id (
          id,
          username,
          name,
          first_name,
          last_name,
          profile_picture_url,
          account_type,
          city,
          state
        ),
        acceptedBy:accepted_by (
          id,
          username,
          name
        )
      `, currentUserId);

    // No row, or an id that isn't a UUID, is "not found"; a failed read is not.
    if (error && !['PGRST116', '22P02'].includes(error.code)) {
      logger.warn('Gig read failed', { gigId: id, errorCode: error.code });
      return res.status(503).json({ error: 'This task could not be loaded. Please try again.' });
    }
    if (!gig) {
      return res.status(404).json({ error: 'Gig not found' });
    }

    if (gig.exact_location) {
      const coords = parsePostGISPoint(gig.exact_location);
      gig.location = coords;
    }

    const savedGigIds = await getViewerSavedGigIds(currentUserId, [gig.id]);
    gig.viewer_has_saved = savedGigIds.has(String(gig.id));

    // A non-poster sees the same count without access to the individual offers.
    let countQuery = supabaseAdmin.from('GigBid').select('id', { count: 'exact', head: true }).eq('gig_id', gig.id);
    if (gig.status === 'open') {
      const held = HELD_OFFERS.map((status) => 'status.eq.' + status);
      countQuery = countQuery.in('status', LIVE_OFFER_STATUSES)
        .or([...held, 'expires_at.is.null', 'expires_at.gt.' + new Date().toISOString()].join(','));
    }
    const { count: bidCount, error: bidCountError } = await countQuery;
    if (bidCountError || !Number.isSafeInteger(bidCount)) return countUnavailable(res);
    gig.bid_count = bidCount;

    const placeZone = gig.exact_location ? gigZone(gig) : null;
    const taskZone = currentUserId && placeZone && await scopeOn(req.user) ? placeZone : null;
    delete gig.exact_location;
    delete gig.approx_location;

    // Enforce location privacy based on precision + viewer relationship
    await taskAddress.fill([gig], currentUserId);
    const { precision, isOwner, locationUnlocked } = resolveGigPrecision(gig, currentUserId);
    if (gig.location) {
      applyLocationPrecision(gig.location, precision, isOwner, { stripAddress: false, setUnlockedFlag: false });
    }
    applyLocationPrecision(gig, precision, isOwner);
    gig.locationUnlocked = locationUnlocked;

    // The clock at the task, for a helper who names a time from somewhere else. Read before the exact place is taken out.
    if (taskZone) gig.time_zone = taskZone;

    // The poster, and the worker for those who see them, are named by their Local Profile, as on their listings and posts.
    await Promise.all([
      hydrateListingCreatorIdentities(gig),
      canViewPrivateWork && hydrateTaskPeople([gig], ['acceptedBy']),
    ]);
    // Who looked is counted, once a person, for the poster's own insights (services/insights/taskPages); the page never waits for it.
    if (currentUserId && !canViewPrivateWork) {
      supabaseAdmin.rpc('record_gig_look', { p_gig_id: gig.id, p_user_id: currentUserId })
        .then(({ error: lookError }) => { if (lookError) logger.warn('gig.look_not_counted', { gigId: gig.id, error: lookError.message }); }, () => {});
    }
    const shown = serializeGigForViewer(gig, { canViewPrivateWork, viewerId: currentUserId });
    // What the poster filled in, as one list that every app shows the same way.
    const isHelper = Boolean(currentUserId) && String(gig.accepted_by) === String(currentUserId);
    Object.assign(shown, gigAnswers.listFor({ ...gig, time_zone: placeZone }, { partOfIt: canViewPrivateWork, poster: canViewPrivateWork && !isHelper }));
    if (taskAddress.isHeldBack(gig, currentUserId)) Object.assign(shown, { answers: (shown.answers || []).filter((one) => !one.helper_only), answers_note: taskAddress.laterLine(gig) });
    // Nobody took it in time: what its poster reads, and can do.
    if (canViewPrivateWork && !isHelper) {
      const ended = await needNow.endedView(gig);
      if (ended) shown.nobody_took = ended;
    }
    // Between "done" and "confirmed" both sides read what happens without an answer, and until when.
    const confirming = require('../services/gigConfirm');
    if (canViewPrivateWork && confirming.isWaiting(gig)) {
      const worker = String(gig.accepted_by) === String(currentUserId);
      const other = worker ? await loadTaskPersonName(gig.user_id, 'The poster', gig.accepted_by) : '';
      shown.confirm_note = confirming.confirmNote(gig, { worker, other });
    }
    // Booked by Pantopus itself: each of the two reads what stands about it, and nobody else that it was (services/deals/spend/taskBooking.js).
    if (currentUserId) Object.assign(shown, await taskBooking.beside(req.user, gig));
    // Which version of the task this is, for whoever answers it: their app sends it back with the offer.
    if (currentUserId && gig.status === 'open' && !canViewPrivateWork && await taskBooking.asksWhatWasRead()) shown.read_key = await taskBooking.keyOf(gig.id);
    const ending = require('../services/gigEnding');
    if (canViewPrivateWork && ending.hasStarted(gig)) shown.ending = await endingView(gig, currentUserId);
    // Something went wrong, and support looks at it: each of the two reads their own cases.
    if (canViewPrivateWork && gig.accepted_by) {
      const cases = await require('../services/gigCases').forReader(gig, currentUserId)
        .catch((err) => { logger.warn('A task is shown without its cases', { gigId: gig.id, error: err.message }); return null; });
      if (cases) shown.support_cases = cases;
    }
    // Before the start: a new time that was suggested, or the way to suggest one.
    if (canViewPrivateWork && gig.status === 'assigned' && gig.accepted_by) {
      // Without it the page still opens, only without this line.
      const newTime = await require('../services/gigNewTime').viewFor(gig, { worker: isHelper })
        .catch((err) => { logger.warn('A task is shown without its suggested time', { gigId: gig.id, error: err.message }); return undefined; });
      if (newTime !== undefined) shown.new_time = newTime;
    }
    // The picked helper of a paid task who can't be paid yet: what to do, in one sentence and a button. Nobody else reads it.
    if (isHelper) {
      const setup = await require('../services/payoutSetup').forTask(gig, currentUserId)
        .catch((err) => { logger.warn('A task is shown without the payout setup', { gigId: gig.id, error: err.message }); return null; });
      if (setup) shown.payout_setup = setup;
    }
    // One visit of a schedule, ahead or called off: whether the others stay.
    if (canViewPrivateWork && gig.series_id) {
      const schedule = await scheduleBeside(gig.id, currentUserId);
      if (schedule) shown.schedule = schedule;
    }
    // Whoever blocked the other side of the task reads their way out of it; nobody else learns of the block.
    if (canViewPrivateWork && gig.accepted_by && ['assigned', 'in_progress', 'completed'].includes(gig.status) && !gig.owner_confirmed_at) {
      const blocked = await require('../services/blockedTasks').onTask(gig, currentUserId).catch(() => null);
      if (blocked) shown.blocked = blocked;
    }
    // Across a block the other's own words stay away (services/blockedTasks.js).
    if (canViewPrivateWork && gig.accepted_by) {
      if (shown.cancellation_reason) shown.cancellation_reason = await require('../services/blockedTasks').reasonFor({ ...gig, cancellation_reason: shown.cancellation_reason }, currentUserId);
      if (gig.worker_ack_note && Date.parse(gig.worker_ack_updated_at) > Date.parse(gig.accepted_at)
        && (isHelper || await require('../services/blockedTasks').wordsPass(gig))) {
        shown.worker_ack_note = gig.worker_ack_note;
      }
      if (shown.owner_confirmation_note && isHelper && !(await require('../services/blockedTasks').wordsPass(gig))) shown.owner_confirmation_note = null;
    }
    res.json({ gig: shown });
  } catch (err) {
    logger.error('Gig fetch error', { error: err.message, gigId: req.params.id });
    res.status(500).json({ error: 'Failed to fetch gig' });
  }
});

// Older servers strip unknown fields on the original route, including the
// version and offer guard. A reviewed save must fail there without writing.
router.patch('/:id/reviewed', verifyToken, validate(
  updateGigSchema.fork('expected_updated_at', (field) => field.required()),
), saveGigEdits);
router.patch('/:id', verifyToken, validate(updateGigSchema), saveGigEdits);

// Android reports PostgREST's UTC offset as Z. Match that spelling without
// passing through Date, which would discard the last three version digits.
function matchesEditVersion(expected, stored) {
  return typeof stored === 'string' && (expected === stored || expected === stored.replace(/\+00:00$/, 'Z'));
}

async function saveGigEdits(req, res) {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    logger.info('Updating gig', { gigId: id, userId });

    // Verify ownership
    // Use admin client for existence lookup so RLS visibility does not cause false 404s.
    const { data: existingGig, error: fetchError } = await supabaseAdmin
      .from('Gig')
      .select('id, user_id, created_by, beneficiary_user_id, status, updated_at, deadline, scheduled_start, time_window_start, time_window_end, price, pay_type, engagement_mode, category, requirements, scope_version')
      .eq('id', id)
      .single();

    if (fetchError && !['PGRST116', '22P02'].includes(fetchError.code)) {
      return res.status(503).json({ error: 'The task could not be checked. Try again.' });
    }
    if (!existingGig) {
      return res.status(404).json({ error: 'Gig not found' });
    }

    const ownerAccess = await getGigOwnerAccess(existingGig.user_id, userId, 'gigs.manage');
    if (!ownerAccess.allowed) {
      return res.status(403).json({ error: 'You can only update your own gigs' });
    }

    const { expected_updated_at: expected, quiet_edit: quiet, ...updateData } = req.body;
    if (expected !== undefined && (existingGig.status !== 'open' || !matchesEditVersion(expected, existingGig.updated_at))) {
      return res.status(409).json({ code: 'GIG_EDIT_CHANGED', error: 'This task changed. Reopen it before editing.' });
    }
    if (existingGig.status !== 'open' || needNow.isOver(existingGig)) {
      return res.status(400).json({ error: 'Can only update open gigs' });
    }
    // An edit never takes the end off a Need now task, nor starts its half hour over: an older form sends an empty time with every edit.
    if (updateData.deadline === null && needNow.isNeedNow(existingGig)) delete updateData.deadline;

    const scheduleError = gigScheduleError({ ...existingGig, ...updateData }, updateData);
    if (scheduleError) return res.status(400).json({ error: scheduleError, code: 'INVALID_SCHEDULE' });
    if (typeof updateData.category === 'string') updateData.category = canonicalGigCategory(updateData.category);
    const nextCategory = updateData.category ?? existingGig.category;
    if (updateData.requirements !== undefined) {
      if (await scopeOn(req.user)) updateData.requirements = jobScope.cleanRequirements(updateData.requirements, nextCategory);
      else if (expected !== undefined) return res.status(409).json({ error: 'Reopen this task to check what it includes.' });
      else delete updateData.requirements;
    } else if (existingGig.requirements && nextCategory !== existingGig.category) {
      updateData.requirements = jobScope.keptFor(existingGig.requirements, nextCategory);
    }
    if (!Object.keys(updateData).length) return res.status(400).json({ error: 'Choose a change to save.' });
    const priceEdit = await gigPriceRules.priceEdit(existingGig, updateData);
    if (priceEdit.refusal) return res.status(priceEdit.refusal.status).json(priceEdit.refusal.body);

    // Handle location
    if (updateData.location) {
      const { latitude, longitude, mode, address, city, state, zip, homeId, place_id,
        geocode_provider, geocode_accuracy, geocode_place_id } =
        updateData.location;
      if (!hasUsableCoordinates(latitude, longitude)) {
        return res.status(400).json({ code: 'LOCATION_UNRESOLVED', error: 'Pick an address from the suggestions.' });
      }
      if (homeId && !(await checkHomePermission(homeId, userId, 'home.view')).hasAccess) {
        return res.status(403).json({ error: "You can't post from that Home." });
      }
      const approx = calculateApproxLocation(latitude, longitude);

      updateData.exact_location = formatLocationForDB(latitude, longitude);
      updateData.approx_location = formatLocationForDB(approx.latitude, approx.longitude);
      updateData.origin_mode = (mode === 'custom' ? 'address' : mode) || undefined;
      updateData.origin_home_id = homeId || null;
      updateData.origin_place_id = place_id || null;
      updateData.exact_address = address || null;
      updateData.exact_city = city || null;
      updateData.exact_state = state || null;
      updateData.exact_zip = zip || null;

      // Geocode provenance
      updateData.geocode_provider = geocode_provider || 'mapbox';
      updateData.geocode_mode = 'temporary';
      updateData.geocode_accuracy = geocode_accuracy || 'address';
      updateData.geocode_place_id = geocode_place_id || place_id || null;
      updateData.geocode_source_flow = 'gig_edit';
      updateData.geocode_created_at = new Date().toISOString();

      delete updateData.location;
    }

    // Words too: the helper is booked for what they read (services/deals/spend/taskBooking.js).
    await taskBooking.assertNotAsked(id, true);
    // Nothing else moves updated_at on an edit, so stamp it here: a second edit
    // that read the same version then fails the comparison below instead of saving over this one.
    // A quiet edit also checks offers under the same task lock as bid admission.
    const write = quiet
      ? supabaseAdmin.rpc('edit_quiet_gig', {
          p_gig_id: id, p_owner_id: existingGig.user_id, p_actor_id: userId,
          p_expected_updated_at: expected, p_changes: updateData,
        })
      : supabaseAdmin.from('Gig')
          .update({
            ...updateData,
            updated_at: new Date(Math.max(Date.now(), (Date.parse(existingGig.updated_at) || 0) + 1)).toISOString(),
          })
          .eq('id', id)
          .eq('status', 'open')
          .eq('updated_at', existingGig.updated_at)
          .select();
    const { data: updatedGig, error } = await write.maybeSingle();

    if (error?.message === 'GIG_EDIT_FORBIDDEN') {
      return res.status(403).json({ error: 'You no longer have permission to edit this task.' });
    }
    if (error?.message === 'GIG_OFFER_WAITING') {
      return res.status(409).json({ code: 'OFFERS_WAITING', error: 'Review the latest offers before changing this task.' });
    }

    if (error?.message === 'GIG_SCOPE_CHECKOUT') {
      if (await taskBooking.askedFor(id)) await taskBooking.assertNotAsked(id, true);
      return res.status(409).json({ code: 'CHECKOUT_OPEN', error: 'You’ve started booking someone for this task. Finish that or go back first.' });
    }
    if (error) {
      logger.error('Error updating gig', { error: error.message, gigId: id });
      if (quiet) return res.status(503).json({ error: 'The task and its offers could not be checked. Try again.' });
      return res.status(500).json({ error: 'Failed to update gig' });
    }
    if (!updatedGig) return res.status(409).json({ error: 'This task changed. Refresh before editing again.' });
    await priceEdit.after();
    // What the task asks for changed: whoever has a bid waiting confirms it once more.
    if (updatedGig.requirements && updatedGig.scope_version !== existingGig.scope_version) {
      tellOutdated(updatedGig).catch((err) => logger.warn('Changed task not told', { gigId: id, error: err.message }));
    }

    browseCache.clear();
    emitGigUpdate(req, id, 'status-change');

    res.json({ gig: await savedGigReply(updatedGig, true, req.user.id) });
  } catch (err) {
    if (err instanceof DealError) return sendDealError(res, err);
    logger.error('Gig update error', { error: err.message, gigId: req.params.id });
    res.status(500).json({ error: 'Failed to update gig' });
  }
}

/**
 * PATCH /api/gigs/:id/status — retired.
 * A direct status write bypassed Start Work, completion confirmation, payment
 * capture and hold release. Task state changes go through their own commands
 * (start, mark-completed, confirm-completion and the stop/cancel command). No
 * client calls this route, and its old ownership read named columns that do not
 * exist, so it always answered 404; correcting that read would have reopened
 * the bypass.
 */
router.patch('/:id/status', verifyToken, (req, res) => {
  // Availability changes must retain their stop receipt and financial outcome.
  if (['open', 'cancelled'].includes(req.body?.status)) {
    return res.status(409).json({ code: 'STOP_TERMS_REQUIRED', error: 'Refresh the stop preview and submit a stop request to close or reopen this task.' });
  }
  return res.status(410).json({
    error: 'Task status changes use the task actions (Start work, Mark done, Confirm completion, Cancel).',
    code: 'GIG_STATUS_ROUTE_RETIRED',
  });
});

/**
 * DELETE /api/gigs/:id
 * Compatibility alias for closing an unpaid, unassigned gig. Retain its receipt.
 */
router.delete('/:id', verifyToken, forgetPresses, stopCommand('close'));

// -------------------- BIDS (PARAM+STATIC MIX) --------------------

/**
 * POST /api/gigs/:gigId/bids
 * Place a bid on a gig
 */
router.post('/:gigId/bids', verifyToken, samePress, forgetPresses, validate(createBidSchema), async (req, res) => {
  try {
    const { gigId } = req.params;
    const userId = req.user.id;
    const { data: gig, error: gigError } = await releasedGig(gigId,
      `id, user_id, status, title, deadline, price, pay_type, engagement_mode, ${SCOPE_COLUMNS}, ${gigEligibility.LICENCE_COLUMNS}`);
    if (gigError && gigError.code !== '22P02') return res.status(503).json({ error: 'Task is temporarily unavailable. Please retry.' });
    if (!gig) return res.status(404).json({ error: 'Gig not found' });
    req.body = await dealTalks.bidBody(req.user, gigId, req.body);

    const bidAmountRaw = req.body.bid_amount ?? req.body.amount;
    const bidAmount = bidAmountRaw;

    const { message, proposed_time } = req.body;

    if (!bidAmount || Number.isNaN(bidAmount) || bidAmount <= 0) {
      return res.status(400).json({ error: 'Valid bid amount is required' });
    }

    logger.info('Placing bid', { gigId, userId, bidAmount });

    if (gigBiddingClosed(gig)) {
      return res.status(400).json({ error: 'This gig is no longer accepting bids' });
    }

    if (await onBusinessSide(gig.user_id, userId)) {
      return res.status(400).json({ error: 'You cannot bid on your own gig' });
    }

    // A personal block in either direction refuses the bid, like follows and
    // direct messages: blocked people can't bid on the blocker's tasks.
    if (await blockService.isBlocked(gig.user_id, userId)) {
      return res.status(403).json({ error: 'Cannot bid on this task' });
    }

    const refusal = await gigEligibility.takeRefusal(userId, gig);
    if (refusal) return res.status(refusal.status).json(refusal.body);

    // Nobody needs a bank account to offer: whoever is picked is asked for it then (services/payoutSetup.js).
    const unpayable = bidAmount > 0 ? await gigEligibility.payeeRefusal(userId) : null;
    if (unpayable) return res.status(unpayable.status).json(unpayable.body);

    // Check for existing active bid (pending/accepted) OR recent withdrawal cooldown
    const { data: existingBids, error: existingBidError } = await supabaseAdmin
      .from('GigBid')
      .select('id, status, withdrawn_at, bid_amount, posted_price')
      .eq('gig_id', gigId)
      .eq('user_id', userId);

    if (existingBidError) {
      logger.error('Existing bid check failed', { existingBidError });
      return res.status(500).json({ error: 'Failed to place bid' });
    }

    const activeBid = (existingBids || []).find(
      (b) => ['pending', 'countered', 'pending_payment', 'accepted'].includes(b.status)
    );
    if (activeBid) {
      return res.status(409).json({ code: 'GIG_BID_EXISTS', error: 'You already have an active bid on this gig' });
    }

    const priceRefusal = gigPriceRules.offerRefusal(gig, {
      amount: bidAmount, message, atPostedPrice: req.body.at_posted_price === true,
    }, existingBids || []);
    if (priceRefusal) return res.status(priceRefusal.status).json(priceRefusal.body);
    const setPrice = gigPriceRules.priceStyle(gig) === 'set_price';
    const answered = bidScopeFields(gig, req.body, Math.round(bidAmount * 100));

    // Re-bid cooldown: 5 minutes after withdrawal
    const recentWithdrawal = (existingBids || []).find((b) => {
      if (b.status !== 'withdrawn' || !b.withdrawn_at) return false;
      const cooldownMs = 5 * 60 * 1000; // 5 minutes
      return Date.now() - new Date(b.withdrawn_at).getTime() < cooldownMs;
    });
    if (recentWithdrawal) {
      return res.status(429).json({
        error: 'Please wait before re-bidding. You can bid again after a short cooldown.',
        cooldown_until: new Date(
          new Date(recentWithdrawal.withdrawn_at).getTime() + 5 * 60 * 1000
        ).toISOString(),
      });
    }

    const { data: bid, error: bidError } = await supabaseAdmin
      .from('GigBid')
      .insert({
        gig_id: gigId,
        user_id: userId,
        bid_amount: bidAmount,
        message: message || null,
        ...answered,
        proposed_time: proposed_time || answered.proposed_time || null,
        status: 'pending',
        expires_at: await gigPriceRules.offerExpiry(gig),
        ...(setPrice ? { posted_price: gig.price } : {}),
        ...readBy(req.body),
        ...await taskFee.keepOnBid({ posterId: gig.user_id, helperId: userId, gigId }),
      })
      .select()
      .single();

    if (bidError) {
      const refusals = {
        GIG_BID_EXISTS: [409, 'You already have an active bid on this gig'],
        GIG_BID_CLOSED: [409, 'This gig is no longer accepting bids'],
        GIG_BID_BLOCKED: [403, 'Cannot bid on this task'],
      };
      const refusal = refusals[bidError.message];
      if (refusal) return res.status(refusal[0]).json({ code: bidError.message, error: refusal[1] });
      logger.error('Error creating bid', { bidError });
      return res.status(503).json({ error: 'Your bid could not be saved. Please retry.' });
    }

    logger.info('Bid placed successfully', { bidId: bid.id, gigId, userId });

    // ─── Track category affinity (non-blocking) ───
    if (gig.category) {
      affinityService.recordInteraction(userId, gig.category, 'bid').catch(() => {});
    }

    if (setPrice) {
      gigPriceRules.notifyOffer(gig, bid).catch((err) => logger.warn('Offer notice failed', { gigId, error: err.message }));
      emitGigUpdate(req, gigId, 'bid-update');
      return res.status(201).json({ bid: { ...ownBid(gig, bid), is_suggested_price: gigPriceRules.isSuggested(bid) } });
    }

    // ─── Notify gig poster: new bid received ───
    const [bidderName, bidCountResult] = await Promise.all([
      loadTaskPersonName(userId, 'Someone', gig.user_id),
      supabaseAdmin
        .from('GigBid')
        .select('id', { count: 'exact', head: true })
        .eq('gig_id', gigId)
        .in('status', ['pending', 'accepted', 'countered']),
    ]);
    const activeBidCount = bidCountResult.error ? null : bidCountResult.count;

    notifyBidReceived({
      gigOwnerId: gig.user_id,
      bidderName,
      gigTitle: gig.title || 'your gig',
      gigId,
      isFirstBid: activeBidCount === 1,
    });

    emitGigUpdate(req, gigId, 'bid-update');
    res.status(201).json({ bid: ownBid(gig, bid) });
  } catch (err) {
    if (err instanceof DealError) return sendDealError(res, err);
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') return res.status(503).json({ error: err.message, code: err.code });
    logger.error('Place bid error', { error: err.message });
    res.status(500).json({ error: 'Failed to place bid' });
  }
});

/**
 * GET /api/gigs/:gigId/bids
 * Get all bids for a gig (poster only)
 */
router.get('/:gigId/bids', verifyToken, async (req, res) => {
  try {
    const { gigId } = req.params;
    const userId = req.user.id;

    logger.info('Fetching gig bids', { gigId, userId });

    // Use admin client to avoid RLS surprises
    const { data: gig, error: gigError } = await supabaseAdmin
      .from('Gig')
      .select(gigBidList.GIG_FIELDS)
      .eq('id', gigId)
      .single();

    if (gigError || !gig) {
      logger.error('Gig not found for bids', { gigId, gigError: gigError?.message });
      return res.status(404).json({ error: 'Gig not found' });
    }

    const ownerAccess = await getGigOwnerAccess(gig.user_id, userId, 'gigs.manage');
    if (!ownerAccess.allowed) {
      return res.status(403).json({ error: 'Only the gig poster can view bids' });
    }

    res.json({ bids: await gigBidList.load(gig, { client: req.get('x-client-platform') }) });
  } catch (err) {
    logger.error('Get bids error', { error: err?.message, stack: err?.stack });
    res.status(500).json({ error: 'Failed to fetch bids' });
  }
});

// ─── What a bid includes (docs/product/deal-agent/02-pilot-contract.md) ───

const SCOPE_COLUMNS = 'category, estimated_duration, scheduled_start, time_window_start, time_window_end, approx_location, requirements, scope_version';
const bidChanged = () => new DealError(409, 'BID_CHANGED', 'This bid changed. Look at it again before you book.');

/** The columns a bid's time and answers are saved in. An app that sends neither leaves them unknown. */
function bidScopeFields(gig, body, totalCents) {
  const time = jobScope.cleanTime(gig, body.starts_at, body.ends_at);
  return { ...time, ...jobScope.cleanAnswers(gig, body.scope, totalCents), ...(time.starts_at ? { proposed_time: jobScope.timeText(gig, time) } : {}) };
}

/** A bid as its helper's or the poster's app (`reader`) reads it, the same from every route: on a task that asks for nothing, as before. */
function ownBid(gig, whole, reader = 'helper', { reserved = false } = {}) {
  return { ...shownBid(gig, whole), ...badges.onBid(gig, whole, reader, { reserved }) };
}
function shownBid(gig, { starts_at: _from, ends_at: _to, scope: _scope, scope_version: _version, counter_include: _include, sent_by_rule: _rule, by_hand_at: _byHand, read_key: _read, read_at: _readAt, fee_terms: _fee, ...bid }) {
  return { ...bid, ...(_rule && !_byHand ? { by_pantopus: true, by_line: 'Pantopus, for you' } : {}), ...jobScope.bidScope(gig, { ...bid, starts_at: _from, ends_at: _to, scope: _scope, scope_version: _version, counter_include: _include }) };
}

/** Whether the bid, held for checkout now, still says what it said when it was read. Only a task with a list has answers to compare. */
async function sameAnswers(gig, bid) {
  if (!Array.isArray(gig.requirements)) return true;
  const { data, error } = await supabaseAdmin.from('GigBid').select('scope, scope_version').eq('id', bid.id).maybeSingle();
  if (error || !data) return false;
  return data.scope_version === bid.scope_version && jobScope.asked(gig).every((item) => jobScope.answerOf(data, item.key) === jobScope.answerOf(bid, item.key));
}

/** Why this bid can't be taken as the poster saw it, as an error to send, or null. */
async function takeRefusal(user, gig, bid, expected) {
  if (jobScope.isOutdated(gig, bid)) {
    const name = await loadTaskPersonName(bid.user_id, 'The helper');
    return new DealError(409, 'BID_OUTDATED', `The task changed after this ${jobScope.offerWord(gig)}. ${name.split(/\s+/)[0]} has to confirm it first.`);
  }
  if (bid.status === 'countered' && await scopeOn(user)) {
    return new DealError(409, 'COUNTER_WAITING', `You’ve asked for ${dollars(Number(bid.counter_amount) * 100)}. Take that back first to hire at ${dollars(Number(bid.bid_amount) * 100)}.`);
  }
  // A bid can be open for longer than the hours it names.
  if (bid.starts_at && bid.status !== 'pending_payment' && Date.parse(bid.starts_at) <= Date.now()) return new DealError(409, 'BID_CHANGED', `The time in this ${jobScope.offerWord(gig)} has passed. Ask for another one.`);
  if (!expected) return null;
  // Begun already, by this same tap or before a restart: beginning it is what moved the bid. The amount still has to be the one shown.
  if (bid.status === 'pending_payment') return Math.round(Number(bid.bid_amount) * 100) === expected.amount_cents ? null : bidChanged();
  const sameAmount = Math.round(Number(bid.bid_amount) * 100) === expected.amount_cents;
  return sameAmount && (!expected.updated_at || Date.parse(expected.updated_at) === Date.parse(bid.updated_at)) ? null : bidChanged();
}

/** The task, for its poster or whoever manages it for a business; anyone else is told nothing of its bids. */
async function comparedGig(req) {
  const gig = await compareBids.readGig(req.params.gigId);
  if (!(await getGigOwnerAccess(gig.user_id, req.user.id, 'gigs.manage')).allowed) throw new DealError(403, 'NOT_YOURS', 'Only the gig poster can view bids');
  return gig;
}

/** GET /api/gigs/:gigId/compare: the bids side by side and, for a poster who asked Pantopus, which one fits best. */
router.get('/:gigId/compare', verifyToken, scopeRoute(async (req, res) => {
  const gig = await comparedGig(req);
  const [task, reserving, booking] = await Promise.all([dealInstructions.forTask(req.user, gig.id), dealReserve.reserveOn(req.user), taskBooking.forCompare(req.user, gig)]);
  res.json(await compareBids.page(gig, { ...task, reserving, booking, viewer: req.user.id }));
}));

/** POST /api/gigs/:gigId/booking-seen: the card "I booked Alex for you" stood on the poster's screen (21-hiring-hold-contract.md, section 7.3). Twice changes nothing. */
router.post('/:gigId/booking-seen', verifyToken, dealRoute(async () => true, () => new DealError(404, 'NOT_FOUND', 'Not found'), async (req, res) => {
  await taskBooking.seen(req.user, req.params.gigId);
  res.status(204).end();
}));

// ─── Reserving one before paying (docs/product/deal-agent/09-commitment-contract.md, section 4) ───
const reserveRoute = (handler) => dealRoute(dealReserve.reserveOn, () => new DealError(404, 'RESERVE_OFF', 'Not found'), handler);

/** POST /api/gigs/:gigId/bids/:bidId/reserve: refused for a person since the founder's review. Pantopus reserves its own pick (services/deals/autoReserve.js). */
router.post('/:gigId/bids/:bidId/reserve', verifyToken, reserveRoute(async (req) => {
  await comparedGig(req);
  throw dealReserve.refuseByHand();
}));

/** POST /api/gigs/:gigId/bids/:bidId/reserve/cancel: releases it, for free. */
router.post('/:gigId/bids/:bidId/reserve/cancel', verifyToken, reserveRoute(async (req, res) => {
  res.json(await dealReserve.cancel(await comparedGig(req), req.params.bidId));
}));

/** GET /api/gigs/:gigId/bids/:bidId/reservation: its receipt, also once it is over. The poster's alone. */
router.get('/:gigId/bids/:bidId/reservation', verifyToken, reserveRoute(async (req, res) => {
  res.json({ receipt: await dealReserve.receipt(await comparedGig(req), req.params.bidId) });
}));

/** GET /api/gigs/:gigId/bids/:bidId/counter-draft: a change to ask for, for the poster to edit and send. Nothing is sent. */
router.get('/:gigId/bids/:bidId/counter-draft', verifyToken, scopeRoute(async (req, res) => {
  const gig = await comparedGig(req);
  const { terms } = await dealInstructions.forTask(req.user, gig.id);
  res.json(await compareBids.counterDraft(gig, req.params.bidId, { must: terms?.must || null, limitCents: terms?.limit_cents || null }));
}));

/** POST /api/gigs/:gigId/bid-preview: what the helper would take home. Nothing is stored and nobody is told. */
router.post('/:gigId/bid-preview', verifyToken, dealQuestionLimiter, validate(bidPreviewSchema, { hide: ['trip'] }), scopeRoute(async (req, res) => {
  const { data: gig, error } = await releasedGig(req.params.gigId, compareBids.GIG_FIELDS);
  if (error && error.code !== '22P02') throw new DealError(503, 'UNAVAILABLE', 'Task is temporarily unavailable. Please retry.');
  if (!gig) throw new DealError(404, 'GIG_NOT_FOUND', 'Gig not found');
  if (gigBiddingClosed(gig)) throw new DealError(409, 'GIG_BID_CLOSED', 'This gig is no longer accepting bids');
  if (await blockService.isBlocked(gig.user_id, req.user.id)) throw new DealError(403, 'GIG_BID_BLOCKED', 'Cannot bid on this task');
  const prefs = await dealsOn(req.user) ? await dealStore.helperPrefs(req.user.id) : null;
  res.json(await takeHome.preview({ gig, userId: req.user.id, body: req.body, prefs }));
}));

/**
 * PUT /api/gigs/:gigId/bids/:bidId
 * Update own active bid (pending/countered).
 */
router.put('/:gigId/bids/:bidId', verifyToken, samePress, forgetPresses, validate(createBidSchema), async (req, res) => {
  try {
    const { gigId, bidId } = req.params;
    const userId = req.user.id;
    req.body = await dealTalks.bidBody(req.user, gigId, req.body);
    const bidAmountRaw = req.body.bid_amount ?? req.body.amount;
    const bidAmount = bidAmountRaw;
    const { message, proposed_time } = req.body;

    if (!bidAmount || Number.isNaN(bidAmount) || bidAmount <= 0) {
      return res.status(400).json({ error: 'Valid bid amount is required' });
    }

    const { data: bid, error: bidErr } = await supabaseAdmin
      .from('GigBid')
      .select('id, gig_id, user_id, status, expires_at, updated_at, bid_amount, message')
      .eq('id', bidId)
      .eq('gig_id', gigId)
      .single();

    if (bidErr || !bid) return res.status(404).json({ error: 'Bid not found' });
    if (String(bid.user_id) !== String(userId)) {
      return res.status(403).json({ error: 'You can only update your own bid' });
    }
    if (!['pending', 'countered'].includes(String(bid.status || ''))) {
      return res.status(400).json({ error: 'Only pending or countered bids can be updated' });
    }
    if (bid.expires_at && Date.parse(bid.expires_at) <= Date.now()) {
      return res.status(409).json({ error: 'This bid expired. Refresh before bidding again.' });
    }

    const { data: gig, error: gigErr } = await supabaseAdmin
      .from('Gig')
      .select(`id, user_id, status, deadline, price, pay_type, engagement_mode, ${SCOPE_COLUMNS}`)
      .eq('id', gigId)
      .single();
    if (gigErr || !gig) return res.status(404).json({ error: 'Gig not found' });
    if (gigBiddingClosed(gig)) return res.status(409).json({ error: 'This gig is no longer accepting bids' });
    if (await onBusinessSide(gig.user_id, userId)) {
      return res.status(400).json({ error: 'You cannot bid on your own gig' });
    }
    const unpayable = bidAmount > 0 ? await gigEligibility.payeeRefusal(userId) : null;
    if (unpayable) return res.status(unpayable.status).json(unpayable.body);
    const edit = await gigPriceRules.offerEdit(gig, userId, bid, { amount: bidAmount, message });
    if (edit.refusal) return res.status(edit.refusal.status).json(edit.refusal.body);
    const answered = bidScopeFields(gig, req.body, Math.round(bidAmount * 100));

    const { data: updatedBid, error: updErr } = await supabaseAdmin
      .from('GigBid')
      .update({
        ...edit.fields,
        ...answered,
        ...readAgainBy(req.body),
        ...await taskFee.keepOnBid({ posterId: gig.user_id, helperId: userId, gigId }),
        bid_amount: bidAmount,
        message: message || null,
        proposed_time: proposed_time || answered.proposed_time || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', bidId)
      .eq('gig_id', gigId)
      .eq('status', bid.status)
      .eq('updated_at', bid.updated_at)
      .select('*')
      .maybeSingle();

    if (updErr) {
      logger.error('Update bid error', { error: updErr.message, gigId, bidId, userId });
      return res.status(500).json({ error: 'Failed to update bid' });
    }
    if (!updatedBid) return res.status(409).json({ error: 'This bid changed. Refresh before editing again.' });

    emitGigUpdate(req, req.params.gigId, 'bid-update');
    return res.json({ bid: ownBid(gig, updatedBid) });
  } catch (err) {
    if (err instanceof DealError) return sendDealError(res, err);
    logger.error('Update bid unexpected error', {
      error: err?.message,
      gigId: req.params.gigId,
      bidId: req.params.bidId,
    });
    return res.status(500).json({ error: 'Failed to update bid' });
  }
});

/**
 * This helper can't be booked: one of the two may have blocked the other since the bid, which isn't said, or they may not take
 * this task any more. When its poster is paying already, the card is let go at once and the task takes others again.
 */
async function helperGone(req, res, gig, bid, error = "This bidder can't take tasks right now. Choose someone else.") {
  if (bid.status !== 'pending_payment') return res.status(409).json({ code: 'BIDDER_NOT_ELIGIBLE', error });
  try {
    await paidGigAcceptance.abort(gig, bid, req.user.id);
  } catch (err) {
    logger.warn('A pick that cannot be booked was not let go yet', { gigId: gig.id, bidId: bid.id, error: err.message });
    return res.status(503).json({ code: 'payment_cancellation_retry', error: "This helper isn't available any more. We're letting go of the hold on your card. Try again in a moment." });
  }
  void dealReserve.payingChanged(req.user, gig.id);
  emitGigUpdate(req, gig.id, 'status-change');
  return res.status(409).json({ code: 'BIDDER_NOT_ELIGIBLE', error: "This helper isn't available any more, so nobody is booked and nothing is held on your card. Choose someone else." });
}

/**
 * POST /api/gigs/:gigId/bids/:bidId/accept
 * Accept a bid (poster only)
 */
router.post('/:gigId/bids/:bidId/accept', verifyToken, samePress, async (req, res) => {
  const { gigId, bidId } = req.params;
  const actorUserId = req.user.id;

  try {
    logger.info('Accepting bid', { gigId, bidId, actorUserId });

    // 1) Fetch gig (admin client to avoid RLS surprises)
    const { data: gig, error: gigErr } = await supabaseAdmin
      .from('Gig')
      .select(`id, user_id, status, accepted_by, title, price, pay_type, engagement_mode, scheduled_start, origin_home_id, requirements, scope_version, ${gigEligibility.LICENCE_COLUMNS}`)
      .eq('id', gigId)
      .single();

    if (gigErr || !gig) {
      logger.error('Accept bid: gig not found', { gigId, gigErr: gigErr?.message });
      return res.status(404).json({ error: 'Gig not found' });
    }

    const ownerAccess = await getGigOwnerAccess(gig.user_id, actorUserId, 'gigs.manage');
    if (!ownerAccess.allowed) {
      return res.status(403).json({ error: 'Only the gig owner can accept bids' });
    }

    if (gig.status !== 'open') {
      return res.status(400).json({ error: `Gig is not open (status=${gig.status})` });
    }

    // 2) Fetch bid and verify it belongs to this gig
    const { data: bid, error: bidErr } = await supabaseAdmin
      .from('GigBid')
      .select('id, gig_id, user_id, status, bid_amount, starts_at, updated_at, counter_amount, scope, scope_version')
      .eq('id', bidId)
      .single();

    if (bidErr || !bid) {
      logger.error('Accept bid: bid not found', { bidId, bidErr: bidErr?.message });
      return res.status(404).json({ error: 'Bid not found' });
    }

    if (String(bid.gig_id) !== String(gigId)) {
      return res.status(400).json({ error: 'Bid does not belong to this gig' });
    }

    // Pantopus is booking somebody for this task at this moment, or lets go of what it held.
    await taskBooking.assertNotAsked(gigId);
    await taskBooking.assertNotOurs(bidId);
    const { expected } = req.body || {};
    const moved = await takeRefusal(req.user, gig, bid, expected);
    if (moved) return sendDealError(res, moved);
    // Somebody else is reserved: that is let go first.
    await dealReserve.assertFree(req.user, gig, bid);
    // Said yes to by the helper's instruction, and their hours went to something else since: nobody is booked for them.
    await require('../services/deals/accept').assertStands(bid.id);

    // Recheck old bids and membership changes before payment or worker assignment.
    if (await onBusinessSide(gig.user_id, bid.user_id)) {
      return res.status(400).json({ error: 'You cannot accept your own task' });
    }
    // One of the two may have blocked the other since the bid; which of them isn't said.
    if (await blockService.isBlocked(gig.user_id, bid.user_id)) return await helperGone(req, res, gig, bid);
    // The task may have been edited, or the bidder's age or licence changed, since the bid.
    const refusal = await gigEligibility.takeRefusal(bid.user_id, gig);
    if (refusal) {
      if (refusal.status === 503) return res.status(503).json(refusal.body);
      return await helperGone(req, res, gig, bid, refusal.body.code === 'LICENSE_REQUIRED'
        ? 'This work needs a license, and we have none on file for this bidder. Choose someone else.' : undefined);
    }

    const agreedPrice = Number(bid.bid_amount);
    if (!Number.isFinite(agreedPrice) || agreedPrice < 0) {
      return res.status(400).json({ error: 'Invalid agreed bid amount' });
    }
    if (agreedPrice > 0) {
      answerOnce(res); // a paid pick can be let go and begun again at once: its payment sheet is never answered from memory
      let paymentResult;
      await taskBooking.assertNotAsked(gigId);
      try {
        paymentResult = await paidGigAcceptance.begin(gig, bid, actorUserId);
      } catch (error) {
        return res.status(error.statusCode || 503).json({
          error: error.statusCode ? error.message : 'Payment setup could not be confirmed. Please retry.',
          code: error.code || 'payment_setup_retry',
        });
      }

      // The helper changed it in the moment between: nothing is booked at a price, or with work left out, that the poster didn't see.
      if ((Number.isInteger(expected?.amount_cents) && paymentResult.amountCents !== expected.amount_cents) || !(await sameAnswers(gig, bid))) {
        await paidGigAcceptance.abort(gig, bid, actorUserId).catch((err) => logger.warn('Changed bid not let go', { gigId, bidId, error: err.message }));
        return sendDealError(res, bidChanged());
      }
      void dealReserve.payingChanged(req.user, gigId);

      const paymentPayload = paymentResult
        ? {
            clientSecret: paymentResult.clientSecret || null,
            paymentId: paymentResult.paymentId || null,
            setupIntentId: paymentResult.setupIntentId || null,
            paymentIntentId: paymentResult.paymentIntentId || null,
          }
        : null;

      // Create ephemeral key so the payment sheet can show saved cards
      let ephemeralKey = null;
      let customerId = null;
      try {
        if (!paymentResult.authorizationReady) {
          customerId = await stripeService.getOrCreateCustomer(gig.user_id);
          const ek = await stripeService.createEphemeralKey(customerId);
          ephemeralKey = ek?.secret || null;
        }
      } catch (ekErr) {
        logger.error('Accept bid: failed to create ephemeral key', { error: ekErr?.message });
      }

      return res.json({
        bid: { ...bid, bid_amount: paymentResult.amountCents / 100, status: 'pending_payment', pending_payment_expires_at: await dealReserve.payUntil(bidId) },
        requiresPaymentSetup: !paymentResult.authorizationReady,
        authorizationReady: paymentResult.authorizationReady === true,
        paymentStatus: paymentResult.paymentStatus,
        providerStatus: paymentResult.providerStatus,
        amountCents: paymentResult.amountCents,
        currency: paymentResult.currency,
        isSetupIntent: false,
        payment: paymentPayload,
        publishableKey: process.env.STRIPE_PUBLISHABLE_KEY || null,
        clientSecret: paymentPayload?.clientSecret || null,
        paymentId: paymentPayload?.paymentId || null,
        setupIntentId: paymentPayload?.setupIntentId || null,
        paymentIntentId: paymentPayload?.paymentIntentId || null,
        ephemeralKey,
        customerId,
      });
    }

    let freeAcceptance;
    try {
      freeAcceptance = await paidGigAcceptance.rpc('accept_free_gig_bid', {
        p_gig_id: gigId, p_bid_id: bidId, p_payer_id: gig.user_id,
      }, 'gig');
    } catch (error) {
      return res.status(error.statusCode || 503).json({ error: 'Bid acceptance could not be confirmed. Please retry.' });
    }
    const updatedGig = freeAcceptance.gig;

    const gigTitle = gig.title || 'a gig';

    // 6) Create (or get) gig chat room and ensure participants are present
    let roomId = null;
    try {
      const { data: rpcRoomId, error: rpcErr } = await supabaseAdmin.rpc('get_or_create_gig_chat', {
        p_gig_id: gigId,
      });

      if (rpcErr) {
        logger.error('Accept bid: failed to get_or_create_gig_chat RPC, trying fallback', {
          message: rpcErr.message,
          details: rpcErr.details,
          errorCode: rpcErr.code,
        });

        const { data: existingRoom } = await supabaseAdmin
          .from('ChatRoom')
          .select('id')
          .eq('gig_id', gigId)
          .eq('type', 'gig')
          .single();

        if (existingRoom) {
          roomId = existingRoom.id;
        } else {
          const { data: newRoom, error: createErr } = await supabaseAdmin
            .from('ChatRoom')
            .insert({
              type: 'gig',
              gig_id: gigId,
              name: `Gig: ${updatedGig?.title || 'Chat'}`,
            })
            .select('id')
            .single();

          if (createErr) {
            logger.error('Accept bid: fallback room creation failed', { message: createErr.message });
          } else {
            roomId = newRoom.id;
          }
        }
      } else {
        roomId = rpcRoomId;
      }

      if (roomId) {
        // A business's staff who accepted aren't added: they answer as the business through its own row
        // (services/chatBusinessAccess), so the worker never sees who they are.
        const participants = [
          { room_id: roomId, user_id: gig.user_id, role: 'owner', is_active: true },
          { room_id: roomId, user_id: bid.user_id, role: 'member', is_active: true },
        ];

        await supabaseAdmin
          .from('ChatParticipant')
          .upsert(participants, { onConflict: 'room_id,user_id' });

        await supabaseAdmin.from('ChatMessage').insert({
          room_id: roomId,
          user_id: gig.user_id,
          type: 'gig_offer',
          message: `Offer accepted for "${gigTitle}" • Budget: $${updatedGig?.price ?? 'N/A'} • Open gig: /gigs/${gigId}`,
          metadata: {
            gigId,
            gig_id: gigId,
            title: gigTitle || gig?.title || 'Task',
            category: gig?.category || null,
            status: 'assigned',
            price: updatedGig?.price ?? gig?.price ?? null,
            auto_generated: true,
          },
        });

        const gigAddress = gig.exact_address || [gig.exact_city, gig.exact_state].filter(Boolean).join(', ') || null;
        if (gigAddress) {
          await supabaseAdmin.from('ChatMessage').insert({
            room_id: roomId,
            user_id: gig.user_id,
            type: 'system',
            message: `📍 Address unlocked: ${gigAddress}`,
          });
        }
      }
    } catch (e) {
      logger.error('Accept bid: chat room creation unexpected error', { error: e?.message, gigId });
    }

    // ─── Notifications ───
    const acceptedAddress = gig.exact_address || [gig.exact_city, gig.exact_state].filter(Boolean).join(', ') || null;
    notifyBidAccepted({
      bidderId: bid.user_id,
      gigTitle,
      gigId,
      gigOwnerId: gig.user_id,
      address: acceptedAddress,
    });

    // Notify other bidders they are on standby (bids stay pending)
    const { data: standbyBids } = await supabaseAdmin
      .from('GigBid')
      .select('user_id')
      .eq('gig_id', gigId)
      .in('status', ['pending', 'countered'])
      .neq('user_id', bid.user_id);

    if (standbyBids && standbyBids.length > 0) {
      const standbyUserIds = [...new Set(standbyBids.map((sb) => sb.user_id))];
      createBulkNotifications(standbyUserIds.map((uid) => ({
        userId: uid,
        type: 'bid_on_standby',
        title: `Someone else was picked for "${gigTitle}"`,
        body: 'Your offer still stands until it lapses, in case plans change. You can withdraw it any time.',
        icon: '⏳',
        link: `/gigs/${gigId}`,
        metadata: { gig_id: gigId },
      })));
    }

    emitGigUpdate(req, gigId, 'bid-accepted');
    emitGigUpdate(req, gigId, 'status-change');
    return res.json({
      gig: await savedGigReply(updatedGig, true, req.user.id),
      bid: { ...bid, status: 'accepted' },
      roomId,
      paymentRequired: false,
      requiresPaymentSetup: false,
      isSetupIntent: false,
      payment: null,
      publishableKey: null,
      clientSecret: null,
      paymentId: null,
      setupIntentId: null,
      paymentIntentId: null,
    });
  } catch (err) {
    if (err instanceof DealError) return sendDealError(res, err);
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') return res.status(503).json({ error: err.message, code: err.code });
    logger.error('Accept bid: unexpected error', { error: err?.message, stack: err?.stack });
    return res.status(500).json({ error: 'Failed to accept bid' });
  }
});

/**
 * POST /api/gigs/:gigId/bids/:bidId/finalize-accept
 * Completes the acceptance after payment is authorized.
 * Transitions bid from pending_payment → accepted, assigns gig, sends notifications.
 */
router.post('/:gigId/bids/:bidId/finalize-accept', verifyToken, async (req, res) => {
  const { gigId, bidId } = req.params;
  const actorUserId = req.user.id;

  try {
    const { data: gig, error: gigErr } = await supabaseAdmin
      .from('Gig')
      .select('id, user_id, status, title, price, scheduled_start, origin_home_id, exact_address, exact_city, exact_state, category, payment_id, accepted_by')
      .eq('id', gigId)
      .single();

    if (gigErr || !gig) return res.status(404).json({ error: 'Gig not found' });

    const ownerAccess = await getGigOwnerAccess(gig.user_id, actorUserId, 'gigs.manage');
    if (!ownerAccess.allowed) {
      return res.status(403).json({ error: 'Only the gig owner can finalize acceptance' });
    }

    const { data: bid, error: bidErr } = await supabaseAdmin
      .from('GigBid')
      .select('id, gig_id, user_id, status, bid_amount, pending_payment_expires_at, pending_payment_intent_id')
      .eq('id', bidId)
      .single();

    if (bidErr || !bid) return res.status(404).json({ error: 'Bid not found' });

    if (String(bid.gig_id) !== String(gigId)) {
      return res.status(400).json({ error: 'Bid does not belong to this gig' });
    }

    // Recheck old bids and membership changes before payment or worker assignment.
    if (await onBusinessSide(gig.user_id, bid.user_id)) {
      return res.status(400).json({ error: 'You cannot accept your own task' });
    }

    if (bid.status === 'pending_payment') await taskBooking.assertNotOurs(bidId);
    // The poster has paid, and one of the two has blocked the other since they were picked: nobody is booked.
    const isGone = async () => bid.status === 'pending_payment' && blockService.isBlocked(gig.user_id, bid.user_id);
    if (await isGone()) return await helperGone(req, res, gig, bid);
    let finalized;
    try {
      finalized = await paidGigAcceptance.finalize(gig, bid, actorUserId);
    } catch (error) {
      // Or in this very moment: the booking's first line in their chat is refused then, and the booking with it.
      if (await isGone().catch(() => false)) return await helperGone(req, res, gig, bid);
      return res.status(error.statusCode || 503).json({ error: error.statusCode ? error.message : 'Payment authorization could not be confirmed. Please retry.', code: error.code || 'payment_authorization_retry' });
    }
    const updatedGig = finalized.gig;
    // Chat, participants and in-app notifications share the SQL assignment
    // receipt. The leased job delivers external notifications after commit.
    const roomId = finalized.room_id || null;
    if (!finalized.reused) {
      try {
        await stripeService.syncPaymentMethodToLocal(updatedGig.payment_id, gig.user_id);
      } catch (error) {
        logger.warn('Finalize accept: saved-card sync deferred', { paymentId: updatedGig.payment_id, error: error.message });
      }
    }

    emitGigUpdate(req, gigId, 'bid-accepted');
    emitGigUpdate(req, gigId, 'status-change');

    return res.json({
      gig: await savedGigReply(updatedGig, true, req.user.id),
      bid: { ...bid, status: 'accepted', pending_payment_expires_at: null, pending_payment_intent_id: null },
      roomId,
      message: finalized.reused ? 'Bid acceptance already confirmed' : 'Bid accepted and gig assigned.',
      reused: finalized.reused === true,
    });
  } catch (err) {
    if (err instanceof DealError) return sendDealError(res, err);
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') return res.status(503).json({ error: err.message, code: err.code });
    logger.error('Finalize accept: unexpected error', { error: err?.message, stack: err?.stack });
    return res.status(500).json({ error: 'Failed to finalize acceptance' });
  }
});

/**
 * POST /api/gigs/:gigId/bids/:bidId/abort-accept
 * Aborts a pending payment acceptance. Reverts bid to pending, cancels Stripe intent.
 */
router.post('/:gigId/bids/:bidId/abort-accept', verifyToken, forgetPresses, async (req, res) => {
  const { gigId, bidId } = req.params;
  const actorUserId = req.user.id;

  try {
    const { data: gig, error: gigErr } = await supabaseAdmin
      .from('Gig')
      .select('id, user_id')
      .eq('id', gigId)
      .single();

    if (gigErr || !gig) return res.status(404).json({ error: 'Gig not found' });

    const ownerAccess = await getGigOwnerAccess(gig.user_id, actorUserId, 'gigs.manage');
    if (!ownerAccess.allowed) {
      return res.status(403).json({ error: 'Only the gig owner can abort acceptance' });
    }

    const { data: bid, error: bidErr } = await supabaseAdmin.from('GigBid')
      .select('id, gig_id, status, pending_payment_intent_id').eq('id', bidId).eq('gig_id', gigId).single();
    if (bidErr || !bid) return res.status(404).json({ error: 'Bid not found' });
    // An app that knows only a payment by hand: "Cancel the payment" takes back what Pantopus is doing right now.
    const stopped = bid.status === 'pending_payment' ? await taskBooking.wish(gigId, 'stop', actorUserId) : null;
    if (stopped === 'later') return res.status(409).json({ code: 'BEING_BOOKED', error: 'I’ve stopped the booking. The bank hasn’t answered yet: look again in a moment.' });
    if (stopped) {
      const { data: now } = await supabaseAdmin.from('GigBid').select('*').eq('id', bidId).maybeSingle();
      return res.json({ bid: withoutRead(now), reused: false, message: 'Nobody is booked, and nothing is held on your card.' });
    }
    try {
      const result = await paidGigAcceptance.abort(gig, bid, actorUserId);
      void dealReserve.payingChanged(req.user, gigId);
      return res.json({ bid: withoutRead(result.bid), reused: result.reused, message: 'Payment aborted. Bid restored to pending.' });
    } catch (error) {
      return res.status(error.statusCode || 503).json({ error: error.statusCode ? error.message : 'Cancellation is awaiting confirmation. Please retry.', code: error.code || 'payment_cancellation_retry' });
    }
  } catch (err) {
    logger.error('Abort accept: unexpected error', { error: err?.message });
    return res.status(500).json({ error: 'Failed to abort acceptance' });
  }
});

/**
 * POST /api/gigs/:gigId/reopen-bidding
 * Reopen bidding after an assigned gig didn't work out before work started.
 * - Cancels pre-capture payment/setup if present
 * - By default: reverts accepted bid to rejected and reopens rejected bids
 * - In payment-abort rollback mode: restores accepted bid to pending and only
 *   reopens bids likely rejected during the just-attempted accept flow
 * - Moves gig back to open
 */
router.post('/:gigId/reopen-bidding', verifyToken, forgetPresses, stopCommand('reopen_bidding'));

/**
 * POST /api/gigs/:gigId/bids/:bidId/reject
 * Reject a bid (poster only)
 */
router.post('/:gigId/bids/:bidId/reject', verifyToken, samePress, forgetPresses, async (req, res) => {
  try {
    const { gigId, bidId } = req.params;
    const userId = req.user.id;

    logger.info('Rejecting bid', { gigId, bidId, userId });

    const { data: gig, error: gigError } = await supabaseAdmin
      .from('Gig')
      .select('user_id, title')
      .eq('id', gigId)
      .single();

    if (gigError || !gig) {
      return res.status(404).json({ error: 'Gig not found' });
    }

    const ownerAccess = await getGigOwnerAccess(gig.user_id, userId, 'gigs.manage');
    if (!ownerAccess.allowed) {
      return res.status(403).json({ error: 'Only the gig poster can reject bids' });
    }

    // Fetch bid to get bidder user_id before updating
    const { data: bidData, error: bidFetchErr } = await supabaseAdmin
      .from('GigBid')
      .select('user_id')
      .eq('id', bidId)
      .eq('gig_id', gigId)
      .single();

    if (bidFetchErr || !bidData) {
      return res.status(404).json({ error: 'Bid not found' });
    }
    await taskBooking.assertNotOurs(bidId);

    const { data: rejectedBid, error: bidError } = await supabaseAdmin
      .from('GigBid')
      .update({ status: 'rejected', updated_at: new Date().toISOString() })
      .eq('id', bidId)
      .eq('gig_id', gigId)
      .in('status', ['pending', 'countered'])
      .select('id').single();

    if (bidError || !rejectedBid) {
      logger.error('Error rejecting bid', { error: bidError?.message || 'Bid changed' });
      return res.status(500).json({ error: 'Failed to reject bid' });
    }

    // ─── Notify the bidder ───
    if (bidData) {
      createNotification({
        userId: bidData.user_id,
        type: 'bid_rejected',
        title: 'They passed on your offer',
        body: `Your offer on "${gig.title || 'a task'}" wasn't taken this time.`,
        icon: '😔',
        link: `/gigs/${gigId}`,
        metadata: { gig_id: gigId },
      });
    }

    logger.info('Bid rejected successfully', { bidId, gigId });
    emitGigUpdate(req, gigId, 'bid-update');
    res.json({ message: 'Bid rejected successfully' });
  } catch (err) {
    if (err instanceof DealError) return sendDealError(res, err);
    logger.error('Reject bid error', { error: err.message });
    res.status(500).json({ error: 'Failed to reject bid' });
  }
});

/**
 * POST /api/gigs/:gigId/bids/:bidId/counter
 * Requester sends a counter-offer to a bidder (one counter per bid)
 */
router.post('/:gigId/bids/:bidId/counter', verifyToken, samePress, forgetPresses, validate(counterBidSchema), async (req, res) => {
  try {
    const { gigId, bidId } = req.params;
    const userId = req.user.id;
    const { amount, message: counterMsg } = req.body;

    if (!amount || isNaN(amount) || amount <= 0) {
      return res.status(400).json({ error: 'Valid counter amount is required' });
    }

    // Verify gig ownership
    const { data: gig, error: gigErr } = await supabaseAdmin
      .from('Gig')
      .select(`id, user_id, status, title, deadline, price, pay_type, engagement_mode, ${SCOPE_COLUMNS}`)
      .eq('id', gigId)
      .single();

    if (gigErr || !gig) return res.status(404).json({ error: 'Gig not found' });
    const ownerAccess = await getGigOwnerAccess(gig.user_id, userId, 'gigs.manage');
    if (!ownerAccess.allowed) {
      return res.status(403).json({ error: 'Only the gig poster can send counter-offers' });
    }
    if (gigPriceRules.priceStyle(gig) === 'set_price') {
      return res.status(409).json({ code: 'NO_COUNTER', error: 'On a set price you can accept their price or pass.' });
    }
    if (gigBiddingClosed(gig)) {
      return res.status(400).json({ error: 'Gig is no longer open for bidding' });
    }

    // Verify bid is pending and belongs to this gig
    const { data: bid, error: bidErr } = await supabaseAdmin
      .from('GigBid')
      .select('id, gig_id, user_id, status, counter_status, bid_amount, expires_at, updated_at')
      .eq('id', bidId)
      .single();

    if (bidErr || !bid) return res.status(404).json({ error: 'Bid not found' });
    if (String(bid.gig_id) !== String(gigId)) {
      return res.status(400).json({ error: 'Bid does not belong to this gig' });
    }
    if (bid.status === 'pending_payment') await taskBooking.assertNotOurs(bidId);
    if (bid.status !== 'pending') {
      return res.status(400).json({ error: 'Can only counter pending bids' });
    }
    if (bid.expires_at && Date.parse(bid.expires_at) <= Date.now()) {
      return res.status(409).json({ error: 'This bid expired. Refresh before countering again.' });
    }
    if (bid.counter_status === 'pending') {
      return res.status(400).json({ error: 'A counter-offer is already pending on this bid' });
    }

    // What it asks for beside the price, only from this task's own list.
    const known = new Set(jobScope.asked(gig).map((item) => item.key));
    const include = req.body.include || [];
    if (include.some((key) => !known.has(key))) return res.status(400).json({ code: 'REQUIREMENT_UNKNOWN', error: "The task doesn't ask for that. Open it again." });

    const nowIso = new Date().toISOString();
    const { data: updatedBid, error: updateErr } = await supabaseAdmin
      .from('GigBid')
      .update({
        counter_amount: parseFloat(amount),
        counter_message: counterMsg || null,
        counter_include: include.length ? include : null,
        countered_at: nowIso,
        // The bidder sees the bid row: a counter for a business is the business's, never its team member's.
        countered_by: ownerAccess.viaBusiness ? gig.user_id : userId,
        counter_status: 'pending',
        status: 'countered',
        updated_at: nowIso,
      })
      .eq('id', bidId)
      .in('status', ['pending', 'countered'])
      .eq('status', bid.status)
      .eq('updated_at', bid.updated_at)
      .select()
      .maybeSingle();

    if (!updateErr && !updatedBid) return res.status(409).json({ error: 'This counter-offer changed. Refresh before responding.' });
    if (updateErr || !updatedBid) {
      logger.error('Counter-offer failed', { error: updateErr?.message || 'Bid changed' });
      return res.status(500).json({ error: 'Failed to send counter-offer' });
    }

    // Notify the bidder
    createNotification({
      userId: bid.user_id,
      type: 'bid_countered',
      title: `Counter-offer on "${gig.title || 'a gig'}"`,
      body: `The poster countered your $${bid.bid_amount} bid with $${amount}${include.length ? ' and asks for more' : ''}.`,
      icon: '🤝',
      link: `/gigs/${gigId}`,
      metadata: { gig_id: gigId, counter_amount: amount },
    });

    emitGigUpdate(req, gigId, 'bid-update');
    res.json({ bid: ownBid(gig, updatedBid, 'poster') });
  } catch (err) {
    if (err instanceof DealError) return sendDealError(res, err);
    logger.error('Counter-offer error', { error: err.message });
    res.status(500).json({ error: 'Failed to send counter-offer' });
  }
});

/**
 * POST /api/gigs/:gigId/bids/:bidId/counter/accept
 * Bidder accepts a counter-offer
 */
router.post('/:gigId/bids/:bidId/counter/accept', verifyToken, samePress, forgetPresses, validate(acceptCounterSchema), async (req, res) => {
  try {
    const { gigId, bidId } = req.params;
    const userId = req.user.id;

    const { data: bid, error: bidErr } = await supabaseAdmin
      .from('GigBid')
      .select('*')
      .eq('id', bidId)
      .eq('gig_id', gigId)
      .single();

    if (bidErr || !bid) return res.status(404).json({ error: 'Bid not found' });
    if (String(bid.user_id) !== String(userId)) {
      return res.status(403).json({ error: 'Only the bidder can respond to a counter-offer' });
    }
    if (bid.counter_status !== 'pending') {
      return res.status(400).json({ error: 'No pending counter-offer on this bid' });
    }

    const { data: gig, error: gigErr } = await supabaseAdmin
      .from('Gig')
      .select(`user_id, title, status, deadline, ${SCOPE_COLUMNS}`)
      .eq('id', gigId)
      .single();

    if (gigErr || !gig) return res.status(404).json({ error: 'Gig not found' });
    if (gigBiddingClosed(gig) || (bid.expires_at && Date.parse(bid.expires_at) <= Date.now())) {
      return res.status(409).json({ error: 'This counter-offer is no longer available. Refresh the task.' });
    }
    // A yes to the price alone is never taken for a yes to more work.
    const alsoAsked = jobScope.counterRows(gig, bid).map((item) => item.key);
    if (alsoAsked.length && [...alsoAsked].sort().join() !== [...(req.body.include || [])].sort().join()) {
      return res.status(409).json({ code: 'COUNTER_HAS_MORE', error: 'This offer also asks for more work. Open it in the newest Pantopus to answer.' });
    }
    if (await blockService.isBlocked(gig.user_id, userId)) return res.status(403).json({ error: 'Cannot respond to this task' });
    if (await onBusinessSide(gig.user_id, userId)) {
      return res.status(400).json({ error: 'You cannot bid on your own gig' });
    }

    const nowIso = new Date().toISOString();
    const { data: updatedBid, error: updateErr } = await supabaseAdmin
      .from('GigBid')
      .update({
        bid_amount: bid.counter_amount, // Update bid to the counter amount
        ...(alsoAsked.length ? jobScope.withIncluded(gig, bid, alsoAsked) : { counter_include: null }),
        counter_status: 'accepted',
        status: 'pending', // Back to pending (counter resolved)
        ...readAgainBy(req.body),
        ...await taskFee.keepOnBid({ posterId: gig.user_id, helperId: userId, gigId }),
        updated_at: nowIso,
      })
      .eq('id', bidId)
      .in('status', ['pending', 'countered'])
      .eq('status', bid.status)
      .eq('updated_at', bid.updated_at)
      .select()
      .maybeSingle();

    if (!updateErr && !updatedBid) return res.status(409).json({ error: 'This counter-offer changed. Refresh before responding.' });
    if (updateErr || !updatedBid) {
      logger.error('Accept counter failed', { error: updateErr?.message || 'Bid changed' });
      return res.status(500).json({ error: 'Failed to accept counter-offer' });
    }

    // Notify the requester
    if (gig) {
      const bidderName = await loadTaskPersonName(userId, 'The bidder', gig.user_id);

      tellPoster(gig, {
        type: 'counter_accepted',
        title: `Counter-offer accepted!`,
        body: `${bidderName} accepted your counter of $${bid.counter_amount} on "${gig.title || 'a gig'}".`,
        icon: '✅',
        link: `/gigs/${gigId}`,
        metadata: { gig_id: gigId },
      });
    }

    emitGigUpdate(req, gigId, 'bid-update');
    res.json({ bid: ownBid(gig, updatedBid) });
  } catch (err) {
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') return res.status(503).json({ error: err.message, code: err.code });
    logger.error('Accept counter error', { error: err.message });
    res.status(500).json({ error: 'Failed to accept counter-offer' });
  }
});

/**
 * POST /api/gigs/:gigId/bids/:bidId/counter/decline
 * Bidder declines a counter-offer (bid reverts to original pending state)
 */
router.post('/:gigId/bids/:bidId/counter/decline', verifyToken, samePress, forgetPresses, async (req, res) => {
  try {
    const { gigId, bidId } = req.params;
    const userId = req.user.id;

    const { data: bid, error: bidErr } = await supabaseAdmin
      .from('GigBid')
      .select('*')
      .eq('id', bidId)
      .eq('gig_id', gigId)
      .single();

    if (bidErr || !bid) return res.status(404).json({ error: 'Bid not found' });
    if (String(bid.user_id) !== String(userId)) {
      return res.status(403).json({ error: 'Only the bidder can respond to a counter-offer' });
    }
    if (bid.counter_status !== 'pending') {
      return res.status(400).json({ error: 'No pending counter-offer on this bid' });
    }

    const { data: gig, error: gigErr } = await supabaseAdmin
      .from('Gig')
      .select(`user_id, title, ${SCOPE_COLUMNS}`)
      .eq('id', gigId)
      .single();

    if (gigErr || !gig) return res.status(404).json({ error: 'Gig not found' });
    if (await onBusinessSide(gig.user_id, userId)) {
      return res.status(400).json({ error: 'You cannot bid on your own gig' });
    }

    const nowIso = new Date().toISOString();
    const { data: updatedBid, error: updateErr } = await supabaseAdmin
      .from('GigBid')
      .update({
        counter_status: 'declined',
        counter_include: null,
        status: 'pending', // Back to original pending bid
        updated_at: nowIso,
      })
      .eq('id', bidId)
      .in('status', ['pending', 'countered'])
      .eq('status', bid.status)
      .eq('updated_at', bid.updated_at)
      .select()
      .maybeSingle();

    if (!updateErr && !updatedBid) return res.status(409).json({ error: 'This counter-offer changed. Refresh before responding.' });
    if (updateErr || !updatedBid) {
      logger.error('Decline counter failed', { error: updateErr?.message || 'Bid changed' });
      return res.status(500).json({ error: 'Failed to decline counter-offer' });
    }

    // Notify the requester
    if (gig) {
      const bidderName = await loadTaskPersonName(userId, 'The bidder', gig.user_id);

      tellPoster(gig, {
        type: 'counter_declined',
        title: `Counter-offer declined`,
        body: `${bidderName} declined your counter on "${gig.title || 'a gig'}". The original bid stands.`,
        icon: '❌',
        link: `/gigs/${gigId}`,
        metadata: { gig_id: gigId },
      });
    }

    emitGigUpdate(req, gigId, 'bid-update');
    res.json({ bid: ownBid(gig, updatedBid) });
  } catch (err) {
    logger.error('Decline counter error', { error: err.message });
    res.status(500).json({ error: 'Failed to decline counter-offer' });
  }
});

/**
 * POST /api/gigs/:gigId/bids/:bidId/counter/withdraw
 * Gig owner withdraws their pending counter-offer (bid reverts to pending)
 */
router.post('/:gigId/bids/:bidId/counter/withdraw', verifyToken, samePress, forgetPresses, async (req, res) => {
  try {
    const { gigId, bidId } = req.params;
    const userId = req.user.id;

    // Verify gig ownership
    const { data: gig, error: gigErr } = await supabaseAdmin
      .from('Gig')
      .select(`id, user_id, title, ${SCOPE_COLUMNS}`)
      .eq('id', gigId)
      .single();

    if (gigErr || !gig) return res.status(404).json({ error: 'Gig not found' });
    const ownerAccess = await getGigOwnerAccess(gig.user_id, userId, 'gigs.manage');
    if (!ownerAccess.allowed) {
      return res.status(403).json({ error: 'Only the gig poster can withdraw a counter-offer' });
    }

    const { data: bid, error: bidErr } = await supabaseAdmin
      .from('GigBid')
      .select('*')
      .eq('id', bidId)
      .eq('gig_id', gigId)
      .single();

    if (bidErr || !bid) return res.status(404).json({ error: 'Bid not found' });
    if (bid.counter_status !== 'pending') {
      return res.status(400).json({ error: 'No pending counter-offer to withdraw' });
    }

    const nowIso = new Date().toISOString();
    const { data: updatedBid, error: updateErr } = await supabaseAdmin
      .from('GigBid')
      .update({
        counter_status: null,
        counter_include: null,
        counter_amount: null,
        counter_message: null,
        countered_at: null,
        countered_by: null,
        status: 'pending',
        updated_at: nowIso,
      })
      .eq('id', bidId)
      .in('status', ['pending', 'countered'])
      .eq('status', bid.status)
      .eq('updated_at', bid.updated_at)
      .select()
      .maybeSingle();

    if (!updateErr && !updatedBid) return res.status(409).json({ error: 'This counter-offer changed. Refresh before responding.' });
    if (updateErr || !updatedBid) {
      logger.error('Withdraw counter failed', { error: updateErr?.message || 'Bid changed' });
      return res.status(500).json({ error: 'Failed to withdraw counter-offer' });
    }

    // Notify the bidder
    createNotification({
      userId: bid.user_id,
      type: 'counter_withdrawn',
      title: `Counter-offer withdrawn`,
      body: `The poster withdrew their counter-offer on "${gig.title || 'a gig'}". Your original bid stands.`,
      icon: '↩️',
      link: `/gigs/${gigId}`,
      metadata: { gig_id: gigId },
    });

    emitGigUpdate(req, gigId, 'bid-update');
    res.json({ bid: ownBid(gig, updatedBid, 'poster') });
  } catch (err) {
    logger.error('Withdraw counter error', { error: err.message });
    res.status(500).json({ error: 'Failed to withdraw counter-offer' });
  }
});

/**
 * DELETE /api/gigs/:gigId/bids/:bidId
 * Withdraw a bid (bidder only)
 * Body (optional): { reason: 'schedule_conflict' | 'underpriced' | 'mistake' | 'other' }
 */
router.delete('/:gigId/bids/:bidId', verifyToken, samePress, forgetPresses, async (req, res) => {
  try {
    const { gigId, bidId } = req.params;
    const userId = req.user.id;
    const { reason } = req.body || {};

    logger.info('Withdrawing bid', { gigId, bidId, userId, reason });

    const { data: bid, error: bidError } = await supabaseAdmin
      .from('GigBid')
      .select('*')
      .eq('id', bidId)
      .eq('gig_id', gigId)
      .single();

    if (bidError || !bid) {
      return res.status(404).json({ error: 'Bid not found' });
    }

    if (bid.user_id !== userId) {
      return res.status(403).json({ error: 'You can only withdraw your own bids' });
    }

    // Pantopus is asking the poster's bank for them at this moment: kept, and nobody is booked.
    if (bid.status === 'pending_payment' && (await taskBooking.wish(gigId, 'withdraw', userId, { reason }))) return res.json({ message: 'You’ve withdrawn. Nobody was booked.', rebid_available_at: new Date(Date.now() + 5 * 60 * 1000).toISOString() });
    if (bid.status === 'pending_payment') return res.status(409).json({ error: taskBooking.STILL_PAYING, code: 'BID_BEING_PAID' });
    if (bid.status !== 'pending' && bid.status !== 'countered') {
      return res.status(400).json({ error: 'You can only withdraw pending or countered bids' });
    }

    const nowIso = new Date().toISOString();
    const validReasons = ['schedule_conflict', 'underpriced', 'mistake', 'other'];
    const safeReason = validReasons.includes(reason) ? reason : null;

    // Soft-delete: update status to 'withdrawn' instead of deleting
    const { data: withdrawnBid, error: updateError } = await supabaseAdmin
      .from('GigBid')
      .update({
        status: 'withdrawn',
        withdrawal_reason: safeReason,
        withdrawn_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', bidId)
      .in('status', ['pending', 'countered'])
      .eq('status', bid.status)
      .select('id')
      .single();

    if (updateError || !withdrawnBid) {
      logger.error('Error withdrawing bid', { error: updateError?.message || 'Bid changed' });
      return res.status(500).json({ error: 'Failed to withdraw bid' });
    }

    // ─── Notify gig poster: bidder withdrew ───
    const { data: gigData } = await supabaseAdmin
      .from('Gig')
      .select(`user_id, title, ${SCOPE_COLUMNS}`)
      .eq('id', gigId)
      .single();

    if (gigData) {
      const bidderName = await loadTaskPersonName(userId, 'A bidder', gigData.user_id);

      tellPoster({ ...gigData, id: gigId }, {
        type: 'bid_withdrawn',
        title: `Bid withdrawn on "${gigData.title || 'your gig'}"`,
        body: `${bidderName} withdrew their bid.`,
        icon: '↩️',
        link: `/gigs/${gigId}`,
        metadata: { gig_id: gigId },
      });
    }

    logger.info('Bid withdrawn successfully', { bidId, gigId, reason: safeReason });
    emitGigUpdate(req, gigId, 'bid-update');
    res.json({
      message: 'Bid withdrawn successfully',
      // Tell frontend the cooldown for re-bidding
      rebid_available_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    });
  } catch (err) {
    logger.error('Withdraw bid error', { error: err.message });
    res.status(500).json({ error: 'Failed to withdraw bid' });
  }
});

/**
 * POST /api/gigs/:gigId/start
 * Worker starts work: assigned -> in_progress
 * Optional body: { expectedAcceptedAt, expectedPrice, expectedPaymentId } —
 * the assignment terms the caller displayed. When present they must match
 * this route's own read (409 ASSIGNMENT_CHANGED) before recovery, provider
 * verification or the write; callers that send none keep the prior behavior.
 */
router.post('/:gigId/start', verifyToken, async (req, res) => {
  try {
    const { gigId } = req.params;
    const userId = req.user.id;

    const { data: gig, error: gigError } = await supabaseAdmin
      .from('Gig')
      .select('id, user_id, status, accepted_by, accepted_at, title, payment_id, payment_status, price, scheduled_start, time_window_start, time_window_end, origin_home_id, address_from')
      .eq('id', gigId)
      .maybeSingle();

    // Keep an unavailable read retryable; only a real absence is 'not found'.
    if (gigError) return res.status(503).json({ error: 'Unable to verify the current task' });
    if (!gig) return res.status(404).json({ error: 'Gig not found' });

    const isWorker = gig.accepted_by && String(gig.accepted_by) === String(userId);
    if (!isWorker)
      return res.status(403).json({ error: 'Only the assigned worker can start this gig' });

    // Bind the terms the caller displayed to this read before recovering,
    // verifying the provider or writing: a client whose assignment was already
    // stale before this read must refresh rather than start terms it never saw.
    const displayedTerms = parseExpectedStartTerms(req.body);
    if (displayedTerms === false) return res.status(400).json({ error: 'Invalid expected start terms' });
    if (displayedTerms && !matchesExpectedStartTerms(gig, displayedTerms)) {
      return res.status(409).json({ code: 'ASSIGNMENT_CHANGED', error: 'The task changed before work could start. Refresh its details.' });
    }

    // Recover exactly the stored transition; never re-verify the provider or
    // repeat the owner notice for a start this worker already committed.
    const recoverSavedStart = async () => {
      const { data: savedGig, error } = await bindGigPaymentSnapshot(
        supabaseAdmin.from('Gig').select('*').eq('id', gigId).eq('status', 'in_progress'), gig
      ).maybeSingle();
      return { saved: savedGig && matchesWorkerStart(savedGig, userId) ? savedGig : null, error };
    };

    if (gig.status !== 'assigned') {
      const { saved, error } = await recoverSavedStart();
      if (error) return res.status(503).json({ error: 'Unable to verify the current task' });
      if (saved) return res.json({ gig: await savedGigReply(saved, true, req.user.id), reused: true });
      return res
        .status(400)
        .json({ error: `Gig must be assigned to start (current: ${gig.status})` });
    }

    // Started days ahead, its poster could not cancel it any more: only for a booking that nobody tapped for (21-hiring-hold-contract.md, section 8).
    const early = await taskBooking.startRefusal(gig);
    if (early) return res.status(409).json(early);

    if (await gigNewPrice.waitingAsk(gigId)) {
      return res.status(409).json({ code: 'NEW_PRICE_WAITING', error: "You've asked for a new price. Take it back or wait for an answer before you start." });
    }

    const gigPrice = Number(gig.price);
    if (!Number.isFinite(gigPrice) || gigPrice < 0) return res.status(409).json({ error: 'Gig price could not be verified' });
    if (gigPrice > 0 || gig.payment_id) {
      if (!gig.payment_id) return res.status(402).json({ error: 'The payer must authorize payment before work starts', code: 'payer_authorization_required' });
      try {
        await stripeService.verifyGigAuthorization(gig.payment_id,
          paidGigAcceptance.terms(gig, gig.accepted_by, Math.round(gigPrice * 100)));
      } catch (error) {
        return res.status(error.statusCode || 503).json({ error: 'The agreed payment could not be verified. Please ask the payer to retry.', code: 'payer_authorization_required' });
      }
    }

    const nowIso = new Date().toISOString();
    const startUpdate = supabaseAdmin
      .from('Gig')
      .update({ status: 'in_progress', started_at: nowIso, updated_at: nowIso })
      .eq('id', gigId)
      .eq('status', 'assigned')
      .eq('accepted_by', userId);
    const { data: updatedGig, error: updateError } = await bindGigPaymentSnapshot(startUpdate, gig).select('*').single();

    if (updateError || !updatedGig) {
      // A concurrent duplicate commits once. Return that saved row instead of
      // reporting a failure for work the same worker has already started.
      const { saved, error } = await recoverSavedStart();
      if (error) return res.status(503).json({ error: 'Unable to verify the current task' });
      if (saved) return res.json({ gig: await savedGigReply(saved, true, req.user.id), reused: true });
      logger.error('Error starting gig', { error: updateError?.message || 'Payment snapshot changed', gigId, userId });
      if (updateError?.code === '23514') {
        return res.status(409).json({ error: 'Payment authorization changed. Please check its status before starting.', code: 'payer_authorization_required' });
      }
      // Separate an unavailable write, which stays retryable, from an assignment
      // that changed before the conditional write could match it.
      if (updateError && updateError.code !== 'PGRST116') {
        return res.status(503).json({ error: 'Work could not be started. Please retry.' });
      }
      return res.status(409).json({ error: 'The task changed before work could start. Refresh its details.' });
    }

    // ─── Notify gig poster: worker started ───
    const ownerRecipients = await getGigOwnerNotificationRecipients(gig.user_id, userId);
    const workerName = await loadTaskPersonName(userId, 'Your helper', ownerRecipients);
    if (ownerRecipients.length > 0) {
      createBulkNotifications(
        ownerRecipients.map((recipientId) => ({
          userId: recipientId,
          type: 'gig_started',
          title: `Work started on “${gig.title || 'your task'}”`,
          body: `${workerName} has started.`,
          icon: '🚀',
          link: `/gigs/${gigId}`,
          metadata: { gig_id: gigId },
        }))
      );
    }

    emitGigUpdate(req, gigId, 'status-change');
    return res.json({ gig: await savedGigReply(updatedGig, true, req.user.id) });
  } catch (err) {
    logger.error('Start gig error', { error: err.message });
    return res.status(500).json({ error: 'Failed to start gig' });
  }
});

/**
 * POST /api/gigs/:gigId/remind-worker
 * Send a formal reminder to the assigned worker before work has started.
 */
router.post('/:gigId/remind-worker', verifyToken, samePress, async (req, res) => {
  try {
    const { gigId } = req.params;
    const actorUserId = req.user.id;

    const { data: gig, error: gigErr } = await supabaseAdmin
      .from('Gig')
      .select('id, user_id, status, accepted_by, started_at, title, scheduled_start, time_window_start, time_window_end, last_worker_reminder_at')
      .eq('id', gigId)
      .single();

    if (gigErr || !gig) {
      return res.status(404).json({ error: 'Gig not found' });
    }

    const ownerAccess = await getGigOwnerAccess(gig.user_id, actorUserId, 'gigs.manage');
    if (!ownerAccess.allowed) {
      return res.status(403).json({ error: 'Only the gig owner can remind the worker' });
    }

    if (gig.status !== 'assigned') {
      return res.status(400).json({
        error: `Workers can only be reminded while the gig is assigned (current: ${gig.status})`,
      });
    }

    if (!gig.accepted_by) {
      return res.status(400).json({ error: 'No worker is assigned to this gig' });
    }

    if (gig.started_at) {
      return res.status(400).json({ error: 'Cannot remind the worker after work has started' });
    }

    const nowMs = Date.now();
    const lastReminderMs = gig.last_worker_reminder_at
      ? Date.parse(gig.last_worker_reminder_at)
      : NaN;

    if (
      Number.isFinite(lastReminderMs) &&
      nowMs - lastReminderMs < GIG_START_REMINDER_COOLDOWN_MS
    ) {
      const nextAllowedAt = new Date(
        lastReminderMs + GIG_START_REMINDER_COOLDOWN_MS
      ).toISOString();
      return res.status(429).json({
        error: 'A reminder was already sent recently. Please wait before sending another one.',
        code: 'gig_start_reminder_rate_limited',
        next_allowed_at: nextAllowedAt,
      });
    }

    // The same time a no-show goes by; unread, the reminder goes out without one.
    const agreedStart = await agreedStartOf(gig).catch((err) => { logger.warn('Remind worker: agreed time not read', { gigId, error: err.message }); return null; });
    const scheduledStartText = agreedStart ? ` The start ${Date.parse(agreedStart) > nowMs ? 'is' : 'was'} planned for ${require('../services/gigConfirm').timeWords(agreedStart)}.` : '';

    // Claim this reminder before sending it (compare-and-set on the timestamp this request read):
    // of two requests at once, such as a re-send, only one reminds the worker.
    const sentAt = new Date(nowMs).toISOString();
    let claim = supabaseAdmin.from('Gig').update({ last_worker_reminder_at: sentAt }).eq('id', gigId);
    claim = gig.last_worker_reminder_at
      ? claim.eq('last_worker_reminder_at', gig.last_worker_reminder_at)
      : claim.is('last_worker_reminder_at', null);
    const { data: claimed, error: claimErr } = await claim.select('id').maybeSingle();
    if (claimErr) {
      logger.error('Remind worker: failed to claim the reminder', { gigId, error: claimErr.message });
      return res.status(500).json({ error: 'Failed to send reminder right now' });
    }
    if (!claimed) {
      // Another request sent a reminder first (a re-send, or two at once).
      const { data: current } = await supabaseAdmin
        .from('Gig')
        .select('last_worker_reminder_at')
        .eq('id', gigId)
        .maybeSingle();
      const sentMs = current?.last_worker_reminder_at ? Date.parse(current.last_worker_reminder_at) : NaN;
      return res.status(429).json({
        error: 'A reminder was already sent recently. Please wait before sending another one.',
        code: 'gig_start_reminder_rate_limited',
        ...(Number.isFinite(sentMs)
          ? { next_allowed_at: new Date(sentMs + GIG_START_REMINDER_COOLDOWN_MS).toISOString() }
          : {}),
      });
    }

    const reminder = await createNotification({
      userId: gig.accepted_by,
      type: GIG_START_REMINDER_TYPE,
      title: `Please start “${gig.title || 'your task'}”`,
      body: `The poster is waiting for you to begin.${scheduledStartText}`,
      icon: '⏰',
      link: `/gigs/${gigId}`,
      metadata: {
        gig_id: gigId,
        reminder_kind: 'start_work',
        // The worker's notification names who reminded them: the business, for a business's task.
        sent_by: ownerAccess.viaBusiness ? gig.user_id : actorUserId,
      },
    });

    if (!reminder) {
      // Release the claim, so the owner can try again now.
      await supabaseAdmin.from('Gig')
        .update({ last_worker_reminder_at: gig.last_worker_reminder_at || null })
        .eq('id', gigId)
        .eq('last_worker_reminder_at', sentAt);
      return res.status(500).json({ error: 'Failed to send reminder right now' });
    }

    return res.json({
      success: true,
      sent_at: sentAt,
      message: 'Reminder sent to the worker.',
    });
  } catch (err) {
    logger.error('Remind worker error', { error: err.message });
    return res.status(500).json({ error: 'Failed to send reminder right now' });
  }
});

// An agreed time can change without a new assignment or any prior update.
// Older clients only echo the original three fields. Keep all of
// PostgreSQL's fractional digits, including when Android echoes UTC as Z.
const ackTimestamp = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/).allow(null).required();
const ackAssignment = Joi.object({
  accepted_at: ackTimestamp,
  scheduled_start: ackTimestamp.optional(),
  worker_ack_status: Joi.string().max(50).allow(null).required(),
  worker_ack_updated_at: ackTimestamp,
}).unknown(false);

/**
 * POST /api/gigs/:gigId/worker-ack
 * Worker acknowledges the assignment: "starting_now" or "running_late".
 * Body: { status: 'starting_now' | 'running_late', eta_minutes?: number, note?: string, expected_assignment?: object }
 */
router.post('/:gigId/worker-ack', verifyToken, async (req, res) => {
  try {
    const { gigId } = req.params;
    const workerId = req.user.id;
    const { status, eta_minutes, note, expected_assignment: expected } = req.body || {};
    if (expected !== undefined && ackAssignment.validate(expected, { convert: false }).error) {
      return res.status(400).json({ error: 'Invalid assignment details. Check the task again.' });
    }

    if (!status || !['starting_now', 'running_late'].includes(status)) {
      return res.status(400).json({ error: 'status must be "starting_now" or "running_late"' });
    }

    if (status === 'running_late' && eta_minutes != null) {
      const eta = Number(eta_minutes);
      if (!Number.isFinite(eta) || !Number.isInteger(eta) || eta < 1 || eta > 480) {
        return res.status(400).json({ error: 'eta_minutes must be a whole number between 1 and 480' });
      }
    }

    const { data: gig, error: gigErr } = await supabaseAdmin
      .from('Gig')
      .select('id, user_id, status, accepted_by, accepted_at, scheduled_start, started_at, title, worker_ack_status, worker_ack_updated_at, worker_ack_eta_minutes, worker_ack_note')
      .eq('id', gigId)
      .single();

    if (gigErr || !gig) {
      return res.status(404).json({ error: 'Gig not found' });
    }

    if (String(gig.accepted_by) !== String(workerId)) {
      return res.status(403).json({ error: 'Only the assigned worker can acknowledge' });
    }

    const changed = () => res.status(409).json({ error: 'The assignment or update changed. Check the task again.' });
    if (expected && (gig.status !== 'assigned' || gig.started_at
      || serverUtcForm(expected.accepted_at) !== serverUtcForm(gig.accepted_at)
      || (expected.scheduled_start !== undefined
        && serverUtcForm(expected.scheduled_start) !== serverUtcForm(gig.scheduled_start)))) return changed();

    if (gig.status !== 'assigned') {
      return res.status(400).json({
        error: `Acknowledgement is only available while the gig is assigned (current: ${gig.status})`,
      });
    }

    if (gig.started_at) {
      return res.status(400).json({ error: 'Cannot acknowledge after work has started' });
    }

    const statusChanged = gig.worker_ack_status !== status;
    // A second edit within a millisecond must also advance the version.
    const previousMs = Date.parse(gig.worker_ack_updated_at);
    const nowIso = new Date(Math.max(Date.now(), Number.isFinite(previousMs) ? previousMs + 1 : 0)).toISOString();
    const updatePayload = {
      worker_ack_status: status,
      worker_ack_eta_minutes: status === 'running_late' && eta_minutes != null ? Number(eta_minutes) : null,
      worker_ack_note: note && (await require('../services/blockedTasks').wordsPass(gig)) ? String(note).slice(0, 1000) : null,
      worker_ack_updated_at: nowIso,
    };

    // A release, new assignment (even to the same helper) or start wins while
    // the note is being checked. Also guard edits that keep the same status.
    const onAssignment = (query) => {
      const assigned = query.eq('id', gigId).eq('user_id', gig.user_id)
        .eq('accepted_by', workerId).eq('status', 'assigned').is('started_at', null);
      const sameTime = gig.scheduled_start == null
        ? assigned.is('scheduled_start', null)
        : assigned.eq('scheduled_start', gig.scheduled_start);
      return gig.accepted_at == null
        ? sameTime.is('accepted_at', null)
        : sameTime.eq('accepted_at', gig.accepted_at);
    };
    const matches = (row) => row?.worker_ack_updated_at && row.worker_ack_status === status
      && row.worker_ack_eta_minutes === updatePayload.worker_ack_eta_minutes
      && row.worker_ack_note === updatePayload.worker_ack_note;
    const stale = expected && (expected.worker_ack_status !== gig.worker_ack_status
      || serverUtcForm(expected.worker_ack_updated_at) !== serverUtcForm(gig.worker_ack_updated_at));
    let saved;
    if (!stale && !(expected && matches(gig))) {
      let ackUpdate = onAssignment(supabaseAdmin.from('Gig').update(updatePayload));
      for (const field of ['worker_ack_status', 'worker_ack_updated_at']) {
        ackUpdate = gig[field] == null ? ackUpdate.is(field, null) : ackUpdate.eq(field, gig[field]);
      }
      const { data, error } = await ackUpdate.select('worker_ack_updated_at').maybeSingle();
      if (error) {
        logger.error('Worker ack: failed to persist acknowledgement', { gigId, error: error.message });
        return res.status(500).json({ error: 'Failed to save acknowledgement' });
      }
      saved = data;
    }

    if (!saved) {
      // Only a matching retry on the same assignment can use the other request’s receipt.
      const { data: current, error } = await onAssignment(supabaseAdmin.from('Gig')
        .select('worker_ack_status, worker_ack_eta_minutes, worker_ack_note, worker_ack_updated_at'))
        .maybeSingle();
      if (error) return res.status(503).json({ error: 'Could not confirm your update. Check the task again.' });
      if (!matches(current)) return changed();
      return res.json({
        success: true,
        worker_ack_status: status,
        worker_ack_updated_at: current.worker_ack_updated_at,
        message: 'Your update was already saved.',
      });
    }

    // Notify the owner only if this request changed the status
    const isLate = status === 'running_late';
    if (statusChanged) {
      const ownerRecipients = await getGigOwnerNotificationRecipients(gig.user_id, workerId);
      if (ownerRecipients.length > 0) {
        const etaText = isLate && eta_minutes ? ` ETA: ~${eta_minutes} min.` : '';
        createBulkNotifications(
          ownerRecipients.map((recipientId) => ({
            userId: recipientId,
            type: isLate ? 'worker_running_late' : 'worker_starting',
            title: isLate
              ? `Worker is running late for "${gig.title || 'your task'}"`
              : `Worker is on their way to "${gig.title || 'your task'}"`,
            body: isLate
              ? `The worker let you know they are running late.${etaText}`
              : 'The worker confirmed they are starting now.',
            icon: isLate ? '⏳' : '🏃',
            link: `/gigs/${gigId}`,
            metadata: {
              gig_id: gigId,
              worker_ack_status: status,
              ...(isLate && eta_minutes ? { eta_minutes } : {}),
            },
          }))
        );
      }
    }

    emitGigUpdate(req, gigId, 'worker-ack');

    return res.json({
      success: true,
      worker_ack_status: status,
      worker_ack_updated_at: saved.worker_ack_updated_at,
      message: isLate
        ? 'Running late update sent to the task owner.'
        : 'Starting now update sent to the task owner.',
    });
  } catch (err) {
    logger.error('Worker ack error', { error: err.message });
    return res.status(500).json({ error: 'Failed to send acknowledgement' });
  }
});

/**
 * POST /api/gigs/:gigId/worker-release
 * Worker self-releases from the assignment ("can't make it").
 * Unassigns the worker, releases payment hold, and reopens bidding.
 * Body: { note?: string }
 */
router.post('/:gigId/worker-release', verifyToken, forgetPresses, stopCommand('worker_release'));

router.get('/:gigId/completion-files/:fileId', verifyToken, async (req, res) => {
  res.set({ 'Cache-Control': 'private, no-store', 'Pragma': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  try {
    const { file, bytes } = await require('../services/s3Service').readAuthorizedGigCompletionFile(req.params.gigId, req.user.id, req.params.fileId);
    res.set({ 'Content-Type': file.mime_type, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.original_filename || 'proof')}` });
    return res.send(bytes);
  } catch (error) {
    return res.status(error.statusCode || 503).json({ error: 'Completion proof is unavailable. Refresh this task and try again.' });
  }
});

// Older clients send proof alone. New clients bind the assignment they saw,
// including the time the helper actually started, even when retrying a save.
const completionTermFields = [...START_TERM_FIELDS, 'expectedStartedAt'];
// Joi's ISO conversion drops the last three digits of a database timestamp.
// Echo the exact values, including on Android where UTC arrives as Z.
const completionTime = Joi.string().isoDate().raw().allow(null);
const completionTermsSchema = startTermsSchema.keys({
  expectedAcceptedAt: completionTime,
  expectedStartedAt: completionTime,
}).and(...completionTermFields);

function matchesCompletionTerms(gig, terms) {
  return matchesExpectedStartTerms(gig, terms)
    && serverUtcForm(gig.accepted_at) === serverUtcForm(terms.expectedAcceptedAt)
    && serverUtcForm(gig.started_at) === serverUtcForm(terms.expectedStartedAt);
}

/** POST /api/gigs/:gigId/mark-completed with optional proof and the four assignment fields together. */
router.post('/:gigId/mark-completed', verifyToken, async (req, res) => {
  try {
    const { gigId } = req.params;
    const userId = req.user.id;
    const { note, photos, checklist } = req.body;

    const { data: gig, error: gigError } = await supabaseAdmin
      .from('Gig')
      .select('*')
      .eq('id', gigId)
      .single();

    if (gigError || !gig) return res.status(404).json({ error: 'Gig not found' });

    const isWorker = gig.accepted_by && String(gig.accepted_by) === String(userId);
    if (!isWorker)
      return res.status(403).json({ error: 'Only the assigned worker can mark completion' });

    const provided = completionTermFields.filter(field => Object.prototype.hasOwnProperty.call(req.body, field));
    const { value: displayed, error: malformed } = completionTermsSchema.validate(
      Object.fromEntries(provided.map(field => [field, req.body[field]])));
    if (malformed) return res.status(400).json({ error: 'Invalid expected completion terms' });
    if (provided.length && !matchesCompletionTerms(gig, displayed)) {
      return res.status(409).json({ code: 'ASSIGNMENT_CHANGED', error: 'The assignment changed. Refresh this task before marking it complete.' });
    }

    if (!['in_progress', 'completed'].includes(gig.status)) {
      return res
        .status(400)
        .json({ error: `Gig must be in_progress to complete (current: ${gig.status})` });
    }

    // Validate photos array
    const safePhotos = Array.isArray(photos)
      ? photos.filter((p) => typeof p === 'string').slice(0, 10)
      : [];
    const storage = require('../services/s3Service');
    for (let i = 0; i < safePhotos.length; i++) safePhotos[i] = storage.normalizeGigCompletionFile(safePhotos[i], userId, gig.id);
    // Validate checklist
    const safeChecklist = Array.isArray(checklist)
      ? checklist.filter((c) => c && typeof c.item === 'string').slice(0, 20)
      : [];

    const proof = { completion_note: note ? String(note).slice(0, 2000) : null,
      completion_photos: safePhotos, completion_checklist: safeChecklist };
    if (gig.status === 'completed') {
      if (matchesWorkerCompletion(gig, userId, proof)) return res.json({ gig: await savedGigReply(gig, true, req.user.id), reused: true });
      return res.status(409).json({ code: 'COMPLETION_CHANGED', error: 'This task already has different completion details. Refresh its details.' });
    }
    let hasProofPhoto = false;
    for (let i = 0; i < safePhotos.length; i++) {
      const verified = await storage.verifyGigCompletionFile(safePhotos[i], userId, gig.id, gig.delivery_proof_required === true);
      if (gig.delivery_proof_required === true) {
        safePhotos[i] = verified.url;
        hasProofPhoto ||= verified.mimeType.startsWith('image/');
      } else safePhotos[i] = verified;
    }
    if (gig.delivery_proof_required && !hasProofPhoto) {
      return res.status(400).json({ code: 'COMPLETION_PHOTO_REQUIRED', error: 'Add at least one proof photo before marking this task complete.' });
    }

    const { data: result, error: updateError } = await supabaseAdmin.rpc('mark_gig_completed', {
      p_gig_id: gigId, p_actor_id: userId,
      p_expected: Object.fromEntries(['user_id', 'accepted_by', 'price', 'payment_id', 'accepted_at', 'started_at']
        .map(field => [field, gig[field] ?? null])),
      p_proof: proof,
    });
    if (updateError?.message === 'GIG_COMPLETION_PHOTO_REQUIRED') {
      return res.status(400).json({ code: 'COMPLETION_PHOTO_REQUIRED', error: 'Add at least one proof photo before marking this task complete.' });
    }
    if (updateError || !result) {
      logger.error('Error marking gig completed', { error: updateError?.message, gigId, userId });
      return res.status(503).json({ error: 'Completion could not be confirmed. Please retry.' });
    }
    if (result.error) {
      const status = { NOT_FOUND: 404, FORBIDDEN: 403, COMPLETION_CHANGED: 409, INVALID_COMPLETION_PROOF: 400 }[result.error] || 500;
      return res.status(status).json({ code: result.error, error: 'The task changed before completion was saved. Refresh its details.' });
    }
    const updatedGig = result.gig;
    if (!updatedGig || updatedGig.id !== gig.id || !matchesWorkerCompletion(updatedGig, userId, proof)
      || (provided.length && !matchesCompletionTerms(updatedGig, displayed))
      || !Array.isArray(result.notifications) || typeof result.reused !== 'boolean') {
      return res.status(503).json({ error: 'Completion could not be confirmed. Please retry.' });
    }
    if (result.reused) return res.json({ gig: await savedGigReply(updatedGig, true, req.user.id), reused: true });

    // ─── Track category affinity (non-blocking) ───
    if (gig.category && gig.accepted_by) {
      affinityService
        .recordInteraction(gig.accepted_by, gig.category, 'completion')
        .catch(() => {});
    }

    // Existing notices and their delivery state commit with proof. The scheduled
    // worker also reaches them after a lost acknowledgement or process restart.

    emitGigUpdate(req, gigId, 'completion-update');
    emitGigUpdate(req, gigId, 'status-change');
    return res.json({ gig: await savedGigReply(updatedGig, true, req.user.id) });
  } catch (err) {
    logger.error('Mark completed error', { error: err.message });
    return res.status(err.statusCode || 500).json({ error: err.statusCode ? err.message : 'Failed to mark gig completed' });
  }
});

/**
 * Shared helper: validate gig state, capture payment, confirm completion.
 * Used by both /confirm-completion and /complete routes.
 * Throws on any failure — callers catch and return appropriate HTTP errors.
 */
async function confirmCompletionHelper(req, { gigId, userId, satisfaction, note, expectedReview }) {
  const { data: gig, error: gigError } = await supabaseAdmin
    .from('Gig')
    .select('*')
    .eq('id', gigId)
    .single();

  if (gigError || !gig) {
    const err = new Error('Gig not found');
    err.statusCode = 404;
    throw err;
  }

  const ownerAccess = await getGigOwnerAccess(gig.user_id, userId, 'gigs.manage');
  if (!ownerAccess.allowed) {
    const err = new Error('Only the gig owner can confirm completion');
    err.statusCode = 403;
    throw err;
  }

  if (gig.status !== 'completed') {
    const err = new Error(`Gig must be completed before confirmation (current: ${gig.status})`);
    err.statusCode = 400;
    throw err;
  }

  if (!gig.worker_completed_at) {
    const err = new Error('Worker has not marked this gig completed yet');
    err.statusCode = 400;
    throw err;
  }

  if (typeof expectedReview !== 'string' || !/^[a-f0-9]{64}$/.test(expectedReview)
    || expectedReview !== paidGigAcceptance.completionReview(gig)) {
    throw Object.assign(new Error('The task or its completion changed. Reopen it and review the current work before confirming.'), { statusCode: 409 });
  }
  if (gig.owner_confirmed_at) return gig;
  const price = Number(gig.price);
  if (!Number.isFinite(price) || price < 0 || (price > 0 && !gig.payment_id)) {
    throw Object.assign(new Error('The agreed payment must be verified before confirmation'), { statusCode: 409 });
  }
  const rating = parseInt(satisfaction, 10);
  const approval = {
    p_gig_id: gigId, p_actor_id: userId,
    p_expected: paidGigAcceptance.completionExpected(gig),
    p_satisfaction: Number.isFinite(rating) ? Math.min(5, Math.max(1, rating)) : null,
    p_note: note ? String(note).slice(0, 1000) : null,
  };
  let confirmation, confirmationError;
  if (gig.payment_id) {
    const holdEnded = () => Object.assign(new Error('The hold on your card has ended, so nothing was charged. Open the task on pantopus.com to hold the amount again, then confirm the work.'),
      { statusCode: 409, code: 'HOLD_ENDED' });
    try {
      await paidGigAcceptance.rpc('prepare_gig_completion_original', {
        ...approval, p_review: expectedReview,
      }, 'payment');
    } catch (error) {
      const { data: held } = await supabaseAdmin.from('Payment').select('payment_status').eq('id', gig.payment_id).maybeSingle();
      throw require('../services/gigHold').NOT_HELD.includes(held?.payment_status) ? holdEnded() : error;
    }
    let capture;
    try {
      capture = await stripeService.capturePayment(gig.payment_id,
        paidGigAcceptance.terms(gig, gig.accepted_by, Math.round(price * 100)));
    } catch (error) {
      if (error.statusCode) throw error;
      throw Object.assign(new Error('Completion payment could not be verified. Please retry.'), { statusCode: 503 });
    }
    if (capture.canceled) throw holdEnded();
    confirmation = capture.confirmation;
  } else {
    ({ data: confirmation, error: confirmationError } = await supabaseAdmin.rpc('confirm_gig_completion', approval));
  }
  if (confirmationError || !confirmation) {
    throw Object.assign(new Error('Completion could not be confirmed. Please retry.'), { statusCode: 503 });
  }
  if (confirmation.error) {
    const statusCode = { NOT_FOUND: 404, FORBIDDEN: 403 }[confirmation.error] || 409;
    throw Object.assign(new Error('Completion changed or its payment could not be verified'), { statusCode });
  }
  const updatedGig = confirmation.gig;
  if (!updatedGig?.owner_confirmed_at || !Number.isFinite(Date.parse(updatedGig.owner_confirmed_at))) {
    throw Object.assign(new Error('Completion receipt unavailable. Please retry.'), { statusCode: 503 });
  }
  if (updatedGig.id !== gigId || paidGigAcceptance.completionReview(updatedGig) !== expectedReview) {
    throw Object.assign(new Error('The completion receipt changed. Please reload the task.'), { statusCode: 409 });
  }
  if (!(await getGigOwnerAccess(gig.user_id, userId, 'gigs.manage')).allowed) {
    throw Object.assign(new Error('Your permission to view this completion changed.'), { statusCode: 403 });
  }
  if (confirmation.reused) return updatedGig;

  // New eligible Home history commits with confirmation. A lost reply cannot
  // omit it, and a replay never recreates a deleted historical record.

  // The existing scheduled delivery worker owns these committed notifications;
  // request retries never create a competing delivery or a second notice.

  emitGigUpdate(req, gigId, 'completion-update');
  emitGigUpdate(req, gigId, 'status-change');
  emitGigUpdate(req, gigId, 'payment-update');

  return updatedGig;
}

/**
 * POST /api/gigs/:gigId/confirm-completion
 * Owner confirms completion after worker marks completed.
 * Body: { expectedReview: string, satisfaction?: 1-5, note?: string }
 */
router.post('/:gigId/confirm-completion', verifyToken, samePress, async (req, res) => {
  try {
    const { gigId } = req.params;
    const userId = req.user.id;
    const { satisfaction, note, expectedReview } = req.body || {};
    const updatedGig = await confirmCompletionHelper(req, { gigId, userId, satisfaction, note, expectedReview });
    return res.json({ gig: await savedGigReply(updatedGig, true, req.user.id) });
  } catch (err) {
    logger.error('Confirm completion error', { error: err.message });
    return res.status(err.statusCode || 500).json({ ...(err.code === 'HOLD_ENDED' ? { code: err.code } : {}), error: err.statusCode ? err.message : 'Failed to confirm completion' });
  }
});

// A finished task into the poster's home record, only when they ask (services/gigHomeSave.js).
router.get('/:gigId/home-save', verifyToken, require('../services/gigHomeSave').getRoute);
router.post('/:gigId/home-save', verifyToken, require('../services/gigHomeSave').postRoute);

/**
 * POST /api/gigs/:gigId/problem
 * The poster (or whoever manages a business's tasks) says that something is wrong with work marked done: from then on
 * nothing is confirmed or charged by itself, the message opens their support case (services/gigCases.js), and the helper is told.
 * The clock stops before anything else can hold the report back; only further messages have a limit (taskProblemLimiter).
 * Body: { message: string, evidence_urls?: string[] }. Answers { gig, case }; `case` is null when it couldn't be written and support got the message by email.
 * POST /api/gigs/:gigId/problem/by-support stops the clock without a message, for support.
 */
const caseFields = { message: Joi.string().trim().min(5).max(4000).required(), evidence_urls: Joi.array().items(Joi.string().max(2000)).max(6) };
const problemSchema = Joi.object(caseFields);
const problemStep = (act) => async (req, res, next) => {
  try {
    return await act(req, res, next);
  } catch (err) {
    if (!err.statusCode) logger.error('Reporting a problem failed', { gigId: req.params.gigId, error: err.message });
    return res.status(err.statusCode || 500).json({ ...(err.code ? { code: err.code } : {}), error: err.statusCode ? err.message : 'This couldn’t be saved. Please try again.' });
  }
};
const stopTheClock = (bySupport) => problemStep(async (req, res, next) => {
  req.taskProblem = await require('../services/gigConfirm').stopForProblem({ gigId: req.params.gigId, actor: req.user, bySupport });
  emitGigUpdate(req, req.params.gigId, 'completion-update');
  return next();
});
const answerProblem = async (req, res) => res.json({ gig: await savedGigReply(req.taskProblem.gig, true, req.user.id) });
router.post('/:gigId/problem', verifyToken, validate(problemSchema), stopTheClock(false), taskProblemLimiter, problemStep(async (req, res) => {
  const { gig } = req.taskProblem;
  const written = await require('../services/gigCases').openForProblem({ gig, actor: req.user, message: req.body.message, photos: req.body.evidence_urls });
  // What isn't in a case reaches support by email, as before there were cases.
  if (!written.holds) await require('../services/gigConfirm').sendProblem({ gig, actor: req.user, message: req.body.message });
  return res.json({ gig: await savedGigReply(gig, true, req.user.id), case: written.case });
}));
router.post('/:gigId/problem/by-support', verifyToken, requireAdmin, stopTheClock(true), problemStep(answerProblem));
/**
 * A support case, for the poster and the helper alike, in every state of a task that somebody has (services/gigCases.js):
 * GET /api/gigs/:gigId/problem/case answers { cases: { items, can_open } } as the reader may read them;
 * POST /api/gigs/:gigId/problem/case { message, leg?, evidence_urls?, request_id? } opens one: { case, first, cases }.
 */
const caseSchema = Joi.object({ ...caseFields, leg: Joi.string().valid('pickup', 'dropoff').allow(null), request_id: Joi.string().uuid() });
router.get('/:gigId/problem/case', verifyToken, problemStep(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json({ cases: await require('../services/gigCases').view({ gigId: req.params.gigId, userId: req.user.id }) });
}));
router.post('/:gigId/problem/case', verifyToken, validate(caseSchema), problemStep(async (req, res) => {
  const gigCases = require('../services/gigCases');
  const { row, gig, first } = await gigCases.open({ gigId: req.params.gigId, actor: req.user, message: req.body.message, leg: req.body.leg, photos: req.body.evidence_urls, requestId: req.body.request_id });
  // The helper's page reads that the clock stopped. Of a case of the helper the poster's page hears nothing.
  if (first && row.reported_by === gig.user_id) emitGigUpdate(req, gig.id, 'completion-update');
  const cases = await gigCases.view({ gigId: req.params.gigId, userId: req.user.id });
  return res.status(first ? 201 : 200).json({ case: cases.items.find((one) => one.id === row.id) || null, first, cases });
}));

/**
 * Ending work that has started (services/gigEnding.js):
 * POST /api/gigs/:gigId/ending { reason, note } suggests it to the other side;
 * POST /api/gigs/:gigId/ending/answer { answer: 'agree' | 'decline' | 'withdraw' } answers it, or takes it back.
 * Both answer { gig, ending }: the task, and what the reader can do now.
 */
async function endingView(gig, readerId) {
  const side = String(gig.accepted_by) === String(readerId) ? 'worker' : 'owner';
  const other = await loadTaskPersonName(...(side === 'worker' ? [gig.user_id, 'The poster', gig.accepted_by] : [gig.accepted_by, 'Your helper', gig.user_id]));
  const quiet = Boolean(gig.ending?.note) && !(await require('../services/blockedTasks').wordsPass(gig));
  return require('../services/gigEnding').viewFor(gig, { side, other, quiet });
}
const endingRoute = (act) => async (req, res) => {
  try {
    const gig = await act(req);
    for (const event of ['completion-update', 'status-change', 'payment-update']) emitGigUpdate(req, gig.id, event);
    return res.json({ gig: await savedGigReply(gig, true, req.user.id), ending: await endingView(gig, req.user.id) });
  } catch (err) {
    if (!err.statusCode) logger.error('Ending a task failed', { gigId: req.params.gigId, error: err.message });
    return res.status(err.statusCode || 500).json({ ...(err.code ? { code: err.code } : {}), error: err.statusCode ? err.message : 'This couldn’t be saved. Please try again.' });
  }
};
router.post('/:gigId/ending', verifyToken, samePress, forgetPresses, validate(Joi.object({ reason: Joi.string().trim().max(60).required(), note: Joi.string().trim().max(1000).allow('', null) })),
  endingRoute((req) => require('../services/gigEnding').ask({ gigId: req.params.gigId, actor: req.user, reason: req.body.reason, note: req.body.note })));
router.post('/:gigId/ending/answer', verifyToken, samePress, forgetPresses, validate(Joi.object({ answer: Joi.string().valid('agree', 'decline', 'withdraw').required() })),
  endingRoute((req) => require('../services/gigEnding').answer({ gigId: req.params.gigId, actor: req.user, answer: req.body.answer, sessionScope: getRequestSessionScope(req).session_scope })));

/**
 * POST /api/gigs/:gigId/complete
 * Owner confirmation alias (same as /confirm-completion)
 */
router.post('/:gigId/complete', verifyToken, samePress, async (req, res) => {
  try {
    const { gigId } = req.params;
    const userId = req.user.id;
    const { satisfaction, note, expectedReview } = req.body || {};
    const updatedGig = await confirmCompletionHelper(req, { gigId, userId, satisfaction, note, expectedReview });
    return res.json({ gig: await savedGigReply(updatedGig, true, req.user.id) });
  } catch (err) {
    logger.error('Complete gig error', { error: err.message });
    return res.status(err.statusCode || 500).json({ error: err.statusCode ? err.message : 'Failed to confirm completion' });
  }
});

/**
 * GET /api/gigs/:gigId/cancellation-preview
 * Preview what happens if the user cancels — shows zone, fee, policy info.
 * Available to both poster and worker.
 */
router.get('/:gigId/cancellation-preview', verifyToken, async (req, res) => {
  try {
    const { gigId } = req.params;
    const userId = req.user.id;

    const { data: gig, error: gigError } = await supabaseAdmin
      .from('Gig')
      .select('*')
      .eq('id', gigId)
      .single();

    if (gigError || !gig) return res.status(404).json({ error: 'Gig not found' });

    const { isPoster, isWorker } = await sideOf(gig, userId);
    if (!isPoster && !isWorker) {
      return res.status(403).json({ error: 'Only the poster or worker can preview cancellation' });
    }

    const info = computeCancellationInfo(gig, userId);
    const policyKey = gig.cancellation_policy || 'standard';
    const policyConfig = CANCELLATION_POLICIES[policyKey] || CANCELLATION_POLICIES.standard;
    if (gig.status === 'assigned') {
      // The fee as it would be charged (gig_stop_terms), not as it is worked out here: nothing while no money is held.
      const fee = (await gigStop.preview({ gigId, actorId: userId, action: 'cancel' })).terms.policyFeeCents / 100;
      if (fee === 0 && info.fee > 0) Object.assign(info, { zone_label: 'After acceptance, no fee', fee_pct: 0, in_grace: true });
      else if (fee > 0) Object.assign(info, { zone_label: 'After acceptance (grace period expired)', fee_pct: policyConfig.fee_zone1_pct * 100, in_grace: false });
      info.fee = fee;
    }

    res.json({
      ...info,
      policy: policyKey,
      policy_label: policyConfig.label,
      policy_description: policyConfig.description,
      can_reschedule: info.zone <= 1 && gig.status !== 'in_progress',
    });
  } catch (err) {
    logger.error('Cancellation preview error', { error: err.message });
    res.status(err.statusCode || 500).json({ error: err.statusCode ? err.message : 'Failed to preview cancellation' });
  }
});

/**
 * A new time for a booked task is a suggestion that the helper answers (services/gigNewTime.js):
 * POST /api/gigs/:gigId/new-time { start, note? } suggests it, or another one in its place;
 * POST /api/gigs/:gigId/new-time/:orderId/answer { answer: 'yes' | 'no' | 'withdraw' }.
 * Both answer { gig, new_time }: the task, and what the reader reads and can do now.
 */
const newTimeRoute = (act) => async (req, res) => {
  try {
    const gig = await act(req);
    for (const event of ['rescheduled', 'status-change']) emitGigUpdate(req, gig.id, event);
    const worker = String(gig.accepted_by) === String(req.user.id);
    return res.json({ gig: await savedGigReply(gig, true, req.user.id), new_time: await require('../services/gigNewTime').viewFor(gig, { worker }) });
  } catch (err) {
    if (!err.statusCode) logger.error('A new time for a task failed', { gigId: req.params.gigId, error: err.message });
    return res.status(err.statusCode || 500).json({ ...(err.code ? { code: err.code } : {}), error: err.statusCode ? err.message : 'This couldn’t be saved. Please try again.' });
  }
};
router.post('/:gigId/new-time', verifyToken, validate(Joi.object({ start: Joi.date().iso().required(), note: Joi.string().trim().max(500).allow('', null) })),
  newTimeRoute((req) => require('../services/gigNewTime').suggest({ gigId: req.params.gigId, actor: req.user, start: req.body.start, note: req.body.note })));
router.post('/:gigId/new-time/:orderId/answer', verifyToken, validate(Joi.object({ answer: Joi.string().valid('yes', 'no', 'withdraw').required() })),
  newTimeRoute(async (req) => (await require('../services/gigNewTime').answer({ gigId: req.params.gigId, orderId: req.params.orderId, actor: req.user, answer: req.body.answer })).gig));

/**
 * POST /api/gigs/:gigId/reschedule { scheduled_start, note? }
 * The way of apps from before: it makes the same suggestion. They say "Task rescheduled" after a success and show the sentence of a
 * refusal, so the sentence says what happened; nothing is moved.
 */
router.post('/:gigId/reschedule', verifyToken, async (req, res) => {
  try {
    const gig = await require('../services/gigNewTime').suggest({ gigId: req.params.gigId, actor: req.user, start: req.body?.scheduled_start, note: String(req.body?.note || '').slice(0, 500) });
    for (const event of ['rescheduled', 'status-change']) emitGigUpdate(req, gig.id, event);
    const view = await require('../services/gigNewTime').viewFor(gig, { worker: false });
    return res.status(409).json({ code: 'NEW_TIME_SUGGESTED', error: `Your suggestion is out. ${view?.line || ''}`.trim() });
  } catch (err) {
    if (!err.statusCode) logger.error('A new time for a task failed', { gigId: req.params.gigId, error: err.message });
    return res.status(err.statusCode || 500).json({ ...(err.code ? { code: err.code } : {}), error: err.statusCode ? err.message : 'This couldn’t be saved. Please try again.' });
  }
});

/**
 * POST /api/gigs/:gigId/cancel
 * Cancel a gig — available to poster (any time) or worker (after acceptance).
 * Computes cancellation zone, fee, and notifies all affected parties.
 *
 * Body: { reason: string } — one of:
 *   Poster reasons:  'changed_plans', 'found_someone_else', 'too_expensive', 'emergency', 'other'
 *   Worker reasons:  'schedule_conflict', 'unable_to_complete', 'emergency', 'safety_concern', 'other'
 */
router.post('/:gigId/cancel', verifyToken, forgetPresses, stopCommand('cancel'));

// ================================
// CHANGE ORDERS
// ================================

/** To its helper, whoever asked or answered for a business is the business. Somebody with an offer on this task was its helper before, and keeps their name. */
async function readsTheBusiness(gig, orders) {
  const parts = (orders || []).flatMap((order) => [['requested_by', 'requester'], ['reviewed_by', 'reviewer']].map(([key, person]) => ({ order, key, person })))
    .filter(({ order, key }) => order[key] && ![gig.user_id, gig.accepted_by].some((known) => String(known) === String(order[key])));
  if (!parts.length) return;
  const { data: bids, error } = await supabaseAdmin.from('GigBid').select('user_id').eq('gig_id', gig.id)
    .in('user_id', [...new Set(parts.map(({ order, key }) => order[key]))]);
  if (error) throw new Error(`Who asked could not be read: ${error.message}`);
  const helpers = new Set((bids || []).map((bid) => String(bid.user_id)));
  for (const { order, key, person } of parts) {
    if (!helpers.has(String(order[key]))) Object.assign(order, { [key]: gig.user_id, [person]: { id: gig.user_id } });
  }
}

/**
 * GET /api/gigs/:gigId/change-orders
 * List change orders for a gig. Visible to poster and worker.
 */
router.get('/:gigId/change-orders', verifyToken, async (req, res) => {
  try {
    const { gigId } = req.params;
    const userId = req.user.id;

    const { data: gig, error: gigFetchErr } = await supabaseAdmin
      .from('Gig')
      .select('id, user_id, accepted_by')
      .eq('id', gigId)
      .maybeSingle(); // a task that doesn't exist is the 404 below, not a server fault

    if (gigFetchErr) {
      return res.status(500).json({ error: 'Failed to fetch gig' });
    }
    if (!gig) return res.status(404).json({ error: 'Gig not found' });

    const { isPoster, isWorker } = await sideOf(gig, userId);
    if (!isPoster && !isWorker) {
      return res.status(403).json({ error: 'Only the poster or worker can view change orders' });
    }

    const { data: orders, error } = await supabaseAdmin
      .from('GigChangeOrder')
      .select(
        `
        *,
        requester:requested_by ( id, username, name ),
        reviewer:reviewed_by ( id, username, name )
      `
      )
      .eq('gig_id', gigId)
      .order('created_at', { ascending: false });

    if (error) {
      logger.error('Error fetching change orders', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch change orders' });
    }

    if (isWorker) await readsTheBusiness(gig, orders);
    await hydrateTaskPeople(orders, ['requester', 'reviewer']);
    // Across a block the change itself stands there, the other's words don't.
    const quiet = orders?.length ? !(await require('../services/blockedTasks').wordsPass(gig)) : false;
    const newTime = require('../services/gigNewTime');
    const shown = await Promise.all((orders || []).map((order) => (order.type === newTime.TYPE ? newTime.asChange(order, gig)
      : quiet && String(order.requested_by) !== String(userId) ? { ...order, description: 'A change to this task' } : order)));
    res.json({ change_orders: shown.map(serializeGigChangeOrderForViewer) });
  } catch (err) {
    logger.error('Change orders fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch change orders' });
  }
});

/**
 * POST /api/gigs/:gigId/change-orders
 * Request a change order (worker or poster, gig must be assigned or in_progress).
 * Body: { type, description, amount_change?, time_change_minutes? }
 */
router.post('/:gigId/change-orders', verifyToken, async (req, res) => {
  try {
    const { gigId } = req.params;
    const userId = req.user.id;
    const { type, description, amount_change, time_change_minutes } = req.body;

    // Validate
    const validTypes = [
      'price_increase',
      'price_decrease',
      'scope_addition',
      'scope_reduction',
      'timeline_extension',
      'other',
    ];
    if (!type || !validTypes.includes(type)) {
      return res.status(400).json({ error: `Type must be one of: ${validTypes.join(', ')}` });
    }
    if (!description || typeof description !== 'string' || description.trim().length < 5) {
      return res.status(400).json({ error: 'Description must be at least 5 characters' });
    }
    if (description.length > 2000) {
      return res.status(400).json({ error: 'Description must be under 2000 characters' });
    }

    const { data: gig, error: gigFetchErr } = await supabaseAdmin
      .from('Gig')
      .select('id, user_id, accepted_by, status, title, price, payment_id, pay_type, engagement_mode, started_at, direct_invite_status, series_occurrence_index')
      .eq('id', gigId)
      .single();

    if (gigFetchErr) {
      return res.status(500).json({ error: 'Failed to fetch gig' });
    }
    if (!gig) return res.status(404).json({ error: 'Gig not found' });

    if (!['assigned', 'in_progress'].includes(gig.status)) {
      return res
        .status(400)
        .json({ error: 'Change orders can only be made on assigned or in-progress gigs' });
    }

    const { isPoster, isWorker, shownAs } = await sideOf(gig, userId);
    if (!isPoster && !isWorker) {
      return res
        .status(403)
        .json({ error: 'Only the poster or assigned worker can request changes' });
    }
    const newPrice = Boolean(Number(amount_change));
    if (newPrice) {
      const refusal = await gigNewPrice.askRefusal(gig, userId, { type, amountChange: amount_change });
      if (refusal) return res.status(refusal.status).json(refusal.body);
    }

    const safeAmountChange = amount_change ? parseFloat(amount_change) : 0;
    const safeTimeChange = time_change_minutes ? parseInt(time_change_minutes) : 0;
    const orderFields = {
      type,
      description: description.trim(),
      amount_change: Math.round(safeAmountChange * 100) / 100,
      time_change_minutes: safeTimeChange,
    };
    const orderSelect = `
        *,
        requester:requested_by ( id, username, name )
      `;

    // A repeated submit (double tap, retry after a lost reply) must not add a
    // second identical pending order: approving both applies the change twice.
    // Like the report route, answer with the order this person already sent.
    const findPendingRepeat = () =>
      supabaseAdmin
        .from('GigChangeOrder')
        .select(orderSelect)
        .eq('gig_id', gigId)
        .eq('requested_by', userId)
        .eq('status', 'pending')
        .match(orderFields)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();
    const repeatedOrder = async (changeOrder) => {
      await hydrateTaskPeople([changeOrder], ['requester']);
      return res.json({
        change_order: serializeGigChangeOrderForViewer(changeOrder),
        already_requested: true,
        message: 'You already sent this change request. It is waiting for a reply.',
      });
    };

    const { data: existingOrder, error: existingErr } = await findPendingRepeat();
    if (existingErr) {
      logger.error('Error checking for a repeated change order', { error: existingErr.message });
      return res.status(500).json({ error: 'Failed to create change order' });
    }
    if (existingOrder) return await repeatedOrder(existingOrder);

    // Rate limit: max 5 pending change orders per gig
    const { count, error: countErr } = await supabaseAdmin
      .from('GigChangeOrder')
      .select('id', { count: 'exact', head: true })
      .eq('gig_id', gigId)
      .eq('status', 'pending');

    if (countErr) {
      return res.status(500).json({ error: 'Failed to check change-order limit' });
    }
    if ((count || 0) >= 5) {
      return res
        .status(429)
        .json({ error: 'Too many pending change orders. Wait for existing ones to be reviewed.' });
    }

    // Identical submits that race past the check above derive the same id, so
    // the primary key admits only one of them. The id moves on once this
    // person's earlier orders on the gig are resolved, so asking again later
    // still creates a new order.
    const { count: resolvedCount, error: resolvedErr } = await supabaseAdmin
      .from('GigChangeOrder')
      .select('id', { count: 'exact', head: true })
      .eq('gig_id', gigId)
      .eq('requested_by', userId)
      .neq('status', 'pending');
    if (resolvedErr) {
      logger.error('Error reading resolved change orders', { error: resolvedErr.message });
      return res.status(500).json({ error: 'Failed to create change order' });
    }
    const repeatKey = createHash('sha256')
      .update(JSON.stringify(['gig-change-order', gigId, userId, orderFields, resolvedCount || 0]))
      .digest('hex');
    const orderId = [
      repeatKey.slice(0, 8),
      repeatKey.slice(8, 12),
      `4${repeatKey.slice(13, 16)}`,
      `8${repeatKey.slice(17, 20)}`,
      repeatKey.slice(20, 32),
    ].join('-');

    const { data: order, error: insertErr } = await supabaseAdmin
      .from('GigChangeOrder')
      .insert({
        id: orderId,
        gig_id: gigId,
        requested_by: userId,
        ...orderFields,
      })
      .select(orderSelect)
      .single();

    if (insertErr?.code === '23505') {
      const { data: racedOrder, error: racedErr } = await findPendingRepeat();
      if (!racedErr && racedOrder) return await repeatedOrder(racedOrder);
    }
    if (insertErr) {
      logger.error('Error creating change order', { error: insertErr.message });
      return res.status(500).json({ error: 'Failed to create change order' });
    }

    // Notify the other party
    const otherUserId = isPoster ? gig.accepted_by : gig.user_id;
    const requesterName = await loadTaskPersonName(shownAs, isPoster ? 'The poster' : 'The worker', otherUserId);
    const gigTitle = gig.title || 'a gig';

    const changeLabel =
      {
        price_increase: `+$${Math.abs(safeAmountChange).toFixed(2)} price increase`,
        price_decrease: `-$${Math.abs(safeAmountChange).toFixed(2)} price decrease`,
        scope_addition: 'scope addition',
        scope_reduction: 'scope reduction',
        timeline_extension: `+${safeTimeChange}min timeline extension`,
        other: 'change',
      }[type] || 'change';

    if (otherUserId) {
      const notice = {
        type: 'change_order',
        title: newPrice
          ? `${requesterName} asks for ${gigPriceRules.money(Number(gig.price) + safeAmountChange)}`
          : `Change request on "${gigTitle}"`,
        body: !(await require('../services/blockedTasks').wordsPass(gig)) ? (newPrice ? `"${gigTitle}" is bigger than described.` : `${requesterName} requested a ${changeLabel}.`)
          : newPrice ? `"${gigTitle}" is bigger than described: ${description.trim().slice(0, 140)}` : `${requesterName} requested a ${changeLabel}: "${description.trim().slice(0, 80)}${description.length > 80 ? '…' : ''}"`,
        icon: '📝',
        link: `/gigs/${gigId}`,
        metadata: { gig_id: gigId, change_order_id: order?.id, change_type: type },
      };
      if (isPoster) createNotification({ ...notice, userId: otherUserId });
      else tellPoster(gig, notice, { actorId: userId, ringsAll: true });
    }

    emitGigUpdate(req, gigId, 'status-change');
    await hydrateTaskPeople([order], ['requester']);
    res.status(201).json({ change_order: serializeGigChangeOrderForViewer(order) });
  } catch (err) {
    logger.error('Change order create error', { error: err.message });
    res.status(500).json({ error: 'Failed to create change order' });
  }
});

/**
 * A change order this request couldn't answer because it was no longer pending. The same person
 * giving the same answer (a re-send, or two requests at once) gets the order back with 200, and
 * only the request that answered it notified anyone; any other answer is a conflict.
 */
async function answeredChangeOrder(res, orderId, status, actorColumn, userId) {
  const { data: current } = await supabaseAdmin
    .from('GigChangeOrder')
    .select('*')
    .eq('id', orderId)
    .maybeSingle();
  if (current?.status === status && current[actorColumn] && String(current[actorColumn]) === String(userId)) {
    return res.json({ change_order: current });
  }
  return res.status(409).json({ error: 'This change request was already answered.' });
}

/**
 * The poster says yes to a new price (services/gigNewPrice.js). The yes is saved first, because the released hold gives the
 * task a moment without a helper, which withdraws every request still waiting; asking again picks up where it stopped.
 * The helper is told with the released hold.
 */
async function approveNewPrice(req, res, gig, order) {
  const userId = req.user.id;
  if (String(order.requested_by) === String(userId)) return res.status(403).json({ error: 'You cannot approve your own change order' });
  if (!(await getGigOwnerAccess(gig.user_id, userId, 'gigs.manage')).allowed) {
    return res.status(403).json({ error: 'Only the poster can agree to a new price' });
  }
  if (!['pending', 'approved'].includes(order.status)) {
    return res.status(400).json({ error: `Change order is already ${order.status}` });
  }
  const mark = (from, fields) => supabaseAdmin.from('GigChangeOrder')
    .update({ ...fields, updated_at: new Date().toISOString() }).eq('id', order.id).eq('status', from).select().maybeSingle();
  const refusal = await gigNewPrice.yesRefusal(gig, order);
  if (refusal) {
    // Nothing was let go. The ask is closed, so it isn't shown again and doesn't keep the helper from starting.
    const { data: closed, error } = await mark(order.status, { status: 'withdrawn', reviewed_by: null, reviewed_at: null });
    if (error) return res.status(500).json({ error: 'Failed to approve change order' });
    if (closed) {
      if (order.requested_by && String(order.requested_by) === String(gig.accepted_by) && ['assigned', 'in_progress'].includes(gig.status)) {
        createNotification({
          userId: order.requested_by,
          type: 'change_order_rejected',
          title: `The price stays at ${gigPriceRules.money(gig.price)}`,
          body: `Price changes aren't available for "${gig.title || 'this task'}". It keeps the price you agreed.`,
          icon: '❌',
          link: `/gigs/${gig.id}`,
          metadata: { gig_id: gig.id, change_order_id: order.id },
          idempotencyKey: `new-price-unavailable:${order.id}`,
        });
      }
      emitGigUpdate(req, gig.id, 'status-change');
    }
    return res.status(refusal.status).json(refusal.body);
  }
  let approved = order;
  if (order.status === 'pending') {
    const { data, error } = await mark('pending', { status: 'approved', reviewed_by: userId, reviewed_at: new Date().toISOString() });
    if (error) return res.status(500).json({ error: 'Failed to approve change order' });
    if (!data) return answeredChangeOrder(res, order.id, 'approved', 'reviewed_by', userId);
    approved = data;
  }
  let agreed;
  try {
    agreed = await gigNewPrice.agree(gig, approved, { actorId: userId, sessionScope: getRequestSessionScope(req).session_scope });
  } catch (error) {
    logger.warn('New price not set', { gigId: gig.id, orderId: order.id, code: error.code, error: error.message });
    if (error.untouched) await mark('approved', { status: 'pending', reviewed_by: null, reviewed_at: null });
    return res.status(error.statusCode || 503).json({ code: error.code || 'NEW_PRICE_RETRY',
      error: error.statusCode ? error.message : 'The new price could not be set. Please try again.' });
  }
  if (agreed.releasing) {
    return res.status(202).json({ code: 'HOLD_RELEASING', message: 'The first amount is being released. Try again in a moment.' });
  }
  emitGigUpdate(req, gig.id, 'status-change');
  return res.json({ change_order: approved,
    ...(agreed.bidId ? { next: { action: 'accept_offer', bid_id: agreed.bidId, amount: agreed.amount } } : {}) });
}

/** A new time in the list of changes: an app that only knows that list answers it by the same rules (services/gigNewTime.js). */
const answersNewTime = (answer) => async (req, res, next) => {
  try {
    const { gigId, orderId } = req.params;
    const newTime = require('../services/gigNewTime');
    const { data: order } = await supabaseAdmin.from('GigChangeOrder').select('type').eq('id', orderId).eq('gig_id', gigId).maybeSingle();
    if (order?.type !== newTime.TYPE) return next();
    const { gig, order: saved } = await newTime.answer({ gigId, orderId, actor: req.user, answer });
    for (const event of ['rescheduled', 'status-change']) emitGigUpdate(req, gigId, event);
    return res.json({ change_order: await newTime.asChange(saved, gig) });
  } catch (err) {
    if (!err.statusCode) logger.error('A new time could not be answered', { gigId: req.params.gigId, error: err.message });
    return res.status(err.statusCode || 500).json({ ...(err.code ? { code: err.code } : {}), error: err.statusCode ? err.message : 'This couldn’t be saved. Please try again.' });
  }
};

/**
 * POST /api/gigs/:gigId/change-orders/:orderId/approve
 * Approve a change order (the OTHER party approves).
 */
router.post('/:gigId/change-orders/:orderId/approve', verifyToken, answersNewTime('yes'), async (req, res) => {
  try {
    const { gigId, orderId } = req.params;
    const userId = req.user.id;

    const { data: gig, error: gigFetchErr } = await supabaseAdmin
      .from('Gig')
      .select('id, user_id, accepted_by, accepted_at, started_at, status, title, price, payment_id, pay_type, engagement_mode, deadline, direct_invite_status, series_occurrence_index')
      .eq('id', gigId)
      .single();

    if (gigFetchErr) {
      return res.status(500).json({ error: 'Failed to fetch gig' });
    }
    if (!gig) return res.status(404).json({ error: 'Gig not found' });

    const { data: order } = await supabaseAdmin
      .from('GigChangeOrder')
      .select('*')
      .eq('id', orderId)
      .eq('gig_id', gigId)
      .single();

    if (!order) return res.status(404).json({ error: 'Change order not found' });
    if (Number(order.amount_change)) return await approveNewPrice(req, res, gig, order);
    if (order.status !== 'pending') {
      // The same reviewer asking again (its reply was lost) gets the order back, with no second notice.
      if (order.status === 'approved' && order.reviewed_by && String(order.reviewed_by) === String(userId)) {
        return res.json({ change_order: order });
      }
      return res.status(400).json({ error: `Change order is already ${order.status}` });
    }

    // The business and anyone who can act for it are the same party.
    if (String(order.requested_by) === String(userId)
      || (await canActAsBusiness(gig.user_id, userId)
        && await canActAsBusiness(gig.user_id, order.requested_by))) {
      return res.status(403).json({ error: 'You cannot approve your own change order' });
    }

    const { isPoster, isWorker } = await sideOf(gig, userId);
    if (!isPoster && !isWorker) {
      return res.status(403).json({ error: 'Only the poster or worker can approve' });
    }

    const nowIso = new Date().toISOString();
    // Claim the still-pending order, so a repeated approve can't apply its price twice.
    const { data: updated, error: updateErr } = await supabaseAdmin
      .from('GigChangeOrder')
      .update({ status: 'approved', reviewed_by: userId, reviewed_at: nowIso, updated_at: nowIso })
      .eq('id', orderId)
      .eq('status', 'pending')
      .select()
      .maybeSingle();

    if (updateErr) {
      return res.status(500).json({ error: 'Failed to approve change order' });
    }
    if (!updated) {
      return answeredChangeOrder(res, orderId, 'approved', 'reviewed_by', userId);
    }

    // Notify the requester (none once they have deleted their account)
    if (order.requested_by) createNotification({
      userId: order.requested_by,
      type: 'change_order_approved',
      title: `Change request approved`,
      body: `Your change request on "${gig.title || 'a gig'}" was approved.`,
      icon: '✅',
      link: `/gigs/${gigId}`,
      metadata: { gig_id: gigId, change_order_id: orderId },
    });

    emitGigUpdate(req, gigId, 'status-change');
    res.json({ change_order: updated });
  } catch (err) {
    logger.error('Approve change order error', { error: err.message });
    res.status(500).json({ error: 'Failed to approve change order' });
  }
});

/**
 * POST /api/gigs/:gigId/change-orders/:orderId/reject
 * Reject a change order.
 * Body: { reason?: string }
 */
router.post('/:gigId/change-orders/:orderId/reject', verifyToken, answersNewTime('no'), async (req, res) => {
  try {
    const { gigId, orderId } = req.params;
    const userId = req.user.id;
    const { reason } = req.body;

    const { data: gig, error: gigFetchErr } = await supabaseAdmin
      .from('Gig')
      .select('id, user_id, accepted_by, title')
      .eq('id', gigId)
      .single();

    if (gigFetchErr) {
      return res.status(500).json({ error: 'Failed to fetch gig' });
    }
    if (!gig) return res.status(404).json({ error: 'Gig not found' });

    const { data: order } = await supabaseAdmin
      .from('GigChangeOrder')
      .select('*')
      .eq('id', orderId)
      .eq('gig_id', gigId)
      .single();

    if (!order) return res.status(404).json({ error: 'Change order not found' });
    if (order.status !== 'pending') {
      // The same reviewer asking again (its reply was lost) gets the order back, with no second notice.
      if (order.status === 'rejected' && order.reviewed_by && String(order.reviewed_by) === String(userId)) {
        return res.json({ change_order: order });
      }
      return res.status(400).json({ error: `Change order is already ${order.status}` });
    }

    // The business and anyone who can act for it are the same party.
    if (String(order.requested_by) === String(userId)
      || (await canActAsBusiness(gig.user_id, userId)
        && await canActAsBusiness(gig.user_id, order.requested_by))) {
      return res
        .status(403)
        .json({ error: 'You cannot reject your own change order. Use withdraw instead.' });
    }

    const { isPoster, isWorker } = await sideOf(gig, userId);
    if (!isPoster && !isWorker) {
      return res.status(403).json({ error: 'Only the poster or worker can reject' });
    }

    const nowIso = new Date().toISOString();
    const { data: updated, error: updateErr } = await supabaseAdmin
      .from('GigChangeOrder')
      .update({
        status: 'rejected',
        reviewed_by: userId,
        reviewed_at: nowIso,
        rejection_reason: reason ? String(reason).slice(0, 500) : null,
        updated_at: nowIso,
      })
      .eq('id', orderId)
      // Only a still-pending order: of two requests at once, one answers it and notifies.
      .eq('status', 'pending')
      .select()
      .maybeSingle();

    if (updateErr) {
      return res.status(500).json({ error: 'Failed to reject change order' });
    }
    if (!updated) {
      return answeredChangeOrder(res, orderId, 'rejected', 'reviewed_by', userId);
    }

    if (order.requested_by) createNotification({
      userId: order.requested_by,
      type: 'change_order_rejected',
      title: Number(order.amount_change) ? 'They are keeping the agreed price' : `Change request declined`,
      body: Number(order.amount_change)
        ? `You can still do "${gig.title || 'this task'}" for the price you agreed, or leave it before you start without a mark against you.`
        : `Your change request on "${gig.title || 'a gig'}" was declined.${reason ? ` Reason: ${reason.slice(0, 80)}` : ''}`,
      icon: '❌',
      link: `/gigs/${gigId}`,
      metadata: { gig_id: gigId, change_order_id: orderId },
    });

    emitGigUpdate(req, gigId, 'status-change');
    res.json({ change_order: updated });
  } catch (err) {
    logger.error('Reject change order error', { error: err.message });
    res.status(500).json({ error: 'Failed to reject change order' });
  }
});

/**
 * POST /api/gigs/:gigId/change-orders/:orderId/withdraw
 * Withdraw your own change order.
 */
router.post('/:gigId/change-orders/:orderId/withdraw', verifyToken, answersNewTime('withdraw'), async (req, res) => {
  try {
    const { gigId, orderId } = req.params;
    const userId = req.user.id;

    const { data: order } = await supabaseAdmin
      .from('GigChangeOrder')
      .select('*')
      .eq('id', orderId)
      .eq('gig_id', gigId)
      .single();

    if (!order) return res.status(404).json({ error: 'Change order not found' });
    if (order.status !== 'pending') {
      // The requester asking again (its reply was lost) gets the order back.
      if (order.status === 'withdrawn' && order.requested_by && String(order.requested_by) === String(userId)) {
        return res.json({ change_order: order });
      }
      return res.status(400).json({ error: `Change order is already ${order.status}` });
    }
    if (String(order.requested_by) !== String(userId)) {
      return res.status(403).json({ error: 'Only the requester can withdraw' });
    }

    const nowIso = new Date().toISOString();
    const { data: updated, error: updateErr } = await supabaseAdmin
      .from('GigChangeOrder')
      .update({ status: 'withdrawn', updated_at: nowIso })
      .eq('id', orderId)
      // Only a still-pending order: an approval or rejection made meanwhile stands.
      .eq('status', 'pending')
      .select()
      .maybeSingle();

    if (updateErr) {
      return res.status(500).json({ error: 'Failed to withdraw change order' });
    }
    if (!updated) {
      return answeredChangeOrder(res, orderId, 'withdrawn', 'requested_by', userId);
    }
    emitGigUpdate(req, gigId, 'status-change');
    res.json({ change_order: updated });
  } catch (err) {
    logger.error('Withdraw change order error', { error: err.message });
    res.status(500).json({ error: 'Failed to withdraw change order' });
  }
});

// ================================
// GIG TIMELINE
// ================================

/**
 * GET /api/gigs/:gigId/timeline
 * Returns computed timeline steps with timestamps for a gig. Once a worker is assigned,
 * anyone but the owner, their managers and the worker gets the day of each step, not the time.
 */
router.get('/:gigId/timeline', optionalAuth, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { gigId } = req.params;
    const viewerId = req.user?.id || null;
    const { data: gig, error, isParticipant = false } = await gigForViewer(gigId,
      'id, status, created_at, accepted_at, started_at, worker_completed_at, owner_confirmed_at, cancelled_at, cancellation_reason, cancelled_by, accepted_by, user_id',
      viewerId);

    if (error || !gig) return res.status(404).json({ error: 'Gig not found' });

    if (gig.accepted_by && !isParticipant) {
      for (const key of ['accepted_at', 'started_at', 'worker_completed_at', 'owner_confirmed_at', 'cancelled_at']) {
        if (gig[key]) gig[key] = taskDay(gig[key]);
      }
    }

    // Check if review exists
    const { count: reviewCount } = await supabaseAdmin
      .from('Review')
      .select('id', { count: 'exact', head: true })
      .eq('gig_id', gigId);

    const hasReview = (reviewCount || 0) > 0;

    const status = gig.status;
    const isCancelled = status === 'cancelled';

    const steps = [
      { key: 'posted', label: 'Posted', completed: true, timestamp: gig.created_at },
      {
        key: 'bidding',
        label: 'Bidding',
        completed: status !== 'open',
        current: status === 'open',
        timestamp: null,
      },
      {
        key: 'selected',
        label: 'Bid Selected',
        completed:
          ['assigned', 'in_progress', 'completed'].includes(status) ||
          (isCancelled && !!gig.accepted_by),
        current: status === 'assigned',
        timestamp: gig.accepted_at,
      },
      {
        key: 'in_progress',
        label: 'In Progress',
        completed: ['in_progress', 'completed'].includes(status),
        current: status === 'in_progress',
        timestamp: gig.started_at,
      },
      {
        key: 'delivered',
        label: 'Delivered',
        completed: !!gig.worker_completed_at,
        current: status === 'completed' && !!gig.worker_completed_at && !gig.owner_confirmed_at,
        timestamp: gig.worker_completed_at,
      },
      {
        key: 'confirmed',
        label: 'Confirmed',
        completed: !!gig.owner_confirmed_at,
        current: false,
        timestamp: gig.owner_confirmed_at,
      },
      {
        key: 'reviewed',
        label: 'Reviewed',
        completed: hasReview,
        current: !!gig.owner_confirmed_at && !hasReview,
        timestamp: null,
      },
    ];

    res.json({
      gig_id: gigId,
      status,
      is_cancelled: isCancelled,
      // Why is for the two people of the task alone, and a private reason for nobody.
      cancellation_reason: isParticipant ? await require('../services/blockedTasks').reasonFor({ ...gig, cancellation_reason: gigStop.shownReason(gig.cancellation_reason) }, viewerId) : null,
      steps,
    });
  } catch (err) {
    logger.error('Timeline error', { error: err.message });
    res.status(500).json({ error: 'Failed to get timeline' });
  }
});

// ================================
// STRUCTURED Q&A
// ================================

/**
 * GET /api/gigs/:gigId/questions
 * List all questions for a gig (public).
 * Pinned first, then by upvote_count desc, then newest.
 */
router.get('/:gigId/questions', optionalAuth, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { gigId } = req.params;
    const { data: gig, error: gigErr } = await gigForViewer(gigId, `
        id,
        user_id,
        accepted_by,
        owner:user_id (
          id,
          username,
          name,
          first_name,
          last_name,
          account_type
        )
      `, req.user?.id);
    if (gigErr && gigErr.code !== '22P02') return res.status(503).json({ error: 'Questions are temporarily unavailable. Please retry.' });
    if (!gig) return res.status(404).json({ error: 'Gig not found' });

    const { data: questions, error } = await supabaseAdmin
      .from('GigQuestion')
      .select(
        `
        id, gig_id, question, answer, question_attachments, answer_attachments, answered_at, is_pinned, upvote_count, status, created_at, updated_at,
        asker:asked_by ( id, username, first_name, last_name, name, profile_picture_url ),
        answerer:answered_by ( id, username, name )
      `
      )
      .eq('gig_id', gigId)
      .order('is_pinned', { ascending: false })
      .order('upvote_count', { ascending: false })
      .order('created_at', { ascending: true });

    if (error) {
      logger.error('Error fetching questions', { error: error.message, gigId });
      return res.status(500).json({ error: 'Failed to fetch questions' });
    }

    const owner = gig?.owner || null;
    const ownerIsBusiness = owner?.account_type === 'business';
    const ownerDisplayName =
      owner?.name ||
      [owner?.first_name, owner?.last_name].filter(Boolean).join(' ') ||
      owner?.username ||
      'Business';
    await hydrateTaskPeople(questions, ownerIsBusiness ? ['asker'] : ['asker', 'answerer']);

    const normalized = (questions || []).map((q) => ({
      ...serializeGigQuestionForViewer(q, { business: ownerIsBusiness ? owner : null }),
      question_attachments: q.question_attachments || [],
      answer_attachments: q.answer_attachments || [],
      answerer_display_name: ownerIsBusiness && q.answer ? ownerDisplayName : null,
      answerer_display_id: ownerIsBusiness && q.answer ? owner?.id : null,
      answerer_display_username: ownerIsBusiness && q.answer ? owner?.username || null : null,
    }));

    res.json({ questions: normalized });
  } catch (err) {
    logger.error('Questions fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch questions' });
  }
});

/**
 * POST /api/gigs/:gigId/questions
 * Ask a question on a gig.
 * Body: { question: string }
 */
router.post('/:gigId/questions', verifyToken, samePress, forgetPresses, async (req, res) => {
  try {
    const { gigId } = req.params;
    const userId = req.user.id;
    const parsed = questionSchema.validate(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error.details[0].message });
    const { question } = parsed.value;
    const normalizedAttachments = parsed.value.attachments || [];

    const { data: gig, error: gigErr } = await releasedGig(gigId, 'id, user_id, title, status');

    if (gigErr) return res.status(503).json({ error: 'Questions are temporarily unavailable. Please retry.' });
    if (!gig) return res.status(404).json({ error: 'Gig not found' });
    if (!['open', 'assigned', 'in_progress'].includes(gig.status)) {
      return res.status(409).json({ error: 'This task is closed to new questions' });
    }
    if (await blockService.isBlocked(gig.user_id, userId)) {
      return res.status(403).json({ error: 'Cannot ask questions on this task' });
    }
    // The poster hears nothing of it.
    const young = await gigEligibility.minorRefusal(userId);
    if (young) return res.status(young.status).json(young.body);

    const asked = `
      id, gig_id, question, answer, question_attachments, answer_attachments, answered_at, is_pinned, upvote_count, status, created_at, updated_at,
      asker:asked_by ( id, username, first_name, last_name, name, profile_picture_url )
    `;
    // Sent twice, it is one question, also when it was answered in between.
    const { data: q, error: insertErr, repeated = false } = await addOnce(['gig-question', gigId, userId, question, normalizedAttachments], {
      read: (ids) => supabaseAdmin.from('GigQuestion').select(asked).in('id', ids),
      add: async (id) => {
        // Friendly preflight; the database also serializes admission with task changes.
        // Rate limit: max 5 questions per user per gig
        const { count, error: countErr } = await supabaseAdmin
          .from('GigQuestion')
          .select('id', { count: 'exact', head: true })
          .eq('gig_id', gigId)
          .eq('asked_by', userId);
        if (countErr) return { data: null, error: countErr };
        if ((count || 0) >= 5) return { data: null, error: { message: 'GIG_QUESTION_LIMIT' } };
        return supabaseAdmin
          .from('GigQuestion')
          .insert({
            id,
            gig_id: gigId,
            asked_by: userId,
            question: question.trim(),
            question_attachments: normalizedAttachments,
          })
          .select(asked)
          .single();
      },
    });

    if (insertErr) {
      const admission = {
        GIG_QUESTION_CLOSED: [409, 'This task is closed to new questions'],
        GIG_QUESTION_BLOCKED: [403, 'Cannot ask questions on this task'],
        GIG_QUESTION_LIMIT: [429, 'You can ask up to 5 questions per gig'],
      }[insertErr.message];
      if (admission) return res.status(admission[0]).json({ error: admission[1] });
      logger.error('Error creating question', { error: insertErr.message });
      return res.status(500).json({ error: 'Failed to post question' });
    }

    // Notify gig poster, naming the asker as the question does
    await hydrateTaskPeople([q], ['asker']);
    if (!repeated && String(gig.user_id) !== String(userId)) {
      const askerName = await namingFor(gig.user_id, userId, () => serializeTaskPerson(q.asker)?.displayName || 'Someone');

      tellPoster(gig, {
        type: 'gig_question',
        title: `New question on "${gig.title || 'your gig'}"`,
        body: `${askerName} asked: "${question.trim().slice(0, 80)}${question.length > 80 ? '…' : ''}"`,
        icon: '❓',
        link: `/gigs/${gigId}`,
        metadata: { gig_id: gigId, question_id: q?.id },
      }, { actorId: userId });
    }

    emitGigUpdate(req, gigId, 'qa-update');
    res.status(201).json({ question: serializeGigQuestionForViewer(q) });
  } catch (err) {
    logger.error('Question create error', { error: err.message });
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') {
      return res.status(503).json({ error: 'Questions are temporarily unavailable. Please retry.' });
    }
    res.status(500).json({ error: 'Failed to post question' });
  }
});

/**
 * POST /api/gigs/:gigId/questions/:questionId/answer
 * Answer a question (poster only).
 * Body: { answer: string }
 */
router.post('/:gigId/questions/:questionId/answer', verifyToken, samePress, async (req, res) => {
  try {
    const { gigId, questionId } = req.params;
    const userId = req.user.id;
    const parsed = answerSchema.validate(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error.details[0].message });
    const { answer } = parsed.value;
    const normalizedAttachments = parsed.value.attachments || [];

    // Verify poster
    const { data: gig, error: gigFetchErr } = await releasedGig(gigId,
      'id, user_id, title, owner:user_id(id, username, name, first_name, last_name, account_type)');

    if (gigFetchErr) {
      return res.status(500).json({ error: 'Failed to fetch gig' });
    }
    if (!gig) return res.status(404).json({ error: 'Gig not found' });
    const ownerAccess = await getGigOwnerAccess(gig.user_id, userId, 'gigs.manage');
    if (!ownerAccess.allowed) {
      return res.status(403).json({ error: 'Only the gig poster can answer questions' });
    }
    const { data: question, error: questionError } = await supabaseAdmin.from('GigQuestion')
      .select('id, asked_by').eq('id', questionId).eq('gig_id', gigId).maybeSingle();
    if (questionError) return res.status(503).json({ error: 'Questions are temporarily unavailable. Please retry.' });
    if (!question) return res.status(404).json({ error: 'Question not found' });
    if (await blockService.isBlocked(gig.user_id, question.asked_by)) {
      return res.status(403).json({ error: 'Cannot answer this question' });
    }

    const nowIso = new Date().toISOString();
    const { data: updated, error } = await supabaseAdmin
      .from('GigQuestion')
      .update({
        answer: answer.trim(),
        answered_by: userId,
        answer_attachments: normalizedAttachments,
        answered_at: nowIso,
        status: 'answered',
        updated_at: nowIso,
      })
      .eq('id', questionId)
      .eq('gig_id', gigId)
      .select(
        `
        id, gig_id, question, answer, question_attachments, answer_attachments, answered_at, is_pinned, upvote_count, status, created_at, updated_at,
        asker:asked_by ( id, username, name ),
        answerer:answered_by ( id, username, name )
      `
      )
      .maybeSingle();

    if (error) {
      logger.error('Error answering question', { error: error.message });
      return res.status(500).json({ error: 'Failed to answer question' });
    }
    if (!updated) return res.status(404).json({ error: 'Question not found' });

    // Notify the asker
    if (updated?.asker && String(updated.asker.id) !== String(userId)) {
      createNotification({
        userId: updated.asker.id,
        type: 'gig_question_answered',
        title: `Your question was answered`,
        body: `The poster answered your question on "${gig.title || 'a gig'}": "${answer.trim().slice(0, 80)}${answer.length > 80 ? '…' : ''}"`,
        icon: '✅',
        link: `/gigs/${gigId}`,
        metadata: { gig_id: gigId, question_id: questionId },
        // The same answer sent twice is told once; a changed one is told again.
        idempotencyKey: `gig-question-answered:${questionId}:${idFrom(answer, normalizedAttachments)}`,
      });
    }

    const owner = gig.owner || null;
    const ownerIsBusiness = owner?.account_type === 'business';
    const ownerDisplayName =
      owner?.name ||
      [owner?.first_name, owner?.last_name].filter(Boolean).join(' ') ||
      owner?.username ||
      'Business';
    await hydrateTaskPeople([updated], ownerIsBusiness ? ['asker'] : ['asker', 'answerer']);

    emitGigUpdate(req, gigId, 'qa-update');
    res.json({
      question: {
        ...serializeGigQuestionForViewer(updated, { business: ownerIsBusiness ? owner : null }),
        answerer_display_name: ownerIsBusiness ? ownerDisplayName : null,
        answerer_display_id: ownerIsBusiness ? owner?.id : null,
        answerer_display_username: ownerIsBusiness ? owner?.username || null : null,
      },
    });
  } catch (err) {
    logger.error('Answer question error', { error: err.message });
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') {
      return res.status(503).json({ error: 'Questions are temporarily unavailable. Please retry.' });
    }
    res.status(500).json({ error: 'Failed to answer question' });
  }
});

/**
 * POST /api/gigs/:gigId/questions/:questionId/pin
 * Toggle pin on a question (poster only).
 */
router.post('/:gigId/questions/:questionId/pin', verifyToken, async (req, res) => {
  try {
    const { gigId, questionId } = req.params;
    const userId = req.user.id;

    const { data: gig, error: gigFetchErr } = await releasedGig(gigId, 'id, user_id');

    if (gigFetchErr) {
      return res.status(500).json({ error: 'Failed to fetch gig' });
    }
    if (!gig) return res.status(404).json({ error: 'Gig not found' });
    const ownerAccess = await getGigOwnerAccess(gig.user_id, userId, 'gigs.manage');
    if (!ownerAccess.allowed) {
      return res.status(403).json({ error: 'Only the gig poster can pin questions' });
    }

    // Get current pin state
    const { data: q } = await supabaseAdmin
      .from('GigQuestion')
      .select('id, is_pinned')
      .eq('id', questionId)
      .eq('gig_id', gigId)
      .single();

    if (!q) return res.status(404).json({ error: 'Question not found' });

    const { data: updated, error } = await supabaseAdmin
      .from('GigQuestion')
      .update({ is_pinned: !q.is_pinned, updated_at: new Date().toISOString() })
      .eq('id', questionId)
      .select()
      .single();

    if (error) {
      return res.status(500).json({ error: 'Failed to toggle pin' });
    }

    emitGigUpdate(req, gigId, 'qa-update');
    res.json({ question: updated });
  } catch (err) {
    logger.error('Pin question error', { error: err.message });
    res.status(500).json({ error: 'Failed to toggle pin' });
  }
});

/**
 * POST /api/gigs/:gigId/questions/:questionId/upvote
 * Toggle upvote on a question.
 */
router.post('/:gigId/questions/:questionId/upvote', verifyToken, async (req, res) => {
  try {
    const { gigId, questionId } = req.params;
    const userId = req.user.id;

    const { data: gig, error: gigErr } = await releasedGig(gigId, 'id');
    if (gigErr) return res.status(503).json({ error: 'Questions are temporarily unavailable. Please retry.' });
    if (!gig) return res.status(404).json({ error: 'Gig not found' });

    const { data: result, error } = await supabaseAdmin.rpc('toggle_gig_question_upvote', {
      p_gig_id: gigId,
      p_question_id: questionId,
      p_user_id: userId,
    });

    if (error || !result) {
      logger.error('Upvote transaction error', { error: error?.message, gigId, questionId });
      return res.status(500).json({ error: 'Failed to toggle upvote' });
    }
    if (result.error === 'QUESTION_NOT_FOUND') {
      return res.status(404).json({ error: 'Question not found' });
    }
    return res.json({ upvoted: result.upvoted });
  } catch (err) {
    logger.error('Upvote toggle error', { error: err.message });
    res.status(500).json({ error: 'Failed to toggle upvote' });
  }
});

/**
 * DELETE /api/gigs/:gigId/questions/:questionId
 * Delete own question (or poster can delete any).
 */
router.delete('/:gigId/questions/:questionId', verifyToken, forgetPresses, async (req, res) => {
  try {
    const { gigId, questionId } = req.params;
    const userId = req.user.id;

    const { data: q } = await supabaseAdmin
      .from('GigQuestion')
      .select('id, asked_by')
      .eq('id', questionId)
      .eq('gig_id', gigId)
      .single();

    if (!q) return res.status(404).json({ error: 'Question not found' });

    // Check: own question or gig poster
    const { data: gig, error: gigFetchErr } = await supabaseAdmin
      .from('Gig')
      .select('user_id')
      .eq('id', gigId)
      .single();

    if (gigFetchErr) {
      return res.status(500).json({ error: 'Failed to fetch gig' });
    }
    const isAsker = String(q.asked_by) === String(userId);
    const ownerAccess = gig
      ? await getGigOwnerAccess(gig.user_id, userId, 'gigs.manage')
      : { allowed: false };
    const isPoster = Boolean(ownerAccess.allowed);

    if (!isAsker && !isPoster) {
      return res.status(403).json({ error: 'Only the question author or gig poster can delete' });
    }

    const { error: deleteError } = await supabaseAdmin.from('GigQuestion').delete().eq('id', questionId);
    if (deleteError) {
      return res.status(500).json({ error: 'Failed to delete question' });
    }

    emitGigUpdate(req, gigId, 'qa-update');
    res.json({ deleted: true });
  } catch (err) {
    logger.error('Delete question error', { error: err.message });
    res.status(500).json({ error: 'Failed to delete question' });
  }
});

// ================================
// NO-SHOW HANDLING
// ================================

// The report command must enforce the same waiting rules as its read-only preview.
// When the two agreed that work starts, for both sides and for "Please start": services/gigAgreedStart.js.
const { agreedStartOf } = require('../services/gigAgreedStart');
/** What a report does, for the window before it, in the reader's own words. */
function noShowConsequences(gig, { isPoster, agreed }) {
  const cents = Math.round((parseFloat(gig.price) || 0) * 100);
  const held = Boolean(gig.payment_id) && cents > 0;
  const over = `The task is called off${held ? `, and the hold on ${isPoster ? 'your' : 'their'} card is released` : ''}.`;
  if (!agreed) return [over, 'No time was agreed, so nobody pays a fee and it counts against nobody.'];
  const fee = Math.round(cents * 0.25);
  if (isPoster || !held || fee < 50) return [over, 'It counts as a no-show: their reliability score goes down.'];
  return [`The task is called off. A no-show fee of $${(fee / 100).toFixed(2)} is charged from the hold on their card, and the rest is released.`, 'It counts as a no-show: their reliability score goes down.'];
}
function noShowEligibility(gig, { isPoster, isWorker }, now = Date.now()) {
  if (!isPoster && !isWorker) {
    return { can_report: false, reason: 'Not involved' };
  }

  // Only for assigned or in_progress gigs
  if (!['assigned', 'in_progress'].includes(gig.status)) {
    return { can_report: false, reason: `Status is ${gig.status}` };
  }

  // A refused report is shown to the person who tried it, so each reason says
  // plainly why a no-show can't be reported yet.
  if (gig.started_at) {
    return {
      can_report: false,
      reason: isPoster
        ? "The worker has already started, so this can't be reported as a no-show."
        : "You've already started this task, so it can't be reported as a no-show.",
    };
  }
  if (!gig.user_id || !gig.accepted_by || String(gig.user_id) === String(gig.accepted_by)) {
    return { can_report: false, reason: "This task can't be reported as a no-show." };
  }

  // Check if enough time has passed to suspect a no-show
  const NO_SHOW_BUFFER_MS = 30 * 60 * 1000; // 30 min buffer after expected start

  // Determine expected start time
  let expectedStart = null;
  if (gig.scheduled_start) {
    const scheduled = new Date(gig.scheduled_start).getTime();
    expectedStart = Number.isFinite(scheduled) ? scheduled : null;
  } else if (gig.accepted_at) {
    // If no scheduled start, assume they should start within 2 hours of acceptance
    const accepted = new Date(gig.accepted_at).getTime();
    expectedStart = Number.isFinite(accepted) ? accepted + 2 * 60 * 60 * 1000 : null;
  }

  // For poster: can report worker no-show after expected start + buffer
  if (isPoster && gig.status === 'assigned' && expectedStart) {
    const canReportAfter = expectedStart + NO_SHOW_BUFFER_MS;
    return {
      can_report: now > canReportAfter,
      expected_start: expectedStart ? new Date(expectedStart).toISOString() : null,
      can_report_after: new Date(canReportAfter).toISOString(),
      minutes_overdue: now > canReportAfter ? Math.floor((now - canReportAfter) / 60000) : 0,
      reason:
        now > canReportAfter
          ? 'Worker has not started after expected time'
          : gig.scheduled_start ? 'You can report a no-show 30 minutes after the agreed start time.' : 'You can report this 2½ hours after you picked them.',
    };
  }

  // For worker: can report poster no-show if poster becomes unresponsive
  // (e.g., after gig is assigned for 24+ hours with no communication). A
  // scheduled task also needs its agreed start plus the same buffer to pass.
  if (isWorker && gig.status === 'assigned') {
    const acceptedAt = gig.accepted_at ? new Date(gig.accepted_at).getTime() : now;
    if (!Number.isFinite(acceptedAt)) return { can_report: false, reason: "This task can't be reported as a no-show." };
    const hoursOverdue = (now - acceptedAt) / (60 * 60 * 1000);
    let scheduledStart = null;
    if (gig.scheduled_start) {
      scheduledStart = new Date(gig.scheduled_start).getTime();
      if (!Number.isFinite(scheduledStart)) return { can_report: false, reason: "This task can't be reported as a no-show." };
    }
    const canReportAfter = scheduledStart === null ? null : scheduledStart + NO_SHOW_BUFFER_MS;
    const canReport = hoursOverdue > 24 && (canReportAfter === null || now > canReportAfter);
    return {
      can_report: canReport,
      hours_since_accept: Math.floor(hoursOverdue),
      ...(canReportAfter === null ? {} : {
        expected_start: new Date(scheduledStart).toISOString(),
        can_report_after: new Date(canReportAfter).toISOString(),
      }),
      // Too early: name the rule that is still waiting (the later of the two).
      reason: canReport
        ? 'Poster unresponsive for 24+ hours'
        : canReportAfter !== null && canReportAfter >= acceptedAt + 24 * 60 * 60 * 1000
          ? 'You can report the poster as a no-show 30 minutes after the agreed start time.'
          : 'You can report the poster as a no-show 24 hours after the task was assigned to you.',
    };
  }

  return { can_report: false, reason: "This task can't be reported as a no-show right now." };
}

// A no-show cancel refused by a database guard that holds the task for another
// in-flight operation: each guard gets its own plain reason.
const NO_SHOW_REFUSALS = {
  feeReserved: { code: 'NO_SHOW_REPORT_ACTIVE', error: 'A no-show report for this task is already being processed. Refresh the task to see its status.' },
  stopActive: { code: 'STOP_ACTIVE', error: 'A cancellation for this task is already in progress. Refresh the task to see its status.' },
  holdExpiring: { code: 'PAYMENT_HOLD_EXPIRING', error: 'This task\'s payment hold expired and is being released. Refresh the task to see its status.' },
  completionPending: { code: 'COMPLETION_PENDING', error: 'This task\'s completion is being confirmed. Refresh the task to see its status.' },
  changed: { code: 'NO_SHOW_NOT_ELIGIBLE', error: 'The task changed. Reopen it and check its status.' },
};
function noShowCancelRefusal(error) {
  if (error?.code !== '23514') return null;
  const message = String(error.message || '');
  if (message.includes('reserved no-show fee')) return NO_SHOW_REFUSALS.feeReserved;
  if (message.includes('saved stop request')) return NO_SHOW_REFUSALS.stopActive;
  if (message.includes('Authorization expiry')) return NO_SHOW_REFUSALS.holdExpiring;
  if (message.includes('completion')) return NO_SHOW_REFUSALS.completionPending;
  return NO_SHOW_REFUSALS.changed;
}

/**
 * POST /api/gigs/:gigId/report-no-show
 * Report a no-show by the other party.
 * Body: { description?, evidence_urls? }
 *
 * Poster reports worker no-show → cancels gig, penalizes worker
 * Worker reports poster no-show → cancels gig, penalizes poster
 */
router.post('/:gigId/report-no-show', verifyToken, async (req, res) => {
  try {
    const { gigId } = req.params;
    const userId = req.user.id;
    const { description, evidence_urls } = req.body;

    const { data: gig, error: gigErr } = await supabaseAdmin
      .from('Gig')
      .select('*')
      .eq('id', gigId)
      .single();

    if (gigErr || !gig) return res.status(404).json({ error: 'Gig not found' });

    const { isPoster, isWorker, shownAs } = await sideOf(gig, userId);

    if (!isPoster && !isWorker) {
      return res
        .status(403)
        .json({ error: 'Only the poster or assigned worker can report a no-show' });
    }

    // The worker's own poster no-show report that already cancelled this task
    // converges on its recorded fee outcome; it never charges again.
    const resumingPosterNoShow = !isPoster && gig.status === 'cancelled'
      && gig.cancellation_reason === 'no_show_poster' && String(gig.cancelled_by) === String(userId);

    // Must be in assigned or in_progress state
    if (!resumingPosterNoShow && !['assigned', 'in_progress'].includes(gig.status)) {
      const state = { open: 'still open', completed: 'already completed', cancelled: 'already cancelled' }[gig.status]
        || 'no longer active';
      return res
        .status(400)
        .json({ error: `This task is ${state}, so it can't be reported as a no-show.` });
    }

    const agreedStart = await agreedStartOf(gig);
    const eligibility = resumingPosterNoShow ? { can_report: true } : noShowEligibility({ ...gig, scheduled_start: agreedStart }, { isPoster, isWorker });
    if (!eligibility.can_report) {
      return res.status(409).json({ code: 'NO_SHOW_NOT_ELIGIBLE', error: eligibility.reason });
    }

    const incidentType = isPoster ? 'no_show_worker' : 'no_show_poster';
    const reportedAgainst = isPoster ? gig.accepted_by : gig.user_id;
    const nowIso = new Date().toISOString();

    const gigPrice = parseFloat(gig.price) || 0;
    const policyKey = gig.cancellation_policy || 'standard';
    // A worker no-show costs the worker reliability only, and the poster's
    // hold is released in full below. A poster no-show charges the 25% fee
    // from the poster's existing hold; the rest of the hold is released.
    // Without an agreed time there is no fee and no mark, for either side.
    const agreed = Boolean(agreedStart);
    const noShowFee = isPoster || !agreed ? 0 : Math.round(gigPrice * 0.25 * 100) / 100;
    const noShowFeeCents = Math.round(noShowFee * 100);
    const reportActive = () => res.status(409).json(NO_SHOW_REFUSALS.feeReserved);

    // The worker's report holds the task while its fee is captured; the poster's
    // report cannot cancel it in that window (the database fence also refuses it).
    if (isPoster && gig.payment_id) {
      const { data: heldPayment, error: heldErr } = await supabaseAdmin.from('Payment')
        .select('payment_status, metadata').eq('id', gig.payment_id).maybeSingle();
      if (heldErr) return res.status(503).json({ error: 'The no-show report could not be checked. Please retry.' });
      if (heldPayment?.payment_status === 'capture_pending' || heldPayment?.metadata?.gig_fee?.state === 'pending') return reportActive();
    }

    // Poster no-show with a payment: the database admits the report, writes its
    // incident once and reserves the fee capture before any other effect. A
    // retry resumes the same reservation. Without a capturable hold, or with a
    // fee below the provider's 50-cent minimum, nothing is charged.
    let feeReservation = null;
    if (!isPoster && !resumingPosterNoShow && gig.payment_id && noShowFeeCents > 0) {
      try {
        feeReservation = await gigStop.reserveNoShowFee({ gigId, actorId: userId, feeCents: noShowFeeCents,
          description, evidenceUrls: evidence_urls });
      } catch (reserveErr) {
        return res.status(reserveErr.statusCode || 503).json({ code: reserveErr.code, error: reserveErr.message });
      }
    }
    const feeFromHold = Boolean(feeReservation && !feeReservation.noHold && !feeReservation.belowMinimum);
    const feeBelowMinimum = !isPoster && noShowFeeCents > 0 && noShowFeeCents < 50;

    // 1) Create the incident record (the worker's report reuses its own). An
    // incident that no fee reservation wrote is written only after this
    // request's cancel succeeds, so a refused report, or the loser of two
    // reports at once, leaves no incident behind.
    const insertIncident = async () => {
      const { data: inserted, error: incidentErr } = await supabaseAdmin
        .from('GigIncident')
        .insert({
          gig_id: gigId,
          reported_by: userId,
          reported_against: reportedAgainst,
          type: incidentType,
          description: description || null,
          evidence_urls: evidence_urls || [],
          status: 'open',
        })
        .select()
        .single();
      if (incidentErr) logger.error('Failed to create no-show incident', { error: incidentErr.message });
      return incidentErr ? null : inserted;
    };
    let incident = feeReservation?.incident || null;
    if (!incident && !isPoster) {
      const { data: existing, error: existingErr } = await supabaseAdmin.from('GigIncident').select('*')
        .eq('gig_id', gigId).eq('reported_by', userId).eq('type', incidentType)
        .order('created_at', { ascending: true }).limit(1).maybeSingle();
      if (existingErr) return res.status(503).json({ error: 'The no-show report could not be checked. Please retry.' });
      incident = existing;
      if (!incident && (feeReservation || resumingPosterNoShow)) {
        incident = await insertIncident();
        if (!incident) return res.status(500).json({ error: 'Failed to report no-show' });
      }
    }

    // 2) Cancel the gig with zone 3 (no-show)
    let updatedGig = resumingPosterNoShow ? gig : null;
    let feeCharge = null;
    let cancelledHere = false;
    if (!isPoster && feeFromHold) {
      // Capture only the fee from the hold, then record it and cancel the task
      // in one transaction. An unknown outcome keeps the same reservation.
      let charged;
      try {
        charged = await gigStop.chargeNoShowFee({ payment: feeReservation.payment, actorId: userId });
      } catch (chargeErr) {
        return res.status(chargeErr.statusCode || 503).json({ code: chargeErr.code, error: chargeErr.message });
      }
      if (charged.review) {
        // Unreachable while the database fence holds the task: the provider
        // outcome is recorded, and support reviews the changed task.
        return res.status(409).json({ code: 'NO_SHOW_REVIEW', feeCharge: charged.outcome,
          error: 'The no-show fee outcome is recorded, but the task changed at the same time. Support will review it.' });
      }
      updatedGig = charged.gig || null;
      feeCharge = charged.outcome;
      if (!updatedGig) {
        const { data: current } = await supabaseAdmin.from('Gig').select('*').eq('id', gigId).maybeSingle();
        updatedGig = current || gig;
      }
    } else if (resumingPosterNoShow) {
      if (gig.payment_id) {
        const { data: payment, error: paymentErr } = await supabaseAdmin.from('Payment').select('*')
          .eq('id', gig.payment_id).maybeSingle();
        if (paymentErr) return res.status(503).json({ error: 'The no-show report could not be checked. Please retry.' });
        feeCharge = gigStop.noShowFeeOutcome(payment)
          || (payment && noShowFeeCents > 0
            ? { status: 'not_charged', reason: feeBelowMinimum ? 'FEE_BELOW_MINIMUM' : 'HOLD_UNAVAILABLE', feeCents: 0 } : null);
      }
    } else {
      // Only the unstarted assignment that was checked above may be cancelled;
      // a concurrent Start Work keeps the task and its payment hold. A poster
      // no-show without a capturable hold records no fee: nothing is charged.
      const { data: cancelled, error: cancelErr } = await supabaseAdmin
        .from('Gig')
        .update({
          status: 'cancelled',
          cancelled_at: nowIso,
          cancelled_by: userId,
          cancellation_reason: incidentType,
          cancellation_zone: 3,
          cancellation_fee: 0,
          updated_at: nowIso,
        })
        .eq('id', gigId)
        .eq('status', gig.status)
        .select()
        .maybeSingle();

      if (cancelErr) {
        // A database guard holds this task for another in-flight operation.
        const refusal = noShowCancelRefusal(cancelErr);
        if (refusal) return res.status(409).json(refusal);
        return res.status(500).json({ error: 'Failed to cancel gig' });
      }
      if (!cancelled) {
        return res.status(409).json({ code: 'NO_SHOW_NOT_ELIGIBLE', error: 'The task changed. Reopen it and check its status.' });
      }
      updatedGig = cancelled;
      cancelledHere = true;
      if (!incident) incident = await insertIncident();
      if (!isPoster && (feeReservation?.noHold || feeReservation?.belowMinimum)) {
        const reason = feeReservation.belowMinimum ? 'FEE_BELOW_MINIMUM' : 'HOLD_UNAVAILABLE';
        feeCharge = { status: 'not_charged', reason, feeCents: 0 };
        logger.warn('Poster-fault fee not charged', { kind: 'poster_no_show', gigId, paymentId: gig.payment_id, reason });
      }
    }
    const chargedFeeCents = feeCharge?.status === 'charged' ? feeCharge.feeCents : 0;

    // Worker no-show, or a poster no-show whose fee is below the provider's
    // 50-cent minimum: release the poster's authorization hold in full.
    let holdRelease = 'none';
    const releaseHold = isPoster || !agreed || (feeCharge?.status === 'not_charged' && feeCharge.reason === 'FEE_BELOW_MINIMUM');
    if (releaseHold && gig.payment_id) {
      try {
        await stripeService.cancelAuthorization(gig.payment_id);
        holdRelease = 'released';
      } catch (releaseErr) {
        // The task stays cancelled; an unreleased hold still expires at the provider.
        holdRelease = 'pending';
        logger.error('No-show hold release failed', { gigId, paymentId: gig.payment_id, error: releaseErr.message });
      }
    }

    // 3) Update reliability metrics for the no-show party once: only the request
    // that cancelled the task applies it. A fee charged or recorded from the hold
    // applies the same rule inside its recording transaction.
    // Increment no_show_count and recalculate reliability_score
    const { data: currentUser } = cancelledHere && agreed ? await supabaseAdmin
      .from('User')
      .select('no_show_count, late_cancel_count, gigs_completed, reliability_score')
      .eq('id', reportedAgainst)
      .single() : { data: null };

    if (currentUser) {
      const newNoShowCount = (currentUser.no_show_count || 0) + 1;
      const totalGigs =
        (currentUser.gigs_completed || 0) + newNoShowCount + (currentUser.late_cancel_count || 0);
      // Score: starts at 100, each no-show costs 15 points, each late cancel costs 5 points
      const newScore = Math.max(
        0,
        100 - newNoShowCount * 15 - (currentUser.late_cancel_count || 0) * 5
      );

      await supabaseAdmin
        .from('User')
        .update({
          no_show_count: newNoShowCount,
          reliability_score: newScore,
        })
        .eq('id', reportedAgainst);
    }

    // 4) Notify the no-show party. The worker's report shares one notice per
    // task with its recovery paths, so a retry or a recorded webhook never repeats it.
    if (!agreed) {
      const reporterName = await loadTaskPersonName(shownAs, 'The other party', reportedAgainst);
      createNotification({
        userId: reportedAgainst, type: 'gig_cancelled', icon: 'ℹ️', link: `/gigs/${gigId}`, title: `“${gig.title || 'Your task'}” was called off`,
        body: `${reporterName} says that ${isPoster ? 'nobody came' : 'they couldn’t reach you'}. No time was agreed, so nobody pays a fee and it doesn’t count against you.${!isPoster && gig.payment_id ? ' The hold on your card is released.' : ''}`,
        metadata: { gig_id: gigId, incident_id: incident?.id, fee: 0 }, idempotencyKey: `gig-no-show:${gigId}:${reportedAgainst}`,
      });
    } else if (isPoster) {
      const reporterName = await loadTaskPersonName(shownAs, 'The other party', reportedAgainst);
      createNotification({
        userId: reportedAgainst,
        type: 'no_show_reported',
        title: `No-show reported for "${gig.title || 'a gig'}"`,
        body: `${reporterName} reported you as a no-show. This affects your reliability score.`,
        icon: '⚠️',
        link: `/gigs/${gigId}`,
        metadata: { gig_id: gigId, incident_id: incident?.id, fee: 0 },
      });
    } else {
      gigStop.notifyPosterNoShow({ gigId, posterId: reportedAgainst, workerId: userId, gigTitle: gig.title, feeCharge,
        incidentId: incident?.id })
        .catch(notifyErr => logger.warn('No-show notice failed', { gigId, error: notifyErr.message }));
    }

    liveCards.followTask(gigId, 'status-change');
    logger.info('No-show reported', {
      gigId,
      reportedBy: userId,
      reportedAgainst,
      type: incidentType,
    });
    res.json({
      incident,
      gig: await savedGigReply(updatedGig, true, userId),
      fee: chargedFeeCents / 100,
      holdRelease,
      ...(!isPoster ? { feeCharge } : {}),
      message: 'No-show reported successfully. The gig has been cancelled.',
    });
  } catch (err) {
    logger.error('Report no-show error', { error: err.message });
    res.status(500).json({ error: 'Failed to report no-show' });
  }
});

/**
 * GET /api/gigs/:gigId/no-show-check
 * Check if a no-show should be prompted. Returns timing info.
 * Called by the frontend when viewing an assigned gig to determine
 * if the "Report No-Show" button should be visible.
 */
router.get('/:gigId/no-show-check', verifyToken, async (req, res) => {
  try {
    const { gigId } = req.params;
    const userId = req.user.id;

    const { data: gig, error } = await supabaseAdmin
      .from('Gig')
      .select(
        'id, status, accepted_by, user_id, accepted_at, started_at, scheduled_start, time_window_start, time_window_end, deadline, price, payment_id'
      )
      .eq('id', gigId)
      .single();

    if (error || !gig) return res.status(404).json({ error: 'Gig not found' });

    const agreedStart = await agreedStartOf(gig);
    const side = await sideOf(gig, userId);
    const check = noShowEligibility({ ...gig, scheduled_start: agreedStart }, side);
    // What it leads to, before anybody presses it.
    return res.json({ ...check, agreed_time: Boolean(agreedStart),
      ...(check.can_report ? { consequences: noShowConsequences(gig, { isPoster: side.isPoster, agreed: Boolean(agreedStart) }) } : {}) });
  } catch (err) {
    logger.error('No-show check error', { error: err.message });
    res.status(500).json({ error: 'Failed to check no-show status' });
  }
});

// ================================
// GET my bid for a given gig
// GET /api/gigs/:id/my-bid
// ================================
router.get('/:id/my-bid', verifyToken, async (req, res) => {
  const gigId = req.params.id;
  const userId = req.user.id;

  try {
    // The service client, filtered to the caller's own bid: GigBid has no read
    // policy, so the anon client always saw "no bid". A withdrawal keeps its row
    // and a re-bid adds one, so the newest row is the caller's current bid.
    const { data, error } = await supabaseAdmin
      .from('GigBid')
      .select(
        'id, gig_id, user_id, bid_amount, posted_price, message, proposed_time, status, created_at, updated_at, expires_at, starts_at, ends_at, scope, scope_version, counter_include, counter_amount, counter_message, counter_status, sent_by_rule, by_hand_at'
      )
      .eq('gig_id', gigId)
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      logger.error('Error fetching my bid', { error: error.message, gigId, userId });
      return res.status(500).json({ error: 'Failed to fetch my bid' });
    }

    // Normalize 'assigned' → 'accepted' for backwards compat
    const [latest] = data || [];
    const { data: gig } = latest ? await supabaseAdmin.from('Gig').select(`status, payment_status, owner_confirmed_at, ${SCOPE_COLUMNS}`).eq('id', gigId).maybeSingle() : { data: null };
    const bid = latest
      ? { ...ownBid(gig, latest, 'helper', { reserved: Array.isArray(gig?.requirements) && (await dealReserve.keptAmong([latest])).has(latest.id) }), status: latest.status === 'assigned' ? 'accepted' : latest.status, is_suggested_price: gigPriceRules.isSuggested(latest) }
      : null;
    // Another price can be suggested once a task, in whatever offer that was.
    // Kept for them while the poster pays (services/deals/reserve.js).
    const kept = bid && ['pending', 'pending_payment'].includes(bid.status) && await dealReserve.reserveOn(req.user) ? await dealReserve.forHelper(await compareBids.readGig(gigId), bid) : {};
    const booked = bid?.status === 'accepted' ? await taskBooking.besideBid(req.user, gigId) : {};
    if (bid && (await taskBooking.withdrawable([latest], userId)).has(gigId)) bid.can_withdraw = true;
    return res.json({ bid, price_suggested: (data || []).some(gigPriceRules.isSuggested), ...kept, ...booked });
  } catch (err) {
    logger.error('My bid fetch error', { error: err.message, gigId, userId });
    return res.status(500).json({ error: 'Failed to fetch my bid' });
  }
});

// ================================
// PATCH update my bid
// PATCH /api/gigs/:id/my-bid
// body: { bid_amount?, message?, proposed_time? }
// ================================
router.patch('/:id/my-bid', verifyToken, forgetPresses, validate(editBidSchema), async (req, res) => {
  const gigId = req.params.id;
  const userId = req.user.id;
  const { message, proposed_time } = req.body;
  const bid_amount = req.body.bid_amount ?? req.body.amount;

  try {
    // Only allow editing while pending
    const { data: existing, error: exErr } = await supabaseAdmin
      .from('GigBid')
      .select('id, status, expires_at, updated_at, bid_amount, message, starts_at, ends_at, scope, scope_version')
      .eq('gig_id', gigId)
      .eq('user_id', userId)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (exErr) {
      logger.error('Error reading existing bid', { error: exErr.message, gigId, userId });
      return res.status(500).json({ error: 'Failed to update bid' });
    }

    if (!existing) return res.status(404).json({ error: 'Bid not found' });
    if (existing.status !== 'pending')
      return res.status(400).json({ error: 'Only pending bids can be edited' });
    if (existing.expires_at && Date.parse(existing.expires_at) <= Date.now()) {
      return res.status(409).json({ error: 'This bid expired. Refresh before bidding again.' });
    }

    const { data: gig, error: gigErr } = await supabaseAdmin
      .from('Gig')
      .select(`id, user_id, status, deadline, price, pay_type, engagement_mode, ${SCOPE_COLUMNS}`)
      .eq('id', gigId)
      .single();
    if (gigErr || !gig) return res.status(404).json({ error: 'Gig not found' });
    if (gigBiddingClosed(gig)) return res.status(409).json({ error: 'This gig is no longer accepting bids' });
    if (await onBusinessSide(gig.user_id, userId)) {
      return res.status(400).json({ error: 'You cannot bid on your own gig' });
    }

    const edit = await gigPriceRules.offerEdit(gig, userId, existing, { amount: bid_amount, message });
    if (edit.refusal) return res.status(edit.refusal.status).json(edit.refusal.body);

    const patch = { ...edit.fields, ...readAgainBy(req.body), ...await taskFee.keepOnBid({ posterId: gig.user_id, helperId: userId, gigId }) };
    if (bid_amount !== undefined) patch.bid_amount = bid_amount;
    if (message !== undefined) patch.message = message;
    if (proposed_time !== undefined) patch.proposed_time = proposed_time;
    const totalCents = Math.round((bid_amount ?? Number(existing.bid_amount)) * 100);
    if (req.body.starts_at !== undefined || req.body.ends_at !== undefined) {
      const time = jobScope.cleanTime(gig, req.body.starts_at, req.body.ends_at);
      Object.assign(patch, time, proposed_time === undefined && time.starts_at ? { proposed_time: jobScope.timeText(gig, time) } : {});
    }
    // Only answers that were sent make the bid current again; a new price or time alone leaves them, and their version, as they are.
    if (req.body.scope !== undefined) Object.assign(patch, jobScope.cleanAnswers(gig, req.body.scope, totalCents));
    else jobScope.assertExtrasFit(existing.scope, totalCents);
    patch.updated_at = new Date().toISOString();

    const { data, error } = await supabaseAdmin
      .from('GigBid')
      .update(patch)
      .eq('id', existing.id)
      .eq('status', 'pending')
      .eq('updated_at', existing.updated_at)
      .select('*')
      .maybeSingle();

    if (error) {
      logger.error('Error updating bid', { error: error?.message || 'Bid changed', gigId, userId });
      return res.status(500).json({ error: 'Failed to update bid' });
    }
    if (!data) return res.status(409).json({ error: 'This bid changed. Refresh before editing again.' });

    emitGigUpdate(req, gigId, 'bid-update');
    return res.json({ bid: ownBid(gig, data) });
  } catch (err) {
    if (err instanceof DealError) return sendDealError(res, err);
    logger.error('Bid update error', { error: err.message, gigId, userId });
    return res.status(500).json({ error: 'Failed to update bid' });
  }
});

// ================================
// DELETE withdraw my bid
// DELETE /api/gigs/:id/my-bid
// ================================
router.delete('/:id/my-bid', verifyToken, forgetPresses, async (req, res) => {
  const gigId = req.params.id;
  const userId = req.user.id;

  try {
    // Only allow withdrawing pending bids
    const { data: existing, error: exErr } = await supabaseAdmin
      .from('GigBid')
      .select('id, status')
      .eq('gig_id', gigId)
      .eq('user_id', userId)
      .maybeSingle();

    if (exErr) {
      logger.error('Error reading existing bid for delete', {
        error: exErr.message,
        gigId,
        userId,
      });
      return res.status(500).json({ error: 'Failed to withdraw bid' });
    }

    if (!existing) return res.status(404).json({ error: 'Bid not found' });
    if (existing.status === 'pending_payment' && (await taskBooking.wish(gigId, 'withdraw', userId))) return res.json({ ok: true, message: 'You’ve withdrawn. Nobody was booked.' });
    if (existing.status === 'pending_payment') return res.status(409).json({ error: taskBooking.STILL_PAYING, code: 'BID_BEING_PAID' });
    if (existing.status !== 'pending')
      return res.status(400).json({ error: 'Only pending bids can be withdrawn' });

    const { data: deletedBid, error } = await supabaseAdmin.from('GigBid').delete().eq('id', existing.id).eq('status', 'pending').select('id').single();
    if (error || !(Array.isArray(deletedBid) ? deletedBid.length : deletedBid?.id)) {
      logger.error('Error deleting bid', { error: error?.message || 'Bid changed', gigId, userId });
      return res.status(500).json({ error: 'Failed to withdraw bid' });
    }

    return res.json({ ok: true });
  } catch (err) {
    logger.error('Bid withdraw error', { error: err.message, gigId, userId });
    return res.status(500).json({ error: 'Failed to withdraw bid' });
  }
});

// ================================
// POST close/cancel gig
// POST /api/gigs/:id/close
// ================================
router.post('/:id/close', verifyToken, forgetPresses, stopCommand('close'));

// ================================
// Accept bid -> set gig.status = assigned
// POST /api/gigs/:gigId/bids/:bidId/accept
// ================================

/** What this person and the task's owner already have about the task in Messages, or null. */
async function ownerTopic(userId, gig) {
  const [uid1, uid2] = [userId, gig.user_id].sort();
  const { data } = await supabaseAdmin
    .from('ConversationTopic')
    .select('id')
    .eq('conversation_user_id_1', uid1)
    .eq('conversation_user_id_2', uid2)
    .eq('topic_type', 'task')
    .eq('topic_ref_id', gig.id)
    .maybeSingle();
  return data;
}

// ─── Unified conversation: the user's direct room with the gig owner + a task topic ───
// Non-fatal: a failure is logged and leaves the ids null.
async function openOwnerConversation(userId, gig) {
  const gigId = gig.id;
  const gigOwnerId = gig.user_id;
  let directRoomId = null;
  let topicId = null;
  let isNewTopic = false;
  try {
    // Create direct room between current user and gig owner
    if (String(userId) !== String(gigOwnerId)) {
      const { data: roomId } = await supabaseAdmin.rpc('get_or_create_direct_chat', {
        p_user_id_1: userId,
        p_user_id_2: gigOwnerId,
      });
      directRoomId = roomId || null;
      if (directRoomId) {
        // Ensure participants in direct room
        await supabaseAdmin.from('ChatParticipant').upsert(
          [
            { room_id: directRoomId, user_id: userId, role: 'member' },
            { room_id: directRoomId, user_id: gigOwnerId, role: 'owner' },
          ],
          { onConflict: 'room_id,user_id' }
        );
      }

      // Find or create a task topic for this gig
      const uid1 = userId < gigOwnerId ? userId : gigOwnerId;
      const uid2 = userId < gigOwnerId ? gigOwnerId : userId;

      const existingTopic = await ownerTopic(userId, gig);

      if (existingTopic) {
        topicId = existingTopic.id;
      } else {
        const { data: newTopic } = await supabaseAdmin
          .from('ConversationTopic')
          .insert({
            conversation_user_id_1: uid1,
            conversation_user_id_2: uid2,
            topic_type: 'task',
            topic_ref_id: gigId,
            title: gig.title || 'Untitled Gig',
            status: 'active',
            created_by: userId,
          })
          .select('id')
          .single();
        if (newTopic) {
          topicId = newTopic.id;
          isNewTopic = true;
        }
      }
    }
  } catch (topicErr) {
    // Non-fatal — don't block gig chat access
    logger.warn('Gig chat-room: failed to create topic/direct room', {
      error: topicErr?.message,
      gigId,
    });
  }
  return { directRoomId, topicId, isNewTopic };
}

// For the owner and staff of the business that posted a task: they answer its room as the business
// (services/chatBusinessAccess), so the apps open it with `asBusinessUserId` and, once the task is assigned, head it
// with the worker's name as the business inbox lists it (routes/chats.js). A failed name read leaves the name out.
async function taskBusinessChatContext(gig) {
  const context = { asBusinessUserId: String(gig.user_id) };
  if (!gig.accepted_by) return context;
  try {
    const [{ data: worker }, { data: profile }] = await Promise.all([
      supabaseAdmin.from('User').select('id, username, name, first_name, middle_name, last_name, account_type')
        .eq('id', gig.accepted_by).maybeSingle(),
      supabaseAdmin.from('LocalProfile').select('id, user_id, handle, display_name')
        .eq('user_id', gig.accepted_by).maybeSingle(),
    ]);
    const identity = profile && worker
      ? serializeLocalProfileForViewer({ ...profile, user: worker })
      : serializeUserAsLocalIdentity(worker);
    if (identity?.displayName) context.workerName = identity.displayName;
  } catch (err) {
    logger.warn('Gig chat-room: worker name unavailable', { gigId: gig.id, error: err?.message });
  }
  return context;
}

// The task's card at the start of a conversation about it, sent "from" the owner.
async function sendTaskCard(roomId, gig, topicId = null) {
  const { error } = await supabaseAdmin.from('ChatMessage').insert({
    room_id: roomId,
    user_id: gig.user_id,
    message: `Gig: ${gig.title || 'Untitled'}`,
    type: 'gig_offer',
    ...(topicId ? { topic_id: topicId } : {}),
    metadata: {
      gigId: gig.id,
      title: gig.title || 'Untitled',
      category: gig.category || null,
      status: gig.status || 'open',
      price: gig.price != null ? `$${gig.price}` : null,
      auto_generated: true,
    },
  });
  // The conversation opens without its card too.
  if (error) logger.warn('Gig chat-room: failed to send the task card', { gigId: gig.id, roomId, error: error.message });
}

/**
 * GET /api/gigs/:gigId/chat-room
 * The conversation about a task. The gig room is the owner's and the accepted worker's, and is made (or
 * found) once somebody is picked. Anyone else, whether they have offered or not, gets their own direct room
 * with the owner (`isDirect`), never a room with the others who ask, and nobody across a block.
 * A business owner's staff are never added either: they answer as the business through its
 * own row (services/chatBusinessAccess), so the worker and askers never see who they are.
 * For them the response adds `asBusinessUserId` and, once assigned, `workerName` (taskBusinessChatContext).
 */
router.get('/:gigId/chat-room', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const { gigId } = req.params;
  const userId = req.user.id;

  try {
    const { data: gig, error: gigErr } = await releasedGig(gigId,
      'id, user_id, accepted_by, status, title, price, category');

    if (gigErr || !gig) return res.status(404).json({ error: 'Gig not found' });

    // The owner's side: whoever runs the business's tasks, and whoever answers its conversations.
    const [ownerAccess, answersForOwner] = await Promise.all([
      getGigOwnerAccess(gig.user_id, userId, 'gigs.manage'), canReplyAsBusiness(gig.user_id, userId),
    ]);
    const isOwner = ownerAccess.allowed || answersForOwner;
    const viaBusiness = ownerAccess.viaBusiness || (answersForOwner && String(gig.user_id) !== String(userId));
    const isAcceptedWorker = gig.accepted_by && String(gig.accepted_by) === String(userId);

    // Someone who runs the business's tasks but whose inbox the owner took away: the chat is the business's, and every
    // chat route refuses them, so it isn't opened for them here either (not as the business, and never as themselves).
    if (ownerAccess.viaBusiness && !answersForOwner && !isAcceptedWorker) {
      return res.status(403).json({ error: "You don't have access to this business's conversations.", code: 'INBOX_ACCESS_REQUIRED' });
    }

    // Whoever asks talks to the owner in a conversation of their own, before and after somebody is picked.
    if (!isOwner && !isAcceptedWorker) {
      if (await blockService.isBlocked(gig.user_id, userId)) {
        return res.status(403).json({ error: "You can't message this person." });
      }
      // A conversation about this task that exists stays open to both.
      const young = await gigEligibility.minorRefusal(userId);
      if (young && (young.status === 503 || !(await ownerTopic(userId, gig)))) return res.status(young.status).json(young.body);
      const { directRoomId, topicId, isNewTopic } = await openOwnerConversation(userId, gig);
      if (!directRoomId) return res.status(500).json({ error: 'Failed to get chat room' });
      if (isNewTopic) await sendTaskCard(directRoomId, gig, topicId);
      return res.json({ roomId: directRoomId, preBidInfo: null, topicId, gigOwnerId: gig.user_id, isDirect: true });
    }

    // There is nobody in the task's own room yet: what the owner wrote there would reach no one.
    if (!gig.accepted_by) {
      return res.status(409).json({ code: 'NOBODY_PICKED',
        error: 'Nobody has been picked for this task yet. People who asked you about it are in Messages.' });
    }

    const { data: roomId, error: rpcErr } = await supabaseAdmin.rpc('get_or_create_gig_chat', {
      p_gig_id: gigId,
    });

    if (rpcErr || !roomId) {
      logger.error('Gig chat-room: rpc error', {
        message: rpcErr?.message,
        details: rpcErr?.details,
        errorCode: rpcErr?.code,
        gigId,
      });
      return res.status(500).json({ error: 'Failed to get chat room' });
    }

    // Ensure participants: the owner and the worker.
    const participants = [
      { room_id: roomId, user_id: gig.user_id, role: 'owner' },
      { room_id: roomId, user_id: gig.accepted_by, role: 'member' },
    ];

    const { error: partErr } = await supabaseAdmin
      .from('ChatParticipant')
      .upsert(participants, { onConflict: 'room_id,user_id' });

    if (partErr) {
      logger.error('Gig chat-room: failed to upsert participants', {
        message: partErr.message,
        details: partErr.details,
        errorCode: partErr.code,
        gigId,
        roomId,
      });
      // not fatal
    }

    // ─── Auto-send gig card if this is a brand new chat room ───
    try {
      const { count: msgCount, error: msgCountErr } = await supabaseAdmin
        .from('ChatMessage')
        .select('id', { count: 'exact', head: true })
        .eq('room_id', roomId);

      if (msgCountErr) {
        logger.warn('Failed to check chat message count', { error: msgCountErr.message, roomId });
      }
      if (!msgCountErr && (msgCount || 0) === 0) {
        // New room — send an auto gig card message
        await sendTaskCard(roomId, gig);
      }
    } catch (cardErr) {
      // Non-fatal — don't block room access if card fails
      logger.warn('Gig chat-room: failed to send auto gig card', {
        error: cardErr?.message,
        gigId,
        roomId,
      });
    }

    // ─── Unified conversation: also create direct room + task topic ───
    // Not for the owner's staff: theirs would be a conversation with their own business.
    const { topicId } = isOwner ? { topicId: null } : await openOwnerConversation(userId, gig);
    const businessContext = viaBusiness && !isAcceptedWorker ? await taskBusinessChatContext(gig) : {};

    return res.json({ roomId, preBidInfo: null, topicId, gigOwnerId: gig.user_id, ...businessContext });
  } catch (err) {
    logger.error('Gig chat-room: unexpected error', {
      error: err?.message,
      stack: err?.stack,
      gigId,
    });
    return res.status(500).json({ error: 'Failed to get chat room' });
  }
});

// ================================
// PAYMENT LIFECYCLE ROUTES
// ================================

/**
 * POST /api/gigs/:gigId/complete-payment-setup
 * Called after frontend confirms the SetupIntent (card saved for future gig).
 * Transitions payment from setup_pending → ready_to_authorize.
 */
router.post('/:gigId/complete-payment-setup', verifyToken, async (req, res) => {
  try {
    const { gigId } = req.params;
    const userId = req.user.id;

    const { data: gig, error: gigFetchErr } = await supabaseAdmin
      .from('Gig')
      .select('id, user_id, payment_id, payment_status')
      .eq('id', gigId)
      .single();

    if (gigFetchErr) {
      return res.status(500).json({ error: 'Failed to fetch gig' });
    }
    if (!gig) return res.status(404).json({ error: 'Gig not found' });

    const ownerAccess = await getGigOwnerAccess(gig.user_id, userId, 'gigs.manage');
    if (!ownerAccess.allowed) {
      return res.status(403).json({ error: 'Only the gig owner can complete payment setup' });
    }

    if (!gig.payment_id) {
      return res.status(400).json({ error: 'No payment linked to this gig' });
    }

    if (gig.payment_status !== PAYMENT_STATES.SETUP_PENDING) {
      return res
        .status(400)
        .json({ error: `Payment is not in setup_pending state (current: ${gig.payment_status})` });
    }

    const result = await stripeService.confirmSetupAndSaveCard(gig.payment_id);
    const { data: payment } = await supabaseAdmin
      .from('Payment')
      .select('*')
      .eq('id', gig.payment_id)
      .single();

    emitGigUpdate(req, gigId, 'payment-update');
    res.json({
      success: true,
      payment: publicPayment(payment) || null,
      message: 'Card saved successfully. Payment will be authorized before the gig starts.',
      paymentMethodId: result.paymentMethodId,
    });
  } catch (err) {
    logger.error('Complete payment setup error', { error: err.message });
    res.status(500).json({ error: 'Failed to complete payment setup' });
  }
});

/** Recover only the current assigned payment; provider reads never imply success. */
for (const [action, mode] of [
  ['retry-authorization', 'resume'],
  ['continue-authorization', 'resume'],
  ['refresh-payment-status', 'check'],
]) {
  router.post(`/:gigId/${action}`, verifyToken, async (req, res) => {
    const expectedSchema = Joi.object({
      expectedActorId: Joi.string().min(1).max(128).required(),
      expectedSessionScope: Joi.string().pattern(/^[a-f0-9]{64}$/).required(),
      expectedPaymentId: Joi.string().uuid().required(),
      expectedPayerId: Joi.string().uuid().required(),
      expectedAmountCents: Joi.number().integer().min(50).required(),
      expectedPayeeId: Joi.string().uuid().required(),
      currency: Joi.string().valid('usd').required(),
      // Renews a hold that still stands (services/gigHold.js says when that is possible).
      renew: Joi.boolean(),
    });
    // A check may ask about the renewal this page has started.
    const expected = (mode === 'resume' ? expectedSchema : Joi.object({ renewal: Joi.string().uuid() }).unknown(true)).validate(req.body || {}, { convert: false });
    if (expected.error) return res.status(400).json({ error: 'Refresh the payment details before retrying authorization.', code: 'authorization_terms_required' });
    if (mode === 'resume') {
      if (expected.value.expectedActorId !== req.user.id) return res.status(409).json({ code: 'SESSION_SCOPE_CHANGED', error: 'Your signed-in account changed. Reopen payment details.' });
      if (!requireExpectedSessionScope({ user: req.user, session: req.session, cookies: req.cookies,
        headers: { ...req.headers, 'x-pantopus-session-scope': expected.value.expectedSessionScope } }, res, { required: true })) return;
    }
    try {
      const scope = getRequestSessionScope(req);
      const ask = {
        gigId: req.params.gigId, actorId: req.user.id, mode,
        ...(mode === 'resume' ? { expectedPaymentId: expected.value.expectedPaymentId, expectedTerms: {
          payerId: expected.value.expectedPayerId, payeeId: expected.value.expectedPayeeId, amount: expected.value.expectedAmountCents, currency: expected.value.currency,
        } } : {}),
      };
      const renewal = require('../services/gigHoldRenewal');
      const result = expected.value.renew ? await renewal.renew(ask)
        : expected.value.renewal ? await renewal.check({ ...ask, renewalId: expected.value.renewal })
          : await require('../services/legacyGigAuthorization').recover(ask);
      const { paymentChanged, ...progress } = result;
      if (paymentChanged) emitGigUpdate(req, req.params.gigId, 'payment-update');
      // The apps know four states. "Ended, and can be held again" is the one they have for a hold that failed.
      if (progress.recoveryState === 'failed') progress.recoveryState = 'needs_review';
      return res.json({ ...progress, actorId: scope.actor_id, sessionScope: scope.session_scope });
    } catch (error) {
      logger.warn('Assigned authorization recovery failed', { gigId: req.params.gigId, errorCode: error.code });
      return res.status(error.statusCode || 503).json({
        error: error.statusCode ? error.message : 'Authorization could not be checked. Please retry.',
        code: error.code || 'authorization_unknown',
      });
    }
  });
}

const holdNoteFor = async (gig, payment, worker) => {
  const { holdNote } = require('../services/gigHold');
  if (!holdNote(gig, payment, { worker, other: '' })) return null;
  const other = await loadTaskPersonName(...(worker ? [gig.user_id, 'the poster', gig.accepted_by] : [gig.accepted_by, 'your helper', gig.user_id]));
  return holdNote(gig, payment, { worker, other });
};

/**
 * GET /api/gigs/:gigId/payment
 * Get payment details for a gig. Visible to poster and worker.
 */
router.get('/:gigId/payment', verifyToken, async (req, res) => {
  try {
    const { gigId } = req.params;
    const userId = req.user.id;

    const { data: gig, error: gigFetchErr } = await supabaseAdmin
      .from('Gig')
      .select('id, user_id, accepted_by, accepted_at, payment_id, payment_status, status, price, pay_type, engagement_mode, exact_location, scheduled_start, worker_completed_at, owner_confirmed_at, confirm_by, completion_problem_at')
      .eq('id', gigId)
      .maybeSingle();

    if (gigFetchErr) {
      logger.error('Get gig payment error: failed to fetch gig', {
        gigId,
        userId,
        supabase: {
          errorCode: gigFetchErr.code,
          message: gigFetchErr.message,
          details: gigFetchErr.details,
          hint: gigFetchErr.hint,
        },
      });
      return res.status(500).json({ error: 'Failed to fetch gig' });
    }
    if (!gig) return res.status(404).json({ error: 'Gig not found' });

    const isPoster = String(gig.user_id) === String(userId);
    const isWorker = gig.accepted_by && String(gig.accepted_by) === String(userId);
    const isDelegate = !isPoster && !isWorker && (await getGigOwnerAccess(gig.user_id, userId, 'gigs.manage')).allowed;
    if (!isPoster && !isWorker && !isDelegate) {
      return res.status(403).json({ error: 'Only the poster, authorized manager, or worker can view payment details' });
    }

    if (!gig.payment_id) {
      return res.json({ payment: null, stateInfo: null });
    }

    const [{ data: payment, error: paymentReadError }, { data: successfulTips, error: tipsReadError }] = await Promise.all([
      supabaseAdmin
        .from('Payment')
        .select('*')
        .eq('id', gig.payment_id)
        .single(),
      supabaseAdmin
        .from('Payment')
        .select('tip_amount, refunded_amount')
        .eq('gig_id', gigId)
        .eq('payment_type', 'tip')
        .not('payment_succeeded_at', 'is', null),
    ]);

    if (paymentReadError || tipsReadError) return res.status(503).json({ error: 'Payment verification is unavailable' });
    if (payment) {
      if (payment.gig_id !== gig.id || payment.payer_id !== gig.user_id
        || (isWorker && payment.payee_id !== userId)) {
        return res.status(409).json({ error: 'Payment ownership needs verification' });
      }
      // Whoever paid also reads why a hold can't be let go now.
      const stands = await require('../services/walletSettlementService').readProjection(payment);
      Object.assign(payment, isWorker ? stands : await require('../services/paymentRefundService').payerReads(payment, stands));
      // A charged poster-fault fee: the fee, the released rest and the worker share.
      payment.gig_fee = publicGigFee(payment);
      payment.tip_amount = (successfulTips || []).reduce((sum, tip) => {
        const grossTip = Number(tip?.tip_amount || 0) || 0;
        const refundedTip = Number(tip?.refunded_amount || 0) || 0;
        return sum + Math.max(0, grossTip - refundedTip);
      }, 0);
    }

    const { data: currentGig, error: currentGigError } = await supabaseAdmin.from('Gig')
      .select('id, user_id, accepted_by, payment_id').eq('id', gig.id).maybeSingle();
    if (currentGigError) return res.status(503).json({ error: 'Payment verification is unavailable' });
    if (!currentGig || currentGig.user_id !== gig.user_id || currentGig.accepted_by !== gig.accepted_by
      || currentGig.payment_id !== gig.payment_id) return res.status(409).json({ error: 'Payment ownership changed. Please refresh.' });
    if (isDelegate && !(await getGigOwnerAccess(currentGig.user_id, userId, 'gigs.manage')).allowed) {
      return res.status(403).json({ error: 'Your permission to view this payment changed.' });
    }

    // Don't expose the payer's instrument, provider ids, risk review or fee receipt to the worker
    const workerView = isWorker && !isPoster;
    const forWorker = workerView ? payeePayment(payment) : null;
    const shownStatus = (forWorker || payment)?.payment_status;
    const stateInfo = shownStatus ? getPaymentStateInfo(shownStatus) : null;

    // Whoever paid, and nobody who manages the task for them, reads when their bank sent a refund back. The amounts and the status stay: the apps check them against the refunds.
    const returnedRefunds = require('../services/returnedRefunds');
    const returned = isPoster && payment?.refunded_amount > 0 ? (await returnedRefunds.shownFor([payment.id])).get(payment.id) : null;
    const note = returned ? returnedRefunds.payerReads(payment.refunded_amount, returned).note : null;
    const shown = (workerView ? forWorker : { ...publicPayment(payment), ...(note ? { refund_note: `${note}.` } : {}) }) || null;
    // Until when the money is held, for both: after that day nothing can be charged from it.
    if (shown) {
      shown.hold_note = await holdNoteFor(gig, payment, workerView);
      // A Need now task whose money couldn't be held: until when it can be, by the round that ends it.
      const { endOf, endNote } = require('../services/gigHoldEnd');
      const end = await endOf({ ...gig, payment_status: payment.payment_status }).catch((err) => { logger.warn('The end of a hold that failed was not read', { gigId, error: err.message }); return null; });
      if (end) {
        const other = await loadTaskPersonName(...(workerView ? [gig.user_id, 'the poster', gig.accepted_by] : [gig.accepted_by, 'your helper', gig.user_id]));
        // By the clock at the task, where both of them are.
        const timeZone = gig.exact_location ? gigZone(gig) : await require('../services/ai/chatContext').userTimeZone(userId);
        // After an earlier hold its own line stays: it ended, and how the amount is held again.
        if (!(payment.payment_status === 'canceled' && shown.hold_note)) shown.hold_note = endNote(end, { worker: workerView, other, timeZone });
        shown.hold_ends_at = end.at;
      }
      if (!workerView) shown.hold_again = require('../services/gigHold').holdAgain(gig, payment);
    }
    res.json({ payment: shown,
      stateInfo: note && stateInfo ? { ...stateInfo, description: `${note}.` } : stateInfo });
  } catch (err) {
    logger.error('Get gig payment error', { error: err.message });
    res.status(err.statusCode === 503 ? 503 : 500).json({ error: 'Failed to get payment details' });
  }
});

// ============================================================
// DISMISS / HIDE — "Not Interested" and category suppression
// ============================================================

/**
 * POST /api/gigs/:gigId/dismiss
 * Dismiss a gig ("Not Interested"). Records affinity signal and stores dismissal.
 */
router.post('/:gigId/dismiss', verifyToken, async (req, res) => {
  try {
    const { gigId } = req.params;
    const userId = req.user.id;
    const { reason } = req.body;

    const { data: gig, error: gigErr } = await releasedGig(gigId, 'id, category');

    if (gigErr || !gig) {
      return res.status(404).json({ error: 'Gig not found' });
    }

    // Record affinity signal (non-blocking)
    if (gig.category) {
      affinityService.recordInteraction(userId, gig.category, 'dismiss').catch(() => {});
    }

    // Store dismissal (upsert to avoid duplicate errors)
    const { error: insertErr } = await supabaseAdmin.from('dismissed_gigs').upsert(
      {
        user_id: userId,
        gig_id: gigId,
        reason: reason ? String(reason).slice(0, 500) : null,
        dismissed_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,gig_id' }
    );

    if (insertErr) {
      logger.error('Dismiss gig insert error', { error: insertErr.message, gigId, userId });
      return res.status(500).json({ error: 'Failed to dismiss gig' });
    }

    return res.json({ success: true });
  } catch (err) {
    logger.error('Dismiss gig error', { error: err.message });
    return res.status(500).json({ error: 'Failed to dismiss gig' });
  }
});

/**
 * DELETE /api/gigs/:gigId/dismiss
 * Undo a gig dismissal.
 */
router.delete('/:gigId/dismiss', verifyToken, async (req, res) => {
  try {
    const { gigId } = req.params;
    const userId = req.user.id;

    await supabaseAdmin.from('dismissed_gigs').delete().eq('user_id', userId).eq('gig_id', gigId);

    return res.json({ success: true });
  } catch (err) {
    logger.error('Undo dismiss error', { error: err.message });
    return res.status(500).json({ error: 'Failed to undo dismiss' });
  }
});

// ============ URGENT TASK STATUS LIFECYCLE ============

const VALID_FULFILLMENT_STATUSES = ['on_the_way', 'arrived', 'picked_up', 'dropped_off', 'in_progress'];
const WORKER_ONLY_STATUSES = new Set(['on_the_way', 'arrived', 'picked_up', 'dropped_off']);

function fulfillmentDetails(value) {
  if (value == null) return {};
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return null; }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

// A reassignment can leave the previous urgent_details on the row.
// Legacy statuses can lack timestamps. Never carry a known older leg forward.
function priorAssignment(gig, details) {
  if (details.fulfillment_status_updated_at == null) return false;
  const { timestampMicros } = require('../services/chatReadState');
  const changed = timestampMicros(details.fulfillment_status_updated_at);
  if (changed == null || changed > BigInt(Date.now()) * 1000n) return true;
  if (gig.accepted_at == null) return false;
  const accepted = timestampMicros(gig.accepted_at);
  return accepted == null || changed < accepted;
}

// Manual estimates belong to the explicit departure. A later location
// observation supersedes them on every private reader, including old clients.
function currentTripEstimate(gig, details) {
  if (!gig.accepted_by || !['assigned', 'in_progress'].includes(gig.status)
    || details?.current_fulfillment_status !== 'on_the_way' || priorAssignment(gig, details)) return null;
  const { timestampMicros } = require('../services/chatReadState');
  const departure = timestampMicros(details.fulfillment_status_updated_at);
  if (departure == null) return null;
  const sample = timestampMicros(gig.helper_location_updated_at);
  const located = sample != null && sample >= departure;
  const age = BigInt(Date.now()) * 1000n - (located ? sample : departure);
  const minutes = located ? gig.helper_eta_minutes : details.helper_eta_minutes;
  return age >= 0n && age < 300_000_000n && Number.isSafeInteger(minutes) && minutes >= 0
    ? { minutes, located } : null;
}

function canAdvanceFulfillment(previous, status) {
  if (previous === status) return true;
  if (previous === 'dropped_off') return false;
  if (status === 'dropped_off') return previous === 'picked_up';
  if (previous === 'picked_up') return false;
  if (status === 'on_the_way') return !previous;
  return !(previous === 'in_progress' && status === 'arrived');
}

const urgentStatusSchema = Joi.object({
  status: Joi.string().valid(...VALID_FULFILLMENT_STATUSES).required(),
  helper_eta_minutes: Joi.number().integer().min(0).max(120).allow(null).optional(),
  helper_latitude: Joi.number().min(-90).max(90).optional(),
  helper_longitude: Joi.number().min(-180).max(180).optional(),
}).and('helper_latitude', 'helper_longitude');

/**
 * POST /api/gigs/:gigId/status
 * Update the fulfillment status of an urgent task.
 * Worker can set: on_the_way, arrived, picked_up, dropped_off
 * Poster can set: in_progress
 */
router.post('/:gigId/status', verifyToken, validate(urgentStatusSchema), async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { gigId } = req.params;
    const userId = req.user.id;
    const { status, helper_eta_minutes, helper_latitude, helper_longitude } = req.body;

    const { data: gig, error: gigError } = await supabaseAdmin
      .from('Gig')
      .select('id, user_id, accepted_by, status, accepted_at, started_at, updated_at, is_urgent, starts_asap, urgent_details, title')
      .eq('id', gigId)
      .maybeSingle();

    if (gigError) return res.status(503).json({ error: 'Unable to verify the current task' });
    if (!gig) return res.status(404).json({ error: 'Gig not found' });

    // Only urgent/asap tasks can use this endpoint
    if (!gig.is_urgent && !gig.starts_asap) {
      return res.status(400).json({ error: 'This endpoint is only for urgent tasks' });
    }

    const { isPoster, isWorker } = await sideOf(gig, userId);

    if (!isPoster && !isWorker) {
      return res.status(403).json({ error: 'Only the poster or assigned worker can update status' });
    }

    if (!['assigned', 'in_progress'].includes(gig.status) || !gig.accepted_by) {
      return res.status(409).json({ error: 'Fulfillment updates require an active assigned task' });
    }
    if (!isWorker && (helper_eta_minutes != null || helper_latitude !== undefined || helper_longitude !== undefined)) {
      return res.status(403).json({ error: 'Only the assigned helper can publish helper tracking' });
    }

    // Enforce role restrictions
    if (WORKER_ONLY_STATUSES.has(status) && !isWorker) {
      return res.status(403).json({ error: `Only the assigned worker can set status to '${status}'` });
    }
    if (status === 'in_progress' && !isPoster && !isWorker) {
      return res.status(403).json({ error: 'Only the poster or worker can set in_progress' });
    }

    // Build JSONB merge for urgent_details
    const existingUrgent = fulfillmentDetails(gig.urgent_details);
    if (!existingUrgent) return res.status(409).json({ error: 'Unable to verify the current step' });

    const reassigned = priorAssignment(gig, existingUrgent);
    const previous = reassigned ? null : existingUrgent.current_fulfillment_status;
    if (!canAdvanceFulfillment(previous, status)) {
      return res.status(409).json({ error: 'This task is at a different step. Refresh before updating status.' });
    }

    // Retrying a departure without a new estimate must not renew the old one.
    const departing = status === 'on_the_way';
    const changedEstimate = helper_eta_minutes !== undefined && helper_eta_minutes !== existingUrgent.helper_eta_minutes;
    const resetTracking = !departing || previous !== status || changedEstimate;
    const updatedUrgent = {
      ...existingUrgent,
      current_fulfillment_status: status,
      ...(resetTracking ? { fulfillment_status_updated_at: new Date().toISOString() } : {}),
    };

    if (reassigned) delete updatedUrgent.shareLocationDuringTask;
    if (resetTracking) {
      delete updatedUrgent.helper_eta_minutes;
      delete updatedUrgent.helper_last_location;
    }
    if (departing && isWorker && helper_eta_minutes !== undefined) {
      updatedUrgent.helper_eta_minutes = helper_eta_minutes;
    }

    if (updatedUrgent.shareLocationDuringTask !== true) {
      delete updatedUrgent.helper_last_location;
    } else if (departing && helper_latitude !== undefined && helper_longitude !== undefined) {
      updatedUrgent.helper_last_location = {
        latitude: helper_latitude,
        longitude: helper_longitude,
        updated_at: new Date().toISOString(),
      };
    }

    const nowIso = new Date().toISOString();
    const updateData = {
      ...(resetTracking ? {
        helper_eta_minutes: null,
        helper_last_location: null,
        helper_location_updated_at: null,
      } : {}),
      urgent_details: updatedUrgent,
      updated_at: nowIso,
    };

    let update = supabaseAdmin.from('Gig').update(updateData).eq('id', gigId);
    for (const field of ['user_id', 'accepted_by', 'status', 'accepted_at', 'started_at', 'updated_at', 'is_urgent', 'starts_asap']) {
      update = gig[field] == null ? update.is(field, null) : update.eq(field, gig[field]);
    }
    // PostgREST equality values are strings; explicitly encode the complete JSONB
    // snapshot so a newer consent, location or fulfillment edit is preserved.
    update = gig.urgent_details == null ? update.is('urgent_details', null)
      : update.eq('urgent_details', JSON.stringify(gig.urgent_details));
    const { data: updatedGig, error: updateError } = await update
      .select('id, user_id, accepted_by, status, is_urgent, urgent_details, updated_at, accepted_at, helper_eta_minutes, helper_location_updated_at')
      .maybeSingle();
    if (updateError) {
      logger.error('Urgent status update error', { error: updateError.message, gigId, userId });
      return res.status(503).json({ error: 'Unable to confirm the fulfillment update' });
    }
    if (!updatedGig) return res.status(409).json({ error: 'Task changed. Refresh before updating status' });
    if (updatedGig.id !== gigId || updatedGig.user_id !== gig.user_id || updatedGig.accepted_by !== gig.accepted_by
      || updatedGig.status !== gig.status || !isDeepStrictEqual(updatedGig.urgent_details, updatedUrgent)
      || Date.parse(updatedGig.updated_at) !== Date.parse(nowIso)) {
      return res.status(503).json({ error: 'Unable to confirm the fulfillment update' });
    }

    const shown = redactGigTracking(updatedGig, true);
    const eta = shown.urgent_details?.helper_eta_minutes ?? null;
    // Emit Socket.IO event to both poster and worker
    const io = req.app.get('io');
    if (io) {
      const statusPayload = {
        gigId,
        fulfillmentStatus: status,
        helper_eta_minutes: eta,
        timestamp: Date.now(),
      };
      await emitPrivateGigUpdate(io, gig, 'gig_status_update', statusPayload);
    }

    // Notify the other party
    const recipientId = isWorker ? gig.user_id : gig.accepted_by;
    if (recipientId) {
      const statusLabels = {
        on_the_way: 'is on the way',
        arrived: 'has arrived',
        picked_up: 'picked up the item',
        dropped_off: 'dropped off the item',
        in_progress: 'confirmed work is in progress',
      };
      createNotification({
        userId: recipientId,
        type: 'urgent_status_update',
        // Notify once for this actor's fulfillment step in this assignment.
        // Repeated ETA/status submissions reuse the existing stored notice.
        idempotencyKey: `gig-urgent:${createHash('sha256').update(JSON.stringify([
          gigId, gig.user_id, gig.accepted_by, gig.accepted_at ?? null, userId, recipientId, status,
        ])).digest('hex')}`,
        title: `Task update: ${gig.title || 'Urgent task'}`,
        body: `${isWorker ? 'Your helper' : 'The poster'} ${statusLabels[status] || status}${eta != null ? ` (ETA: ${eta} min)` : ''}`,
        icon: '\u26A1',
        link: `/gig/${gigId}`,
        metadata: { gig_id: gigId, fulfillment_status: status },
      });
    }

    logger.info('Urgent status updated', { gigId, userId, status, role: isWorker ? 'worker' : 'poster' });
    return res.json({ gig: {
      id: shown.id, status: shown.status, is_urgent: shown.is_urgent, urgent_details: shown.urgent_details,
    }, fulfillment_status: status });
  } catch (err) {
    logger.error('Urgent status error', { error: err.message });
    return res.status(500).json({ error: 'Failed to update urgent status' });
  }
});

/**
 * GET /api/gigs/:gigId/active-status
 * Returns current fulfillment status, helper ETA, and helper location
 * (if location sharing is enabled) for an urgent task.
 */
router.get('/:gigId/active-status', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { gigId } = req.params;
    const userId = req.user.id;

    const { data: gig, error: gigError } = await supabaseAdmin
      .from('Gig')
      .select('id, user_id, accepted_by, accepted_at, status, is_urgent, starts_asap, urgent_details, helper_eta_minutes, helper_location_updated_at')
      .eq('id', gigId)
      .single();

    if (gigError || !gig) return res.status(404).json({ error: 'Gig not found' });

    if (!gig.is_urgent && !gig.starts_asap) {
      return res.status(400).json({ error: 'This endpoint is only for urgent tasks' });
    }

    const { isPoster, isWorker } = await sideOf(gig, userId);

    if (!isPoster && !isWorker) {
      return res.status(403).json({ error: 'Only the poster or assigned worker can view active status' });
    }

    const urgentDetails = fulfillmentDetails(gig.urgent_details) || {};

    const current = !!gig.accepted_by && !priorAssignment(gig, urgentDetails);
    const traveling = current && ['assigned', 'in_progress'].includes(gig.status)
      && urgentDetails.current_fulfillment_status === 'on_the_way';
    const result = {
      gigId,
      gig_status: gig.status,
      fulfillment_status: current ? urgentDetails.current_fulfillment_status || null : null,
      fulfillment_status_updated_at: current ? urgentDetails.fulfillment_status_updated_at || null : null,
      helper_eta_minutes: currentTripEstimate(gig, urgentDetails)?.minutes ?? null,
      helper_location: null,
    };

    // Only expose helper location if location sharing is enabled
    if (traveling && urgentDetails.shareLocationDuringTask === true && urgentDetails.helper_last_location) {
      result.helper_location = urgentDetails.helper_last_location;
    }

    return res.json(result);
  } catch (err) {
    logger.error('Active status error', { error: err.message });
    return res.status(500).json({ error: 'Failed to get active status' });
  }
});

module.exports = router;
