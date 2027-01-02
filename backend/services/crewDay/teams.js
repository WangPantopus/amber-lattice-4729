'use strict';

/**
 * Several independent teams of one crew (docs/product/crew-day/README.md, D18 and D03). Behind the switch `routes_at_once`; off, nothing here reads or refuses anything.
 *
 *  - A Crew Day belongs to one team: its people, its vehicles and equipment, the work it is qualified for and until when, its hours, its area and how far apart its homes may be.
 *    A business without teams does what it did before.
 *  - Whether a team fits a day is asked when the day opens, when another team takes it over and when homes are offered another date. Nobody and nothing is in two places: that is
 *    asked in ./oneRoute.js, and decided by the database, which holds all of it in the calendar that appointments use ("BusinessResourceClaim").
 *  - What changes later cancels nothing. A home that reserved keeps its visit; the crew reads what to do; and a team that can't do the work any more gets nobody new (./places.js).
 *  - Homes and the public never read a team, its equipment or a barrier. The crew's own planners do.
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const busy = require('./busy');
const rules = require('./rules');
const store = require('./store');
const switches = require('./switches');
const travel = require('./travel');

const days = () => require('./days');
const { CrewDayError } = rules;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
// How far apart a team's homes may be. The last one only with Pantopus's own yes for that team.
const REACHES = [{ meters: 200, label: '200 m' }, { meters: 400, label: '400 m, a quarter mile' }, { meters: 800, label: '800 m, half a mile' }, { meters: 1600, label: '1,600 m, a mile' }];
const FAR_M = 1600;
const HOUR_MS = 60 * 60 * 1000;
const COMING = ['open', 'in_progress'];

const on = () => switches.on('routes_at_once');
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, field ? { field } : {});
const refuse = (code, message, field, extra = {}) => new CrewDayError(['TEAM_NEEDED', 'TEAM_REACH'].includes(code) ? 422 : 409, code, message, { field, ...extra });
const nowIso = () => new Date().toISOString();
const isDate = (value) => DATE.test(String(value || '')) && DateTime.fromISO(String(value)).isValid;
const idsOf = (list) => [...new Set((list || []).map((id) => String(id).toLowerCase()))];
const listed = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]);
const said = (n) => `${n} ${n === 1 ? 'minute' : 'minutes'}`;
const dayText = (date) => rules.formatDay(date, { long: true });
/** A date that can be years away: "March 3, 2028". */
const fullDate = (date) => DateTime.fromISO(String(date)).toFormat('LLLL d, yyyy');

// ── What is written down ───────────────────────────────────────

async function rows(table, businessUserId, { archived = false } = {}) {
  const query = supabaseAdmin.from(table).select('*').eq('business_user_id', businessUserId).order('created_at').order('id').limit(500);
  const { data, error } = await (archived || table === 'CrewDayBarrier' ? query : query.is('archived_at', null));
  if (error) throw store.unavailable(table, error);
  return data;
}
const teamsOf = (businessUserId, how) => rows('CrewDayTeam', businessUserId, how);
const equipmentOf = (businessUserId, how) => rows('CrewDayEquipment', businessUserId, how);
const barriersOf = (businessUserId) => rows('CrewDayBarrier', businessUserId);

/** Everybody of the business who can be put on a team: id → name. */
async function membersOf(businessUserId) {
  const { data, error } = await supabaseAdmin.from('BusinessTeam').select('user_id').eq('business_user_id', businessUserId).eq('is_active', true).limit(500);
  if (error) throw store.unavailable('team_members', error);
  return namesOf(data.map((row) => String(row.user_id)));
}
async function namesOf(ids) {
  const { data, error } = await store.inParts(idsOf(ids), 100, (some) => supabaseAdmin.from('User').select('id, first_name, name').in('id', some));
  if (error) throw store.unavailable('team_names', error);
  return new Map(data.map((u) => [String(u.id), (u.name || u.first_name || '').trim() || 'Somebody on your team']));
}

/** The open days ahead of a business, its moved homes' days included by their own date alone. */
async function comingDays(businessUserId) {
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*').eq('business_user_id', businessUserId).eq('kind', 'offer').in('status', COMING)
    .gte('service_date', DateTime.utc().minus({ days: 1 }).toISODate()).order('service_date').order('window_start').limit(500);
  if (error) throw store.unavailable('team_days', error);
  return data.filter((day) => day.service_date >= rules.todayIn(day.timezone));
}

// ── Whether a team fits a day ──────────────────────────────────

const outOn = (one, date) => (one.out || []).some((span) => span.from <= date && (!span.to || date <= span.to));
const label = (service) => rules.SERVICES[service]?.label || service;

/** The first thing about the team and its equipment that doesn't fit this date, or null. Pure. `lasting`: only what also counts for a day that is open. Of a form that is
 * being filled in (`day.form`), what it doesn't say yet isn't held against it. */
