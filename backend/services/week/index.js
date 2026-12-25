'use strict';

/**
 * "Your week" (docs/product/autopilot-v2/12-your-week-contract.md), behind the switch `your_week`: on Sunday from 5 PM through
 * Wednesday, a few jobs for the house that one tap adds, and what sends a message one at a time.
 *
 * No job runs for everyone and no notification goes out: a week is prepared the first time its person asks for it, and kept
 * (store.js). The words, the order and the reasons are written in code, never by the model. What changed meanwhile is checked at
 * every read, and nothing is added or sent before a tap. A thin week says so.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const metrics = require('../../utils/metrics');
const { isFeatureEnabled } = require('../featureFlagService');
const { resolveHomeTimezone } = require('../../utils/timezone');
const { getUserAccess } = require('../../utils/homePermissions');
const { localDisplayNames } = require('../../utils/identityProfiles');
const homeRecordService = require('../homeRecordService');
const { weekAt } = require('./when');
const homeAsks = require('../homeAsks');
const planService = require('../plans/planService');
const { loadViewer } = require('../plans/planViewer');
const pauses = require('../ai/pauses');
const { newTaskVisibility } = require('../ai/actionCards');
const { isUuid, clip, homesOf, firstNameOf, zoneOr } = require('../ai/assistantKit');
const { zoneFor, iso, dayWords, dayAndTime } = require('../ai/plainTimes');
const { REST_WEEKS, JOBS, SYSTEMS, jobsFor, onList, weatherNow } = require('./jobs');
const { ORIGIN } = require('./quiet');
const { forecastFor } = require('./forecast');
const { questionsFor } = require('./questions');
const store = require('./store');

const SWITCH = 'your_week';
// Saved as 9 AM that day, as every app saves a day without a time.
const DAY_ONLY_HOUR = 9;
// A week that couldn't be finished is tried again, but not at every read.
const TRY_AGAIN_MS = 10 * 60 * 1000;
const HAS_MOST = 3;
// Where a request can be taken back.
const TAKEN_CARE_OF = 'pantopus://settings/rules';

class WeekError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const closed = () => new WeekError(409, 'WEEK_CLOSED', "This week's list has closed.");
const whilePaused = () => new WeekError(409, 'PAUSED', 'Everything is paused. Resume on Taken care of first.');
const words = (title, line) => ({ title, line });
const MAY_NOT_ADD = 'Jobs for the house are for people who can add tasks here.';
const TRY_LATER = words("We couldn't check everything", 'Try again in a while.');

/** Is Your week on for this person? */
const weekOn = (user) => isFeatureEnabled(SWITCH, { id: user.id, role: user.role || null });

// ─── When ──────────────────────────────────────────────────────────────────

const datesOf = (monday) => Array.from({ length: 7 }, (_, i) => monday.plus({ days: i }));
function spanWords(monday) {
  const last = monday.plus({ days: 6 });
  return `${monday.toFormat('LLLL d')} to ${last.month === monday.month ? last.toFormat('d') : last.toFormat('LLLL d')}`;
}

// ─── What it rests on ──────────────────────────────────────────────────────

/** The home Today shows, with its clock; null for somebody without one. */
async function homeFor(user, homeId) {
  const { homes, defaultHomeId } = await homesOf(user.id, { orThrow: true });
  const id = isUuid(homeId) && homes.some((home) => home.id === homeId.toLowerCase()) ? homeId.toLowerCase() : defaultHomeId;
  if (!id) return null;
  const { data, error } = await supabaseAdmin.from('Home').select('id, location, map_center_lat, map_center_lng').eq('id', id).maybeSingle();
  if (error) throw new Error(`Home read failed: ${error.message}`);
  return data ? { ...data, zone: resolveHomeTimezone(data, null) } : null;
}

/** The home's tasks as the person sees them, and whether they may add one. A home that refuses has none. */
async function tasksOf(homeId, userId) {
  try {
    const { records, can_create: canAdd } = await homeRecordService.listCollection({ homeId, actorId: userId, kind: 'task' });
    return { tasks: records || [], canAdd };
  } catch (err) {
    if (err.statusCode === 403 || err.statusCode === 404) return { tasks: [], canAdd: false };
    throw err;
  }
}

