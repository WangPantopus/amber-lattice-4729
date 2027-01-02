'use strict';

/**
 * Google and Outlook calendars of a crew's people and teams (docs/product/crew-day/README.md, D30). Behind the switch `calendar_sync`, together with teams (./teams.js); off, nothing here
 * reads or refuses anything.
 *
 *  - Kept is from when to when somebody is busy, and nothing else. What it is, where and with whom isn't asked for (./calendarProviders.js), so nobody can read it here.
 *  - Those hours take no new promise: they stand among the crew's other jobs (./days.js, jobsFor), and everything that counts homes or offers a time goes by them. They cancel nothing.
 *  - A calendar that can't be read for now keeps what it said last. Before a day opens or another time is offered it is read anew; when that fails, the crew looks itself and says so.
 *  - Its keys and its times go at once when the person disconnects it or takes Pantopus off over there, when they leave the business or their team ends, and with their account; the last
 *    three also while the switch is off. An open day then goes on with the number it has (./places.js, `most`). While the switch is off the times go as well, and the connection stays.
 *  - A home from the line whose offer doesn't fit any more goes back to its place in the line, without a price, and is asked again when a spot is there. Only on what was read whole and
 *    lately, and only as many as the calendar takes away. Whoever reserved keeps the visit.
 *  - The connection and its sealed keys are in "ConnectedCalendar", whose it is and the busy hours in "CrewDayCalendar".
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const tokenCrypto = require('../posSync/tokenCrypto');
const busy = require('./busy');
const lengths = require('./lengths');
const providers = require('./calendarProviders');
const rules = require('./rules');
const store = require('./store');
const switches = require('./switches');

const days = () => require('./days');
const teams = () => require('./teams');
const bookings = () => require('./bookings');
const { CrewDayError } = rules;
const LIVE = ['open', 'in_progress'];
const TABLE = 'CrewDayCalendar';
const LINKS = 'ConnectedCalendar';
const SELECT = '*, link:calendar_id!inner(id, user_id, provider, status, access_token_enc, refresh_token_enc, updated_at)';
const MINUTE = 60 * 1000;
// Read on its own every five minutes; one that wasn't read for ten is stale. Before a promise it is read anew unless that was within the last minute.
const EVERY_MS = 5 * MINUTE;
const FRESH_MS = 10 * MINUTE;
const NOW_MS = MINUTE;
// How long a reading may take that nobody waits for at a screen (readAnew).
const ANEW_MS = 8 * 1000;
const TELL_MS = 24 * 60 * MINUTE;
// A Crew Day is at most 30 days ahead, and its rain date or another date after that.
const AHEAD_DAYS = 62;
const CONNECT_MS = 10 * MINUTE;
const GOODBYE_MS = 3000;
// A connection that is being made was touched this recently.
const CONNECTING_MS = 2 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRIVACY = 'Pantopus reads your main calendar, and only from when to when you are busy. Never what it is, where, or with whom. Nothing is written into your calendar.';

const on = () => switches.on('calendar_sync') && teams().on();
const nowIso = () => new Date().toISOString();
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, { field });
const refuse = (code, message, extra = {}) => new CrewDayError(409, code, message, extra);
const gone = (message = 'That calendar isn\'t connected any more.') => new CrewDayError(404, 'NOT_FOUND', message);
const sealFor = (id, field) => `crew-day-calendar:${id}:${field}`;
const touching = (a, b) => a.startMs < b.endMs && b.startMs < a.endMs;

// ── What is written down ───────────────────────────────────────

async function rowsOf(businessUserId, { id = null } = {}) {
  const { data, error } = await (id ? supabaseAdmin.from(TABLE).select(SELECT).eq('business_user_id', businessUserId).eq('calendar_id', id) : supabaseAdmin.from(TABLE).select(SELECT).eq('business_user_id', businessUserId))
    .in('link.status', ['active', 'revoked']).order('created_at').order('calendar_id').limit(1000);
  if (error) throw store.unavailable('calendars', error);
  return data;
}
async function byId(id) {
  const { data, error } = await supabaseAdmin.from(TABLE).select(SELECT).eq('calendar_id', id).maybeSingle();
  if (error) throw store.unavailable('calendar', error);
  return data;
}
const within = (row, ms, now = Date.now()) => row.link.status === 'active' && Boolean(row.read_at) && now - Date.parse(row.read_at) < ms;
const stateOf = (row) => (row.link.status !== 'active' ? 'expired' : within(row, FRESH_MS) ? 'current' : 'stale');
const spansOf = (row) => row.busy.map(([from, to]) => ({ startMs: Date.parse(from), endMs: Date.parse(to) }));

/** Those that say something about a day: its team's, and those of its people. A day that names no team goes by all of them, as by every other job. */
function about(day, all, { people = day.assigned_user_ids, team = day.team_id } = {}) {
  const rows = all.filter((row) => row.link.status === 'active');
  if (!day.team_id) return rows;
  const ids = teams().idsOf(people);
  return rows.filter((row) => (row.team_id ? row.team_id === team : ids.includes(String(row.link.user_id))));
}

/** calendar id → whose it is, as the crew says it: "Will", "North". */
async function whose(businessUserId, rows) {
  if (!rows.length) return new Map();
  const ids = [...new Set(rows.filter((row) => !row.team_id).map((row) => row.link.user_id))];
  const [names, { data, error }] = await Promise.all([rows.some((row) => row.team_id) ? teams().names(businessUserId) : new Map(), ids.length ? supabaseAdmin.from('User').select('id, first_name, name').in('id', ids) : { data: [] }]);
  if (error) throw store.unavailable('calendar_names', error);
  const people = new Map(data.map((u) => [String(u.id), (u.first_name || u.name || '').trim()]));
  return new Map(rows.map((row) => [row.calendar_id, (row.team_id ? names?.get(row.team_id) : people.get(String(row.link.user_id))) || 'somebody on your team']));
}
const liveTeams = async (businessUserId) => [...(await teams().names(businessUserId, { live: true })).keys()];
const its = (name) => `${name}'s calendar`;

// ── Reading one ────────────────────────────────────────────────