function whyNot(day, { team, equipment, at = null, lasting = false }) {
  const date = at?.date || day.service_date;
  const said = (value) => !day.form || value != null;
  const work = team.work.find((one) => one.service === day.service);
  if (!work && said(day.service)) return refuse('TEAM_NOT_QUALIFIED', `${team.name} isn't set up for ${label(day.service).toLowerCase()}. Pick another team, or add this work to it.`, 'team_id');
  if (work?.until && work.until < date) return refuse('TEAM_NOT_QUALIFIED', `${team.name} is set up for ${label(day.service).toLowerCase()} until ${fullDate(work.until)}, and this is ${dayText(date)}. Pick another team, or enter the new date once it's renewed.`, 'team_id');
  const mine = idsOf(day.equipment_ids);
  const gone = mine.filter((id) => !equipment.some((one) => one.id === id && !one.archived_at));
  if (gone.length) return refuse('EQUIPMENT_OUT', 'A vehicle or equipment of this day isn\'t on your list any more. Take it off, or pick another one.', 'equipment_ids', { equipment_ids: gone });
  const out = equipment.filter((one) => mine.includes(one.id) && outOn(one, date));
  if (out.length) return refuse('EQUIPMENT_OUT', `${listed(out.map((one) => one.name))} ${out.length > 1 ? 'are' : 'is'} out on ${dayText(date)}. Pick another one, or change when ${out.length > 1 ? 'they are' : 'it is'} back.`, 'equipment_ids', { equipment_ids: out.map((one) => one.id) });
  if (lasting) return null;
  if (team.days_off.some((span) => span.from <= date && date <= span.to)) return refuse('TEAM_OFF', `${team.name} is off on ${dayText(date)}. Pick another team or date.`, 'service_date');
  const [start, end] = [rules.hhmm(at?.window_start || day.window_start), rules.hhmm(at?.window_end || day.window_end)];
  if (team.hours) {
    const that = team.hours[String(DateTime.fromISO(date).weekday)] || [];
    if (!that.some((span) => span.start <= start && end <= span.end)) return refuse('TEAM_OFF', that.length ? `On ${DateTime.fromISO(date).toFormat('cccc')}s ${team.name} works ${that.map((span) => rules.formatWindow(span.start, span.end)).join(' and ')}. Pick hours within that, or another team.` : `${team.name} doesn't work on ${DateTime.fromISO(date).toFormat('cccc')}s. Pick another team or date.`, 'window_start');
  }
  const [center, meters] = [{ latitude: Number(day.center_latitude), longitude: Number(day.center_longitude) }, Number(day.radius_m)];
  if (team.area && said(day.center_latitude) && rules.distanceMeters(team.area, center) > team.area.radius_m) return refuse('TEAM_AREA', `This street is outside the area of ${team.name}. Pick another team, or widen its area.`, 'center');
  if (!said(day.radius_m)) return null;
  if (!REACHES.some((one) => one.meters === meters)) return refuse('TEAM_REACH', `Pick how far apart the homes may be: ${REACHES.map((one) => one.label).join('; ')}.`, 'radius_m');
  if (meters === FAR_M && !team.far) return refuse('TEAM_REACH', '1,600 m needs Pantopus\'s yes for this team. Pick 800 m or less, or write to Pantopus support.', 'radius_m');
  if (meters < FAR_M && meters > team.reach_m) return refuse('TEAM_REACH', `${team.name} takes homes up to ${team.reach_m} m apart. Pick less, or change it for the team.`, 'radius_m');
  return null;
}

/** The day's team and its business's equipment, archived ones too: { team, equipment }. `team` null when it names none. */
async function setOf(day) {
  const [teams, equipment] = await Promise.all([teamsOf(day.business_user_id, { archived: true }), equipmentOf(day.business_user_id, { archived: true })]);
  return { teams, equipment, team: teams.find((one) => one.id === day.team_id) || null };
}
const NEEDED = 'Pick which team goes. If this app doesn\'t ask, use pantopus.com, in your business under Crew Days.';

/** Before a day opens, before another team takes it over and before homes are offered other dates. A business without teams passes. */
async function mustFit(day, dates = null) {
  if (!on()) return;
  const { teams, equipment, team } = await setOf(day);
  if (!team || team.archived_at) {
    if (!team && !teams.some((one) => !one.archived_at)) return;
    throw refuse('TEAM_NEEDED', team ? `${team.name} isn't one of your teams any more. Pick which team goes.` : NEEDED, 'team_id');
  }
  for (const at of dates || [null]) {
    const no = whyNot(day, { team, equipment, at });
    if (no) throw no;
  }
}

/** Why nobody new gets a place on an open day of a team: it can't do the work any more, or its equipment is out. Null otherwise. For ./places.js. */
async function blocks(day) {
  if (!on() || !day.team_id) return null;
  const { team, equipment } = await setOf(day);
  if (!team) return null;
  return whyNot(day, { team, equipment, lasting: true })?.message || null;
}

/**
 * What a form says of the team: { team_id, equipment_ids, assigned_user_ids }, or null for a business without teams. `day`: the one that is changed. Who and what isn't said
 * comes from the team; when another team is picked, from that one.
 */
async function pick(businessUserId, body = {}, day = null) {
  if (!on()) return null;
  const teams = await teamsOf(businessUserId);
  const asked = body.team_id === undefined ? day?.team_id || (teams.length === 1 ? teams[0].id : null) : body.team_id;
  if (!asked) {
    if (!teams.length) return null;
    throw refuse('TEAM_NEEDED', NEEDED, 'team_id');
  }
  const team = teams.find((one) => one.id === String(asked).toLowerCase());
  if (!team) throw refuse('TEAM_NEEDED', 'That team isn\'t there any more. Pick which team goes.', 'team_id');
  const stays = day?.team_id === team.id;
  const list = (value, before, whole, field, words) => {
    if (value == null) return idsOf(stays ? before : whole);
    if (!Array.isArray(value) || value.length > 12) throw invalid('Pick up to twelve.', field);
    const ids = idsOf(value);
    // Whoever is on the day already may stay, also after leaving the team.
    if (ids.some((id) => !idsOf(whole).includes(id) && !(stays && idsOf(before).includes(id)))) throw invalid(words, field);
    return ids;
  };
  const people = list(body.assigned_user_ids, day?.assigned_user_ids, team.people, 'assigned_user_ids', `Somebody you picked isn't on ${team.name}. Add them to the team first.`);
  if (!people.length) throw invalid(`Pick who of ${team.name} goes.`, 'assigned_user_ids');
  const equipment = list(body.equipment_ids, day?.equipment_ids, team.equipment_ids, 'equipment_ids', `A vehicle or equipment you picked doesn't belong to ${team.name}. Add it to the team first.`);
  // Whoever left the business can't go; ./days.js asks that of the people it is given.
  return { team_id: team.id, equipment_ids: equipment, assigned_user_ids: people };
}

// ── What takes a team's time ───────────────────────────────────

/** Older appointments name the business itself when the whole crew is busy. */
function hostOf(booking, businessUserId) {
  const host = booking.host_user_id && String(booking.host_user_id).toLowerCase();
  return host && host !== String(businessUserId).toLowerCase() ? host : null;
}

