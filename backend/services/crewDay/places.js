'use strict';

/**
 * How many homes a day can really take (docs/product/crew-day/README.md, D03). A day never sells more visits than fit.
 *
 *  - The minutes the crew set for one home, its way there included, go into each free stretch of the window. What is left of two stretches is
 *    never added up. A day whose crew said no minutes goes by its places alone. A pilot day opens
 *    only with them (RULES.asked).
 *  - `capacity` on the day is always the number that holds now. The database counts the last place against it under a lock, on however many
 *    servers. When another job takes time away later it goes down, never below the homes that reserved; when the job goes, it comes back.
 *  - Beside it, in `pilot.places`: { known, zone?, wanted?, room?, none?, most?, jobs? }. `known`: the jobs that stood on the calendar when the day opened, which
 *    the crew had before it; only on a pilot day do they count too, since it has one team.
 *    Times of a calendar outside Pantopus (./calendars.js) always count, as they are at that moment. They are never written here: no hours, no name and no id, only the number that
 *    comes of them. `most`: { room, mixes?, alone? }, numbers too, `alone` those for when no other job is left that came later. Such a calendar is gone and took places away: the day goes on with what fitted then and doesn't open wider by itself, until
 *    the crew sets the number again.
 *    `wanted`: the number the crew set. `none`: nobody
 *    new at all, where the day's number can't go as low as it should (a day has one place at least, and never fewer than its minimum).
 *    `mixes`: only where homes take different lengths (./lengths.js); then the most homes of any mix is what fits.
 *    `zone`: only where the crew's main address has another clock than the street: whose hours `known` is in.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const bookings = () => require('./bookings');
const days = () => require('./days');
const lengths = require('./lengths');
const mixes = require('./mixes');
const pilot = require('./pilot');
const rules = require('./rules');
const store = require('./store');
const moved = require('./moved');

const teams = () => require('./teams');
const ofTeam = (day) => teams().on() && Boolean(day.team_id);

const { CrewDayError } = rules;
const LIVE = ['open', 'in_progress'];
// `minutes`: on a pilot day they count from the start, beside its other jobs. `calendar`: other jobs take places away.
// `asked`: a pilot crew has to say them, for a day and for an offer. An app from before the field sends none, and its crew reads the sentence below. What is open already stays as it is.
const RULES = { minutes: true, calendar: true, asked: true };
/** A crew that opens paid days. Without the pilot's limits (./pilot.js) that is every crew: this is what keeps a day from taking more than fits, so it stays. */
const inPilot = (businessUserId) => RULES.minutes && pilot.takesPart(businessUserId);
// Homes that moved to the same hours are one job, known as long as one of those that were there stands.
const keysOf = (job) => (job.ids || [job.id]).map((id) => `${id}:${job.start}-${job.end}`);
const nowOf = (day) => day?.pilot?.places || {};
/** What holds of `most` beside these other jobs: with none of them left, what fitted beside the calendar alone. */
const mostOf = (most, later) => (most?.alone && !inside(later).length ? most.alone : most);
/** Places for somebody new, given how many homes have one. */
const leftOf = (day, committed) => (nowOf(day).none ? 0 : Math.max(0, day.capacity - committed));