const openKey = (row, field) => {
  try { return tokenCrypto.decrypt(row.link[`${field}_token_enc`], sealFor(row.calendar_id, field)); } catch (err) {
    // That this server can't open it is no word about the person's yes.
    throw new providers.CalendarError('ours', `a sealed key doesn't open (${err.code || err.message})`);
  }
};
const sealed = (id, keys) => ({ access_token_enc: tokenCrypto.encrypt(keys.access, sealFor(id, 'access')), refresh_token_enc: tokenCrypto.encrypt(keys.refresh, sealFor(id, 'refresh')) });

/** A key that opens the calendar now. Two servers may renew it at once: whoever is refused looks whether the other one has a newer one. */
async function keyFor(row, { renew = false } = {}) {
  if (!renew && Date.parse(row.token_expires_at) > Date.now() + MINUTE) return openKey(row, 'access');
  let keys;
  try {
    keys = await providers.refresh(row.link.provider, openKey(row, 'refresh'));
  } catch (err) {
    // Outlook takes each lasting key once: the other server may be about to write the new one down.
    for (let left = err.kind === 'refused' ? 4 : 0; left > 0; left -= 1) {
      /* eslint-disable no-await-in-loop -- two seconds at most, and only after a refusal */
      const newer = await byId(row.calendar_id);
      if (!newer) break;
      if (newer.link.status === 'active' && newer.link.updated_at !== row.link.updated_at) { row.link = newer.link; return openKey(newer, 'access'); }
      if (left > 1) await new Promise((resolve) => { setTimeout(resolve, 600); });
      /* eslint-enable no-await-in-loop */
    }
    throw err;
  }
  const { data, error } = await supabaseAdmin.from(LINKS).update({ ...sealed(row.calendar_id, keys), updated_at: nowIso() }).eq('id', row.calendar_id).eq('updated_at', row.link.updated_at).select('id, updated_at, refresh_token_enc').maybeSingle();
  if (error) throw store.unavailable('calendar_keys', error);
  if (data) { row.link = { ...row.link, ...data }; await mine(row.calendar_id, { token_expires_at: keys.expiresAt }, same(row)); }
  return keys.access;
}
async function mine(id, fields, also = (q) => q) {
  const { data, error } = await also(supabaseAdmin.from(TABLE).update(fields).eq('calendar_id', id)).select('calendar_id').maybeSingle();
  if (error) throw store.unavailable('calendar_write', error);
  return Boolean(data);
}

/** Only as long as it is the connection it was: another one, or its end, has another `finished`. */
const same = (row) => (q) => (row.finished ? q.eq('finished', row.finished) : q.is('finished', null));

/** Whole, in order and each once; cut where the reading begins and ends. */
function kept(list, from, to) {
  const inside = list.map(([start, end]) => [start < from ? from : start, end > to ? to : end]).filter(([start, end]) => start < end);
  return [...new Map(inside.map((one) => [one.join(), one])).values()].sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
}

/** Reads it now. Answers the row as it stands then, or null when it was disconnected meanwhile. When it can't be read everything stays as it was. */
async function read(row, zone) {
  // The day that runs is read from its start on: it says what stands in the way of the rest of it.
  const [began, from, to] = [nowIso(), DateTime.now().setZone(zone).startOf('day').toUTC().toISO(), DateTime.now().plus({ days: AHEAD_DAYS }).toUTC().toISO()];
  try {
    if (!await mine(row.calendar_id, { tried_at: began })) return null;
    // Between the two writes of ./finish it has no mark yet.
    if (row.link.status !== 'active' || !row.finished) return row;
    const times = async (renew) => providers.busy(row.link.provider, await keyFor(row, { renew }), { from, to, zone });
    const list = await times(false).catch((err) => { if (err.kind !== 'key') throw err; return times(true); });
    const written = await mine(row.calendar_id, { busy: kept(list, from, to), read_at: began }, (q) => same(row)(q).or(`read_at.is.null,read_at.lt.${began}`));
    if (written) await supabaseAdmin.from(LINKS).update({ last_synced_at: began }).eq('id', row.calendar_id).eq('status', 'active');
  } catch (err) {
    if (err.kind === 'refused') {
      // Only the very grant that was refused: another server may have a newer key, or somebody just connected it again.
      const { error } = await supabaseAdmin.from(LINKS).update({ status: 'revoked', access_token_enc: null, refresh_token_enc: null, updated_at: nowIso() }).eq('id', row.calendar_id).eq('updated_at', row.link.updated_at);
      if (error) throw store.unavailable('calendar_over', error);
      await over(await byId(row.calendar_id));
    } else if (err.kind === 'ours') {
      logger.error('crewDay.calendar_ours', { calendarId: row.calendar_id, provider: row.link.provider, error: err.message });
      await require('./notices').calendarKeys(row.link.provider, providers.label(row.link.provider)).catch(() => {});
    } else logger.warn('crewDay.calendar_not_read', { calendarId: row.calendar_id, provider: row.link.provider, error: err.message });
  }
  return byId(row.calendar_id);
}

/**
 * The person took Pantopus off over there. Its times go as well, and they hear once that it isn't counted any more. What fails is done by the next run, which finds the mark still there:
 * it goes last, once the message stands. The message has a key of its own, so two servers write it once. After a day without it nobody tries any more.
 */
