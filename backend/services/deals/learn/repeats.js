'use strict';

/**
 * "Repeat this" (docs/product/deal-agent/10-learning-contract.md, section 8): an AgentRule of kind `deal_repeat`. It looks for nothing, writes to nobody
 * and commits to nothing. All it does is start the next ordinary deal, with the terms its owner read, once a period and inside its caps:
 *
 *   buyer, helper   one search for each period, which ends with it
 *   poster          an instruction for each new task they post themself, of the kinds they named
 *
 * What it started is a deal like any other (`config.repeat_id`): one purchase for one goal, the same guards, the same pause, the same stop. It
 * always ends, at most half a year away, and only its owner's own confirmation gives it another end. Periods that passed while it
 * was paused or switched off are skipped, never made up for.
 */

const Joi = require('joi');
const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const pauses = require('../../ai/pauses');
const standing = require('../../ai/rules');
const { isUuid, clip } = require('../../ai/assistantKit');
const { idFrom } = require('../../week/store');
const { canonicalGigCategory } = require('../../magicTaskService');
const { DealError, learningOnOrThrow, learningOn, itemDealsOnOrThrow, dealsOnOrThrow } = require('../switches');
const dealStore = require('../store');
const words = require('../words');
const { GIG_CATEGORIES } = require('../categories');
const { EVERY, HHMM, periodAt, quietUntil } = require('./clock');
const instructions = () => require('../instructions');

const KIND = 'deal_repeat';
const ROLES = ['buyer', 'helper', 'poster'];
// These two and no other, whatever a sheet may offer one day. "Handle everything" is no level but a permission beside it (`auto`), and is never
// repeated either: a yes is given for one search (PERMISSIONS below).
const LEVELS = ['assist', 'negotiate'];
const WEEKS = 12;
const MOST_WEEKS = 26;
const LOOK_MS = 30 * 60 * 1000;
const LEASE_MS = 15 * 60 * 1000;
const BATCH = 50;
const TASKS_A_RUN = 5;
const TOOK = ['accepted', 'completed'];
// What lets Pantopus agree by itself, and what it notes for that: never in something that repeats, nor in what that starts.
const PERMISSIONS = ['auto', 'auto_passed'];
// The smallest amount an instruction can name: under it a cap is used up.
const LEAST_CENTS = 100;
const iso = (ms) => new Date(ms).toISOString();

const windows = Joi.array().max(7).items(Joi.object({ days: Joi.array().items(Joi.number().integer().min(1).max(7)).min(1).max(7).unique().required(), from: Joi.string().pattern(HHMM).required(), to: Joi.string().pattern(HHMM).required() }));
const schema = Joi.object({
  every: Joi.string().valid(...Object.keys(EVERY)).default('week'), starts: Joi.date().iso().allow(null).default(null), until: Joi.date().iso().allow(null).default(null),
  most_each: Joi.number().integer().min(1).max(10).default(1), most: Joi.number().integer().min(1).max(100).allow(null).default(null), cap_cents: Joi.number().integer().min(100).max(99999999).allow(null).default(null),
  quiet: Joi.object({ from: Joi.string().pattern(HHMM).required(), to: Joi.string().pattern(HHMM).required() }).allow(null).default({ from: '21:00', to: '08:00' }),
  // A poster's: which of their own tasks it is for.
  categories: Joi.array().items(Joi.string().max(100)).max(8).unique().default([]), windows: windows.allow(null).default(null),
});

const THING = { buyer: ['item', 'items'], helper: ['job', 'jobs'], poster: ['task', 'tasks'] };
const things = (role, n) => words.plural(n, ...THING[role]);
const count = (role, n) => `${words.numberWord(n)} ${things(role, n)}`;
const clockText = (time) => words.hour(words.at(Date.UTC(2026, 0, 5, ...time.split(':').map(Number)), 'UTC'));
const parts = () => ({ goals: require('../items/goals'), terms: require('../terms') });

/** What it is called: "Standing desk", "Weekend work", "Gardening tasks". */
function titleOf(config) {
  if (config.role === 'buyer') return words.capital(parts().goals.kindText(config));
  if (config.role === 'helper') return parts().terms.helperTitle(config);
  return `${words.listed(config.repeat.categories.map((name, i) => (i ? words.lower(name) : name)))} tasks`;
}

// ─── Reading it before it is turned on ─────────────────────────────────────

