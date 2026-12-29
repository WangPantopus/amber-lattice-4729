'use strict';

/**
 * When a crew is paid out for its first Crew Days, and who decides that it goes faster (docs/product/crew-day/README.md).
 *
 *  - Seven days after each payment instead of 48 hours, for days opened since this began (`pilot.payout_rules`). A day opened
 *    before keeps what its crew was told. Written on each payment once it is taken (`payout_after`), and asked again right
 *    before money leaves (`ready`), so a server that stopped in between sends nothing early.
 *  - A route counts once it is really over: work done, everybody paid or ended, nothing open, the time to report passed, nobody
 *    given everything back after a report, and no bank dispute open or lost. One that was won doesn't count against it.
 *  - Three such routes change nothing by themselves. A person at Pantopus reads them and writes a review. A lost dispute or a
 *    serious open case after it brings the crew back to seven days for new payments.
 *  - A case or a dispute holds that home's money and never the crew's other homes. Holding all new payments of a crew is a
 *    step of its own, with a reason and a date to look again, and the crew is told.
 *  - Kept in the history of the crew's days, as `payout_review` and `payout_hold`. What can't be read counts as seven days.
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const clock = require('./clock');
const rules = require('./rules');
const store = require('./store');

const { CrewDayError } = rules;
const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_DAYS = 7;
const USUAL_DAYS = 2;
const ROUTES = 3;
const KINDS = { review: 'payout_review', hold: 'payout_hold' };
const DECISIONS = { faster: '48 hours', seven_days: 'Seven days' };
const TAKEN_BACK = ['lost'];
const DECIDED = ['won', 'lost', 'warning_closed', 'charge_refunded', 'prevented'];
const SEEN_DAYS = 3;
// Of each crew on the list; its own page has them all.
const SHOWN = 10;

const money = () => require('./money');
const nowIso = () => new Date().toISOString();
const homes = (n) => (n === 1 ? '1 home' : `${n} homes`);
const applies = (day) => day?.pilot?.payout_rules === 1;
/** What a day gets when it opens. */
const opened = (day) => ({ ...(day.pilot || {}), payout_rules: 1 });
const isDisputed = (p) => p.payment_status === 'disputed' || (Boolean(p.dispute_id) && !DECIDED.includes(p.dispute_status));
const isLost = (p) => TAKEN_BACK.includes(p.dispute_status);
const isFrozen = (p) => String(p.payout_after) === 'infinity';
const isSent = (p) => Boolean(p.transfer_completed_at) || p.payment_status === 'transferred';

// ── A crew's routes ────────────────────────────────────────────

/** Something on this home is still open: a report, a refund on its way, or the time to appeal. */
function openCase(b) {
  const { mayAppeal } = require('./cases');
  return b.problem_status === 'open' || require('./giveBack').pending(b) || mayAppeal(b, 'household') || mayAppeal(b, 'crew');
}
/** Somebody hurt, something broken, the wrong home, or nobody came, and it isn't settled. */
const serious = (b) => b.problem_status === 'open' && (Boolean(b.proposal?.case?.incident) || ['damage', 'no_show'].includes(b.problem_kind) || require('./stops').urgent(b));

