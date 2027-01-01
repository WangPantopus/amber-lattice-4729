'use strict';

/**
 * Asking someone at home to do one job, once (docs/product/autopilot-v2/12-your-week-contract.md, section 7).
 *
 * The request is a message in the chat of the two, with the card `home_job` (services/chatItems/asks.js): the message is what
 * counts, and nothing else decides who has the job. It is the asker's until the other says yes. The yes makes the task of the
 * person who gave it; without the task there is no yes. The words are fixed here: they never say where the asker is, when they
 * will be home or why they ask.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { getUserAccess } = require('../utils/homePermissions');
const { currentOccupancy } = require('../utils/homeAccessPolicy');
const { onlyHousehold } = require('../utils/homeMailAccess');
const { localDisplayNames } = require('../utils/identityProfiles');
const homeRecordService = require('./homeRecordService');
const { firstNameOf } = require('./ai/assistantKit');
const { idFrom } = require('./week/store');
const { ORIGIN } = require('./week/quiet');
const { openFor } = require('./week/when');

const KIND = 'home_ask';
const HOUR_MS = 60 * 60 * 1000;
// The bins go out on the evening before pickup. An answer comes two hours earlier, or two days after asking when that is sooner,
// and nobody is asked for it later than this.
const DUE_HOUR = 20;
const ANSWER_HOUR = 18;
const LAST_ASK_HOUR = 16;
const ANSWER_DAYS = 2;
// Somebody asked must have this long outside their quiet hours to answer.
const AWAKE_MS = 2 * HOUR_MS;
// Somebody said yes, and it holds.
const HAS = ['accepted', 'done'];
const FIELDS = 'id, user_id, home_id, status, outcome, created_at, updated_at';

const PICKUP_WORDS = { garbage: 'garbage', recycling: 'recycling', yard_waste: 'yard waste', bulk_pickup: 'bulk items' };
/** What goes out: "garbage and recycling", or "bins" where a kind isn't known. */
function binWords(kinds) {
  const words = (kinds || []).map((kind) => PICKUP_WORDS[kind]);
  if (!words.length || words.some((word) => !word)) return 'bins';
  return words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}
/** The same as a title: "Garbage and recycling", "The bins". */
const binTitle = (kinds) => { const words = binWords(kinds); return words === 'bins' ? 'The bins' : `${words[0].toUpperCase()}${words.slice(1)}`; };

// What can be asked: the task a yes makes, the question and the words around it.
const JOBS = {
  bins: {
    task: (kinds) => `Put the ${binWords(kinds)} out`,
    title: (name) => `Ask ${name} to take the bins?`,
    what: (day, kinds) => `Can you put the ${binWords(kinds)} out ${day} by 8:00 PM?`,
  },
};

const refuse = (status, code, message) => Object.assign(new Error(message), { status, code });
const NOT_AT_HOME = () => refuse(409, 'NOT_AT_HOME', "You two don't share this home any more, so this can't be answered.");

/** The task a request made (`details.ref` is its message), or null. Throws on a failed read. */
async function taskOf(homeId, messageId) {
  const { data, error } = await supabaseAdmin.from('HomeTask').select('id, status, assigned_to, created_by')
    .eq('home_id', homeId).eq('details->>ref', String(messageId)).limit(1);
  if (error) throw new Error(`Task read failed: ${error.message}`);
  return (data && data[0]) || null;
}

/** Takes away the task a request made, as the person who made it. One that is done stays, and one they gave to somebody else. */
async function dropTask(homeId, messageId) {
  const task = await taskOf(homeId, messageId);
  if (!task || task.status === 'done' || (task.assigned_to && task.assigned_to !== task.created_by)) return;
  try {
    await homeRecordService.mutate({ homeId, actorId: task.created_by, kind: 'task', action: 'delete', recordId: task.id });
  } catch (err) {
    if (err.code === 'HOME_RECORD_NOT_FOUND') return;
    if (err.statusCode !== 403 && err.statusCode !== 404) throw err;
    // Whoever made it has left the home and may not touch it any more: it is called off, or the household would have it twice.
    const { error } = await supabaseAdmin.from('HomeTask').update({ status: 'canceled', updated_at: new Date().toISOString() })
      .eq('id', task.id).eq('details->>ref', String(messageId)).in('status', ['open', 'in_progress']);
    if (error) throw new Error(`Task cancel failed: ${error.message}`);
  }
}