const plansOf = async (user) => {
  if (!(await isFeatureEnabled('plans', user))) return { hosting: [], going: [] };
  return planService.listMine(await loadViewer(user));
};

// Only apps with the simpler Today open this page, and they draw every kind of plan (needsYouToday.js says the same).
const readerOf = (user) => ({ id: user.id, role: user.role || null, plansBiz: true, plansMore: true, plansGuests: true, plansExtras: true });

/** Everything one read needs. The forecast may be missing; the rest may not. */
async function gather({ user: person, homeId, deviceZone, at }) {
  const user = readerOf(person);
  const home = await homeFor(user, homeId);
  const zone = home?.zone ? zoneOr(home.zone) : await zoneFor(user.id, deviceZone);
  const now = DateTime.fromJSDate(at, { zone });
  const week = weekAt(now);
  const [paused, list, plans, forecast] = await Promise.all([
    pauses.isPaused(user.id),
    home && week.open ? tasksOf(home.id, user.id) : { tasks: [], canAdd: false },
    week.open ? plansOf(user) : { hosting: [], going: [] },
    home && week.open ? forecastFor(home).catch((err) => {
      logger.warn('week.forecast_unread', { userId: user.id, error: err.message });
      return null;
    }) : null,
  ]);
  return { user, home, zone, now, week, paused, ...list, plans, forecast, id: home ? store.weekId(user.id, home.id, week.sunday) : null };
}

/** This person's week, prepared now when nobody has asked for it yet. */
async function prepared(read) {
  const { user, home, now, week, id } = read;
  if (!home || !read.canAdd) return null;
  const kept = await store.read(user.id, id);
  if (kept && !(kept.outcome.unfinished && now.toMillis() - Date.parse(kept.outcome.tried_at) > TRY_AGAIN_MS)) return kept;
  // From tomorrow on: a week first looked at on Wednesday has no jobs for Monday.
  const dates = datesOf(week.monday).filter((date) => date > now);
  const earlier = await store.weeksSince(user.id, home.id, now.minus({ weeks: REST_WEEKS }).toUTC().toISO(), id);
  const { rows: jobs, unsure } = await jobsFor({ homeId: home.id, user, now, monday: week.monday, dates, tasks: read.tasks, forecast: read.forecast || new Map(), earlier });
  const rows = jobs.map((job) => ({ ...job, id: store.idFrom(id, job.job), state: 'open', tries: 0 }));
  const outcome = {
    sunday: week.sunday, rows, mine: [], added: null, not_now: false, shown: [],
    // Without the forecast the outdoor jobs are missing, without the record the systems: a thin list may only look thin.
    ...((!read.forecast || unsure) && !rows.length ? { unfinished: true, tried_at: now.toUTC().toISO() } : {}),
  };
  metrics.countWeek('offered', rows.length);
  if (!kept) return store.keep({ id, userId: user.id, homeId: home.id, outcome });
  return store.change(user.id, id, (old) => (old.unfinished ? { ...outcome, mine: old.mine, not_now: old.not_now, asked: old.asked } : null));
}

// ─── The jobs ──────────────────────────────────────────────────────────────

/** Each job as it stands now: what somebody at home did meanwhile, and what the forecast says today. */
function rowsNow(kept, { now, tasks, forecast }) {
  const since = kept ? DateTime.fromISO(kept.outcome.sunday, { zone: now.zone }).toMillis() : 0;
  return (kept?.outcome.rows || []).flatMap((row) => {
    const date = DateTime.fromISO(row.date, { zone: now.zone });
    const day = forecast?.get(row.date);
    const { reason, fits } = weatherNow(row, date, forecast);
    const view = { id: row.id, title: row.title, reason, date: row.date, label: date.toFormat('ccc'), high: day?.high ?? null, ticked: false, state: row.state, note: null };
    if (row.state !== 'open') return [view];
    if (date.endOf('day') < now) return [];
    const there = onList(row, tasks, since);
    if (there) return [{ ...view, state: 'on_list', note: there.status === 'done' ? 'Already done' : 'Already on the list' }];
    return [{ ...view, ticked: fits }];
  });
}