/** One route by the rules: { counts, lines }. Each line is { key, ok, text }, so that staff see why. Pure. */
function judge(day, rows, paymentsOf) {
  const { reportable } = require('./problems');
  const lines = [];
  const say = (key, ok, text) => lines.push({ key, ok, text });
  const visited = rows.filter((b) => rules.workDone(b) || (b.status === 'refunded' && b.done_at));
  const waiting = rows.filter((b) => rules.COMMITTED.includes(b.status) && b.status !== 'paid');
  const open = rows.filter(openCase);
  const early = rows.filter((b) => b.status === 'paid' && reportable(b, day));
  const back = rows.filter((b) => b.problem_kind && b.problem_kind !== 'charge' && (b.status === 'refunded' || rules.doneFree(b)));
  const charges = rows.flatMap(paymentsOf);
  const [disputed, lost, won] = [charges.filter(isDisputed), charges.filter(isLost), charges.filter((p) => p.dispute_status === 'won')];
  if (day.status === 'cancelled') say('called_off', false, 'It was called off.');
  say('work', visited.length > 0, visited.length ? `Work was done at ${homes(visited.length)}.` : 'No home was visited.');
  say('paid', !waiting.length, waiting.length ? `${homes(waiting.length)} ${waiting.length === 1 ? 'isn\'t' : 'aren\'t'} paid or ended yet.` : 'Every home is paid or ended.');
  say('cases', !open.length, open.length ? `${homes(open.length)} ${open.length === 1 ? 'has' : 'have'} a report, an appeal or a refund open.` : 'No report, appeal or refund is open.');
  const last = Math.max(0, ...early.map((b) => Date.parse(b.paid_at) + 14 * DAY_MS).filter(Number.isFinite));
  say('time', !early.length, early.length ? `${homes(early.length)} can still report something${last ? `, until ${rules.formatDay(DateTime.fromMillis(last, { zone: day.timezone }).toISODate())}` : ''}.` : 'The time to report something is over.');
  say('money_back', !back.length, back.length ? `${homes(back.length)} got everything back after a report.` : 'No home got everything back after a report.');
  say('bank', !disputed.length && !lost.length, disputed.length ? 'A bank\'s dispute is open.' : lost.length ? 'A bank\'s dispute was lost.' : won.length ? 'A bank\'s dispute was won, which doesn\'t count against it.' : 'There was no bank dispute.');
  return { counts: lines.every((line) => line.ok), lines };
}
/** What staff read beside it. */
function factsOf(day, rows, paymentsOf) {
  const charges = rows.flatMap(paymentsOf);
  const done = rows.filter((b) => b.done_at);
  const late = done.filter((b) => b.started_at && Date.parse(b.started_at) > rules.localInstant(b.service_date, b.window_end, day.timezone).toMillis());
  return { homes_done: done.length, homes_with_photos: done.filter((b) => (b.photo_paths || []).length > 0).length, late_starts: late.length, reports: rows.filter((b) => b.problem_kind).length,
    refunds: rows.filter((b) => b.refunded_cents > 0).length, refunded_cents: rows.reduce((sum, b) => sum + (b.refunded_cents || 0), 0),
    disputes: { open: charges.filter(isDisputed).length, won: charges.filter((p) => p.dispute_status === 'won').length, lost: charges.filter(isLost).length } };
}

/** The newest word of each kind for these crews: Map of business id → { review, hold }. */
async function wordsOf(days) {
  const crewOf = new Map(days.map((d) => [String(d.id), String(d.business_user_id)]));
  const { data, error } = await store.inParts([...crewOf.keys()], 100, (some) => supabaseAdmin.from('CrewDayEvent').select('id, crew_day_id, kind, data, actor_user_id, created_at').in('crew_day_id', some).in('kind', Object.values(KINDS)));
  if (error) throw store.unavailable('payout_words', error);
  const words = new Map();
  for (const event of data.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))) {
    const crew = crewOf.get(String(event.crew_day_id));
    const key = event.kind === KINDS.review ? 'review' : 'hold';
    words.set(crew, { ...words.get(crew), [key]: { ...event.data, at: event.created_at, by: event.actor_user_id } });
  }
  return words;
}
/** What a crew's days say together: { days, rowsOf, paymentsOf, review, hold, setbacks, wait_days }. */
function standingOf(days, rowsOf, paid, words = {}) {
  const paymentsOf = (b) => paid.get(String(b.id)) || [];
  const rows = days.flatMap((day) => rowsOf.get(String(day.id)) || []);
  const known = new Set((words.review?.lost_disputes || []).map(String));
  const lost = rows.flatMap(paymentsOf).filter((p) => isLost(p) && !known.has(String(p.id)));
  const bad = rows.filter(serious);
  const setbacks = [...(lost.length ? ['A bank\'s dispute was lost since the review.'] : []), ...(bad.length ? [`A serious case is open at ${homes(bad.length)}.`] : [])];
  const faster = words.review?.decision === 'faster';
  return { days, rowsOf, paymentsOf, review: words.review || null, hold: words.hold?.on ? words.hold : null, setbacks: faster ? setbacks : [], wait_days: faster && !setbacks.length ? USUAL_DAYS : FIRST_DAYS };
}
async function crewOf(businessUserId) {
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*').eq('business_user_id', businessUserId).eq('kind', 'offer').not('status', 'in', '(draft,declined,awaiting_crew,pending_review)').order('service_date').limit(500);
  if (error) throw store.unavailable('payout_days', error);
  const [rowsOf, words] = await Promise.all([store.bookingsByDay(data.map((d) => d.id)), wordsOf(data)]);
  return standingOf(data, rowsOf, await money().paymentsOf([...rowsOf.values()].flat()), words.get(String(businessUserId)));
}

