'use strict';

/**
 * Homes of different lengths on one day (docs/product/crew-day/README.md, D03; the fit itself is ./mixes.js). Off, or where every kind takes
 * the same: a day counts homes, as ever.
 *
 *  - The day keeps which numbers of each kind fit together, in `pilot.places.mixes`: { kinds: [{ options: [id], minutes }], fit: [[2, 0], [1, 1]] },
 *    the shortest kind first. The server works it out where it works out the places (./places.js), and the database looks there under the
 *    lock it takes for a place (crew_day_booking_admit). So two homes at once never get minutes that are there once.
 *  - A home counts as its option's kind; a private price as the shortest kind that is as long as the crew said. Whatever can't be told
 *    counts as the longest. The database goes by the same rule (crew_day_kind).
 *  - Only homes that come in the day's own hours take time there. One that moved away gave its time back: a way back, or to a date where
 *    others of this day are, is open only while the time is there (hasRoom), and the database looks as well.
 *  - In a line a free place goes to the first whom it fits. One that needs longer keeps its rank and comes before anybody new.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const mixes = require('./mixes');
const rules = require('./rules');
const store = require('./store');

const { CrewDayError } = rules;
const on = () => require('./switches').on('mixed_lengths');

// A day is only sold by kind once the database counts by kind: before that it would take as many homes as the shortest kind allows.
let known = false;
let askedAt = 0;
let unread = null;
const NO_FUNCTION = ['PGRST202', '42883'];
// One that doesn't answer counts as one that can't.
const ready = async () => on() && inDatabase().catch(() => false);
/** Whether the database counts by kind. Throws when it didn't answer. */
async function inDatabase() {
  if (known || Date.now() - askedAt < 60000) {
    if (unread) throw unread;
    return known;
  }
  askedAt = Date.now();
  const { data, error } = await supabaseAdmin.rpc('crew_day_kind', { p_mixes: { kinds: [{ options: ['a'], minutes: 10 }, { options: ['b'], minutes: 20 }] }, p_option: 'a', p_lines: [] });
  known = !error && data === 0;
  if (!known) logger.warn('crewDay.lengths_not_in_database', { error: error?.message });
  unread = error && !NO_FUNCTION.includes(error.code) ? store.unavailable('lengths', error) : null;
  if (unread) throw unread;
  return known;
}

// ── Kinds ──────────────────────────────────────────────────────

/** What the crew said one home takes when it set its private price, or null. For the crew alone. */
const saidFor = (booking) => { const said = (booking.line_items || []).find((item) => item.kind === 'quote')?.minutes; return Number.isInteger(said) ? said : null; };

/** The day's kinds by length, the shortest first, three at the most: two that are close count as the longer one. Null when all take the same. */
function kindsOf(day) {
  if (!day.minutes_per_home) return null;
  const kinds = new Map([[day.minutes_per_home, []]]);
  for (const option of day.price_options || []) { const minutes = option.minutes || day.minutes_per_home; kinds.set(minutes, [...(kinds.get(minutes) || []), option.id]); }
  const list = [...kinds].map(([minutes, options]) => ({ options, minutes })).sort((a, b) => a.minutes - b.minutes);
  while (list.length > mixes.MOST_KINDS) {
    const gaps = list.slice(1).map((one, i) => one.minutes - list[i].minutes);
    const at = gaps.indexOf(Math.min(...gaps));
    list.splice(at, 2, { options: [...list[at].options, ...list[at + 1].options], minutes: list[at + 1].minutes });
  }
  return list.length > 1 ? list : null;
}
/** Whether its kinds or their lengths are other ones than before. */
const changed = (was, day) => JSON.stringify([was.minutes_per_home, kindsOf(was)]) !== JSON.stringify([day.minutes_per_home, kindsOf(day)]);
/** Which kind a home counts as: the place in the list. The same rule as crew_day_kind in the database. */
function kindOf(kinds, booking) {
  const said = saidFor(booking);
  const at = said ? kinds.findIndex((kind) => kind.minutes >= said) : kinds.findIndex((kind) => kind.options.includes(booking.option_id));
  return at < 0 ? kinds.length - 1 : at;
}
const countOf = (kinds, rows) => { const counts = kinds.map(() => 0); for (const b of rows) counts[kindOf(kinds, b)] += 1; return counts; };