/** Match the displayed half-open interval, falling back to the appointment itself for each missing bound. */
function bookingOverlap(start, end) {
  const beginsBefore = `or(guard_start.lt.${end},and(guard_start.is.null,start_at.lt.${end}))`;
  const endsAfter = `or(guard_end.gt.${start},and(guard_end.is.null,end_at.gt.${start}))`;
  return `and(${beginsBefore},${endsAfter})`;
}

/** Of the crew's jobs on a date (./days.js, jobsFor), those that take this day's team, its people or its equipment. Any other day's, or none, reads them all, as before. */
async function only(day, all) {
  const jobs = require('./calendars').others(day, all);
  if (!on() || !day.team_id || !jobs.length) return jobs;
  const [people, equipment] = [idsOf(day.assigned_user_ids), idsOf(day.equipment_ids)];
  const bookings = jobs.filter((job) => job.host).map((job) => job.id);
  const held = new Set(bookings.length && equipment.length ? (await claims((q) => q.in('booking_id', bookings).in('unit_id', equipment))).map((row) => String(row.booking_id)) : []);
  return jobs.filter((job) => {
    if (job.host) return people.includes(job.host) || held.has(String(job.id));
    if (!job.team_id && !job.team?.length) return true;
    return job.team_id === day.team_id || idsOf(job.team).some((id) => people.includes(id)) || idsOf(job.equipment).some((id) => equipment.includes(id));
  });
}

/** What stands in the calendar that appointments and routes share. When it can't be read, nothing opens and nothing moves. */
async function claims(narrow) {
  const { data, error } = await narrow(supabaseAdmin.from('BusinessResourceClaim').select('booking_id, crew_day_id, unit_id, guard_start, guard_end').is('released_at', null)).limit(1000);
  if (error) throw store.unavailable('shared_calendar', error);
  return data;
}

/** The hours a day needs its equipment, without the crew's own other jobs in between. */
function without(span, day) {
  if (span.moved) return [span];
  let open = [{ startMs: span.startMs, endMs: span.endMs }];
  for (const job of day.busy || []) {
    const { startMs, endMs } = busy.spanOf(day.service_date, rules.hhmm(job.start), rules.hhmm(job.end), day.timezone);
    open = open.flatMap((one) => (endMs <= one.startMs || startMs >= one.endMs ? [one] : [{ startMs: one.startMs, endMs: startMs }, { startMs: endMs, endMs: one.endMs }].filter((part) => part.endMs > part.startMs)));
  }
  return open;
}

const pointOf = (day) => ({ latitude: Number(day.center_latitude ?? NaN), longitude: Number(day.center_longitude ?? NaN) });
const touching = (a, b) => a.startMs < b.endMs && b.startMs < a.endMs;

/**
 * The first thing in the way of these hours of a team's day: { code, words, field, ids, other, needs, has }, or null. `spans`: what the day takes, `things`: { people, equipment, team } that come onto it,
 * `others`: the crew's other days (./busy.js, spansOf), up to half a day around.
 */
function inTheWay({ day, spans, things, others, teams, barriers }) {
  for (const other of others) {
    if (String(other.day_id) === String(day.id)) continue; // eslint-disable-line no-continue
    const people = things.people.filter((id) => (other.userIds || []).includes(id));
    const equipment = things.equipment.filter((id) => idsOf(other.equipment_ids).includes(id));
    const same = Boolean(things.team) && other.team_id === things.team;
    const whole = !other.userIds && !other.team_id;
    if (!people.length && !equipment.length && !same && !whole) continue; // eslint-disable-line no-continue
    const found = { other, ids: people.length ? people : equipment, ...(people.length ? { code: 'WORKER_TAKEN', field: 'assigned_user_ids' } : equipment.length ? { code: 'EQUIPMENT_TAKEN', field: 'equipment_ids' } : { code: 'TEAM_TAKEN', field: 'team_id', whole }) };
    for (const span of spans) {
      if (touching(span, other)) return found;
      const [first, next] = span.startMs < other.startMs ? [span, other] : [other, span];
      const team = teams.find((one) => one.id === (first === span ? day.team_id : other.team_id)) || teams.find((one) => one.id === day.team_id);
      const around = travel.between(barriers, pointOf(day), other.center);
      const needs = (team?.minutes_between || 0) + around.reduce((sum, one) => sum + one.minutes, 0);
      const has = Math.floor((next.startMs - first.endMs) / 60000);
      if (has < needs) return { ...found, code: 'TOO_CLOSE', field: 'window_start', needs, has, around, shared: found.code };
    }
  }
  return null;
}

