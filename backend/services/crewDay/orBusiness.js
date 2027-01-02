'use strict';

/**
 * A Crew Day beside a request to one business for the same work ("Ask Sam first. Compare a Thursday crew if that costs less"): what such a day
 * costs near this home, for the card in Ask (ai/dispatchTools.js), and the word to somebody who ends up with both.
 *
 * Comparing books nothing and tells nobody. Neither of the two ends the other by itself: whoever gets one of them while the other still goes on is
 * told once, with the way to close it (`reserved`, `jobTaken`). Which belongs to which is read afresh each time: the same person, the same home
 * and the same kind of work.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const rules = require('./rules');
const store = require('./store');

const WEEKDAYS = Object.freeze(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);
// Mending or replacing isn't what a crew goes from home to home for.
const MENDS = /\b(repair\w*|replac\w*|install\w*|leak\w*|broken|fix\w*|re-?attach\w*|fell|falling|sagging|guards?)\b/i;
// Where a request for that kind of work is one that a Crew Day does, by its own words.
const DONE_BY_CREWS = {
  gutters: [['gutter_cleaning', /./]],
  landscaping: [['leaf_cleanup', /\b(leaf|leaves)\b/i]],
  roofing: [['roof_moss', /\bmoss\b/i]],
  pressure_washing: [['pressure_washing', /./]],
  cleaning: [['window_washing', /\bwindows?\b/i]],
  handyman: [['holiday_lights', /\b(holiday|christmas) lights\b/i]],
};

/** The Crew Day service this request is for, or null. */
function serviceOf(category, words) {
  const text = String(words || '');
  if (MENDS.test(text)) return null;
  return (DONE_BY_CREWS[category] || []).find(([, says]) => says.test(text))?.[0] || null;
}
const wordsOf = ({ scope_packet: packet }) => [packet?.prompt, packet?.summary].filter(Boolean).join(' ');