/** Notes what the person has now been shown, once: only what they could have added counts as passed over. */
async function noteShown(kept, rows, questions) {
  if (!kept) return;
  const jobsIn = (state) => {
    const ids = new Set(rows.filter((row) => row.state === state).map((row) => row.id));
    return kept.outcome.rows.filter((row) => ids.has(row.id)).map((row) => row.job);
  };
  const [open, listed] = [jobsIn('open'), jobsIn('on_list')];
  // One that somebody at home has added since wasn't passed over either.
  const next = (shown) => [...new Set([...(shown || []), ...open])].filter((job) => !listed.includes(job));
  const known = kept.outcome.shown || [];
  if (next(known).length === known.length && (!questions || kept.outcome.asked)) return;
  // One try: a tap at the same moment comes first, and the next look notes it.
  await store.change(kept.user_id, kept.id, (outcome) => ({ ...outcome, shown: next(outcome.shown), asked: outcome.asked || questions }), { tries: 1 }).catch((err) => logger.warn('week.shown_unsaved', { userId: kept.user_id, error: err.message }));
}

/** Who else at home sees the jobs: "Sam will see these too." Null when nobody does. */
async function seenBy(homeId, userId, { past = false, one = false } = {}) {
  const visibility = await newTaskVisibility(homeId, userId, null);
  const { data, error } = await supabaseAdmin.from('HomeOccupancy').select('user_id').eq('home_id', homeId).eq('is_active', true)
    .eq('verification_status', 'verified').neq('user_id', userId).limit(12);
  if (error) throw new Error(`Household read failed: ${error.message}`);
  const ids = (data || []).map((row) => String(row.user_id));
  const accesses = await Promise.all(ids.map((id) => getUserAccess(homeId, id)));
  const sees = (access) => access.hasAccess && access.permissions.includes('tasks.view')
    && (visibility === 'members' || (visibility === 'sensitive' ? access.permissions.includes('sensitive.view') : ['owner', 'admin', 'manager'].includes(access.effective_role_base)));
  const seeing = ids.filter((_, i) => sees(accesses[i]));
  if (!seeing.length) return null;
  const names = await localDisplayNames(seeing);
  const first = seeing.map((id) => firstNameOf({ name: names.get(id) })).filter(Boolean);
  const many = first.length !== seeing.length || first.length > 2;
  const who = many ? 'Everyone at home' : first.join(' and ');
  const what = one ? 'it' : 'them';
  if (past) return `${who} ${many || first.length === 1 ? 'sees' : 'see'} ${what} too`;
  return `${who} will see these too.`;
}

const countJobs = (n) => `${n} ${n === 1 ? 'job' : 'jobs'} for the house`;

async function houseView(kept, rows, read, problem) {
  if (!rows.length) return null;
  const done = rows.filter((row) => row.state === 'added');
  const { added } = kept.outcome;
  return {
    title: 'For the house',
    seen_by: await seenBy(read.home.id, read.user.id),
    rows,
    added: done.length || problem ? {
      id: added?.id || null,
      line: done.length ? `${done.length} added for the house` : null,
      seen_line: done.length ? await seenBy(read.home.id, read.user.id, { past: true, one: done.length === 1 }) : null,
      can_undo: done.length > 0,
      problem: problem || null,
    } : null,
  };
}

// ─── The days ──────────────────────────────────────────────────────────────

function daysView(read, kept) {
  const mine = new Set((kept?.outcome.rows || []).map((row) => row.task_id).filter(Boolean));
  const byDay = new Map();
  const put = (at, item) => {
    const date = at.toISODate();
    byDay.set(date, [...(byDay.get(date) || []), { at: at.toMillis(), ...item }]);
  };
  for (const card of [...read.plans.hosting, ...read.plans.going]) {
    if (!['upcoming', 'live'].includes(card.state) || !card.starts_at) continue;
    const at = DateTime.fromISO(card.starts_at, { zone: 'utc' }).setZone(read.zone);
    put(at, { title: clip(card.title, 80), line: at.toFormat('h:mm a'), link: `pantopus://plans/${card.id}` });
  }
  for (const task of read.tasks) {
    if (!['open', 'in_progress'].includes(task.status) || !task.due_at || mine.has(task.id)) continue;
    const at = DateTime.fromISO(task.due_at, { zone: 'utc' }).setZone(read.zone);
    const dayOnly = at.hour === DAY_ONLY_HOUR && at.minute === 0;
    put(at, { title: clip(task.title, 80), line: dayOnly ? null : at.toFormat('h:mm a'), link: `pantopus://homes/${read.home.id}/tasks/${task.id}` });
  }
  return datesOf(read.week.monday).map((date) => {
    const day = read.forecast?.get(date.toISODate());
    return {
      date: date.toISODate(), label: date.toFormat('ccc'), high: day?.high ?? null, condition: day?.label || null,
      has: (byDay.get(date.toISODate()) || []).sort((a, b) => a.at - b.at).slice(0, HAS_MOST).map(({ at: _at, ...item }) => item),
    };
  });
}

