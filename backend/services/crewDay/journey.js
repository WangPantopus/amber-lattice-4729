'use strict';

/**
 * How far homes and routes get on a Crew Day, and why they don't, for staff (docs/product/crew-day/README.md). It reads and counts. No home, no crew
 * and no price depends on it.
 *
 *  - A home is one address, however many people or visits it has. The address is turned into a key that says nothing before anything is
 *    counted, and neither it nor a name, a note or a way in is ever answered.
 *  - A reason is one that is on record. What isn't is `unknown`, and nobody guesses.
 *  - Small groups aren't shown: nothing of a stretch with fewer than five homes, and one or two homes read "fewer than 3", or "not shown" with others
 *    where the total would give them away.
 *  - Minutes stand as minutes. What comes back with every route and what was paid once are two lists and never one sum.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const clock = require('./clock');
const rules = require('./rules');
const store = require('./store');

const { CrewDayError } = rules;
const LEAST = { homes: 5, count: 3, timed: 5, routes: 3 };
const MOST_DAYS = 366;
const KINDS = { refused: 'gate_refused', cost: 'pilot_cost' };
const HOUR = 60 * 60 * 1000;
const STAGES = { interest: 'Said they want the work, or came to a day', fits: 'Has a price for its own scope', offer: 'Got an offer it could take', reserved: 'Reserved', held: 'Its card was held', confirmed: 'Reserved on a day that was confirmed', done: 'Work reported done', paid: 'Paid', paid_out: 'Its crew was paid out', again: 'Reserved again after that' };
const BETWEEN = [['interest', 'offer'], ['offer', 'reserved'], ['reserved', 'held'], ['reserved', 'done'], ['done', 'paid'], ['paid', 'paid_out'], ['done', 'again']];
const GATES = { money: 'no_room_for_money', people: 'nobody_on_duty', product: 'not_ready' };
const WHY = {
  no_room_for_money: 'Refused: no room for more money at risk', nobody_on_duty: 'Refused: nobody on duty', not_ready: 'Refused: the product wasn\'t ready', home_left: 'The home left', price_ran_out: 'The price ran out', crew_declined: 'The crew couldn\'t take it',
  crew_released: 'The crew let it go', crew_out_of_time: 'The crew ran out of time that day', no_answer: 'Nobody answered in time', no_new_date: 'No new date was picked', card: 'Its card didn\'t hold', day_was_full: 'The day was full', only_asked: 'Asked a question and went no further', price_not_taken: 'Got a price and went no further',
  too_few_homes: 'Too few homes for the trip', day_called_off: 'The crew called the day off', pantopus_ended: 'Pantopus ended it', no_crew: 'No crew was found', money_back: 'All of its money went back', nobody_reserved: 'Nobody reserved', homes_left: 'Every home left', unknown: 'Nothing is on record',
};
const ENDED = { household: 'home_left', released: 'crew_released', operator: 'pantopus_ended', crew_cancelled_day: 'day_called_off', minimum_not_met: 'too_few_homes', quote_expired: 'price_ran_out', no_new_date: 'no_new_date', card_not_fixed: 'card', no_room: 'pantopus_ended', walk_up_not_held: 'card', no_time: 'crew_out_of_time', no_answer: 'no_answer' };
const COSTS = { insurance: 'Insurance', software: 'Software', cards: 'Cards and flyers', travel: 'Travel', filing: 'Tax and filing', advice: 'Advice', other: 'Other' };

const time = (value) => { const ms = Date.parse(value); return Number.isFinite(ms) ? ms : null; };
const first = (...values) => { const known = values.flat().map(time).filter((ms) => ms !== null); return known.length ? Math.min(...known) : null; };
const median = (list) => { const sorted = [...list].sort((a, b) => a - b); const half = Math.floor(sorted.length / 2); return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2; };
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, { field });
const add = (list, of) => list.reduce((total, one) => total + (Number(of(one)) || 0), 0);

// ── Counting ───────────────────────────────────────────────────

/** Whether nobody waits for this visit any more: it ended, or its day is over without it. */
const over = (visit, day, now) => rules.ENDED.includes(visit.status) || (!rules.COMMITTED.includes(visit.status) && (day.status === 'cancelled' || day.status === 'done' || time(`${day.service_date}T23:59:59Z`) + 12 * HOUR < now));

