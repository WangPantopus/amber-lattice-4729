'use strict';

/**
 * The jobs "Your week" may offer for the house, each with its day and a true reason
 * (docs/product/autopilot-v2/12-your-week-contract.md, sections 1 and 5.1). Written in code, never by the model.
 *
 * They come from the regional seasonal checklist (seasonalChecklistService, which saves nothing here), a few jobs that come back
 * after so many months, and the home's systems near the end of their usual life. A job that needs something we don't know the
 * home has (a deck, sprinklers, moss on the roof) isn't here. When a job was last done is known only from what somebody ticked
 * off; without that the reason is general advice and says no more.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { getUserAccess } = require('../../utils/homePermissions');
const { yearAhead, SEASON_CHECKLISTS } = require('../seasonalChecklistService');
const { normalizeTitle, jaccardSimilarity } = require('../gig/jaccardUtils');
const { readSections, sectionsOf } = require('../ai/readTools');
const { SYSTEM_DEFS, projectSystem } = require('../homeSystemsService');
const { ORIGIN } = require('./quiet');

const MOST = 3;
const LEAST = 2;
// Offered this often without being added, a job rests this long.
const OFFERS = 2;
const REST_WEEKS = 12;
// After this many weeks in a row with nothing added, there are no jobs for this long: somebody who isn't interested sees them on
// ten Sundays a year at most.
const PASSED_OVER = 2;
const QUIET_WEEKS = 8;
const DRY_BELOW_PCT = 30;
const WET_FROM_PCT = 60;
const COLD_BELOW_F = 40;
const HOT_ABOVE_F = 95;

// Whom a job is for. Upkeep of the building itself is the owner's; the outside belongs to a house.
const HOUSES = new Set(['house', 'mobile_home']);
const anyHome = () => true;
const aHouse = (home) => home.house;
const ownHouse = (home) => home.house && home.owned;
const ownHome = (home) => home.owned;
const houseOrOwned = (home) => home.house || home.owned;

const ONCE = Infinity;
const SAFETY = 0;
const SEASON = 1;
const UPKEEP = 2;

/**
 * By the checklist's own item key, or a key of ours. `title`: as somebody would say it, beside the checklist's own title. `like`:
 * words that make a task on the list too close to offer this beside it. `did`: how else people write this very job, for saying
 * that it is on the list or when it was last done: "Pay the heating bill" is no furnace check. `rest`: months before it is due again (ONCE: never). `why`: the reason when nothing better is known, and
 * always for a job where "It's been ten months" would say nothing (`always`). `anytime`: not tied to a season. `long`: better on a
 * weekend.
 */