/** "I'll do it": the task and the yes are one step. The task is found again by the message, so two taps make one. */
async function accept({ ask, answerer, asker, messageId }) {
  const job = JOBS[ask.job];
  if (!job || !ask.home_id) throw refuse(409, 'NO_ACTION', "This can't be answered here.");
  const access = await getUserAccess(ask.home_id, asker);
  if (!access.hasAccess) throw NOT_AT_HOME();
  try {
    const { newTaskVisibility } = require('./ai/actionCards');
    await homeRecordService.mutate({
      homeId: ask.home_id, actorId: String(answerer), kind: 'task', action: 'create', requestId: String(messageId).toLowerCase(),
      payload: {
        task_type: 'chore', title: job.task(ask.kinds), due_at: ask.due_at, assigned_to: String(answerer),
        visibility: await newTaskVisibility(ask.home_id, String(answerer), null),
        details: { origin: ORIGIN, job: ask.job, ref: String(messageId).toLowerCase() },
      },
    });
  } catch (err) {
    if (err.statusCode !== 403 && err.statusCode !== 404) throw err;
    if (!(await getUserAccess(ask.home_id, answerer)).hasAccess) throw NOT_AT_HOME();
    throw refuse(409, 'CANT_ADD_TASKS', "You can't add tasks at this home, so you can't take this one here.");
  }
  return {
    state: 'accepted',
    reply: { text: "I'll do it.", alone: true },
    undo: () => dropTask(ask.home_id, messageId),
  };
}

/** Whether the one who said yes can still give the job back: not after its evening, nor once it is done or somebody else's. */
async function mayHandBack({ ask, messageId }) {
  if (!(Date.parse(ask.due_at) > Date.now())) return false;
  const task = await taskOf(ask.home_id, messageId);
  return !task || (task.status !== 'done' && (!task.assigned_to || task.assigned_to === task.created_by));
}

/** "I can't after all": the job is the asker's again, and the task goes. */
async function handBack({ ask, messageId }) {
  const task = await taskOf(ask.home_id, messageId);
  if (task?.status === 'done') throw refuse(409, 'ALREADY_DONE', 'This one is already done.');
  if (task?.assigned_to && task.assigned_to !== task.created_by) throw refuse(409, 'PASSED_ON', 'You gave this one to somebody else.');
  return { state: 'returned', reply: { text: "I can't after all.", alone: true } };
}

// ─── Who may be asked, and when ────────────────────────────────────────────

/** Whom Pantopus may suggest asking, by age: nobody the household marked as a child or a teenager. The one place that says so. */
const mayBeAsked = (ageBand) => !['child', 'teen'].includes(ageBand);

/** Milliseconds from `from` to `to` that are outside this person's quiet hours, in steps of ten minutes. */
async function awakeBetween(userId, from, to, zone) {
  const { quietHoursOf, inQuietHours } = require('./plans/planNotifications');
  const quiet = await quietHoursOf(userId, zone);
  const step = 10 * 60 * 1000;
  let awake = 0;
  for (let at = from; at < to && awake < AWAKE_MS; at += step) if (!inQuietHours(quiet, new Date(at))) awake += Math.min(step, to - at);
  return awake;
}

/**
 * The others who live here, those who have lived there longest first: [{ user_id, name, picture_url, may_ask, may_give, connect_first }].
 * `may_ask`: a question in a chat may go to them; `may_give`: a task may be suggested for them; `connect_first`: they could be asked if the two were
 * connected. Guests and helpers aren't in it.
 */
async function peopleAtHome(homeId, userId) {
  const homeDetailService = require('./homeDetailService');
  const { areConnected } = require('./chatItems/viewer');
  let occupants;
  try {
    ({ occupants } = await homeDetailService.members(homeId, userId));
  } catch (err) {
    if (err.statusCode === 403 || err.statusCode === 404) return [];
    throw err;
  }
  const others = occupants.filter((one) => String(one.user_id) !== String(userId) && !['guest', 'service_provider', 'restricted_member'].includes(one.role_base));
  if (!others.length) return [];
  const ids = others.map((one) => String(one.user_id));
  const [{ data: ages, error }, blocked, names] = await Promise.all([
    supabaseAdmin.from('HomeOccupancy').select('user_id, age_band').eq('home_id', homeId).eq('is_active', true).in('user_id', ids),
    require('./blockService').blockedUserIds(userId), localDisplayNames(ids),
  ]);
  if (error) throw new Error(`Household read failed: ${error.message}`);
  const bandOf = new Map((ages || []).map((row) => [String(row.user_id), row.age_band]));
  return Promise.all(others.map(async (one) => {
    const id = String(one.user_id);
    const person = { user_id: id, name: firstNameOf({ name: names.get(id) }), picture_url: one.avatar_url || null, may_ask: false, may_give: false, connect_first: false };
    if (!person.name || !mayBeAsked(bandOf.get(id)) || blocked.has(id)) return person;
    const [connected, access] = await Promise.all([areConnected(userId, id), getUserAccess(homeId, id)]);
    person.may_give = access.hasAccess && access.permissions.includes('tasks.view');
    // Their yes makes a task of their own, so they must be able to add one.
    const able = person.may_give && ['tasks.edit', 'tasks.manage'].some((permission) => access.permissions.includes(permission));
    person.may_ask = connected && able;
    person.connect_first = !connected && able;
    return person;
  }));
}

