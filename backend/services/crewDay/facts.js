'use strict';

/**
 * What may be said of a crew's days outside their own page (docs/product/crew-day/README.md): the one read for search, sharing and
 * whoever offers another way to the same work.
 *
 *  - Only days whose crew chose to be found, that take new homes and aren't full, of a crew whose page is on. Any other isn't in the
 *    answer, and nobody is told why.
 *  - A saving is in it only where the crew's own hour isn't worse for it (./worthIt.js).
 *  - Never the street, the place on the map, the reach, a home, how many joined, or anything of the crew's route. A day's own title
 *    names its street, so it isn't in here either.
 *  - `until`: by then at the latest it has to be read anew. Nobody keeps it, and it goes into no index of a search engine.
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const rules = require('./rules');
const store = require('./store');
const publicly = require('./publicly');
const compare = require('./compare');

const MOST = 20;
const LOOKED_AT = 200;
const UUID = /^[0-9a-f-]{36}$/i;

/** The next of the times at which what the public reads changes, or the end of booking if that is sooner. */
function untilOf(day, now) {
  const last = DateTime.fromMillis(publicly.lastTime(day.timezone, now), { zone: day.timezone });
  const next = last.hour < 12 ? last.set({ hour: 17 }) : last.plus({ days: 1 }).set({ hour: 9 });
  const ends = [next.toMillis(), Date.parse(day.booking_closes_at), ...(!day.confirmed_at && day.decide_by ? [Date.parse(day.decide_by)] : [])];
  return new Date(Math.min(...ends)).toISOString();
}

async function factsOf(day, rows, crew, paid, now) {
  const reads = require('./reads');
  const offer = reads.offer(day);
  const lowest = offer.price_from && day.price_options.find((one) => one.id === offer.price_from.id);
  // A comparison that can't be read is left out, as on the day's own page.
  const both = await compare.outside(day, { lowest, rows, crewName: crew.name });
  const goes = publicly.goesAhead(day, publicly.lastTime(day.timezone, now));
  return {
    code: day.share_code, url: rules.webUrl(`/crew-day/${day.share_code}`), title: `${offer.service_label} in ${offer.city}`, service: offer.service, service_label: offer.service_label, city: offer.city, region: offer.region,
    date: day.service_date, date_text: offer.date_text, window_text: offer.window_text, timezone: day.timezone, tax_included: offer.tax_included,
    price_from: lowest ? { label: lowest.label, price_cents: lowest.price_cents } : null, compare: both.compare, by_itself: both.by_itself && { kind: both.by_itself.kind, label: both.by_itself.label, path: both.by_itself.path, total_cents: both.by_itself.total_cents },
    status: publicly.forNew(day, rows, now), min_homes: goes ? null : day.min_homes, decide_by_text: goes ? null : offer.decide_by_text, book_by_line: reads.bookBy(day, goes),
    crew: { business_user_id: crew.business_user_id, name: crew.name, username: crew.username }, paid_open: paid.open, read_at: new Date(now).toISOString(), until: untilOf(day, now),
  };
}

/** The same with each day beside it, for ./reads.js alone: [{ day, facts }]. */
async function read({ businessId = null, codes = null, near = null, service = null, limit = 10 } = {}) {
  if ((!businessId && !codes && !near) || (businessId && !UUID.test(String(businessId))) || (service && !rules.SERVICES[service])) return [];
  const good = codes?.map(String).filter((code) => rules.SHARE_CODE_PATTERN.test(code)).slice(0, LOOKED_AT);
  if ((good && !good.length) || (near && !near.points?.length)) return [];
  const now = Date.now();
  let query = supabaseAdmin.from('CrewDay').select('*').eq('kind', 'offer').eq('status', 'open').eq('discoverable', true).gt('booking_closes_at', new Date(now).toISOString()).order('service_date').order('id').limit(LOOKED_AT);
  if (businessId) query = query.eq('business_user_id', businessId);
  if (good) query = query.in('share_code', good);
  if (service) query = query.eq('service', service);
  const { data, error } = await query;
  if (error) throw store.unavailable('facts', error);
  const { isTaking } = require('./bookings');
  const reaches = (day, point) => (near.meters ? rules.distanceMeters({ latitude: day.center_latitude, longitude: day.center_longitude }, point) <= near.meters : rules.inArea(day, point));
  const days = (data || []).filter((day) => isTaking(day) && (!near || near.points.some((point) => reaches(day, point))));
  if (!days.length) return [];
  const [rowsOf, crews, routes] = await Promise.all([store.bookingsByDay(days.map((day) => day.id)), store.crewFacts(days.map((day) => day.business_user_id)), require('./paidRoutes').view('household')]);
  const rows = (day) => rowsOf.get(String(day.id)) || [];
  const said = days.filter((day) => crews.get(String(day.business_user_id))?.published && !publicly.isFull(day, rows(day), now) && publicly.forNew(day, rows(day), now).key !== 'closed').slice(0, Math.min(MOST, Math.max(1, limit)));
  return Promise.all(said.map(async (day) => ({ day, facts: await factsOf(day, rows(day), crews.get(String(day.business_user_id)), require('./pilot').within(routes, 'household', day), now) })));
}

/** For search, sharing and another way to the same work: { businessId | codes | near: { points, meters? }, service?, limit? } → the days, soonest first. */
const approved = async (asked) => (await read(asked)).map((one) => one.facts);

module.exports = { approved, read, untilOf };