const JOBS = {
  smoke_alarms: { title: 'Test the smoke alarms', like: /smoke (alarm|detector)/i, did: /smoke (alarm|detector)/i, rank: SAFETY, rest: 6, fits: anyHome, anytime: true, why: 'One press of the button on each is enough' },
  co_alarm: { title: 'Test the carbon monoxide alarm', like: /carbon monoxide|\bco (alarm|detector)/i, did: /carbon monoxide|\bco (alarm|detector)/i, rank: SAFETY, rest: 6, fits: anyHome, why: 'Worth doing before the heating runs all day' },
  emergency_kit: { title: 'Check the flashlights and batteries', like: /flashlight|emergency (kit|suppl)/i, did: /flashlight|emergency (kit|suppl)/i, rank: SAFETY, rest: 10, fits: anyHome, why: 'Good to do before a storm' },
  storm_plan: { title: 'Look up your storm and evacuation plan', rank: SAFETY, rest: 10, fits: anyHome, always: true, why: 'Your county says what to do at your address' },
  storm_shelter: { title: 'Pick the safest room for a tornado', rank: SAFETY, rest: ONCE, fits: anyHome, why: 'Good to know before the season' },
  cooling_plan: { title: 'Pick a cool place to go in a heat wave', rank: SAFETY, rest: ONCE, fits: anyHome, why: 'Good to know before the heat' },
  flood_plan: { title: 'Look up a safe way out in a flash flood', rank: SAFETY, rest: ONCE, fits: anyHome, why: 'Good to know before the rains' },
  clear_dry_debris: { title: 'Clear dry leaves away from the house', rank: SAFETY, rest: 8, fits: aHouse, outdoor: true, long: true, why: 'Helps in wildfire season' },
  gutter_cleaning: { title: 'Clean the gutters', like: /gutter/i, did: /gutter/i, rank: SEASON, rest: 4, fits: ownHouse, outdoor: true, long: true, why: 'Good to do each spring and fall' },
  leaf_removal: { title: 'Rake the leaves', like: /\brak(e|ing)\b|leaves/i, did: /\brak(e|ed|ing)\b|\b(blow|clear|bag|clean)\w*\b.*\blea(f|ves)\b/i, rank: SEASON, rest: 8, fits: aHouse, outdoor: true, long: true, why: 'Good to do before they get wet' },
  lawn_care: { title: 'Mow and edge for the first time this season', like: /\bmow/i, did: /\bmow/i, rank: SEASON, rest: 8, fits: aHouse, outdoor: true, long: true, why: 'Set the blade high the first time' },
  pipe_insulation: { title: 'Wrap any bare pipes', like: /pipe/i, rank: SEASON, rest: ONCE, fits: ownHouse, why: 'Good to do before a hard freeze' },
  deicing_supplies: { title: 'Get ice melt and a scraper', rank: SEASON, rest: 10, fits: aHouse, always: true, why: 'Good to have when it ices over' },
  secure_outdoors: { title: 'Plan what to bring in before a storm', rank: SEASON, rest: ONCE, fits: aHouse, why: 'Good to know before the season' },
  weatherstripping: { title: 'Check for drafts around the doors', like: /draft|weather ?strip/i, rank: SEASON, rest: 10, fits: houseOrOwned, always: true, why: 'Good to do before it gets cold' },
  seal_windows: { title: 'Seal the gaps around the windows', rank: SEASON, rest: ONCE, fits: ownHouse, why: 'Keeps smoke out in wildfire season' },
  hvac_filter: { title: 'Swap the furnace filter', warm: 'Swap the AC filter', like: /\bfilter/i, did: /\b(furnace|air|hvac|ac)\b.*\bfilter/i, unlike: /\b(car|truck|cabin|engine|purifier)\b/i, rank: UPKEEP, rest: 3, fits: houseOrOwned, anytime: true, why: 'Good to do every three months' },
  furnace_inspection: { title: 'Book a furnace check', like: /furnace|heating/i, did: /\b(check|servic|inspect|tune|maint)\w*\b.*\b(furnace|heating)\b|\b(furnace|heating)\b.*\b(check|servic|inspect|tune|maint)/i, unlike: /filter/i, rank: SEASON, rest: 10, fits: ownHome, why: 'Good to do before the cold' },
  ac_service: { title: 'Book an AC check', like: /\b(ac|air condition\w*|cooling)\b/i, did: /\b(check|servic|inspect|tune|maint)\w*\b.*\b(ac|air condition\w*)\b|\b(ac|air condition\w*)\b.*\b(check|servic|inspect|tune|maint)/i, unlike: /filter/i, rank: SEASON, rest: 10, fits: ownHome, why: 'Good to do before the heat' },
  roof_inspection: { title: 'Look over the roof from the ground', like: /\broof/i, did: /\b(inspect|look|check)\w*\b.*\broof|\broof\b.*\binspect/i, unlike: /moss|drain/i, rank: UPKEEP, rest: 10, fits: ownHouse, outdoor: true, why: 'Look for missing or curled shingles' },
  exterior_paint_check: { title: 'Look for peeling paint outside', like: /paint/i, rank: UPKEEP, rest: 10, fits: ownHouse, outdoor: true, why: 'Good to do before summer' },
  window_cleaning: { title: 'Wash the windows', like: /window/i, did: /\b(wash|clean)\w*\b.*window/i, rank: UPKEEP, rest: 8, fits: aHouse, outdoor: true, long: true, why: 'Good to do before summer' },
  pressure_washing: { title: 'Wash the driveway and siding', like: /pressure.?wash|driveway|siding/i, did: /pressure.?wash|\bwash\w*\b.*(driveway|siding)/i, rank: UPKEEP, rest: 10, fits: ownHouse, outdoor: true, long: true, why: 'Gets the winter off' },
  water_heater_flush: { title: 'Flush the water heater', like: /water heater/i, did: /\b(flush|drain)\w*\b.*water heater/i, rank: UPKEEP, rest: 12, fits: ownHouse, anytime: true, long: true, why: 'Good to do once a year' },
};