const faceOf = ({ user_id, name, picture_url }) => ({ user_id, name, picture_url });
/** The people this person could ask at home: [{ user_id, name, picture_url }]. */
const peopleToAsk = async (homeId, userId) => (await peopleAtHome(homeId, userId)).filter((one) => one.may_ask).map(faceOf);

/**
 * The times of a request for the bins of `pickupDate` made at `now`, in the home's time zone. It can be asked for only while Your week
 * shows that day's week, wherever it is asked: a request on any other day could come only from the page about being away, and whoever
 * gets it would know. `lastAsk` is before `firstAsk` for a Monday's pickup: that one can't be asked for at all.
 */
function binTimes(pickupDate, now) {
  const day = DateTime.fromISO(pickupDate, { zone: now.zoneName });
  const evening = day.minus({ days: 1 });
  const { opens, closes } = openFor(day);
  return {
    evening, due: evening.set({ hour: DUE_HOUR }), firstAsk: opens, lastAsk: DateTime.min(closes, evening.set({ hour: LAST_ASK_HOUR })),
    answerBy: DateTime.min(evening, now.startOf('day').plus({ days: ANSWER_DAYS })).set({ hour: ANSWER_HOUR }),
  };
}

/** Their plans somewhere else that evening. One at this home, theirs or a household member's, leaves them at home. */
function plansThatEvening(plans, evening, household) {
  const from = evening.set({ hour: 18 });
  const to = evening.set({ hour: 22 });
  return plans.filter((plan) => ['upcoming', 'live'].includes(plan.state) && plan.starts_at && !plan.dates && plan.place_kind !== 'online'
    && !(plan.place_kind === 'home' && household.has(String(plan.host?.user_id)))
    && Date.parse(plan.starts_at) < to.toMillis() && Date.parse(plan.ends_at || plan.starts_at) > from.toMillis());
}

/** Everyone with a place at these homes, guests and helpers too: [{ user_id, home_id, … }]. Whose access is over by then, `currentOccupancy` says. */
async function placesAt(homeIds) {
  const { data, error } = await onlyHousehold(supabaseAdmin.from('HomeOccupancy').select('user_id, home_id, is_active, start_at, end_at, access_start_at, access_end_at')
    .in('home_id', homeIds)).limit(50 * homeIds.length);
  if (error) throw new Error(`Household read failed: ${error.message}`);
  return data || [];
}

/** Who lives here now, by id. */
const householdOf = async (homeId) => new Set((await placesAt([homeId])).filter((row) => currentOccupancy(row)).map((row) => String(row.user_id)));

/**
 * Those who live here and get a reminder for each pickup by themselves, by id. Not from somebody who paused everything, nor to
 * somebody who turned home reminders off, nor to this person, whose own reminder is no reason not to ask. It counts for every kind of
 * pickup: whatever kinds there were when it was made, the reminder names all that go out (ai/rules.js, runPickupReminder).
 */
async function remindedAt(homeId, userId) {
  const { data, error } = await supabaseAdmin.from('AgentRule').select('user_id, config').eq('home_id', homeId).eq('kind', 'pickup_reminder').eq('enabled', true).limit(20);
  if (error) throw new Error(`Standing reminders read failed: ${error.message}`);
  const others = (data || []).filter((rule) => rule.config?.member_user_id && String(rule.config.member_user_id) !== String(userId));
  if (!others.length) return [];
  const members = [...new Set(others.map((rule) => String(rule.config.member_user_id)))];
  const [paused, { data: prefs, error: prefsError }] = await Promise.all([
    require('./ai/pauses').pausedAmong(others.map((rule) => rule.user_id)), supabaseAdmin.from('UserNotificationPreferences').select('user_id, home_reminders_enabled').in('user_id', members),
  ]);
  if (prefsError) throw new Error(`Preferences read failed: ${prefsError.message}`);
  const off = new Set((prefs || []).filter((row) => row.home_reminders_enabled === false).map((row) => String(row.user_id)));
  return others.filter((rule) => !paused.has(String(rule.user_id)) && !off.has(String(rule.config.member_user_id)))
    .map((rule) => String(rule.config.member_user_id));
}

/** Who of these people is out with this person that evening: in one of their plans too. */
async function outTogether({ homeId, plans, evening, ids }) {
  const near = plansThatEvening(plans, evening, new Set());
  const out = near.length ? plansThatEvening(near, evening, await householdOf(homeId)) : [];
  return out.length ? inPlans(out, ids) : new Set();
}