/** The refusal in words, or null. For ./oneRoute.js. */
async function clash(day, things, spans, others, way) {
  const [{ teams, equipment }, barriers] = await Promise.all([setOf(day), barriersOf(day.business_user_id)]);
  const extra = way === 'dates' ? 'dates' : null;
  const found = inTheWay({ day, spans, things, others, teams, barriers });
  if (found) {
    const { other } = found;
    const names = await itsNames(found, equipment);
    const when = `${dayText(other.date)}, ${rules.formatWindow(rules.hhmm(other.window_start), rules.hhmm(other.window_end))}`;
    const about = { user_ids: found.field === 'assigned_user_ids' || found.shared === 'WORKER_TAKEN' ? found.ids : [], equipment_ids: found.field === 'equipment_ids' || found.shared === 'EQUIPMENT_TAKEN' ? found.ids : [],
      other_day: { id: other.day_id, title: other.title, date: other.date, window_start: rules.hhmm(other.window_start), window_end: rules.hhmm(other.window_end) } };
    const are = found.ids.length > 1 ? 'are' : 'is';
    const text = found.code === 'TOO_CLOSE'
      ? `${names || 'This team'} ${names ? are : 'is'} on ${other.title} too, ${when}. The way between needs ${said(found.needs)}${found.around.length ? `, with the way around ${listed(found.around.map((one) => one.name))}` : ''}, and there ${found.has === 1 ? 'is' : 'are'} ${found.has}.`
      : found.whole ? `${other.title}, ${when}, names no team, so it takes everybody's time. Give that day a team first.`
        : `${names || 'This team'} ${names ? are : 'is'} on another route then: ${other.title}, ${when}${other.moved ? ', for a home that moved there' : ''}.`;
    return refuse(found.code, `${text} ${way === 'dates' ? 'Offer another date.' : 'Pick another time, or somebody or something else.'}`, extra || found.field, { ...about, ...(found.code === 'TOO_CLOSE' ? { needs_minutes: found.needs, has_minutes: found.has } : {}) });
  }
  if (!things.equipment.length || !spans.length) return null;
  const after = (teams.find((one) => one.id === day.team_id)?.minutes_between || 0) * 60000;
  const needed = spans.flatMap((span) => without(span, day)).map((span) => ({ startMs: span.startMs, endMs: span.endMs + after }));
  if (!needed.length) return null;
  const iso = (ms) => new Date(ms).toISOString();
  const taken = (await claims((q) => q.eq('business_id', day.business_user_id).not('booking_id', 'is', null).in('unit_id', things.equipment)
    .lt('guard_start', iso(Math.max(...needed.map((one) => one.endMs)))).gt('guard_end', iso(Math.min(...needed.map((one) => one.startMs))))))
    .map((row) => ({ ...row, startMs: Date.parse(row.guard_start), endMs: Date.parse(row.guard_end) })).sort((a, b) => a.startMs - b.startMs).find((row) => needed.some((span) => touching(span, row)));
  if (!taken) return null;
  const [from, to] = [taken.startMs, taken.endMs].map((ms) => DateTime.fromMillis(ms, { zone: day.timezone }));
  return refuse('EQUIPMENT_TAKEN', `${equipment.find((one) => one.id === String(taken.unit_id))?.name || 'Something this team brings'} is at an appointment then, ${dayText(from.toISODate())}, ${rules.formatWindow(from.toFormat('HH:mm'), to.toFormat('HH:mm'))}. ${way === 'dates' ? 'Offer another date.' : 'Pick another time or other equipment, or enter it as another job of that day.'}`,
    extra || 'equipment_ids', { equipment_ids: [String(taken.unit_id)], user_ids: [], other_day: null });
}
async function itsNames(found, equipment) {
  if (!found.ids.length) return null;
  if ((found.shared || found.code) === 'EQUIPMENT_TAKEN') return listed(found.ids.map((id) => equipment.find((one) => one.id === id)?.name || 'Something you picked'));
  const names = await namesOf(found.ids);
  return listed(found.ids.map((id) => names.get(id) || 'Somebody you picked'));
}

// How far around a day another one can still be too close: twice the longest way a crew can enter, and the ways around.
const AROUND_MS = 12 * HOUR_MS;

// ── What the crew's pages read ─────────────────────────────────

/** What a planner has to do about an open day of a team: [text]. Nothing of it was cancelled. */
async function needsOf(day, { teams, equipment, barriers, members, others, calendars, visits }) {
  const team = teams.find((one) => one.id === day.team_id);
  if (!team) return [];
  const out = [];
  const no = whyNot(day, { team, equipment, lasting: true });
  if (no) out.push(`${no.message} Homes that reserved keep their visit. Nobody new gets a place.`);
  const left = idsOf(day.assigned_user_ids).filter((id) => !members.has(id));
  if (left.length) out.push(`${left.length > 1 ? `${left.length} people` : 'Somebody'} on this route ${left.length > 1 ? 'aren\'t' : 'isn\'t'} in your business any more. Put somebody else on it.`);
  const span = busy.spanOf(day.service_date, rules.hhmm(day.window_start), rules.hhmm(day.window_end), day.timezone);
  const found = inTheWay({ day, spans: [span], things: { people: idsOf(day.assigned_user_ids), equipment: idsOf(day.equipment_ids), team: day.team_id }, others, teams, barriers });
  if (found) {
    const names = await itsNames(found, equipment) || team.name;
    const where = `${found.other.title}, ${dayText(found.other.date)}, ${rules.formatWindow(rules.hhmm(found.other.window_start), rules.hhmm(found.other.window_end))}`;
    out.push(found.code === 'TOO_CLOSE' ? `${names}: the way between this day and ${where} needs ${said(found.needs)}${found.around.length ? `, with the way around ${listed(found.around.map((one) => one.name))}` : ''}, and there ${found.has === 1 ? 'is' : 'are'} ${found.has}. Bring something or somebody else, or ask homes about another time.`
      : `${names}: also needed for ${where}. Bring something or somebody else.`);
  }
  if (calendars) out.push(...require('./calendars').needsOf(day, calendars, visits.get(String(day.id)) || []));
  return out;
}

async function context(businessUserId, coming = null) {
  const [teams, equipment, barriers, members, ahead, calendars] = await Promise.all([teamsOf(businessUserId, { archived: true }), equipmentOf(businessUserId, { archived: true }), barriersOf(businessUserId), membersOf(businessUserId), coming || comingDays(businessUserId), require('./calendars').context(businessUserId)]);
  const visits = calendars?.rows.length ? await store.bookingsByDay(ahead.map((day) => day.id)) : new Map();
  const spans = ahead.map((day) => busy.spanOf(day.service_date, rules.hhmm(day.window_start), rules.hhmm(day.window_end), day.timezone));
  const others = ahead.length ? await busy.spansOf(businessUserId, Math.min(...spans.map((one) => one.startMs)) - AROUND_MS, Math.max(...spans.map((one) => one.endMs)) + AROUND_MS) : [];
  return { teams, equipment, barriers, members, ahead, others, calendars, visits };
}

