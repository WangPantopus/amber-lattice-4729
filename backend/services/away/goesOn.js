'use strict';

/**
 * What Pantopus goes on doing while somebody is away, and what they paused for a trip and may want back
 * (16-home-while-away-contract.md, section 6). The rows are those of Taken care of, with the time that falls in the trip. Nothing
 * stops by itself, and nothing starts again by itself.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const planSeries = require('../plans/planSeries');
const takingCare = require('../ai/takingCare');
const rules = require('../ai/rules');
const { inZone, dayAndTime, monthDay, capital, iso } = require('../ai/plainTimes');
const { pickupsIn } = require('./rows');
const store = require('./store');
const { endsOf } = require('./trip');

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const REMIND_MS = 3 * DAY_MS;
const KEEP_MS = 30 * DAY_MS;

/** The first time of a plan set to repeat that starts in [from, to), or null. */
function seriesIn(plan, from, to) {
  let last = plan;
  for (let n = 0; n < 120; n += 1) {
    const next = planSeries.nextTimes(last, 0);
    if (!next || Date.parse(next.startsAt) >= to) return null;
    if (Date.parse(next.startsAt) >= from) return Date.parse(next.startsAt);
    last = { ...last, series_index: (last.series_index || 1) + 1, post: { ...last.post, event_date: next.startsAt, event_end_date: next.endsAt } };
  }
  return null;
}

/** When a weekly plan is next posted in [from, to), or null: every week at the same moment, until it ends. */
function weeklyIn(rule, from, to) {
  const next = inZone(rule.next_run_at, rule.config?.timezone);
  if (!next) return null;
  // By that place's clock, also across a change of the clocks.
  let at = next.plus({ weeks: Math.max(0, Math.floor((from - next.toMillis()) / WEEK_MS)) });
  while (at.toMillis() < from) at = at.plus({ weeks: 1 });
  return at.toMillis() < to && !(Date.parse(rule.ends_at) < at.toMillis()) ? at.toMillis() : null;
}

/**
 * The rows for this trip: what has a time in the days that are left of it, and what was paused from the page and is still off.
 * @param {{ found: object, comingUp: object[], off: object[] }} care  takingCare.rowsNow
 */
async function goesOn({ userId, trip, record, care }) {
  const from = Math.max(trip.first.toMillis(), trip.now.toMillis());
  const to = trip.back.toMillis();
  const { found } = care;
  const times = new Map();
  if (!found.paused && from < to) {
    for (const rule of found.on) {
      if (rule.kind === 'plan_repeat') times.set(`rule:${rule.id}`, { at: weeklyIn(rule, from, to), say: (at) => `Posts again ${dayAndTime(at, trip.now)}` });
      else {
        // eslint-disable-next-line no-await-in-loop -- a person has a few
        const [first] = await pickupsIn(trip, userId, rule.home_id) || [];
        times.set(`rule:${rule.id}`, { at: first ? first.evening.set({ hour: 18 }).toMillis() : null, say: (at) => `${at.toFormat('cccc')} evening, ${monthDay(at, trip.now)}` });
      }
    }
    for (const { plan } of found.series) times.set(`plan:${plan.post_id}`, { at: seriesIn(plan, from, to), say: (at) => `Next: ${dayAndTime(at, trip.now)}` });
    for (const item of found.waiting) {
      const at = Date.parse(item.due_at);
      times.set(`follow_up:${item.id}`, { at: at >= from && at < to ? at : null, say: (when) => capital(dayAndTime(when, trip.now)) });
    }
  }
  const on = care.comingUp.flatMap((row) => {
    const time = times.get(row.id);
    if (!time?.at) return [];
    const line = time.say(inZone(time.at, trip.zone));
    // Nothing that forgets it or keeps it going longer belongs here.
    return [{ ...row, line, next_at: iso(time.at), detail: { ...row.detail, next: line }, lately: [], controls: controlsOf(row) }];
  }).sort((a, b) => Date.parse(a.next_at) - Date.parse(b.next_at));
  return [...on, ...backRows(record, care)];
}

