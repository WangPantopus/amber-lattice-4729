'use strict';

/**
 * Who may act for the poster of a task, and which side of it somebody is on: one answer for every route of a task
 * (routes/gigs.js, routes/gigsV2.js, routes/upload.js). A business has no login of its own, so its poster is whoever
 * manages or posts its tasks. The other side always reads the business, never the person who pressed for it.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { hasPermission, getTeamMembersWithPermissions } = require('../utils/businessPermissions');

// Direct reads and new offers follow the same boundary as discovery.
// PostgreSQL compares the full timestamp against its own clock.
function onlyReleasedGigs(query) {
  return query.neq('status', 'draft').or('undo_expires_at.is.null,undo_expires_at.lte.now');
}

function releasedGigs(columns) {
  return onlyReleasedGigs(supabaseAdmin.from('Gig').select(columns));
}

function releasedGig(id, columns) {
  return releasedGigs(columns).eq('id', id).maybeSingle();
}

/** Whether two people agreed on this task in private: asked of one helper, or a visit of a repeat. It never opens for offers. */
const isPrivateVisit = (gig) => Boolean(gig.direct_invite_status) || gig.series_occurrence_index != null;

// A task for one helper, by invitation or as a visit of a repeat, is never in a list. That stays so after the invitation
// has ended or the repeat is gone.
function withoutPrivateVisits(query) {
  return query
    .is('direct_invite_status', null).is('direct_invite_expires_at', null)
    .is('direct_invite_counter', null).is('series_id', null).is('series_occurrence_index', null);
}

// The poster's own tasks: a request to one helper is no task before they said yes. It has its own list (gig/bookAgain.js).
const withoutRequests = (query) => query.or('direct_invite_status.is.null,status.neq.draft');

// What anybody may be shown of somebody's tasks: posted, its undo time over, not meant for one helper.
const openToAll = (query) => withoutPrivateVisits(onlyReleasedGigs(query));

// Who else was asked to do a task, what was offered back, and the repeat it belongs to. Nobody reads these from the task
// itself: a page that shows one of them to the poster or to the invited helper asks for it by name and says who may.
const INVITE_AND_SERIES_FIELDS = ['direct_invite_status', 'direct_invite_expires_at', 'direct_invite_counter',
  'direct_invite_version', 'direct_invite_source_id', 'direct_invite_details',
  'series_id', 'series_occurrence_index', 'wants_recurring'];
/** A task as it leaves the server, without them. A database that has no such columns yet reads the same. */
function withoutInviteAndSeries(gig) {
  if (!gig) return gig;
  const shown = { ...gig };
  for (const key of INVITE_AND_SERIES_FIELDS) delete shown[key];
  return shown;
}

/**
 * Check whether actor can operate as gig owner.
 * Supports direct owner access and business team delegation.
 */
async function getGigOwnerAccess(ownerUserId, actorUserId, permission = 'gigs.manage') {
  if (String(ownerUserId) === String(actorUserId)) {
    return { allowed: true, viaBusiness: false, ownerUserId };
  }

  const { data: owner } = await supabaseAdmin
    .from('User')
    .select('id, account_type')
    .eq('id', ownerUserId)
    .maybeSingle();

  if (!owner || owner.account_type !== 'business') {
    return { allowed: false, viaBusiness: false, ownerUserId };
  }

  let allowed = await hasPermission(ownerUserId, actorUserId, permission);
  // For gig ownership actions, allow posting teams to act when manage isn't explicitly granted.
  if (!allowed && permission === 'gigs.manage') {
    allowed = await hasPermission(ownerUserId, actorUserId, 'gigs.post');
  }

  return { allowed, viaBusiness: allowed, ownerUserId };
}

/** `shownAs`: whose name the other side reads. */
async function sideOf(gig, userId) {
  const isWorker = Boolean(gig.accepted_by) && String(gig.accepted_by) === String(userId);
  const isPoster = !isWorker && Boolean(userId) && (await getGigOwnerAccess(gig.user_id, userId, 'gigs.manage')).allowed;
  return { isPoster, isWorker, shownAs: isPoster ? gig.user_id : userId };
}

/**
 * Resolve which user IDs should receive gig-owner notifications.
 * For business-owned gigs, include active team members who can manage/post gigs.
 */