/**
 * The repeat's own part, checked and said: { repeat, problems, … }. `read`: the terms of one, as the sheet has them. `row`: the one that is read again. Its
 * periods go on from its own first day, and what counts "in all" goes on too: reading it again never starts a count again. Only a later first day,
 * or a new end after it was over, does.
 */
function understood(read, given, now, row = null) {
  const { role, zone, level } = read.terms;
  const local = words.at(now, zone);
  const problems = [];
  const today = local.startOf('day');
  const asked = given.starts ? words.at(given.starts, zone).startOf('day') : null;
  const own = row && (!asked || asked <= today) ? words.at(row.config.repeat.starts, zone).startOf('day') : null;
  const starts = own || asked || today;
  const done = Boolean(row) && dealStore.isOver(row);
  // The end it had is no end for one that is started again.
  const last = given.until && !(done && Date.parse(given.until) <= now.getTime()) ? given.until : null;
  const until = last ? words.at(last, zone).endOf('day').set({ millisecond: 0 }) : (starts > today ? starts : today).plus({ weeks: WEEKS }).minus({ minutes: 1 });
  const latest = local.plus({ weeks: MOST_WEEKS });
  const categories = [...new Set(given.categories.map((name) => canonicalGigCategory(name)).filter((name) => GIG_CATEGORIES.includes(name)))];
  if (!LEVELS.includes(level)) problems.push({ field: 'level', line: 'This can’t be repeated. Each one needs your own yes.' });
  if (!own && starts < today) problems.push({ field: 'repeat.starts', line: 'That day has passed. Choose a later one.' });
  else if (starts > local.plus({ days: 60 })) problems.push({ field: 'repeat.starts', line: `Choose a day before ${local.plus({ days: 60 }).toFormat('LLL d')}.` });
  if (until <= local || until <= starts) problems.push({ field: 'repeat.until', line: 'It has to end after it starts.' });
  else if (until > latest) problems.push({ field: 'repeat.until', line: `Choose a day before ${latest.toFormat('LLL d')}. It never goes on longer by itself.` });
  if (given.quiet && given.quiet.from === given.quiet.to) problems.push({ field: 'repeat.quiet', line: 'Quiet hours have to end at another time than they begin.' });
  if (given.most && given.most < given.most_each) problems.push({ field: 'repeat.most', line: `That’s less than the ${words.numberWord(given.most_each).toLowerCase()} you allow each time.` });
  if (role === 'poster' && !categories.length) problems.push({ field: 'repeat.categories', line: 'Choose at least one kind of task.' });
  if ((given.windows || []).some((window) => window.from >= window.to)) problems.push({ field: 'repeat.windows', line: 'A day has to end after it starts.' });
  if (role === 'helper' && given.cap_cents) problems.push({ field: 'repeat.cap_cents', line: 'A search for work has no spending cap.' });
  const repeat = {
    every: given.every, starts: starts.toUTC().toISO(), counted_from: row && !done ? row.config.repeat.counted_from : (starts > today ? starts : today).toUTC().toISO(), until: until.toUTC().toISO(), zone, most_each: given.most_each, most: given.most, cap_cents: role === 'helper' ? null : given.cap_cents, quiet: given.quiet,
    ...(role === 'poster' ? { categories, windows: given.windows } : {}),
  };
  return { repeat, problems, until, local };
}

function rowsOf(role, repeat, now) {
  const { noun } = EVERY[repeat.every];
  const starts = words.at(repeat.starts, repeat.zone);
  const until = words.at(repeat.until, repeat.zone);
  return [
    { label: 'How often', value: `${EVERY[repeat.every].title}, ${starts.hasSame(now, 'day') ? 'from today' : starts < now ? `since ${starts.toFormat('LLL d')}` : `from ${words.shortDay(starts, now)}`}` },
    ...(role === 'poster' ? [{ label: 'For', value: `${repeat.categories.join(' · ')}${repeat.windows ? `, ${repeat.windows.map(parts().terms.windowText).join('; ')}` : ''}` }] : []),
    { label: 'At most', value: `${count(role, repeat.most_each)} ${noun === 'two weeks' ? 'in two weeks' : `a ${noun}`}${repeat.most ? ` · ${repeat.most} in all` : ''}` },
    ...(role === 'helper' ? [] : [{ label: role === 'buyer' ? `Spend ${noun === 'two weeks' ? 'in two weeks' : `a ${noun}`}` : `Total for tasks ${noun === 'two weeks' ? 'in two weeks' : `a ${noun}`}`, value: repeat.cap_cents ? `Up to ${words.dollars(repeat.cap_cents)}` : 'No cap' }]),
    { label: 'Quiet hours', value: repeat.quiet ? `${clockText(repeat.quiet.from)}–${clockText(repeat.quiet.to)}` : 'None' }, { label: 'Ends', value: until.toFormat(until.year === now.year ? 'ccc, LLL d' : 'ccc, LLL d, yyyy') },
  ];
}
const NEVER = { buyer: 'Buy, reserve or pay. Each one needs your own yes', helper: 'Send a bid or take a job. Each one needs your own yes', poster: 'Post a task, hire or pay. Each one needs your own yes' };
const STARTS = { buyer: 'Start this search again each time, with these same terms', helper: 'Start this search again each time, with these same terms', poster: 'Use these instructions for each new task you post of these kinds' };

