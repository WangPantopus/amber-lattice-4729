'use strict';

/**
 * What may be said of a crew's days outside their own page (docs/product/crew-day/README.md): the one read for search, sharing and
 * whoever offers another way to the same work.
 *
 *  - Only days whose crew chose to be found, that take new homes and aren't full, of a crew whose page is on. Any other isn't in the
 *    answer, and nobody is told why.
 *  - A place that became free is in nobody's list before the homes in line are through.
 *  - Nothing between the crew's page and somebody who blocked it, or whom it blocked, wherever this is asked (`viewerId`).
 *  - Nothing a crew typed for a day goes out as it is: the title and the price's label are ours, and a city that reads like an address is left out.
 *  - A saving is in it only where the crew's own hour isn't worse for it (./worthIt.js).
 *  - Never the street, the place on the map, the reach, a home, how many joined, or anything of the crew's route. A day's own title
 *    names its street, so it isn't in here either.
 *  - `until`: by then at the latest it has to be read anew, and `approved` always does. Whoever shows one later asks `stillGood` first. Nobody
 *    keeps it, and it goes into no index of a search engine.
 *
 * `approved` is the only way in: no day, no row and no home ever leaves this file.
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const rules = require('./rules');
const store = require('./store');
const publicly = require('./publicly');
const compare = require('./compare');
const fits = require('./fits');
const scopes = require('./scopes');
const { blockedUserIds } = require('../blockService');

const MOST = 20;
const LOOKED_AT = 200;
const UUID = /^[0-9a-f-]{36}$/i;

const STREET = /\b(street|avenue|road|lane|drive|loop|court|circle|st|ave|rd|ln|dr|ct)\.?$/i;
/** The city as the crew typed it, or null when it has a number in it, names the day's street, or ends like one. */
function cityOf(day) {
  const city = String(day.city || '').trim();
  const street = String(day.street_label || '').trim().toLowerCase();
  return !city || city.length > 40 || !/^[\p{L}][\p{L} .'-]*$/u.test(city) || STREET.test(city) || (street && city.toLowerCase().includes(street)) ? null : city;
}
/** Which homes a price is for, in our words: from the crew's answers or the usual labels, never the label it typed. */
function labelOf(option, service) {
  const takes = fits.takesOf(option, service) || {};
  const words = scopes.questions(service).flatMap(({ key, options }) => (takes[key] || []).slice(0, 2).map((value) => scopes.words(service, key, value))).filter(Boolean).slice(0, 3).join(', ');
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Lowest price';
}

/** The next of the times at which what the public reads changes, or the end of booking if that is sooner. */
function untilOf(day, now) {
  const last = DateTime.fromMillis(publicly.lastTime(day.timezone, now), { zone: day.timezone });
  const next = last.hour < 12 ? last.set({ hour: 17 }) : last.plus({ days: 1 }).set({ hour: 9 });
  const ends = [next.toMillis(), Date.parse(day.booking_closes_at), ...(!day.confirmed_at && day.decide_by ? [Date.parse(day.decide_by)] : [])];
  return new Date(Math.min(...ends)).toISOString();
}

async function factsOf(day, rows, crew, paid, now, compared) {
  const reads = require('./reads');
  const offer = reads.offer(day);
  const lowest = offer.price_from && day.price_options.find((one) => one.id === offer.price_from.id);
  // A comparison that can't be read is left out, as on the day's own page.
  const both = await compared(day, { lowest, rows, crewName: crew.name });
  const city = cityOf(day);
  const goes = publicly.goesAhead(day, publicly.lastTime(day.timezone, now));
  return {
    code: day.share_code, url: rules.webUrl(`/crew-day/${day.share_code}`), title: city ? `${offer.service_label} in ${city}` : offer.service_label, service: offer.service, service_label: offer.service_label, city, region: /^[\p{L} ]{2,40}$/u.test(day.state || '') ? day.state : null,
    date: day.service_date, date_text: offer.date_text, window_text: offer.window_text, timezone: day.timezone, tax_included: offer.tax_included,
    price_from: lowest ? { label: labelOf(lowest, day.service), price_cents: lowest.price_cents, ...(lowest.price_convention ? { price_convention: lowest.price_convention } : {}) } : null, compare: both.compare, by_itself: both.by_itself && { kind: both.by_itself.kind, label: both.by_itself.label, path: both.by_itself.path, total_cents: both.by_itself.total_cents },
    status: publicly.forNew(day, rows, now), min_homes: goes ? null : day.min_homes, decide_by_text: goes ? null : offer.decide_by_text, book_by_line: paid.open ? reads.bookBy(day, goes) : null,
    crew: { business_user_id: crew.business_user_id, name: crew.name, username: crew.username }, paid_open: paid.open, read_at: new Date(now).toISOString(), until: untilOf(day, now),
  };
}

/**
 * For search, sharing and another way to the same work: { businessId | codes | near: { points, meters? }, service?, limit?, viewerId? } → the
 * days, soonest first. `viewerId`: who is looking, where somebody is signed in.
 */
async function approved({ businessId = null, codes = null, near = null, service = null, limit = 10, viewerId = null } = {}) {
  if ((!businessId && !codes && !near) || (businessId && !UUID.test(String(businessId))) || (service && !rules.SERVICES[service])) return [];
  const good = codes?.map(String).filter((code) => rules.SHARE_CODE_PATTERN.test(code)).slice(0, LOOKED_AT);
  if ((good && !good.length) || (near && !near.points?.length)) return [];
  const now = Date.now();
  let query = supabaseAdmin.from('CrewDay').select('*').eq('kind', 'offer').eq('status', 'open').eq('discoverable', true).gt('booking_closes_at', new Date(now).toISOString()).order('service_date').order('id').limit(LOOKED_AT);
  if (businessId) query = query.eq('business_user_id', businessId);
  if (good) query = query.in('share_code', good);
  if (service) query = query.eq('service', service);
  if (near) {
    // Only the days that could reach: a crew far away never takes the place of one nearby.
    const reach = near.meters || rules.RADIUS_M.max;
    const [lats, lons] = [near.points.map((point) => point.latitude), near.points.map((point) => point.longitude)];
    const [up, along] = [reach / 111000, reach / (111000 * Math.max(0.2, Math.cos((Math.max(...lats.map(Math.abs)) * Math.PI) / 180)))];
    query = query.gte('center_latitude', Math.min(...lats) - up).lte('center_latitude', Math.max(...lats) + up).gte('center_longitude', Math.min(...lons) - along).lte('center_longitude', Math.max(...lons) + along);
  }
  const { data, error } = await query;
  if (error) throw store.unavailable('facts', error);
  const { isTaking, offeredFromLine } = require('./bookings');
  // A block that can't be read lets nothing through: this throws.
  const blocked = new Set([...(viewerId ? await blockedUserIds(viewerId) : [])].map((id) => String(id).toLowerCase()));
  const reaches = (day, point) => (near.meters ? rules.distanceMeters({ latitude: day.center_latitude, longitude: day.center_longitude }, point) <= near.meters : rules.inArea(day, point));
  const days = (data || []).filter((day) => isTaking(day) && !blocked.has(String(day.business_user_id).toLowerCase()) && (!near || near.points.some((point) => reaches(day, point))));
  if (!days.length) return [];
  const most = Math.min(MOST, Math.max(1, limit));
  const routes = await require('./paidRoutes').view('household');
  const said = [];
  // A few more than are asked for at a time: their homes are read only to know whether they are full.
  for (let i = 0; i < days.length && said.length < most; i += most * 2) {
    const some = days.slice(i, i + most * 2);
    const [rowsOf, crews] = await Promise.all([store.bookingsByDay(some.map((day) => day.id)), store.crewFacts(some.map((day) => day.business_user_id))]); // eslint-disable-line no-await-in-loop
    for (const day of some) {
      const [rows, crew] = [rowsOf.get(String(day.id)) || [], crews.get(String(day.business_user_id))];
      // Who came from the line holds the freed place, with a price or while the crew still works one out.
      // eslint-disable-next-line no-await-in-loop -- days that somebody asks about
      const inLine = rows.some((b) => b.status === 'waitlisted') || await offeredFromLine(rows.filter((b) => rules.ASKING.includes(b.status) && !(b.quote_expires_at && Date.parse(b.quote_expires_at) <= now)).map((b) => b.id)) > 0;
      if (!inLine && crew?.published && !publicly.isFull(day, rows, now) && publicly.forNew(day, rows, now).key !== 'closed') said.push({ day, rows, crew });
    }
  }
  const shown = said.slice(0, most);
  const compared = await compare.outside(shown.map((one) => one.day));
  return Promise.all(shown.map(({ day, rows, crew }) => factsOf(day, rows, crew, require('./pilot').within(routes, 'household', day), now, compared)));
}

/** Whether one may still be shown: after its `until` it has to be asked for again. */
const stillGood = (fact, now = Date.now()) => Boolean(fact?.until) && now < Date.parse(fact.until);

module.exports = { approved, stillGood };
