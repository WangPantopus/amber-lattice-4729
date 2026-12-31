'use strict';

/**
 * A crew's plan for a season (docs/product/crew-day/credits-and-ways-to-pay.md): its paid months, a pause, credits for homes with a cap, a statement for each
 * month and what it was worth.
 *
 *  - There is one plan for a location, and this is not a second one. Who bills it hands over a `source` (below) and tells of each paid month
 *    with `recordCycle`. Without a source nobody has a plan and nothing can be paused, and the page says so.
 *  - Nothing here sells access, a lead or a place in a list. Everything a crew needs to run Crew Days stays free, with a plan and without.
 *  - Credits come from the price of a month that was paid, never by themselves: the crew gives them to homes of a Crew Day in that month. What
 *    nobody used ends with the month. The sums are a setting (CREW_DAY_SEASON_CREDIT); while it is empty no credit is given.
 *  - A pause bills nothing and starts nothing again by itself: whoever starts it again sees the next bill first. Statements and files stay
 *    readable during a pause and after the end.
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const clock = require('./clock');
const funds = require('./funds');
const rules = require('./rules');
const seasonStatement = require('./seasonStatement');
const store = require('./store');
const switches = require('./switches');

const { CrewDayError } = rules;
const m = rules.formatMoney;
const ZONE = seasonStatement.ZONE;
const TIERS = { growth: 'Growth', pro: 'Pro' };
const YEAR = 365;
const KEEP_DAYS = 400;
const refuse = (status, code, text, extra) => new CrewDayError(status, code, text, extra);
const bad = (text, field) => refuse(422, 'VALIDATION', text, { field });

/**
 * `source` is set by whoever bills the plan:
 *   of(businessId) → [{ location_id, label, status: active | paused | ending | ended, tier, price_cents, next_bill_at, paid_through }]
 *   pause(locationId, { userId }) and resume(locationId, { userId, price_cents }): both safe to repeat
 */
const RULES = { source: null };
const on = () => switches.on('season_plan');
const mustBeOn = () => { if (!on()) throw refuse(404, 'NOT_FOUND', 'This isn\'t available.'); };

/** CREW_DAY_SEASON_CREDIT=1000:2000: cents for one home, and cents for one paid month at most. Empty or unreadable: no credits. */
function settings(env = process.env) {
  const [, each, cap] = /^(\d{1,6}):(\d{1,7})$/.exec(String(env.CREW_DAY_SEASON_CREDIT || '').trim()) || [];
  const [home, most] = [Number(each), Number(cap)];
  return home > 0 && most >= home ? { home_cents: home, cap_cents: most } : null;
}

const dateOf = (iso) => DateTime.fromISO(iso, { zone: ZONE }).toISODate();
const long = (iso) => rules.formatDay(dateOf(iso), { long: true });
const cycleView = (c, now = Date.now()) => ({ id: c.id, location_id: c.location_id, label: `${long(c.starts_at)} to ${rules.formatDay(DateTime.fromISO(c.ends_at, { zone: ZONE }).minus({ milliseconds: 1 }).toISODate(), { long: true })}`, tier: c.tier, tier_text: TIERS[c.tier],
  starts_on: dateOf(c.starts_at), ends_on: DateTime.fromISO(c.ends_at, { zone: ZONE }).minus({ milliseconds: 1 }).toISODate(), price_cents: c.price_cents, refunded_cents: c.refunded_cents, over: Date.parse(c.ends_at) <= now });
const cyclesOf = (businessId) => clock.everyRow(() => supabaseAdmin.from('CrewDaySeasonCycle').select('*').eq('business_user_id', businessId), 'season_cycles').then((rows) => rows.sort((a, b) => Date.parse(b.starts_at) - Date.parse(a.starts_at)));

// ── From whoever bills ─────────────────────────────────────────

/** A paid month, as its bill says it. Safe to repeat; a newer version tells of an earlier end or of money that went back. */
async function recordCycle(cycle) {
  mustBeOn();
  // The same month told twice at one moment can look like a second plan, or the two wait for each other and the database ends one. Nothing is written then, and by the next
  // try the other one stands: it is known, and only another plan is still refused.
  const put = (left) => funds.call('crew_day_season_cycle_put', { p: cycle }).catch((err) => { if (left > 0 && ['PLAN_TWICE', 'UNAVAILABLE'].includes(err.code)) return put(left - 1); throw err; });
  const row = await put(2);
  if (row.refunded_cents > 0) await stopFund(row, 'The plan\'s money went back.');
  return row;
}
async function fundOf(cycleId) { return funds.read(supabaseAdmin.from('CrewDayFund').select('*').eq('cycle_id', cycleId).maybeSingle(), 'season_fund'); }
/** Nothing new from this month's credits. What a home was promised stays. */
async function stopFund(cycle, reason) {
  const fund = await fundOf(cycle.id);
  if (fund?.state === 'funded') await funds.set(fund.id, 'stopped', reason);
}