async function over(row) {
  if (!row || row.link.status !== 'revoked' || (!row.finished && !row.read_at)) return;
  await holdDays(row);
  if (!await mine(row.calendar_id, { busy: [], read_at: null, token_expires_at: null }, same(row))) return;
  await cleaned(row.business_user_id);
  const told = await require('./notices').calendarOver(row.business_user_id, String(row.link.user_id), { id: row.calendar_id, mark: row.finished, label: providers.label(row.link.provider) }).catch((err) => { logger.warn('crewDay.calendar_over_untold', { calendarId: row.calendar_id, error: err.message }); return false; });
  if (!told && Date.now() - Date.parse(row.link.updated_at) < TELL_MS) return;
  if (!told) logger.error('crewDay.calendar_over_never_told', { calendarId: row.calendar_id });
  await mine(row.calendar_id, { finished: null }, same(row));
}
/** Switched off: nobody asks over there, so nobody would hear that somebody took their yes back. Its times go, its keys stay, and it is read anew once it is switched on. */
async function rest(row) {
  if (!row.read_at && !row.busy.length) return;
  const tries = (waiting.get(row.calendar_id) || 0) + 1;
  // A day that couldn't be written now takes more homes once these times are gone: the next round tries again, and after a few they go all the same.
  if (!await holdDays(row) && tries < REST_TRIES) return void waiting.set(row.calendar_id, tries);
  waiting.delete(row.calendar_id);
  await mine(row.calendar_id, { busy: [], read_at: null }, same(row));
}
const REST_TRIES = 3;
const waiting = new Map();
/** Before the times of this calendar go: the open days ahead that it takes places from go on with the number they have. Answers whether all of them were written. It never keeps a calendar from going. */
async function holdDays(row) {
  if (!row.busy.length) return true;
  const ahead = await teams().comingDays(row.business_user_id).catch((err) => { logger.warn('crewDay.calendar_days_not_held', { calendarId: row.calendar_id, error: err.message }); return null; });
  let all = Boolean(ahead);
  for (const day of ahead || []) {
    /* eslint-disable no-await-in-loop -- a few days */
    for (let left = 3; left > 0; left -= 1) {
      try { await require('./places').holdWithout(left === 3 ? day : await store.getDay(day.id), row.calendar_id); break; } catch (err) {
        if (err.code !== 'CHANGED' || left === 1) { logger.warn('crewDay.calendar_day_not_held', { crewDayId: day.id, error: err.message }); all = false; break; }
      }
    }
    /* eslint-enable no-await-in-loop */
  }
  return all;
}
/** Days from before kept hours, a name and an id of a calendar: they go with it. When that fails, the clock goes through every day again. */
const cleaned = (businessUserId = null) => require('./places').forget(businessUserId).catch((err) => {
  logger.warn('crewDay.calendar_days_not_cleaned', { businessUserId, error: err.message });
  if (businessUserId) Object.assign(cleaning, { owed: true, tries: CLEAN_TRIES });
  return null;
});
// Days from before are looked through once by each server that starts, and again after an ending whose cleaning failed: once a minute, and not for ever.
const CLEAN_TRIES = 30;
const cleaning = { looked: false, owed: false, tries: CLEAN_TRIES };
async function cleanAgain(some) {
  if (!cleaning.tries || !(cleaning.owed || (some && !cleaning.looked))) return;
  if (await cleaned() !== null) return void Object.assign(cleaning, { looked: true, owed: false, tries: CLEAN_TRIES });
  cleaning.tries -= 1;
  if (!cleaning.tries) logger.error('crewDay.calendar_days_never_cleaned', { tried: CLEAN_TRIES });
}

/** These rows, read anew where that is longer ago than `ms`. */
async function lately(businessUserId, rows, ms) {
  if (rows.every((row) => within(row, ms) || row.link.status !== 'active')) return rows;
  const zone = await days().homeZone(businessUserId);
  return (await Promise.all(rows.map((row) => (within(row, ms) || row.link.status !== 'active' ? row : read(row, zone))))).filter(Boolean);
}

// ── What busy hours do ─────────────────────────────────────────

/** Of a business, everything that touches fromMs up to toMs, as jobs for ./days.js: { id, what, startMs, endMs, team_id, team }. */
async function jobs(businessUserId, fromMs, toMs, { asKept = false } = {}) {
  if (!on() && !asKept) return [];
  const rows = await rowsOf(businessUserId);
  const names = await whose(businessUserId, rows);
  return rows.flatMap((row) => spansOf(row).filter((span) => touching(span, { startMs: fromMs, endMs: toMs }))
    .map((span) => ({ id: `calendar:${row.calendar_id}:${span.startMs}`, what: `Busy in ${its(names.get(row.calendar_id))}`, ...span, team_id: row.team_id, team: row.team_id ? [] : [String(row.link.user_id)] })));
}

const ownSpan = (day) => {
  if (!day.service_date || !day.window_start || !day.window_end || !day.timezone) return null;
  try { return busy.spanOf(day.service_date, rules.hhmm(day.window_start), rules.hhmm(day.window_end), day.timezone); } catch { return null; }
};
/** Whether a busy time is the day's own entry in somebody's calendar: exactly its hours. */
function isItself(day, span) {
  const own = ownSpan(day);
  return Boolean(own) && own.startMs === span.startMs && own.endMs === span.endMs;
}

/** The crew's jobs without that entry. */
const others = (day, list) => list.filter((job) => !job.calendar || !isItself(day, job.span));

const lines = (rows, names) => rows.map((row) => ({ id: row.calendar_id, name: names.get(row.calendar_id), read_text: readText(row) }));
/**
 * Before a promise: every calendar of this day is read now. One that can't be stops it, until whoever does it says that they looked themselves (`checked`), which stays on record.
 * So does a busy time of exactly the day's hours while the day isn't open yet: it may be the crew's own note of it, or something else, and only they know. On an open day it is the day.
 * `people`, `team`: only those that come onto the day.
 */
async function mustRead(day, { people, team, checked = false, userId = null } = {}) {
  if (!on()) return;
  const rows = await lately(day.business_user_id, about(day, await rowsOf(day.business_user_id), { people, team }), NOW_MS);
  const unread = rows.filter((row) => !within(row, NOW_MS + 10 * 1000));
  const exactly = LIVE.includes(day.status) ? [] : rows.filter((row) => spansOf(row).some((span) => isItself(day, span)));
  if (!unread.length && !exactly.length) return;
  if (checked !== true) {
    const names = await whose(day.business_user_id, rows);
    const said = (list) => { const all = [...new Set(list.map((row) => its(names.get(row.calendar_id))))]; return { text: all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}` : all[0], many: all.length > 1 }; };
    const [closed, exact] = [unread, exactly].map(said);
    const asks = [unread.length ? `We can't read ${closed.text} right now, so we don't know whether that time is free. Look at it, then say that you did.` : null,
      exactly.length ? `${exact.text} ${exact.many ? 'are' : 'is'} busy at exactly these hours. Is that this Crew Day? If it's something else, pick another time.` : null].filter(Boolean);
    const tick = [unread.length ? 'I looked at the calendar myself.' : null, exactly.length ? 'That busy time is this Crew Day.' : null].filter(Boolean);
    throw refuse(unread.length ? 'CALENDAR_STALE' : 'CALENDAR_SAME', asks.join(' '), { field: 'calendar_checked', tick_text: tick.join(' '), calendars: lines([...new Set([...unread, ...exactly])], names) });
  }
  if (day.id) await store.addEvent({ day, actorUserId: userId, actorRole: 'crew', kind: 'calendar_checked', data: { calendars: unread.length, ...(exactly.length ? { same_hours: exactly.length } : {}) }, visibleTo: 'operator' });
}

/** The calendars that say something about this day, as they are kept. */
const saying = async (day) => (on() ? about(day, await rowsOf(day.business_user_id)) : []);
/** Reads every one of them anew, once, for a yes that nobody taps now. False when there is none, or one doesn't answer in time: whoever it is about is asked then. Nothing is locked meanwhile. */
async function readAnew(day) {
  const rows = await saying(day);
  if (!rows.length) return false;
  const began = Date.now();
  const zone = await days().homeZone(day.business_user_id);
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), ANEW_MS); });
  const now = await Promise.race([Promise.all(rows.map((row) => read(row, zone))), late]).finally(() => clearTimeout(timer));
  return Boolean(now) && now.every((row) => row && row.link.status === 'active' && Date.parse(row.read_at) >= began);
}