/** Why a visit came to nothing; null when it didn't, or still may. */
function whyLost(visit, day, refused, now) {
  if (rules.doneFree(visit) || visit.done_at) return visit.status === 'refunded' ? 'money_back' : null;
  if (!over(visit, day, now)) return null;
  // It was turned away by a gate and never came further.
  if (refused && !visit.reserved_at) return GATES[refused];
  if (visit.status === 'declined') return 'crew_declined';
  if (visit.status === 'cancelled') return ENDED[visit.ended] || 'unknown';
  if (visit.status === 'waitlisted') return 'day_was_full';
  if (visit.status === 'question') return 'only_asked';
  if (visit.status === 'price_pending') return require('./taxAdded').waits(visit) ? 'unknown' : 'no_answer';
  if (visit.status === 'price_offered') return 'price_not_taken';
  return visit.status === 'refunded' ? 'money_back' : 'unknown';
}
function whyFailed(day, visits) {
  if (day.status === 'cancelled' && day.cancel_reason === 'minimum_not_met') return 'too_few_homes';
  if (day.status === 'cancelled' && day.cancelled_by === 'operator') return 'pantopus_ended';
  if (day.status === 'cancelled' && day.cancelled_by === 'crew') return 'day_called_off';
  const reserved = visits.filter((v) => v.reserved_at);
  if (!reserved.length) return 'nobody_reserved';
  return reserved.every((v) => rules.ENDED.includes(v.status)) ? 'homes_left' : 'unknown';
}

const hidden = (n) => n > 0 && n < LEAST.count;
const shown = (n) => (hidden(n) ? { homes: null, homes_text: `fewer than ${LEAST.count}` } : { homes: n, homes_text: String(n) });
/**
 * A list of reasons beside its total, from which nobody can work out a small number. When only one is small, or the rest says that all small ones are one or
 * all are two, the next smallest is hidden with them. Then all of those read alike, and their order says nothing. Without a next one no reason is named.
 */
function reasons(counts) {
  const list = [...counts].map(([why, n]) => ({ why, n })).sort((a, b) => b.n - a.n || (a.why < b.why ? -1 : 1));
  const small = list.filter((one) => hidden(one.n));
  const large = list.filter((one) => !hidden(one.n));
  const rest = small.reduce((sum, one) => sum + one.n, 0);
  const told = small.length > 0 && (small.length === 1 || rest === small.length || rest === (LEAST.count - 1) * small.length);
  if (told && !large.length) return [];
  const least = told ? large[large.length - 1].n : 0;
  const away = [...small, ...large.filter((one) => one.n === least)].sort((a, b) => (a.why < b.why ? -1 : 1));
  return [...large.filter((one) => one.n !== least).map((one) => ({ why: one.why, text: WHY[one.why], ...shown(one.n) })), ...away.map((one) => ({ why: one.why, text: WHY[one.why], ...(told ? { homes: null, homes_text: 'not shown' } : shown(one.n)) }))];
}
const count = (list) => list.reduce((map, one) => map.set(one, (map.get(one) || 0) + 1), new Map());

/**
 * Pure. `records`: { days, visits, wishes, later, payments, refusals, minutes, costs, losses, now }, each visit and wish with `home`, a key that says nothing.
 *  visits: [{ id, home, day_id, status, ended, created_at, priced, offered_at, reserved_at, held_at, done_at, paid_at }] · wishes: [{ home, at, request: status, offered_at }]
 *  later: [{ home, reserved_at }], reservations anywhere, also after the stretch · payments: [{ visit_id, sent_at, crew_cents }] · refusals: [{ visit_id, day_id, gate }]
 */
