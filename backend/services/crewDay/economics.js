'use strict';

/**
 * What Crew Days leave Pantopus, for staff (docs/product/crew-day/README.md): one day, or all days of a stretch. No crew, no home and no
 * page for them reads anything of it.
 *
 *  - Two lists, and nothing in both but the commission that joins them: where the money of the homes went, and what is left of the
 *    commission. Sales tax is never Pantopus's. What is at risk stands beside them and in no sum.
 *  - Only visits whose card was charged count. They come from the same charges as the money at risk (./paidRoutes.js).
 *  - A cost that is known is the real one. The others are allowances, from the founder's plan, and say so. A visit with a real loss
 *    has that and no allowance for one. Minutes spent on a case are kept as minutes: nobody has said what one costs.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const commitment = require('./commitment');
const rules = require('./rules');
const store = require('./store');

const { CrewDayError } = rules;
/** In cents, for each: an introduced visit, one of the crew's own customers, a route that ran, one that didn't, a payout; and a share of what is paid out. */
const ALLOW = { introduced: { support: 300, loss: 400 }, own: { together: 230 }, route: 1500, failed_route: 500, payout: 25, payout_share: 0.0025 };
const MOST_DAYS = 100;
const MINUTES = 'case_minutes';
const SAME_TAP_MS = 2 * 60 * 1000;
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, { field });
const exact = (cents) => Math.round(cents * 10000) / 10000;
const sum = (list, of) => exact(list.reduce((total, one) => total + of(one), 0));
const m = (cents) => `${cents < 0 ? '-' : ''}${rules.formatReceipt(Math.abs(Math.round(cents)))}`;
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Pure: one visit from its charges: what each party has of it. `taxRateBp`: the day's. */
function visitOf(charges, taxRateBp) {
  const all = charges.map((c) => {
    const left = c.cents - c.back_cents;
    const tax = Math.min(rules.taxInside(left, taxRateBp), c.crew_cents);
    // For its own customers the crew bears the card's fee.
    const byCrew = c.card_by_crew ? Math.min(c.card_fee_cents, Math.max(0, left - c.crew_cents)) : 0;
    return { paid: c.cents, back: c.back_cents, tax, crew: c.crew_cents - tax, byCrew, commission: left - c.crew_cents - byCrew, card: c.card_fee_cents - byCrew, // One that a bank hasn't decided stands at risk and not here.
      bank: c.disputed ? 0 : commitment.feesOf({ ...c, dispute: c.dispute && (c.dispute_state === 'won' ? 'won' : 'lost') }) };
  });
  const add = (key) => all.reduce((total, one) => total + one[key], 0);
  const out = Object.fromEntries(['paid', 'back', 'tax', 'crew', 'byCrew', 'commission', 'card', 'bank'].map((key) => [key, add(key)]));
  const own = charges[0].basis === 'own';
  // Decided by a bank, or the crew kept money that went back: a loss that is known.
  const lost = charges.some((c) => c.dispute && !c.disputed) || out.commission < 0;
  return { ...out, own, lost, support: own ? ALLOW.own.together : ALLOW.introduced.support, loss: own || lost ? 0 : ALLOW.introduced.loss, payout: exact(out.crew * ALLOW.payout_share) };
}

/** Pure: the two lists for these visits and routes. */
function linesOf(visits, { routes, failed, working = 0 }) {
  const line = (key, cents, source, text) => ({ key, cents: exact(cents), amount_text: m(cents), source, text });
  const [own, introduced] = [visits.filter((v) => v.own), visits.filter((v) => !v.own)];
  const [byCrew, back, bank, loss] = [sum(visits, (v) => v.byCrew), sum(visits, (v) => v.back), sum(visits, (v) => v.bank), introduced.filter((v) => v.loss)];
  const commission = sum(visits, (v) => v.commission);
  const money = [line('paid', sum(visits, (v) => v.paid), 'real', `What ${count(visits.length, 'home')} paid`), back ? line('came_back', -back, 'real', 'Went back to homes') : null, line('tax', -sum(visits, (v) => v.tax), 'real', 'Sales tax. Never Pantopus\'s.'),
    line('crew', -sum(visits, (v) => v.crew), 'real', 'The crew has or gets'), byCrew ? line('card_by_crew', -byCrew, 'real', 'Card fees the crew paid') : null, line('commission', commission, 'real', commission < 0 ? 'Less than nothing: money went back that the crew kept' : 'Pantopus\'s commission')].filter(Boolean);
  const costs = [line('card', -sum(visits, (v) => v.card), 'real', 'Card fees Pantopus paid'), bank ? line('bank', -bank, 'real', 'What banks took for disputes') : null,
    introduced.length ? line('support', -introduced.length * ALLOW.introduced.support, 'allowance', `Support, ${m(ALLOW.introduced.support)} for each introduced visit. Allowance, not measured.`) : null,
    loss.length ? line('loss', -loss.length * ALLOW.introduced.loss, 'allowance', `Expected loss, ${m(ALLOW.introduced.loss)} for each introduced visit without a known one. Allowance, not measured.`) : null,
    own.length ? line('own_support_loss', -own.length * ALLOW.own.together, 'allowance', `Support and loss together, ${m(ALLOW.own.together)} for each visit of the crew's own customers. Allowance, not measured.`) : null,
    line('payout_share', -sum(visits, (v) => v.payout), 'allowance', '0.25% of what is paid out, by the price list')].filter(Boolean);
  const stops = exact(commission + sum(costs, (one) => one.cents));
  const trips = [routes ? line('routes', -routes * ALLOW.route, 'allowance', `${count(routes, 'route')} that ran, ${m(ALLOW.route)} each. Allowance, not measured.`) : null, failed ? line('failed_routes', -failed * ALLOW.failed_route, 'allowance', `${count(failed, 'day')} that opened and didn't run, ${m(ALLOW.failed_route)} each. Allowance, not measured.`) : null,
    routes ? line('payouts', -routes * ALLOW.payout, 'allowance', `One payout for each route, ${m(ALLOW.payout)}`) : null].filter(Boolean);
  const leaves = exact(stops + sum(trips, (one) => one.cents));
  const each = (cents) => (visits.length ? exact(cents / visits.length) : null);
  return { money, costs, stops_leave_cents: stops, stops_each_cents: each(stops), trips, leaves_cents: leaves, each_cents: each(leaves),
    text: visits.length ? `${m(leaves)} is left of ${count(visits.length, 'visit')}, about ${m(each(leaves))} each. Without the trips, ${m(each(stops))} each.` : working ? 'Nothing can be added up yet.' : 'Nothing was charged yet.' };
}