/** Refuses when somebody or a team that comes onto this day, or any of it on other `dates`, is busy then. The crew's own other jobs of that day are its own affair. */
async function mustBeFree(day, { people, team, dates = null } = {}) {
  // Whoever comes onto the day of a crew without teams is told apart from nobody: there the hours take places away, as every other job does.
  if (!on() || !(dates || day.team_id)) return;
  const rows = about(day, await rowsOf(day.business_user_id), { people, team });
  if (!rows.length) return;
  const spans = dates ? dates.map((at) => busy.spanOf(at.date, rules.hhmm(at.window_start), rules.hhmm(at.window_end), day.timezone)) : teams().without(ownSpan(day), day);
  const [first] = rows.flatMap((row) => spansOf(row).filter((one) => (dates || !isItself(day, one)) && spans.some((span) => touching(span, one))).map((one) => ({ ...one, row }))).sort((a, b) => a.startMs - b.startMs);
  if (!first) return;
  const names = await whose(day.business_user_id, [first.row]);
  throw refuse('CALENDAR_BUSY', `${its(names.get(first.row.calendar_id))} is busy then, ${when(first, day.timezone)}. ${dates ? 'Offer another time.' : 'Pick somebody else, or free that time first.'}`,
    { field: dates ? 'dates' : first.row.team_id ? 'team_id' : 'assigned_user_ids', user_ids: first.row.team_id ? [] : [String(first.row.link.user_id)] });
}
function when({ startMs, endMs }, zone) {
  const [from, to] = [startMs, endMs].map((ms) => DateTime.fromMillis(ms, { zone }));
  const date = (at) => rules.formatDay(at.toISODate(), { long: true });
  return from.hasSame(to, 'day') ? `${date(from)}, ${rules.formatWindow(from.toFormat('HH:mm'), to.toFormat('HH:mm'))}` : `${date(from)}, ${from.toFormat('h:mm a')} to ${date(to)}, ${to.toFormat('h:mm a')}`;
}

/** This day's calendars, read anew where that wasn't just now. One that can't be read keeps what it said last. */
async function look(day) {
  if (on()) await lately(day.business_user_id, about(day, await rowsOf(day.business_user_id)), NOW_MS);
}

/** Whether what we know of this day's calendars is lately read. Nobody new from the line is asked on less. */
async function known(day) {
  if (!on()) return true;
  return about(day, await rowsOf(day.business_user_id)).every((row) => stateOf(row) === 'current');
}

// ── After something changed outside ────────────────────────────

/** When each of these homes was asked from the line: booking id → time. Only those that were in it. */
async function askedAt(ids) {
  const events = await require('./clock').everyRow(() => supabaseAdmin.from('CrewDayEvent').select('id, booking_id, kind, created_at').in('booking_id', ids).in('kind', ['waitlisted', 'quote_sent', 'quote_requested']), 'calendar_asked');
  const out = new Map();
  for (const id of ids) {
    const list = events.filter((e) => String(e.booking_id) === String(id)).map((e) => ({ ...e, at: Date.parse(e.created_at) })).sort((a, b) => a.at - b.at);
    const line = list.map((e) => e.kind).lastIndexOf('waitlisted');
    if (line >= 0) out.set(String(id), (list[line + 1] || list[line]).at);
  }
  return out;
}

/** One day: homes from the line that hold an offer which the calendar took the time of go back into it, whoever was asked last first. Answers how many. */
async function backInLine(given, rows) {
  if (!about(given, rows).length || !about(given, rows).every((row) => stateOf(row) === 'current')) return 0;
  const places = require('./places');
  const day = await places.keep(given);
  if (!day.minutes_per_home) return 0;
  const free = await places.withoutCalendars(day);
  const mixed = lengths.kept(day) && lengths.kept(free.day);
  // Where homes take different times, a long one may have lost its place while as many homes fit as before.
  if (!free.lost && !mixed) return 0;
  const all = (await store.bookingsByDay([day.id])).get(String(day.id));
  const asking = all.filter((b) => rules.ASKING.includes(b.status) && !(b.quote_expires_at && Date.parse(b.quote_expires_at) <= Date.now()));
  if (!asking.length) return 0;
  const since = await askedAt(asking.map((b) => b.id));
  const offered = asking.filter((b) => since.has(String(b.id))).sort((a, b) => since.get(String(b.id)) - since.get(String(a.id)));
  const committed = all.filter((b) => require('./moved').holds(b, day)).length;
  let gone;
  if (mixed) {
    const inOrder = [...offered].reverse();
    const [still, would] = [day, free.day].map((one) => lengths.fitting(one, all, inOrder));
    gone = offered.filter((b) => would.has(String(b.id)) && !still.has(String(b.id)));
  } else gone = offered.slice(0, Math.max(0, Math.min(free.lost, offered.length - places.leftOf(day, committed))));
  let back = 0;
  for (const home of gone) {
    try {
      /* eslint-disable no-await-in-loop -- a few homes, one after the other */
      // Whoever reserves in this very moment keeps it: then this finds another status and leaves it.
      const again = await bookings().transition(home, rules.ASKING, { status: 'waitlisted', price_cents: null, tax_cents: 0, reply_due_at: null, quote_expires_at: null }, (q) => q.eq('updated_at', home.updated_at));
      back += 1;
      await store.addEvent({ day, booking: again, actorRole: 'system', kind: 'waitlisted', data: { calendar: true }, visibleTo: 'both' });
      await require('./notices').backInLine(day, again).catch(() => {});
      /* eslint-enable no-await-in-loop */
    } catch (err) {
      if (err.code !== 'CHANGED') logger.warn('crewDay.calendar_home_later', { bookingId: home.id, error: err.message });
    }
  }
  return back;
}