function tally({ days, visits, wishes = [], later = [], payments = [], refusals = [], minutes = [], costs = [], losses = [], now }) {
  const dayOf = new Map(days.map((day) => [day.id, day]));
  const homes = new Map();
  const of = (key) => { if (!homes.has(key)) homes.set(key, { visits: [], wishes: [] }); return homes.get(key); };
  for (const visit of visits) of(visit.home).visits.push(visit);
  for (const wish of wishes) of(wish.home).wishes.push(wish);
  const paidOf = payments.reduce((map, p) => map.set(p.visit_id, [...(map.get(p.visit_id) || []), p]), new Map());
  const refusedAt = new Map(refusals.filter((r) => r.visit_id).map((r) => [r.visit_id, r.gate]));
  const reservedLater = later.reduce((map, one) => map.set(one.home, [...(map.get(one.home) || []), time(one.reserved_at)]), new Map());

  // When each home first reached each stage. A stage it skipped stays empty: nothing is concluded from a later one.
  const reached = [...homes].map(([key, { visits: mine, wishes: wanted }]) => {
    const at = { interest: first(mine.map((v) => v.created_at), wanted.map((w) => w.at)), fits: first(mine.filter((v) => v.priced).map((v) => v.offered_at || v.created_at)), offer: first(mine.map((v) => v.offered_at), wanted.map((w) => w.offered_at)), reserved: first(mine.map((v) => v.reserved_at)), held: first(mine.map((v) => v.held_at)),
      confirmed: first(mine.filter((v) => v.reserved_at && dayOf.get(v.day_id)?.confirmed_at && !(v.ended_at && v.ended_at < dayOf.get(v.day_id).confirmed_at)).map((v) => new Date(Math.max(time(v.reserved_at), time(dayOf.get(v.day_id).confirmed_at))).toISOString())), done: first(mine.map((v) => v.done_at)), paid: first(mine.map((v) => v.paid_at)) };
    const sent = mine.filter((v) => v.paid_at).map((v) => paidOf.get(v.id) || []).filter((list) => list.length && list.every((p) => p.sent_at));
    at.paid_out = sent.length ? Math.min(...sent.map((list) => Math.max(...list.map((p) => time(p.sent_at))))) : null;
    at.again = at.done === null ? null : first((reservedLater.get(key) || []).filter((ms) => ms > at.done).map((ms) => new Date(ms).toISOString()));
    return { mine, wanted, at };
  });
  const keys = Object.keys(STAGES);
  const small = reached.length < LEAST.homes;
  const stages = small ? [] : keys.map((key, i) => {
    const here = reached.filter((one) => one.at[key] !== null);
    const before = i ? reached.filter((one) => one.at[keys[i - 1]] !== null) : [];
    const both = before.filter((one) => one.at[key] !== null).length;
    return { key, text: STAGES[key], ...shown(here.length), of_before_pct: before.length >= LEAST.homes && !hidden(both) ? Math.round((both * 100) / before.length) : null };
  });
  const between = small ? [] : BETWEEN.map(([from, to]) => {
    const spans = reached.filter((one) => one.at[from] !== null && one.at[to] !== null && one.at[to] >= one.at[from]).map((one) => (one.at[to] - one.at[from]) / HOUR);
    return { from, to, homes: spans.length < LEAST.timed ? null : spans.length, median_hours: spans.length < LEAST.timed ? null : Math.round(median(spans) * 10) / 10 };
  });

  // A home is lost when nothing of it went on: by the last thing that is known of it.
  const lost = reached.map(({ mine, wanted }) => {
    if (mine.length) {
      const all = mine.map((v) => ({ v, why: whyLost(v, dayOf.get(v.day_id), refusedAt.get(v.id), now) }));
      return all.some((one) => !one.why) ? null : all.sort((a, b) => time(b.v.created_at) - time(a.v.created_at))[0].why;
    }
    return wanted.every((w) => w.request === 'no_crew') ? 'no_crew' : null;
  }).filter(Boolean);

  const byDay = visits.reduce((map, v) => map.set(v.day_id, [...(map.get(v.day_id) || []), v]), new Map());
  const tried = days.map((day) => {
    const mine = byDay.get(day.id) || [];
    const paidHere = mine.flatMap((v) => paidOf.get(v.id) || []);
    const ran = mine.some((v) => v.done_at);
    const isOver = ran || day.status === 'cancelled' || day.status === 'done' || time(`${day.service_date}T23:59:59Z`) + 12 * HOUR < now;
    return { day, ran, failed: isOver && !ran ? whyFailed(day, mine) : null, // A route with a share that nobody can say yet has no sum.
      crew_cents: ran && paidHere.every((p) => p.crew_cents !== null) ? add(paidHere, (p) => p.crew_cents) : null };
  });
  const earned = tried.filter((one) => one.crew_cents).map((one) => one.crew_cents);
  const failed = tried.filter((one) => one.failed);
  const whyRoutes = [...count(failed.map((one) => one.failed))].map(([why, routes]) => ({ why, text: WHY[why], routes })).sort((a, b) => b.routes - a.routes);
  const crewsRefused = [...count(refusals.filter((r) => !r.visit_id).map((r) => GATES[r.gate]))].map(([why, times]) => ({ why, text: WHY[why], times }));
  const cost = (repeats) => { const list = costs.filter((one) => one.repeats === repeats); const kinds = [...new Set(list.map((one) => one.kind))]; return { cents: add(list, (one) => one.cents), lines: kinds.map((kind) => ({ kind, text: COSTS[kind], cents: add(list.filter((one) => one.kind === kind), (one) => one.cents) })) }; };
  const total = add(minutes, (one) => one.minutes);
  return {
    homes: small ? null : reached.length, small, stages, between,
    homes_lost: small ? { ...shown(0), homes: null, homes_text: 'not shown', why: [] } : { ...shown(lost.length), why: hidden(lost.length) ? [] : reasons(count(lost)) },
    routes: { tried: tried.length, ran: tried.filter((one) => one.ran).length, failed: failed.length, open: tried.length - failed.length - tried.filter((one) => one.ran).length, why: whyRoutes, refused: crewsRefused, opened_again: days.filter((day) => day.repeat).length,
      crew_median_cents: earned.length < LEAST.routes ? null : Math.round(median(earned)), lost_cents: add(losses, (one) => one.cents) },
    minutes: { total, per_route: tried.length ? Math.round((total / tried.length) * 10) / 10 : null, on_cases: add(minutes.filter((one) => one.of === 'case'), (one) => one.minutes), text: 'Minutes that staff wrote down. What nobody wrote down isn\'t in it.' },
    costs: { repeats: cost(true), once: cost(false), text: costs.length ? 'What staff wrote down. The two are never added up.' : 'Nobody has written down any cost.' },
    text: small ? `Fewer than ${LEAST.homes} homes in this time, so nothing about homes is shown.` : `${reached.length} homes and ${tried.length} ${tried.length === 1 ? 'route' : 'routes'}.`,
  };
}