// ── The wait, on each payment ──────────────────────────────────

const captured = (p) => Date.parse(p.captured_at) || Date.now();
/**
 * Writes on what this home paid when it goes out, where nothing is written yet. A case holds it anyway. Answers how many it wrote.
 */
async function writeWait(booking, day) {
  if (!applies(day)) return 0;
  const open = ((await money().paymentsOf([booking])).get(String(booking.id)) || []).filter((p) => p.captured_at && !p.payout_after && !isSent(p));
  if (!open.length) return 0;
  const crew = await crewOf(day.business_user_id).catch((err) => {
    logger.warn('crewDay.payout_wait_unread', { bookingId: booking.id, error: err.message });
    return { wait_days: FIRST_DAYS, hold: null };
  });
  for (const p of open) {
    const at = crew.hold || booking.problem_status === 'open' ? 'infinity' : new Date(captured(p) + crew.wait_days * DAY_MS).toISOString();
    const { error } = await supabaseAdmin.from('Payment').update({ payout_after: at }).eq('id', p.id).is('payout_after', null).is('transfer_completed_at', null); // eslint-disable-line no-await-in-loop -- one or two
    if (error) throw store.unavailable('payout_wait', error);
  }
  return open.length;
}
/** Right before a crew is paid for a home: false while the wait isn't written, or isn't over. */
async function ready(booking) {
  const day = await store.getDay(booking.crew_day_id);
  if (!applies(day)) return true;
  await writeWait(booking, day);
  const open = ((await money().paymentsOf([booking])).get(String(booking.id)) || []).filter((p) => p.captured_at && !isSent(p));
  return open.every((p) => !isFrozen(p) && Date.parse(p.payout_after) <= Date.now());
}
/** When money that was held for a case goes out after it: never sooner than its own wait. Null while all of the crew's is held. */
async function afterCase(booking, payment, usual) {
  const day = await store.getDay(booking.crew_day_id);
  if (!applies(day)) return usual;
  const crew = await crewOf(day.business_user_id);
  return crew.hold ? null : new Date(Math.max(Date.parse(usual), captured(payment) + crew.wait_days * DAY_MS)).toISOString();
}

/** Every ten minutes: what was taken while a server stopped, before its wait was written. */
async function run() {
  const since = new Date(Date.now() - SEEN_DAYS * DAY_MS).toISOString();
  const missing = await clock.everyRow(() => supabaseAdmin.from('Payment').select('id, metadata').not('metadata->>crew_day_booking_id', 'is', null).is('payout_after', null).is('transfer_completed_at', null).gte('captured_at', since), 'payout_missing');
  const ids = [...new Set(missing.map((p) => p.metadata.crew_day_booking_id))];
  if (!ids.length) return { payout_waits_written: 0 };
  const { data: rows, error } = await store.inParts(ids, 100, (some) => supabaseAdmin.from('CrewDayBooking').select('*').in('id', some));
  if (error) throw store.unavailable('payout_missing_homes', error);
  const dayOf = await store.daysById(rows.map((b) => b.crew_day_id));
  let written = 0;
  for (const booking of rows.filter((b) => applies(dayOf.get(String(b.crew_day_id))))) {
    // eslint-disable-next-line no-await-in-loop -- few
    written += await writeWait(booking, dayOf.get(String(booking.crew_day_id))).catch((err) => { logger.warn('crewDay.payout_wait_later', { bookingId: booking.id, error: err.message }); return 0; });
  }
  return { payout_waits_written: written };
}

