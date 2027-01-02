// ============================================================
// Calendarly — shared helpers: owner resolution, access control, token + email helpers.
// The scheduling engine is owner-polymorphic ((owner_type, owner_id)); this module is the one
// place that maps an owner to its typed FK columns and enforces who may manage it.
// ============================================================

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { hasPermission } = require('../../utils/homePermissions');
const { authorizationUnavailable, getActiveMembership, getUserAccess } = require('../../utils/businessPermissions');
const logger = require('../../utils/logger');
const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');

const OWNER_TYPES = ['user', 'home', 'business'];

/** Map an owner to the typed FK columns used by every owner-scoped table. */
function ownerColumns(ownerType, ownerId) {
  if (ownerType === 'home') {
    return { owner_type: 'home', owner_id: ownerId, owner_user_id: null, home_id: ownerId };
  }
  // user | business — owner_id is a User id in both cases
  return { owner_type: ownerType, owner_id: ownerId, owner_user_id: ownerId, home_id: null };
}

/**
 * Resolve the owner context from a request (query or body), defaulting to the personal pillar.
 * Home is normally addressed via /api/homes/:id/scheduling (homeId from params).
 */
function resolveOwner(req) {
  // Mounted at /api/homes/:homeId/scheduling — a distinct param name so inner :id routes
  // (e.g. /bookings/:id) don't clobber the home id under mergeParams.
  const homeIdParam = req.params && req.params.homeId;
  if (homeIdParam) {
    return { ownerType: 'home', ownerId: homeIdParam };
  }
  const src = { ...(req.query || {}), ...(req.body || {}) };
  const ownerType = src.owner_type || 'user';
  if (!OWNER_TYPES.includes(ownerType)) {
    const err = new Error(`Invalid owner_type: ${ownerType}`);
    err.statusCode = 400;
    throw err;
  }
  if (ownerType === 'user') return { ownerType: 'user', ownerId: req.user.id };
  if (ownerType === 'home') {
    if (!src.owner_id) {
      const err = new Error('owner_id (home id) required for home owner_type');
      err.statusCode = 400;
      throw err;
    }
    return { ownerType: 'home', ownerId: src.owner_id };
  }
  // business
  if (!src.owner_id) {
    const err = new Error('owner_id (business user id) required for business owner_type');
    err.statusCode = 400;
    throw err;
  }
  return { ownerType: 'business', ownerId: src.owner_id };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A time kept on the calendar while a quote's deposit is taken (quoteVisits.holdQuoteVisit): not a visit yet. */
const heldForDeposit = (booking) => booking?.status === 'pending' && booking.policy_snapshot?.held_for_deposit === true;

// Who runs a business's bookings.
const BOOKINGS_PERMISSION = 'bookings.manage';

/**
 * The business permission each scheduling access level needs from a business's team member. Reading is open to every
 * active member (a viewer seat is for reading). A change needs the permission that fits it, and invoices need the
 * finance permissions. Owners hold every permission.
 */
const businessPermissionFor = (level) => ({
  view: null,
  edit: BOOKINGS_PERMISSION, // the booking page and what runs from it: bookings, links, workflows, templates, polls
  catalog: 'catalog.edit', // event types and packages: the services and prices on offer
  'finance.view': 'finance.view', // invoices
  'finance.manage': 'finance.manage', // sending an invoice
}[level]);

/**
 * Can `userId` manage scheduling for this owner? `level` is 'view', 'edit', 'catalog', 'finance.view' or
 * 'finance.manage'. For a business, a failed permission read throws a 503 error instead of answering.
 * @returns {Promise<boolean>}
 */
async function canManageOwner(ownerType, ownerId, userId, level = 'edit') {
  const permission = businessPermissionFor(level);
  if (permission === undefined) throw new Error(`Unknown scheduling access level: ${level}`);
  if (!userId) return false;
  if (ownerType === 'user') return ownerId === userId;
  if (ownerType === 'home') {
    // Bookings carry the visitor's email, phone and answers, and everybody's free time: for whoever runs the calendar.
    // Reading the household's own calendar (calendar.view) is another matter.
    return hasPermission(ownerId, userId, 'calendar.edit');
  }
  if (ownerType === 'business') {
    if (!UUID.test(String(ownerId))) return false;
    // A business account that signs in itself. A person's own account is never a business.
    if (ownerId === userId) return isBusinessAccount(ownerId);
    if (!permission) return !!(await getActiveMembership(ownerId, userId, { throwOnError: true }));
    const access = await getUserAccess(ownerId, userId);
    return access.hasAccess && (access.isOwner || access.permissions.includes(permission));
  }
  return false;
}

async function isBusinessAccount(userId) {
  const { data, error } = await supabaseAdmin.from('User').select('account_type').eq('id', userId).maybeSingle();
  if (error) throw authorizationUnavailable();
  return data?.account_type === 'business';
}

/** Throws a 403 if the user cannot manage the owner. */
async function assertCanManageOwner(ownerType, ownerId, userId, level = 'edit') {
  const ok = await canManageOwner(ownerType, ownerId, userId, level);
  if (!ok) {
    const err = new Error('You do not have permission to manage scheduling for this owner.');
    err.statusCode = 403;
    err.status = 403;
    throw err;
  }
}

// ---------- tokens (mirrors backend/routes/businessSeats.js) ----------

function generateToken() {
  const token = crypto.randomBytes(32).toString('hex');
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  return { token, hash };
}

function hashToken(raw) {
  return crypto.createHash('sha256').update(String(raw)).digest('hex');
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function hashEmail(email) {
  return crypto.createHash('sha256').update(normalizeEmail(email)).digest('hex');
}

/** Is this email on the reminder-suppression list? (transactional confirmations are always sent.) */
/** Suppression is owner-scoped (see the unsubscribe route) — always pass the booking's owner. */
async function isEmailSuppressed(email, ownerType, ownerId) {
  if (!email || !ownerType || !ownerId) return false;
  const { data } = await supabaseAdmin
    .from('EmailSuppression')
    .select('id')
    .eq('email_hash', hashEmail(email))
    .eq('owner_type', ownerType)
    .eq('owner_id', ownerId)
    .maybeSingle();
  return !!data;
}

// A waitlist request has no selected duration. Use the same lengths
// the booking endpoint accepts. An older service may have just its default.
function waitlistLengths(eventType) {
  const offered = eventType.durations ?? [eventType.default_duration];
  return [...new Set(offered.filter(n => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
}

/** Whether a customer can join this service's waitlist for one person: a business's public service with a price in dollars. */
function takesProviderRequests(eventType) {
  return eventType.owner_type === 'business' && eventType.visibility === 'public' && eventType.price_cents > 0
    && String(eventType.currency || 'USD').toUpperCase() === 'USD' && waitlistLengths(eventType).length > 0;
}

/**
 * Public scheduling is switched off for the first launch (`public_scheduling`, docs/launch-scope-flags-2026-10-01.md).
 * While it is off nobody can be booked: the routes that take a booking, change a booking page or send a booking note
 * answer 403, and no booking email goes to someone who isn't a member. What the launch scope keeps (invoices,
 * packages, payouts and the public read a package page loads) is untouched.
 */
const schedulingOn = () => isLaunchFeatureEnabled('public_scheduling');
function requireSchedulingOn(req, res, next) {
  if (schedulingOn()) return next();
  return res.status(403).json({ error: 'SCHEDULING_UNAVAILABLE', message: "Scheduling isn't available yet." });
}

/**
 * The clock the customer of a booking reads it in, as it was booked. A quote's visit takes its business's, and one booked
 * while that business hadn't said where it is may hold 'UTC', which nobody chose: it is read as its quote's card is.
 */
async function customerZone(booking) {
  if (booking.invitee_timezone !== 'UTC' || !booking.policy_snapshot?.quote_id) return booking.invitee_timezone;
  return require('../businessMoney/shared').businessClock(booking.owner_id);
}

module.exports = {
  customerZone,
  schedulingOn,
  requireSchedulingOn,
  waitlistLengths,
  takesProviderRequests,
  OWNER_TYPES,
  ownerColumns,
  resolveOwner,
  BOOKINGS_PERMISSION,
  heldForDeposit,
  canManageOwner,
  assertCanManageOwner,
  generateToken,
  hashToken,
  normalizeEmail,
  hashEmail,
  isEmailSuppressed,
};
