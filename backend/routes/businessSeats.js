/**
 * Business Seats Routes — Identity Firewall Seat Management
 *
 * Seat-based CRUD and invite flow for the Identity Firewall architecture.
 * Mount at: app.use('/api/businesses', require('./routes/businessSeats'));
 *
 * CRITICAL: These endpoints never expose which real user sits behind a seat.
 * SeatBinding is only touched internally to verify the acting user's own seat.
 *
 * Endpoints:
 *   GET    /:businessId/seats                — List all seats (with is_you flag)
 *   GET    /:businessId/seats/:seatId        — Single seat detail
 *   POST   /:businessId/seats/invite         — Create a new seat + invite
 *   POST   /seats/accept-invite              — Accept invite via token (top-level)
 *   POST   /seats/decline-invite             — Decline invite via token (top-level)
 *   GET    /seats/invite-details             — Get invite info from token (top-level)
 *   PATCH  /:businessId/seats/:seatId        — Update seat (role, display_name, etc.)
 *   DELETE /:businessId/seats/:seatId        — Deactivate (soft-delete) a seat
 *   GET    /my-seats                         — All seats for the current user (top-level)
 */

const express = require('express');
const crypto = require('crypto');
const Joi = require('joi');
const router = express.Router();
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const { invalidateRoleCache } = require('../middleware/verifyToken');
const requireBusinessSeat = require('../middleware/requireBusinessSeat');
const validate = require('../middleware/validate');
const logger = require('../utils/logger');
const membershipService = require('../services/businessMembershipService');
const { authorizationUnavailable } = require('../utils/businessPermissions');
const rateLimit = require('express-rate-limit');
const { sendSeatInvite } = require('../services/businessTeamNotices');
const {
  getSeatForUser,
  getBusinessSeats,
  getAllSeatsForUser,
  writeSeatAuditLog,
  getRoleRank,
  BUSINESS_ROLE_RANK,
} = require('../utils/seatPermissions');

// ============================================================
// Column constants for seat queries
// ============================================================

/** Columns returned in list views */
const SEAT_LIST = `
  id, business_user_id, display_name, display_avatar_file_id,
  role_base, contact_method, is_active, invite_status,
  invite_email, invite_expires_at, accepted_at, created_at, updated_at
`.replace(/\s+/g, ' ').trim();

/** All columns for single-seat detail */
const SEAT_DETAIL = `
  id, business_user_id, display_name, display_avatar_file_id,
  role_base, contact_method, is_active,
  invited_by_seat_id, invite_email, invite_status, invite_expires_at,
  accepted_at, deactivated_at, deactivated_reason,
  notes, created_at, updated_at
`.replace(/\s+/g, ' ').trim();

// ============================================================
// Validation schemas
// ============================================================

const inviteSchema = Joi.object({
  display_name: Joi.string().trim().min(1).max(100).required(),
  role_base: Joi.string()
    .valid(...Object.keys(BUSINESS_ROLE_RANK))
    .default('staff'),
  invite_email: Joi.string().email().required(),
  contact_method: Joi.string().trim().max(200).allow('', null),
  notes: Joi.string().trim().max(500).allow('', null),
});

const acceptInviteSchema = Joi.object({
  token: Joi.string().trim().required(),
  display_name: Joi.string().trim().min(1).max(100).allow(null),
});

const declineInviteSchema = Joi.object({
  token: Joi.string().trim().required(),
});

const updateSeatSchema = Joi.object({
  display_name: Joi.string().trim().min(1).max(100),
  role_base: Joi.string().valid(...Object.keys(BUSINESS_ROLE_RANK)),
  contact_method: Joi.string().trim().max(200).allow('', null),
  notes: Joi.string().trim().max(500).allow('', null),
}).min(1);

// Every invite sends an email to an address someone typed.
const inviteLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `seat-invite-${req.user.id}`,
  message: { error: 'Too many invites in the last hour. Please try again later.', code: 'RATE_LIMITED' },
});

// Signed out, by the invitation's link alone.
const inviteLookupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many tries. Please wait a few minutes and open the link again.', code: 'RATE_LIMITED' },
});

// ============================================================
// Helpers
// ============================================================

/**
 * Generate a secure invite token and its SHA-256 hash.
 * The raw token is sent to the invitee; only the hash is stored.
 */
function generateInviteToken() {
  const token = crypto.randomBytes(32).toString('hex');
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  return { token, hash };
}

/**
 * Hash a raw invite token for lookup.
 */
