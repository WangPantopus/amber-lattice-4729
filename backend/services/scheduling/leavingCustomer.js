'use strict';

/**
 * A customer deletes their account (DELETE /api/users/account). A booking and a waiting request keep only the id of an
 * account, which empties itself with it: the name, email and phone beside it would stay, and read as a guest's.
 *  - endComing: what is still to come ends as if they had cancelled it. The business hears once, without their name.
 *  - forgetCustomer: what they gave goes from all their bookings. What is over stays, with its date and price.
 *  - forgetVotes: their answers in a meeting poll that is still open go; in a closed one they stay, without the name.
 * Only what the account itself booked is theirs. A guest's booking that carries the same email is that guest's and goes
 * on, its emails too; one its host typed in stays as typed, and nothing is emailed by itself any more.
 */

const { randomUUID } = require('node:crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { readAllRows, readByIds } = require('../businessMoney/shared');
const bookingService = require('./bookingService');

const ACTIVE = ['pending', 'confirmed'];
// The notices a booking's hosts got that can name its customer (bookingNotifyService).
const HOST_NOTICES = ['booking_request', 'booking_confirmed', 'booking_rescheduled', 'booking_declined', 'booking_cancelled'];

const coming = (b) => ACTIVE.includes(b.status) && Date.parse(b.start_at) > Date.now();
const checked = ({ error }) => { if (error) throw error; };
const readBookings = (columns, which) => readAllRows((from, to) => which(supabaseAdmin.from('Booking').select(columns, { count: 'exact' }))
  .order('id').range(from, to));

/** Throws at the first that can't be ended. What ended by then stays so, and the next try tells nobody twice. */
async function endComing(userId) {
  // The waiting requests first, so that no time that gets free here is offered to the same person.
  const forgotten = { invitee_name: null, invitee_email: null };
  const requests = (patch) => supabaseAdmin.from('SchedulingWaitlist').update(patch).eq('invitee_user_id', userId);
  checked(await requests({ ...forgotten, status: 'cancelled' }).eq('status', 'waiting'));
  checked(await requests(forgotten));
  const bookings = (await readBookings('id, status, start_at', (q) => q.eq('invitee_user_id', userId))).filter(coming);
  for (const { id } of bookings) {
    /* eslint-disable no-await-in-loop -- a person's few bookings */
    try {
      await bookingService.cancelBooking(id, userId, null, 'invitee', { leaving: true });
    } catch (err) {
      // Ended or begun since it was read: nothing is left to end.
      const { data: now, error } = await supabaseAdmin.from('Booking').select('status, start_at').eq('id', id).maybeSingle();
      if (error || (now && coming(now))) throw err;
    }
    /* eslint-enable no-await-in-loop */
  }
  return bookings.length;
}

/**
 * For once nothing of theirs is to come. Throws when it can't, with everything put back.
 * @param {string|null} email  one they confirmed: bookings their hosts typed in for it
 * @returns {Promise<{ count: number, restore: () => Promise<void> }>} restore: as bookingPlace.forgetAddresses'
 */
async function forgetCustomer(userId, email) {
  const [own, typed] = await Promise.all([
    readBookings('id, invitee_name, invitee_email, invitee_phone, intake_answers, cancel_reason, cancelled_by', (q) => q.eq('invitee_user_id', userId)),
    email ? readBookings('id, status, policy_snapshot', (q) => q.is('invitee_user_id', null).eq('invitee_email', email).eq('created_via', 'manual')) : [],
  ]);
  const had = own.map(({ cancelled_by, ...was }) => was);
  const restore = async () => {
    const results = await Promise.all(had.map(({ id, ...was }) => supabaseAdmin.from('Booking').update(was).eq('id', id)));
    const failed = results.filter((r) => r.error).length;
    if (failed) throw new Error(`${failed} of ${had.length} bookings didn't get their customer back`);
  };
  const update = (some, patch) => readByIds(some.map((b) => b.id), (ids) => supabaseAdmin.from('Booking')
    .update({ ...patch, updated_at: new Date().toISOString() }).in('id', ids));
  try {
    await update(own, { invitee_name: null, invitee_email: null, invitee_phone: null, intake_answers: {} });
    await update(own.filter((b) => b.cancel_reason && b.cancelled_by === userId), { cancel_reason: null });
    for (const booking of typed.filter((b) => ACTIVE.includes(b.status))) {
      had.push({ id: booking.id, policy_snapshot: booking.policy_snapshot });
      // eslint-disable-next-line no-await-in-loop -- a person's few bookings
      await update([booking], { policy_snapshot: { ...booking.policy_snapshot, customer_left: true } });
    }
    await takeNameFromNotices(own);
  } catch (err) {
    await restore().catch(() => {});
    throw err;
  }
  return { count: own.length, restore };
}

/**
 * A vote keeps the name somebody typed, and their account's id with nothing that empties it. One sent with only an email is
 * a guest's and stays. Throws when it can't, with everything put back.
 * @returns {Promise<{ restore: () => Promise<void> }>}
 */
async function forgetVotes(userId) {
  const votes = await readAllRows((from, to) => supabaseAdmin.from('SchedulingPollVote').select('*', { count: 'exact' })
    .eq('voter_user_id', userId).order('id').range(from, to));
  const polls = await readByIds([...new Set(votes.map((v) => v.poll_id))], (ids) => supabaseAdmin.from('SchedulingPoll').select('id, status').in('id', ids));
  const open = new Set(polls.filter((p) => p.status === 'open').map((p) => p.id));
  const restore = async () => { if (votes.length) checked(await supabaseAdmin.from('SchedulingPollVote').upsert(votes)); };
  try {
    await readByIds(votes.filter((v) => open.has(v.poll_id)).map((v) => v.id), (ids) => supabaseAdmin.from('SchedulingPollVote').delete().in('id', ids));
    // The key says whose votes belong together in a poll; a made-up one does too.
    const keys = new Map(votes.filter((v) => !open.has(v.poll_id)).map((v) => [v.poll_id, `left:${randomUUID()}`]));
    for (const [pollId, key] of keys) {
      // eslint-disable-next-line no-await-in-loop -- a person's few polls
      checked(await supabaseAdmin.from('SchedulingPollVote').update({ voter_name: null, voter_user_id: null, voter_key: key })
        .eq('poll_id', pollId).eq('voter_user_id', userId));
    }
  } catch (err) {
    await restore().catch(() => {});
    throw err;
  }
  return { restore };
}

/** The business keeps the notices it got about them, with "A customer" for the name. Each begins with it; one that doesn't goes. */
async function takeNameFromNotices(bookings) {
  const names = new Map(bookings.filter((b) => b.invitee_name?.trim()).map((b) => [b.id, b.invitee_name.trim()]));
  const notices = await readByIds([...names.keys()], (ids) => supabaseAdmin.from('Notification').select('id, title, body, metadata')
    .in('type', HOST_NOTICES).in('metadata->>booking_id', ids));
  for (const { id, title, body, metadata } of notices) {
    const name = names.get(metadata.booking_id);
    if (!`${title} ${body}`.includes(name)) continue;
    const without = body?.startsWith(`${name} `) ? `A customer${body.slice(name.length)}` : null;
    const notice = supabaseAdmin.from('Notification');
    // eslint-disable-next-line no-await-in-loop -- a person's few bookings
    checked(await (without && !`${title} ${without}`.includes(name) ? notice.update({ body: without }) : notice.delete()).eq('id', id));
  }
}

module.exports = { endComing, forgetCustomer, forgetVotes };