// ── Reading ────────────────────────────────────────────────────

const keyOf = (salt, value) => crypto.createHmac('sha256', salt).update(String(value)).digest('hex').slice(0, 24);
const inParts = async (ids, where, read) => {
  if (!ids.length) return [];
  const { data, error } = await store.inParts(ids, 50, read);
  if (error) throw store.unavailable(where, error);
  return data;
};
/** All rows of a list of ids, however many each has. */
const everyOf = async (ids, where, query) => {
  const parts = [];
  for (let i = 0; i < ids.length; i += 100) parts.push(ids.slice(i, i + 100));
  return (await Promise.all(parts.map((some) => clock.everyRow(() => query(some), where)))).flat();
};

/** GET /api/admin/street-days/journey?from&to: days by their own date, wishes by when they were made. */
async function read({ from, to } = {}, now = Date.now()) {
  const good = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) && DateTime.fromISO(value).isValid;
  if (!good(from)) throw invalid('Pick the first day.', 'from');
  if (!good(to) || to < from) throw invalid('Pick the last day, after the first.', 'to');
  if (DateTime.fromISO(to).diff(DateTime.fromISO(from), 'days').days > MOST_DAYS) throw invalid('Pick a year at most.', 'to');
  const zone = rules.DEFAULT_TIMEZONE;
  const [start, end] = [DateTime.fromISO(from, { zone }).toUTC().toISO(), DateTime.fromISO(to, { zone }).plus({ days: 1 }).toUTC().toISO()];
  const [days, asked, wanted] = await Promise.all([
    clock.everyRow(() => supabaseAdmin.from('CrewDay').select('id, status, service_date, confirmed_at, cancel_reason, cancelled_by, repeat_of, pilot').eq('kind', 'offer').not('status', 'in', `(${rules.NOT_OPENED.join(',')})`).gte('service_date', from).lte('service_date', to), 'journey_days'),
    clock.everyRow(() => supabaseAdmin.from('CrewDay').select('id, status, created_at, request_home_id').eq('kind', 'request').gte('created_at', start).lt('created_at', end), 'journey_requests'),
    clock.everyRow(() => supabaseAdmin.from('CrewDayInterest').select('id, request_id, address_key, created_at, request:request_id(status)').gte('created_at', start).lt('created_at', end), 'journey_interest'),
  ]);
  const ids = days.map((day) => day.id);
  const [visits, events, homesAsked, offers, costs] = await Promise.all([
    everyOf(ids, 'journey_visits', (some) => supabaseAdmin.from('CrewDayBooking').select('id, crew_day_id, address_key, status, cancel_reason, cancelled_at, price_cents, option_id, created_at, done_at, paid_at').in('crew_day_id', some).neq('status', 'unverified')),
    everyOf(ids, 'journey_events', (some) => supabaseAdmin.from('CrewDayEvent').select('id, crew_day_id, booking_id, kind, data, created_at').in('crew_day_id', some).in('kind', ['quote_sent', 'quote_accepted', 'hold_placed', 'case_minutes', KINDS.refused])),
    inParts([...new Set(asked.map((r) => r.request_home_id).filter(Boolean))], 'journey_homes', (some) => supabaseAdmin.from('Home').select('id, address, address2, city, zipcode').in('id', some)),
    inParts([...new Set([...asked.map((r) => r.id), ...wanted.map((w) => w.request_id)])], 'journey_offers', (some) => supabaseAdmin.from('CrewDayProposal').select('request_id, created_at').in('request_id', some).order('created_at').limit(1000)),
    clock.everyRow(() => supabaseAdmin.from('CrewDayEvent').select('id, data').eq('kind', KINDS.cost).gte('data->>date', from).lte('data->>date', to), 'journey_costs'),
  ]);
  const addresses = [...new Set(visits.map((v) => v.address_key).filter(Boolean))];
  const paid = visits.filter((v) => v.paid_at).map((v) => v.id);
  const [reservedAnywhere, payments, exposure] = await Promise.all([
    inParts(addresses, 'journey_again', (some) => supabaseAdmin.from('CrewDayBooking').select('address_key, quote_accepted_at').in('address_key', some).not('quote_accepted_at', 'is', null).in('status', rules.COMMITTED).limit(1000)),
    everyOf(paid, 'journey_payments', (some) => supabaseAdmin.from('Payment').select('id, gig_id, sold_type, fee_pct, tip_cents, payment_status, amount_processing_fee, amount_total, amount_to_payee, amount_platform_fee, refunded_amount, transfer_completed_at, stripe_transfer_id, metadata').in('metadata->>crew_day_booking_id', some).not('captured_at', 'is', null)),
    ids.length ? require('./paidRoutes').exposure() : { losses: [] },
  ]);
  // Drawn anew each time and forgotten: the keys can't be compared with those of another answer.
  const salt = crypto.randomBytes(32);
  const homeKey = (address, id) => keyOf(salt, address ? `a|${address}` : `v|${id}`);
  const addressOf = new Map(homesAsked.map((home) => [String(home.id), rules.addressKey({ line: home.address2 ? `${home.address}, ${home.address2}` : home.address, city: home.city, zip: home.zipcode })]));
  const firstOffer = offers.reduce((map, o) => (map.has(o.request_id) && map.get(o.request_id) <= o.created_at ? map : map.set(o.request_id, o.created_at)), new Map());
  const eventAt = (kind) => events.filter((e) => e.kind === kind && e.booking_id).reduce((map, e) => (map.get(e.booking_id) <= e.created_at ? map : map.set(e.booking_id, e.created_at)), new Map());
  const [quoted, accepted, held] = ['quote_sent', 'quote_accepted', 'hold_placed'].map(eventAt);
  const { keptOf } = require('./money');
  const mine = new Set(ids);
  return { from, to, ...tally({
    now, days: days.map((d) => ({ id: d.id, status: d.status, service_date: d.service_date, confirmed_at: d.confirmed_at, cancel_reason: d.cancel_reason, cancelled_by: d.cancelled_by, repeat: Boolean(d.repeat_of) })),
    visits: visits.map((v) => ({ id: v.id, home: homeKey(v.address_key, v.id), day_id: v.crew_day_id, status: v.status, ended: String(v.cancel_reason || '').split('|')[0], cancel_reason: String(v.cancel_reason || '').split('|')[0], ended_at: v.cancelled_at, created_at: v.created_at, priced: v.price_cents !== null, offered_at: v.price_cents === null ? null : quoted.get(v.id) || v.created_at,
      reserved_at: accepted.get(v.id) || null, held_at: held.get(v.id) || null, done_at: v.done_at, paid_at: v.paid_at })),
    wishes: [...asked.map((r) => ({ home: homeKey(addressOf.get(String(r.request_home_id)), r.id), at: r.created_at, request: r.status, offered_at: firstOffer.get(r.id) || null })), ...wanted.map((w) => ({ home: homeKey(w.address_key, w.id), at: w.created_at, request: w.request?.status, offered_at: firstOffer.get(w.request_id) || null }))],
    later: reservedAnywhere.map((b) => ({ home: homeKey(b.address_key), reserved_at: b.quote_accepted_at })), payments: payments.map((p) => ({ visit_id: p.metadata.crew_day_booking_id, sent_at: p.transfer_completed_at, crew_cents: p.refunded_amount >= p.amount_total ? 0 : keptOf(p).net })),
    refusals: events.filter((e) => e.kind === KINDS.refused).map((e) => ({ visit_id: e.booking_id, day_id: e.crew_day_id, gate: e.data.gate })),
    minutes: [...events.filter((e) => e.kind === 'case_minutes').map((e) => ({ of: 'case', minutes: e.data.minutes })), ...days.flatMap((d) => ['support_minutes', 'outreach_minutes'].map((key) => ({ of: key, minutes: Number(d.pilot?.[key]) || 0 })))],
    costs: costs.map((e) => ({ kind: e.data.kind, cents: e.data.cents, repeats: e.data.repeats === true })), losses: exposure.losses.filter((one) => mine.has(one.day_id)),
  }) };
}