function hashToken(raw) {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

/**
 * Invite emails are matched exactly, without regard to case (as the one-pending-invite index compares them): no
 * character in an address works as a wildcard. The read narrows with a LIKE pattern in which `\`, `%` and `_` are
 * escaped and `*` (which the API reads as `%`) is sent as `_`, one character; sameInviteEmail settles each row.
 */
function inviteEmailPattern(email) {
  return String(email).replace(/[\\%_]/g, (ch) => `\\${ch}`).replace(/\*/g, '_');
}
function sameInviteEmail(a, b) {
  return String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();
}

// A seat change that could not be read or finished answers 503 with what didn't happen; trying again finishes it.
function seatUnavailable(res, error) {
  return res.status(503).json({ error, code: 'BUSINESS_TEAM_UNAVAILABLE' });
}

/**
 * Who holds a seat (internal only, never returned) and their role on their team row. The seat and the team row
 * both grant access, so a held seat's role change and removal go to both (businessMembershipService), and a rank
 * check compares the higher of the two roles. Throws a 503 error when a read fails.
 */
async function seatHolder(businessId, seatId) {
  const { data: binding, error } = await supabaseAdmin
    .from('SeatBinding')
    .select('user_id')
    .eq('seat_id', seatId)
    .maybeSingle();
  if (error) throw authorizationUnavailable();
  if (!binding) return null;

  const { data: team, error: teamError } = await supabaseAdmin
    .from('BusinessTeam')
    .select('role_base')
    .eq('business_user_id', businessId)
    .eq('user_id', binding.user_id)
    .eq('is_active', true)
    .maybeSingle();
  if (teamError) throw authorizationUnavailable();
  return { userId: binding.user_id, teamRole: team?.role_base || null };
}

const higherRole = (a, b) => (getRoleRank(b) > getRoleRank(a) ? b : a);

/**
 * Give an owner a lower role, in the database (step_down_business_owner): two owners can go at the same moment, so it
 * decides whether someone else still owns the business, and it ties a sole proprietor's business to an owner who stays.
 * Nothing has changed when it answers lastOwner or error.
 */
async function stepOwnerDown(businessId, userId, role) {
  const { data, error } = await supabaseAdmin.rpc('step_down_business_owner', {
    p_business_user_id: businessId, p_user_id: userId, p_role: role,
  });
  if (error) logger.error('Owner step down failed', { error: error.message, businessId });
  return { lastOwner: data?.error === 'LAST_OWNER', error };
}


// ====================================================================
// TOP-LEVEL ROUTES (no :businessId param) — must be defined FIRST
// so Express doesn't capture the path segment as :businessId
// ====================================================================


// ============================================================
// GET /my-seats — All active seats for the current user
// ============================================================

router.get('/my-seats', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const seats = await getAllSeatsForUser(userId);
    res.json({ seats });
  } catch (err) {
    logger.error('GET /my-seats error', { error: err.message });
    res.status(500).json({ error: 'Failed to load seats' });
  }
});


// ============================================================
// GET /seats/invite-details?token=XXX — Preview invite before accepting
// ============================================================