/** Who of these people is in one of these plans too, so is out that evening as well. */
async function inPlans(plans, userIds) {
  const hosts = new Set(plans.map((plan) => String(plan.host?.user_id)));
  const { data, error } = await supabaseAdmin.from('PlanRequest').select('user_id')
    .in('post_id', plans.map((plan) => plan.id)).in('user_id', userIds).eq('status', 'accepted');
  if (error) throw new Error(`Plan guests read failed: ${error.message}`);
  return new Set([...hosts, ...(data || []).map((row) => String(row.user_id))]);
}

/**
 * The question "Ask Sam to take the bins?", or null (contract, section 6): only when the household set its pickup days, the
 * person has a plan the evening before, and someone at home can still answer in time. It is about the first pickup of the week that
 * can be asked for: once somebody has been asked about one, about the next. So two requests in one week can come from here as well as
 * from the page about being away, and tell nothing.
 * @param {object} o
 * @param {string[]} o.dates    The week's local dates.
 * @param {object[]} o.plans    The person's own plans, as cards.
 * @param {string[]} o.settled  Questions they have already said "I'll do it" to.
 */
async function binsQuestion({ homeId, userId, now, dates, plans, settled = [] }) {
  // Without a plan in the evening nothing else needs looking up, and most weeks have none.
  if (!dates.some((date) => plansThatEvening(plans, binTimes(date, now).evening, new Set()).length)) return null;
  const { nextHouseholdPickup } = require('./addressCalendarService');
  let found;
  try {
    found = await nextHouseholdPickup(homeId, { userId, now: now.toJSDate(), windowDays: 9 });
  } catch (err) {
    if ([403, 404].includes(err?.statusCode) || [403, 404].includes(err?.status)) return null;
    throw err;
  }
  const household = await householdOf(homeId);
  const out = (date) => plansThatEvening(plans, binTimes(date, now).evening, household);
  const inTime = (date) => { const { firstAsk, lastAsk } = binTimes(date, now); return now >= firstAsk && now < lastAsk; };
  const days = found.days.filter(({ date }) => dates.includes(date) && !settled.includes(`bins:${date}`) && inTime(date) && out(date).length);
  if (!days.length) return null;
  const [asks, everyone] = await Promise.all([asksFor(homeId, days.map(({ date }) => date)), peopleToAsk(homeId, userId)]);
  for (const { date, kinds } of days) {
    // eslint-disable-next-line no-await-in-loop -- a week has two or three pickups, and the first question found ends it
    const question = await questionFor({ homeId, userId, now, date, kinds, before: asks.filter((ask) => ask.date === date), people: everyone, plans });
    if (question) return { ...question, line: `You have a plan ${question.evening.hasSame(now, 'day') ? 'this evening' : `on ${question.evening.toFormat('cccc')} evening`}` };
  }
  return null;
}

/**
 * The request for the bins of one pickup, as it would be sent now, or null: too early or too late, somebody has them, gets a reminder or
 * is being asked, or nobody could answer in time. **The same from wherever it is asked:** on the same days, for the same pickups and to
 * the same people, since each of these is something whoever is asked can notice. The words never tell whether the asker is at home,
 * when they are back or why they ask (16-home-while-away-contract.md, section 5). Both the page and the tap go by this.
 * @param {object} o
 * @param {string} o.date      The pickup's day.
 * @param {string[]} o.kinds   What is picked up.
 * @param {object[]} o.before  Everyone's requests for it (`asksFor`).
 * @param {object[]} o.people  Whom this person could ask (`peopleToAsk`).
 * @param {object[]} o.plans   The person's own plans, as cards: nobody is asked who is out with them that evening.
 */
async function questionFor({ homeId, userId, now, date, kinds, before, people: everyone, plans }) {
  const times = binTimes(date, now);
  if (now < times.firstAsk || now >= times.lastAsk || before.some((ask) => ['asked', ...HAS].includes(ask.state))) return null;
  const asked = new Set(before.filter((ask) => ask.user_id === String(userId) && ask.state !== 'cancelled').map((ask) => ask.asked));
  if (!everyone.length) return null;
  const night = times.evening.set({ hour: DUE_HOUR }).toMillis();
  const reminders = await remindedAt(homeId, userId);
  if (reminders.length) {
    const places = await placesAt([homeId]);
    if (reminders.some((id) => places.some((place) => String(place.user_id) === id && currentOccupancy(place, night)))) return null;
  }
  const left = await outTogether({ homeId, plans, evening: times.evening, ids: everyone.map((one) => one.user_id) });
  const free = everyone.filter((one) => !asked.has(one.user_id) && !left.has(one.user_id));
  const awake = await Promise.all(free.map((one) => awakeBetween(one.user_id, now.toMillis(), times.answerBy.toMillis(), now.zoneName)));
  const people = free.filter((_, i) => awake[i] >= AWAKE_MS);
  if (!people.length) return null;
  const me = firstNameOf({ name: (await localDisplayNames([userId])).get(String(userId)) });
  if (!me) return null;
  const what = JOBS.bins.what(times.evening.hasSame(now, 'day') ? 'this evening' : `on ${times.evening.toFormat('cccc')}`, kinds);
  const until = times.answerBy.hasSame(now, 'day') ? '' : `${times.answerBy.toFormat('cccc')} at `;
  return {
    // The words change from day to day, so the question does too: only what was on the screen is ever sent.
    id: `bins:${date}:${now.toISODate()}`, job: 'bins', date, kinds, evening: times.evening, due: times.due, answerBy: times.answerBy,
    people, title: JOBS.bins.title(people[0].name), what, terms: `Just this once. Please answer by ${until}6:00 PM. After that it's back with ${me}.`,
  };
}