// ─── The page ──────────────────────────────────────────────────────────────

/** Whom this person has asked for something in these days and who hasn't answered yet: the job is still theirs. */
async function askedFor(read, dates) {
  const mine = await homeAsks.mine(read.user.id, new Date(read.now.toMillis()));
  return mine.filter((ask) => ask.state === 'asked' && ask.home_id === read.home.id && dates.includes(ask.date)).map((ask) => {
    const [evening, by] = [ask.due_at, ask.answer_by].map((at) => DateTime.fromISO(at, { zone: 'utc' }).setZone(read.zone));
    const day = dayWords(evening, read.now);
    // A name that can't be read is "They" (homeAsks.mine).
    const who = ask.name === 'They' ? 'Somebody at home' : ask.name;
    return {
      id: ask.id, title: `${who} has been asked`, link: TAKEN_CARE_OF,
      line: `The bins are still yours ${{ today: 'tonight', tomorrow: 'tomorrow' }[day] || `on ${day}`}, unless ${ask.name === 'They' ? 'they say' : `${ask.name} says`} yes by ${dayAndTime(by, read.now)}.`,
    };
  });
}

/** The whole answer of GET /api/ai/week, and of every action. */
async function view(read, kept, { problem = null } = {}) {
  const { week, now } = read;
  const base = {
    state: 'ready', id: kept?.id || null, title: 'Your week', line: spanWords(week.monday), as_of: iso(now.toMillis()), time_zone: read.zone,
    closes_at: week.open ? iso(week.closes.toMillis()) : null, days: [], house: null, questions_line: null, questions: [], asked: [], problem: null, end: null,
  };
  if (read.paused) return { ...base, state: 'paused', id: null, end: words('Everything is paused', 'Resume on Taken care of, and your week comes back.') };
  if (!week.open) {
    const had = read.home ? await store.read(read.user.id, read.id) : null;
    return had ? { ...base, state: 'over', end: words("This week's list has closed", 'The next one is ready on Sunday at 5:00 PM.') }
      : { ...base, state: 'early', id: null, line: null, end: words('Not ready yet', "It's ready on Sunday at 5:00 PM.") };
  }
  const rows = rowsNow(kept, read);
  const dates = datesOf(week.monday).map((date) => date.toISODate());
  const [{ questions, partial }, asked] = await Promise.all([
    questionsFor({ user: read.user, homeId: kept ? read.home.id : null, now, dates, plans: read.plans, settled: kept?.outcome.mine || [] }),
    read.home ? askedFor(read, dates).catch((err) => { logger.warn('week.asked_unread', { userId: read.user.id, error: err.message }); return null; }) : [],
  ]);
  const house = kept ? await houseView(kept, rows, read, problem) : null;
  const waiting = rows.some((row) => row.state === 'open') || questions.length > 0;
  // It had something in it, and that is settled.
  const something = rows.length > 0 || Boolean(kept?.outcome.asked);
  await noteShown(kept, rows, questions.length > 0);
  const state = waiting ? 'ready' : something ? 'set' : 'thin';
  const unsure = (read.home && !read.forecast) || kept?.outcome.unfinished || partial || !asked ? TRY_LATER : null;
  return {
    ...base,
    state,
    days: daysView(read, kept),
    house,
    questions,
    asked: asked || [],
    questions_line: questions.length > 1 ? 'These send a message, so we ask you one at a time.' : questions.length ? 'This sends a message, so we ask you first.' : null,
    problem: state === 'thin' ? null : unsure,
    end: state === 'set' ? words('Your week is set', "That's all for this week.")
      : state === 'thin' ? unsure || words('A quiet week', read.home && !read.canAdd ? MAY_NOT_ADD : 'Nothing to add for the house.') : null,
  };
}