/** `team` on the crew's page of a day: { id, name, equipment, needs }, or null. */
async function view(day, { canEdit = false } = {}) {
  if (!day.team_id) return null;
  const all = await context(day.business_user_id, [day]);
  const team = all.teams.find((one) => one.id === day.team_id);
  if (!team) return null;
  const ahead = COMING.includes(day.status) && day.service_date >= rules.todayIn(day.timezone);
  return { id: team.id, name: team.name, equipment: all.equipment.filter((one) => idsOf(day.equipment_ids).includes(one.id)).map(({ id, name }) => ({ id, name })), needs: canEdit && ahead ? await needsOf(day, all) : [] };
}
/** The names of a business's teams, for lists: id → name. Null while it is off. */
const names = async (businessUserId, { live = false } = {}) => (on() ? new Map((await teamsOf(businessUserId, { archived: !live })).map((team) => [team.id, team.name])) : null);

const dayRef = (day) => ({ id: day.id, title: day.title, date_text: dayText(day.service_date) });

/** GET /business/:id/teams */
async function page(businessUserId, userId) {
  if (!on()) return { on: false };
  await days().editorOf(businessUserId, userId);
  const all = await context(businessUserId);
  const live = all.teams.filter((team) => !team.archived_at);
  const today = DateTime.utc().toISODate();
  const list = [];
  for (const team of live) {
    const mine = all.ahead.filter((day) => day.team_id === team.id);
    const needs = [];
    for (const day of mine) for (const text of await needsOf(day, all)) needs.push(`${day.title}, ${dayText(day.service_date)}: ${text}`); // eslint-disable-line no-await-in-loop -- reads names alone
    const gone = idsOf(team.people).filter((id) => !all.members.has(id));
    if (gone.length) needs.push(`${gone.length > 1 ? `${gone.length} people` : 'Somebody'} on this team ${gone.length > 1 ? 'aren\'t' : 'isn\'t'} in your business any more. Take them off.`);
    const work = team.work.map((one) => { const over = Boolean(one.until) && one.until < today; return { service: one.service, label: label(one.service), until: one.until || null, over, text: one.until ? `${over ? 'Ended' : 'Until'} ${fullDate(one.until)}` : 'No end date' }; });
    for (const one of work.filter((w) => w.over)) needs.push(`${one.label} ended ${fullDate(one.until)}. This team opens no new days for it. Enter the new date once it's renewed.`);
    list.push({ id: team.id, name: team.name, people: idsOf(team.people).map((id) => ({ id, name: all.members.get(id) || 'Left your business', left: !all.members.has(id) })),
      equipment_ids: idsOf(team.equipment_ids).filter((id) => all.equipment.some((one) => one.id === id && !one.archived_at)), work, hours: team.hours, days_off: team.days_off, area: team.area, reach_m: team.reach_m,
      far: { allowed: Boolean(team.far), text: team.far ? 'Pantopus said yes to 1,600 m for this team.' : '1,600 m needs Pantopus\'s yes for this team.' }, minutes_between: team.minutes_between, needs, coming: mine.length, updated_at: team.updated_at });
  }
  return {
    on: true, teams: list,
    equipment: all.equipment.filter((one) => !one.archived_at).map((one) => ({ id: one.id, name: one.name, kind: one.kind, out: one.out, teams: live.filter((team) => idsOf(team.equipment_ids).includes(one.id)).map((team) => team.name), updated_at: one.updated_at })),
    barriers: all.barriers.map(({ id, name, line, minutes, updated_at }) => ({ id, name, line, minutes, updated_at })),
    people: [...all.members].map(([id, name]) => ({ id, name })), services: rules.SERVICE_KEYS.map((key) => ({ key, label: label(key) })),
    reaches: REACHES.map((one) => ({ ...one, needs_yes: one.meters === FAR_M })), without_team: live.length ? all.ahead.filter((day) => !day.team_id).map(dayRef) : [],
  };
}

// ── Writing it down ────────────────────────────────────────────

const word = (value, field, what, max) => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > max) throw invalid(`${what} needs a name of up to ${max} characters.`, field);
  return text;
};
const whole = (value, field, min, max, words) => {
  if (value === null || value === '' || !Number.isInteger(Number(value)) || Number(value) < min || Number(value) > max) throw invalid(words, field);
  return Number(value);
};
const idFrom = (value, field) => {
  if (!UUID.test(String(value || ''))) throw invalid('Pick it from the list.', field);
  return String(value).toLowerCase();
};
const listFrom = (value, field, max, words) => {
  if (!Array.isArray(value) || value.length > max) throw invalid(words, field);
  return value;
};
function spansFrom(value, field, { open = false, max }) {
  return listFrom(value ?? [], field, max, `List up to ${max}.`).map((one, i) => {
    const to = one?.to ?? (open ? null : one?.from);
    if (!isDate(one?.from) || (to !== null && (!isDate(to) || to < one.from))) throw invalid('Pick a first and a last day.', `${field}.${i}`);
    return { from: one.from, to };
  }).sort((a, b) => a.from.localeCompare(b.from));
}
function hoursFrom(value) {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw invalid('Set the hours for each weekday.', 'hours');
  const out = {};
  for (const [key, list] of Object.entries(value)) {
    if (!/^[1-7]$/.test(key)) throw invalid('Set the hours for each weekday.', 'hours');
    const spans = listFrom(list ?? [], `hours.${key}`, 4, 'Up to four stretches a day.').map((one) => ({ start: String(one?.start || ''), end: String(one?.end || '') })).sort((a, b) => a.start.localeCompare(b.start));
    if (spans.some((one, i) => !TIME.test(one.start) || !TIME.test(one.end) || one.end <= one.start || (i > 0 && one.start < spans[i - 1].end))) throw invalid('Give hours like 08:00 to 17:00, one after the other.', `hours.${key}`);
    if (spans.length) out[key] = spans;
  }
  if (!Object.keys(out).length) throw invalid('Pick at least one day, or leave the hours open.', 'hours');
  return out;
}
const pointFrom = (latitude, longitude, field) => {
  const point = [latitude, longitude].map((one) => (typeof one === 'number' ? one : NaN));
  if (!point.every(Number.isFinite) || Math.abs(point[0]) > 90 || Math.abs(point[1]) > 180) throw invalid('Pick it on the map.', field);
  return point;
};