/** Whether a day opened and never ran. */
const fellThrough = (day, rows) => day.status === 'cancelled' && !rows.some((b) => b.started_at || b.done_at);

async function reckon(days) {
  const paidRoutes = require('./paidRoutes');
  const ids = new Set(days.map((day) => String(day.id)));
  const dayOf = new Map(days.map((day) => [String(day.id), day]));
  const [now, rowsOf] = await Promise.all([paidRoutes.standing(), store.bookingsByDay([...ids])]);
  const byVisit = new Map();
  for (const c of now.charges.filter((one) => one.booking_id && ids.has(String(one.day_id)))) byVisit.set(String(c.booking_id), [...(byVisit.get(String(c.booking_id)) || []), c]);
  // One whose crew's share nobody can say yet is in no sum, and said.
  const working = [...byVisit.values()].filter((charges) => charges.some((c) => c.crew_cents === null)).length;
  const visits = [...byVisit].filter(([, charges]) => charges.every((c) => c.crew_cents !== null)).map(([id, charges]) => ({ id, day_id: String(charges[0].day_id), ...visitOf(charges, dayOf.get(String(charges[0].day_id)).tax_rate_bp) }));
  const ran = new Set([...byVisit.values()].map(([first]) => String(first.day_id)));
  const failed = days.filter((day) => !ran.has(String(day.id)) && fellThrough(day, rowsOf.get(String(day.id)) || [])).length;
  const all = [...rowsOf.values()].flat();
  const [records, minutes] = await Promise.all([require('./brought').of(all), minutesOf(all.map((b) => b.id))]);
  const atRisk = now.counted.filter((one) => ids.has(String(one.day_id)));
  // A route whose visits are all in no sum costs nothing in it either.
  const said = linesOf(visits, { routes: new Set(visits.map((v) => v.day_id)).size, failed, working });
  return { ...said, text: `${said.text}${working ? ` ${count(working, 'visit')} ${working === 1 ? 'is' : 'are'} still being worked out, and in no sum.` : ''}`, working, visits: visits.length, introduced: visits.filter((v) => !v.own).length, own: visits.filter((v) => v.own).length, routes: ran.size, failed_routes: failed,
    at_risk: { cents: atRisk.reduce((total, one) => total + one.risk_cents, 0), charges: atRisk.length, text: 'At risk, in none of the sums' },
    minutes: { total: minutes.reduce((total, one) => total + one.minutes, 0), visits: new Set(minutes.map((one) => one.booking_id)).size, text: 'Minutes staff wrote down. Nobody has said what one costs, so they are in no sum.' },
    compared: await comparedTo(visits, records, dayOf) };
}

/** What the commission would have been by the record of who brought each home (./brought.js). Nobody is charged by it. */
async function comparedTo(visits, records, dayOf) {
  const { shareOf } = require('./money');
  const other = visits.filter((v) => { const said = records.get(v.id); return said?.would_be && said.would_be !== (v.own ? 'own' : 'pantopus'); });
  const differences = await Promise.all(other.map(async (v) => {
    const day = dayOf.get(v.day_id);
    const left = v.paid - v.back;
    if (!left) return 0;
    const share = await shareOf(day, left, rules.taxInside(left, require('./taxAdded').rateOf(day, v)), records.get(v.id).would_be);
    // Commission, less the card's fee where Pantopus bears it.
    return share.fee_cents - (v.card + v.byCrew) - (v.commission - v.card);
  }));
  const cents = exact(differences.reduce((total, one) => total + one, 0));
  const unread = visits.filter((v) => !records.get(v.id)?.would_be).length;
  return { visits: other.length, cents, without_record: unread, text: `${other.length ? `By who brought them, ${count(other.length, 'visit')} would pay other terms, ${m(cents)} for Pantopus after card fees.` : 'By who brought them, no visit would pay other terms.'}${unread ? ` ${count(unread, 'visit')} without a record.` : ''} Nobody is charged by it.` };
}

