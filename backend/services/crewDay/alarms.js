'use strict';

/**
 * Who is woken when something can't wait, and what happens until somebody has it (docs/product/crew-day/README.md).
 *
 *  - These page and nothing else: `safety`, a day that lost one of its two people or both after it was decided (`cover`, `no_cover`),
 *    `pause_failed`, `wrong_charge` and `money_deadline`. They are read every minute
 *    from what is recorded anyway, so a server that stopped or restarted misses none.
 *  - The page carries the kind, the case number and a link that needs a staff sign-in. Never a name, an address, a street, an
 *    amount, anybody's words or a photo: it is read on a lock screen, and it lies with another company.
 *  - One page for one problem. Its record has an id made from the problem itself, so two servers can't both write it, and the
 *    same key goes with every try. It is closed once the case is taken in our own queue or is settled.
 *  - Two services at the paging company, since each has one time after which it calls the backup: five minutes for an emergency
 *    (`safety`, `cover`, `no_cover`), ten for urgent money (the other three). A test goes to both, and both have to be heard.
 *  - Whoever presses "I have it" on the phone hasn't taken it here: after those minutes everybody on staff hears it too.
 *  - When it can't be sent it is tried again every minute, staff hear it at once another way, and nothing new is paid for until
 *    one goes through. Accepted means that the service took it, never that a person heard it.
 *  - Off is never silent: without a key or the founder's switch no paid day opens, and staff's page says why.
 *
 * Settings, the founder's: CREW_DAY_ALARMS=on, CREW_DAY_ALARM_KEY for emergencies and CREW_DAY_ALARM_KEY_MONEY for urgent money, two
 * different keys. Outside production ALERTS_ENABLED=true as well.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const alerting = require('../alertingService');
const again = require('./again');
const clock = require('./clock');
const rules = require('./rules');
const store = require('./store');

const { CrewDayError } = rules;
const RULES = { required: true, zone: 'America/Los_Angeles' };
const RECORD = 'alarm';
const HOUR = 60 * 60 * 1000;
const KINDS = { safety: 'Crew Day safety', cover: 'Crew Day with one person on duty', no_cover: 'Crew Day with nobody on duty', pause_failed: 'Crew Day pause failed', wrong_charge: 'Crew Day wrong charge', money_deadline: 'Crew Day money deadline', test: 'TEST Crew Day alarm' };
const SERVICES = {
  emergency: { key: 'CREW_DAY_ALARM_KEY', name: 'emergencies', minutes: 5, test: 'TEST Crew Day emergency alarm' },
  money: { key: 'CREW_DAY_ALARM_KEY_MONEY', name: 'urgent money', minutes: 10, test: 'TEST Crew Day money alarm' },
};
const keyFor = (service) => String(process.env[SERVICES[service].key] || '').trim();
/** Which service a record goes to. A test says it itself. */
const serviceOf = (data) => data.service || (['safety', 'cover', 'no_cover'].includes(data.alarm) ? 'emergency' : 'money');
const titleOf = (data) => (data.alarm === 'test' && data.service ? SERVICES[data.service].test : KINDS[data.alarm]);
const TEST_GOOD_MS = 24 * HOUR;
const CHARGE_AHEAD_MS = 2 * HOUR;
const HOLD_LEFT_MS = 6 * HOUR;
// Another server is trying this very one.
const TRYING_MS = 45 * 1000;
const FIRST_LOOK_MS = 60 * 1000;
// Closing a page is tried this long; the service closes nothing by itself.
const CLOSE_FOR_MS = 24 * HOUR;

const nowIso = () => new Date().toISOString();
const money = () => require('./money');
const caseNo = (booking) => require('./caseFile').numberOf(booking);
const linkOf = (no) => rules.webUrl(`/app/admin/crew-days?find=${no}`);

// ── Whether it works ───────────────────────────────────────────