const FIELDS = {
  name: (value) => word(value, 'name', 'The team', 40),
  people: async (value, { businessUserId, before }) => {
    const ids = idsOf(listFrom(value, 'people', 12, 'Pick up to twelve people.').map((id) => idFrom(id, 'people')));
    if (!ids.length) throw invalid('Pick who is on this team.', 'people');
    const members = await membersOf(businessUserId);
    // Somebody who left stands on it until they are taken off, and never comes onto it.
    if (ids.some((id) => !members.has(id) && !idsOf(before?.people).includes(id))) throw invalid('Somebody you picked isn\'t in your business any more.', 'people');
    return ids;
  },
  equipment_ids: async (value, { businessUserId }) => {
    const ids = idsOf(listFrom(value ?? [], 'equipment_ids', 12, 'Pick up to twelve.').map((id) => idFrom(id, 'equipment_ids')));
    const have = ids.length ? await equipmentOf(businessUserId) : [];
    if (ids.some((id) => !have.some((one) => one.id === id))) throw invalid('Something you picked isn\'t on your list any more.', 'equipment_ids');
    return ids;
  },
  work: (value) => {
    const list = listFrom(value, 'work', 20, 'Pick the work this team does.').map((one, i) => {
      if (!rules.SERVICE_KEYS.includes(one?.service)) throw invalid('Pick the work from the list.', `work.${i}.service`);
      if (one.until != null && !isDate(one.until)) throw invalid('Pick the last day it counts, or none.', `work.${i}.until`);
      return { service: one.service, until: one.until || null };
    });
    if (!list.length || new Set(list.map((one) => one.service)).size < list.length) throw invalid('Pick the work this team does, each once.', 'work');
    return list;
  },
  hours: hoursFrom,
  days_off: (value) => spansFrom(value, 'days_off', { max: 40 }),
  area: (value) => {
    if (value == null) return null;
    const [latitude, longitude] = pointFrom(value.latitude, value.longitude, 'area');
    return { latitude, longitude, radius_m: whole(value.radius_m, 'area', 500, 160000, 'Set how far around that point the team works.') };
  },
  reach_m: (value) => {
    if (!REACHES.some((one) => one.meters === value && one.meters < FAR_M)) throw invalid('Pick 200, 400 or 800 m.', 'reach_m');
    return value;
  },
  minutes_between: (value) => whole(value, 'minutes_between', 0, 240, 'Say how many minutes this team needs from one street to the next, packing up included.'),
};
const EQUIPMENT = {
  name: (value) => word(value, 'name', 'It', 40),
  kind: (value) => { if (!['vehicle', 'equipment'].includes(value)) throw invalid('Pick vehicle or equipment.', 'kind'); return value; },
  out: (value) => spansFrom(value, 'out', { open: true, max: 20 }),
};
const BARRIER = {
  name: (value) => word(value, 'name', 'The barrier', 60),
  line: (value) => {
    const line = listFrom(value, 'line', 20, 'Draw it with 2 to 20 points.').map((point) => pointFrom(point?.[0], point?.[1], 'line'));
    if (line.length < 2) throw invalid('Draw it with 2 to 20 points.', 'line');
    return line;
  },
  minutes: (value) => whole(value, 'minutes', 1, 240, 'Say how many minutes longer the way around takes.'),
};
const KINDS = {
  teams: { table: 'CrewDayTeam', fields: FIELDS, needed: ['name', 'people', 'work', 'reach_m', 'minutes_between'], gone: 'That team isn\'t there any more.' },
  equipment: { table: 'CrewDayEquipment', fields: EQUIPMENT, needed: ['name', 'kind'], gone: 'That isn\'t on your list any more.' },
  barriers: { table: 'CrewDayBarrier', fields: BARRIER, needed: ['name', 'line', 'minutes'], gone: 'That barrier isn\'t there any more.' },
};

async function may(businessUserId, userId) {
  if (!on()) throw new CrewDayError(404, 'NOT_FOUND', 'This isn\'t open yet.');
  await days().editorOf(businessUserId, userId);
}
async function oneOf(kind, businessUserId, id) {
  const { data, error } = UUID.test(String(id || '')) ? await supabaseAdmin.from(kind.table).select('*').eq('id', id).eq('business_user_id', businessUserId).maybeSingle() : { data: null };
  if (error) throw store.unavailable(kind.table, error);
  if (!data || data.archived_at) throw new CrewDayError(404, 'NOT_FOUND', kind.gone);
  return data;
}

/** POST and PATCH of a team, a vehicle or a barrier. With an `id` of the app's own the same one is made once, however often it comes. */
async function save(what, businessUserId, userId, body = {}, id = null) {
  await may(businessUserId, userId);
  const kind = KINDS[what];
  const before = id ? await oneOf(kind, businessUserId, id) : null;
  if (before && body.updated_at && Date.parse(body.updated_at) !== Date.parse(before.updated_at)) throw refuse('CHANGED', 'Somebody just changed this. Refresh and look again.');
  const row = {};
  for (const [key, read] of Object.entries(kind.fields)) if (body[key] !== undefined || (!before && kind.needed.includes(key))) row[key] = await read(body[key], { businessUserId, before }); // eslint-disable-line no-await-in-loop -- in the form's order
  if (before && !Object.keys(row).length) throw invalid('Nothing to change.');
  if (before) {
    const { data, error } = await supabaseAdmin.from(kind.table).update({ ...row, updated_at: nowIso() }).eq('id', before.id).eq('updated_at', before.updated_at).select('id').maybeSingle();
    if (error) throw store.unavailable(kind.table, error);
    if (!data) throw refuse('CHANGED', 'Somebody just changed this. Refresh and look again.');
  } else {
    const own = body.id === undefined ? {} : { id: idFrom(body.id, 'id') };
    const { error } = await supabaseAdmin.from(kind.table).insert({ ...row, ...own, business_user_id: businessUserId, ...(what === 'teams' ? { created_by: userId } : {}) });
    if (error && error.code !== '23505') throw store.unavailable(kind.table, error);
    // The same tap again, or another business's id: that one isn't found here.
    if (error) await oneOf(kind, businessUserId, own.id);
  }
  if (what === 'barriers') await markAll(businessUserId);
  return page(businessUserId, userId);
}

