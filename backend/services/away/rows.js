'use strict';

/**
 * What falls at home in the days somebody is away (16-home-while-away-contract.md, section 4): the household's tasks as this person
 * sees them, and the bins of each evening before a pickup. A task that comes back is one row and as good as its worst day.
 *
 * It says what is known and no more: a task is on somebody's list, whether or not they do it or are there, and one of a day that went by
 * is open until it is ticked off. So a row never tells one of two people who travel together anything about the other. `ticked` is for
 * what somebody really said yes to, or has done: the apps draw their tick by it alone.
 * Everything here is for the person alone. Nothing is stored and nothing is sent.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { localDisplayNames } = require('../../utils/identityProfiles');
const { nextHouseholdPickup } = require('../addressCalendarService');
const homeRecordService = require('../homeRecordService');
const homeAsks = require('../homeAsks');
const { currentOccupancy } = require('../../utils/homeAccessPolicy');
const { readByIds } = require('../businessMoney/shared');
const { clip, firstNameOf } = require('../ai/assistantKit');
const { dayAndTime } = require('../ai/plainTimes');
const store = require('./store');

const MOST_DAYS = 200;
const OPEN = ['open', 'in_progress'];
// Who may be given a task sees these; for the others the task itself says who may.
const SEEN_BY_ALL = ['public', 'members'];
// What somebody gets who is given a task: the fixed words of that notice.
const TASK_NOTICE = 'A Home task was assigned to you. Open Pantopus to view the current task details.';
const NO_NAME = 'Waiting for an answer';
const COMES_BACK = (name) => `If you give this one to ${name}, ${name} has only this one. The ones after it stay as they are.`;

const listed = (words) => (words.length <= 1 ? words[0] || '' : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);
const dayOf = (at) => at.toFormat('cccc, LLLL d');
const button = (kind, label, extra = {}) => ({ kind, label, style: 'plain', ...extra });
const none403 = (err) => { if ([403, 404].includes(err?.statusCode) || [403, 404].includes(err?.status)) return null; throw err; };

// ─── Tasks that come back ──────────────────────────────────────────────────

/** The times of a repeating task from its next one on, until `until`: days that a month doesn't have are left out, as the server makes them. */
function nextTimes(schedule, until) {
  const next = DateTime.fromISO(schedule.next_due_at, { zone: schedule.timezone });
  const times = [];
  for (let n = 0; n < 400; n += 1) {
    const at = schedule.frequency === 'MONTHLY' ? next.plus({ months: n * schedule.interval }) : next.plus({ days: n * schedule.interval * (schedule.frequency === 'WEEKLY' ? 7 : 1) });
    if (at >= until) break;
    if (schedule.frequency !== 'MONTHLY' || at.day === next.day) times.push(at);
  }
  return times;
}

/** Whether a task due then is one that this repeat made: nothing else says so, except its title. */
function isOneOf(schedule, due) {
  const next = DateTime.fromISO(schedule.next_due_at, { zone: schedule.timezone });
  const at = due.setZone(schedule.timezone);
  if (at >= next || at.hour !== next.hour || at.minute !== next.minute) return false;
  if (schedule.frequency === 'MONTHLY') return at.day === next.day && Math.round(next.diff(at, 'months').months) % schedule.interval === 0;
  return Math.round(next.startOf('day').diff(at.startOf('day'), 'days').days) % (schedule.interval * (schedule.frequency === 'WEEKLY' ? 7 : 1)) === 0;
}

/** "March 9 and 11", "March 20, April 3 and 17". */
const datesWords = (days) => listed(days.map((day, i) => day.toFormat(i && day.hasSame(days[i - 1], 'month') ? 'd' : 'LLLL d')));
/** "Every day", "Every Tuesday", "Tuesday, March 9", "March 9 and 11", or how many. */
function daysWords(days, schedule) {
  if (days.length === 1) return dayOf(days[0]);
  if (schedule.interval === 1 && schedule.frequency === 'DAILY') return 'Every day';
  if (schedule.interval === 1 && schedule.frequency === 'WEEKLY') return `Every ${days[0].toFormat('cccc')}`;
  return days.length <= 3 ? datesWords(days) : `${days.length} days from ${days[0].toFormat('LLLL d')}`;
}