/** What a sheet for one search says, for one that comes again. `read`: that sheet. */
function sheet(read, given, now, row = null) {
  const { repeat, problems, until, local } = understood(read, given, now, row);
  // A single day or an end of its own belongs to one search. The rest is kept as it was read.
  const { until: _until, by: _by, gig_id: _gig, scope_version: _version, task_key: _key, ...template } = read.terms;
  // What a poster marked as a must is of one task: each new one has its own, and all of it counts.
  if (template.role === 'poster') for (const field of ['must', 'trades']) delete template[field];
  for (const field of PERMISSIONS) delete template[field];
  const terms = { ...template, ...(template.role === 'poster' ? { must_all: true } : {}), repeat };
  const drop = ['Stop looking', 'Search ends', 'Compare until', 'Must include'];
  const role = template.role;
  return {
    terms, problems: [...read.problems.filter((item) => !['until', 'by'].includes(item.field)), ...problems], title: titleOf(terms), ends: until, sentence: `${titleOf(terms)}: ${EVERY[repeat.every].title.toLowerCase()} until ${until.toFormat('LLL d')}.`,
    summary: [...rowsOf(role, repeat, local), ...read.summary.filter((row) => !drop.includes(row.label) && !/ by$/.test(row.label))],
    allowed: [STARTS[role], ...read.allowed], never: [NEVER[role], ...read.never.filter((line) => !/^(Buy or pay|Send a bid|Hire or pay)/.test(line)), `Go on after ${until.toFormat('LLL d')}`],
    others_see: read.others_see, ends_line: `Repeats until ${until.toFormat('ccc, LLL d')}. It never goes on by itself: I’ll ask you first.`,
  };
}

const find = async (userId, id) => {
  if (!isUuid(id)) return null;
  const { data, error } = await supabaseAdmin.from('AgentRule').select(dealStore.FIELDS).eq('id', id).eq('user_id', userId).eq('kind', KIND).is('config->>emptied', null).maybeSingle();
  if (error) throw new Error(`Repeating deal read failed: ${error.message}`);
  return data;
};
/** This person's, newest first; those over for a month are left out. */
async function mine(userId) {
  const { data, error } = await supabaseAdmin.from('AgentRule').select(dealStore.FIELDS).eq('user_id', userId).eq('kind', KIND).is('config->>emptied', null).order('created_at', { ascending: false }).limit(40);
  if (error) throw new Error(`Repeating deals read failed: ${error.message}`);
  return (data || []).filter((row) => !dealStore.isOver(row) || Math.max(Date.parse(row.updated_at), Date.parse(row.ends_at)) > Date.now() - dealStore.KEEP_MS);
}

const sameThing = (a, b) => a.role === b.role && titleOf(a) === titleOf(b) && JSON.stringify(a.repeat.categories || a.categories || null) === JSON.stringify(b.repeat.categories || b.categories || null);
async function roomFor(userId, wanted) {
  const live = (await mine(userId)).filter((one) => !dealStore.isOver(one));
  const same = live.find((one) => sameThing(one.config, wanted));
  if (same) throw new DealError(409, 'DEAL_EXISTS', 'You already have this one repeating.', { rule_id: same.id });
  const deals = (await dealStore.mine(userId)).filter((one) => !dealStore.isOver(one) && !one.config.repeat_id);
  if (live.length + deals.length >= dealStore.LIMIT) throw new DealError(409, 'DEAL_LIMIT', `Pantopus can handle ${dealStore.LIMIT} at a time. Stop one first.`);
}