// ─── Requests that were sent ───────────────────────────────────────────────

/**
 * One row of ours per request (AgentRequest, kind `home_ask`): whom, for which day, and the message. How it stands is always read
 * from the message, and after a yes from the task; `outcome.state` is only what the job below last saw.
 * States: asked, accepted, declined, returned, closed, cancelled, done.
 */
async function withState(rows) {
  const sent = rows.filter((row) => row.outcome?.message_id);
  if (!sent.length) return [];
  const ids = sent.map((row) => row.outcome.message_id);
  // One after the other: a yes makes the task first, so a yes that was read always has its task in the read after it.
  const messages = await supabaseAdmin.from('ChatMessage').select('id, room_id, user_id, metadata, deleted, created_at').in('id', ids);
  const tasks = messages.error ? { data: [] } : await supabaseAdmin.from('HomeTask').select('id, status, assigned_to, completed_at, details')
    .in('home_id', [...new Set(sent.map((row) => row.home_id))]).in('details->>ref', ids);
  if (messages.error || tasks.error) throw new Error(`Requests read failed: ${(messages.error || tasks.error).message}`);
  const messageOf = new Map((messages.data || []).map((message) => [message.id, message]));
  const taskFor = new Map((tasks.data || []).map((task) => [task.details.ref, task]));
  const { stateOf } = require('./chatItems');
  const yes = sent.filter((row) => (messageOf.get(row.outcome.message_id)?.metadata?.ask || row.outcome).state === 'accepted');
  const places = yes.length ? await placesAt([...new Set(yes.map((row) => row.home_id))]) : [];
  const livesAt = (homeId, id) => places.some((place) => place.home_id === homeId && String(place.user_id) === id && currentOccupancy(place));
  return sent.map((row) => {
    const { outcome } = row;
    const message = messageOf.get(outcome.message_id);
    const ask = message?.metadata?.ask || null;
    const task = taskFor.get(outcome.message_id) || null;
    const holder = task?.assigned_to ? String(task.assigned_to) : null;
    // Deleting the message before an answer takes it back; an answer that was given stays given.
    let state = ask ? stateOf(ask) : outcome.state;
    if (ask?.state === 'open' && message.deleted) state = 'cancelled';
    else if (state === 'open') state = 'asked';
    // A message that is gone altogether can't be answered.
    else if (state === 'asked') state = 'cancelled';
    if (state === 'accepted' && task?.status === 'done') state = 'done';
    // They can give the task to somebody else, who then has the bins. Given to the asker, to nobody, or held by somebody who has
    // left the home, it is the asker's again.
    else if (state === 'accepted' && (!holder || task.status === 'canceled' || holder === String(row.user_id) || !livesAt(row.home_id, holder))) state = 'returned';
    return {
      id: row.id, user_id: String(row.user_id), home_id: row.home_id, row, message, room_id: outcome.room_id, asked: outcome.asked, holder,
      job: outcome.job, date: outcome.date, kinds: outcome.kinds || null, due_at: outcome.due_at, answer_by: outcome.answer_by, state, seen: outcome.state,
      answered_at: ask?.answered_at || null, done_at: task?.completed_at || null, message_id: outcome.message_id,
    };
  });
}

/** The rows of everyone's requests at this home for the bins of one day, by the people who live there: that is what is indexed. By the day of the job, however long ago it was sent. */
async function rowsFor(homeId, date) {
  const dates = [].concat(date);
  const household = dates.length ? await householdOf(homeId) : new Set();
  if (!household.size) return [];
  const { data, error } = await supabaseAdmin.from('AgentRequest').select(FIELDS).in('user_id', [...household]).eq('kind', KIND).eq('home_id', homeId)
    .in('outcome->>date', dates).order('created_at', { ascending: true }).limit(50 * dates.length);
  if (error) throw new Error(`Requests read failed: ${error.message}`);
  return data || [];
}

