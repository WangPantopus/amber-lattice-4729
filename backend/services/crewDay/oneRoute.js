'use strict';

/**
 * Nobody works two routes at the same time (docs/product/crew-day/README.md, D22). Whoever is named on a day can't be named on another open day of the
 * same crew over the same hours, and neither where a home of either day moved to another date or time.
 *
 *  - Asked when a day opens, when people are added to an open one, and when a crew offers homes other dates. A day that names nobody is about no person:
 *    it goes by the crew's calendar alone (./places.js), as before.
 *  - The day of a team (./teams.js) brings more that is never in two places: its vehicles, its equipment and the team itself, with the way between two streets. Asked here in
 *    the same way, and decided by the database as well.
 *  - A person who is taken off, or stays, is never in the way: only who comes on is asked about. An overlap from before this rule stays until somebody changes it.
 *  - Two at the same moment, on whatever servers: each writes down first what it is about to take, and then looks. So at least one of them sees the other,
 *    and nobody goes on who sees one. Whoever steps back looks again a moment later. What was written down goes again right after.
 *  - The answer names people and a day of this crew, to its own planners. That somebody works for another crew then is said to nobody, and not looked for.
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const busy = require('./busy');
const rules = require('./rules');
const store = require('./store');

const teams = () => require('./teams');
const { CrewDayError } = rules;
const KIND = 'route_claim';
// A claim belongs to a change under way, or to one that died.
const CLAIM_MS = 2 * 60 * 1000;
const TRIES = 4;

const idsOf = (people) => [...new Set((people || []).map(String))];
const overlaps = (a, b) => a.startMs < b.endMs && b.startMs < a.endMs;
/** `at`: { date, window_start, window_end } on this day's street. */
const spanAt = (at, day) => busy.spanOf(at.date, rules.hhmm(at.window_start), rules.hhmm(at.window_end), day.timezone);

/** What a person who comes onto this day takes on: its own hours, and those of every home that moved away from them. What is over counts no more. */
async function spansFor(day, now) {
  const rows = day.id ? (await store.bookingsByDay([day.id])).get(String(day.id)).filter((b) => rules.ON_ROUTE.includes(b.status) && !busy.inside(b, day)) : [];
  return [{ date: day.service_date, window_start: day.window_start, window_end: day.window_end }, ...rows.map((b) => ({ date: b.service_date, window_start: b.window_start, window_end: b.window_end }))]
    .map((at) => spanAt(at, day)).filter((span) => span.endMs > now);
}

/** "Ana", "Ana and Ben", "Ana, Ben and Cy". */
async function namesOf(ids) {
  const { data, error } = await supabaseAdmin.from('User').select('id, first_name, name').in('id', ids);
  if (error) throw store.unavailable('route_names', error);
  const said = new Map((data || []).map((u) => [String(u.id), (u.first_name || u.name || '').trim()]));
  const names = ids.map((id) => said.get(id) || 'Somebody you picked');
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
}

/** What a day of a team brings beside its people: { equipment, team }. Null for any other day. `things`: only what comes onto it. */
const broughtBy = (day, things) => (teams().on() && day.team_id ? things || { equipment: teams().idsOf(day.equipment_ids), team: day.team_id } : null);
/** The same for a day of a team, up to half a day around: the way from one street to the next counts too. */
async function teamClash(day, people, spans, more, way) {
  if (!spans.length || !(people.length || more.equipment.length || more.team)) return null;
  const others = await busy.spansOf(day.business_user_id, Math.min(...spans.map((s) => s.startMs)) - teams().AROUND_MS, Math.max(...spans.map((s) => s.endMs)) + teams().AROUND_MS);
  return teams().clash(day, { people, ...more }, spans, others, way);
}

/** The refusal, or null: the first other route in the way, and everybody of `people` who is on it. */
async function clash(day, people, spans, way = 'Pick somebody else') {
  if (!people.length || !spans.length) return null;
  const others = (await busy.spansOf(day.business_user_id, Math.min(...spans.map((s) => s.startMs)), Math.max(...spans.map((s) => s.endMs))))
    .filter((other) => String(other.day_id) !== String(day.id) && other.userIds && spans.some((span) => overlaps(span, other)));
  const [first] = others.filter((other) => other.userIds.some((id) => people.includes(id)));
  if (!first) return null;
  const who = people.filter((id) => first.userIds.includes(id));
  const when = `${rules.formatDay(first.date, { long: true })}, ${rules.formatWindow(rules.hhmm(first.window_start), rules.hhmm(first.window_end))}`;
  return new CrewDayError(409, 'WORKER_TAKEN', `${await namesOf(who)} ${who.length > 1 ? 'are' : 'is'} on another route then: ${first.title}, ${when}${first.moved ? ', for a home that moved there' : ''}. Nobody can work two routes at once. ${way}, or take them off the other one first.`,
    { field: way === 'Offer another date' ? 'dates' : 'assigned_user_ids', user_ids: who, other_day: { id: first.day_id, title: first.title, date: first.date, window_start: rules.hhmm(first.window_start), window_end: rules.hhmm(first.window_end) } });
}