/** GET /api/ai/week. */
async function page({ user, homeId = null, deviceZone = null, now: at = new Date() }) {
  const read = await gather({ user, homeId, deviceZone, at });
  return view(read, read.week.open && !read.paused ? await prepared(read) : null);
}

// ─── The taps ──────────────────────────────────────────────────────────────

/** The person's own week behind an action, while it may still be used. */
async function openWeek({ user, weekId, deviceZone, at }) {
  if (!isUuid(weekId)) throw new WeekError(400, 'INVALID_REQUEST', "That didn't work. Please try again.");
  const kept = await store.read(user.id, weekId.toLowerCase());
  if (!kept) throw closed();
  const read = await gather({ user, homeId: kept.home_id, deviceZone, at });
  if (!read.week.open || read.id !== kept.id) throw closed();
  if (read.paused) throw whilePaused();
  return { read, kept };
}

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Whether this person adds the job: 'yes', or 'theirs' when somebody else at home just did. One whose task is gone is free again,
 * and one whose task this person may not see is none of their business. 'busy': the other tap didn't end in time.
 */
async function whoAdds(what, userId) {
  for (let look = 0; look < 8; look += 1) {
    const found = await store.claim(what, userId);
    if (found.mine) return 'yes';
    if (found.taskId) {
      const { data: task, error } = await supabaseAdmin.from('HomeTask').select('id, status').eq('id', found.taskId).maybeSingle();
      if (error) throw new Error(`Task read failed: ${error.message}`);
      if (task && task.status !== 'canceled') return (await tasksOf(what.homeId, userId)).tasks.some((one) => one.id === task.id) ? 'theirs' : 'unseen';
    }
    if (found.row && (found.taskId || found.stale) && await store.takeOver(found, userId)) return 'yes';
    await pause(200);
  }
  return 'busy';
}

/**
 * Adds the ticked jobs, one after another. A row's request number is its own, so the same tap twice, or again after a lost
 * answer, never adds a job twice; nor do two people who tap at the same moment (whoAdds). What wasn't ticked is left out until
 * Undo.
 */
async function add({ user, weekId, rowIds, deviceZone = null, now: at = new Date() }) {
  const { read, kept } = await openWeek({ user, weekId, deviceZone, at });
  if (!read.canAdd) throw new WeekError(403, 'CANT_ADD_TASKS', "You can see this home's tasks but not add to them.");
  const wanted = new Set(rowIds);
  const known = new Map(kept.outcome.rows.map((row) => [row.id, row]));
  if (!wanted.size || [...wanted].some((id) => !known.has(id))) throw new WeekError(400, 'INVALID_REQUEST', "That didn't work. Please try again.");
  const live = new Map(rowsNow(kept, read).map((row) => [row.id, row]));
  const visibility = await newTaskVisibility(read.home.id, user.id, null);
  const made = new Map();
  const create = (row, tries) => homeRecordService.mutate({
    homeId: read.home.id, actorId: user.id, kind: 'task', action: 'create', requestId: store.idFrom(row.id, tries),
    payload: {
      task_type: 'chore', title: row.title, visibility, details: { origin: ORIGIN, job: row.job },
      due_at: DateTime.fromISO(row.date, { zone: read.zone }).set({ hour: DAY_ONLY_HOUR }).toUTC().toISO({ suppressMilliseconds: true }),
    },
  });
  let failed = 0;
  for (const id of wanted) {
    const row = known.get(id);
    // Already added by this very tap, added by somebody else, or its day has passed: nothing to do.
    if (live.get(id)?.state !== 'open') continue;
    const what = { homeId: read.home.id, sunday: kept.outcome.sunday, job: row.job };
    let who = null;
    try {
      who = await whoAdds(what, user.id);
      if (who === 'theirs') continue;
      if (who === 'busy') throw new Error('Somebody else is adding this job');
      for (let tries = row.tries; !made.has(id); tries += 1) {
        try {
          made.set(id, { taskId: (await create(row, tries)).record.id, tries });
        } catch (err) {
          // Added before by a tap whose answer was lost, and removed since: this tap wants it again.
          if (err.code !== 'HOME_TASK_CREATE_RETIRED' || tries >= row.tries + 3) throw err;
        }
      }
      if (who === 'yes') await store.claimed(what, user.id, made.get(id).taskId).catch((err) => logger.warn('week.claim_unsaved', { userId: user.id, error: err.message }));
    } catch (err) {
      failed += 1;
      if (who === 'yes') await store.giveUp(what, user.id, { unmade: true }).catch(() => null);
      logger.warn('week.add_failed', { userId: user.id, code: err.code || null, error: err.message });
    }
  }
  const saved = !made.size ? kept : await store.change(user.id, kept.id, (outcome) => ({
    ...outcome,
    added: outcome.added || { id: store.idFrom(kept.id, 'added', at.toISOString()), at: at.toISOString() },
    rows: outcome.rows.map((row) => (made.has(row.id) ? { ...row, state: 'added', task_id: made.get(row.id).taskId, tries: made.get(row.id).tries }
      : row.state === 'open' && !wanted.has(row.id) ? { ...row, state: 'left_out' } : row)),
  }));
  metrics.countWeek('added', made.size);
  const problem = !failed ? null : failed === 1 ? "One couldn't be added. Try again." : `${failed} couldn't be added. Try again.`;
  return view({ ...read, ...(await tasksOf(read.home.id, user.id)) }, saved, { problem });
}

