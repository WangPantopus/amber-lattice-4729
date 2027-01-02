'use strict';

/**
 * What people hear from an item dispatch (Real-World Dispatch, Stage 2, Sub-Wave 2C). Every notice is sent once (its
 * key) and never throws. None carries a street, an access note, a price under the floor, the floor, or anyone's name
 * before the pickup is booked; an offer turned away under the floor, or taken back, sends nothing to the owner.
 *
 * Links are the engine's own path, /app/dispatch/<id>, which both apps and the web resolve.
 */

const logger = require('../../../utils/logger');
const { money } = require('../../businessMoney/shared');
const coreNotices = require('../notices');

const ICON = '📦';
const link = (dispatchId) => coreNotices.requesterLink(dispatchId);
const titleOf = (dispatch) => String(dispatch.scope_packet?.item_specs?.title || 'your item').slice(0, 80);
const whenOf = (window) => (window?.label ? ` ${window.label}` : '');

async function send(userId, dispatch, notice) {
  if (!userId) return;
  try {
    // eslint-disable-next-line global-require
    await require('../../notificationService').createNotification({
      userId, icon: ICON, context: 'personal', link: link(dispatch.id), metadata: { dispatch_id: dispatch.id }, ...notice,
    });
  } catch (err) {
    logger.warn('dispatch.goods.notice_skipped', { type: notice.type, error: err.message });
  }
}

const toOwner = (dispatch, notice) => send(dispatch.origin_user_id, dispatch, notice);

/** A valid offer waits for the owner's one tap. Says the amount and the time, never who. */
function offerMade(dispatch, invite) {
  const words = { item_sale: `An offer of ${money(invite.quote_cents)}`, item_rent: `A request to rent it for ${money(invite.quote_cents)}`,
    item_borrow: 'Someone would like to borrow it', item_free: 'Someone would like it' }[dispatch.route_mode] || 'Someone is interested';
  return toOwner(dispatch, {
    type: 'dispatch_item_offer',
    title: `Someone wants your ${titleOf(dispatch)}`,
    body: `${words}, pickup${whenOf(invite.proposed_window)}. Approve it or pass.`,
    metadata: { dispatch_id: dispatch.id, invite_id: invite.id },
    idempotencyKey: `dispatch-item-offer:${invite.id}:${invite.terms_digest || ''}`,
  });
}

/** The owner approved an offer on a paid item: the person has a day to put the hold on their card. */
const offerApproved = (dispatch, invite, payBy) => send(invite.candidate_id, dispatch, {
  type: 'dispatch_item_update',
  title: 'Your offer was approved',
  body: `Finish paying for the ${titleOf(dispatch)} to book the pickup. The offer is held for you for 24 hours.`,
  metadata: { dispatch_id: dispatch.id, invite_id: invite.id, pay_by: payBy },
  idempotencyKey: `dispatch-item-approved:${invite.id}:${payBy}`,
});

const ENDED = {
  changed: ['The owner changed this one', (title) => `Your offer on the ${title} ended with the change. Have another look if you still want it.`],
  taken_down: ['This one is no longer available', (title) => `The ${title} was taken down. Thanks for asking.`],
  went_elsewhere: ['This one went to someone else', (title) => `The ${title} is spoken for. Thanks for asking.`],
  declined: ['This one went another way', (title) => `The owner isn't taking your offer on the ${title}. Thanks for asking.`],
  not_paid: ['Your approved offer ran out', (title) => `The ${title} wasn't paid for in time, so it is open to others again.`],
  lapsed: ['Your offer ran out', (title) => `The owner didn't answer about the ${title} in time. You can offer again.`],
};

/** A person's offer ended without them getting the item: a short, kind word, once. `invite`: { id, candidate_id }. */
function offerEnded(dispatch, invite, why) {
  const [title, body] = ENDED[why] || ENDED.went_elsewhere;
  return send(invite.candidate_id, dispatch, {
    type: 'dispatch_item_update',
    title,
    body: body(titleOf(dispatch)),
    metadata: { dispatch_id: dispatch.id, invite_id: invite.id },
    idempotencyKey: `dispatch-item-ended:${invite.id}:${why}:${dispatch.scope_packet?.terms?.version || 1}`,
    sendPush: why !== 'lapsed',
  });
}

/** The pickup is booked: both hear, and now each learns the other's first name. Never the address. */
async function scheduled(dispatch, invite, { ownerName, otherName }) {
  const window = invite.proposed_window;
  await Promise.all([
    send(invite.candidate_id, dispatch, {
      type: 'dispatch_item_update',
      title: "It's yours",
      body: `Pickup${whenOf(window)}, from ${String(ownerName).replace(/\.$/, '')}. The address opens in the app before the pickup time.`,
      metadata: { dispatch_id: dispatch.id, invite_id: invite.id },
      idempotencyKey: `dispatch-item-scheduled:${dispatch.id}:${invite.id}`,
    }),
    toOwner(dispatch, {
      type: 'dispatch_item_update',
      title: 'Pickup booked',
      body: `${otherName} is coming for the ${titleOf(dispatch)}${whenOf(window)}.`,
      metadata: { dispatch_id: dispatch.id, invite_id: invite.id },
      idempotencyKey: `dispatch-item-scheduled-owner:${dispatch.id}:${invite.id}`,
    }),
  ]);
}

/** One side did something the other should know. `to`: 'owner' | 'other'. */
function update(dispatch, to, { key, title, body, sendPush = true }) {
  const userId = to === 'owner' ? dispatch.origin_user_id : dispatch.accepted_fulfiller_id;
  return send(userId, dispatch, {
    type: 'dispatch_item_update', title, body, sendPush,
    idempotencyKey: `dispatch-item-${key}:${dispatch.id}`,
  });
}

/** A problem ended with the item called off, and (a paid one) with the money given back. */
const calledOff = (dispatch, to, { paid }) => update(dispatch, to, { key: 'gave-back', title: 'Called off',
  body: `The ${titleOf(dispatch)} was called off.${paid ? ' Everything paid or held on the card is being given back in full.' : ''}` });

/** Something a person was watching for came up. Quiet: no push during their quiet hours (the notice waits in the app). */
async function watchMatch(want, item) {
  let quiet = false;
  try {
    // eslint-disable-next-line global-require
    quiet = Boolean((await require('../../heldPushes').pushWindow(want.origin_user_id, { fallbackTz: 'America/Los_Angeles' })).until);
  } catch {
    quiet = true;
  }
  const query = String(want.scope_packet?.item_want?.query || 'What you were looking for').slice(0, 60);
  return send(want.origin_user_id, item, {
    type: 'dispatch_item_match',
    title: 'Something you were looking for came up',
    body: `"${query}": a ${titleOf(item)} is up near you${item.area_label ? ` in ${item.area_label.split(',')[0]}` : ''}.`,
    metadata: { dispatch_id: item.id, want_id: want.id },
    idempotencyKey: `dispatch-item-match:${want.id}:${item.id}`,
    sendPush: !quiet,
  });
}

/** A watch ran its 30 days with nothing found. */
const watchEnded = (want) => send(want.origin_user_id, want, {
  type: 'dispatch_item_match',
  title: 'Nothing came up this time',
  body: `Pantopus watched for "${String(want.scope_packet?.item_want?.query || 'it').slice(0, 60)}" for 30 days. Ask again to keep watching.`,
  idempotencyKey: `dispatch-item-watch-ended:${want.id}`,
  sendPush: false,
});

module.exports = { link, titleOf, offerMade, offerApproved, offerEnded, scheduled, update, calledOff, watchMatch, watchEnded, toOwner, send };