// What has no pause of its own opens its page: a check-back's is Taken care of.
const TAKEN_CARE_OF = { kind: 'open', label: 'See it', style: 'plain', id: null, link: 'pantopus://settings/rules', on_row: false, confirm: null };
// Asked first here: from this page a pause outlives the trip.
const askFirst = (row, one) => (one.kind !== 'pause' ? one : { ...one,
  confirm: { title: `Pause “${row.title}”?`, body: "It stays paused until you turn it on again. We'll remind you when you're back.", yes: 'Pause', no: 'Keep it on' } });
const controlsOf = (row) => { const fit = row.controls.filter((one) => ['pause', 'open'].includes(one.kind)); return fit.length ? fit.map((one) => askFirst(row, one)) : [TAKEN_CARE_OF]; };

/** What this record says was paused from the page, as far as it is still there and still off. */
const backRows = (record, care) => (record?.outcome.paused || []).flatMap((id) => care.off.filter((row) => row.id === `rule:${id}`))
  .map((row) => ({ ...row, lately: [], controls: row.controls.filter((one) => one.kind === 'turn_on') }));

/**
 * "Turn these back on?": for the last trip that is over or canceled and has something of it still off: { id, title, rows, until }, or
 * null. `until` (ms): how long Needs you says so; the page has it for as long as the record is kept.
 */
async function turnOn({ records, care }) {
  const open = records.filter((record) => record.outcome.paused?.length && !record.outcome.done);
  if (!open.length) return null;
  const ends = await endsOf(open);
  const over = open.filter((record) => ends.get(record.id).over);
  if (!over.length) return null;
  const { off } = await care();
  for (const record of over) {
    const rows = backRows(record, { off });
    if (rows.length) return { id: record.id, title: 'Turn these back on?', rows, until: (ends.get(record.id).since || Date.now()) + REMIND_MS };
  }
  return null;
}

/** Their own rule, on now, to be paused; `{ gone: true }` when there is no such one any more, `{ off: true }` when it is off already. */
async function ruleToPause(userId, ruleId) {
  const rule = (await rules.readRules(userId)).find((one) => one.id === ruleId);
  return !rule ? { gone: true } : { off: !rule.enabled };
}

/**
 * Deletes what is kept of trips that are long over, and notes when a cancellation was first seen, so that its reminder ends.
 * Runs whatever the switch says.
 */
async function tidy({ now = Date.now() } = {}) {
  let removed = 0;
  let after = '00000000-0000-0000-0000-000000000000';
  for (let batch = 0; batch < 100; batch += 1) {
    // eslint-disable-next-line no-await-in-loop -- one batch after the other
    const records = await store.read(store.rows().gt('id', after).order('id', { ascending: true }).limit(100));
    if (!records.length) break;
    // eslint-disable-next-line no-await-in-loop
    const ends = await endsOf(records);
    const gone = [];
    for (const record of records) {
      const { over, canceled, since } = ends.get(record.id);
      const waits = record.outcome.paused?.length > 0 && !record.outcome.done;
      if (canceled ? !waits || (since && now - since > REMIND_MS) : over && now - since > KEEP_MS) gone.push(record.id);
      // eslint-disable-next-line no-await-in-loop -- few trips are canceled
      else if (canceled && !since) await store.change(record.user_id, record.subject.id, (outcome) => ({ ...outcome, over_at: new Date(now).toISOString() }));
    }
    // eslint-disable-next-line no-await-in-loop
    if (gone.length) removed += (await store.read(supabaseAdmin.from('AgentRequest').delete().in('id', gone).eq('kind', store.KIND).select('id'))).length;
    after = records[records.length - 1].id;
    if (records.length < 100) break;
  }
  return { removed };
}

module.exports = { goesOn, turnOn, ruleToPause, tidy };