/** Turns it on, or changes it, exactly as the card showed it. Called by instructions.js, which has checked the card, the switches and the pause. */
async function save(user, { card, deal, row, now }) {
  // A poster's new tasks: only those posted while it runs. What came while it was paused or over is never made up for.
  const runs = row && row.enabled && !dealStore.isOver(row);
  const config = { ...deal.terms, card_id: card.payload.id, ...(deal.terms.role === 'poster' ? { since: runs ? row.config.since : now.toISOString() } : {}), ...(row?.config.skipped ? { skipped: row.config.skipped } : {}) };
  const fields = { summary: deal.summary, config, enabled: true, paused_reason: null, ends_at: deal.ends_at, next_run_at: iso(now.getTime()), updated_at: now.toISOString() };
  let saved;
  if (row) {
    const { data, error } = await supabaseAdmin.from('AgentRule').update({ ...fields, revision: deal.revision }).eq('id', row.id).eq('user_id', user.id).eq('kind', KIND).eq('revision', deal.from_revision).select(dealStore.FIELDS).maybeSingle();
    if (error) throw new Error(`Repeating deal save failed: ${error.message}`);
    if (!data) throw new DealError(409, 'DEAL_CHANGED', 'This changed on another device. Look at it again.');
    saved = data;
  } else {
    const { data, error } = await supabaseAdmin.from('AgentRule').insert({ id: card.payload.id, user_id: user.id, kind: KIND, revision: 1, created_at: now.toISOString(), ...fields }).select(dealStore.FIELDS).single();
    if (error?.code === '23505') return { saved: await find(user.id, card.payload.id), first: false };
    if (error) throw new Error(`Repeating deal save failed: ${error.message}`);
    saved = data;
  }
  // What it had started goes on with what was just read, so that a discussion under way keeps its voice.
  for (const child of (await childrenOf(saved.id)).filter((one) => !dealStore.isOver(one))) {
    await renew(saved, user, child, now.getTime()).catch(async (err) => { logger.warn('repeats.not_renewed', { ruleId: child.id, error: err.message }); await dealStore.change(child, { enabled: false, paused_reason: 'review' }).catch(() => null); });
  }
  // The first one starts at once, so that its page has something to show. Not started: the job tries again.
  await tick(saved, now.getTime(), { user, reviewed: true }).catch((err) => logger.warn('repeats.first_not_started', { ruleId: saved.id, error: err.message }));
  return { saved: await find(user.id, saved.id) || saved, first: !row };
}

// ─── What it started, and what that came to ────────────────────────────────

async function childrenOf(repeatId) {
  const { data, error } = await supabaseAdmin.from('AgentRule').select(dealStore.FIELDS).eq('kind', dealStore.KIND).eq('config->>repeat_id', repeatId).order('created_at', { ascending: false }).limit(200);
  if (error) throw new Error(`Deals of a repeating one read failed: ${error.message}`);
  return data || [];
}

/**
 * What its owner agreed to in a span of time that this is about: { count, cents, ids }. Counted from the purchases, bookings and tasks themselves, whoever
 * tapped, so that nothing starts the count again: not an edit, a pause, or a search made by hand. Money that went back counts no more;
 * money that somebody else owes them never counts at all.
 */
async function usedIn(row, from, to) {
  const { config } = row;
  if (config.role === 'buyer') {
    const { isIt, FIELDS } = require('../items/find');
    // By the moment of the seller's yes: a purchase belongs to the period it was agreed in, whenever its row changes later.
    const { data, error } = await supabaseAdmin.from('ListingOffer').select(`id, amount, status, reversal, responded_at, completed_at, updated_at, listing:listing_id!inner(${FIELDS})`).eq('buyer_id', row.user_id).in('status', TOOK).gte('updated_at', iso(from)).order('updated_at', { ascending: false }).limit(500);
    if (error) throw new Error(`Purchases of a repeating deal read failed: ${error.message}`);
    const stands = (data || []).filter((offer) => { const at = Date.parse(offer.responded_at || offer.completed_at || offer.updated_at); return at >= from && at < to && !['refunded', 'cancelled'].includes(offer.reversal) && isIt(offer.listing, config); });
    // Something private counts as much as something public.
    const hidden = await require('../items/private/find').tookBetween(row.user_id, config, from, to);
    const cents = [...stands.map((offer) => Math.round(Number(offer.amount) * 100)), ...hidden.map((one) => one.cents)].reduce((sum, one) => sum + one, 0);
    return { count: stands.length + hidden.length, cents, ids: stands.map((offer) => offer.id) };
  }
  const helper = config.role === 'helper';
  const { data, error } = await supabaseAdmin.from('Gig').select('id, category, price').eq(helper ? 'accepted_by' : 'user_id', row.user_id).in('status', ['assigned', 'in_progress', 'completed']).gte('accepted_at', iso(from)).lt('accepted_at', iso(to)).limit(200);
  if (error) throw new Error(`Tasks of a repeating deal read failed: ${error.message}`);
  const kinds = new Set(helper ? config.categories : config.repeat.categories);
  const stands = (data || []).filter((gig) => kinds.has(canonicalGigCategory(gig.category) || gig.category));
  return { ids: stands.map((gig) => gig.id), count: stands.length, cents: helper ? 0 : stands.reduce((sum, gig) => sum + Math.round(Number(gig.price || 0) * 100), 0) };
}