// No sign-in: whoever holds the link reads who invites them and which address it was sent to, as for a household
// (GET /api/homes/invitations/token/:token), so sign-up can start with that address. Accepting asks for the account.
router.get('/seats/invite-details', inviteLookupLimiter, async (req, res) => {
  try {
    const { token } = req.query;
    res.set('Cache-Control', 'no-store');
    if (typeof token !== 'string' || !token) {
      return res.status(400).json({ error: 'token query parameter is required' });
    }

    const tokenHash = hashToken(token);

    const { data: seat, error } = await supabaseAdmin
      .from('BusinessSeat')
      .select(`
        id, business_user_id, display_name, role_base, invite_status, invite_email, invite_expires_at, created_at
      `)
      .eq('invite_token_hash', tokenHash)
      .eq('is_active', true)
      .maybeSingle();

    if (error) {
      logger.error('invite-details query error', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch invite details' });
    }

    if (!seat) {
      return res.status(404).json({ error: 'Invite not found or expired' });
    }

    if (seat.invite_status !== 'pending') {
      return res.status(410).json({ error: `Invite already ${seat.invite_status}` });
    }

    // Expiry check (AUTH-1.6)
    if (seat.invite_expires_at && new Date(seat.invite_expires_at) < new Date()) {
      await supabaseAdmin
        .from('BusinessSeat')
        .update({ invite_status: 'expired', invite_token_hash: null, updated_at: new Date().toISOString() })
        .eq('id', seat.id);
      return res.status(410).json({ error: 'Invite has expired' });
    }

    // Enrich with business info (public — no firewall breach)
    const { data: biz } = await supabaseAdmin
      .from('User')
      .select('id, username, name')
      .eq('id', seat.business_user_id)
      .single();

    res.json({
      seat_id: seat.id,
      business: {
        id: biz?.id,
        username: biz?.username,
        name: biz?.name,
      },
      display_name: seat.display_name,
      role_base: seat.role_base,
      invite_email: seat.invite_email,
      created_at: seat.created_at,
    });
  } catch (err) {
    logger.error('GET /seats/invite-details error', { error: err.message });
    res.status(500).json({ error: 'Failed to load invite details' });
  }
});


// ============================================================
// POST /seats/accept-invite — Accept an invitation via token
// ============================================================

router.post('/seats/accept-invite', verifyToken, validate(acceptInviteSchema), async (req, res) => {
  try {
    const userId = req.user.id;
    const { token, display_name } = req.body;
    const tokenHash = hashToken(token);

    // 1) Find the pending seat by token hash
    const { data: seat, error: seatErr } = await supabaseAdmin
      .from('BusinessSeat')
      .select(SEAT_DETAIL)
      .eq('invite_token_hash', tokenHash)
      .eq('is_active', true)
      .maybeSingle();

    if (seatErr) {
      logger.error('accept-invite seat lookup error', { error: seatErr.message });
      return res.status(500).json({ error: 'Failed to process invite' });
    }

    if (!seat) {
      return res.status(404).json({ error: 'Invite not found or expired' });
    }

    if (seat.invite_status !== 'pending') {
      logger.warn('auth.invite_replay_attempt', { actor_id: userId, target_id: seat.id, invite_status: seat.invite_status, business_id: seat.business_user_id, ip: req.ip });
      return res.status(410).json({ error: `Invite already ${seat.invite_status}` });
    }

    // 1b) Expiry check (AUTH-1.6)
    if (seat.invite_expires_at && new Date(seat.invite_expires_at) < new Date()) {
      await supabaseAdmin
        .from('BusinessSeat')
        .update({ invite_status: 'expired', invite_token_hash: null, updated_at: new Date().toISOString() })
        .eq('id', seat.id);
      logger.warn('auth.invite_expired_attempt', { actor_id: userId, target_id: seat.id, business_id: seat.business_user_id, ip: req.ip });
      return res.status(410).json({ error: 'Invite has expired' });
    }

    // 1c) Email identity binding (AUTH-1.6)
    if (seat.invite_email) {
      const normalizedInviteEmail = seat.invite_email.toLowerCase().trim();
      const normalizedUserEmail = (req.user.email || '').toLowerCase().trim();
      if (normalizedInviteEmail !== normalizedUserEmail) {
        logger.warn('auth.invite_email_mismatch', { actor_id: userId, target_id: seat.id, expected_email: normalizedInviteEmail, actual_email: normalizedUserEmail, business_id: seat.business_user_id, ip: req.ip });
        return res.status(403).json({ error: 'This invitation was sent to a different email address' });
      }
    }

    // 2) Check if user already has an active seat at this business
    const existingSeat = await getSeatForUser(seat.business_user_id, userId);
    if (existingSeat) {
      return res.status(409).json({ error: 'You already have an active seat at this business' });
    }

    const now = new Date().toISOString();

    // 3) Update seat: mark accepted, optionally update display_name
    const seatUpdate = {
      invite_status: 'accepted',
      accepted_at: now,
      invite_token_hash: null, // clear the token — one-time use
      updated_at: now,
    };
    if (display_name) {
      seatUpdate.display_name = display_name;
    }

    // Conditional on the invite still waiting under this link: of two accepts at once only one takes the seat, and
    // only that one may put the invite back if its binding fails.
    const { data: accepted, error: updateErr } = await supabaseAdmin
      .from('BusinessSeat')
      .update(seatUpdate)
      .eq('id', seat.id)
      .eq('invite_status', 'pending')
      .eq('invite_token_hash', tokenHash)
      .eq('is_active', true)
      .select('id');

    if (updateErr) {
      logger.error('accept-invite seat update error', { error: updateErr.message });
      return res.status(500).json({ error: 'Failed to accept invite' });
    }
    if (!accepted || accepted.length === 0) {
      logger.warn('auth.invite_replay_attempt', { actor_id: userId, target_id: seat.id, business_id: seat.business_user_id, ip: req.ip });
      return res.status(410).json({ error: 'This invite is no longer pending' });
    }

    // 4) Create the SeatBinding (the firewall vault entry)
    const { error: bindErr } = await supabaseAdmin
      .from('SeatBinding')
      .insert({
        seat_id: seat.id,
        user_id: userId,
        binding_method: 'invite_accept',
      });

    if (bindErr) {
      logger.error('accept-invite binding error', { error: bindErr.message });
      // Roll back the acceptance this request made (and only it)
      await supabaseAdmin
        .from('BusinessSeat')
        .update({
          invite_status: 'pending',
          accepted_at: null,
          invite_token_hash: tokenHash,
          updated_at: now,
        })
        .eq('id', seat.id)
        .eq('invite_status', 'accepted')
        .eq('accepted_at', now)
        .is('invite_token_hash', null);
      return res.status(500).json({ error: 'Failed to bind seat' });
    }

    // Membership is required by the app's IAM routes. Reuse the service's
    // reactivation path when a removed teammate accepts a new seat invite.
    const membership = await membershipService.addMember({
      businessUserId: seat.business_user_id,
      userId,
      roleBase: seat.role_base,
      displayName: display_name || seat.display_name,
      notes: seat.notes,
    });
    if (membership.error) {
      await supabaseAdmin.from('SeatBinding').delete().eq('seat_id', seat.id).eq('user_id', userId);
      await supabaseAdmin.from('BusinessSeat').update({
        invite_status: 'pending', accepted_at: null, invite_token_hash: tokenHash, updated_at: now,
      }).eq('id', seat.id).eq('is_active', true).eq('invite_status', 'accepted').eq('accepted_at', now);
      return seatUnavailable(res, 'Could not join the team. Please try again.');
    }

    // 6) Audit log
    await writeSeatAuditLog(
      seat.business_user_id,
      seat.id,
      'accept_invite',
      'BusinessSeat',
      seat.id,
      { display_name: display_name || seat.display_name, role_base: seat.role_base },
    );

    logger.info('auth.action', { event: 'invite_accepted', actor_id: userId, target_id: seat.id, business_id: seat.business_user_id, role_base: seat.role_base });
    res.status(200).json({
      message: 'Invite accepted',
      seat_id: seat.id,
      business_user_id: seat.business_user_id,
      role_base: seat.role_base,
    });
  } catch (err) {
    logger.error('POST /seats/accept-invite error', { error: err.message });
    if (err.code === 'AUTHORIZATION_UNAVAILABLE') return seatUnavailable(res, err.message);
    res.status(500).json({ error: 'Failed to accept invite' });
  }
});


// ============================================================
// POST /seats/decline-invite — Decline an invitation via token
// ============================================================

router.post('/seats/decline-invite', verifyToken, validate(declineInviteSchema), async (req, res) => {
  try {
    const { token } = req.body;
    const tokenHash = hashToken(token);

    const { data: seat, error: seatErr } = await supabaseAdmin
      .from('BusinessSeat')
      .select('id, business_user_id, invite_status, invite_email, invite_expires_at')
      .eq('invite_token_hash', tokenHash)
      .eq('is_active', true)
      .maybeSingle();

    if (seatErr) {
      logger.error('decline-invite seat lookup error', { error: seatErr.message });
      return res.status(500).json({ error: 'Failed to process decline' });
    }

    if (!seat) {
      return res.status(404).json({ error: 'Invite not found or expired' });
    }

    if (seat.invite_status !== 'pending') {
      return res.status(410).json({ error: `Invite already ${seat.invite_status}` });
    }

    // Declining consumes the same recipient-bound token as accepting it.
    if (seat.invite_email && seat.invite_email.toLowerCase().trim() !== (req.user.email || '').toLowerCase().trim()) {
      return res.status(403).json({ error: 'This invitation was sent to a different email address' });
    }
    if (seat.invite_expires_at && new Date(seat.invite_expires_at) < new Date()) {
      return res.status(410).json({ error: 'Invite has expired' });
    }

    const { error: updateErr } = await supabaseAdmin
      .from('BusinessSeat')
      .update({
        invite_status: 'declined',
        invite_token_hash: null,
        is_active: false,
        deactivated_at: new Date().toISOString(),
        deactivated_reason: 'Invite declined by recipient',
        updated_at: new Date().toISOString(),
      })
      .eq('id', seat.id);

    if (updateErr) {
      logger.error('decline-invite update error', { error: updateErr.message });
      return res.status(500).json({ error: 'Failed to decline invite' });
    }

    await writeSeatAuditLog(
      seat.business_user_id,
      null, // no seat for the declining user
      'decline_invite',
      'BusinessSeat',
      seat.id,
      {},
    );

    res.json({ message: 'Invite declined' });
  } catch (err) {
    logger.error('POST /seats/decline-invite error', { error: err.message });
    res.status(500).json({ error: 'Failed to decline invite' });
  }
});


// ====================================================================
// BUSINESS-SCOPED ROUTES (with :businessId param)
// ====================================================================


// ============================================================
// GET /:businessId/seats — List all seats at this business
// ============================================================

router.get('/:businessId/seats', verifyToken, requireBusinessSeat('team.view'), async (req, res) => {
  try {
    const { businessId } = req.params;
    const callerSeatId = req.businessSeat.id;

    // Not the seats of people removed from the team (deactivated after they joined): the Team tab lists accepted
    // seats as active members. Declined and expired invites stay listed as inactive.
    const { data: seats, error } = await supabaseAdmin
      .from('BusinessSeat')
      .select(SEAT_LIST)
      .eq('business_user_id', businessId)
      .or('is_active.eq.true,invite_status.neq.accepted')
      .order('created_at', { ascending: true });

    if (error) {
      logger.error('Error fetching business seats', { error: error.message, businessId });
      return res.status(500).json({ error: 'Failed to fetch seats' });
    }

    // Tag the caller's own seat with is_you flag
    const enriched = (seats || []).map(seat => ({
      ...seat,
      is_you: seat.id === callerSeatId,
    }));

    res.json({ seats: enriched });
  } catch (err) {
    logger.error('GET business seats error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch seats' });
  }
});