// ── Credits for a day ──────────────────────────────────────────

/** The month's fund, made when the crew first gives a credit: never more than the month's price that is really paid. */
async function openFund(cycle, terms, actor) {
  const cap = Math.min(terms.cap_cents, cycle.price_cents - cycle.refunded_cents);
  if (cap < terms.home_cents) throw refuse(409, 'FUND_EMPTY', 'This month\'s plan doesn\'t have enough for a credit.');
  let fund = await fundOf(cycle.id);
  if (!fund) {
    const { data, error } = await supabaseAdmin.from('CrewDayFund').insert({ kind: 'season', business_user_id: cycle.business_user_id, cycle_id: cycle.id, payer_name: 'Pantopus', terms, home_cents: terms.home_cents, places: Math.min(500, Math.floor(cap / terms.home_cents)), created_by: actor }).select('*').maybeSingle();
    if (error && error.code !== '23505') throw store.unavailable('season_fund', error);
    fund = data || await fundOf(cycle.id);
  }
  return fund.state === 'draft' ? funds.move(fund.id, 'funded', fund.places * fund.home_cents, `cycle:${cycle.id}`, { actor }) : fund;
}

/** PUT /business/:id/season-plan/days/:dayId { homes }: how many homes of this day get a credit. The number to have, not one to add. */
async function setDay(businessId, dayId, userId, body = {}) {
  mustBeOn();
  await mustSee(businessId, userId);
  const day = await store.getDay(dayId, { kind: 'offer' });
  if (!day || String(day.business_user_id) !== String(businessId)) throw refuse(404, 'NOT_FOUND', 'We couldn\'t find that Crew Day.');
  await require('./days').requireCrew(day, userId, 'profile.edit');
  const { homes } = body;
  if (!Number.isInteger(homes) || homes < 0 || homes > 100) throw bad('Enter a number of homes, from 0 to 100.', 'homes');
  const at = DateTime.fromISO(`${day.service_date}T12:00`, { zone: day.timezone || ZONE }).toMillis();
  const cycle = (await cyclesOf(businessId)).find((c) => Date.parse(c.starts_at) <= at && at < Date.parse(c.ends_at) && (!body.location_id || c.location_id === body.location_id));
  if (homes === 0) {
    // None: in the plan of the one location that was named, or in all of them.
    const given = await funds.read(supabaseAdmin.from('CrewDayCredit').select('fund_id, fund:fund_id!inner(kind, cycle:cycle_id!inner(location_id))').eq('crew_day_id', day.id).eq('state', 'open').eq('fund.kind', 'season').limit(1000), 'season_given');
    for (const id of new Set(given.filter((one) => !body.location_id || one.fund.cycle.location_id === body.location_id).map((one) => one.fund_id))) await funds.places(id, day.id, 0, userId); // eslint-disable-line no-await-in-loop -- one or two
    return page(businessId, userId);
  }
  if (!['draft', 'awaiting_crew', 'pending_review', 'open'].includes(day.status)) throw refuse(409, 'DAY_CLOSED', 'This Crew Day takes no new homes, so a credit would reach nobody.');
  const terms = settings();
  if (!terms) throw refuse(409, 'CREDITS_NOT_READY', 'Credits can\'t be given yet.');
  if (!funds.mayPromise()) throw refuse(409, 'CREDITS_NOT_READY', 'Credits can\'t be given yet.');
  if (!cycle || cycle.refunded_cents > 0) throw refuse(409, 'NO_PAID_MONTH', 'This Crew Day isn\'t in a paid month of your plan.');
  const fund = await openFund(cycle, terms, userId);
  await funds.places(fund.id, day.id, homes, userId);
  return page(businessId, userId);
}

// ── What a crew reads ──────────────────────────────────────────

const mustSee = (businessId, userId) => require('./statement').mustSeeMoney(businessId, userId);
const NEVER_SOLD = 'Homes, requests and your place in a list can\'t be bought, with a plan or without one. Running Crew Days, your statements and your files need no plan.';