// A check of a system near the end of its usual life. Its record has its age; the seasonal job for the same thing gives way.
const SYSTEMS = {
  roof: { title: 'Have the roof looked at', noun: 'The roof', like: JOBS.roof_inspection.like, did: JOBS.roof_inspection.did, unlike: JOBS.roof_inspection.unlike, replaces: 'roof_inspection', fits: ownHouse },
  hvac: { title: 'Have the heating and cooling serviced', noun: 'The heating and cooling', like: /furnace|heating|\bhvac\b/i, did: /\b(servic|tune|inspect|maint)\w*\b.*\b(furnace|heating|hvac)\b|\b(furnace|heating|hvac)\b.*\b(servic|tune|inspect|maint)/i, unlike: /filter/i, replaces: 'furnace_inspection', fits: ownHome },
  water_heater: { title: 'Have the water heater checked', noun: 'The water heater', like: /water heater/i, did: /\b(check|servic|inspect|replac)\w*\b.*water heater/i, unlike: /flush/i, fits: ownHome },
  electrical_panel: { title: 'Have an electrician check the panel', noun: 'The electrical panel', like: /electric\w* panel|\bpanel\b/i, did: /\b(check|inspect|replac|upgrad)\w*\b.*\bpanel\b/i, fits: ownHome },
  sewer_septic: { title: 'Have the sewer line or septic checked', noun: 'The sewer line or septic', like: /sewer|septic/i, did: /\b(check|inspect|pump|scope)\w*\b.*(sewer|septic)/i, fits: ownHouse },
};
const SYSTEM_REST = 12;
// An age worked out from the year the home was built says nothing once the thing must have been replaced.
const STILL_THE_FIRST = 1.3;
const WARM_REGIONS = /Florida|Southwest|South Central|Southeast/;

const LISTED_TITLES = new Map();
for (const list of Object.values(SEASON_CHECKLISTS)) {
  for (const item of list) LISTED_TITLES.set(item.item_key, [...(LISTED_TITLES.get(item.item_key) || []), item.title]);
}

// Paying for it or buying the thing isn't the job.
const NOT_DOING_IT = /\b(buy|bought|order(ed)?|pay|paid|bill|purchase\w*|invoice)\b/i;

/** Whether a task, or a line in the maintenance log, is this job; `loosely`: or so close that offering both would look silly. */
function isJob(job, { title, details = null }, { loosely = false } = {}) {
  if (details?.origin === ORIGIN && details.job) return details.job === job.key;
  const text = String(title || '');
  if (job.unlike?.test(text)) return false;
  if (!loosely && NOT_DOING_IT.test(text)) return false;
  if ((loosely ? job.like : job.did)?.test(text)) return true;
  const words = normalizeTitle(text);
  return [job.title, ...job.listed].some((name) => jaccardSimilarity(normalizeTitle(name), words) >= 0.5);
}

