'use strict';

/**
 * When a guest's private link ends (docs/product/crew-day/README.md): 90 days after its visit is over, and never while anything
 * on the visit is open.
 *
 *  - Over is the latest of the visit's day, its payment, its last refund, the end of its report, and its cancellation.
 *  - A link asked for once more lasts 30 days at least. That holds for the new link alone, which only its mailbox has: whoever
 *    asks with somebody's address gives no other link a longer life.
 *  - Nothing is stored for it but when a new link was sent. An ended link opens nothing, and the way back is the same as for
 *    a lost one (./links.js).
 *  - No link ends before NONE_BEFORE, so on the day this goes live nobody loses one.
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const rules = require('./rules');
const store = require('./store');

const { CrewDayError } = rules;
const LASTS_DAYS = 90;
const AGAIN_DAYS = 30;
// At least 90 days after the release that brings this. Later releases leave it as it is.
const NONE_BEFORE = '2027-05-01T12:00:00Z';
const SENT = 'link_sent';
const REFUNDED = 'refunded';

/** Something on it still has to happen or be answered, as far as the visit itself says. */
function isOpen(booking) {
  if (!['paid', ...rules.ENDED].includes(booking.status)) return true;
  if (booking.problem_status === 'open' || require('./giveBack').pending(booking)) return true;
  const { mayAppeal } = require('./cases');
  return mayAppeal(booking, 'household') || mayAppeal(booking, 'crew');
}
async function isDisputed(booking) {
  const payments = (await require('./money').paymentsOf([booking])).get(String(booking.id)) || [];
  return payments.some((p) => p.payment_status === 'disputed');
}

/** The end of the local day `days` after an instant. */
const after = (iso, days, day) => DateTime.fromISO(String(iso), { zone: day.timezone }).plus({ days }).endOf('day');

/** When the link of this number ends, or null while it has no end. `version`: the one in use, or the one just sent. */
async function endOf(booking, day, version = booking.link_version) {
  if (booking.household_user_id || isOpen(booking) || await isDisputed(booking)) return null;
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('kind, data, created_at').eq('booking_id', booking.id).in('kind', [SENT, REFUNDED]).order('created_at', { ascending: false }).limit(200);
  if (error) throw store.unavailable('link_end', error);
  const last = (kind, fits = () => true) => (data || []).find((e) => e.kind === kind && fits(e))?.created_at || null;
  const ends = [rules.windowEndsAt(booking.service_date, booking.window_end, day.timezone), booking.paid_at, booking.problem_resolved_at, booking.cancelled_at, last(REFUNDED)].filter(Boolean).map((at) => after(at, LASTS_DAYS, day));
  const sent = last(SENT, (e) => e.data?.version === version);
  if (sent) ends.push(after(sent, AGAIN_DAYS, day));
  return DateTime.max(DateTime.fromISO(NONE_BEFORE, { zone: day.timezone }), ...ends);
}

/** Refuses a link that was right once and has ended. */
async function mustLast(booking, day, version) {
  const end = await endOf(booking, day, version);
  if (end && end < DateTime.now()) throw new CrewDayError(410, 'LINK_ENDED', 'This link has ended. Enter the email you used, and we\'ll send you a new one.', { title: 'This link has ended' });
}

/** A new link goes out: from here on it has its own 30 days. Throws, so none is sent that would open nothing. */
async function noteSent(booking, version) {
  const { error } = await supabaseAdmin.from('CrewDayEvent').insert({ crew_day_id: booking.crew_day_id, booking_id: booking.id, actor_role: 'system', kind: SENT, data: { version }, visible_to: 'operator' });
  if (error) throw store.unavailable(SENT, error);
}

const dateText = (end) => end.toFormat('LLL d, yyyy');
/** On the page of a visit that is over: how long its link works. Null while it has no end. */
async function text(booking, day) {
  const end = await endOf(booking, day);
  return end && `This private link works until ${dateText(end)}. You can get a new one any time with your email.`;
}
/** In the mail with a new link: null while it has no end. */
async function mailText(booking, day, version) {
  const end = await endOf(booking, day, version);
  if (!end) return null;
  const thirty = end <= after(DateTime.now().toISO(), AGAIN_DAYS, day);
  return `Here is your private link to your visit and its receipt. It works ${thirty ? `for ${AGAIN_DAYS} days` : `until ${dateText(end)}`}.`;
}

module.exports = { endOf, mustLast, noteSent, text, mailText };