/** What the day keeps, or null: then it counts homes alone. */
const kept = (day) => day?.pilot?.places?.mixes || null;
const meets = (a, b) => rules.hhmm(a.window_start) < rules.hhmm(b.window_end) && rules.hhmm(a.window_end) > rules.hhmm(b.window_start);
/** Whether a visit is in the day's own hours. One that moved to another date, or to other hours of the same, takes no time there. */
const inside = (day, b) => b.service_date === day.service_date && meets(b, day);
/** The homes that take time in the day's own hours. */
const here = (day, rows) => rows.filter((b) => rules.COMMITTED.includes(b.status) && inside(day, b));

/** What to keep on this day: { kinds, fit }, or nothing. `stretches`: its free minutes. `rows`: its homes, for the extra work they agreed to. */
async function workedOut(day, stretches, rows = []) {
  const kinds = kindsOf(day);
  if (!kinds || !await ready()) return null;
  const longer = here(day, rows).flatMap((b) => {
    const kind = kindOf(kinds, b);
    const extra = b.extra?.status === 'approved' && Number.isInteger(b.extra.minutes) ? b.extra.minutes : 0;
    // One that was longer than any kind already, too.
    const takes = Math.max(kinds[kind].minutes, saidFor(b) || 0) + extra;
    return takes > kinds[kind].minutes ? [{ kind, minutes: takes }] : [];
  });
  return { kinds, fit: mixes.lines(stretches, kinds.map((one) => one.minutes), rules.CAPACITY.max, longer) };
}

/** The same kinds, with room for the homes that are there and for nobody else: the day's team can't go (./teams.js). */
const asTheyAre = (mixed, day, rows) => ({ ...mixed, fit: [countOf(mixed.kinds, here(day, rows))] });

/** The same kinds, and nothing beyond what `held` says, which is from before (./places.js, `most`). Where the crew changed its kinds since, its number of homes alone holds. */
const noMoreThan = (mixed, held) => (mixed && held && JSON.stringify(mixed.kinds.map(({ options, minutes }) => [options, minutes])) === JSON.stringify(held.kinds.map(({ options, minutes }) => [options, minutes])) ? { ...mixed, fit: mixes.both(mixed.fit, held.fit) } : mixed);

/** Which of these homes were asked from the line: a Set of ids. */
async function askedFromLine(askingIds) {
  if (!askingIds.length) return new Set();
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('booking_id').eq('kind', 'waitlisted').in('booking_id', askingIds);
  if (error) throw store.unavailable('offered_spots', error);
  return new Set(data.map((e) => e.booking_id));
}

// ── Places ─────────────────────────────────────────────────────

/** How many more homes a day that mixes lengths can take: [[how many of each kind]], none that another one covers. */
function more(day, rows, homes = here(day, rows)) {
  const { kinds, fit } = kept(day);
  const committed = require('./reads').committedIn(rows, day);
  return day.pilot.places.none ? [] : mixes.left(countOf(kinds, homes), fit, day.capacity - committed);
}
/** The most homes that still fit, or null where the day counts homes alone. */
const leftOn = (day, rows) => (kept(day) ? mixes.mostOf(more(day, rows)) : null);

/** Whether this home fits beside these, by the mixes worked out for the day just now. Where there are none, homes are counted alone (./places.js). */
const beside = (mixed, day, homes, home) => !mixed || mixes.fits(countOf(mixed.kinds, here(day, [...homes, home])), mixed.fit);

/** Which of these homes, one after the other, fit on a day that mixes lengths beside those that reserved: a Set of ids. */
function fitting(day, rows, homes) {
  const { kinds, fit } = kept(day);
  const counts = countOf(kinds, here(day, rows));
  let free = day.pilot.places.none ? 0 : day.capacity - rows.filter((b) => require('./moved').holds(b, day)).length;
  const found = new Set();
  for (const home of homes) {
    const kind = kindOf(kinds, home);
    if (free > 0 && mixes.fits(counts.map((n, i) => n + (i === kind ? 1 : 0)), fit)) { counts[kind] += 1; free -= 1; found.add(String(home.id)); }
  }
  return found;
}

/**
 * Whether this home gets a place on a day that mixes lengths. `asked`: homes from the line that have a price now hold a place. `line`: so does
 * everybody in line whom a place fits.
 */