// ─── Starting the next one ─────────────────────────────────────────────────

/** One ordinary deal with the terms that were read, for this period. The same period and count again make the same row, so two servers start one. */
async function startOne(row, user, { period, n, gig = null, limitCents }, now) {
  const { config } = row;
  const { repeat, card_id: _card, review_why: _why, state: _state, ...template } = config;
  const given = { ...template, ...(limitCents === undefined ? {} : { limit_cents: limitCents }), ...(gig ? {} : { until: iso(Math.min(period.to.toMillis(), Date.parse(repeat.until))) }) };
  let read = await instructions().readAgain(user, { role: config.role, subject: gig ? { id: gig.id } : null, given }, new Date(now));
  // Nothing to negotiate on a set price: there it only compares, which is less.
  if (gig && read.problems.length && config.level === 'negotiate') read = await instructions().readAgain(user, { role: config.role, subject: { id: gig.id }, given: { ...given, level: 'assist' } }, new Date(now));
  if (read.problems.length) return { why: read.problems[0].line };
  const id = idFrom(KIND, row.id, gig ? gig.id : `${period.from.toISODate()}:${row.revision}:${n}`);
  const fields = { ...read.terms, repeat_id: row.id, period: { n: period.n, from: period.from.toUTC().toISO(), to: period.to.toUTC().toISO() }, quiet: repeat.quiet, ...await instructions().foundNow(user, read.terms, new Date(now)), ...await instructions().beforeOf(user, read.terms, null) };
  const at = new Date(now).toISOString();
  const { data, error } = await supabaseAdmin.from('AgentRule').insert({
    id, user_id: row.user_id, kind: dealStore.KIND, revision: 1, summary: clip(read.sentence, 200), config: fields, home_id: read.home?.id || null, enabled: true, ends_at: read.ends.toUTC().toISO(), next_run_at: iso(now + 60 * 1000), created_at: at, updated_at: at,
  }).select(dealStore.FIELDS).single();
  if (error?.code === '23505') return { why: null };
  if (error) throw new Error(`Next deal not started: ${error.message}`);
  // Paused, stopped or changed while this was written: whoever did it may have looked before this was there.
  const still = await find(row.user_id, row.id);
  if (!still?.enabled || still.revision !== row.revision) { await dealStore.change(data, { enabled: false, paused_reason: 'review' }); return { why: null }; }
  await standing.recordRun({ ...row, kind: 'deal_repeated' }, { ok: true, name: 'deal_repeated', summary: 'Started the next one', outcome: { deal_id: data.id, about: gig ? gig.title : titleOf(config), role: config.role } });
  return { started: data };
}

/** Ends one by itself, not by its owner's hand: another may take its place in the same period. */
const letGo = (child) => dealStore.change(child, { enabled: false, paused_reason: 'ended', next_run_at: null, config: { ...child.config, let_go: true } });
/** Its owner deleted one of these: that is noted here, so that it is neither started again nor left out of the count. */
async function noteGone(child) {
  for (let i = 0; i < 4; i += 1) {
    const row = await find(child.user_id, child.config.repeat_id);
    if (!row) return;
    const skipped = [...(row.config.skipped || []), { gig_id: child.config.gig_id || null, at: child.created_at }].slice(-100);
    const { data, error } = await supabaseAdmin.from('AgentRule').update({ config: { ...row.config, skipped }, updated_at: new Date().toISOString() }).eq('id', row.id).eq('updated_at', row.updated_at).select('id');
    if (error) throw new Error(`Repeating deal note failed: ${error.message}`);
    if (data?.length) return;
  }
  throw new Error('Repeating deal kept changing');
}