/** What the home is, as far as its record says. */
async function homeFacts(homeId, userId) {
  const [{ data: home, error }, access] = await Promise.all([
    supabaseAdmin.from('Home').select('home_type, tenure_mode, owner_id, year_built').eq('id', homeId).maybeSingle(),
    getUserAccess(homeId, userId),
  ]);
  if (error || !home) throw new Error(`Home read failed: ${error?.message || 'not found'}`);
  const rented = ['rental', 'managed_property'].includes(home.tenure_mode);
  return {
    house: HOUSES.has(home.home_type),
    built: home.year_built,
    owned: !rented && (home.tenure_mode === 'owner_occupied' || Boolean(home.owner_id) || access.isOwner),
    access,
  };
}

/**
 * The home's systems with their ages, for somebody its Place screen shows them to. Its own section falls back to guesses when the
 * record can't be read; here that is an error, since a wrong age would be told as a reason.
 */
async function systemsOf(homeId, userId, user, home) {
  const [sections, { data, error }] = await Promise.all([
    readSections(homeId, userId, ['home_systems'], user),
    supabaseAdmin.from('HomeSystem').select('system_key, installed_year, source, source_ref').eq('home_id', homeId),
  ]);
  const section = sectionsOf(sections).find((one) => one.id === 'home_systems');
  if (error || section?.status === 'error') throw new Error(`Systems read failed: ${error?.message || 'section'}`);
  if (section?.access !== 'available') return [];
  const recorded = new Map((data || []).map((row) => [row.system_key, row]));
  return SYSTEM_DEFS.map((def) => projectSystem(def, recorded.get(def.key), home.built));
}

/** Jobs that fit this home and this month: { jobs: [{ key, title, listed, … }], unsure }, with nothing about when they were last done. */
async function inSeason(homeId, userId, user, { monday, home }) {
  let unsure = false;
  const [year, known] = await Promise.all([
    yearAhead(homeId, { date: monday.plus({ days: 3 }).toJSDate() }),
    systemsOf(homeId, userId, user, home).catch((err) => {
      unsure = true;
      logger.warn('week.systems_unread', { userId, error: err.message });
      return [];
    }),
  ]);
  const warm = WARM_REGIONS.test(year.region_label || '');
  const now = new Set(year.items.filter((item) => item.months.includes(monday.month)).map((item) => item.item_key));
  const jobs = Object.entries(JOBS).filter(([key, job]) => (job.anytime || now.has(key)) && job.fits(home))
    .map(([key, job]) => ({ ...job, key, title: (warm && job.warm) || job.title, listed: LISTED_TITLES.get(key) || [] }));
  const systems = known.flatMap((system) => {
    const check = SYSTEMS[system.key];
    if (!check || !check.fits(home) || !['aging', 'past_expected'].includes(system.status)) return [];
    const estimated = system.source === 'estimated';
    if (estimated && system.age_years > system.typical_life_high * STILL_THE_FIRST) return [];
    return [{
      ...check, key: `system_${system.key}`, listed: [], rank: UPKEEP, rest: SYSTEM_REST,
      why: `${check.noun} ${system.key === 'hvac' ? 'are' : 'is'} about ${system.age_years} years old${estimated ? ', going by when your home was built' : ''}`,
    }];
  });
  const replaced = new Set(systems.map((system) => system.replaces).filter(Boolean));
  return { jobs: [...jobs.filter((job) => !replaced.has(job.key)), ...systems], unsure };
}

