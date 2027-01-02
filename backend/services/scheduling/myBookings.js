'use strict';

/**
 * The bookings a person made, with anyone: GET /api/scheduling/my-bookings (routes/scheduling.js) and the appointment in
 * "Needs you" (ai/needsYouToday.js).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { describeBookings, withoutAddress } = require('./bookingPlace');
const { moneyShown } = require('./bookingMoney');
const bookingService = require('./bookingService');
const { normalizeEmail, schedulingOn } = require('./schedulingShared');

const LIST_MAX = 200;

/**
 * Their bookings, newest start first: by their account, or by exactly their email (stored normalized when booked) once
 * that email is confirmed. Two parameterized queries (no filter-string interpolation), merged and deduped.
 * @param {{ id: string, email?: string, emailConfirmed?: boolean|null }} user  the signed-in person
 * @param {{ from?: string, to?: string, orThrow?: boolean }} [opts]  from, to: only those starting in between.
 *   orThrow: the ones found by email can't be read or checked: fail, instead of leaving them out.
 */
async function bookingsOf(user, { from = null, to = null, orThrow = false } = {}) {
  const email = user.email ? normalizeEmail(user.email) : null;
  const read = (column, value) => {
    let query = supabaseAdmin.from('Booking').select('*').eq(column, value);
    if (from) query = query.gte('start_at', from);
    if (to) query = query.lt('start_at', to);
    return query.order('start_at', { ascending: false }).limit(LIST_MAX);
  };
  const [r1, r2] = await Promise.all([read('invitee_user_id', user.id), email ? read('invitee_email', email) : Promise.resolve({ data: [] })]);
  if (r1.error) throw r1.error;
  if (r2.error && orThrow) throw r2.error;
  // Bookings found only by their email are theirs once that email is confirmed: until then they, and the way to pay
  // one, stay off the list. Asked only when there is one; unanswered, they stay off.
  const byMail = (r2.data || []).some((b) => b.invitee_user_id !== user.id)
    && !(await bookingService.confirmedEmailOf(user).catch((err) => {
      if (orThrow) throw err;
      return null;
    }))
    ? (r2.data || []).filter((b) => b.invitee_user_id === user.id) : r2.data || [];
  const seen = new Set();
  return [...(r1.data || []), ...byMail]
    .filter((b) => (seen.has(b.id) ? false : seen.add(b.id)))
    .sort((a, b) => new Date(b.start_at) - new Date(a.start_at))
    .slice(0, LIST_MAX);
}

// A business's booking as its customer sees it: the business hosts it and makes its changes. Which owner or staff
// member hosts it, booked it for them, cancelled it or proposed a new time stays with the business's team (its
// booking list and detail). The customer's own actions keep their own id.
function customerBookingView(booking, viewerId) {
  if (!booking || booking.owner_type !== 'business') return booking;
  const asBusiness = (id) => (id == null ? null : String(id) === String(viewerId) ? id : booking.owner_id);
  const { new_time_asked: _asked, ...shownToThem } = withoutAddress(booking, viewerId); // the business's own record of it
  return {
    ...shownToThem,
    host_user_id: asBusiness(booking.host_user_id),
    created_by: asBusiness(booking.created_by),
    cancelled_by: asBusiness(booking.cancelled_by),
    proposed_by: asBusiness(booking.proposed_by),
    proposed_host_id: asBusiness(booking.proposed_host_id),
  };
}

/** A booking's money without the way to pay it, across a block. */
const payable = (money, blocked) => (money && blocked ? { ...money, pay_now_text: null } : money || null);

/** Whether each of someone's bookings is with a business across a block, which can't be booked again. Unread, none can. */
async function blocksOf(userId, bookings) {
  if (!bookings.some((b) => b.owner_type === 'business')) return () => false;
  const ids = await require('../blockService').blockedUserIds(userId).catch(() => null);
  return (b) => b.owner_type === 'business' && (!ids || ids.has(b.owner_id));
}

/** My bookings, as the screen lists them. */
async function listMine(user) {
  return shown(user, await bookingsOf(user));
}

/** One of them, by its id, as the list shows it; null when it isn't there. */
async function oneOfMine(user, bookingId) {
  const mine = (await bookingsOf(user)).filter((b) => b.id === bookingId);
  return (await shown(user, mine))[0] || null;
}

async function shown(user, merged) {
  // "Book again" opens the booking page, so each row carries the page's slug while
  // the page is live (null otherwise, and the clients hide the button).
  const pageIds = [...new Set(merged.map((b) => b.page_id).filter(Boolean))];
  const liveSlugs = new Map();
  if (pageIds.length) {
    const { data: pages } = await supabaseAdmin.from('BookingPage').select('id, slug, is_live').in('id', pageIds);
    for (const p of pages || []) if (p.is_live) liveSlugs.set(p.id, p.slug);
  }
  const [money, described, blocked] = schedulingOn()
    ? await Promise.all([moneyShown(merged, 'customer', user.id), describeBookings(merged, { viewer: 'customer', viewerId: user.id }), blocksOf(user.id, merged)]) : [];
  // The new time a business suggested, and the two answers to it (14-ordering-contract.md, section 9).
  const newTimes = await require('./newTime').forBookings(user, merged).catch((err) => {
    logger.warn('booking_new_time.unread', { userId: user.id, error: err.message });
    return null;
  });
  return merged.map((b) => ({
    ...customerBookingView(b, user.id),
    ...(newTimes ? { new_time: newTimes.get(b.id) || null } : {}),
    page_slug: blocked?.(b) ? null : liveSlugs.get(b.page_id) || null,
    ...(money && b.owner_type === 'business' ? { money: payable(money.get(b.id), blocked(b)), ...described.get(b.id) } : {}),
  }));
}

module.exports = { listMine, oneOfMine, bookingsOf };