async function takes(day, booking, { asked = false, line = false } = {}) {
  const { kinds, fit } = kept(day);
  const rows = (await store.bookingsByDay([day.id])).get(String(day.id)).filter((b) => b.id !== booking.id);
  const homes = here(day, rows);
  let taken = rows.filter((b) => require('./moved').holds(b, day)).length;
  if (day.pilot.places.none) return false;
  const counts = countOf(kinds, homes);
  const add = (b) => { counts[kindOf(kinds, b)] += 1; taken += 1; };
  const room = (b) => taken < day.capacity && mixes.fits(counts.map((n, i) => n + (i === kindOf(kinds, b) ? 1 : 0)), fit);
  if (asked || line) {
    const asking = rows.filter((b) => rules.ASKING.includes(b.status));
    const fromLine = await askedFromLine(asking.map((b) => b.id));
    asking.filter((b) => fromLine.has(b.id)).forEach(add);
  }
  if (line) {
    const first = (await require('./line').firstOnes(day.id)).map((b) => b.id);
    const rank = (b) => { const at = first.indexOf(b.id); return at < 0 ? first.length : at; };
    const waiting = rows.filter((b) => b.status === 'waitlisted').sort((a, b) => rank(a) - rank(b) || Date.parse(a.created_at) - Date.parse(b.created_at) || String(a.id).localeCompare(String(b.id)));
    for (const b of waiting) if (room(b)) add(b);
  }
  return room(booking);
}

/** Whether these homes of a day that mixes lengths, reserved already, can all come at this other time: { date, window_start, window_end }. As crew_day_booking_admit in the database. */
async function haveRoom(given, coming, to) {
  if (!kept(given)) return true;
  // What stands on the crew's calendar by now counts for the day's own hours.
  const day = to.date === given.service_date ? await require('./places').keep(given) : given;
  if (!kept(day)) return true;
  const { kinds, fit } = kept(day);
  const ids = new Set(coming.map((b) => String(b.id)));
  const others = (await store.bookingsByDay([day.id])).get(String(day.id)).filter((b) => rules.COMMITTED.includes(b.status) && !ids.has(String(b.id)));
  const at = { service_date: to.date, window_start: to.window_start, window_end: to.window_end };
  if (inside(day, at)) return mixes.fits(countOf(kinds, [...here(day, others), ...coming]), fit);
  const there = others.filter((b) => b.service_date === at.service_date && meets(b, at));
  if (there.length + coming.length < 2) return true;
  const clock = (hhmm) => Number(rules.hhmm(hhmm).slice(0, 2)) * 60 + Number(rules.hhmm(hhmm).slice(3, 5));
  const span = Math.max(...[at, ...there].map((b) => clock(b.window_end))) - Math.min(...[at, ...there].map((b) => clock(b.window_start)));
  return [...there, ...coming].reduce((sum, b) => sum + kinds[kindOf(kinds, b)].minutes, 0) <= Math.max(span, clock(day.window_end) - clock(day.window_start));
}
const hasRoom = (day, booking, to) => haveRoom(day, [booking], to);

/** A private price is only sent for minutes that are there now: else its home would say yes and read that the last place just went. A day that is full altogether says so as ever. */
async function mustFitNow(given, booking, minutes) {
  if (!kept(given)) return;
  const day = await require('./places').keep(given);
  if (!kept(day)) return;
  const asked = { ...booking, line_items: [{ kind: 'quote', minutes }] };
  if (await takes(day, asked)) return;
  const { kinds, fit } = kept(day);
  const homes = here(day, (await store.bookingsByDay([day.id])).get(String(day.id)).filter((b) => b.id !== booking.id));
  const most = kinds.filter((_, i) => mixes.open(countOf(kinds, homes), fit)[i]).pop()?.minutes;
  if (!most || !await takes(day, { ...booking, line_items: [{ kind: 'quote', minutes: most }] })) return;
  throw new CrewDayError(422, 'VALIDATION', `Only a home of up to ${most} minutes still fits on this day. Say ${most} or less, or offer this home another day in a message.`, { field: 'minutes' });
}

/** The homes that are there still have to fit with these lengths. */
function mustStillFit(day, next, rows) {
  if (!next || mixes.fits(countOf(next.kinds, here(day, rows)), next.fit)) return;
  throw new CrewDayError(422, 'VALIDATION', 'The homes that reserved don\'t fit with these minutes.', { field: 'price_options' });
}