/** What the alarms lack besides their switch, or null. */
function lacks() {
  const without = Object.keys(SERVICES).filter((service) => !keyFor(service));
  if (without.length) return `There is no key for the paging service: ${without.map((service) => SERVICES[service].name).join(' and ')}.`;
  if (keyFor('emergency') === keyFor('money')) return 'Emergencies and urgent money need two different keys.';
  // The sender has to take the key it is given, or both would go to one service.
  if (alerting.takesRoutingKey !== true) return 'The alarms can\'t be sent to two services yet.';
  if (process.env.ALERTS_ENABLED === 'false' || (process.env.NODE_ENV !== 'production' && process.env.ALERTS_ENABLED !== 'true')) return 'Alerts are switched off on this server.';
  return null;
}
/** Why nobody could be woken as things are set, or null. */
const offBecause = () => (String(process.env.CREW_DAY_ALARMS || '').trim() !== 'on' ? 'The founder hasn\'t switched the alarms on.' : lacks());
const isOpen = (row) => !row.data.closed_at;
async function rowsOf(filter) {
  const { data, error } = await filter(supabaseAdmin.from('CrewDayEvent').select('id, crew_day_id, booking_id, actor_user_id, data, created_at').eq('kind', RECORD)).order('created_at', { ascending: false }).limit(200);
  if (error) throw store.unavailable('alarms', error);
  return data;
}
/** { ok, tested, why, last_test }. `why` is a sentence for staff: null when everything works. What can't be read counts as not working. */
async function readiness() {
  if (!RULES.required) return { ok: true, tested: true, why: null, last_test: null };
  const off = offBecause();
  if (off) return { ok: false, tested: false, why: off, last_test: null };
  const [open, tests] = await Promise.all([rowsOf((q) => q.is('data->>closed_at', null)), rowsOf((q) => q.eq('data->>alarm', 'test'))]);
  const stuck = open.find((row) => row.data.tried_at && !row.data.accepted_at && !row.data.taken_at && !row.data.over_at);
  if (stuck) return { ok: false, tested: false, why: `An alarm couldn't be sent since ${rules.formatTime(stuck.created_at, RULES.zone)}.`, last_test: tests[0] || null };
  const unheard = Object.keys(SERVICES).filter((service) => !tests.some((row) => row.data.service === service && row.data.taken_at && row.data.accepted_at && Date.now() - Date.parse(row.data.taken_at) < TEST_GOOD_MS));
  const why = unheard.length === 1 ? `Nobody has taken a test alarm for ${SERVICES[unheard[0]].name} in the last 24 hours.` : unheard.length ? 'Nobody has taken a test alarm in the last 24 hours.' : null;
  return { ok: true, tested: !unheard.length, why, last_test: tests[0] || null };
}
/** A paid day opens, or takes homes that join today, only when somebody heard a test within a day. */
async function mustBeTested() {
  const now = await readiness();
  if (!now.ok || !now.tested) throw new CrewDayError(409, 'PAID_ROUTES_PAUSED', 'Pantopus isn\'t ready to take new paid days right now. You can save a draft and try again later.');
}

// ── What pages ─────────────────────────────────────────────────

const urgentOf = (booking) => require('./stops').urgent(booking);
const owner = (booking) => booking.proposal?.case?.owner || null;
/** Somebody took the case since this began. Whoever had it before for something else hasn't heard of this. */
const takenSince = (booking, at) => Boolean(owner(booking)) && Date.parse(owner(booking).at) >= Date.parse(at);

/** Up to when the end of a hold can't wait: six hours, and in the night six hours after the next staffed morning begins. */
function holdLimit(now) {
  const at = DateTime.fromMillis(now, { zone: RULES.zone });
  const morning = at.startOf('day').plus({ hours: 8 });
  const night = at < morning ? morning : at.hour >= 20 ? morning.plus({ days: 1 }) : null;
  return (night ? night.toMillis() : now) + HOLD_LEFT_MS;
}