/** What takes the team's time that date, but this day itself. Another day of the crew counts unless both have a team and nobody is in both. `within`: other hours than the day's. `asKept`: what is still kept of calendars counts also while they are switched off. */
async function calendarOf(day, { calendars = true, within = day, asKept = false } = {}) {
  if (!RULES.calendar) return { jobs: [], zone: null };
  const { jobs, timezone, main_timezone: main } = await days().jobsFor(day.business_user_id, day.service_date, day.timezone, [], { asKept });
  const team = new Set((day.assigned_user_ids || []).map(String));
  const apart = (job) => job.team?.length && team.size && !job.team.some((id) => team.has(String(id)));
  const others = require('./calendars').others(day, jobs).filter((job) => job.id !== day.id && job.crew_day_id !== day.id && (!job.calendar || calendars));
  // The day of a team goes by what takes that team, its people or its equipment (./teams.js).
  // While teams are switched off a team's own calendar still says nothing about the days of another.
  const elsewhere = (job) => job.calendar && job.team_id && day.team_id && String(job.team_id) !== String(day.team_id);
  const its = ofTeam(day) ? await teams().only(day, others) : others.filter((job) => !apart(job) && !elsewhere(job));
  return { jobs: its.filter((job) => job.start < rules.hhmm(within.window_end) && job.end > rules.hhmm(within.window_start)), zone: timezone === main ? null : timezone };
}
const inside = (jobs) => jobs.filter((job) => !job.calendar);
// What days kept of such calendars before: the id and the hours among `known`, the name and the hours among `jobs`.
const isOutside = { known: (key) => String(key).startsWith('calendar:'), jobs: (job) => /^Busy in .+'s calendar$/.test(String(job?.what)) };
const jobsOf = async (day) => (await calendarOf(day)).jobs;
/** When somebody of this day is busy in a calendar outside Pantopus between these hours, as [{ start, end }]: never whose it is. Throws when that can't be read. */
async function outsideTimes(day, within) {
  if (!require('./calendars').on()) return [];
  return (await calendarOf(day, { within })).jobs.filter((job) => job.calendar).map(({ start, end }) => ({ start, end }));
}

/** This day with such times (`outside`), to show whoever plans it what is free. They move no stop: when the crew comes reads the same for everybody (./dayTime.js). When they can't be read, the day as it is. */
async function withOutside(day) {
  if (!LIVE.includes(day.status)) return day;
  const outside = await outsideTimes(day, day).catch((err) => { logger.warn('crewDay.outside_unread', { crewDayId: day.id, error: err.message }); return []; });
  return outside.length ? { ...day, outside: together(outside) } : day;
}

/** One list of spans without overlaps, in order. */
function together(spans) {
  const out = [];
  for (const span of [...spans].map(({ start, end }) => ({ start, end })).sort((a, b) => a.start.localeCompare(b.start))) {
    const last = out[out.length - 1];
    if (last && span.start <= last.end) last.end = span.end > last.end ? span.end : last.end;
    else out.push(span);
  }
  return out;
}

/** How many homes of this day fit beside these jobs. Agreed extra work takes the time of whole homes. */
function fitting(day, jobs, rows = []) {
  const extra = rows.reduce((sum, b) => sum + (b.extra?.status === 'approved' && Number.isInteger(b.extra.minutes) ? b.extra.minutes : 0), 0);
  const fits = days().homesThatFit(rules.hhmm(day.window_start), rules.hhmm(day.window_end), together([...(day.busy || []), ...jobs]), day.minutes_per_home);
  return Math.max(0, fits - Math.ceil(extra / day.minutes_per_home));
}

/** What the day keeps of its mixes beside these jobs, or null; and how many homes fit, of any mix. */
async function mixed(day, jobs, rows = []) {
  const stretches = days().stretchesOf(rules.hhmm(day.window_start), rules.hhmm(day.window_end), together([...(day.busy || []), ...jobs]));
  const kept = await lengths.workedOut(day, stretches, rows);
  return { mixes: kept, fits: kept ? mixes.mostOf(kept.fit) : fitting(day, jobs, rows) };
}
const withMixes = (kept) => (kept ? { mixes: kept } : {});

const homes = (n) => `${n} ${n === 1 ? 'home' : 'homes'}`;
/** "Only 2 homes of 55 minutes fit that day.", or of any mix where a day has one. */
function onlyFit(fits, minutes, kept, jobs, none = 'No home') {
  const of = kept ? '' : ` of ${minutes} minutes`;
  return `${fits ? `Only ${homes(fits)}${of} ${fits === 1 ? 'fits' : 'fit'} that day${kept ? ', of any length' : ''}.` : `${none}${of} fits that day.`}${because(jobs)}`;
}
const because = (jobs) => (jobs.length ? ` Also on your calendar: ${jobs.map((job) => `${job.what}, ${rules.formatWindow(job.start, job.end)}`).join('; ')}.` : '');
const seen = (jobs) => jobs.slice(0, 5).map(({ what, start, end }) => ({ what, start, end }));

/** For staff who approve a day: whose calendar it is and when they are busy is the crew's alone. */
const crewIsBusy = () => new CrewDayError(409, 'CREW_BUSY', 'Somebody on this crew is busy during part of this day, so it can\'t open as it is. Decline it with a note that asks the crew to check its calendar and change the day.');
/** Before a day opens. What it remembers of the calendar. `reviewed`: staff open it, for the crew. */
async function atOpening(day, { asSent = false, reviewed = false } = {}) {
  const every = inPilot(day.business_user_id) || ofTeam(day);
  if (!day.minutes_per_home) {
    if (every && !asSent) mustSayMinutes(day);
    // Without minutes nothing can be counted beside a calendar outside Pantopus, and the form no longer writes its hours down (./days.js, jobsOn).
    const outside = asSent || !require('./calendars').on() ? [] : (await jobsOf(day)).filter((job) => job.calendar);
    if (outside.length && reviewed) throw crewIsBusy();
    if (outside.length) mustSayMinutes(day, because(outside));
    return {};
  }
  const { jobs: all, zone: other } = await calendarOf(day);
  const zone = other ? { zone: other } : {};
  // Outside the pilot and without a team the crew had its own other jobs in view when it set its number. Times of a calendar outside Pantopus count for everybody.
  const jobs = every ? all : all.filter((job) => job.calendar);
  if (!jobs.length && !every) return { places: { known: inside(all).flatMap(keysOf), ...zone, ...withMixes((await mixed(day, [])).mixes) } };
  const { mixes: kept, fits } = await mixed(day, jobs);
  // An offer that a home chose already: it opens with what it said, and the number goes down by itself.
  if (day.capacity > fits && !asSent && reviewed && jobs.some((job) => job.calendar)) throw crewIsBusy();
  if (day.capacity > fits && !asSent) throw new CrewDayError(422, 'VALIDATION', onlyFit(fits, day.minutes_per_home, kept, jobs), { field: 'capacity' });
  return { places: { known: every ? [] : inside(all).flatMap(keysOf), ...zone, ...withMixes(kept) } };
}
function mustSayMinutes(form, also = '') {
  if (RULES.asked && !form.minutes_per_home) throw new CrewDayError(422, 'VALIDATION', 'Say how many minutes one home takes, your way there included. A day never takes more homes than fit.' + also, { field: 'minutes_per_home' });
}

/**
 * The jobs a day knew when it opened, in today's hours. A crew whose main address has another clock than this street had them counted by that one, so the same job may read
 * another hour now, or stand here for the first time: neither came later, and the day loses no place by it. Only what counted as later then still does. Once: `zone` says it's done.
 */
function knownNow(day, jobs, was) {
  if (!was.known || was.zone) return was.known;
  const [opens, closes] = [rules.hhmm(day.window_start), rules.hhmm(day.window_end)];
  const cameLater = (job) => Boolean(job.before) && job.before.start < closes && job.before.end > opens && ![...keysOf(job), ...keysOf({ ...job, ...job.before })].some((key) => was.known.includes(key));
  return [...new Set([...was.known, ...jobs.filter((job) => !cameLater(job)).flatMap(keysOf)])];
}

/**
 * What the day's number should be now: { capacity, places }; `room`, how many homes fit; and by the hours alone, whether or not its team can go: `mixes` and `byHours`, a number.
 * `how`: { jobs: false } leaves out the crew's other jobs, { calendars: false } the calendars outside Pantopus (./calendars.js); { asKept: true } counts them also while they are switched off.
 */
async function worked(day, how) {
  const [{ jobs: all, zone: other }, rows] = await Promise.all([calendarOf(day, how), store.bookingsByDay([day.id]).then((all) => (all.get(String(day.id)) || []).filter((b) => rules.COMMITTED.includes(b.status)))]);
  const jobs = inside(all);
  const was = nowOf(day);
  // A day from before this was kept: what stands on the calendar now was there.
  const known = ((other ? knownNow(day, jobs, was) : was.known) || (pilot.binds(day) ? [] : jobs.flatMap(keysOf))).filter((key) => !isOutside.known(key));
  // Written once, and only where the clocks differ: every other day stays as it is.
  const zone = was.zone || other;
  const later = all.filter((job) => job.calendar || (how?.jobs !== false && !keysOf(job).some((key) => known.includes(key))));
  const wanted = was.wanted || day.capacity;
  // From here on without the homes that moved and gave their place back (./moved.js).
  for (const b of rows.filter((one) => moved.gone(one, day))) rows.splice(rows.indexOf(b), 1);
  const [here, away] = [rows.filter((b) => b.service_date === day.service_date), rows.filter((b) => b.service_date !== day.service_date)];
  // A home that moved to another date keeps its place in the count, and takes no time here.
  const why = await teams().blocks(day);
  const { mixes: kept, fits } = await mixed(day, later, here);
  const most = mostOf(was.most, later);
  const byHours = Math.min(wanted, most?.room ?? wanted, fits + away.length);
  const room = why ? 0 : byHours;
  const least = Math.max(1, day.commitment === 'conditional' ? day.min_homes : 1);
  const capacity = Math.max(room, rows.length, least);
  const none = capacity > Math.max(room, rows.length);
  // Nobody comes to a team that can't go, of whatever length: not somebody new, nor a home that moved away.
  const keeps = why && kept ? lengths.asTheyAre(kept, day, rows) : lengths.noMoreThan(kept, most?.mixes);
  return { capacity, room, byHours, wanted, later, rows, mixes: kept, places: { known, ...(zone ? { zone } : {}), ...(was.most ? { most: was.most } : {}), ...withMixes(keeps), ...(capacity !== wanted || none ? { wanted, room, ...(none ? { none } : {}), ...(why ? { why } : {}), jobs: seen(inside(later)) } : {}) } };
}

// The database hands an object back with its keys in another order.
const sorted = (_, value) => (value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value);
const same = (a, b) => a.capacity === b.capacity && ['known', 'jobs'].every((key) => JSON.stringify((a.places[key] || []).map((one) => (typeof one === 'string' ? one : [one.what, one.start, one.end]))) === JSON.stringify((b.places[key] || []).map((one) => (typeof one === 'string' ? one : [one.what, one.start, one.end]))))
  && JSON.stringify(a.places.mixes ?? null, sorted) === JSON.stringify(b.places.mixes ?? null, sorted)
  && JSON.stringify(a.places.most ?? null, sorted) === JSON.stringify(b.places.most ?? null, sorted)
  && ['wanted', 'room', 'none', 'zone', 'why'].every((key) => (a.places[key] ?? null) === (b.places[key] ?? null)) && Boolean(a.places.known) === Boolean(b.places.known);

/** This day with the number that holds now, written down where it changed. Before anybody is given a place, and at every run of the clock. */
async function keep(given, how) {
  await moved.ready();
  let day = given;
  for (let left = 4; left > 0; left -= 1) {
    if (!day || day.kind !== 'offer' || !['open', 'in_progress'].includes(day.status) || !day.minutes_per_home || day.service_date < rules.todayIn(day.timezone)) return day;
    /* eslint-disable no-await-in-loop -- again only when somebody else changed the day meanwhile */
    const next = await worked(day, how);
    if (same(next, { capacity: day.capacity, places: nowOf(day) })) return day;
    try {
      const updated = await days().update(day, { capacity: next.capacity, pilot: { ...(day.pilot || {}), places: next.places } });
      if (updated.capacity !== day.capacity) logger.info('crewDay.places_kept', { crewDayId: day.id, from: day.capacity, to: updated.capacity });
      return updated;
    } catch (err) {
      if (err.code !== 'CHANGED') throw err;
      day = await store.getDay(day.id);
    }
    /* eslint-enable no-await-in-loop */
  }
  throw store.unavailable('places', new Error('it kept changing'));
}

const LOOKS = 10;
const TURNS = 4;
const TURN_MS = 250;
/** How long a note that a home is going back counts. It goes within a moment of writing it: one that is still there later was left by a server that stopped in between, and keeps its place. */
const NOTE_MS = 60 * 1000;
/**
 * Whether a home that was written as reserved a moment ago still fits: a job can have come onto the crew's calendar between the number that let it in (keep) and that write, and
 * nothing in the database ties the two together. Asked before its card or anybody is told (./bookings.js, place).
 *
 *  - Only this home can be the one that goes. Whoever reserved before it counts first, and a job that comes after this look takes nobody's place, as ever.
 *  - Two that were written at once see each other. Who goes writes that on the day first (`pilot.stepping_back`), and only over what it read: so for one place too few, one goes. The
 *    one that said yes later has the first turn at it; the other waits a moment. A home that said yes before its day was open counts from that yes.
 *  - Places kept for homes of the day's group that have no visit yet are taken, as the database counts them (./moved.js, kept), by their number and not by their lengths. Not against
 *    one of that group: each of them had a place kept, and whoever gets its visit first stays.
 *  - A calendar outside Pantopus counts with what was read of it last, as in the first number. What can't be read at all sends nobody away: then the number that let it in holds.
 *    Only kept places that can't be read count as none, and the look goes on.
 */
async function stillFits(dayId, home) {
  try {
    for (let look = 1; look <= LOOKS; look += 1) {
      /* eslint-disable no-await-in-loop -- again only while another home is deciding, or when somebody changed the day */
      const day = await store.getDay(dayId);
      if (!day.minutes_per_home || !LIVE.includes(day.status)) return true;
      const [now, kept] = await Promise.all([worked(day), home.reservation_id ? 0 : moved.kept(day.id).catch((err) => { logger.warn('crewDay.kept_places_unread', { crewDayId: dayId, error: err.message }); return 0; })]);
      const at = (b) => Date.parse(b.quote_accepted_at);
      const said = (b) => Date.parse(b.consent_at || b.quote_accepted_at);
      const open = (b) => b.status === 'booked' && !b.hold_state && !b.hold_claimed_at && !b.invoice_id;
      const leaving = (day.pilot?.stepping_back || []).filter((one) => Date.now() - (one.noted || 0) < NOTE_MS && now.rows.some((b) => b.id === one.id && at(b) === one.at && open(b)));
      const others = now.rows.filter((b) => b.id !== home.id && !leaving.some((one) => one.id === b.id));
      const fits = (beside) => beside.length + kept < now.room && lengths.beside(now.places.mixes, day, beside, home);
      if (fits(others)) return true;
      if (look <= TURNS && fits(others.filter((b) => !(open(b) && said(b) > said(home))))) {
        await new Promise((resolve) => { setTimeout(resolve, TURN_MS); });
      } else {
        const wrote = await days().update(day, { pilot: { ...(day.pilot || {}), stepping_back: [...leaving, { id: home.id, at: at(home), noted: Date.now() }] } }).catch((err) => { if (err.code !== 'CHANGED') throw err; return null; });
        if (wrote) return false;
      }
      /* eslint-enable no-await-in-loop */
    }
  } catch (err) {
    logger.warn('crewDay.second_look_unread', { crewDayId: dayId, error: err.message });
  }
  return true;
}

/**
 * The crew sets another number on a day that is open: { capacity, pilot }, or nothing when it is the number that stands. `minutes`: what the longest kind of home
 * takes from now on, when that changes with it: then the number that stands has to fit as well. `options`: its kinds from now on. `said`: whether the crew sent a number. `picked`: whether its app
 * says that this one was picked: then it is the crew's own from now on, also where it stands already because something else takes time away.
 */
async function change(given, capacity, minutes = given.minutes_per_home, options = given.price_options, { said = false, picked = false } = {}) {
  // On a day that mixes lengths any other length can be too long for the number that stands.
  const longer = minutes > (given.minutes_per_home || 0) || (Boolean(lengths.kept(given)) && lengths.changed(given, { ...given, minutes_per_home: minutes, price_options: options }));
  // The number that stands, sent again, is a number the crew set where a calendar's end had kept it (`most`).
  const again = (said && Boolean(nowOf(given).most)) || (picked && Boolean(nowOf(given).wanted));
  if (!minutes || (capacity === given.capacity && !longer && !again)) return { capacity };
  const day = { ...given, minutes_per_home: minutes, price_options: options };
  const { later } = await worked(day);
  const rows = (await store.bookingsByDay([day.id])).get(String(day.id)).filter((b) => moved.holds(b, day));
  const now = await mixed(day, later, rows.filter((b) => b.service_date === day.service_date));
  const fits = now.fits + rows.filter((b) => b.service_date !== day.service_date).length;
  // Fewer than before is always possible.
  if ((capacity > day.capacity || longer) && capacity > fits) throw new CrewDayError(422, 'VALIDATION', onlyFit(fits, day.minutes_per_home, now.mixes, later, 'No other home'), { field: 'capacity' });
  if (capacity === day.capacity && !again) return { capacity };
  const { wanted: _wanted, room: _room, none: _none, why: _why, most: _most, jobs: _jobs, ...rest } = nowOf(day);
  return { capacity, pilot: { ...(day.pilot || {}), places: rest } };
}

/** The day as it would stand if nobody were busy in a calendar outside Pantopus (./calendars.js), and `lost`: how many homes fewer fit because somebody is. */
async function withoutCalendars(day) {
  const [now, free] = await Promise.all([worked(day), worked(day, { calendars: false })]);
  return { day: { ...day, capacity: free.capacity, pilot: { ...(day.pilot || {}), places: free.places } }, lost: Math.max(0, free.room - now.room) };
}

/**
 * A calendar outside Pantopus is about to go. An open day with a time of it inside its hours goes on with what fits by the hours now (`most`), also while another job covers the same time
 * or the day's team can't go: once that clears, the day doesn't open wider than with the calendar. Answers whether it was written.
 */
async function holdWithout(given, calendarId) {
  // Also while calendars are switched off: this is the last time that anybody can say what it took.
  const day = await keep(given, { asKept: true });
  if (!day?.minutes_per_home || !LIVE.includes(day.status)) return false;
  const now = await worked(day, { asKept: true });
  // Where everything the crew set fits beside it, it took nothing away.
  if (!now.later.some((job) => job.calendar && job.id.startsWith(`calendar:${calendarId}:`)) || (now.byHours >= now.wanted && !now.mixes)) return false;
  const number = (one) => ({ room: one.byHours, ...withMixes(lengths.noMoreThan(one.mixes, mostOf(nowOf(day).most, one.later)?.mixes)) });
  // While another job takes time too, its number is the lower one. Once that job is gone, only what the calendar took stays taken.
  const [most, alone] = [number(now), inside(now.later).length ? number(await worked(day, { asKept: true, jobs: false })) : null];
  await days().update(day, { pilot: { ...(day.pilot || {}), places: { ...now.places, most: { ...most, ...(alone && JSON.stringify(alone) !== JSON.stringify(most) ? { alone } : {}) } } } });
  return true;
}
/** Takes out of every day what it kept of calendars outside Pantopus, ended and past ones too: of one business, or of all. Answers how many days. */
async function forget(businessUserId = null) {
  const found = (await Promise.all([['known', '%calendar:%'], ['jobs', '%Busy in %']].map(([key, like]) => require('./clock').everyRow(() => {
    const query = supabaseAdmin.from('CrewDay').select('id, pilot').like(`pilot->places->>${key}`, like);
    return businessUserId ? query.eq('business_user_id', businessUserId) : query;
  }, 'places_forget')))).flat();
  const keeps = (places) => Object.keys(isOutside).some((key) => (places?.[key] || []).some(isOutside[key]));
  let done = 0;
  for (const id of new Set(found.filter((day) => keeps(day.pilot?.places)).map((day) => day.id))) {
    for (let left = 4; left > 0; left -= 1) {
      /* eslint-disable no-await-in-loop -- once for all, and again only when somebody else changed the day meanwhile */
      const day = await store.getDay(id);
      if (!keeps(nowOf(day))) break;
      const places = { ...day.pilot.places, ...Object.fromEntries(Object.keys(isOutside).filter((key) => day.pilot.places[key]).map((key) => [key, day.pilot.places[key].filter((one) => !isOutside[key](one))])) };
      const { data, error } = await supabaseAdmin.from('CrewDay').update({ pilot: { ...day.pilot, places }, updated_at: new Date().toISOString() }).eq('id', id).eq('updated_at', day.updated_at).select('id').maybeSingle();
      if (error) throw store.unavailable('places_forget', error);
      if (data) { done += 1; break; }
      /* eslint-enable no-await-in-loop */
    }
  }
  return done;
}

/** The day as it is about to be saved, with its kinds or minutes changed: what it keeps, and that whoever reserved still fits. */
async function recount(was, day, rows) {
  const { places, mixes: byHours } = await worked(day);
  if (lengths.changed(was, day)) lengths.mustStillFit(day, byHours, rows);
  const { mixes: _was, ...rest } = nowOf(day);
  return { ...(day.pilot || {}), places: { ...rest, ...withMixes(places.mixes) } };
}

/** For whoever plans the day: why it takes fewer homes than they set, or null. Who is busy in a calendar outside Pantopus is read now, and only while the day is ahead. */
async function view(day) {
  const { wanted, room, none, why, most, jobs: kept = [] } = nowOf(day);
  // No name and no reason: whose calendar went is nobody's business here.
  const stays = most ? 'This day takes no more homes than before until you set another number. Edit the day to do that.' : null;
  if (!wanted) return stays && { wanted: day.capacity, now: day.capacity, text: stays };
  const ahead = LIVE.includes(day.status) && day.service_date >= rules.todayIn(day.timezone);
  // Who is busy is only the reason: a day's page opens without it.
  const outside = ahead ? await jobsOf(day).catch((err) => { logger.warn('crewDay.places_reason_unread', { crewDayId: day.id, error: err.message }); return []; }) : [];
  const jobs = [...kept.filter((job) => !isOutside.jobs(job)), ...seen(outside.filter((job) => job.calendar))];
  return { wanted, now: none ? room : day.capacity,
    text: `You set ${homes(wanted)}. ${room ? `${room} ${room === 1 ? 'fits' : 'fit'} now` : 'None fits now'}.${why ? ` ${why}` : because(jobs)}${stays ? ` ${stays}` : ''} Every home that reserved keeps its visit. Nobody new gets a place that doesn't fit.` };
}

/** Whether a calendar's end keeps this day's number until the crew sets it again. */
const isHeld = (day) => Boolean(nowOf(day).most);

module.exports = { RULES, isHeld, inPilot, leftOf, jobsOf, outsideTimes, withOutside, together, fitting, atOpening, mustSayMinutes, keep, stillFits, holdWithout, forget, change, recount, view, withoutCalendars };