const weekdayOf = (date) => WEEKDAYS[(new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7];

/**
 * The Crew Day with the lowest price that this home could book now, on that day of the week: { code, text, less } or null for none.
 * @param {{ userId: string, homeId: string, service: string|null, weekday: string, paidCents: number|null }} asked  `paidCents`: what they paid last time
 * @throws when it can't be read
 */
async function compare({ userId, homeId, service, weekday, paidCents }) {
  if (!service) return null;
  const home = (await store.myHomes(userId, { strictPoint: true })).find((one) => String(one.id) === String(homeId));
  const paid = await require('./paidRoutes').view('household');
  if (!home?.point || !paid.open) return null;
  const near = (await require('./reads').nearby([home.point], userId, { service, limit: 20 })).filter((card) => weekdayOf(card.service_date) === weekday);
  const open = [];
  for (const card of near) {
    const day = await store.getDay(card.id); // eslint-disable-line no-await-in-loop -- one or two
    if (day && require('./pilot').within(paid, 'household', day, { address_state: home.state }).open) open.push({ card, day });
  }
  const cents = ({ card }) => (card.price_from && !card.price_from.needs_look ? card.price_from.price_cents : Infinity);
  const best = open.sort((a, b) => cents(a) - cents(b) || a.card.service_date.localeCompare(b.card.service_date))[0];
  if (!best) return null;
  const { card, day } = best;
  const price = cents(best);
  const when = `${card.crew?.name || 'A crew'} comes ${rules.formatDay(card.service_date)}, ${card.window_text}`;
  if (price === Infinity) return { code: card.code, less: null, text: `${when}. Its price comes after a look at your home.` };
  const several = (day.price_options || []).length > 1;
  const cost = `${several ? 'From ' : ''}${rules.formatMoney(price)}${card.tax_included ? ' with tax' : card.not_taxed ? ', not taxed' : ', tax not said'}${several ? ', by the kind of home' : ''}`;
  // A price that doesn't say whether tax comes on top can't be set against a sum that was paid: both stand there, without a judgment.
  const whole = card.tax_included || card.not_taxed;
  if (!paidCents) return { code: card.code, less: null, text: `${when}. ${cost}.` };
  if (!whole) return { code: card.code, less: null, text: `${when}. ${cost}. You paid ${rules.formatMoney(paidCents)} last time.` };
  const before = `the ${rules.formatMoney(paidCents)} you paid last time`;
  // Of several prices only the lowest is known to be this low: which one is this home's, its page says.
  const less = price < paidCents;
  return { code: card.code, less, text: `${when}. ${cost}: ${less ? `${several ? 'can be ' : ''}less than` : 'not less than'} ${before}.` };
}

// ── Somebody has both ──────────────────────────────────────────

const tell = (userId, notice) => require('../notificationService').createNotification({ userId, icon: '🧰', context: 'personal', type: 'dispatch_or_crew_day', ...notice });
const later = (what, work) => async (...args) => {
  try {
    await work(...args);
  } catch (err) {
    logger.warn('crewDay.or_business_untold', { what, error: err.message });
  }
};

/** A home took its place on a Crew Day. Its own requests to businesses for the same work go on until the person closes them: they hear which. Never throws. */
const reserved = later('reserved', async (booking, day) => {
  if (!booking?.household_user_id || !booking.home_id) return;
  const { data, error } = await supabaseAdmin.from('Dispatch').select('id, status, scope_packet').eq('origin_user_id', booking.household_user_id).eq('home_id', booking.home_id)
    .eq('dispatch_kind', 'service').neq('route_mode', 'crew_day').in('status', ['routing', 'offers_ready', 'scheduled']).order('created_at', { ascending: false }).limit(10);
  if (error) throw new Error(error.message);
  for (const request of (data || []).filter((row) => serviceOf(row.scope_packet?.category, wordsOf(row)) === day.service)) {
    const booked = request.status === 'scheduled';
    // eslint-disable-next-line no-await-in-loop -- one, seldom two
    await tell(booking.household_user_id, {
      title: booked ? 'You have two visits for the same work' : 'Do you still need quotes?',
      body: `You have a place on the Crew Day of ${rules.formatDay(booking.service_date)}. ${booked ? 'A business is booked for the same work too. If you need only one, call the other off.'
        : 'Your request to a business for the same work is still open. Close it if you need only one.'}`,
      link: `/app/dispatch/${request.id}`, metadata: { dispatch_id: request.id, crew_day_booking_id: booking.id }, idempotencyKey: `dispatch-or-crew:${request.id}:${booking.id}:crew`,
    });
  }
});

/** A business has the job. The same person's place on a Crew Day for the same work, or what they asked its crew, goes on until they leave: they hear so. Never throws. */
const jobTaken = later('job_taken', async (request) => {
  if (request?.dispatch_kind !== 'service' || request.route_mode === 'crew_day' || !request.home_id || !request.origin_user_id) return;
  const service = serviceOf(request.scope_packet?.category, wordsOf(request));
  if (!service) return;
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').select('id, status, service_date, household_user_id, day:crew_day_id(service)').eq('household_user_id', request.origin_user_id)
    .eq('home_id', request.home_id).in('status', rules.LEAVABLE).limit(10);
  if (error) throw new Error(error.message);
  for (const booking of (data || []).filter((row) => row.day?.service === service)) {
    const has = rules.COMMITTED.includes(booking.status);
    // eslint-disable-next-line no-await-in-loop -- one, seldom two
    await tell(request.origin_user_id, {
      title: has ? 'You have two visits for the same work' : 'Do you still need the Crew Day?',
      body: `A business has your job now. ${has ? `You also have a place on the Crew Day of ${rules.formatDay(booking.service_date)}` : `You also asked the crew of ${rules.formatDay(booking.service_date)}`}. If you need only one, you can leave the Crew Day.`,
      link: require('./guests').pagePath(booking), metadata: { dispatch_id: request.id, crew_day_booking_id: booking.id }, idempotencyKey: `dispatch-or-crew:${request.id}:${booking.id}:job`,
    });
  }
});

module.exports = { WEEKDAYS, serviceOf, compare, reserved, jobTaken };