function planView(one) {
  const bill = one.next_bill_at ? `${m(one.price_cents)} on ${long(one.next_bill_at)}` : null;
  const text = { active: bill ? `Your next bill is ${bill}.` : 'Your plan is running.', paused: 'Paused. Nothing is billed, and it doesn\'t start again by itself.', ending: `Paid until ${one.paid_through ? long(one.paid_through) : 'the end of this month'}. Nothing is billed after that.`, ended: 'Ended. Nothing is billed.' }[one.status];
  return { location_id: one.location_id, label: one.label || null, status: one.status, tier: one.tier, tier_text: TIERS[one.tier] || null, price_cents: one.price_cents, next_bill_at: one.next_bill_at || null, paid_through: one.paid_through || null, text,
    pause_text: one.status === 'active' ? `Nothing more is billed${one.paid_through ? `. What you paid for lasts until ${long(one.paid_through)}` : ''}. Credits homes were promised stay.` : null,
    resume_text: ['paused', 'ending', 'ended'].includes(one.status) && one.price_cents ? `${m(one.price_cents)} a month, billed when you start it again.` : null };
}
async function plansOf(businessId) { return RULES.source ? (await RULES.source.of(businessId)) || [] : []; }

async function creditView(businessId, cycles, now) {
  const terms = settings();
  const current = cycles.filter((c) => Date.parse(c.starts_at) <= now && now < Date.parse(c.ends_at));
  const ready = Boolean(terms) && funds.mayPromise();
  const none = !ready ? 'Credits can\'t be given yet.' : current.length ? null : 'Credits come with a paid month of the plan.';
  const list = await Promise.all(current.map(async (cycle) => {
    const fund = await fundOf(cycle.id);
    const cap = fund ? fund.home_cents * fund.places : terms ? Math.floor(Math.min(terms.cap_cents, cycle.price_cents - cycle.refunded_cents) / terms.home_cents) * terms.home_cents : 0;
    const each = fund?.home_cents || terms?.home_cents || 0;
    const rows = fund ? await funds.read(supabaseAdmin.from('CrewDayCredit').select('crew_day_id, state, day:crew_day_id(title, service_date)').eq('fund_id', fund.id).neq('state', 'released'), 'season_credit_days') : [];
    const days = new Map();
    for (const row of rows) { const one = days.get(row.crew_day_id) || { crew_day_id: row.crew_day_id, title: row.day?.title || null, date_text: row.day ? rules.formatDay(row.day.service_date) : null, homes: 0, taken: 0, used: 0 }; one.homes += 1; if (row.state !== 'open') one.taken += 1; if (row.state === 'used') one.used += 1; days.set(row.crew_day_id, one); }
    const left = each && fund?.state !== 'stopped' && cycle.refunded_cents === 0 ? Math.max(0, Math.floor(cap / each) - rows.length) : 0;
    return { cycle_id: cycle.id, location_id: cycle.location_id, home_cents: each, cap_cents: cap, homes_left: left, ends_on: cycleView(cycle).ends_on, days: [...days.values()],
      text: each ? `${m(each)} back for a home, ${m(cap)} for this month. ${left ? `${left} ${left === 1 ? 'home' : 'homes'} left` : 'None left'}. What isn't used by ${cycleView(cycle).label.split(' to ')[1]} ends then.` : null };
  }));
  return { available: ready && list.some((one) => one.homes_left > 0), text: none || 'You choose the Crew Day and how many homes. A home pays your full price, and the credit goes back to its card after the paid visit. Your share stays as it is.', cycles: ready ? list : [] };
}

/** What the crew's days brought in the last year, beside the plan. */
async function worthOf(businessId, cycles, now) {
  const results = require('./results');
  const today = DateTime.fromMillis(now, { zone: ZONE });
  const from = today.minus({ days: YEAR }).toISODate();
  const { days, planned } = await results.between(businessId, from, today.toISODate());
  return require('./seasonCompare').compare({ results: days, cycles: cycles.map((c) => cycleView(c, now)).filter((c) => c.ends_on >= from), from, to: today.toISODate(), planned });
}

/** GET /business/:id/season-plan */
async function page(businessId, userId, now = Date.now()) {
  mustBeOn();
  await mustSee(businessId, userId);
  const [plans, cycles, may] = await Promise.all([plansOf(businessId), cyclesOf(businessId), require('./days').crewAccess(businessId, userId, 'profile.edit')]);
  const views = plans.map(planView);
  return {
    plans: views.map((one) => ({ ...one, can: { pause: may.hasAccess && one.status === 'active', resume: may.hasAccess && Boolean(one.resume_text) } })),
    text: views.length ? null : RULES.source ? 'You have no plan. Crew Days work without one.' : 'Plans can\'t be bought yet. Crew Days work without one.', never_sold: NEVER_SOLD,
    cycles: cycles.map((c) => cycleView(c, now)), cycles_text: cycles.length ? 'Each paid month has a statement and a file for your accounting. They stay here when you pause.' : null,
    credits: { ...await creditView(businessId, cycles, now), can_edit: may.hasAccess }, compare: await worthOf(businessId, cycles, now),
  };
}