async function getGigOwnerNotificationRecipients(ownerUserId, excludeUserId = null) {
  const recipients = new Set([String(ownerUserId)]);

  const { data: owner } = await supabaseAdmin
    .from('User')
    .select('id, account_type')
    .eq('id', ownerUserId)
    .maybeSingle();

  if (owner?.account_type === 'business') {
    const memberIds = await getTeamMembersWithPermissions(
      ownerUserId,
      ['gigs.manage', 'gigs.post'],
      excludeUserId
    );
    for (const uid of memberIds) recipients.add(uid);
  }

  if (excludeUserId) recipients.delete(String(excludeUserId));
  return Array.from(recipients);
}

const AT_ONCE = 10;
/** Of a business's team, whose phones ring for what comes often: whoever posted the task, and whoever manages its tasks. */
async function ringsFor(gig) {
  const [{ data: row, error }, managers] = await Promise.all([
    supabaseAdmin.from('Gig').select('created_by').eq('id', gig.id).maybeSingle(),
    getTeamMembersWithPermissions(gig.user_id, ['gigs.manage']),
  ]);
  if (error) logger.warn('Who posted a task was not read', { gigId: gig.id, error: error.message });
  return new Set([row?.created_by, gig.user_id, ...managers].filter(Boolean).map(String));
}

/**
 * A task as this viewer may read it: anybody one that is open to all; its poster's side and its helper every one of
 * theirs; whoever it was offered to, that one. isParticipant: the poster's side or the helper.
 */
async function gigForViewer(id, columns, viewerId) {
  const shown = await openToAll(supabaseAdmin.from('Gig').select(columns)).eq('id', id).maybeSingle();
  if (shown.error || !viewerId) return shown;
  const { data, error } = shown.data ? shown
    : await supabaseAdmin.from('Gig').select(columns).eq('id', id).maybeSingle();
  if (error || !data) return { data: null, error };
  const { isPoster, isWorker } = await sideOf(data, viewerId);
  if (isPoster || isWorker) return { data, isParticipant: true };
  if (shown.data) return { data, isParticipant: false };
  const offered = await releasedGigs(columns).eq('id', id).eq('preferred_helper_id', viewerId).maybeSingle();
  return { data: offered.data, error: offered.error, isParticipant: false };
}

/**
 * One notice for a task's poster. For a business everybody who may post or manage its tasks finds it, because nobody signs in
 * as the business. In a big team that is many people for each offer: offers, questions and the like ring only for whoever
 * posted the task and whoever manages its tasks. `ringsAll`: what keeps the work from going on. Never fails its caller.
 * @param {object} gig     the task: id, user_id
 * @param {object} notice  as createNotification takes it, without userId
 */
async function tellPoster(gig, notice, { actorId = null, ringsAll = false } = {}) {
  // Lazy: that file is loaded everywhere, and sends some of these itself.
  const { createNotification } = require('./notificationService');
  try {
    const people = await getGigOwnerNotificationRecipients(gig.user_id, actorId);
    const loud = ringsAll || people.length < 2 ? null : await ringsFor(gig);
    const stored = [];
    for (let i = 0; i < people.length; i += AT_ONCE) {
      stored.push(...await Promise.all(people.slice(i, i + AT_ONCE).map((userId) => createNotification({ ...notice, userId,
        ...(loud && !loud.has(String(userId)) ? { sendPush: false } : {}),
        // The poster's own key stays what it was; everybody else has one of their own.
        ...(notice.idempotencyKey && String(userId) !== String(gig.user_id) ? { idempotencyKey: `${notice.idempotencyKey}:${userId}` } : {}) }))));
    }
    return stored.filter(Boolean);
  } catch (err) {
    logger.warn('A notice for a task\'s poster was not sent', { gigId: gig.id, type: notice.type, error: err.message });
    return [];
  }
}

module.exports = { isPrivateVisit, getGigOwnerAccess, sideOf, getGigOwnerNotificationRecipients, tellPoster, releasedGig, releasedGigs, onlyReleasedGigs, openToAll, withoutPrivateVisits, gigForViewer, withoutInviteAndSeries, withoutRequests };