// ============================================================
// GET /:businessId/seats/:seatId — Single seat detail
// ============================================================

router.get('/:businessId/seats/:seatId', verifyToken, requireBusinessSeat('team.view'), async (req, res) => {
  try {
    const { businessId, seatId } = req.params;
    const callerSeatId = req.businessSeat.id;

    const { data: seat, error } = await supabaseAdmin
      .from('BusinessSeat')
      .select(SEAT_DETAIL)
      .eq('id', seatId)
      .eq('business_user_id', businessId)
      .maybeSingle();

    if (error) {
      logger.error('Error fetching seat detail', { error: error.message, seatId });
      return res.status(500).json({ error: 'Failed to fetch seat' });
    }

    if (!seat) {
      return res.status(404).json({ error: 'Seat not found' });
    }

    res.json({
      ...seat,
      is_you: seat.id === callerSeatId,
    });
  } catch (err) {
    logger.error('GET seat detail error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch seat' });
  }
});


// ============================================================
// POST /:businessId/seats/invite — Create a seat + generate invite token
// ============================================================

router.post('/:businessId/seats/invite', verifyToken, requireBusinessSeat('team.invite'), inviteLimiter, validate(inviteSchema), async (req, res) => {
  try {
    const { businessId } = req.params;
    const callerSeatId = req.businessSeat.id;
    const callerRole = req.businessSeat.role_base;

    const { display_name, role_base, invite_email, contact_method, notes } = req.body;

    // Role hierarchy: cannot invite someone with a higher or equal role unless you're owner
    if (callerRole !== 'owner' && getRoleRank(role_base) >= getRoleRank(callerRole)) {
      return res.status(403).json({
        error: 'Cannot invite a seat with a role equal to or higher than your own',
      });
    }

    // Only owner can invite another owner
    if (role_base === 'owner' && callerRole !== 'owner') {
      return res.status(403).json({ error: 'Only the owner can invite another owner' });
    }

    // Invite expires in 14 days — AUTH-1.6
    const inviteExpiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();

    // This business's pending invites (active or cancelled) for exactly this email (inviteEmailPattern), newest first.
    const pendingInvitesForEmail = async () => {
      const { data, error } = await supabaseAdmin
        .from('BusinessSeat')
        .select('id, invited_by_seat_id, invite_token_hash, invite_email, is_active')
        .eq('business_user_id', businessId)
        .ilike('invite_email', inviteEmailPattern(invite_email))
        .eq('invite_status', 'pending')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []).filter((row) => sameInviteEmail(row.invite_email, invite_email));
    };
    const newestActive = (rows) => rows.find((row) => row.is_active === true) || null;

    // The newest pending invite for this email at this business, matched without regard to case as accepting
    // one is. Simultaneous invites could leave several; the newest is the one renewed or refused.
    const findPendingInvite = async () => newestActive(await pendingInvitesForEmail());

    // The same inviter inviting the same email again (a retry after a lost reply, or sending it again) renews that
    // invite: a new link with these details and a fresh expiry. Another teammate's invite stays as it is, so the
    // link they shared keeps working. The update is conditional on the link it read, so of renews at once one wins
    // and the others renew again (up to three tries each).
    const renewOrRefuse = async (existing) => {
      let current = existing;
      for (let attempt = 0; attempt < 3 && current; attempt += 1) {
        if (current.invited_by_seat_id !== callerSeatId) {
          return res.status(409).json({ error: 'A pending invite already exists for this email' });
        }
        const renewal = generateInviteToken();
        const { data: renewed, error: renewErr } = await supabaseAdmin
          .from('BusinessSeat')
          .update({
            display_name,
            role_base,
            contact_method: contact_method || null,
            notes: notes || null,
            invite_token_hash: renewal.hash,
            invite_expires_at: inviteExpiresAt,
            updated_at: new Date().toISOString(),
          })
          .eq('id', current.id)
          .eq('invite_status', 'pending')
          .eq('is_active', true)
          .eq('invite_token_hash', current.invite_token_hash)
          .select(SEAT_LIST);
        if (renewErr) throw renewErr;
        if (renewed && renewed.length > 0) {
          await writeSeatAuditLog(
            businessId,
            callerSeatId,
            'renew_invite',
            'BusinessSeat',
            renewed[0].id,
            { display_name, role_base, invite_email },
          );
          return res.status(200).json({
            message: 'Invite renewed',
            seat: renewed[0],
            invite_token: renewal.token, // the new link; the previous one no longer works
            renewed: true,
            email_sent: await sendSeatInvite({ businessId, inviterId: req.user.id, inviteEmail: invite_email, roleBase: role_base, token: renewal.token, expiresAt: inviteExpiresAt }),
          });
        }
        current = await findPendingInvite();
      }
      return res.status(409).json({ error: 'This invite just changed. Refresh and try again.' });
    };

    // Older cancellations only deactivated the seat. Retire their pending
    // status so the existing unique email index permits a fresh invitation.
    const pending = await pendingInvitesForEmail();
    const retiring = pending.filter((row) => row.is_active === false).map((row) => row.id);
    if (retiring.length > 0) {
      const { error: retireError } = await supabaseAdmin
        .from('BusinessSeat')
        .update({ invite_status: 'expired', invite_token_hash: null, updated_at: new Date().toISOString() })
        .in('id', retiring)
        .eq('business_user_id', businessId)
        .eq('invite_status', 'pending')
        .eq('is_active', false);
      if (retireError) throw retireError;
    }

    const existingInvite = newestActive(pending);
    if (existingInvite) return await renewOrRefuse(existingInvite);

    // Generate token
    const { token, hash } = generateInviteToken();

    // Create the seat
    const { data: newSeat, error: insertErr } = await supabaseAdmin
      .from('BusinessSeat')
      .insert({
        business_user_id: businessId,
        display_name,
        role_base,
        contact_method: contact_method || null,
        invite_email,
        invite_token_hash: hash,
        invite_status: 'pending',
        invite_expires_at: inviteExpiresAt,
        invited_by_seat_id: callerSeatId,
        notes: notes || null,
      })
      .select(SEAT_LIST)
      .single();

    if (insertErr?.code === '23505') {
      // A simultaneous invite for this email was created first (one pending invite per crew and email).
      const raced = await findPendingInvite();
      if (raced) return await renewOrRefuse(raced);
    }
    if (insertErr) {
      logger.error('Error creating seat invite', { error: insertErr.message, businessId });
      return res.status(500).json({ error: 'Failed to create invite' });
    }

    // Audit log
    await writeSeatAuditLog(
      businessId,
      callerSeatId,
      'create_invite',
      'BusinessSeat',
      newSeat.id,
      { display_name, role_base, invite_email },
    );

    res.status(201).json({
      message: 'Invite created',
      seat: newSeat,
      invite_token: token, // send to client so they can share the link too
      email_sent: await sendSeatInvite({ businessId, inviterId: req.user.id, inviteEmail: invite_email, roleBase: role_base, token, expiresAt: inviteExpiresAt }),
    });
  } catch (err) {
    logger.error('POST seat invite error', { error: err.message });
    res.status(500).json({ error: 'Failed to create invite' });
  }
});