/** Dates that were decided and lost somebody since, while a home still waits for its visit or the crew is at one: one home of each, for its case number. */
async function uncovered(now) {
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*').eq('kind', 'offer').in('status', ['open', 'in_progress']).not('pilot->duty', 'is', null).limit(200);
  if (error) throw store.unavailable('alarm_duty', error);
  const lost = (data || []).flatMap((day) => Object.entries(day.pilot.duty).filter(([date, duty]) => duty.decided_at && !duty.off_at && date >= rules.todayIn(day.timezone, new Date(now)))
    .map(([date, duty]) => ({ day, date, away: [duty, duty.backup].filter((one) => one?.withdrawn_at || !one?.accepted_at) }))).filter(({ away }) => away.length);
  if (!lost.length) return [];
  const rowsOf = await store.bookingsByDay(lost.map(({ day }) => day.id));
  return lost.flatMap(({ day, date, away }) => {
    const [booking] = (rowsOf.get(String(day.id)) || []).filter((b) => b.service_date === date && rules.ON_ROUTE.includes(b.status) && !b.missed_at).sort((a, b) => String(a.id).localeCompare(String(b.id)));
    return booking ? [{ booking, gone: away.length, key: `duty:${date}:${day.pilot.duty[date].lost_at}` }] : [];
  });
}

/** Everything that pages at this moment: [{ kind, booking, began }]. `began` tells one problem at a home from the next. */
async function found(now = Date.now()) {
  const problems = () => supabaseAdmin.from('CrewDayBooking').select('*');
  const [open, unpaid, late, disputes] = await Promise.all([
    clock.everyRow(() => problems().eq('problem_status', 'open'), 'alarm_cases'),
    clock.everyRow(() => problems().eq('status', 'done').or('problem_status.is.null,problem_status.neq.open'), 'alarm_unpaid'),
    require('./stops').lateOpen(),
    clock.everyRow(() => supabaseAdmin.from('Payment').select('id, dispute_id, dispute_status, metadata').eq('payment_status', 'disputed').is('dispute_evidence_submitted_at', null).not('metadata->>crew_day_booking_id', 'is', null), 'alarm_disputes')]);
  const known = new Map([...open, ...unpaid].map((b) => [String(b.id), b]));
  const missing = [...new Set([...late.keys(), ...disputes.map((p) => String(p.metadata.crew_day_booking_id))])].filter((id) => !known.has(id));
  const { data: others, error } = await store.inParts(missing, 100, (some) => problems().in('id', some));
  if (error) throw store.unavailable('alarm_homes', error);
  for (const b of others) known.set(String(b.id), b);

  const list = [];
  const add = (kind, booking, began) => list.push({ kind, booking, began: String(began) });
  for (const b of open) {
    const began = b.proposal?.stop?.at || b.problem_opened_at;
    if (urgentOf(b) && !takenSince(b, began)) add('safety', b, began);
  }
  for (const [id, events] of late) {
    const b = known.get(id);
    if (b && !takenSince(b, events[0].created_at)) add('safety', b, `late:${events[0].id}`);
  }
  // Money that a report should have stopped, a minute after it was made: tried once more here, and then it pages.
  const paused = open.filter((b) => ['paid', 'refunded'].includes(b.status) && now - Date.parse(b.problem_opened_at) > FIRST_LOOK_MS);
  const paid = await money().paymentsOf(paused);
  const runs = (b) => (paid.get(String(b.id)) || []).some((p) => p.captured_at && !p.transfer_completed_at && !['refunded_full', 'transferred', 'disputed'].includes(p.payment_status) && String(p.payout_after) !== 'infinity');
  for (const b of paused.filter(runs)) {
    // eslint-disable-next-line no-await-in-loop -- rare
    const stopped = await money().pausePayout(b).catch((err) => { logger.error('crewDay.alarm_pause', { bookingId: b.id, error: err.message }); return false; });
    if (!stopped && !takenSince(b, b.problem_opened_at)) add('pause_failed', b, b.problem_opened_at);
  }
  // A charge within two hours that something speaks against, though no case holds it.
  for (const b of unpaid.filter((one) => one.charge_due_at && Date.parse(one.charge_due_at) - now < CHARGE_AHEAD_MS)) {
    const agreed = (b.line_items || []).reduce((sum, item) => sum + (item.price_cents || 0), 0);
    if (late.has(String(b.id)) || agreed !== b.price_cents) add('wrong_charge', b, b.charge_due_at);
  }
  const limit = holdLimit(now);
  for (const b of [...open, ...unpaid]) {
    const ends = Date.parse(again.endsAt(b));
    if (!(ends > now - 24 * HOUR && ends <= limit)) continue; // eslint-disable-line no-continue
    // With a time to charge before its hold ends, nothing has to happen.
    const waits = b.problem_status === 'open' ? !owner(b) : !b.charge_due_at || Date.parse(b.charge_due_at) >= ends;
    if (waits) add('money_deadline', b, new Date(ends).toISOString());
  }
  for (const { booking, key, gone } of await uncovered(now)) add(gone > 1 ? 'no_cover' : 'cover', booking, key);
  // When the bank wants its answer isn't kept anywhere, so it counts as soon, but wakes nobody at night.
  const hour = DateTime.fromMillis(now, { zone: RULES.zone }).hour;
  if (hour >= 8 && hour < 20) {
    for (const p of disputes) {
      const b = known.get(String(p.metadata.crew_day_booking_id));
      if (b && !owner(b)) add('money_deadline', b, p.dispute_id || p.id);
    }
  }
  return list;
}