/** Every open day ahead of a business, after its calendars were read or one is gone. It goes by how things stand, so whatever fails here is done at the next run. */
async function settle(businessUserId) {
  const [rows, ahead] = await Promise.all([rowsOf(businessUserId), teams().comingDays(businessUserId)]);
  let back = 0;
  for (const day of ahead) {
    // eslint-disable-next-line no-await-in-loop -- a few days
    back += await (async () => { const n = await backInLine(day, rows); if (!n) await require('./places').keep(day); return n; })().catch((err) => { logger.warn('crewDay.calendar_day_later', { crewDayId: day.id, error: err.message }); return 0; });
  }
  return back;
}
const settled = (businessUserId) => settle(businessUserId).catch((err) => { logger.warn('crewDay.calendar_later', { businessUserId, error: err.message }); return 0; });

/** Whoever left the business, and a team that is no more, leave nothing here. */
async function isOver(row) {
  if (!(await days().crewAccess(row.business_user_id, row.link.user_id)).hasAccess) return true;
  if (!row.team_id) return false;
  const { data, error } = await supabaseAdmin.from('CrewDayTeam').select('archived_at').eq('id', row.team_id).maybeSingle();
  if (error) throw store.unavailable('calendar_team', error);
  return !data || Boolean(data.archived_at);
}
/** Once a minute (jobs/crewDayJobs.js): whatever is due is read, by one server each. While the switch is off nothing is read, whatever has to go still goes, and so do the times of every calendar (rest). */
async function run() {
  const due = new Date(Date.now() - EVERY_MS).toISOString();
  // One whose grant was taken back isn't read any more, but it is looked at like the rest: when its person leaves, its hours go too.
  const { data, error } = await supabaseAdmin.from(TABLE).select(SELECT).in('link.status', ['active', 'revoked']).or(`tried_at.is.null,tried_at.lte.${due}`).order('tried_at', { nullsFirst: true }).limit(200);
  if (error && !on()) return {};
  if (error) throw store.unavailable('calendars_due', error);
  const touched = new Set();
  let done = 0;
  const { lanes } = require('./clock');
  const quietly = (step) => (row) => step(row).catch((err) => logger.warn('crewDay.calendar_run_later', { calendarId: row.calendar_id, error: err.message }));
  await lanes(data, quietly(async (row) => {
    if (!await mine(row.calendar_id, { tried_at: nowIso() }, (q) => (row.tried_at ? q.eq('tried_at', row.tried_at) : q.is('tried_at', null)))) return;
    touched.add(row.business_user_id);
    if (await isOver(row)) return void await drop(row);
    if (row.link.status === 'revoked') return void await over(row);
    if (!on()) return void await rest(row);
    const now = await read(row, await days().homeZone(row.business_user_id));
    if (now && within(now, EVERY_MS)) done += 1;
  }), { atOnce: 8, ms: 40 * 1000 });
  await cleanAgain(data.length > 0);
  let back = 0;
  if (on()) await lanes([...touched], async (id) => { back += await settled(id); }, { atOnce: 4, ms: 40 * 1000 });
  // Begun and never finished: nothing was read by it.
  await supabaseAdmin.from(LINKS).delete().eq('status', 'disabled').is('refresh_token_enc', null).lt('created_at', new Date(Date.now() - 60 * MINUTE).toISOString()).in('id', await unfinished());
  return on() ? { calendars_read: done, homes_back_in_line: back } : {};
}
async function unfinished() {
  const { data } = await supabaseAdmin.from(TABLE).select('calendar_id, link:calendar_id!inner(status)').eq('link.status', 'disabled').limit(200);
  return (data || []).map((row) => row.calendar_id);
}

// ── What the crew's pages read ─────────────────────────────────

function readText(row) {
  if (row.link.status !== 'active') return 'Nothing is kept of it';
  if (!row.read_at) return 'Not read yet';
  const minutes = Math.floor((Date.now() - Date.parse(row.read_at)) / MINUTE);
  if (minutes < 1) return 'Read just now';
  if (minutes < 60) return `Read ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `Read ${hours} ${hours === 1 ? 'hour' : 'hours'} ago` : `Read ${Math.floor(hours / 24)} days ago`;
}

/** For ./teams.js: what a planner has to do about an open day because of its calendars: [text]. `visits`: the day's homes. */
function needsOf(day, { rows, names }, visits) {
  const out = [];
  const those = about(day, rows);
  for (const row of those.filter((one) => stateOf(one) !== 'current')) {
    out.push(`${its(names.get(row.calendar_id))} can't be read right now. What it said last still counts. Look at it yourself for this day.`);
  }
  const { wanted, room } = day.pilot?.places || {};
  const reserved = visits.filter((b) => require('./moved').holds(b, day)).length;
  const own = ownSpan(day);
  const first = wanted && own && room < reserved ? those.flatMap((row) => spansOf(row).filter((one) => touching(one, own) && !isItself(day, one)).map((one) => ({ ...one, row }))).sort((a, b) => a.startMs - b.startMs)[0] : null;
  if (first) out.push(`${its(names.get(first.row.calendar_id))} is busy, ${when(first, day.timezone)}. ${reserved} ${reserved === 1 ? 'home' : 'homes'} reserved and ${room || 'none'} ${room > 1 ? 'fit' : 'fits'} beside it. Every one of them keeps its visit: put somebody else on this day, or ask a home about another time.`);
  return out;
}
/** For ./teams.js, once for all days. */
async function context(businessUserId) {
  if (!on()) return null;
  const rows = await rowsOf(businessUserId);
  return { rows, names: await whose(businessUserId, rows) };
}