/** GET /api/admin/street-days/:id/economics */
async function ofDay(dayId) {
  const day = /^[0-9a-f-]{36}$/i.test(String(dayId)) ? await store.getDay(dayId, { kind: 'offer' }) : null;
  if (!day) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that Crew Day.");
  return { from: day.service_date, to: day.service_date, days: 1, ...await reckon([day]) };
}
/** GET /api/admin/street-days/economics?from&to: days by their own date, at most a hundred of them. */
async function ofStretch({ from, to } = {}) {
  const good = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) && DateTime.fromISO(value).isValid;
  if (!good(from)) throw invalid('Pick the first day.', 'from');
  if (!good(to) || to < from) throw invalid('Pick the last day, after the first.', 'to');
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*').eq('kind', 'offer').in('status', ['open', 'in_progress', 'done', 'cancelled']).gte('service_date', from).lte('service_date', to).order('service_date').order('id').limit(MOST_DAYS + 1);
  if (error) throw store.unavailable('economics_days', error);
  if (data.length > MOST_DAYS) throw invalid(`More than ${MOST_DAYS} Crew Days fall in this time. Pick a shorter one.`, 'to');
  return { from, to, days: data.length, ...await reckon(data) };
}

// ── Minutes on a case ──────────────────────────────────────────

async function minutesOf(bookingIds) {
  const { data, error } = bookingIds.length ? await store.inParts(bookingIds, 100, (some) => supabaseAdmin.from('CrewDayEvent').select('booking_id, actor_user_id, data, created_at').in('booking_id', some).eq('kind', MINUTES).order('created_at')) : { data: [] };
  if (error) throw store.unavailable(MINUTES, error);
  return data.map((e) => ({ booking_id: String(e.booking_id), by: e.actor_user_id, minutes: e.data.minutes, note: e.data.note || null, at: e.created_at }));
}
/** GET /visits/:id/minutes */
async function minutesPage(bookingId) {
  const booking = await require('./bookings').loadBooking(bookingId);
  if (!booking) throw new CrewDayError(404, 'NOT_FOUND', 'We couldn\'t find that visit.');
  const [day, rows, staff] = await Promise.all([store.getDay(booking.crew_day_id), minutesOf([booking.id]), require('./caseFile').staff()]);
  const names = new Map(staff.map((one) => [String(one.id), one.name]));
  return { total: rows.reduce((total, one) => total + one.minutes, 0), entries: rows.reverse().map(({ by, minutes, note, at }) => ({ minutes, note, at, at_text: rules.formatDeadline(at, day.timezone), who: names.get(String(by)) || 'Staff' })) };
}
/** POST /visits/:id/minutes { minutes (1 to 480), note? }: what somebody spent on it. The same tap twice within two minutes is one. */
async function addMinutes(bookingId, userId, body = {}) {
  const booking = await require('./bookings').loadBooking(bookingId);
  if (!booking) throw new CrewDayError(404, 'NOT_FOUND', 'We couldn\'t find that visit.');
  if (!Number.isInteger(body.minutes) || body.minutes < 1 || body.minutes > 480) throw invalid('Enter whole minutes, from 1 to 480.', 'minutes');
  const note = require('./bookings').text(body.note, 300) || null;
  const { data: last, error: unread } = await supabaseAdmin.from('CrewDayEvent').select('id').eq('booking_id', booking.id).eq('kind', MINUTES).eq('actor_user_id', userId).eq('data->minutes', body.minutes).gte('created_at', new Date(Date.now() - SAME_TAP_MS).toISOString()).limit(1);
  if (unread) throw store.unavailable(MINUTES, unread);
  if (!last.length) {
    const h = crypto.createHash('sha256').update([MINUTES, booking.id, userId, body.minutes, Math.floor(Date.now() / SAME_TAP_MS)].join('|')).digest('hex');
    const { error } = await supabaseAdmin.from('CrewDayEvent').upsert([{ id: `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`, crew_day_id: booking.crew_day_id, booking_id: booking.id, actor_user_id: userId, actor_role: 'operator', kind: MINUTES, visible_to: 'operator', data: { minutes: body.minutes, note } }], { onConflict: 'id', ignoreDuplicates: true });
    if (error) throw store.unavailable(MINUTES, error);
  }
  return minutesPage(booking.id);
}

module.exports = { ALLOW, visitOf, linesOf, ofDay, ofStretch, minutesPage, addMinutes };