/** Everyone's requests at this home for the bins of one day, or of several, as they stand. */
const asksFor = async (homeId, date) => withState(await rowsFor(homeId, date));

/** What this person asked for and what still matters: until the job's evening is over. */
async function mine(userId, now = new Date()) {
  const { data, error } = await supabaseAdmin.from('AgentRequest').select(FIELDS).eq('user_id', userId).eq('kind', KIND)
    .gt('outcome->>due_at', now.toISOString()).order('created_at', { ascending: false }).limit(20);
  if (error) throw new Error(`Requests read failed: ${error.message}`);
  const asks = await withState(data || []);
  const who = (ask) => (HAS.includes(ask.state) && ask.holder) || ask.asked;
  const names = asks.length ? await localDisplayNames(asks.flatMap((ask) => [who(ask), ask.asked])) : new Map();
  const nameOf = (id) => firstNameOf({ name: names.get(id) }) || 'They';
  // `name`: who has the bins, or was asked; `gave`: who passed them on to that person.
  return asks.map((ask) => ({ ...ask, name: nameOf(who(ask)), gave: who(ask) === ask.asked ? null : nameOf(ask.asked) }));
}

/**
 * The bins of one pickup day for this person: `taken` when they asked somebody who said yes, or said yes themselves; `ask` their
 * latest request that ended otherwise, with its `name`.
 */
async function binsOf(userId, homeId, date) {
  const asks = (await asksFor(homeId, date)).filter((ask) => ask.job === 'bins');
  const taken = asks.some((ask) => HAS.includes(ask.state) && [ask.user_id, ask.asked, ask.holder].includes(String(userId)));
  const ask = taken ? null : asks.filter((one) => one.user_id === String(userId) && !['cancelled', 'asked'].includes(one.state)).pop();
  if (!ask) return { taken, ask: null };
  return { taken, ask: { ...ask, name: firstNameOf({ name: (await localDisplayNames([ask.asked])).get(ask.asked) }) || 'They' } };
}

/**
 * The address calendar without the pickups somebody else at home has taken over from this person: tomorrow's, and anybody's once
 * the bins are ticked off. Until then "Bins out this morning if they aren't yet" stays, in case they were forgotten.
 */
async function withoutTaken(calendar, userId) {
  if (!calendar?.homeId || !Array.isArray(calendar.upcoming)) return calendar;
  const me = String(userId);
  const near = calendar.upcoming.filter((event) => event?.scope === 'home' && [0, 1].includes(event.days_until));
  const gone = new Set();
  const dates = [...new Set(near.map((event) => event.date))]; // one day, two at most
  const asksOn = await Promise.all(dates.map((date) => asksFor(calendar.homeId, date)));
  for (const [index, date] of dates.entries()) {
    const asks = asksOn[index];
    const tomorrow = near.some((event) => event.date === date && event.days_until === 1);
    if (asks.some((ask) => ask.state === 'done' || (tomorrow && ask.state === 'accepted' && ask.holder !== me && [ask.user_id, ask.asked].includes(me)))) gone.add(date);
  }
  return gone.size ? { ...calendar, upcoming: calendar.upcoming.filter((event) => !(event?.scope === 'home' && gone.has(event.date))) } : calendar;
}

/**
 * A request for this pickup is there already: this very one, from the same tap, or somebody else's. One whose message never went
 * out, because sending failed a while ago, is taken over.
 */
async function mineOrFree(id, { userId, to, outcome }) {
  const { data: first, error } = await supabaseAdmin.from('AgentRequest').select(FIELDS).eq('id', id).maybeSingle();
  if (error) throw new Error(`Request read failed: ${error.message}`);
  if (!first) return false;
  if (String(first.user_id) === userId && first.outcome?.asked === to) return true;
  if (first.outcome?.message_id || Date.now() - Date.parse(first.updated_at) < 60 * 1000) return false;
  const { data: message, error: messageError } = await supabaseAdmin.from('ChatMessage').select('id').eq('client_message_id', id).maybeSingle();
  if (messageError) throw new Error(`Request message read failed: ${messageError.message}`);
  if (message) return false;
  const { data: taken, error: takeError } = await supabaseAdmin.from('AgentRequest')
    .update({ user_id: userId, subject: { type: 'person', id: to }, outcome, status: 'waiting', updated_at: new Date().toISOString() })
    .eq('id', id).eq('updated_at', first.updated_at).is('outcome->>message_id', null).select('id');
  if (takeError) throw new Error(`Request save failed: ${takeError.message}`);
  return taken.length > 0;
}