/** Who reads the page and what they may: { edit, business }. */
async function reader(businessUserId, userId) {
  if (!UUID.test(String(businessUserId || '')) || !(await days().crewAccess(businessUserId, userId)).hasAccess) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that business.");
  return (await days().crewAccess(businessUserId, userId, 'profile.edit')).hasAccess;
}
const isOpen = (key) => providers.open(key) && tokenCrypto.isConfigured();
/** What keeps calendars from being connected, whatever the switch says, for staff (./switchNeeds.js). */
function lacks() {
  const closed = providers.KEYS.filter((key) => !providers.open(key)).map(providers.label);
  const names = [...new Set(providers.KEYS.flatMap(providers.lacking))];
  const text = `${closed.join(' and ')} can't be connected yet: ${names.join(', ')} ${names.length === 1 ? 'isn\'t' : 'aren\'t'} set.`;
  const none = closed.length === providers.KEYS.length;
  return { missing: [...(none ? [text] : []), ...(tokenCrypto.isConfigured() ? [] : ['The key that seals a calendar\'s access is missing (POS_TOKEN_ENCRYPTION_KEY).'])], partly: [...(closed.length && !none ? [text] : []), ...(none ? [] : providers.onlyForTests())] };
}
const mustBeOn = () => { if (!on()) throw new CrewDayError(404, 'NOT_FOUND', 'This isn\'t open yet.'); };

/** GET /business/:id/calendars */
async function page(businessUserId, userId) {
  if (!on()) return pageWhileOff(businessUserId, userId);
  const edits = await reader(businessUserId, userId);
  const isMine = (row) => String(row.link.user_id) === String(userId);
  const [all, live] = await Promise.all([rowsOf(businessUserId), teams().names(businessUserId, { live: true })]);
  const rows = all.filter((row) => edits || isMine(row));
  const names = await whose(businessUserId, rows);
  const told = (row) => {
    const [state, name, label, own] = [stateOf(row), names.get(row.calendar_id), providers.label(row.link.provider), isMine(row)];
    const words = state === 'current' ? { title: 'Up to date', text: 'Its busy times keep new visits away. Visits that are reserved stay.' }
      : state === 'stale' ? { title: 'Can\'t be read right now', text: 'What it said last still counts. Before you open a day we ask you to look at it yourself.' }
        : { title: 'Not connected any more', text: `${label} doesn't let Pantopus read it now. Its busy times are deleted, so they keep no visits away. ${own ? 'Connect it again to have them counted.' : 'Only whoever connected it can connect it again.'}` };
    return { id: row.calendar_id, provider: row.link.provider, label, for: { kind: row.team_id ? 'team' : 'person', id: row.team_id || row.link.user_id, name }, mine: own, state, ...words, read_at: row.read_at, read_text: readText(row),
      can: { refresh: state !== 'expired', connect_again: state === 'expired' && own && isOpen(row.link.provider), disconnect: true } };
  };
  return {
    on: true, can_edit: edits, business_id: String(businessUserId),
    providers: providers.KEYS.map((key) => ({ key, label: providers.label(key), open: isOpen(key), text: isOpen(key) ? `Connect ${providers.label(key)}` : `${providers.label(key)} can't be connected yet.` })),
    calendars: rows.map(told), may_connect: { myself: true, teams: edits ? [...live].map(([id, name]) => ({ id, name })) : [] },
    privacy_text: [PRIVACY, ...staysThere(rows), ...twoAccounts(rows, userId)].join(' '),
  };
}

/** While the switch is off: whoever connected a calendar sees it and can take it away. Nobody else reads anything here, and nothing can be connected. */
async function pageWhileOff(businessUserId, userId) {
  if (!UUID.test(String(businessUserId || ''))) return { on: false };
  const rows = (await rowsOf(businessUserId).catch(() => [])).filter((row) => String(row.link.user_id) === String(userId));
  if (!rows.length) return { on: false };
  const edits = await reader(businessUserId, userId);
  const { data } = await supabaseAdmin.from('CrewDayTeam').select('id, name').eq('business_user_id', businessUserId);
  const names = await whose(businessUserId, rows.filter((row) => !row.team_id));
  return {
    on: true, can_edit: edits, business_id: String(businessUserId), providers: [],
    calendars: rows.map((row) => ({ id: row.calendar_id, provider: row.link.provider, label: providers.label(row.link.provider),
      for: { kind: row.team_id ? 'team' : 'person', id: row.team_id || row.link.user_id, name: (row.team_id ? (data || []).find((team) => team.id === row.team_id)?.name : names.get(row.calendar_id)) || 'your team' },
      mine: true, state: stateOf(row) === 'current' ? 'stale' : stateOf(row), title: 'Not read now', text: `Calendars are switched off at Pantopus. This one isn't read, and nothing goes by it. ${row.read_at ? 'Disconnect it to delete its busy times and its keys.' : 'Its busy times are deleted. Disconnect it to delete its keys too.'}`,
      read_at: row.read_at, read_text: row.read_at ? readText(row) : 'Nothing is kept of its times', can: { refresh: false, connect_again: false, disconnect: true } })),
    may_connect: { myself: false, teams: [] }, privacy_text: [PRIVACY, ...staysThere(rows, false), ...twoAccounts(rows, userId)].join(' '),
  };
}
/** What the person has to do over there themself. */
const staysThere = (rows, offered = true) => providers.KEYS.filter((key) => !providers.endsThere(key) && ((offered && isOpen(key)) || rows.some((row) => row.link.provider === key)))
  .map((key) => `${providers.label(key)} keeps Pantopus on its list after you disconnect it here. Take it off in your account there.`);
/** Which of their accounts a calendar belongs to isn't known here, so the first of two can't be given back (giveBack). */
const twoAccounts = (rows, userId) => providers.KEYS.filter((key) => providers.endsThere(key) && rows.some((row) => row.link.provider === key && String(row.link.user_id) === String(userId)))
  .map((key) => `If you connect two ${providers.label(key)} accounts, the one you disconnect first may keep Pantopus on its list. Take it off in that account.`);

// ── Connecting ─────────────────────────────────────────────────

const STATE = 'crew-day-calendar:state';
const back = () => (providers.standIn() ? rules.webUrl('/app/calendars/connected') : providers.returnAddress());
async function mayConnect(businessUserId, userId, whom) {
  const edits = await reader(businessUserId, userId);
  if (whom?.kind === 'person') {
    if (whom.id && String(whom.id).toLowerCase() !== String(userId)) throw new CrewDayError(403, 'NOT_ALLOWED', 'Only they can connect their own calendar.');
    return { team_id: null };
  }
  if (whom?.kind !== 'team') throw invalid('Say whose time it is.', 'for');
  if (!edits) throw new CrewDayError(403, 'NOT_ALLOWED', 'Only the business\'s owners and editors can connect a calendar for a whole team.');
  const id = String(whom.id || '').toLowerCase();
  if (!(await liveTeams(businessUserId)).includes(id)) throw invalid('That team isn\'t there any more.', 'for');
  return { team_id: id };
}