/** DELETE. A team or a vehicle is archived, since past days name it. */
async function remove(what, businessUserId, userId, id) {
  await may(businessUserId, userId);
  const kind = KINDS[what];
  const one = await oneOf(kind, businessUserId, id).catch((err) => { if (err.code === 'NOT_FOUND') return null; throw err; });
  if (!one) return page(businessUserId, userId);
  if (what === 'barriers') {
    const { error } = await supabaseAdmin.from(kind.table).delete().eq('id', one.id);
    if (error) throw store.unavailable(kind.table, error);
    await markAll(businessUserId);
    return page(businessUserId, userId);
  }
  const using = (await comingDays(businessUserId)).filter((day) => (what === 'teams' ? day.team_id === one.id : idsOf(day.equipment_ids).includes(one.id)));
  if (using.length) throw refuse('IN_USE', `${one.name} is on ${using.length === 1 ? 'an open day' : `${using.length} open days`}. Give ${using.length === 1 ? 'it' : 'them'} ${what === 'teams' ? 'another team' : 'something else'} first.`, null, { days: using.map(dayRef) });
  const { error } = await supabaseAdmin.from(kind.table).update({ archived_at: nowIso(), updated_at: nowIso() }).eq('id', one.id).is('archived_at', null);
  if (error) throw store.unavailable(kind.table, error);
  if (what === 'teams') await require('./calendars').left(businessUserId, { teamId: one.id });
  return page(businessUserId, userId);
}

// ── Barriers on a day ──────────────────────────────────────────

// Reservations can predate an open day. Check the proposed team and
// complete business lines, not just the lines of a different open day.
async function groupArea(offer, request) {
  const { business_user_id: business, radius_m: meters } = offer;
  if (!business || !Number.isInteger(meters) || !Array.isArray(request.pilot?.barriers ?? [])) return null;
  const area = { center: { latitude: request.center_latitude, longitude: request.center_longitude },
    radius_m: meters, barriers: (request.pilot?.barriers || []).map(line => ({ line })) };
  if (!on()) return offer.team_id || meters > 400 ? null : area;
  try {
    const team = await pick(business, { team_id: offer.team_id || null });
    if (!team && meters > 400) return null;
    if (team) await mustFit({ ...offer, ...team, service: request.service, center_latitude: request.center_latitude, center_longitude: request.center_longitude });
  } catch (err) {
    if (err instanceof CrewDayError && err.status < 500) return null;
    throw err;
  }
  const lines = await require('./clock').everyRow(() => supabaseAdmin.from('CrewDayBarrier')
    .select('id,line').eq('business_user_id', business), 'group_barriers');
  area.barriers.push(...lines);
  return area;
}

/** The barriers near a day's homes, as the day keeps them: a home on the other side is outside its area (./rules.js, inArea). [] when there is none. */
function near(day, barriers) {
  const center = pointOf(day);
  const pad = Number(day.radius_m) / 111000;
  const wide = pad / Math.max(0.2, Math.cos((center.latitude * Math.PI) / 180));
  // A box around the circle: a line that never comes into it stands between nobody.
  const inBox = (line) => Math.max(...line.map((p) => p[0])) >= center.latitude - pad && Math.min(...line.map((p) => p[0])) <= center.latitude + pad && Math.max(...line.map((p) => p[1])) >= center.longitude - wide && Math.min(...line.map((p) => p[1])) <= center.longitude + wide;
  return barriers.map((one) => one.line).filter(inBox);
}
/** For the moment a day opens: { barriers } or nothing. */
async function mark(day) {
  if (!on() || !day.team_id) return {};
  const lines = near(day, await barriersOf(day.business_user_id));
  return lines.length ? { barriers: lines } : {};
}
/** After a barrier changed: every open day of a team keeps the new ones. Homes that reserved stay. */
async function markAll(businessUserId) {
  const [ahead, barriers] = await Promise.all([comingDays(businessUserId), barriersOf(businessUserId)]);
  for (const one of ahead.filter((day) => day.team_id)) {
    let day = one;
    for (let left = 3; day && left > 0; left -= 1) {
      const lines = near(day, barriers);
      if (JSON.stringify(day.pilot?.barriers || []) === JSON.stringify(lines)) break;
      try {
        const { barriers: _was, ...rest } = day.pilot || {};
        await days().update(day, { pilot: { ...rest, ...(lines.length ? { barriers: lines } : {}) } }); // eslint-disable-line no-await-in-loop -- a few days
        break;
      } catch (err) {
        if (err.code !== 'CHANGED' || left === 1) { logger.warn('crewDay.barriers_not_kept', { crewDayId: one.id, error: err.message }); break; }
        day = await store.getDay(one.id); // eslint-disable-line no-await-in-loop
      }
    }
  }
}

// ── Each team's schedule ───────────────────────────────────────

