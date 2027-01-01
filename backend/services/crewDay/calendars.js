'use strict';

/**
 * Google and Outlook calendars of a crew's people and teams (docs/product/crew-day/README.md, D30). Behind the switch `calendar_sync`, together with teams (./teams.js); off, nothing here
 * reads or refuses anything.
 *
 *  - Kept is from when to when somebody is busy, and nothing else. What it is, where and with whom isn't asked for (./calendarProviders.js), so nobody can read it here.
 *  - Those hours take no new promise: they stand among the crew's other jobs (./days.js, jobsFor), and everything that counts homes or offers a time goes by them. They cancel nothing.
 *  - A calendar that can't be read keeps what it said last. Before a day opens or another time is offered it is read anew; when that fails, the crew looks itself and says so.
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
// A Crew Day is at most 30 days ahead, and its rain date or another date after that.
const AHEAD_DAYS = 62;
const CONNECT_MS = 10 * MINUTE;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRIVACY = 'Pantopus reads only from when to when you are busy. Never what it is, where, or with whom. Nothing is written into your calendar.';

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
function about(day, rows, { people = day.assigned_user_ids, team = day.team_id } = {}) {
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
  return new Map(rows.map((row) => [row.calendar_id, (row.team_id ? names.get(row.team_id) : people.get(String(row.link.user_id))) || 'somebody on your team']));
}
const liveTeams = async (businessUserId) => [...(await teams().names(businessUserId, { live: true })).keys()];
const its = (name) => `${name}'s calendar`;

// ── Reading one ────────────────────────────────────────────────

const refused = () => new providers.CalendarError('refused', 'not allowed any more');
const openKey = (row, field) => {
  try { return tokenCrypto.decrypt(row.link[`${field}_token_enc`], sealFor(row.calendar_id, field)); } catch (err) {
    // Without this server's own key it may pass; a text that doesn't open never will.
    if (err.code === 'KEY_MISSING') throw err;
    throw refused();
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
  if (data) { row.link = { ...row.link, ...data }; await mine(row.calendar_id, { token_expires_at: keys.expiresAt }); }
  return keys.access;
}
async function mine(id, fields, also = (q) => q) {
  const { data, error } = await also(supabaseAdmin.from(TABLE).update(fields).eq('calendar_id', id)).select('calendar_id').maybeSingle();
  if (error) throw store.unavailable('calendar_write', error);
  return Boolean(data);
}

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
    if (row.link.status !== 'active') return row;
    const times = async (renew) => providers.busy(row.link.provider, await keyFor(row, { renew }), { from, to, zone });
    const list = await times(false).catch((err) => { if (err.kind !== 'refused') throw err; return times(true); });
    await mine(row.calendar_id, { busy: kept(list, from, to), read_at: began }, (q) => q.or(`read_at.is.null,read_at.lt.${began}`));
    await supabaseAdmin.from(LINKS).update({ last_synced_at: began }).eq('id', row.calendar_id);
  } catch (err) {
    if (err.kind === 'refused') {
      // Only the very grant that was refused: another server may have a newer key, or somebody just connected it again.
      await supabaseAdmin.from(LINKS).update({ status: 'revoked', access_token_enc: null, refresh_token_enc: null, updated_at: nowIso() }).eq('id', row.calendar_id).eq('updated_at', row.link.updated_at);
    } else logger.warn('crewDay.calendar_not_read', { calendarId: row.calendar_id, provider: row.link.provider, error: err.message });
  }
  return byId(row.calendar_id);
}

/** These rows, read anew where that is longer ago than `ms`. */
async function lately(businessUserId, rows, ms) {
  if (rows.every((row) => within(row, ms) || row.link.status !== 'active')) return rows;
  const zone = await days().homeZone(businessUserId);
  return (await Promise.all(rows.map((row) => (within(row, ms) || row.link.status !== 'active' ? row : read(row, zone))))).filter(Boolean);
}