/** POST /business/:id/calendars { provider, for, return_to } or { calendar_id, return_to }: where to allow it. Nothing is written down yet. */
async function begin(businessUserId, userId, body = {}) {
  mustBeOn();
  await reader(businessUserId, userId);
  const old = body.calendar_id ? await own(businessUserId, userId, body.calendar_id) : null;
  const provider = old ? old.link.provider : body.provider;
  if (!providers.KEYS.includes(provider)) throw invalid('Pick Google or Outlook.', 'provider');
  const whom = old ? { kind: old.team_id ? 'team' : 'person', id: old.team_id } : body.for;
  await mayConnect(businessUserId, userId, whom);
  if (!isOpen(provider)) throw refuse('NOT_OPEN', `${providers.label(provider)} can't be connected yet.`);
  const [id, verifier, expiresAt] = [crypto.randomUUID(), crypto.randomBytes(48).toString('base64url'), new Date(Date.now() + CONNECT_MS).toISOString()];
  const state = tokenCrypto.encrypt(JSON.stringify({ id, verifier, expiresAt, business: String(businessUserId), user: String(userId), provider, for: { kind: whom.kind, id: whom.id || null }, calendar: old?.calendar_id || null, return_to: body.return_to === 'app' ? 'app' : 'web' }), STATE);
  return { authorize_url: providers.authorizeUrl(provider, { state, challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), redirectUri: back() }), expires_at: expiresAt };
}
/** A calendar that whoever asks connected themself, or a refusal. */
async function own(businessUserId, userId, id) {
  const [row] = UUID.test(String(id || '')) ? await rowsOf(businessUserId, { id }) : [];
  if (!row) throw gone();
  if (String(row.link.user_id) !== String(userId)) throw new CrewDayError(403, 'NOT_YOURS', 'Only whoever connected it can connect it again.');
  return row;
}

const TOO_LATE = () => refuse('EXPIRED', 'That took too long, or was used already. Nothing was connected. Begin again.');
/** POST /calendars/finish { state, code }: the person came back. The page, with { return_to }. */
async function finish(userId, body = {}) {
  mustBeOn();
  let asked;
  try { asked = JSON.parse(tokenCrypto.decrypt(String(body.state || ''), STATE)); } catch { throw invalid('This link isn\'t whole. Begin again.', 'state'); }
  if (asked.user !== String(userId)) throw new CrewDayError(403, 'NOT_YOURS', 'Somebody else began this. Sign in as them, or begin again.');
  const answer = async () => ({ ...await page(asked.business, userId), return_to: asked.return_to });
  const row = await byId(asked.calendar || asked.id);
  // The same way back twice, or two taps at once.
  if (row?.finished === asked.id) return answer();
  if (Date.parse(asked.expiresAt) <= Date.now()) throw TOO_LATE();
  if (typeof body.code !== 'string' || !body.code || body.code.length > 4000) throw invalid('Nothing was connected.', 'code');
  const { team_id: teamId } = await mayConnect(asked.business, userId, asked.for);
  if (!isOpen(asked.provider)) throw refuse('NOT_OPEN', `${providers.label(asked.provider)} can't be connected yet.`);
  if (asked.calendar && (!row || String(row.link.user_id) !== String(userId))) throw gone();
  const id = asked.calendar || asked.id;
  if (!asked.calendar && !await prepare(id, asked, teamId)) return waitFor(id, asked, answer);
  let given = null;
  try {
    // One that is connected again says so first, as a new one does by being there (giveBack).
    if (asked.calendar) await supabaseAdmin.from(LINKS).update({ updated_at: nowIso() }).eq('id', id);
    const keys = await providers.exchange(asked.provider, { code: body.code, verifier: asked.verifier, redirectUri: back() });
    given = keys.refresh;
    if (!keys.ticked) throw new providers.CalendarError('not_ticked', 'without the busy times');
    const { data, error } = await supabaseAdmin.from(LINKS).update({ ...sealed(id, keys), status: 'active', updated_at: nowIso() }).eq('id', id).select('id').maybeSingle();
    if (error) throw store.unavailable('calendar_connect', error);
    if (!data || !await mine(id, { finished: asked.id, token_expires_at: keys.expiresAt })) throw gone();
  } catch (err) {
    // Nothing of it stays here. One that was connected before and is being connected again is over, unless it wasn't touched.
    if (!asked.calendar) await supabaseAdmin.from(LINKS).delete().eq('id', id);
    else if (given && err.kind !== 'not_ticked') await supabaseAdmin.from(LINKS).update({ status: 'revoked', access_token_enc: null, refresh_token_enc: null, updated_at: nowIso() }).eq('id', id);
    if (given) await giveBack(asked.provider, given, userId, { except: id });
    if (err.kind === 'refused') {
      // The other tap may have used this code for the calendar that is connected again.
      if (asked.calendar) return waitFor(id, asked, answer);
      throw TOO_LATE();
    }
    if (err.kind === 'not_ticked') throw refuse('NOT_ALLOWED_THERE', `${providers.label(asked.provider)} says that you didn't allow the busy times. Nothing was connected. Begin again and allow them.`);
    if (err.kind === 'ours') await require('./notices').calendarKeys(asked.provider, providers.label(asked.provider)).catch(() => {});
    if (['failed', 'ours'].includes(err.kind)) throw new CrewDayError(503, 'UNAVAILABLE', `${providers.label(asked.provider)} didn't answer. Nothing was connected. Begin again in a moment.`);
    throw err;
  }
  // They may have left, or their team ended, while this was under way: whoever cleared their calendars then didn't see this one yet.
  const now = await byId(id);
  if (now && await isOver(now)) await drop(now);
  if (!now || !await byId(id)) throw gone();
  await read(now, await days().homeZone(asked.business));
  await settled(asked.business);
  return answer();
}
/** The row this connecting fills, empty and shown to nobody. False when the same way back is being finished already. */
async function prepare(id, asked, teamId) {
  // `check_conflicts` is about the person's own booking pages, and they said nothing about those.
  const { error } = await supabaseAdmin.from(LINKS).insert({ id, user_id: asked.user, provider: asked.provider, status: 'disabled', check_conflicts: false });
  if (error?.code === '23505') return false;
  if (error) throw store.unavailable('calendar_connect', error);
  const { error: second } = await supabaseAdmin.from(TABLE).insert({ calendar_id: id, business_user_id: asked.business, team_id: teamId });
  if (!second) return true;
  await supabaseAdmin.from(LINKS).delete().eq('id', id);
  throw store.unavailable('calendar_connect', second);
}
async function waitFor(id, asked, answer) {
  for (let left = 10; left > 0; left -= 1) {
    /* eslint-disable no-await-in-loop -- the other tap is at it */
    if ((await byId(id))?.finished === asked.id) return answer();
    await new Promise((resolve) => { setTimeout(resolve, 400); });
    /* eslint-enable no-await-in-loop */
  }
  throw TOO_LATE();
}