const CANT_ASK_NOW = () => refuse(409, 'CANT_ASK_NOW', "This can't be asked any more. Your week has been brought up to date.");

/**
 * Sends the question to one of its people, in the asker's name, after their tap. A second tap finds the first request. One
 * pickup has one open request at a time, whoever at home sends it: its id is the day's, so the database refuses a second.
 * Throws { status, code, message } with the sentence to show.
 */
async function send({ userId, homeId, question, to, io }) {
  // The ones that ended: asked again after a no from somebody else, or after taking it back. One that never went out too.
  const rows = await rowsFor(homeId, question.date);
  const ended = (await withState(rows)).filter((ask) => !['asked', ...HAS].includes(ask.state)).length
    + rows.filter((row) => !row.outcome.message_id && row.status !== 'waiting').length;
  const id = idFrom(KIND, homeId, question.job, question.date, ended);
  const at = new Date().toISOString();
  const outcome = {
    state: 'asked', job: question.job, date: question.date, kinds: question.kinds, asked: to,
    due_at: question.due.toUTC().toISO(), answer_by: question.answerBy.toUTC().toISO(),
  };
  const { error } = await supabaseAdmin.from('AgentRequest').insert({
    id, user_id: userId, home_id: homeId, origin: 'nudge', kind: KIND, status: 'waiting', subject: { type: 'person', id: to },
    due_at: outcome.answer_by, outcome, created_at: at, updated_at: at,
  });
  if (error?.code === '23505') {
    if (!(await mineOrFree(id, { userId, to, outcome }))) throw CANT_ASK_NOW();
  } else if (error) throw new Error(`Request save failed: ${error.message}`);
  let message;
  try {
    ({ message } = await require('./chatItems').ask({
      type: 'home_job', asker: userId, asked: to, text: `${question.what} ${question.terms}`, clientMessageId: id, io,
      fields: { job: question.job, home_id: homeId, date: question.date, kinds: question.kinds, what: question.what, terms: question.terms, due_at: outcome.due_at, answer_by: outcome.answer_by },
    }));
  } catch (err) {
    // Refused: nothing went out. Anything else may have been stored all the same, so the row stays for the job to look.
    if (!error && err.status >= 400 && err.status < 500) await supabaseAdmin.from('AgentRequest').delete().eq('id', id).is('outcome->>message_id', null);
    throw err;
  }
  const { error: linkError } = await supabaseAdmin.from('AgentRequest')
    .update({ outcome: { ...outcome, message_id: message.id, room_id: message.room_id }, updated_at: new Date().toISOString() })
    .eq('id', id).is('outcome->>message_id', null);
  // The message is out; the job finds it again by its key.
  if (linkError) logger.warn('home_ask.unlinked', { id, error: linkError.message });
}

// ─── The job, every five minutes ───────────────────────────────────────────

const ENDED = { done: 'done', declined: 'cancelled', returned: 'cancelled', closed: 'cancelled', cancelled: 'cancelled' };

/** A request whose message went out but wasn't noted: found by its key, or gone when it never went. */
async function relink(row) {
  const { data, error } = await supabaseAdmin.from('ChatMessage').select('id, room_id').eq('client_message_id', row.id).maybeSingle();
  if (error) throw new Error(`Request message read failed: ${error.message}`);
  if (!data && Date.now() - Date.parse(row.created_at) < 5 * 60 * 1000) return null;
  const at = new Date().toISOString();
  const outcome = data ? { ...row.outcome, message_id: data.id, room_id: data.room_id } : { ...row.outcome, state: 'cancelled' };
  await supabaseAdmin.from('AgentRequest').update({ outcome, updated_at: at, ...(data ? {} : { status: 'cancelled', closed_at: at }) }).eq('id', row.id);
  return data ? { ...row, outcome } : null;
}

/** Tells the asker the job is theirs again, once. Names nobody: it can show on a locked phone. `once`: what it is told once for. */
async function tellAsker(ask, { title, body, once = ask.id }) {
  const pauses = require('./ai/pauses');
  // Someone who paused everything hears nothing from Pantopus; the card and Today say it all the same.
  if (await pauses.isPaused(ask.user_id)) return;
  const { quietHoursOf, inQuietHours } = require('./plans/planNotifications');
  const quiet = inQuietHours(await quietHoursOf(ask.user_id), new Date());
  await require('./notificationService').createNotification({
    userId: ask.user_id, type: KIND, title, body, icon: '🗑️', link: `/app/chat/${ask.room_id}`,
    metadata: { home_id: ask.home_id, room_id: ask.room_id }, idempotencyKey: `${KIND}:${once}`, sendPush: !quiet,
    // One that couldn't be written is tried again by the next run.
    orThrow: true,
  });
}