// ── What busy hours do ─────────────────────────────────────────

/** Of a business, everything that touches fromMs up to toMs, as jobs for ./days.js: { id, what, startMs, endMs, team_id, team }. */
async function jobs(businessUserId, fromMs, toMs) {
  if (!on()) return [];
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
  const same = LIVE.includes(day.status) ? [] : rows.filter((row) => spansOf(row).some((span) => isItself(day, span)));
  if (!unread.length && !same.length) return;
  if (checked !== true) {
    const names = await whose(day.business_user_id, rows);
    const said = (list) => { const all = [...new Set(list.map((row) => its(names.get(row.calendar_id))))]; return { text: all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}` : all[0], many: all.length > 1 }; };
    const [closed, exact] = [unread, same].map(said);
    const asks = [unread.length ? `We can't read ${closed.text} right now, so we don't know whether that time is free. Look at it, then say that you did.` : null,
      same.length ? `${exact.text} ${exact.many ? 'are' : 'is'} busy at exactly these hours. Is that this Crew Day? If it's something else, pick another time.` : null].filter(Boolean);
    const tick = [unread.length ? 'I looked at the calendar myself.' : null, same.length ? 'That busy time is this Crew Day.' : null].filter(Boolean);
    throw refuse(unread.length ? 'CALENDAR_STALE' : 'CALENDAR_SAME', asks.join(' '), { field: 'calendar_checked', tick_text: tick.join(' '), calendars: lines([...new Set([...unread, ...same])], names) });
  }
  if (day.id) await store.addEvent({ day, actorUserId: userId, actorRole: 'crew', kind: 'calendar_checked', data: { calendar_ids: unread.map((row) => row.calendar_id), ...(same.length ? { same_hours: same.map((row) => row.calendar_id) } : {}) }, visibleTo: 'operator' });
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

/** Whether what we know of this day's calendars is lately read. Nobody new from the line is asked on less. */
async function known(day) {
  if (!on()) return true;
  return about(day, await rowsOf(day.business_user_id)).every((row) => stateOf(row) === 'current');
}

// Advance approval cannot use a manual calendar check or the ordinary grace
// period. Every person needs their own reading. A team calendar can only add
// conflicts. A newer failed attempt or reconnection invalidates the old read.
function covers(day, rows, active, now = Date.now()) {
  const span = ownSpan(day);
  const people = teams().idsOf(day.assigned_user_ids);
  if (!span || !(span.startMs > now && span.endMs > span.startMs) || !day.team_id ||
      !people.length || people.some((id) => !active.has(id))) return false;
  const seen = new Set();
  for (const row of rows) {
    const { link } = row;
    if (!link || link.id !== row.calendar_id || row.business_user_id !== day.business_user_id) return false;
    if (row.team_id ? row.team_id !== day.team_id : !people.includes(link.user_id)) continue; // eslint-disable-line no-continue
    const read = Date.parse(row.read_at);
    if (link.status !== 'active' || !providers.KEYS.includes(link.provider) || !active.has(link.user_id) ||
        !(read <= now && now - read < MINUTE && Date.parse(link.updated_at) <= read) ||
        Date.parse(row.tried_at) !== read || Date.parse(link.last_synced_at) !== read ||
        span.endMs > read + AHEAD_DAYS * 86400000 || !Array.isArray(row.busy)) return false;
    for (const pair of row.busy) {
      if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(t => typeof t === 'string' && t.endsWith('Z'))) return false;
      const [startMs, endMs] = pair.map(Date.parse);
      if (!(endMs > startMs) || touching(span, { startMs, endMs })) return false;
    }
    if (!row.team_id) seen.add(link.user_id);
  }
  return seen.size === people.length;
}

// Read only the D30 evidence. Never request credentials, refresh a provider or
// interpret a truncated result as free time. Re-run under the route claim.
async function dependable(day) {
  if (!on() || !day.team_id || !day.assigned_user_ids?.length) return false;
  const [rows, staff] = await Promise.all([
    supabaseAdmin.from(TABLE).select('calendar_id, business_user_id, team_id, busy, read_at, tried_at, link:calendar_id(id, user_id, provider, status, last_synced_at, updated_at)', { count: 'exact' })
      .eq('business_user_id', day.business_user_id),
    supabaseAdmin.from('BusinessTeam').select('user_id', { count: 'exact' }).eq('business_user_id', day.business_user_id).eq('is_active', true),
  ]);
  if ([rows, staff].some(r => r.error || !r.data || r.count !== r.data.length)) return false;
  return covers(day, rows.data, new Set(staff.data.map(one => one.user_id)));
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

/** Once a minute (jobs/crewDayJobs.js): whatever is due is read, by one server each. */
async function run() {
  if (!on()) return {};
  const due = new Date(Date.now() - EVERY_MS).toISOString();
  const { data, error } = await supabaseAdmin.from(TABLE).select(SELECT).eq('link.status', 'active').or(`tried_at.is.null,tried_at.lte.${due}`).order('tried_at', { nullsFirst: true }).limit(200);
  if (error) throw store.unavailable('calendars_due', error);
  const touched = new Set();
  let done = 0;
  const { lanes } = require('./clock');
  const quietly = (step) => (row) => step(row).catch((err) => logger.warn('crewDay.calendar_run_later', { calendarId: row.calendar_id, error: err.message }));
  await lanes(data, quietly(async (row) => {
    if (!await mine(row.calendar_id, { tried_at: nowIso() }, (q) => (row.tried_at ? q.eq('tried_at', row.tried_at) : q.is('tried_at', null)))) return;
    touched.add(row.business_user_id);
    // Whoever left the business, and a team that is no more, leave nothing here.
    const [access, names] = await Promise.all([days().crewAccess(row.business_user_id, row.link.user_id), row.team_id ? liveTeams(row.business_user_id) : null]);
    if (!access.hasAccess || (names && !names.includes(row.team_id))) return void await drop(row);
    const now = await read(row, await days().homeZone(row.business_user_id));
    if (now && within(now, EVERY_MS)) done += 1;
  }), { atOnce: 8, ms: 40 * 1000 });
  let back = 0;
  await lanes([...touched], async (id) => { back += await settled(id); }, { atOnce: 4, ms: 40 * 1000 });
  // Begun and never finished: nothing was read by it.
  await supabaseAdmin.from(LINKS).delete().eq('status', 'disabled').is('refresh_token_enc', null).lt('created_at', new Date(Date.now() - 60 * MINUTE).toISOString()).in('id', await unfinished());
  return { calendars_read: done, homes_back_in_line: back };
}
async function unfinished() {
  const { data } = await supabaseAdmin.from(TABLE).select('calendar_id, link:calendar_id!inner(status)').eq('link.status', 'disabled').limit(200);
  return (data || []).map((row) => row.calendar_id);
}

// ── What the crew's pages read ─────────────────────────────────

function readText(row) {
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
    out.push(`${its(names.get(row.calendar_id))} ${stateOf(row) === 'expired' ? 'has to be connected again' : 'can\'t be read right now'}. What it said last still counts. Look at it yourself for this day.`);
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
const mustBeOn = () => { if (!on()) throw new CrewDayError(404, 'NOT_FOUND', 'This isn\'t open yet.'); };

/** GET /business/:id/calendars */
async function page(businessUserId, userId) {
  if (!on()) return { on: false };
  const edits = await reader(businessUserId, userId);
  const isMine = (row) => String(row.link.user_id) === String(userId);
  const [all, live] = await Promise.all([rowsOf(businessUserId), teams().names(businessUserId, { live: true })]);
  const rows = all.filter((row) => edits || isMine(row));
  const names = await whose(businessUserId, rows);
  const told = (row) => {
    const [state, name, label, own] = [stateOf(row), names.get(row.calendar_id), providers.label(row.link.provider), isMine(row)];
    const words = state === 'current' ? { title: 'Up to date', text: 'Its busy times keep new visits away. Visits that are reserved stay.' }
      : state === 'stale' ? { title: 'Can\'t be read right now', text: 'What it said last still counts. Before you open a day we ask you to look at it yourself.' }
        : { title: `${label} wants to be asked again`, text: own ? 'Connect it again. Until then what it said last still counts.' : 'Only whoever connected it can do that. Until then what it said last still counts.' };
    return { id: row.calendar_id, provider: row.link.provider, label, for: { kind: row.team_id ? 'team' : 'person', id: row.team_id || row.link.user_id, name }, mine: own, state, ...words, read_at: row.read_at, read_text: readText(row),
      can: { refresh: state !== 'expired', connect_again: state === 'expired' && own && isOpen(row.link.provider), disconnect: true } };
  };
  return {
    on: true, can_edit: edits, business_id: String(businessUserId),
    providers: providers.KEYS.map((key) => ({ key, label: providers.label(key), open: isOpen(key), text: isOpen(key) ? `Connect ${providers.label(key)}` : `${providers.label(key)} can't be connected yet.` })),
    calendars: rows.map(told), may_connect: { myself: true, teams: edits ? [...live].map(([id, name]) => ({ id, name })) : [] }, privacy_text: PRIVACY,
  };
}

// ── Connecting ─────────────────────────────────────────────────

const STATE = 'crew-day-calendar:state';
const back = () => rules.webUrl('/app/calendars/connected');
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
  try {
    const keys = await providers.exchange(asked.provider, { code: body.code, verifier: asked.verifier, redirectUri: back() });
    const { data, error } = await supabaseAdmin.from(LINKS).update({ ...sealed(id, keys), status: 'active', updated_at: nowIso() }).eq('id', id).select('id').maybeSingle();
    if (error) throw store.unavailable('calendar_connect', error);
    if (!data || !await mine(id, { finished: asked.id, token_expires_at: keys.expiresAt })) throw gone();
  } catch (err) {
    if (!asked.calendar) await supabaseAdmin.from(LINKS).delete().eq('id', id);
    if (err.kind === 'refused') {
      // The other tap may have used this code for the calendar that is connected again.
      if (asked.calendar) return waitFor(id, asked, answer);
      throw TOO_LATE();
    }
    if (err.kind === 'failed') throw new CrewDayError(503, 'UNAVAILABLE', `${providers.label(asked.provider)} didn't answer. Nothing was connected. Begin again in a moment.`);
    throw err;
  }
  await read(await byId(id), await days().homeZone(asked.business));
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

/** Everything of it goes at once. The other side is told where it has a way; when it doesn't answer, our own keys are gone all the same. */
async function drop(row) {
  let key = null;
  try { key = row.link.refresh_token_enc && openKey(row, 'refresh'); } catch { /* it opens nothing any more */ }
  const { error } = await supabaseAdmin.from(LINKS).delete().eq('id', row.calendar_id);
  if (error) throw store.unavailable('calendar_disconnect', error);
  if (key) await providers.revoke(row.link.provider, key).catch((err) => logger.warn('crewDay.calendar_not_given_back', { provider: row.link.provider, error: err.message }));
}
/** DELETE /business/:id/calendars/:calendarId */
async function disconnect(businessUserId, userId, id) {
  mustBeOn();
  const [row] = await theirs(businessUserId, userId, id);
  if (row) { await drop(row); await settled(businessUserId); }
  return page(businessUserId, userId);
}

module.exports = { on, covers, dependable, jobs, others, mustRead, mustBeFree, known, settle, run, context, needsOf, page, begin, finish, refresh, disconnect, rowsOf, spansOf };