// ============================================================
// PATCH /:businessId/seats/:seatId — Update seat attributes
// ============================================================

router.patch('/:businessId/seats/:seatId', verifyToken, requireBusinessSeat('team.manage'), validate(updateSeatSchema), async (req, res) => {
  try {
    const { businessId, seatId } = req.params;
    const callerSeatId = req.businessSeat.id;
    const callerRole = req.businessSeat.role_base;

    // Cannot modify your own seat's role (prevents self-promotion)
    if (seatId === callerSeatId && req.body.role_base) {
      return res.status(400).json({ error: 'Cannot change your own role. Ask another admin/owner.' });
    }

    // Fetch the target seat
    const { data: targetSeat, error: fetchErr } = await supabaseAdmin
      .from('BusinessSeat')
      .select('id, role_base, is_active, business_user_id')
      .eq('id', seatId)
      .eq('business_user_id', businessId)
      .maybeSingle();

    if (fetchErr) {
      logger.error('PATCH seat fetch error', { error: fetchErr.message, seatId });
      return seatUnavailable(res, "Couldn't load this seat right now. Please try again.");
    }

    if (!targetSeat) {
      return res.status(404).json({ error: 'Seat not found' });
    }

    if (!targetSeat.is_active) {
      return res.status(400).json({ error: 'Cannot modify a deactivated seat' });
    }

    const holder = await seatHolder(businessId, seatId);

    // Role hierarchy enforcement
    if (req.body.role_base) {
      const targetCurrentRank = getRoleRank(higherRole(targetSeat.role_base, holder?.teamRole));
      const callerRank = getRoleRank(callerRole);
      const newRank = getRoleRank(req.body.role_base);

      // Can't modify someone with higher/equal role (unless owner)
      if (callerRole !== 'owner' && targetCurrentRank >= callerRank) {
        return res.status(403).json({ error: 'Cannot modify a seat with a role equal to or higher than your own' });
      }

      // Can't promote to a role equal/above your own (unless owner)
      if (callerRole !== 'owner' && newRank >= callerRank) {
        return res.status(403).json({ error: 'Cannot promote a seat to a role equal to or higher than your own' });
      }

      // Only owner can set role to owner
      if (req.body.role_base === 'owner' && callerRole !== 'owner') {
        return res.status(403).json({ error: 'Only the owner can promote to owner' });
      }
    }

    const failed = "Couldn't finish updating this seat. Please try again.";

    // Build update payload
    const updatePayload = { updated_at: new Date().toISOString() };
    if (req.body.display_name !== undefined) updatePayload.display_name = req.body.display_name;
    if (req.body.contact_method !== undefined) updatePayload.contact_method = req.body.contact_method || null;
    if (req.body.notes !== undefined) updatePayload.notes = req.body.notes || null;

    // A held seat's role changes on the holder's team row and their seats here together (AUTH-2.3); a pending
    // invite, or a seat whose holder has no team row, only on the seat.
    if (req.body.role_base !== undefined) {
      // An owner's role is lowered only while someone else owns the business (stepOwnerDown).
      if (holder && req.body.role_base !== 'owner' && higherRole(targetSeat.role_base, holder.teamRole) === 'owner') {
        const { lastOwner, error: stepError } = await stepOwnerDown(businessId, holder.userId, req.body.role_base);
        if (stepError) return seatUnavailable(res, failed);
        if (lastOwner) {
          return res.status(400).json({ error: "They're the only owner. Make someone else an owner first.", code: 'LAST_OWNER' });
        }
      }
      const roleResult = holder
        ? await membershipService.updateMemberRole({
          businessUserId: businessId,
          userId: holder.userId,
          newRoleBase: req.body.role_base,
        })
        : { notMember: true };
      if (holder) invalidateRoleCache(holder.userId);
      if (roleResult.notMember) updatePayload.role_base = req.body.role_base;
      else if (roleResult.error) return seatUnavailable(res, failed);
    }

    const { data: updatedSeat, error: updateErr } = await supabaseAdmin
      .from('BusinessSeat')
      .update(updatePayload)
      .eq('id', seatId)
      .select(SEAT_DETAIL)
      .single();

    if (updateErr) {
      logger.error('PATCH seat update error', { error: updateErr.message, seatId });
      return seatUnavailable(res, failed);
    }

    // Dual-write: the holder's team title follows the seat's name, as a seat is named from it
    if (req.body.display_name && holder?.teamRole) {
      const { error: titleErr } = await supabaseAdmin
        .from('BusinessTeam')
        .update({ title: req.body.display_name, updated_at: new Date().toISOString() })
        .eq('business_user_id', businessId)
        .eq('user_id', holder.userId)
        .eq('is_active', true);
      if (titleErr) {
        logger.error('PATCH seat title dual-write failed', { error: titleErr.message, seatId });
        return seatUnavailable(res, failed);
      }
    }

    // Audit log
    await writeSeatAuditLog(
      businessId,
      callerSeatId,
      'update_seat',
      'BusinessSeat',
      seatId,
      { changes: req.body, previous_role: targetSeat.role_base },
    );

    res.json({ message: 'Seat updated', seat: updatedSeat });
  } catch (err) {
    logger.error('PATCH seat error', { error: err.message });
    if (err.code === 'AUTHORIZATION_UNAVAILABLE') return seatUnavailable(res, err.message);
    res.status(500).json({ error: 'Failed to update seat' });
  }
});