/** GET /business/:id/schedule?from=&days= : what takes each team's time. Of an appointment only its hours: no customer, no reason. */
async function schedule(businessUserId, userId, { from, days: count = 7 } = {}) {
  await may(businessUserId, userId);
  if (!isDate(from)) throw invalid('Pick the first day.', 'from');
  const many = whole(count, 'days', 1, 14, 'Pick 1 to 14 days.');
  const zone = await days().homeZone(businessUserId);
  const [start, end] = [DateTime.fromISO(from, { zone }), DateTime.fromISO(from, { zone }).plus({ days: many })];
  const [startIso, endIso] = [start.toUTC().toISO(), end.toUTC().toISO()];
  const every = (what, query) => require('./clock').everyRow(query, `schedule_${what}`);
  const [teams, equipment, spans, bookings, asked] = await Promise.all([teamsOf(businessUserId), equipmentOf(businessUserId, { archived: true }), busy.spansOf(businessUserId, start.toMillis(), end.toMillis()),
    every('bookings', () => supabaseAdmin.from('Booking').select('id, start_at, end_at, guard_start, guard_end, host_user_id').eq('owner_type', 'business').eq('owner_id', businessUserId).in('status', ['pending', 'confirmed'])
      .or(bookingOverlap(startIso, endIso))),
    every('requests', () => supabaseAdmin.from('Dispatch').select('id, scheduled_start_at, scheduled_end_at').eq('accepted_fulfiller_id', businessUserId).in('status', ['scheduled', 'changed', 'in_motion']).lt('scheduled_start_at', endIso).gt('scheduled_end_at', startIso))]);
  const held = bookings.length ? await claims((q) => q.eq('business_id', businessUserId).not('booking_id', 'is', null).lt('guard_start', endIso).gt('guard_end', startIso)) : [];
  const people = await namesOf(spans.flatMap((one) => one.userIds || []));
  const dates = Array.from({ length: many }, (_, i) => start.plus({ days: i }).toISODate());
  const told = (kind, date, hours, more = {}) => ({ date, date_text: dayText(date), start: hours.start, end: hours.end, time_text: rules.formatWindow(hours.start, hours.end), kind, title: null, crew_day_id: null, shares: [], ...more });
  const ms = (at) => (typeof at === 'number' ? at : Date.parse(at));
  const timed = (kind, first, last) => dates.map((date) => [date, days().onDate(ms(first), ms(last), date, zone)]).filter(([, hours]) => hours).map(([date, hours]) => told(kind, date, hours));
  const nameOf = new Map(teams.map((team) => [team.id, team.name]));
  const shares = (one) => spans.filter((other) => other.day_id !== one.day_id && other.date === one.date && other.team_id && other.team_id !== one.team_id).map((other) => {
    const both = [...(one.userIds || []).filter((id) => (other.userIds || []).includes(id)).map((id) => people.get(id) || 'Somebody'), ...idsOf(one.equipment_ids).filter((id) => idsOf(other.equipment_ids).includes(id)).map((id) => equipment.find((e) => e.id === id)?.name || 'Something')];
    return both.length ? `${listed(both)}: also with ${nameOf.get(other.team_id) || 'another team'}, ${rules.formatWindow(rules.hhmm(other.window_start), rules.hhmm(other.window_end))}` : null;
  }).filter(Boolean);
  const routes = spans.filter((one) => dates.includes(one.date)).map((one) => ({ team_id: one.team_id, people: one.userIds || [], equipment: idsOf(one.equipment_ids), all: !one.team_id && !one.userIds,
    list: [told(one.moved ? 'moved_visit' : 'crew_day', one.date, { start: rules.hhmm(one.window_start), end: rules.hhmm(one.window_end) }, { title: one.title, crew_day_id: one.day_id, shares: shares(one) })] }));
  const appointments = bookings.map((b) => {
    const host = hostOf(b, businessUserId);
    return { team_id: null, people: host ? [host] : [], equipment: held.filter((row) => String(row.booking_id) === String(b.id)).map((row) => String(row.unit_id)), all: !host, list: timed('appointment', b.guard_start || b.start_at, b.guard_end || b.end_at) };
  });
  const outside = (await require('./calendars').jobs(businessUserId, start.toMillis(), end.toMillis())).map((job) => ({ team_id: job.team_id, people: job.team, equipment: [], all: false, list: timed('calendar', job.startMs, job.endMs) }));
  const all = [...routes, ...appointments, ...outside, ...asked.map((d) => ({ team_id: null, people: [], equipment: [], all: true, list: timed('request', d.scheduled_start_at, d.scheduled_end_at) }))];
  const inOrder = (list) => list.flatMap((one) => one.list).sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  const its = (one, team) => !one.all && (one.team_id ? one.team_id === team.id : one.people.some((id) => idsOf(team.people).includes(id)) || one.equipment.some((id) => idsOf(team.equipment_ids).includes(id)));
  return { from, days: many, teams: teams.map((team) => ({ id: team.id, name: team.name, spans: inOrder(all.filter((one) => its(one, team))) })), business: inOrder(all.filter((one) => one.all)) };
}

// ── While a date is planned ────────────────────────────────────

/** Beside a date in the form (./dateCheck.js): { free, user_ids, code, text }. It only tells; opening asks again. */
async function tell(day) {
  try {
    await mustFit(day);
    await require('./oneRoute').mustBeFree(day);
  } catch (err) {
    if (!(err instanceof CrewDayError) || err.status >= 500) throw err;
    return { free: false, user_ids: err.extra?.user_ids || [], code: err.code, text: err.message };
  }
  return { free: true, user_ids: [], text: 'This team is free then, with everything it brings.' };
}

/** PUT /api/admin/street-days/teams/:teamId/far { allowed, note }: Pantopus's own yes to 1,600 m, or its end. Days that are open stay. */
async function setFar(teamId, operatorId, { allowed, note } = {}) {
  if (!on()) throw new CrewDayError(404, 'NOT_FOUND', 'This isn\'t open yet.');
  if (typeof allowed !== 'boolean') throw invalid('Say yes or no.', 'allowed');
  const text = String(note || '').trim();
  if (allowed && (!text || text.length > 500)) throw invalid('Write down why, in up to 500 characters.', 'note');
  const { data, error } = UUID.test(String(teamId)) ? await supabaseAdmin.from('CrewDayTeam').update({ far: allowed ? { at: nowIso(), by: operatorId, note: text } : null, updated_at: nowIso() }).eq('id', teamId).is('archived_at', null).select('id, name, business_user_id, far').maybeSingle() : { data: null };
  if (error) throw store.unavailable('CrewDayTeam', error);
  if (!data) throw new CrewDayError(404, 'NOT_FOUND', KINDS.teams.gone);
  return { team: data };
}

module.exports = { on, groupArea, comingDays, without, REACHES, AROUND_MS, mustFit, blocks, pick, hostOf, bookingOverlap, only, clash, view, names, page, save, remove, mark, schedule, tell, setFar, idsOf };
