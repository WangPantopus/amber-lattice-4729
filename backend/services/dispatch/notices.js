'use strict';

/**
 * What people hear from Real-World Dispatch (Stage 2). Every notice is sent once (its key), never throws, and never
 * carries a street, an access note, the requester's name to a business that has not quoted, or anything about a
 * decline: nobody is told when a business passes.
 *
 * A quote arriving is announced by Wave C's own notice (quote_received), and a business whose quote was not chosen
 * hears through Wave C's quote_declined: the dispatch adds no second notice to either.
 *
 * Links are paths both apps and the web resolve: /app/dispatch/<id> for the requester, and
 * /app/businesses/<businessId>/dispatch/<id> for a business's invite or job.
 */

const logger = require('../../utils/logger');

const requesterLink = (dispatchId) => `/app/dispatch/${dispatchId}`;
const businessLink = (businessId, dispatchId) => `/app/businesses/${businessId}/dispatch/${dispatchId}`;
const what = (dispatch) => dispatch.scope_packet?.category_label || 'A request';
const where = (dispatch) => (dispatch.area_label ? ` in ${dispatch.area_label}` : '');

async function toTeam(businessId, notice) {
  try {
    await require('../businessNotifications').notifyBusinessTeam(businessId, { permissions: ['quotes.manage'], icon: '🧰', ...notice });
  } catch (err) {
    logger.warn('dispatch.team_notice_skipped', { type: notice.type, error: err.message });
  }
}

async function toRequester(dispatch, notice) {
  try {
    await require('../notificationService').createNotification({
      userId: dispatch.origin_user_id, icon: '🧰', context: 'personal', link: requesterLink(dispatch.id), metadata: { dispatch_id: dispatch.id }, ...notice,
    });
  } catch (err) {
    logger.warn('dispatch.notice_skipped', { type: notice.type, error: err.message });
  }
}

/** A business was privately asked for a quote. */
const inviteSent = (dispatch, invite) => toTeam(invite.candidate_id, {
  type: 'dispatch_invite',
  title: 'New quote request',
  body: `${what(dispatch)}${where(dispatch)}. Send a quote or pass.`,
  link: businessLink(invite.candidate_id, dispatch.id),
  metadata: { dispatch_id: dispatch.id, invite_id: invite.id, business_id: invite.candidate_id },
  idempotencyKeyPrefix: `dispatch-invite:${invite.id}`,
});

/** A business that had not quoted is told the request needs nothing more of it. */
const released = (dispatch, invite) => toTeam(invite.candidate_id, {
  type: 'dispatch_released',
  title: 'This request was filled',
  body: 'Thanks for looking at it. Nothing else is needed.',
  link: `/app/businesses/${invite.candidate_id}/dashboard`,
  metadata: { dispatch_id: dispatch.id, business_id: invite.candidate_id },
  idempotencyKeyPrefix: `dispatch-released:${invite.id}`,
  sendPush: false,
});

/** Nobody quoted (or, a favor or paid help, nobody said yes) in time. */
const unfilled = (dispatch) => {
  const people = ['favor', 'individual_paid'].includes(dispatch.route_mode);
  // A Crew Day home that was priced and never booked before its day: not "no quotes".
  if (dispatch.route_mode === 'crew_day') {
    return toRequester(dispatch, {
      type: 'dispatch_unfilled', title: "The crew day wasn't booked",
      body: "This wasn't booked for your home in time, so it was closed. Nothing was charged. You can ask again any time.",
      idempotencyKey: `dispatch-unfilled:${dispatch.id}`,
    });
  }
  return toRequester(dispatch, {
    type: 'dispatch_unfilled',
    title: people ? 'Nobody could take this one' : 'No quotes came in',
    body: people
      ? `Nobody nearby could take it in time.${dispatch.route_mode === 'individual_paid' ? ' Your card hold was released.' : ''} You can ask a business or post an ask.`
      : 'Nobody could take this one in time. You can ask others or post an ask.',
    idempotencyKey: `dispatch-unfilled:${dispatch.id}`,
  });
};

/** A notice to one person about a dispatch they help with (a favor, paid help): its link opens the dispatch. */
async function toPerson(userId, dispatch, notice) {
  try {
    await require('../notificationService').createNotification({
      userId, icon: '🤝', context: 'personal', link: requesterLink(dispatch.id), metadata: { dispatch_id: dispatch.id }, ...notice,
    });
  } catch (err) {
    logger.warn('dispatch.notice_skipped', { type: notice.type, error: err.message });
  }
}

module.exports = { requesterLink, businessLink, inviteSent, released, unfilled, toTeam, toRequester, toPerson, what, where };