// ============================================================
// DELETE /:businessId/seats/:seatId — Deactivate (soft-delete) a seat
// ============================================================

router.delete('/:businessId/seats/:seatId', verifyToken, requireBusinessSeat('team.manage'), async (req, res) => {
  try {
    const { businessId, seatId } = req.params;
    const callerSeatId = req.businessSeat.id;
    const callerRole = req.businessSeat.role_base;
    const isSelf = seatId === callerSeatId;

    // Self-removal: anyone can leave (except sole owner)
    // Removing others: need team.manage (already checked by middleware)

    // Fetch target seat
    const { data: targetSeat, error: fetchErr } = await supabaseAdmin
      .from('BusinessSeat')
      .select('id, role_base, is_active, business_user_id, invite_status')
      .eq('id', seatId)
      .eq('business_user_id', businessId)
      .maybeSingle();

    if (fetchErr) {
      logger.error('DELETE seat fetch error', { error: fetchErr.message, seatId });
      return seatUnavailable(res, "Couldn't load this seat right now. Please try again.");
    }

    if (!targetSeat) {
      return res.status(404).json({ error: 'Seat not found' });
    }

    // Read before any write: the removal goes to the holder's team row too, and their roles bound the rank check.
    const holder = await seatHolder(businessId, seatId);

    // A seat whose removal failed part way is deactivated but still held: removing it again finishes the work.
    if (!targetSeat.is_active && !holder) {
      return res.status(400).json({ error: 'Seat is already deactivated' });
    }

    const targetRole = higherRole(targetSeat.role_base, holder?.teamRole);

    // Prevent removing a higher-ranked seat (unless you're the owner)
    if (!isSelf && callerRole !== 'owner') {
      if (getRoleRank(targetRole) >= getRoleRank(callerRole)) {
        return res.status(403).json({ error: 'Cannot remove a seat with a role equal to or higher than your own' });
      }
    }

    // If target is an owner, check they're not the sole owner. One who holds the seat steps down first, to the role a
    // transfer leaves behind (admin), so a removal that fails below can be sent again.
    if (targetRole === 'owner' && holder) {
      const { lastOwner, error: stepError } = await stepOwnerDown(businessId, holder.userId, 'admin');
      if (stepError) {
        return seatUnavailable(res, "Couldn't check the business's other owners right now. Please try again.");
      }
      if (lastOwner) {
        return res.status(400).json({ error: 'Cannot remove the sole owner. Transfer ownership first.' });
      }
    } else if (targetRole === 'owner' && targetSeat.is_active) {
      const { data: otherOwners, error: ownersErr } = await supabaseAdmin
        .from('BusinessSeat')
        .select('id')
        .eq('business_user_id', businessId)
        .eq('role_base', 'owner')
        .eq('is_active', true)
        .neq('id', seatId);

      if (ownersErr) {
        return seatUnavailable(res, "Couldn't check the business's other owners right now. Please try again.");
      }
      if (!otherOwners || otherOwners.length === 0) {
        return res.status(400).json({ error: 'Cannot remove the sole owner. Transfer ownership first.' });
      }
    }

    const reason = isSelf ? 'Self-removal' : 'Removed by team manager';

    if (holder) {
      // The holder leaves the team: their team row, their seats here, their permission overrides and the seat
      // bindings, each checked (AUTH-2.3).
      const removeResult = await membershipService.removeMember({ businessUserId: businessId, userId: holder.userId, reason });
      invalidateRoleCache(holder.userId);
      if (removeResult.error) {
        return seatUnavailable(res, isSelf
          ? "Couldn't finish leaving this business. Please try again."
          : "Couldn't finish removing this seat. Please try again.");
      }
    } else {
      // Nobody holds it (a pending invite): deactivate the seat and retire its link
      const now = new Date().toISOString();
      const { error: updateErr } = await supabaseAdmin
        .from('BusinessSeat')
        .update({
          is_active: false,
          invite_token_hash: null,
          ...(targetSeat.invite_status === 'pending' ? { invite_status: 'expired' } : {}),
          deactivated_at: now,
          deactivated_reason: reason,
          updated_at: now,
        })
        .eq('id', seatId);

      if (updateErr) {
        logger.error('DELETE seat update error', { error: updateErr.message, seatId });
        return seatUnavailable(res, "Couldn't finish removing this seat. Please try again.");
      }
    }

    // Audit log. Someone who just left no longer holds a seat to look them up by.
    await writeSeatAuditLog(
      businessId,
      callerSeatId,
      isSelf ? 'self_leave' : 'remove_seat',
      'BusinessSeat',
      seatId,
      { target_role: targetSeat.role_base },
      req.user.id,
    );

    res.json({ message: isSelf ? 'You have left the business' : 'Seat deactivated' });
  } catch (err) {
    logger.error('DELETE seat error', { error: err.message });
    if (err.code === 'AUTHORIZATION_UNAVAILABLE') return seatUnavailable(res, err.message);
    res.status(500).json({ error: 'Failed to deactivate seat' });
  }
});


module.exports = router;