/** Refuses when one of `people` is on another route during any of `dates` ({ date, window_start, window_end }), or else the day's own hours and those of its moved homes. Reads only. */
async function mustBeFree(day, people = day.assigned_user_ids, { dates = null, now = Date.now() } = {}) {
  const ids = idsOf(people);
  const more = broughtBy(day);
  if (more) {
    if (dates) await teams().mustFit(day, dates);
    const no = await teamClash(day, ids, dates ? dates.map((at) => spanAt(at, day)) : await spansFor(day, now), more, dates ? 'dates' : 'day');
    if (no) throw no;
    return;
  }
  if (!ids.length) return;
  const refused = await clash(day, ids, dates ? dates.map((at) => spanAt(at, day)) : await spansFor(day, now), dates ? 'Offer another date' : undefined);
  if (refused) throw refused;
}

/** Somebody else is putting one of these people on a route over these hours at this very moment. */
async function underWay(day, people, spans, mine) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('crew_day_id, data').eq('kind', KIND).eq('data->>business_user_id', String(day.business_user_id)).neq('id', mine)
    .gt('created_at', new Date(Date.now() - CLAIM_MS).toISOString()).limit(200);
  if (error) throw store.unavailable(KIND, error);
  return data.some((e) => String(e.crew_day_id) !== String(day.id) && (e.data.people || []).some((id) => people.includes(id)) && (e.data.spans || []).some((other) => spans.some((span) => overlaps(span, other))));
}

/** One try at it: { done } or { busy: true } when somebody else is at the same people and hours. */
async function tryTaking(day, people, write, more) {
  const own = await spansFor(day, Date.now());
  // A team's things are told apart by their ids, like people. Whoever is at the same ones within half a day waits: the way between counts too.
  const ids = more ? [...people, ...more.equipment, ...(more.team ? [more.team] : [])] : people;
  const spans = more ? own.map((one) => ({ startMs: one.startMs - teams().AROUND_MS, endMs: one.endMs + teams().AROUND_MS })) : own;
  const mine = crypto.randomUUID();
  const { error } = await supabaseAdmin.from('CrewDayEvent').insert({ id: mine, crew_day_id: day.id, actor_role: 'system', kind: KIND, visible_to: 'operator', data: { business_user_id: String(day.business_user_id), people: ids, spans } });
  if (error) throw store.unavailable(KIND, error);
  try {
    // First who is about to, then who has: one that got through in between has taken its claim back and stands on its route.
    if (await underWay(day, ids, spans, mine)) return { busy: true };
    const refused = more ? await teamClash(day, people, own, more, 'day') : await clash(day, ids, spans);
    if (refused) throw refused;
    return { done: await write() };
  } finally {
    const { error: left } = await supabaseAdmin.from('CrewDayEvent').delete().eq('id', mine);
    // It is over by itself in two minutes.
    if (left) logger.warn('crewDay.route_claim_left', { crewDayId: day.id, error: left.message });
  }
}

/** Does `write`, which puts `people` on this day's route, only while none of them is on another one over its hours. `things`: of a team's day, { equipment, team } that come onto it; else all it brings. */
async function taking(day, people, write, things = null) {
  const ids = idsOf(people);
  const more = broughtBy(day, things);
  if (!ids.length && !(more && (more.equipment.length || more.team))) return write();
  for (let left = TRIES; left > 0; left -= 1) {
    /* eslint-disable no-await-in-loop -- again only when somebody was at it in the same moment; each waits another while, so one of them gets through */
    const { done, busy: again } = await tryTaking(day, ids, write, more);
    if (!again) return done;
    if (left > 1) await new Promise((resolve) => { setTimeout(resolve, 100 + Math.random() * 500); });
    /* eslint-enable no-await-in-loop */
  }
  throw new CrewDayError(409, 'CHANGED', 'Somebody is putting one of these people on another route over these hours right now. Try again in a moment.');
}

module.exports = { KIND, mustBeFree, taking };