/** For the crew, beside a day's payout: why it takes longer. Null when it doesn't. */
async function noteFor(day, payments) {
  const waits = payments.filter((p) => p.captured_at && !isSent(p));
  if (!applies(day) || !waits.length) return null;
  const crew = await crewOf(day.business_user_id).catch(() => null);
  if (crew?.hold) return `Pantopus is looking at your Crew Days, so new payments wait. We look again on ${rules.formatDay(crew.hold.next_review)}.`;
  if (!waits.some((p) => !isFrozen(p) && Date.parse(p.payout_after) - captured(p) > USUAL_DAYS * DAY_MS)) return null;
  return crew?.review ? 'For now, your Crew Days are paid out seven days after each home pays.' : 'Your first three Crew Days are paid out seven days after each home pays.';
}

// ── Staff ──────────────────────────────────────────────────────

const label = (days) => (days === USUAL_DAYS ? '48 hours' : 'Seven days');
/** One crew as staff read it. */
function page(businessUserId, crew, name) {
  const routes = crew.days.filter((day) => day.service_date <= rules.todayIn(day.timezone)).map((day) => {
    const rows = (crew.rowsOf.get(String(day.id)) || []).filter((b) => rules.COMMITTED.includes(b.status) || rules.ENDED.includes(b.status));
    return { day_id: day.id, title: day.title, service_date: day.service_date, date_text: rules.formatDay(day.service_date), ...judge(day, rows, crew.paymentsOf), facts: factsOf(day, rows, crew.paymentsOf) };
  }).sort((a, b) => b.service_date.localeCompare(a.service_date));
  const counted = routes.filter((route) => route.counts).length;
  const today = rules.todayIn(rules.DEFAULT_TIMEZONE);
  const due = counted >= ROUTES && (!crew.review || crew.review.next_review <= today);
  const word = (one) => one && { ...one, by: undefined, by_user_id: one.by, at_text: rules.formatDeadline(one.at, rules.DEFAULT_TIMEZONE), ...(one.decision ? { decision_text: DECISIONS[one.decision] } : {}) };
  return { business_id: businessUserId, name, wait_days: crew.wait_days, wait_text: `${label(crew.wait_days)} after each payment`, routes_counted: counted, routes_needed: ROUTES, needs_review: due || crew.setbacks.length > 0 || Boolean(crew.hold && crew.hold.next_review <= today),
    can_go_faster: counted >= ROUTES, setbacks: crew.setbacks, review: word(crew.review), hold: word(crew.hold), routes };
}
async function pageOf(businessUserId) {
  const crew = await crewOf(businessUserId);
  if (!crew.days.length) throw new CrewDayError(404, 'NOT_FOUND', 'This crew has no Crew Day yet.');
  return page(businessUserId, crew, (await store.crewFacts([businessUserId])).get(String(businessUserId))?.name || null);
}
/** GET /api/admin/street-days/payouts: every crew with a day, those that wait for a person first. */
async function list() {
  const days = await clock.everyRow(() => supabaseAdmin.from('CrewDay').select('id, business_user_id').eq('kind', 'offer').in('status', ['open', 'in_progress', 'done']), 'payout_crews');
  const crews = [];
  for (const id of new Set(days.map((d) => String(d.business_user_id)))) crews.push(await pageOf(id).then((one) => ({ ...one, routes: one.routes.slice(0, SHOWN) }))); // eslint-disable-line no-await-in-loop -- few crews, and one after the other is gentle on the database
  return { crews: crews.sort((a, b) => Number(b.needs_review) - Number(a.needs_review) || b.routes_counted - a.routes_counted), decisions: DECISIONS };
}