/** POST /business/:id/calendars/:calendarId/refresh: read now. It answers the page also when that failed: the page says so. */
async function refresh(businessUserId, userId, id) {
  mustBeOn();
  const [row] = await theirs(businessUserId, userId, id);
  if (!row) throw gone();
  await read(row, await days().homeZone(businessUserId));
  await settled(businessUserId);
  return page(businessUserId, userId);
}
/** [row] when they may touch it, [] when it isn't there. */
async function theirs(businessUserId, userId, id) {
  const edits = await reader(businessUserId, userId);
  return (UUID.test(String(id || '')) ? await rowsOf(businessUserId, { id }) : []).filter((row) => edits || String(row.link.user_id) === String(userId));
}

/** The lasting key of a connection, or null when it opens nothing any more. */
function lasting(row) {
  try { return row.link.refresh_token_enc ? openKey(row, 'refresh') : null; } catch { return null; }
}
const untold = (provider, message) => logger.warn('crewDay.calendar_not_given_back', { provider, error: message });
/**
 * Tells the other side that the permission is over, where it has a way. There it is one permission for all that the person connected with that account, and which account it was isn't
 * known here: so only once nothing else of theirs is connected there, or just being connected. `except`: the one it is about. `all`: their account here ends. It never throws: our own keys are gone all the same.
 * Answers false where the other side wasn't reached, so that its list still has Pantopus.
 */
async function giveBack(provider, key, userId, { all = false, except = null } = {}) {
  try {
    if (!providers.endsThere(provider)) return true;
    if (!all) {
      const others = supabaseAdmin.from(LINKS).select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('provider', provider).or(`status.eq.active,updated_at.gte.${new Date(Date.now() - CONNECTING_MS).toISOString()}`);
      const { count, error } = await (except ? others.neq('id', except) : others);
      if (error) { untold(provider, error.message); return false; }
      if (count) return true;
    }
    await providers.revoke(provider, key);
    return true;
  } catch (err) { untold(provider, err.message); return false; }
}
/** Everything of it goes at once, and the other side is told. `wait`: until that has answered, and then whether it was reached. */
async function drop(row, { wait = true } = {}) {
  const key = lasting(row);
  await holdDays(row);
  const { error } = await supabaseAdmin.from(LINKS).delete().eq('id', row.calendar_id);
  if (error) throw store.unavailable('calendar_disconnect', error);
  await cleaned(row.business_user_id);
  const told = key ? giveBack(row.link.provider, key, row.link.user_id) : row.link.status === 'revoked' || !providers.endsThere(row.link.provider); // Taken back over there: nothing is left to give back.
  return wait ? told : null;
}
/** Somebody left the business (../businessMembershipService.js), or a team of it ended (./teams.js): what they connected for it goes, whatever the switch says. The clock does what fails. */
async function left(businessUserId, { userId = null, teamId = null }) {
  try {
    const rows = (await rowsOf(businessUserId)).filter((row) => (userId ? String(row.link.user_id) === String(userId) : row.team_id === teamId));
    for (const row of rows) await drop(row, { wait: false }); // eslint-disable-line no-await-in-loop -- one or two
    if (rows.length && on()) await settled(businessUserId);
  } catch (err) { logger.warn('crewDay.calendar_left_later', { businessUserId, error: err.message }); }
}
/** DELETE /business/:id/calendars/:calendarId. Also while calendars are switched off: whoever gave access can always take it back. */
async function disconnect(businessUserId, userId, id) {
  const [row] = await theirs(businessUserId, userId, id);
  if (!row) mustBeOn();
  const told = !row || await drop(row);
  if (row && on()) await settled(businessUserId);
  const now = await page(businessUserId, userId);
  if (told) return now;
  const text = `${providers.label(row.link.provider)} didn't answer, so Pantopus may still be on that account's list. Take it off there. Here everything of it is deleted.`;
  return { ...now, still_there_text: text, ...(now.privacy_text ? { privacy_text: `${text} ${now.privacy_text}` } : {}) };
}
/**
 * For an account that is being deleted. Its calendars, their keys and busy times go with it in the database. This has to be asked before, while the keys are still there, and answers
 * what to call once the account is gone: that tells the other side and cleans the days. Neither of the two stops a deletion or holds it up for long. routes/users.js doesn't call it yet.
 */
async function goodbye(userId) {
  const { data, error } = await supabaseAdmin.from(TABLE).select(SELECT).eq('link.user_id', userId).limit(1000).abortSignal(AbortSignal.timeout(GOODBYE_MS)).then((r) => r, (err) => ({ error: err }));
  if (error) untold(null, error.message);
  const rows = data || [];
  const within = (work) => Promise.race([work.catch(() => {}), new Promise((resolve) => { setTimeout(resolve, GOODBYE_MS).unref(); })]);
  // While its times are still there: what the days ahead take stays as it is.
  await within((async () => { for (const row of rows) await holdDays(row); })()); // eslint-disable-line no-await-in-loop -- one or two
  const keys = rows.map((row) => [row.link.provider, lasting(row)]).filter(([, key]) => key);
  return () => Promise.all([...keys.map(([provider, key]) => giveBack(provider, key, userId, { all: true })), ...[...new Set(rows.map((row) => row.business_user_id))].map((id) => cleaned(id))]);
}

module.exports = { on, lacks, jobs, others, mustRead, saying, readAnew, mustBeFree, look, known, settle, run, context, needsOf, page, begin, finish, refresh, disconnect, left, goodbye, rowsOf, spansOf };
