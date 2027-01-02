'use strict';

/**
 * A home that moved to another date (docs/product/crew-day/README.md). It stays a home of its Crew Day, with its price, its card and its own date, but on the day itself it isn't
 * any more: it holds no place there, and the money expected from that day is without it.
 *
 *  - Only once the day goes ahead for sure. Before that every home counts for the minimum, as ever. A day that moved as a whole, for rain or because Pantopus had nobody,
 *    keeps the homes that went with it. One that had left before stays away: its place may be somebody else's by then. `left_day` says so on the visit itself.
 *  - The database counts the places under the day's lock (crew_day_places_taken, 20261231125616). Until it has that function a moved home keeps its place, on every page too:
 *    nobody reads that a place is free and is turned away then. The money and the row go right without it.
 *  - A place that opens this way is given like any other: whoever waits comes first, and homes read it at the two fixed times (./publicly.js). A way back to the day's own date is
 *    open only while a place is there.
 */

const logger = require('../../utils/logger');
const supabaseAdmin = require('../../config/supabaseAdmin');
const pilot = require('./pilot');
const rules = require('./rules');
const store = require('./store');

const NOBODY = '00000000-0000-0000-0000-000000000000';
let known = false;
let missingAt = 0;
let asking = null;
async function ask() {
  const { data, error } = await supabaseAdmin.rpc('crew_day_places_taken', { p_day_id: NOBODY, p_except: NOBODY });
  known = !error && data === 0;
  // Only a clear no is kept for a minute. After anything else the next read asks again.
  if (['PGRST202', '42883'].includes(error?.code)) missingAt = Date.now();
  else if (error) logger.warn('crewDay.moved_unread', { error: error.message });
}
/**
 * Whether the database gives such a place away. Whatever reads a day's homes to count them waits for this first (./store.js, bookingsByDay), so a server that has only
 * just started says the same as every other. Asked until the answer is yes, and by all who wait at once.
 */
async function ready() {
  if (known || Date.now() - missingAt < 60000) return known;
  asking = asking || ask().catch((err) => logger.warn('crewDay.moved_unread', { error: err.message })).finally(() => { asking = null; });
  await asking;
  return known;
}

/**
 * The whole day was moved, or called off: whoever is on another date since then went with it. Once a day is done its dates are cleared (./schedule.js), and
 * only the visits still say who had left by itself (`left`).
 */
const whole = (day) => Boolean(day.proposed_dates) || day.status === 'done' || pilot.calledOff(day);
/** Whether this home left the day by itself. The date it picked last says it, else what was kept when it was offered another one or moved to one it asked for. */
// On a confirmed day newly called off, the database marks every subsequent rain
// participant. Older whole days keep their unmarked participants as before.
const marker = (b) => (b.new_date_choice || b.proposal)?.left_day;
const left = (b, day) => {
  const offDate = Boolean(day?.confirmed_at && b.service_date) && b.service_date !== day.service_date;
  if (offDate && !whole(day)) return true;
  return marker(b) ?? (offDate && day.pilot?.explicit_rain_places === true);
};
/** For whoever writes a home's new date: whether it leaves by itself with it. On the day's own date it is back. */
const leaves = (b, day, date) => date !== day.service_date && (left(b, day) || !whole(day));
/** Whether this home isn't on the day's own date any more. */
const away = (b, day) => Boolean(day?.confirmed_at && b.service_date) && b.service_date !== day.service_date && left(b, day);
/** The same, and its place is somebody else's to take. */
const gone = (b, day) => known && away(b, day);
/** Whether this home has one of the day's places. */
const holds = (b, day) => rules.COMMITTED.includes(b.status) && !gone(b, day);

/** When it moved, as an instant: the home's own pick, the day both agreed on, or the last time anything changed. */
function movedAt(b) {
  const { new_date_choice: pick, proposal } = b;
  if (pick?.date === b.service_date && pick.answered_at) return pick.answered_at;
  const ask = proposal?.date_ask;
  return (ask?.state === 'answered' && ask.offer?.date === b.service_date && ask.closed_at) || b.updated_at;
}
/** Whether it had given its place back by then, for the numbers that change at fixed times. */
const goneBy = (b, day, at) => gone(b, day) && Date.parse(movedAt(b)) <= at;

/** Expected from another date: in no sum of this day until its work is done. From then on it is real money, and stands with the rest. */
const later = (b, day) => away(b, day) && ['booked', 'new_dates', 'on_the_way'].includes(b.status) && !b.started_at;

/** Places that wait for a group's homes: nobody else is shown them. */
async function kept(dayId) {
  const { data, error } = await supabaseAdmin.rpc('crew_day_places_kept', { p_day: dayId });
  if (error) throw store.unavailable('other_days_kept', error);
  return Number(data) || 0;
}

/** Whether this home can come (back) to this date. */
async function hasPlace(day, booking, date) {
  if (date !== day.service_date || booking.service_date === date || !day.confirmed_at || !await ready()) return true;
  if (!away(booking, day) && marker(booking) === false) return true;
  const now = await require('./places').keep(await store.getDay(day.id));
  const rows = (await store.bookingsByDay([day.id])).get(String(day.id)).filter((b) => b.id !== booking.id);
  return require('./places').leftOf(now, rows.filter((b) => holds(b, now)).length) > await kept(now.id);
}

/** A home has just moved: whoever waits for a place gets its price. */
async function placeOpened(day, booking) {
  await ready();
  if (gone(booking, day)) await require('./bookings').offerSpots(day.id).catch((err) => logger.warn('crewDay.waitlist_later', { crewDayId: day.id, error: err.message }));
}

const text = (b, day) => (away(b, day) ? `Moved to ${rules.formatDay(b.service_date)}` : null);
/** What the crew's list says about it. Whatever needs somebody still comes first, and on its own date it reads like any other home. */
function named(state, b, day) {
  if (!later(b, day) || !['Reserved', 'Ready', 'Gate is ready'].includes(state.label) || b.service_date <= rules.todayIn(day.timezone)) return state;
  return { ...state, label: text(b, day), tone: 'info' };
}

/** What the day's money leaves out, whatever became of its card: { homes, customer_total_cents, projected_net_cents, text }, or null. */
function moneyOf(day, rows, shares) {
  const theirs = rows.filter((b) => later(b, day) && b.price_cents).map((b) => shares.get(String(b.id)));
  if (!theirs.length) return null;
  const sum = (key) => theirs.reduce((total, share) => total + share[key], 0);
  return { homes: theirs.length, customer_total_cents: sum('pays_cents'), projected_net_cents: sum('net_cents'),
    text: `${theirs.length === 1 ? '1 home' : `${theirs.length} homes`} moved to another day and ${theirs.length === 1 ? 'isn\'t' : 'aren\'t'} counted here: ${rules.formatMoney(sum('pays_cents'))}.` };
}

module.exports = { ready, left, leaves, away, gone, goneBy, holds, later, kept, hasPlace, placeOpened, text, named, moneyOf };