// ─── The household's tasks ─────────────────────────────────────────────────

/** Whom each repeat that is on is for, by its first task: a new person on that task has only that one. Throws when it can't be read. */
async function repeatsFor(tasks) {
  const rows = await readByIds(tasks.filter((task) => task.automatic_recurrence?.state === 'active').map((task) => task.id),
    (ids) => supabaseAdmin.from('HomeTaskRecurrence').select('source_task_id, notes').in('source_task_id', ids));
  return new Map(rows.map((row) => [row.source_task_id, row.notes.assigned_to]));
}

/** "On Sam's list", "On Priya's and Sam's lists", or "On somebody's list" when a name isn't known. */
const onLists = (names) => (names.some((name) => !name) ? "On somebody's list" : `On ${listed(names.map((name) => `${name}'s`))} ${names.length === 1 ? 'list' : 'lists'}`);

/**
 * @returns {object[]} rows with `at` (ms), `row` as the person reads it, and what makes it open: `loose`, 'nobody' or 'mine' (else null),
 *   and `undone`, the days that went by without a tick.
 */
function taskRows({ tasks, repeats, trip, me, names, people, there }) {
  const { zone, first, back, home, now } = trip;
  const local = (value) => DateTime.fromISO(value, { zone: 'utc' }).setZone(zone);
  const within = (at) => at >= first && at < back;
  // Somebody who has left the household by then, or whose stay is over, does nothing there.
  const holder = (task, at) => { const id = task.assigned_to ? String(task.assigned_to) : null; return id === me || (id && there(id, at)) ? id : null; };
  const link = (task) => `pantopus://homes/${home.id}/tasks/${task.id}`;
  const givers = people.filter((one) => one.may_give);
  const open = tasks.filter((task) => OPEN.includes(task.status) && task.due_at);
  // `over`: no day of it is left, only ones that went by. Then it is open for those alone.
  const rowOf = (task, { days, day, holders, comesBack, undone = [], over = undone.length > 0 }) => {
    // As good as its worst day: one that nobody has, or that is the person's own, leaves the whole row open.
    const loose = holders.map((id, i) => ({ id, day: days[i] })).filter(({ id }) => !id || id === me);
    const mine = loose.length > 0 && loose.every(({ id }) => id === me);
    const whose = !loose.length ? onLists([...new Set(holders)].map((id) => names.get(id)))
      : `${mine ? 'Yours' : over ? "Nobody's" : "Nobody's yet"}${loose.length < holders.length ? ` on ${loose.length > 3 ? `${loose.length} of these days` : datesWords(loose.map((one) => one.day))}` : ''}`;
    const who = !undone.length ? whose : over && undone.length === 1 ? `${whose}, not ticked off yet`
      : `${whose}. ${undone.length === 1 ? `${undone[0].toFormat('cccc')}'s isn't` : `${undone.length} of the last days aren't`} ticked off yet`;
    const can = task.capabilities || {};
    const actions = [];
    if (loose.length) {
      if (!comesBack && can.can_edit && givers.length && SEEN_BY_ALL.includes(task.visibility)) {
        actions.push(button('task_give', `Give it to ${givers[0].name}`, {
          style: 'filled', home_id: home.id, task_id: task.id,
          people: givers.map((one) => ({ ...homeAsks.faceOf(one), says: TASK_NOTICE, line: `${one.name} sees “${clip(task.title, 80)}” and its day, ${dayOf(days[0])}. ${one.name} isn't told that you're away.` })),
        }));
      } else actions.push(button('open', 'Open the task', { link: link(task), note: comesBack && givers.length ? COMES_BACK(givers[0].name) : null }));
    } else if (undone.length) actions.push(button('open', 'Open the task', { link: link(task), note: null }));
    const open = loose.length > 0 || undone.length > 0;
    if (open) actions.push(button('away_hide', 'It can wait'));
    return {
      at: (undone[0] || days[0]).toMillis(), loose: over || !loose.length ? null : mine ? 'mine' : 'nobody', undone,
      row: { id: `task:${task.id}`, kind: 'task', title: clip(task.title, 120), day, who, state: open ? 'open' : 'covered', ticked: false, actions },
    };
  };

  const today = now.startOf('day');
  const rows = [];
  const taken = new Set();
  for (const task of tasks.filter((one) => one.automatic_recurrence?.state === 'active' && one.automatic_recurrence.next_due_at)) {
    const schedule = task.automatic_recurrence;
    const made = open.filter((one) => one.id === task.id
      || (!one.automatic_recurrence && one.title === task.title && String(one.created_by) === String(task.created_by) && isOneOf(schedule, local(one.due_at))));
    made.forEach((one) => taken.add(one.id));
    taken.add(task.id);
    const days = [
      ...made.map((one) => ({ at: local(one.due_at), who: holder(one, local(one.due_at)), there: true })),
      ...nextTimes(schedule, back).map((at) => ({ at: at.setZone(zone), who: holder({ assigned_to: repeats.get(task.id) }, at) })),
      // A day of it that went by counts only while its task is there, not ticked off.
    ].filter(({ at, there: isThere }) => within(at) && (isThere || at >= today)).sort((a, b) => a.at - b.at);
    const ahead = days.filter(({ at }) => at >= today);
    const undone = days.filter(({ at }) => at < today).map(({ at }) => at);
    const shown = ahead.length ? ahead : days;
    if (!shown.length) continue;
    rows.push(rowOf(task, { days: shown.map(({ at }) => at), day: daysWords(shown.map(({ at }) => at), schedule), holders: shown.map(({ who }) => who), comesBack: true, undone, over: !ahead.length }));
  }
  for (const task of open) {
    // A yes about the bins made it: the bins have their own row.
    if (taken.has(task.id) || (task.details?.job === 'bins' && task.details?.ref)) continue;
    const at = local(task.due_at);
    if (within(at)) rows.push(rowOf(task, { days: [at], day: dayOf(at), holders: [holder(task, at)], comesBack: false, undone: at < today ? [at] : [] }));
  }
  return rows;
}

// ─── The bins ──────────────────────────────────────────────────────────────

/** The pickups whose evening before falls in the trip and isn't over, or null when this person may not look them up. */
async function pickupsIn(trip, userId, homeId = trip.home.id) {
  const days = Math.min(MOST_DAYS, Math.ceil(trip.back.diff(trip.now, 'days').days) + 1);
  if (days < 1) return [];
  const found = await nextHouseholdPickup(homeId, { userId, now: trip.now.toJSDate(), windowDays: days }).catch((err) => (none403(err), undefined));
  if (found === undefined) return null;
  return (found?.days || []).map((day) => ({ ...day, ...homeAsks.binTimes(day.date, trip.now) }))
    .filter(({ evening, due }) => evening >= trip.first && evening < trip.back && due > trip.now);
}

/** When the bins can be asked for from here: "You can ask Sam from Sunday at 5:00 PM", or that they can't be; null while they can. */
function askLine({ now, firstAsk, lastAsk, name }) {
  const ever = firstAsk < lastAsk;
  if (ever && now < firstAsk) return `You can ask ${name} from ${dayAndTime(firstAsk, now)}`;
  return ever && now < lastAsk ? null : `These can't be asked for here${ever ? ' any more' : ''}. You can write to ${name} in a chat.`;
}

async function binRows({ pickups, asks, tasks, trip, me, names, people, there, canAsk, plans }) {
  if (!pickups.length) return [];
  const reminders = await homeAsks.remindedAt(trip.home.id, me);
  const free = canAsk ? people.filter((one) => one.may_ask).map(homeAsks.faceOf) : [];
  // Nobody at home can be asked only because the two aren't connected yet: the row says so.
  const later = canAsk && !free.length ? people.filter((one) => one.connect_first) : [];
  return Promise.all(pickups.map(async ({ date, kinds, evening, firstAsk, lastAsk }) => {
    const before = asks.filter((ask) => ask.date === date);
    const row = { id: `bins:${date}:${trip.now.toISODate()}`, kind: 'bins', title: homeAsks.binTitle(kinds), day: dayOf(evening) };
    const out = (who, state, actions = [], { loose = null, ticked = false } = {}) => ({ at: evening.set({ hour: 20 }).toMillis(), loose, undone: [], row: { ...row, who, state, ticked, actions } });
    // Whoever has them must still live or stay there on that evening.
    const night = evening.set({ hour: 20 });
    const has = before.find((ask) => ask.state === 'done' || (ask.state === 'accepted' && (ask.holder === me || there(ask.holder, night))));
    // A yes this person gave to somebody else at home: they are theirs, and only the two of them can change that.
    if (has?.state === 'accepted' && has.holder === me) return out('Yours', 'open', [button('open', 'Open the chat', { link: `pantopus://chat/${has.room_id}`, note: null }), button('away_hide', 'It can wait')], { loose: 'mine' });
    // A yes between two others is named only where the household's list of tasks names it.
    const known = has && (has.user_id === me || tasks.some((task) => task.details?.ref === has.message_id));
    if (has?.state === 'done') return out('Done', 'covered', [], { ticked: true });
    // Given on after the yes, they are on a list like any other task.
    if (has && has.holder !== has.asked) return out(known && names.get(has.holder) ? onLists([names.get(has.holder)]) : "On somebody's list", 'covered');
    if (has) return out(`${(known && names.get(has.holder)) || 'Somebody at home'} said yes`, 'covered', [], { ticked: true });
    const waiting = before.find((ask) => ask.state === 'asked' && ask.user_id === me);
    if (waiting) return out(names.has(waiting.asked) ? `Waiting for ${names.get(waiting.asked)}` : NO_NAME, 'waiting', [button('take_back_ask', 'Take it back', { message_id: waiting.message_id })]);
    const reminded = reminders.find((id) => there(id, night));
    if (reminded) return out(`${names.get(reminded) || 'Somebody at home'} gets a reminder`, 'covered');
    const last = before.filter((ask) => ask.user_id === me && ask.state !== 'cancelled').pop();
    const ended = !last ? "Nobody's yet" : last.state === 'closed' ? `${names.get(last.asked) || 'They'} didn't answer` : `${names.get(last.asked) || 'They'} can't take them`;
    const question = free.length ? await homeAsks.questionFor({ homeId: trip.home.id, userId: me, now: trip.now, date, kinds, before, people: free, plans }) : null;
    // Who hasn't been asked yet; without a button, the row says when one comes, or that none does.
    const left = free.filter((one) => !before.some((ask) => ask.user_id === me && ask.asked === one.user_id && ask.state !== 'cancelled'));
    // They were asked, and nobody at home is left to ask. (Somebody who lives alone reads the same once, under the page.)
    const outside = canAsk && Boolean(last) && !question && !left.length;
    row.ask_line = question ? null
      : left.length ? askLine({ now: trip.now, firstAsk, lastAsk, name: left.length === 1 ? left[0].name : 'someone at home' })
      : outside ? 'You could ask somebody near you in a chat.'
      : later.length && !last ? `You can ask ${later.length === 1 ? later[0].name : 'somebody at home'} here once you're connected.` : null;
    return out(ended, 'open', [
      ...(question ? [button('away_ask', `Ask ${question.people[0].name}`, {
        style: 'filled', people: question.people.map((one) => ({ ...one, says: `${question.what} ${question.terms}`, line: `It's a message from you, in your chat with ${one.name}.` })),
      })] : []),
      ...(outside ? [button('open', 'Open Messages', { link: 'pantopus://chat', note: null })] : []),
      button('away_hide', 'It can wait'),
    ], { loose: 'nobody' });
  }));
}

// ─── Together ──────────────────────────────────────────────────────────────

/**
 * @param {boolean} o.canAsk  Whether the bins may be asked for from here at all (index.js).
 * @param {object[]} o.plans   The person's own plans, as cards.
 * @param {Set<string>} o.said   Rows (`keyOf`) that are said beside the counts already: they aren't in them, and `open.said` is true.
 * @returns {Promise<{ rows: object[], open: { nobody: number, mine: number, undone: DateTime[] }, asked: string[], alone: boolean, unseen: 'tasks'|'bins'|'both'|null }>}
 *   `open`: how many of the open rows nobody has yet, how many are the person's own, and the last day without a tick of each that has one;
 *   `asked`: who has been asked about these bins;
 *   `unseen`: what this person may not look at, so nothing can be said of it. Throws when any of it can't be read: "everything has someone" must never rest on half of it.
 */
async function rowsFor({ userId, trip, record, canAsk, plans, said = new Set() }) {
  const me = String(userId);
  const [list, people, known] = await Promise.all([
    homeRecordService.listCollection({ homeId: trip.home.id, actorId: me, kind: 'task' }).catch(none403), homeAsks.peopleAtHome(trip.home.id, me), pickupsIn(trip, me),
  ]);
  const pickups = known || [];
  // Everyone with a place there, guests and helpers too: a house sitter has what was given to them, for as long as they stay.
  // Somebody whose name can't be read still has it.
  const places = (await homeAsks.placesAt([trip.home.id])).filter((place) => String(place.user_id) !== me);
  const there = (id, at) => places.some((place) => String(place.user_id) === id && currentOccupancy(place, Math.max(at.toMillis(), trip.now.toMillis())));
  const others = [...new Set(places.filter((place) => currentOccupancy(place, trip.now.toMillis())
    || currentOccupancy(place, trip.back.toMillis() - 1)).map((place) => String(place.user_id)))];
  const [read, asks] = await Promise.all([localDisplayNames(others), homeAsks.asksFor(trip.home.id, pickups.map(({ date }) => date))]);
  const names = new Map(others.map((id) => [id, firstNameOf({ name: read.get(id) }) || 'Somebody at home']));
  const tasks = list?.records || [];
  const bins = await binRows({ pickups, asks, tasks, trip, me, names, people, there, canAsk, plans });
  const found = [...taskRows({ tasks, repeats: await repeatsFor(tasks), trip, me, names, people, there }), ...bins].sort((a, b) => a.at - b.at);
  const hidden = new Set(record?.outcome.hidden || []);
  const shown = ({ row }) => (row.state === 'open' && hidden.has(store.fingerprint(trip.id, keyOf(row.id)))
    ? { ...row, who: 'You said it can wait', state: 'hidden', ticked: false, actions: [button('away_show', 'Undo')] } : row);
  const rows = found.map(shown);
  const loose = found.filter((_, i) => rows[i].state === 'open');
  const open = loose.filter(({ row }) => !said.has(keyOf(row.id)));
  return {
    rows: [...rows.filter((row) => row.state !== 'hidden'), ...rows.filter((row) => row.state === 'hidden')],
    open: {
      nobody: open.filter(({ loose }) => loose === 'nobody').length, mine: open.filter(({ loose }) => loose === 'mine').length,
      undone: open.filter(({ undone }) => undone.length).map(({ undone }) => undone[undone.length - 1]), said: open.length < loose.length,
    },
    asked: [...new Set(asks.filter((ask) => ask.user_id === me && ask.state !== 'cancelled').map((ask) => names.get(ask.asked)).filter(Boolean))],
    // By who lives there, not by whom this person's role lets them look up.
    alone: !others.length, unseen: list === null ? (known === null ? 'both' : 'tasks') : known === null ? 'bins' : null,
  };
}

/** What a row is about, whatever day it was on the screen: "bins:2027-03-11", "task:…". */
const keyOf = (rowId) => String(rowId).split(':').slice(0, 2).join(':');
const ROW_ID = /^(?:task:[0-9a-f-]{36}|bins:\d{4}-\d{2}-\d{2}:\d{4}-\d{2}-\d{2})$/;

module.exports = { rowsFor, pickupsIn, keyOf, listed, ROW_ID, NO_NAME };