/** Whether nobody has done anything with a task since it was added. */
const untouched = (task) => task.status === 'open' && !task.assigned_to && Math.abs(Date.parse(task.updated_at) - Date.parse(task.created_at)) < 1000;

/** Takes the added jobs away again and opens the rows. A task somebody has started, taken or changed stays. */
async function undo({ user, weekId, addedId, deviceZone = null, now: at = new Date() }) {
  const { read, kept } = await openWeek({ user, weekId, deviceZone, at });
  const added = kept.outcome.rows.filter((row) => row.state === 'added');
  // The same tap again: it is undone already.
  if (!added.length || kept.outcome.added?.id !== addedId) return view(read, kept);
  const { data, error } = await supabaseAdmin.from('HomeTask').select('id, status, assigned_to, created_at, updated_at').in('id', added.map((row) => row.task_id));
  if (error) throw new Error(`Tasks read failed: ${error.message}`);
  const taskOf = new Map((data || []).map((task) => [task.id, task]));
  const gone = new Set();
  let stays = 0;
  let failed = 0;
  for (const row of added) {
    const task = taskOf.get(row.task_id);
    if (task && !untouched(task)) { stays += 1; continue; }
    try {
      if (task) await homeRecordService.mutate({ homeId: read.home.id, actorId: user.id, kind: 'task', action: 'delete', recordId: task.id });
      gone.add(row.id);
      // Left behind, the claim is free all the same: its task is gone.
      await store.giveUp({ homeId: read.home.id, sunday: kept.outcome.sunday, job: row.job }, user.id).catch(() => null);
    } catch (err) {
      if (err.code === 'HOME_RECORD_NOT_FOUND') gone.add(row.id);
      else {
        failed += 1;
        logger.warn('week.undo_failed', { userId: user.id, code: err.code || null, error: err.message });
      }
    }
  }
  const saved = await store.change(user.id, kept.id, (outcome) => {
    const rows = outcome.rows.map((row) => {
      if (gone.has(row.id)) { const { task_id: _gone, ...rest } = row; return { ...rest, state: 'open', tries: row.tries + 1 }; }
      return row.state === 'left_out' ? { ...row, state: 'open' } : row;
    });
    return { ...outcome, rows, added: rows.some((row) => row.state === 'added') ? outcome.added : null };
  });
  metrics.countWeek('undone', gone.size);
  const problem = failed ? "That didn't work for all of them. Try again."
    : stays === 1 ? 'Someone has already started or changed one, so it stays.' : stays ? `Someone has already started or changed ${stays}, so they stay.` : null;
  return view({ ...read, ...(await tasksOf(read.home.id, user.id)) }, saved, { problem });
}

