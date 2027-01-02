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

const { createHash } = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isUuid } = require('../../utils/pagingValues');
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
 * The billing owner supplies an approved r181 snapshot with the entire provider
 * history, including transfers away, and the locations this actor may manage.
 * changeIfCurrent must atomically match the actor and exact terms, deduplicate
 * operationId and expose that id on the new provider version. No connector here.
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

// The notice identifies a bill. Only the billing owner's verified read can
// establish the amount paid, the provider version or a subsequent refund.
const timeKeys = ['starts_at', 'ends_at', 'paid_at', 'refunded_at'];
const billKeys = ['source', 'ref', 'business_user_id', 'location_id', 'tier', 'price_cents', 'version', 'refunded_cents'];
const sameBill = (a, b) => billKeys.every(key => a[key] === b[key]) && timeKeys.every(key =>
  a[key] == null && b[key] == null ? true : Date.parse(a[key]) === Date.parse(b[key]));

function verifiedCycle(notice, receipt, now = Date.now()) {
  const bill = receipt?.cycle;
  if (receipt?.verified !== true || receipt.revision !== revision || receipt.currency !== 'usd' || !bill ||
      !sameBill({ ...notice, refunded_cents: notice.refunded_cents ?? 0 }, bill) ||
      !/^[a-z_]{2,30}$/.test(bill.source) || typeof bill.ref !== 'string' || !bill.ref.trim() || bill.ref.length > 200 ||
      !Number.isSafeInteger(bill.version) || bill.version < 0 || !Object.hasOwn(TIERS, bill.tier) ||
      !Number.isSafeInteger(bill.price_cents) || bill.price_cents <= 0 || !Number.isSafeInteger(bill.refunded_cents) ||
      bill.refunded_cents < 0 || bill.refunded_cents > bill.price_cents || (bill.refunded_cents === 0) !== (bill.refunded_at == null) ||
      !timeKeys.every(key => (key === 'refunded_at' && bill[key] == null) ||
        (typeof bill[key] === 'string' && /(?:Z|[+-]\d{2}:?\d{2})$/.test(bill[key]) && Number.isFinite(Date.parse(bill[key])))) ||
      Date.parse(bill.paid_at) > now || receipt.paidThrough !== Date.parse(bill.ends_at) || Date.parse(bill.starts_at) >= receipt.paidThrough ||
      (bill.refunded_at && (Date.parse(bill.refunded_at) < Date.parse(bill.paid_at) || Date.parse(bill.refunded_at) > now))) throw stale();
  return Object.fromEntries([...billKeys, ...timeKeys].map(key => [key, bill[key] ?? null]));
}

async function readBill(notice) {
  if (typeof RULES.source?.bill !== 'function') throw notReady();
  let receipt;
  try {
    receipt = await RULES.source.bill({ source: notice.source, ref: notice.ref });
  } catch {
    throw notReady();
  }
  return verifiedCycle(notice, receipt);
}