/** What was ticked off in the last five years that this person may see: [{ title, details, item_key, at }]. */
async function doneBefore(homeId, { tasks, home, now }) {
  const since = now.minus({ years: 5 }).toUTC().toISO();
  const maintenance = ['maintenance.view', 'home.edit'].some((permission) => home.access.permissions.includes(permission));
  const [list, log] = await Promise.all([
    supabaseAdmin.from('HomeSeasonalChecklistItem').select('item_key, completed_at').eq('home_id', homeId)
      .in('status', ['completed', 'hired']).gte('completed_at', since).limit(300),
    maintenance ? // A planned entry has a date too: the one it was written on.
      supabaseAdmin.from('HomeMaintenanceLog').select('task, performed_at').eq('home_id', homeId).eq('status', 'completed')
      .gte('performed_at', since).not('task', 'is', null).order('performed_at', { ascending: false }).limit(300) : { data: [] },
  ]);
  if (list.error || log.error) throw new Error(`What was done couldn't be read: ${(list.error || log.error).message}`);
  return [
    ...tasks.filter((task) => task.status === 'done' && task.completed_at).map((task) => ({ title: task.title, details: task.details, at: task.completed_at })),
    ...(list.data || []).map((item) => ({ item_key: item.item_key, at: item.completed_at })),
    ...(log.data || []).filter((entry) => Date.parse(entry.performed_at) <= now.toMillis()).map((entry) => ({ title: entry.task, at: entry.performed_at })),
  ];
}

const NUMBERS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven'];
function sinceWords(months) {
  if (months < 12) return `It's been ${NUMBERS[months]} months`;
  if (months < 18) return "It's been a year";
  return months < 24 ? "It's been over a year" : `It's been ${NUMBERS[Math.floor(months / 12)]} years`;
}

// ─── The day ───────────────────────────────────────────────────────────────

const isWet = (day) => /rain|drizzle|shower|snow|sleet|hail|storm|thunder|blizzard|flurr|wintry|ice/.test(day.condition || '') || day.chance >= DRY_BELOW_PCT;
const isFit = (day) => Boolean(day) && day.chance != null && !isWet(day) && day.high >= COLD_BELOW_F && day.high <= HOT_ABOVE_F;

const isSnow = (day) => /snow|sleet|blizzard|flurr|wintry/.test(day.condition || '');

/** "Dry until Thursday's rain", when every day from the job's until then is. */
function dryWords(date, forecast) {
  for (let at = date.plus({ days: 1 }); forecast.has(at.toISODate()); at = at.plus({ days: 1 })) {
    const day = forecast.get(at.toISODate());
    if (day.chance >= WET_FROM_PCT) return `Dry until ${at.toFormat('cccc')}'s ${isSnow(day) ? 'snow' : 'rain'}`;
    if (day.chance == null || isWet(day)) break;
  }
  return `It looks dry on ${date.toFormat('cccc')}`;
}

/** A day for each job, one job a day: outdoor ones only on a dry one, long ones on the weekend when they can be. */
function withDays(jobs, { dates, forecast }) {
  const free = new Set(dates.map((date) => date.toISODate()));
  const weekendFirst = [6, 7, 5, 1, 2, 3, 4];
  const weekdayFirst = [2, 3, 4, 1, 6, 5, 7];
  const out = [];
  for (const job of [...jobs].sort((a, b) => Number(Boolean(b.outdoor)) - Number(Boolean(a.outdoor)))) {
    const order = job.long ? weekendFirst : weekdayFirst;
    const date = dates.filter((one) => free.has(one.toISODate()) && (!job.outdoor || isFit(forecast.get(one.toISODate()))))
      .sort((a, b) => order.indexOf(a.weekday) - order.indexOf(b.weekday))[0];
    if (!date) continue;
    free.delete(date.toISODate());
    out.push({ ...job, date });
  }
  return out;
}

/**
 * This week's jobs, { rows, unsure }: none, or two and three. A lone job waits for a second one. `unsure`: something couldn't be
 * read that might have given more.
 * @param {object} o
 * @param {object[]} o.tasks     The home's tasks as the person sees them, done ones too.
 * @param {DateTime[]} o.dates   The days a job may get.
 * @param {Map<string, object>} o.forecast  Local date → { high, condition, chance }.
 * @param {{ sunday: string, jobs: { job: string, added: boolean }[] }[]} o.earlier  This person's weeks of the last REST_WEEKS
 *   that had jobs, newest first.
 */