/** One it had started, with the terms that were just read; one whose period or task is over by them ends. One its owner paused by hand stays paused. */
async function renew(row, user, child, now) {
  const { repeat, card_id: _card, review_why: _why, state: _state, ...template } = row.config;
  const gigId = child.config.gig_id || null;
  const { cents } = await usedIn(row, Date.parse(child.config.period.from), Date.parse(child.config.period.to));
  const limit = repeat.cap_cents ? Math.min(template.limit_cents ?? repeat.cap_cents, Math.max(0, repeat.cap_cents - cents)) : template.limit_cents;
  const read = await instructions().readAgain(user, { role: template.role, subject: gigId ? { id: gigId } : null, given: { ...template, ...(template.role === 'helper' ? {} : { limit_cents: limit || null }), ...(gigId ? {} : { until: iso(Math.min(Date.parse(child.config.period.to), Date.parse(repeat.until))) }) } }, new Date(now));
  if (read.problems.length || (repeat.cap_cents && limit < LEAST_CENTS)) { await letGo(child); return; }
  await dealStore.change(child, { config: { ...read.terms, repeat_id: row.id, period: child.config.period, quiet: repeat.quiet, found: child.config.found, ...(child.config.agreed ? { agreed: true } : {}), ...(child.config.agreed_in ? { agreed_in: child.config.agreed_in } : {}), ...(child.config.before ? { before: child.config.before } : {}) }, ...(child.enabled || child.paused_reason === 'review' ? { enabled: true, paused_reason: null, next_run_at: iso(now + 60 * 1000) } : {}), ends_at: read.ends.toUTC().toISO() });
}

/** The poster's own new tasks of these kinds that have no instruction yet, oldest first: those posted since it was turned on, and since its first day. */
async function newTasks(row) {
  const { config } = row;
  const { data, error } = await supabaseAdmin.from('Gig').select('id, title, category, created_at').eq('user_id', row.user_id).eq('status', 'open').gte('created_at', iso(Math.max(Date.parse(config.since || row.created_at), Date.parse(config.repeat.starts)))).order('created_at', { ascending: true }).limit(100);
  if (error) throw new Error(`New tasks read failed: ${error.message}`);
  const out = [];
  const gone = new Set((config.skipped || []).map((one) => one.gig_id));
  for (const gig of (data || []).filter((one) => !gone.has(one.id) && config.repeat.categories.includes(canonicalGigCategory(one.category) || one.category))) {
    // One that has or had an instruction, also one its owner stopped, is theirs.
    if (!(await dealStore.forGig(row.user_id, gig.id))) out.push(gig);
  }
  return out;
}
/** Whether a task's own time lies in the hours this is for. One without a time is only for a rule without hours. */
async function inHours(gigId, hours) {
  if (!hours) return true;
  const gig = await require('../compare').readGig(gigId);
  const { from } = words.taskTimes(gig, require('../places').gigZone(gig));
  return Boolean(from) && hours.some((window) => window.days.includes(from.weekday) && from.toFormat('HH:mm') >= window.from && from.toFormat('HH:mm') < window.to);
}