function said(body, { need = true } = {}) {
  const why = String(body.why || '').trim().slice(0, 2000);
  if (why.length < 10) throw new CrewDayError(422, 'VALIDATION', 'Write down why, in a sentence.', { field: 'why' });
  const next = String(body.next_review || '');
  if (need && !(/^\d{4}-\d{2}-\d{2}$/.test(next) && DateTime.fromISO(next).isValid && next > rules.todayIn(rules.DEFAULT_TIMEZONE))) throw new CrewDayError(422, 'VALIDATION', 'Pick the day somebody looks again.', { field: 'next_review' });
  return { why, next_review: need ? next : null };
}
async function write(crew, kind, userId, data) {
  const day = crew.days[crew.days.length - 1];
  const { error } = await supabaseAdmin.from('CrewDayEvent').insert({ crew_day_id: day.id, actor_user_id: userId, actor_role: 'operator', kind, visible_to: 'operator', data });
  if (error) throw store.unavailable(kind, error);
  return day;
}

/** POST /payouts/:businessId/review { decision: "faster" | "seven_days", why, next_review }. For payments from now on. */
async function review(businessUserId, userId, body = {}) {
  if (!Object.hasOwn(DECISIONS, String(body.decision))) throw new CrewDayError(422, 'VALIDATION', 'Decide between 48 hours and seven days.', { field: 'decision' });
  const words = said(body);
  const crew = await crewOf(businessUserId);
  if (!crew.days.length) throw new CrewDayError(404, 'NOT_FOUND', 'This crew has no Crew Day yet.');
  const now = page(businessUserId, crew, null);
  if (body.decision === 'faster' && !now.can_go_faster) throw new CrewDayError(409, 'TOO_FEW_ROUTES', `${now.routes_counted} of ${ROUTES} routes count so far. Until then it stays at seven days.`);
  const all = [...crew.rowsOf.values()].flat();
  if (body.decision === 'faster' && all.some(serious)) throw new CrewDayError(409, 'CASE_OPEN', 'A serious case of this crew is open. Settle it first.');
  await write(crew, KINDS.review, userId, { decision: body.decision, ...words, routes: now.routes.filter((route) => route.counts).map((route) => route.day_id), lost_disputes: all.flatMap(crew.paymentsOf).filter(isLost).map((p) => p.id) });
  return pageOf(businessUserId);
}

/** POST /payouts/:businessId/hold { on, why, next_review }: all of a crew's new payments wait, or go on. The crew is told either way. */
async function hold(businessUserId, userId, body = {}) {
  if (typeof body.on !== 'boolean') throw new CrewDayError(422, 'VALIDATION', 'Say whether its new payments wait.', { field: 'on' });
  const words = said(body, { need: body.on });
  const crew = await crewOf(businessUserId);
  if (!crew.days.length) throw new CrewDayError(404, 'NOT_FOUND', 'This crew has no Crew Day yet.');
  if (!body.on && !crew.hold) return pageOf(businessUserId);
  const day = await write(crew, KINDS.hold, userId, { on: body.on, ...words });
  if (!body.on) {
    // Homes with a case keep theirs held; everybody else's goes on, never sooner than its own wait.
    for (const booking of [...crew.rowsOf.values()].flat().filter((b) => b.problem_status !== 'open')) {
      for (const p of crew.paymentsOf(booking).filter((one) => isFrozen(one) && !isSent(one) && one.payment_status !== 'disputed')) {
        const at = new Date(Math.max(Date.now(), captured(p) + crew.wait_days * DAY_MS)).toISOString();
        const { error } = await supabaseAdmin.from('Payment').update({ payout_after: at }).eq('id', p.id).eq('payout_after', 'infinity').is('transfer_completed_at', null); // eslint-disable-line no-await-in-loop -- few
        if (error) throw store.unavailable('payout_hold_over', error);
      }
    }
  }
  await require('./notices').payoutHold(day, { on: body.on, next_review: words.next_review, at: nowIso() }).catch((err) => logger.warn('crewDay.payout_hold_untold', { businessUserId, error: err.message }));
  return pageOf(businessUserId);
}

module.exports = { applies, opened, writeWait, ready, afterCase, run, noteFor, judge, list, pageOf, review, hold };