// ── Keeping what nothing else records ──────────────────────────

const idOf = (...parts) => { const h = crypto.createHash('sha256').update(parts.join('|')).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
/**
 * A gate turned a home or a crew away: `gate` is money, people or product. Once a day for each, however often they try. Never throws, and nobody
 * waits for it: a refusal is a refusal, whether it could be written down or not.
 */
async function refused({ day, booking = null, gate }) {
  try {
    if (!Object.hasOwn(GATES, gate)) throw new Error(`no gate is called ${gate}`);
    const { error } = await supabaseAdmin.from('CrewDayEvent').upsert([{ id: idOf(KINDS.refused, day.id, booking?.id || 'crew', gate, rules.todayIn(rules.DEFAULT_TIMEZONE)), crew_day_id: day.id, booking_id: booking?.id || null, actor_role: 'system', kind: KINDS.refused, visible_to: 'operator', data: { gate } }], { onConflict: 'id', ignoreDuplicates: true });
    if (error) throw new Error(error.message);
  } catch (err) {
    require('../../utils/logger').warn('crewDay.gate_refusal_unsaved', { crewDayId: day?.id, error: err.message });
  }
}

/** POST /api/admin/street-days/costs { request_id, kind, cents, repeats, date }: one that Pantopus had. The same request twice is one, and with something else in it it is refused. */
async function addCost(userId, body = {}) {
  if (!Object.hasOwn(COSTS, body.kind || '')) throw invalid('Pick what it was for.', 'kind');
  if (!Number.isInteger(body.cents) || body.cents < 1 || body.cents > 10000000) throw invalid('Enter an amount, up to $100,000.', 'cents');
  if (typeof body.repeats !== 'boolean') throw invalid('Say whether it comes back or was paid once.', 'repeats');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.date || '')) || !DateTime.fromISO(body.date).isValid || body.date > rules.todayIn(rules.DEFAULT_TIMEZONE)) throw invalid('Pick the day it was paid.', 'date');
  if (!/^[0-9a-f-]{36}$/i.test(String(body.request_id || ''))) throw invalid('Refresh this page and try again.', 'request_id');
  const { data: day, error } = await supabaseAdmin.from('CrewDay').select('id').eq('kind', 'offer').order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw store.unavailable(KINDS.cost, error);
  if (!day) throw new CrewDayError(409, 'NO_DAY', 'There is no Crew Day yet to keep it with.');
  const id = idOf(KINDS.cost, userId, body.request_id);
  const said = { kind: body.kind, cents: body.cents, repeats: body.repeats, date: body.date };
  const { error: unsaved } = await supabaseAdmin.from('CrewDayEvent').upsert([{ id, crew_day_id: day.id, actor_user_id: userId, actor_role: 'operator', kind: KINDS.cost, visible_to: 'operator', data: said }], { onConflict: 'id', ignoreDuplicates: true });
  if (unsaved) throw store.unavailable(KINDS.cost, unsaved);
  const { data: there, error: unread } = await supabaseAdmin.from('CrewDayEvent').select('data').eq('id', id).maybeSingle();
  if (unread || !there) throw store.unavailable(KINDS.cost, unread);
  if (Object.keys(said).some((key) => there.data[key] !== said[key])) throw new CrewDayError(409, 'ALREADY_ADDED', 'This was already written down with something else in it. Refresh the page, and add the other one as a new cost.');
  return { added: true };
}

module.exports = { LEAST, STAGES, WHY, COSTS, tally, read, refused, addCost };