// ── What homes read, at the two fixed times (./publicly.js) ────

/** Which kinds still take a home, given who was there: [true | false]. */
const openWith = (day, there) => { const { kinds, fit } = kept(day); return day.pilot.places.none || there.length >= day.capacity ? kinds.map(() => false) : mixes.open(countOf(kinds, there.filter((b) => inside(day, b))), fit); };
/** Whether this option still takes a home, given who was there. */
const openFor = (day, there, optionId) => openWith(day, there)[kindOf(kept(day).kinds, { option_id: optionId })];
/** For a home in line: a place is free, and it is too short for this one. Or null. */
function waitingText(day, there, booking) {
  if (!kept(day) || booking.status !== 'waitlisted') return null;
  const open = openWith(day, there);
  const kind = kindOf(kept(day).kinds, booking);
  return open.some(Boolean) && !open[kind] ? `A shorter place is free. Yours needs ${kept(day).kinds[kind].minutes} minutes, so you keep your place in line.` : null;
}

// ── For the crew ───────────────────────────────────────────────

/** { text } or null: "2 of One story, or one of each, fit now." */
function view(day, rows) {
  if (!kept(day) || !['open', 'in_progress'].includes(day.status)) return null;
  const names = kept(day).kinds.map((kind) => (day.price_options || []).filter((o) => kind.options.includes(o.id)).map((o) => o.label).join(' or ') || `${kind.minutes} minutes`);
  const list = more(day, rows);
  if (!list.length) return { text: 'No more homes fit now.' };
  if (list.length > 3) {
    const most = names.map((name, i) => [Math.max(...list.map((line) => line[i])), name]).filter(([n]) => n);
    return { text: `Up to ${most.map(([n, name]) => `${n} of ${name}`).join(most.length > 2 ? ', or up to ' : ' or up to ')} fit now, or a mix of them.` };
  }
  const each = (line) => names.length > 1 && line.every((n) => n === 1);
  const said = (line) => (each(line) ? 'one of each' : line.map((n, i) => (n ? `${n} of ${names[i]}` : null)).filter(Boolean).join(' and '));
  const one = list.length === 1 && list[0].reduce((sum, n) => sum + n, 0) === 1;
  return { text: `${[...list].sort((a, b) => mixes.mostOf([b]) - mixes.mostOf([a])).map(said).join(', or ')}${list.length > 1 ? ',' : ''} ${one ? 'fits' : 'fit'} now.` };
}

/** The minutes a crew says for a private price: no longer than the day's longest kind, which is what a place was counted for. */
function minutesFor(raw, day, booking) {
  if (raw === undefined || raw === null) return null;
  const minutes = Number(raw);
  if (!Number.isInteger(minutes) || minutes < 10 || minutes > 600) throw new CrewDayError(422, 'VALIDATION', 'Set 10 to 600 minutes for this home.', { field: 'minutes' });
  // Off, a private price counts as its kind, as before.
  if (!day.minutes_per_home || (!on() && !kept(day))) return null;
  if (minutes > day.minutes_per_home) throw new CrewDayError(422, 'VALIDATION', `The longest home on this day takes ${day.minutes_per_home} minutes. Say ${day.minutes_per_home} or less, or change the day's minutes first.`, { field: 'minutes' });
  return minutes === (day.price_options || []).find((o) => o.id === booking.option_id)?.minutes ? null : minutes;
}
const TAKEN_OFF = { crew: 'Taken off by the crew', support: 'Taken off by Pantopus support' };
/** What a home pays for, without what only its crew said. `taken_off_cents`, `taken_off_text`: what is no longer in a line's price. */
const forHome = (items) => (items || []).map(({ minutes: _minutes, scope: _scope, tax_basis: _basis, tax_ref: _ref, again: _again, taken_off: off, ...item }) => ({ ...item, ...(off ? { taken_off_cents: off.cents, taken_off_text: TAKEN_OFF[off.by] } : {}) }));

module.exports = { on, ready, inDatabase, saidFor, kindsOf, changed, kindOf, kept, here, workedOut, asTheyAre, noMoreThan, askedFromLine, beside, fitting, leftOn, takes, haveRoom, hasRoom, mustFitNow, mustStillFit, openWith, openFor, waitingText, view, minutesFor, forHome };