/** "Not now": the item leaves Needs you for this week. The page stays. */
async function notNow({ user, weekId }) {
  if (!isUuid(weekId)) throw new WeekError(400, 'INVALID_REQUEST', "That didn't work. Please try again.");
  await store.change(user.id, weekId.toLowerCase(), (outcome) => (outcome.not_now ? null : { ...outcome, not_now: true }));
  return { ok: true };
}

/** "I'll do it": the question is closed and nothing is sent. */
async function mine({ user, weekId, questionId, deviceZone = null, now: at = new Date() }) {
  const { read, kept } = await openWeek({ user, weekId, deviceZone, at });
  // For that pickup, whichever day it was asked about: "bins:2027-03-04:2027-02-28", its second date being the day it was on the screen.
  const [, pickup] = /^(bins:\d{4}-\d{2}-\d{2})(?::(?:today|\d{4}-\d{2}-\d{2}))?$/.exec(questionId) || [];
  if (!pickup) throw new WeekError(400, 'INVALID_REQUEST', "That didn't work. Please try again.");
  const saved = await store.change(user.id, kept.id, (outcome) => (outcome.mine.includes(pickup) || outcome.mine.length >= 7 ? null
    : { ...outcome, mine: [...outcome.mine, pickup] }));
  return view(read, saved);
}

/** "Ask Sam": sends the message that was on the screen, if it is still true. */
async function ask({ user, weekId, questionId, to, io, deviceZone = null, now: at = new Date() }) {
  const { read, kept } = await openWeek({ user, weekId, deviceZone, at });
  const dates = datesOf(read.week.monday).map((date) => date.toISODate());
  const { bins } = await questionsFor({ user: read.user, homeId: read.home.id, now: read.now, dates, plans: read.plans, settled: kept.outcome.mine });
  const person = bins?.id === questionId && bins.people.find((one) => one.user_id === String(to).toLowerCase());
  if (!person) {
    // The same tap again finds its request sent.
    const [, date] = String(questionId).split(':');
    const sent = dates.includes(date) && (await homeAsks.asksFor(read.home.id, date))
      .some((one) => one.user_id === String(user.id) && one.asked === String(to).toLowerCase() && ['asked', 'accepted', 'done'].includes(one.state));
    if (!sent) throw new WeekError(409, 'CANT_ASK_NOW', "This can't be asked any more. Your week has been brought up to date.");
    return view(read, kept);
  }
  await homeAsks.send({ userId: String(user.id), homeId: read.home.id, question: bins, to: person.user_id, io });
  metrics.countWeek('asked', 1);
  return view(read, kept);
}

// ─── In Needs you ──────────────────────────────────────────────────────────

/** "Your week is ready", when there are two things or more in it and something still waits; else null. */
async function item({ user, homeId, deviceZone, now: at }) {
  const read = await gather({ user, homeId, deviceZone, at });
  if (!read.week.open || read.paused) return null;
  const kept = await prepared(read);
  // Two jobs at least, or none are there: a lone job waits (jobs.js). A single question is no week.
  if (!kept?.outcome.rows.length || kept.outcome.not_now) return null;
  const jobs = rowsNow(kept, read).filter((row) => row.state === 'open').length;
  const { questions } = await questionsFor({
    user: read.user, homeId: read.home.id, now: read.now, dates: datesOf(read.week.monday).map((date) => date.toISODate()), plans: read.plans, settled: kept.outcome.mine,
  });
  // People waiting to join have an item of their own.
  if (!jobs && !questions.some((question) => question.type === 'ask_home')) return null;
  await noteShown(kept, rowsNow(kept, read), questions.length > 0);
  const subtitle = [jobs ? countJobs(jobs) : null, questions.length ? `${questions.length} ${questions.length === 1 ? 'question' : 'questions'} for you` : null];
  return { id: kept.id, title: 'Your week is ready', subtitle: subtitle.filter(Boolean).join(', '), closes: read.week.closes };
}

/** The titles a job of ours may have, for scripts that check the words. */
const titles = () => [...Object.values(JOBS), ...Object.values(SYSTEMS)].map((job) => job.title);

module.exports = { SWITCH, WeekError, weekOn, weekAt, page, add, undo, notNow, mine, ask, item, titles };