async function jobsFor({ homeId, user, now, monday, dates, tasks, forecast, earlier }) {
  const last = earlier.slice(0, PASSED_OVER);
  if (last.length === PASSED_OVER && !last.some((week) => week.jobs.some((one) => one.added))
    && DateTime.fromISO(last[0].sunday, { zone: monday.zone }) > monday.minus({ weeks: QUIET_WEEKS })) return { rows: [], unsure: false };
  const offered = earlier.flatMap((week) => week.jobs);
  const home = await homeFacts(homeId, user.id);
  const [{ jobs: fitting, unsure }, done] = await Promise.all([inSeason(homeId, user.id, user, { monday, home }), doneBefore(homeId, { tasks, home, now })]);
  const open = tasks.filter((task) => task.status === 'open' || task.status === 'in_progress');
  const due = fitting.flatMap((job) => {
    if (open.some((task) => isJob(job, task, { loosely: true }))) return [];
    if (offered.filter((offer) => offer.job === job.key && !offer.added).length >= OFFERS) return [];
    const lastDone = Math.max(...done.filter((entry) => (entry.item_key ? entry.item_key === job.key : isJob(job, entry))).map((entry) => Date.parse(entry.at)), 0);
    if (!lastDone) return [job];
    const months = Math.floor(monday.diff(DateTime.fromMillis(lastDone, { zone: monday.zone }), 'months').months);
    return months >= job.rest ? [{ ...job, months: job.always ? null : months }] : [];
  }).sort((a, b) => a.rank - b.rank || Number(Boolean(a.anytime)) - Number(Boolean(b.anytime)));
  // One at a time, so a job without a day this week leaves its place to the next.
  let chosen = [];
  for (const job of due) {
    const next = withDays([...chosen, job], { dates, forecast });
    if (next.length > chosen.length) chosen = next;
    if (chosen.length === MOST) break;
  }
  if (chosen.length < LEAST) return { rows: [], unsure };
  const rows = chosen.sort((a, b) => a.date - b.date).map((job) => ({
    job: job.key,
    title: job.title,
    reason: job.outdoor ? dryWords(job.date, forecast) : job.months ? sinceWords(job.months) : job.why,
    date: job.date.toISODate(),
    outdoor: Boolean(job.outdoor),
  }));
  return { rows, unsure };
}

/** The task that is this job, when somebody at home has already added it, or has done it since the week began (`since`). */
function onList(row, tasks, since = Infinity) {
  const base = JOBS[row.job] || SYSTEMS[row.job.replace(/^system_/, '')] || {};
  const job = { ...base, key: row.job, title: row.title, listed: LISTED_TITLES.get(row.job) || [] };
  const same = tasks.filter((task) => isJob(job, task));
  return same.find((task) => task.status === 'open' || task.status === 'in_progress')
    || same.find((task) => task.status === 'done' && Date.parse(task.completed_at) >= since) || null;
}

/**
 * An outdoor job's reason by today's forecast, which can have changed since the week was prepared: { reason, fits }. Without a
 * forecast nothing is said about the weather.
 */
function weatherNow(row, date, forecast) {
  if (!row.outdoor) return { reason: row.reason, fits: true };
  const day = forecast?.get(row.date);
  if (!day || day.chance == null || day.high == null) return { reason: JOBS[row.job]?.why || null, fits: true };
  const wet = isSnow(day) ? 'snow' : 'rain';
  if (day.chance >= WET_FROM_PCT) return { reason: `${wet === 'snow' ? 'Snow' : 'Rain'} now looks likely`, fits: false };
  if (day.high < COLD_BELOW_F) return { reason: `It looks too cold on ${date.toFormat('cccc')}`, fits: false };
  if (day.high > HOT_ABOVE_F) return { reason: `It looks too hot on ${date.toFormat('cccc')}`, fits: false };
  return { reason: isWet(day) ? `Some chance of ${wet} on ${date.toFormat('cccc')}` : dryWords(date, forecast), fits: true };
}

module.exports = { REST_WEEKS, JOBS, SYSTEMS, jobsFor, onList, weatherNow };