/** Written only while it runs as it was read. */
async function moveOn(row, { nextMs, state = {} }) {
  const { data, error } = await supabaseAdmin.from('AgentRule').update({ next_run_at: iso(nextMs), config: { ...row.config, state: { ...(row.config.state || {}), ...state } }, last_run_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', row.id).eq('enabled', true).eq('revision', row.revision).eq('updated_at', row.updated_at).select('id');
  if (error) throw new Error(`Repeating deal move failed: ${error.message}`);
  return Boolean(data?.length);
}

/** Whether its owner stopped or deleted the one of this span by hand: the next one comes with the next. `inside`: whether a moment lies in it. Pure. */
const stoppedIn = (config, children, inside) => config.role !== 'poster' && ((config.skipped || []).some((one) => inside(one.at))
  || children.some((one) => inside(one.created_at) && one.paused_reason === 'ended' && !one.config.let_go && Date.parse(one.updated_at) < Date.parse(one.ends_at)));

/** Looks at one: over, full for this period, quiet, or time for the next. `state.why` is what its row says. */
async function tick(row, now, { user, reviewed = false } = {}) {
  const { config } = row;
  const { repeat, role } = config;
  const ends = Date.parse(repeat.until);
  if (now >= ends) return over(row, 'ended');
  if (now < Date.parse(repeat.starts)) { await moveOn(row, { nextMs: Date.parse(repeat.starts), state: { why: 'waits' } }); return undefined; }
  const period = periodAt(repeat, now);
  const [from, to] = [period.from.toMillis(), period.to.toMillis()];
  const next = Math.min(to, ends);
  const inside = (at) => Date.parse(at) >= from && Date.parse(at) < to;
  const all = await childrenOf(row.id);
  const [used, ever] = await Promise.all([usedIn(row, from, to), repeat.most ? usedIn(row, Date.parse(repeat.counted_from), ends) : { count: 0, ids: [] }]);
  const live = all.filter((one) => !dealStore.isOver(one));
  const here = all.filter((one) => inside(one.created_at));
  const gone = (config.skipped || []).filter((one) => inside(one.at));
  const state = { period: period.from.toISODate(), stuck: null };
  const go = async (why, nextMs, more = {}) => { await moveOn(row, { nextMs, state: { ...state, why, ...more } }); return undefined; };
  // A task counts from the moment Pantopus was put on it, or was hired for by hand; what was bought or booked, once its owner agreed.
  const tasks = (started, skipped, hired) => new Set([...started.map((one) => one.config.gig_id), ...skipped.map((one) => one.gig_id), ...hired]).size;
  const since = (at) => Date.parse(at) >= Date.parse(repeat.counted_from);
  const taken = role === 'poster' ? tasks(here, gone, used.ids) : used.count;
  const total = role === 'poster' ? tasks(all.filter((one) => since(one.created_at)), (config.skipped || []).filter((one) => since(one.at)), ever.ids) : ever.count;
  if (repeat.most && total >= repeat.most && !(role === 'poster' && live.length)) return over(row, 'fulfilled', live);
  let left = repeat.cap_cents ? repeat.cap_cents - used.cents : null;
  if (left !== null) {
    // What runs may spend what is left of the cap and no more, all of it together, also after its owner bought or hired by hand.
    for (const one of [...live].reverse().filter((item) => !used.ids.includes(item.config.gig_id) && !item.config.agreed)) {
      const allowed = Math.min(one.config.limit_cents ?? left, left);
      // As it is after this: whoever changes it next names the revision it has then.
      if (allowed < LEAST_CENTS) Object.assign(one, await letGo(one));
      else if (allowed !== one.config.limit_cents) Object.assign(one, await dealStore.change(one, { config: { ...one.config, limit_cents: allowed } }));
      if (role === 'poster' && allowed >= LEAST_CENTS) left -= allowed;
    }
    if (left < LEAST_CENTS) return go('cap', Math.min(now + LOOK_MS, next));
  }
  if (taken >= repeat.most_each || (repeat.most && total >= repeat.most)) {
    // Enough for now. A search that still ran stops looking; what was agreed goes on where it is. Looked at again meanwhile: one that falls
    // through makes room in the same period.
    if (role !== 'poster') for (const one of live.filter((item) => !item.config.agreed && !dealStore.isOver(item))) await letGo(one);
    return go('full', Math.min(now + LOOK_MS, next));
  }
  // Turned on by hand in quiet hours, the first one starts at once: its owner is there.
  const quiet = reviewed ? null : quietUntil(repeat.quiet, repeat.zone, now);
  if (quiet) return go(live.length ? 'on' : 'quiet', Math.min(quiet, next));
  const within = (cents) => (left === null ? cents ?? null : Math.min(cents ?? left, left));
  let stuck = null;
  if (role === 'poster') {
    let room = Math.min(TASKS_A_RUN, repeat.most_each - taken, repeat.most ? repeat.most - total : Infinity);
    for (const gig of await newTasks(row)) {
      if (room <= 0 || (left !== null && left < LEAST_CENTS)) break;
      if (!(await inHours(gig.id, repeat.windows))) continue;
      const limitCents = within(config.limit_cents);
      const done = await startOne(row, user, { period, n: 0, gig, limitCents }, now);
      if (!done.started) continue;
      room -= 1;
      if (left !== null) left -= limitCents;
    }
  } else if (stoppedIn(config, all, inside)) {
    return go('stopped', next);
  } else if (!live.length) {
    const own = (await dealStore.mine(row.user_id)).find((one) => !dealStore.isOver(one) && !one.config.repeat_id && one.config.role === role && titleOf({ ...one.config, repeat }) === titleOf(config));
    if (own) stuck = 'You have the same search running yourself.';
    else stuck = (await startOne(row, user, { period, n: here.length, limitCents: role === 'buyer' ? within(config.limit_cents) : undefined }, now)).why;
  }
  await go(stuck ? 'stuck' : 'on', Math.min(now + LOOK_MS, next), { stuck });
  return 'looked';
}

async function over(row, reason, live = null) {
  for (const one of (live || await childrenOf(row.id)).filter((item) => !dealStore.isOver(item))) await dealStore.finish(one, reason);
  return await dealStore.finish(row, reason) ? 'finished' : undefined;
}

// ─── Stopping ──────────────────────────────────────────────────────────────

/** Off, by its owner's hand: with what it started, which nobody could find otherwise. */
async function pause(row) {
  const saved = await dealStore.change(row, { enabled: false, paused_reason: null });
  if (!saved) return null;
  for (const one of (await childrenOf(row.id)).filter((item) => item.enabled && !dealStore.isOver(item))) await dealStore.change(one, { enabled: false, paused_reason: 'review' });
  return saved;
}
async function end(row) {
  if (!dealStore.isOver(row) && !(await over(row, 'ended'))) throw new DealError(409, 'DEAL_CHANGED', 'This changed on another device. Look at it again.');
  return find(row.user_id, row.id);
}
/** Gone, with what it started and did. Purchases, bookings and payments stay. */
async function remove(row) {
  const { error } = await supabaseAdmin.from('AgentRule').delete().eq('user_id', row.user_id).eq('kind', dealStore.KIND).eq('config->>repeat_id', row.id);
  if (error) throw new Error(`Repeating deal delete failed: ${error.message}`);
  const { error: ownError } = await supabaseAdmin.from('AgentRule').delete().eq('id', row.id).eq('user_id', row.user_id).eq('kind', KIND);
  if (ownError) throw new Error(`Repeating deal delete failed: ${ownError.message}`);
}

// ─── The job ───────────────────────────────────────────────────────────────

/** With the searches, every 10 minutes (services/deals/job.js). A switch that can't be read stops nothing for good. `only`: one person's, to try it by hand. */
async function runRepeats({ now = Date.now(), only = null } = {}) {
  const { data, error } = await pauses.dueRows('user_id', (select) => {
    const due = supabaseAdmin.from('AgentRule').select(select(dealStore.FIELDS)).eq('kind', KIND).eq('enabled', true).lte('next_run_at', iso(now)).order('next_run_at', { ascending: true }).limit(BATCH);
    return only ? due.eq('user_id', only) : due;
  });
  if (error) throw new Error(`Due repeating deals read failed: ${error.message}`);
  const done = { looked: 0, finished: 0, suspended: 0 };
  for (const row of data || []) {
    try {
      const { data: claimed } = await supabaseAdmin.from('AgentRule').update({ next_run_at: iso(now + LEASE_MS) }).eq('id', row.id).eq('enabled', true).eq('revision', row.revision).eq('next_run_at', row.next_run_at).select('id');
      if (!claimed?.length) continue;
      const { data: user, error: userError } = await supabaseAdmin.from('User').select('id, role').eq('id', row.user_id).maybeSingle();
      if (userError || !user) throw new Error('Owner read failed');
      const on = await learningOnOrThrow(user) && await (row.config.role === 'buyer' ? itemDealsOnOrThrow : dealsOnOrThrow)(user);
      if (!on || await pauses.isPaused(user.id)) { await dealStore.change(row, { enabled: false, paused_reason: 'review' }); done.suspended += 1; continue; }
      if (await tick(row, now, { user }) === 'finished') done.finished += 1; else done.looked += 1;
    } catch (err) {
      logger.warn('repeats.run_failed', { ruleId: row.id, error: err.message });
    }
  }
  if (data?.length) logger.info('repeats.run', done);
  return done;
}

module.exports = { KIND, ROLES, LEVELS, PERMISSIONS, schema, sheet, find, mine, roomFor, save, noteGone, childrenOf, usedIn, stoppedIn, titleOf, rowsOf, pause, end, remove, runRepeats, learningOn, count, things };