/** Notes how a request stands that goes on waiting for its evening. */
async function noteSeen(ask) {
  if (ask.state === ask.seen) return;
  const { error } = await supabaseAdmin.from('AgentRequest').update({ outcome: { ...ask.row.outcome, state: ask.state }, updated_at: new Date().toISOString() })
    .eq('id', ask.id).eq('status', 'waiting');
  if (error) throw new Error(`Request note failed: ${error.message}`);
}

async function follow(found, now) {
  const chatItems = require('./chatItems');
  let ask = found;
  // Read again before saying that a yes no longer holds: it may have been given between two reads.
  if (ask.state === 'returned' && ask.message?.metadata?.ask?.state === 'accepted') {
    [ask] = await withState([ask.row]);
    if (!ask) return;
  }
  const stored = ask.message?.metadata?.ask?.state;
  // Once the bins should be out there is nothing left to tell: nobody is to put them out tonight.
  const late = now > Date.parse(ask.due_at);
  const evening = now >= Date.parse(ask.due_at) - (DUE_HOUR - ANSWER_HOUR) * HOUR_MS;
  const away = () => require('./away').awayAt(ask.user_id, ask.home_id, DateTime.fromISO(ask.date).minus({ days: 1 }).toISODate());
  if (ask.state === 'closed') {
    // An answer given at the very last moment wins or loses as a whole.
    if (stored === 'open' && !(await chatItems.settle(ask.message, 'closed'))) return;
    // Until that evening somebody else can still be asked, so nothing is told before it, nor when somebody has them by then.
    if (!evening) return noteSeen(ask);
    // Somebody who is away, and has the page that says so, isn't told that they are theirs tonight (services/away).
    if (!late && !(await asksFor(ask.home_id, ask.date)).some((other) => HAS.includes(other.state)) && !(await away())) {
      await tellAsker(ask, { title: 'The bins are yours tonight', body: 'Nobody answered in time. Pickup is tomorrow.', once: `${ask.home_id}:${ask.date}:${ask.user_id}` });
    }
  }
  if (ask.state === 'returned' && stored === 'accepted' && !late) {
    // They removed the task, which nobody told the asker: "I can't after all" sends a message, and giving it to them a notice.
    // Somebody who is away then can't take them: nobody has them.
    if (ask.holder !== ask.user_id) await tellAsker(ask, { title: await away() ? 'Nobody has the bins' : 'The bins are yours again', body: `Pickup is on ${DateTime.fromISO(ask.date).toFormat('cccc')}.` });
    await chatItems.settle(ask.message, 'returned', 'accepted');
  }
  // Never ticked off, or the task removed afterwards: nobody is said to have done it.
  const over = late && (ask.state === 'returned' ? stored === 'accepted' : ask.state === 'accepted' && now > Date.parse(ask.due_at) + 24 * HOUR_MS);
  const status = over ? 'cancelled' : ENDED[ask.state];
  if (!status && ask.state === ask.seen) return;
  const at = new Date().toISOString();
  const { error } = await supabaseAdmin.from('AgentRequest').update({
    outcome: { ...ask.row.outcome, state: over ? 'over' : ask.state }, updated_at: at,
    ...(status ? { status, closed_at: ask.state === 'done' ? ask.done_at || at : at } : {}),
  }).eq('id', ask.id).eq('status', 'waiting');
  if (error) throw new Error(`Request close failed: ${error.message}`);
}

/**
 * Closes what nobody answered in time and notes how the others ended. It runs whatever the switch says and whoever has paused:
 * the other person was told when the request ends.
 */
async function runHomeAsks({ now = Date.now() } = {}) {
  const { data, error } = await supabaseAdmin.from('AgentRequest').select(FIELDS).eq('status', 'waiting').eq('kind', KIND)
    .order('due_at', { ascending: true }).limit(500);
  if (error) throw new Error(`Open requests read failed: ${error.message}`);
  const linked = [];
  for (const row of data || []) {
    if (row.outcome?.message_id) linked.push(row);
    else {
      const found = await relink(row).catch((err) => { logger.warn('home_ask.relink_failed', { id: row.id, error: err.message }); return null; });
      if (found) linked.push(found);
    }
  }
  const asks = await withState(linked);
  let failed = 0;
  for (const ask of asks) {
    try {
      await follow(ask, now);
    } catch (err) {
      failed += 1;
      logger.warn('home_ask.follow_failed', { id: ask.id, error: err.message });
    }
  }
  return { open: asks.length, failed };
}

module.exports = { KIND, JOBS, peopleAtHome, faceOf, questionFor, binTimes, remindedAt, binWords, binTitle, placesAt, householdOf, accept, handBack, mayHandBack, taskOf, dropTask, mayBeAsked, binsQuestion, asksFor, mine, binsOf, withoutTaken, send, runHomeAsks };