/** A paid month, as its bill says it. Safe to repeat; a newer version tells of an earlier end or of money that went back. */
async function recordCycle(notice) {
  mustBeOn();
  const cycle = await readBill(notice);
  const existing = await funds.read(supabaseAdmin.from('CrewDaySeasonCycle').select('*').eq('source', cycle.source).eq('ref', cycle.ref).maybeSingle(), 'season_existing');
  if (existing) {
    if (Date.parse(existing.paid_at) !== Date.parse(cycle.paid_at) || existing.version > cycle.version ||
        (existing.version === cycle.version && !sameBill(existing, cycle))) throw stale();
  } else {
    const location = await funds.read(supabaseAdmin.from('BusinessLocation').select('id').eq('id', cycle.location_id)
      .eq('business_user_id', cycle.business_user_id).eq('is_active', true).maybeSingle(), 'season_location');
    if (!location) throw stale();
  }
  // The same month told twice at one moment can look like a second plan, or the two wait for each other and the database ends one. Nothing is written then, and by the next
  // try the other one stands: it is known, and only another plan is still refused.
  const put = (left) => funds.call('crew_day_season_cycle_put', { p: cycle }).catch((err) => { if (left > 0 && ['PLAN_TWICE', 'UNAVAILABLE'].includes(err.code)) return put(left - 1); throw err; });
  const row = await put(2);
  if (!row || !sameBill(row, cycle)) throw stale();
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

// The billing owner must hold its exact plan, payer authority and day binding
// until post finishes. The database checks the local facts under its own locks.
// No retry on an uncertain result and no fallback to separate fund writes.
const hasSpend = source => typeof source?.spendIfCurrent === 'function' && typeof source.bill === 'function';
async function postCredits(source, plan, day, cycle, fund, body) {
  const { homes } = body;
  const { expected, plan_revision: revisionId } = plan;
  const { businessId, actor } = expected;
  let open = true;
  let used = false;
  let posted;
  const post = async receipt => {
    if (!open || used || receipt?.actorId !== actor || receipt.dayId !== day.id || receipt.planRevision !== revisionId) throw stale();
    used = true;
    const bill = verifiedCycle(cycle, receipt);
    if (!await canBill(businessId, actor) || !open || source !== RULES.source || !on() ||
        Date.now() >= expected.paidThrough || (homes > 0 && !funds.mayPromise())) throw stale();
    const terms = settings();
    requireCreditReview(day, plan, cycle, terms, fund, body);
    posted = await funds.call('crew_day_season_places', {
      p_actor: actor, p_business: businessId, p_day: day.id, p_day_updated_at: day.updated_at,
      p_cycle: cycle.id, p_bill: bill, p_terms: !fund && homes === 0 ? null : terms, p_places: homes,
    });
    return posted;
  };
  try {
    const result = await source.spendIfCurrent(Object.freeze(expected), revisionId, day.id, post);
    if (!Number.isInteger(posted) || posted < 0 || posted > 500 || result !== posted) throw notReady();
  } catch (err) {
    if (err instanceof CrewDayError) throw err;
    throw notReady();
  } finally {
    open = false;
  }
}

const openForCredits = day => ['draft', 'awaiting_crew', 'pending_review', 'open'].includes(day.status);

// Mirror crew_day_season_places before the first deposit and after it.
// An old fund still belongs on the statement when it cannot give more.
function allocation(cycle, terms, fund) {
  if (!terms || cycle.refunded_cents !== 0 || cycle.refunded_at != null) return null;
  const home = terms.home_cents;
  const places = Math.min(500, Math.floor(Math.min(terms.cap_cents, cycle.price_cents) / home));
  if (!Number.isSafeInteger(places) || places < 1) return null;
  const cap = places * home;
  if (fund && (fund.kind !== 'season' || fund.business_user_id !== cycle.business_user_id || fund.cycle_id !== cycle.id ||
      fund.crew_day_id != null || fund.crew_cents !== 0 || fund.home_cents !== home || fund.places !== places ||
      fund.terms?.home_cents !== home || fund.terms.cap_cents !== terms.cap_cents || Object.keys(fund.terms).length !== 2 ||
      !['draft', 'funded'].includes(fund.state) || fund.returned_cents !== 0 ||
      fund.funded_cents !== (fund.state === 'draft' ? 0 : cap))) return null;
  const available = fund ? cap + fund.covered_cents - fund.cost_cents - fund.held_cents - fund.used_cents : cap;
  if (!Number.isSafeInteger(available) || available < 0) return null;
  return { home_cents: home, cap_cents: cap, places, remaining: Math.floor(available / home) };
}

// Neither the first location nor the first paid month is a default. The
// provider must bind this actor and this day to one current, paid bill.
function creditCycle(day, plan, cycles, now) {
  const terms = plan?.expected;
  if (!day || !terms || !plan.plan_revision || plan.status !== 'active' || day.business_user_id !== terms.businessId ||
      !terms.billRef || !Number.isSafeInteger(terms.billVersion) || terms.paidThrough <= now) return null;
  const at = DateTime.fromISO(`${day.service_date}T12:00`, { zone: day.timezone || ZONE }).toMillis();
  const current = cycles.filter(c => c.business_user_id === day.business_user_id && c.location_id === plan.location_id &&
    c.refunded_cents === 0 && Date.parse(c.starts_at) <= now && now < Date.parse(c.ends_at));
  if (current.length !== 1) return null;
  const [cycle] = current;
  return cycle.source === terms.channel && cycle.ref === terms.billRef && cycle.version === terms.billVersion &&
    cycle.price_cents === plan.price_cents && cycle.tier === plan.tier && Date.parse(cycle.ends_at) === terms.paidThrough &&
    Date.parse(cycle.starts_at) <= at && at < terms.paidThrough ? cycle : null;
}

// Keep the exact day timestamp and unrounded settings on the server.
// Two different monthly limits may buy the same number of whole places.
function creditReview(day, plan, cycle, terms, fund) {
  const budget = allocation(cycle, terms, fund);
  if (!budget || !day.updated_at || !openForCredits(day) || !plan.plan_revision) return null;
  const { home_cents, cap_cents } = budget;
  const credit_revision = digest([plan.plan_revision, cycle.id, day.id, day.updated_at, day.service_date, day.timezone,
    day.status, home_cents, cap_cents, terms.cap_cents]);
  return { crew_day_id: day.id, location_id: plan.location_id, cycle_id: cycle.id, home_cents, cap_cents, credit_revision };
}

function requireCreditReview(day, plan, cycle, terms, fund, body) {
  const target = creditReview(day, plan, cycle, terms, fund);
  if (!target || body.credit_revision !== target.credit_revision ||
      body.home_cents !== target.home_cents || body.cap_cents !== target.cap_cents) {
    throw refuse(409, 'PLAN_CHANGED', 'Check the Crew Day and credit amounts again before continuing.');
  }
}

async function creditTarget(businessId, userId, dayId, views, cycles, credits) {
  if (!isUuid(dayId) || !views.some(view => view.can.credits)) return null;
  const day = await store.getDay(dayId, { kind: 'offer' });
  if (!day || day.business_user_id !== businessId || !openForCredits(day)) return null;
  await require('./days').requireCrew(day, userId, 'profile.edit');
  const bound = await plansOf(businessId, userId, day.id);
  if (bound.length !== 1) return null;
  const [plan] = bound;
  if (!views.some(view => view.can.credits && view.location_id === plan.location_id && view.plan_revision === plan.plan_revision)) return null;
  const cycle = creditCycle(day, plan, cycles, Date.now());
  if (!cycle) return null;
  await readBill(cycle);
  const fund = await fundOf(cycle.id);
  const latest = await store.getDay(day.id, { kind: 'offer' });
  if (!latest || latest.updated_at !== day.updated_at || !await canBill(businessId, userId) || Date.now() >= plan.expected.paidThrough) return null;
  const target = creditReview(latest, plan, cycle, settings(), fund);
  const shown = credits.cycles.find(one => one.cycle_id === cycle.id && one.location_id === plan.location_id);
  return target && shown && target.home_cents === shown.home_cents && target.cap_cents === shown.cap_cents ? target : null;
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
  const plan = await forWrite(businessId, userId, body, day.id);
  const cycle = creditCycle(day, plan, await cyclesOf(businessId), Date.now());
  if (!cycle || cycle.id !== body.cycle_id) {
    throw refuse(409, 'NO_PAID_MONTH', 'Check the paid month and the location of this Crew Day.');
  }
  const source = RULES.source;
  if (!hasSpend(source)) throw notReady();
  if (homes > 0 && !openForCredits(day)) throw refuse(409, 'DAY_CLOSED', 'This Crew Day takes no new homes, so a credit would reach nobody.');
  if (homes > 0 && !funds.mayPromise()) throw refuse(409, 'CREDITS_NOT_READY', "Credits can't be given yet.");
  const fund = await fundOf(cycle.id);
  requireCreditReview(day, plan, cycle, settings(), fund, body);
  await readBill(cycle);
  const [latest, cycles] = await Promise.all([store.getDay(day.id, { kind: 'offer' }), cyclesOf(businessId)]);
  if (!latest || !latest.updated_at || latest.updated_at !== day.updated_at || latest.business_user_id !== businessId ||
      (homes > 0 && !openForCredits(latest))) throw stale();
  const current = await forWrite(businessId, userId, body, day.id);
  const paid = creditCycle(latest, current, cycles, Date.now());
  if (source !== RULES.source || !paid || paid.id !== cycle.id || !sameBill(paid, cycle)) throw stale();
  requireCreditReview(latest, current, paid, settings(), fund, body);
  await postCredits(source, current, latest, paid, fund, body);
  return page(businessId, userId);
}

// ── What a crew reads ──────────────────────────────────────────

const mustSee = (businessId, userId) => require('./statement').mustSeeMoney(businessId, userId);
const NEVER_SOLD = 'Homes, requests and your place in a list can\'t be bought, with a plan or without one. Running Crew Days, your statements and your files need no plan.';

function planView(one) {
  const bill = one.next_bill_at ? `${m(one.price_cents)} on ${long(one.next_bill_at)}` : null;
  const next = TIERS[one.next_tier];
  const active = next && one.next_bill_at ? `From ${long(one.next_bill_at)} your plan is ${next}. Until then it stays ${TIERS[one.tier]}. Your next bill comes that day, at the price of ${next}.`
    : bill ? `Your next bill is ${bill}.` : 'Your plan is running.';
  const text = { active, paused: 'Paused. Nothing is billed, and it doesn\'t start again by itself.', ending: `Paid until ${one.paid_through ? long(one.paid_through) : 'the end of this month'}. Nothing is billed after that.`, ended: 'Ended. Nothing is billed.' }[one.status];
  return { location_id: one.location_id, label: one.label || null, status: one.status, tier: one.tier, tier_text: TIERS[one.tier] || null, price_cents: one.price_cents, next_bill_at: one.next_bill_at || null, paid_through: one.paid_through || null, text,
    pause_text: one.status === 'active' ? `Nothing more is billed${one.paid_through ? `. What you paid for lasts until ${long(one.paid_through)}` : ''}. Credits homes were promised stay.` : null,
    resume_text: ['paused', 'ending', 'ended'].includes(one.status) && one.price_cents ? `${m(one.price_cents)} a month, billed when you start it again.` : null };
}
/** A renewal whose payment failed: said on the page, with what to do. It is no plan to pause or start here. */
function failedText(one, named, now) {
  const paid = `What you paid for ${Date.parse(one.paid_through) > now ? 'lasts until' : 'ended on'} ${long(one.paid_through)}.`;
  return `${named && one.label ? `${one.label}: the` : 'The'} payment for your ${TIERS[one.tier]} plan, ${m(one.price_cents)} a month, didn't go through. ${paid} Check the card you pay the plan with, or ask your bank. Crew Days work without a plan.`;
}
const digest = values => createHash('sha256').update(JSON.stringify(values)).digest('hex');
const stale = () => refuse(409, 'PLAN_CHANGED', 'The plan changed. Check the location and price again.');
const notReady = () => refuse(409, 'PLAN_NOT_READY', 'We can’t verify the plan right now. Check again before making changes.');
const revision = 181;

const trusted = (location, actor, snapshot) => snapshot?.approved === true && snapshot.revision === revision && snapshot.businessId === location.business_user_id &&
  snapshot.actorId === actor && Array.isArray(snapshot.terms) && location.is_active;

// Only project server-owned terms. The shared reader resolves moved contracts,
// conflicts, trials and expiration. Keep the exact source line for the write.
function project(location, actor, snapshot, now) {
  if (!trusted(location, actor, snapshot)) return null;
  const { projectLocationPlan } = require('../businessMoney/locationPlan');
  const { terms } = snapshot;
  const view = projectLocationPlan(location, { approved: true, terms, now, billing: true });
  if (view.revision !== revision || view.location_id !== location.id || !['active', 'paused'].includes(view.reason)) return null;
  const matches = terms.filter(t => t.locationId === location.id && t.businessId === location.business_user_id &&
    t.state === view.reason && !terms.some(other => other.channel === t.channel && other.contract === t.contract && other.version > t.version));
  const line = matches[0];
  if (!line || matches.some(t => t.channel !== line.channel || t.contract !== line.contract) ||
      !Object.hasOwn(TIERS, line.tier) || line.currency !== 'usd' || !Number.isSafeInteger(line.priceCents) || line.priceCents <= 0 ||
      !Number.isSafeInteger(line.start) || line.start > now || !Number.isSafeInteger(line.paidThrough) || line.paidThrough <= now ||
      !Number.isFinite(new Date(line.paidThrough).valueOf()) || typeof line.cancelAtPeriodEnd !== 'boolean') return null;
  if (!view.paused && (line.channel !== view.billing_owner || line.tier !== view.tier || line.paidThrough !== Date.parse(view.paid_through))) return null;
  const status = view.paused ? 'paused' : view.cancel_at_period_end ? 'ending' : 'active';
  const authorized = Array.isArray(snapshot.billingLocations) && snapshot.billingLocations.includes(location.id);
  const expected = { revision, actor, businessId: location.business_user_id, locationId: location.id, channel: line.channel,
    contract: line.contract, billRef: line.billRef, billVersion: line.billVersion, version: line.version, state: line.state, status, tier: line.tier, priceCents: line.priceCents, currency: line.currency,
    start: line.start, paidThrough: line.paidThrough, cancelAtPeriodEnd: line.cancelAtPeriodEnd, nextTier: view.next_tier };
  const paid_through = new Date(line.paidThrough).toISOString();
  return { location_id: location.id, label: location.label, status, tier: line.tier, price_cents: line.priceCents, paid_through,
    next_bill_at: status === 'active' && view.next_tier !== 'core' ? paid_through : null, next_tier: status === 'active' && view.next_tier !== line.tier ? view.next_tier : null,
    expected, operationId: line.operationId, plan_revision: authorized ? digest(expected) : null };
}

// Only told (failedText): without what a change needs, so that nothing can be done with it.
function failedRenewal(location, actor, snapshot, now) {
  if (!trusted(location, actor, snapshot)) return null;
  const { terms } = snapshot;
  if (require('../businessMoney/locationPlan').projectLocationPlan(location, { approved: true, terms, now }).reason !== 'past_due') return null;
  const [line] = terms.filter(t => t.locationId === location.id && t.businessId === location.business_user_id && t.state === 'past_due' &&
    !terms.some(other => other.channel === t.channel && other.contract === t.contract && other.version > t.version)).sort((a, b) => b.paidThrough - a.paidThrough);
  if (!line || !Object.hasOwn(TIERS, line.tier) || line.currency !== 'usd' || !Number.isSafeInteger(line.priceCents) || line.priceCents <= 0) return null;
  return { location_id: location.id, label: location.label, status: 'failed', tier: line.tier, price_cents: line.priceCents, paid_through: new Date(line.paidThrough).toISOString() };
}

const plansOf = async (...asked) => (await everyPlanOf(...asked)).filter(one => one.status !== 'failed');
async function everyPlanOf(businessId, userId, dayId = null) {
  const source = RULES.source;
  if (!source) return [];
  try {
    const [snapshot, locations] = await Promise.all([source.of(businessId, { userId, dayId }),
      funds.read(supabaseAdmin.from('BusinessLocation').select('id,business_user_id,is_active,label').eq('business_user_id', businessId).eq('is_active', true), 'season_locations')]);
    if (dayId && snapshot?.dayId !== dayId) return [];
    return locations.filter(location => !dayId || location.id === snapshot.dayLocationId).map(location => project(location, userId, snapshot, Date.now()) || failedRenewal(location, userId, snapshot, Date.now())).filter(Boolean);
  } catch {
    throw notReady();
  }
}

async function canBill(businessId, userId) {
  const access = await Promise.all(['profile.edit', 'finance.manage'].map(key => require('./days').crewAccess(businessId, userId, key)));
  return access.every(one => one.hasAccess);
}

async function forWrite(businessId, userId, body, dayId = null) {
  const plan = (await plansOf(businessId, userId, dayId)).find(one => one.location_id === body.location_id);
  if (!plan) throw RULES.source ? stale() : notReady();
  if (!plan.plan_revision || !await canBill(businessId, userId)) throw refuse(403, 'NOT_ALLOWED', 'Only someone who manages billing here can change the plan.');
  if (body.price_cents !== plan.price_cents) throw refuse(409, 'PRICE_CHANGED', 'Check the new monthly price before continuing.');
  if (body.plan_revision !== plan.plan_revision || Date.now() >= plan.expected.paidThrough) throw stale();
  return plan;
}

async function creditView(businessId, cycles, now) {
  const terms = settings();
  const current = cycles.filter((c) => Date.parse(c.starts_at) <= now && now < Date.parse(c.ends_at));
  const ready = Boolean(terms) && funds.mayPromise();
  const none = !ready ? 'Credits can\'t be given yet.' : current.length ? null : 'Credits come with a paid month of the plan.';
  const list = await Promise.all(current.map(async (cycle) => {
    const fund = await fundOf(cycle.id);
    const budget = allocation(cycle, terms, fund);
    const cap = fund ? fund.home_cents * fund.places : budget?.cap_cents || 0;
    const each = fund?.home_cents || terms?.home_cents || 0;
    const rows = fund ? await funds.read(supabaseAdmin.from('CrewDayCredit').select('crew_day_id, state, day:crew_day_id(title, service_date)').eq('fund_id', fund.id).neq('state', 'released'), 'season_credit_days') : [];
    const days = new Map();
    for (const row of rows) { const one = days.get(row.crew_day_id) || { crew_day_id: row.crew_day_id, title: row.day?.title || null, date_text: row.day ? rules.formatDay(row.day.service_date) : null, homes: 0, taken: 0, used: 0 }; one.homes += 1; if (row.state !== 'open') one.taken += 1; if (row.state === 'used') one.used += 1; days.set(row.crew_day_id, one); }
    const left = budget ? Math.max(0, Math.min(budget.places - rows.length, budget.remaining)) : 0;
    return { cycle_id: cycle.id, location_id: cycle.location_id, home_cents: each, cap_cents: cap, homes_left: left, ends_on: cycleView(cycle).ends_on, days: [...days.values()],
      text: each ? `${m(each)} back for a home, ${m(cap)} for this month. ${left ? `${left} ${left === 1 ? 'home' : 'homes'} left` : 'None left'}. What isn't used by ${cycleView(cycle).label.split(' to ')[1]} ends then.` : null };
  }));
  return { available: ready && list.some((one) => one.homes_left > 0), text: none || 'You choose the Crew Day and how many homes. A home pays your full price, and the credit goes back to its card after the paid visit. Your share stays as it is.', cycles: ready ? list : [] };
}

/** What the crew's days brought in the last year, beside the plan. */
async function worthOf(businessId, cycles, now, running) {
  const results = require('./results');
  const today = DateTime.fromMillis(now, { zone: ZONE });
  const from = today.minus({ days: YEAR }).toISODate();
  const { days, planned } = await results.between(businessId, from, today.toISODate());
  return require('./seasonCompare').compare({ results: days, cycles: cycles.map((c) => cycleView(c, now)).filter((c) => c.ends_on >= from), from, to: today.toISODate(), planned, running });
}

/** GET /business/:id/season-plan */
async function page(businessId, userId, now = Date.now(), dayId = undefined) {
  mustBeOn();
  await mustSee(businessId, userId);
  // A billing outage must not take away the statements already earned.
  const [every, cycles, may] = await Promise.all([everyPlanOf(businessId, userId).catch(() => []), cyclesOf(businessId), canBill(businessId, userId).catch(() => false)]);
  const failed = every.filter(one => one.status === 'failed');
  const views = every.filter(one => one.status !== 'failed').map(plan => {
    const one = planView(plan);
    const writable = may && Boolean(plan.plan_revision) && typeof RULES.source?.changeIfCurrent === 'function';
    return { ...one, revision, plan_revision: writable ? plan.plan_revision : null,
      can: { pause: writable && one.status === 'active', resume: writable && Boolean(one.resume_text), credits: writable && hasSpend(RULES.source) && one.status === 'active' && Boolean(plan.expected.billRef) && Number.isSafeInteger(plan.expected.billVersion) && Boolean(settings()) && funds.mayPromise() } };
  });
  const eligible = cycles.filter(c => views.some(one => one.can.credits && one.location_id === c.location_id));
  const credits = await creditView(businessId, eligible, now);
  return {
    plans: views,
    ...(dayId === undefined ? {} : { credit_target: await creditTarget(businessId, userId, dayId, views, cycles, credits).catch(() => null) }),
    text: failed.length ? failed.map(one => failedText(one, every.length > 1, now)).join(' ') : views.length ? null : RULES.source ? 'No current plan is available. Crew Days work without one.' : 'Plans can\'t be bought yet. Crew Days work without one.', never_sold: NEVER_SOLD,
    cycles: cycles.map((c) => cycleView(c, now)), cycles_text: cycles.length ? 'Each paid month has a statement and a file for your accounting. They stay here when you pause.' : null,
    credits: { ...credits, can_edit: views.some(one => one.can.credits) }, compare: await worthOf(businessId, cycles, now, views.some(one => one.status === 'active')),
  };
}

/** Pause and resume both require the displayed price and the actor's current plan_revision. */
async function act(businessId, userId, what, body = {}) {
  mustBeOn();
  await mustSee(businessId, userId);
  const plan = await forWrite(businessId, userId, body);
  if (what === 'pause' ? plan.status !== 'active' : what !== 'resume' || !['paused', 'ending'].includes(plan.status)) throw stale();
  const source = RULES.source;
  if (typeof source?.changeIfCurrent !== 'function') throw notReady();
  const operationId = digest([what, plan.plan_revision]);
  try {
    await source.changeIfCurrent({ what, operationId, expected: Object.freeze(plan.expected) });
  } catch {
    // A lost reply can mean it was applied. Read once and never issue a second change here.
  }
  const latest = (await plansOf(businessId, userId)).find(one => one.location_id === plan.location_id);
  if (!latest?.plan_revision || latest.operationId !== operationId || latest.expected.version <= plan.expected.version ||
      latest.status !== (what === 'pause' ? 'paused' : 'active') ||
      ['channel', 'contract', 'billRef', 'billVersion', 'tier', 'currency', 'priceCents', 'start', 'paidThrough'].some(key => latest.expected[key] !== plan.expected[key]) ||
      !await canBill(businessId, userId)) throw notReady();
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

module.exports = { RULES, on, settings, project, verifiedCycle, creditCycle, recordCycle, page, act, setDay, statement, run };