/** POST /business/:id/season-plan/pause { location_id } and …/resume { location_id, price_cents }. */
async function act(businessId, userId, what, body = {}) {
  mustBeOn();
  await mustSee(businessId, userId);
  if (!(await require('./days').crewAccess(businessId, userId, 'profile.edit')).hasAccess) throw refuse(403, 'NOT_ALLOWED', 'Only the business\'s owners and editors can change the plan.');
  const plan = (await plansOf(businessId)).find((one) => String(one.location_id) === String(body.location_id));
  if (!plan) throw RULES.source ? refuse(404, 'NOT_FOUND', 'We couldn\'t find a plan for this location.') : refuse(409, 'PLAN_NOT_READY', 'Plans can\'t be bought yet, so there is nothing to change.');
  if (what === 'pause') { if (plan.status === 'active') await RULES.source.pause(plan.location_id, { userId }); return page(businessId, userId); }
  if (plan.status === 'active') return page(businessId, userId);
  if (body.price_cents !== plan.price_cents) throw refuse(409, 'PRICE_CHANGED', `The plan is ${m(plan.price_cents)} a month now. Check it and start it again.`, { price_cents: plan.price_cents });
  await RULES.source.resume(plan.location_id, { userId, price_cents: plan.price_cents });
  return page(businessId, userId);
}

/** GET /business/:id/season-plan/cycles/:cycleId, and the same as a file. */
async function statement(businessId, cycleId, userId) {
  mustBeOn();
  await mustSee(businessId, userId);
  const cycle = /^[0-9a-f-]{36}$/i.test(String(cycleId)) ? await funds.read(supabaseAdmin.from('CrewDaySeasonCycle').select('*').eq('id', cycleId).eq('business_user_id', businessId).maybeSingle(), 'season_cycle') : null;
  if (!cycle) throw refuse(404, 'NOT_FOUND', 'We couldn\'t find that month.');
  const others = await funds.read(supabaseAdmin.from('CrewDaySeasonCycle').select('id').eq('business_user_id', businessId).neq('location_id', cycle.location_id).lt('starts_at', cycle.ends_at).gt('ends_at', cycle.starts_at).limit(1), 'season_cycle_others');
  return { ...await seasonStatement.of(cycle), days_text: `Every Crew Day of your business in this time${others.length ? '. You have a plan for more than one location, so the same days stand in each of their statements' : ''}.` };
}

// ── The clock ──────────────────────────────────────────────────

/** Ends the credits of months that are over or whose money went back: what no home has is free, and goes back to Pantopus. */
async function run(now = Date.now()) {
  const result = { season_funds_ended: 0 };
  if (!on()) return result;
  const rows = await clock.everyRow(() => supabaseAdmin.from('CrewDayFund').select('*, cycle:cycle_id!inner(ends_at, refunded_cents)').eq('kind', 'season').gt('created_at', new Date(now - KEEP_DAYS * 86400000).toISOString()), 'season_funds');
  for (const fund of rows.filter((one) => Date.parse(one.cycle.ends_at) <= now || one.cycle.refunded_cents > 0)) {
    try {
      /* eslint-disable no-await-in-loop -- one a month for each crew */
      if (fund.state === 'draft' || fund.state === 'funded') await funds.set(fund.id, fund.state === 'draft' ? 'closed' : 'stopped', 'The month is over.');
      let ended = fund;
      if (fund.state !== 'closed') { ended = await funds.set(fund.id, 'closed', 'The month is over.'); result.season_funds_ended += 1; }
      const left = funds.freeOf(ended);
      if (left > 0) await funds.move(fund.id, 'returned', left, `rest:${ended.returned_cents}`);
      /* eslint-enable no-await-in-loop */
    } catch (err) {
      // A home still has a promise from it: the next run looks again.
      if (err.code !== 'FUND_PROMISED') logger.warn('crewDay.season_fund_next_run', { fundId: fund.id, error: err.message });
    }
  }
  return result;
}

module.exports = { RULES, on, settings, recordCycle, page, act, setDay, statement, run };