// ── One page for one problem ───────────────────────────────────

/** The same id for the same problem on every server: the second to write it finds that it is there. */
function idOf(...parts) {
  const h = crypto.createHash('sha256').update(parts.join('|')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const keyOf = (kind, no) => `crew-day:${kind}:${no}`;
async function write(id, dayId, bookingId, data, userId = null) {
  const { data: mine, error } = await supabaseAdmin.from('CrewDayEvent').upsert({ id, crew_day_id: dayId, booking_id: bookingId, actor_user_id: userId, actor_role: userId ? 'operator' : 'system', kind: RECORD, visible_to: 'operator', data }, { onConflict: 'id', ignoreDuplicates: true }).select('id');
  if (error) throw store.unavailable('alarm_write', error);
  return mine.length > 0;
}
/** Changes a record from what it was read as. Null when another server was first. */
async function change(row, fields) {
  const at = nowIso();
  const as = supabaseAdmin.from('CrewDayEvent').update({ data: { ...row.data, ...fields, changed_at: at } }).eq('id', row.id);
  const { data, error } = await (row.data.changed_at ? as.eq('data->>changed_at', row.data.changed_at) : as.is('data->>changed_at', null)).select('id, crew_day_id, booking_id, data, created_at').maybeSingle();
  if (error) throw store.unavailable('alarm_change', error);
  return data;
}
/** The other ways, once for each reason: an email and a notice with a push to everybody on staff. */
async function tellStaff(row, reason) {
  const what = `${titleOf(row.data)}, ${row.data.case_no}`;
  const [title, body] = reason === 'not_sent' ? ['The alarm didn\'t go out', `${what}. Nobody was called. We try again every minute.`] : ['Nobody has taken this yet', `${what}. Take the case here, then nobody else is called.`];
  await require('./notices').alarm({ title, body, link: `/app/admin/crew-days?find=${row.data.case_no}`, id: row.id, reason });
}

/** The next step of one record: send it, say that nobody has it, or close it. `there`: whether the problem still is. */
async function step(given, there, now = Date.now()) {
  let row = given;
  const { data } = row;
  if (!data.over_at && !data.taken_at && !there) {
    row = await change(row, { over_at: nowIso() });
    if (!row) return;
  }
  if (row.data.over_at || row.data.taken_at) {
    if (data.trying_at && now - Date.parse(data.trying_at) < TRYING_MS) return;
    const mine = await change(row, { trying_at: nowIso() });
    if (!mine) return;
    const ended = Date.parse(row.data.taken_at || row.data.over_at);
    // Never sent: there is nothing to close.
    const result = mine.data.tried_at ? await alerting.resolvePagerDutyAlert({ dedup_key: mine.data.key, routing_key: keyFor(serviceOf(mine.data)) }) : 'accepted';
    await change(mine, { trying_at: null, close_result: result, ...(result === 'accepted' || now - ended > CLOSE_FOR_MS ? { closed_at: nowIso() } : {}) });
    return;
  }
  if (!data.accepted_at) {
    if (data.trying_at && now - Date.parse(data.trying_at) < TRYING_MS) return;
    const mine = await change(row, { trying_at: nowIso(), tried_at: nowIso(), tries: (data.tries || 0) + 1 });
    if (!mine) return;
    const { pagerDuty: result } = await alerting.sendAlert({ severity: alerting.SEVERITY.CRITICAL, title: titleOf(data), message: data.case_no, metadata: { kind: data.alarm, case: data.case_no, link: linkOf(data.case_no) }, dedup_key: data.key, routing_key: keyFor(serviceOf(data)), report: true });
    const accepted = result === 'accepted';
    // Taken while it was being sent: that stands, and the next step closes it.
    const fresh = (await rowsOf((q) => q.eq('id', row.id)))[0];
    const after = fresh && await change(fresh, { trying_at: null, last_result: result, ...(accepted ? { accepted_at: nowIso() } : {}), ...(accepted || fresh.data.told_not_sent ? {} : { told_not_sent: nowIso() }) });
    if (!accepted) logger.error('crewDay.alarm_not_sent', { alarmId: row.id, kind: data.alarm, result });
    if (after && !accepted && !fresh.data.told_not_sent) await tellStaff(after, 'not_sent');
    return;
  }
  if (!data.told_untaken && now - Date.parse(data.accepted_at) >= SERVICES[serviceOf(data)].minutes * 60 * 1000 && await change(row, { told_untaken: nowIso() })) await tellStaff(row, 'untaken');
}

let running = null;
/** Every minute, and at once after an urgent stop. */
async function run({ now = Date.now() } = {}) {
  if (offBecause()) return { alarms_open: 0 };
  // One look at a time on this server; what came meanwhile is seen by the next.
  if (running) return running;
  running = (async () => {
    const list = await found(now);
    for (const { kind, booking, began } of list) {
      const no = caseNo(booking);
      await write(idOf(kind, booking.id, began), booking.crew_day_id, booking.id, { alarm: kind, key: keyOf(kind, no), case_no: no }); // eslint-disable-line no-await-in-loop -- few
    }
    const there = new Set(list.map(({ kind, booking, began }) => idOf(kind, booking.id, began)));
    const open = await rowsOf((q) => q.is('data->>closed_at', null));
    // Each by itself: a slow one doesn't keep the next from being sent.
    await Promise.all(open.map((row) => step(row, row.data.alarm === 'test' || there.has(row.id), now).catch((err) => logger.error('crewDay.alarm_step', { alarmId: row.id, error: err.message }))));
    return { alarms_open: open.length };
  })().finally(() => { running = null; });
  return running;
}
/** Right after something urgent was written. The clock comes by anyway. */
const soon = () => { setImmediate(() => run().catch((err) => logger.error('crewDay.alarm_soon', { error: err.message }))); };

// ── Staff ──────────────────────────────────────────────────────

const time = (iso) => (iso ? rules.formatDeadline(iso, RULES.zone) : null);
function view(row, names) {
  const d = row.data;
  const status = d.taken_at ? 'taken' : d.over_at ? 'over' : d.accepted_at ? 'waits' : d.tried_at ? 'not_sent' : 'new';
  const took = d.taken_at && d.accepted_at ? Math.max(0, Math.round((Date.parse(d.taken_at) - Date.parse(row.created_at)) / 60000)) : null;
  const text = { taken: `Taken by ${names.get(String(d.taken_by)) || 'staff'} ${time(d.taken_at)}${took === null ? '' : `, after ${took} ${took === 1 ? 'minute' : 'minutes'}`}.`, over: `Settled ${time(d.over_at)}.`,
    waits: `Sent ${time(d.accepted_at)}. The service has it. Nobody has it here yet.`, not_sent: `It didn't go out. Tried ${d.tries} ${d.tries === 1 ? 'time' : 'times'}, last ${time(d.tried_at)}.`, new: 'It goes out now.' }[status];
  return { id: row.id, kind: d.alarm, title: titleOf(d), service: serviceOf(d), backup_after_minutes: SERVICES[serviceOf(d)].minutes, case_no: d.case_no, booking_id: row.booking_id, status, text, at_text: time(row.created_at), can_take: status !== 'taken' && status !== 'over', tries: d.tries || 0 };
}
/** GET /api/admin/street-days/alarms */
async function page() {
  const [ready, rows] = await Promise.all([readiness(), rowsOf((q) => q)]);
  const names = new Map((await require('./caseFile').staff()).map((one) => [String(one.id), one.name]));
  const shown = [...rows.filter(isOpen), ...rows.filter((row) => !isOpen(row)).slice(0, 20)].map((row) => view(row, names));
  return { on: !offBecause(), ready: ready.ok && ready.tested, why: ready.why, take_text: 'Take the case here, then nobody else is called.', open: shown.filter((one) => one.can_take), past: shown.filter((one) => !one.can_take),
    last_test: ready.last_test ? view(ready.last_test, names) : null };
}
/** POST /alarms/test: one to each service, the whole way, marked as a test. */
async function test(userId) {
  const off = offBecause();
  if (off) throw new CrewDayError(409, 'ALARMS_OFF', off);
  const { data: day, error } = await supabaseAdmin.from('CrewDay').select('id').eq('kind', 'offer').order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw store.unavailable('alarm_day', error);
  if (!day) throw new CrewDayError(409, 'NOTHING_TO_TEST', 'Save a Crew Day as a draft first. The test is kept with it.');
  await Promise.all(Object.keys(SERVICES).map(async (service) => {
    const id = crypto.randomUUID();
    const no = `TEST-${id.slice(0, 4).toUpperCase()}`;
    await write(id, day.id, null, { alarm: 'test', service, key: keyOf(`test-${service}`, no), case_no: no }, userId);
    await step((await rowsOf((q) => q.eq('id', id)))[0], true);
  }));
  return page();
}
/** POST /alarms/:id/take: this person has it. An open case is taken with it. */
async function take(id, userId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw new CrewDayError(404, 'NOT_FOUND', 'We couldn\'t find that alarm.');
  for (let left = 4; ; left -= 1) {
    /* eslint-disable no-await-in-loop -- the next try only when the clock wrote in between */
    const [row] = await rowsOf((q) => q.eq('id', id));
    if (!row) throw new CrewDayError(404, 'NOT_FOUND', 'We couldn\'t find that alarm.');
    if (row.data.taken_at || row.data.over_at) break;
    if (row.booking_id) {
      const booking = await money().readBooking(row.booking_id);
      if (booking?.problem_status === 'open') await require('./caseFile').take(booking, await store.getDay(booking.crew_day_id), userId);
    }
    if (await change(row, { taken_at: nowIso(), taken_by: userId })) break;
    if (left <= 1) throw store.unavailable('alarm_take', new Error('it kept changing'));
    /* eslint-enable no-await-in-loop */
  }
  soon();
  return page();
}

module.exports = { RULES, KINDS, lacks, readiness, mustBeTested, holdLimit, found, run, soon, page, test, take };
