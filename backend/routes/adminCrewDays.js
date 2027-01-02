/**
 * Pantopus's Crew Day pages (services/crewDay/admin.js), at /api/admin/street-days: /api/admin/crew-days is the older page
 * for days run by hand (households and payment links by crew). Admin accounts only.
 */

const express = require('express');

const verifyToken = require('../middleware/verifyToken');
const { requireAdmin } = verifyToken;
const { answer } = require('../services/crewDay/http');
const admin = require('../services/crewDay/admin');
const days = require('../services/crewDay/days');
const changes = require('../services/crewDay/changes');
const problems = require('../services/crewDay/problems');
const caseFile = require('../services/crewDay/caseFile');
const requests = require('../services/crewDay/requests');
const matching = require('../services/crewDay/matching');
const line = require('../services/crewDay/line');
const store = require('../services/crewDay/store');
const paidRoutes = require('../services/crewDay/paidRoutes');
const payouts = require('../services/crewDay/payouts');
const people = require('../services/crewDay/people');
const photoOut = require('../services/crewDay/photoOut');
const bookings = require('../services/crewDay/bookings');
const { CrewDayError } = require('../services/crewDay/rules');
const teams = require('../services/crewDay/teams');
const pilot = require('../services/crewDay/pilot');
const proof = require('../services/crewDay/proof');
const economics = require('../services/crewDay/economics');
const alarms = require('../services/crewDay/alarms');
const duty = require('../services/crewDay/duty');
const checks = require('../services/crewDay/checks');
const trials = require('../services/crewDay/trials');
const switches = require('../services/crewDay/switches');
const funds = require('../services/crewDay/funds');
const sponsors = require('../services/crewDay/sponsors');

const router = express.Router();
router.use(verifyToken, requireAdmin);
const crewId = (req) => { if (!/^[0-9a-f-]{36}$/i.test(req.params.businessId)) throw new CrewDayError(404, 'NOT_FOUND', 'We couldn\'t find that crew.'); return req.params.businessId.toLowerCase(); };

router.get('/', answer('admin_list', (req) => admin.list(String(req.query.tab || 'waiting'), { userId: req.user.id, find: typeof req.query.find === 'string' && req.query.find.trim() ? req.query.find : null })));
router.post('/', answer('admin_prepare', async (req) => ({ id: (await admin.prepare(req.user.id, req.body)).id }), 201));
// Money at risk, and whether anything new is taken. Before '/:id', which would read it as a day.
router.get('/exposure', answer('admin_exposure', async () => ({ ...await paidRoutes.exposure(), pilot: pilot.configured() })));
// What Crew Days leave Pantopus, each part apart. For staff alone.
router.get('/economics', answer('admin_economics', (req) => economics.ofStretch(req.query)));
router.get('/:id/economics', answer('admin_economics_day', (req) => economics.ofDay(req.params.id)));
router.get('/visits/:id/minutes', answer('admin_minutes', async (req) => ({ minutes: await economics.minutesPage(req.params.id) })));
router.post('/visits/:id/minutes', answer('admin_minutes_add', async (req) => ({ minutes: await economics.addMinutes(req.params.id, req.user.id, req.body || {}) })));
// When each crew is paid out: its routes and why each counts or doesn't, and what a person decided.
router.get('/payouts', answer('admin_payouts', () => payouts.list()));
router.get('/payouts/:businessId', answer('admin_payouts_crew', async (req) => ({ crew: await payouts.pageOf(crewId(req)) })));
router.post('/payouts/:businessId/review', answer('admin_payouts_review', async (req) => ({ crew: await payouts.review(crewId(req), req.user.id, req.body || {}) })));
router.post('/payouts/:businessId/hold', answer('admin_payouts_hold', async (req) => ({ crew: await payouts.hold(crewId(req), req.user.id, req.body || {}) })));
// The checks of money, journey and risk (services/crewDay/checks.js). 404 until each is there.
// The pilot's order of routes, and what staff write down between them (services/crewDay/trials.js).
// Every switch in one list, to read (services/crewDay/switches.js).
router.get('/switches', answer('admin_switches', async () => switches.page()));
// A home's bank took its payment back before the visit was paid: the card pays, or nobody does (services/crewDay/debits.js, decide).
router.post('/visits/:id/bank-returned', answer('admin_bank_returned', async (req) => {
  const booking = await require('../services/crewDay/debits').decide(req.params.id, req.user.id, req.body || {});
  const people = await admin.households([booking]);
  return { visit: await admin.whole(booking, await store.getDay(booking.crew_day_id), people.get(String(booking.household_user_id)), { userId: req.user.id, staff: await caseFile.staff() }) };
}));
// A credit that no card takes, of a crew's plan or a sponsor (services/crewDay/funds.js). 404 while both are off.
router.get('/credits/to-settle', answer('admin_credits', () => funds.unsettled()));
router.post('/credits/:creditId/settled', answer('admin_credit_settled', (req) => funds.settle(req.params.creditId, req.user.id, req.body || {})));
// A sponsor's money for one day (services/crewDay/sponsors.js). 404 until its switch is on. Staff write down what the bank did.
router.get('/sponsors', answer('admin_sponsors', () => sponsors.list()));
router.post('/sponsors', answer('admin_sponsor_new', (req) => sponsors.create(req.user.id, req.body || {})));
router.get('/sponsors/:sponsorId', answer('admin_sponsor', (req) => sponsors.page(req.params.sponsorId)));
router.get('/sponsors/:sponsorId/report', answer('admin_sponsor_report', (req) => sponsors.report(req.params.sponsorId)));
router.post('/sponsors/:sponsorId/paid', answer('admin_sponsor_paid', (req) => sponsors.paid(req.params.sponsorId, req.user.id, req.body || {})));
router.post('/sponsors/:sponsorId/stop', answer('admin_sponsor_stop', (req) => sponsors.stop(req.params.sponsorId, req.user.id, req.body || {})));
router.post('/sponsors/:sponsorId/finish', answer('admin_sponsor_finish', (req) => sponsors.finish(req.params.sponsorId, req.user.id)));
router.post('/sponsors/:sponsorId/returned', answer('admin_sponsor_returned', (req) => sponsors.returned(req.params.sponsorId, req.user.id, req.body || {})));
router.post('/sponsors/:sponsorId/taken-back', answer('admin_sponsor_taken_back', (req) => sponsors.takenBack(req.params.sponsorId, req.user.id, req.body || {})));
router.post('/sponsors/:sponsorId/credits/:creditId/fraud', answer('admin_sponsor_fraud', (req) => sponsors.fraud(req.params.sponsorId, req.params.creditId, req.user.id, req.body || {})));
router.get('/pilot-steps', answer('admin_pilot_steps', () => trials.page()));
router.post('/pilot-steps', answer('admin_pilot_steps_write', (req) => trials.write(req.user.id, req.body || {})));
router.get('/money-check', answer('admin_money_check', () => checks.moneyPage()));
router.post('/money-check/cause', answer('admin_money_cause', (req) => checks.moneyCause(req.user.id, req.body || {})));
router.post('/money-check/confirm', answer('admin_money_confirm', (req) => checks.moneyConfirm(req.user.id, req.body || {})));
router.get('/journey', answer('admin_journey', (req) => checks.journey({ from: req.query.from, to: req.query.to })));
router.post('/costs', answer('admin_cost', (req) => checks.addCost(req.user.id, req.body || {})));
router.get('/risk', answer('admin_risk', () => checks.risk()));
// It writes nothing. A POST because staff may type the company's own figures, which must not stand in an address or in a log.
router.post('/what-if', answer('admin_what_if', (req) => checks.whatIf(req.body || {})));
router.post('/exposure/review', answer('admin_exposure_review', (req) => paidRoutes.review(req.user.id, req.body || {})));
// Pantopus's yes to homes a mile apart, for one team (services/crewDay/teams.js).
router.put('/teams/:teamId/far', answer('admin_team_far', (req) => teams.setFar(req.params.teamId, req.user.id, req.body || {})));
// Who is woken, and until when nobody has it.
router.get('/alarms', answer('admin_alarms', () => alarms.page()));
router.post('/alarms/test', answer('admin_alarm_test', (req) => alarms.test(req.user.id)));
router.post('/alarms/:id/take', answer('admin_alarm_take', (req) => alarms.take(req.params.id, req.user.id)));
// Who was given an address, second tries, private links, and the route's people. Never what was given.
router.post('/links/again', answer('admin_link_again', (req) => people.linkAgain(req.user.id, req.body || {})));
router.get('/visits/:id/people', answer('admin_people', (req) => people.page(req.params.id, req.user.id)));
router.post('/visits/:id/tries/:tryId/reveal', answer('admin_reveal', (req) => people.reveal(req.params.id, req.params.tryId, req.user.id, req.body || {})));
router.post('/visits/:id/links/off', answer('admin_links_off', (req) => people.linksOff(req.params.id, req.user.id, req.body || {})));
// One street's request: its homes as A, B, C and the crews that could be asked.
router.get('/requests/:id', answer('admin_request_read', async (req) => ({ request: await matching.page(req.params.id) })));
router.post('/requests/:id', answer('admin_request', async (req) => {
  const staff = { ask_crews: matching.askCrews, tell_homes: matching.tellHomes }[req.body?.action];
  if (staff) return { request: await staff(req.params.id, req.user.id, req.body) };
  await requests.answer(req.params.id, req.user.id, req.body || {});
  return { answered: true };
}));
router.post('/visits/:id/problem', answer('admin_problem', async (req) => {
  const whole = async (visit) => admin.whole(visit, await store.getDay(visit.crew_day_id), (await admin.households([visit])).get(String(visit.household_user_id)), { userId: req.user.id, staff: await caseFile.staff() });
  try {
    const booking = await problems.operatorAction(req.params.id, req.user.id, req.body || {});
    // `repeat_text`: this was sent twice and counted once.
    return { ...(booking.repeat_text ? { repeat_text: booking.repeat_text } : {}), visit: await whole(booking) };
  } catch (err) {
    // Somebody else moved this money first: the answer carries the visit as it is now.
    if (err.now) err.extra = { ...err.extra, ...await bookings.loadBooking(err.now).then(async (now) => ({ visit: await whole(now) })).catch(() => ({})) };
    throw err;
  }
}));
// One photo out of a report that was sent: gone for the home, the crew and every link. The file stays, for staff alone.
router.post('/visits/:id/photos/take-out', answer('admin_photo_out', async (req) => {
  const booking = await bookings.loadBooking(req.params.id);
  const day = booking && await store.getDay(booking.crew_day_id, { kind: 'offer' });
  if (!day) throw new CrewDayError(404, 'NOT_FOUND', 'We couldn\'t find that visit.');
  await photoOut.takeOut(day, booking, { userId: req.user.id, side: 'operator' }, { path: req.body?.path });
  return admin.detail(day.id, req.user.id);
}));
// Whether a card's hold still covers this visit. Nothing here charges anything.
router.get('/visits/:id/proof', answer('admin_proof', async (req) => ({ proof: await proof.page(req.params.id) })));
router.post('/visits/:id/proof/tell', answer('admin_proof_tell', (req) => proof.tell(req.params.id, req.user.id)));
router.post('/visits/:id/proof/reached', answer('admin_proof_reached', (req) => proof.reached(req.params.id, req.user.id, req.body || {})));
// A home in line before the others, for a reason that stays on record. It takes no place from anybody.
router.post('/visits/:id/line', answer('admin_line', async (req) => ({ line: await line.act(req.params.id, req.user.id, req.body || {}) })));
router.get('/:id', answer('admin_day', (req) => admin.detail(req.params.id, req.user.id)));
router.post('/:id/review', answer('admin_review', async (req) => {
  await days.review(req.params.id, req.user.id, { approve: req.body?.approve === true, note: req.body?.note });
  return admin.detail(req.params.id, req.user.id);
}));
// Who at Pantopus is on duty for a paid day of the pilot, first and backup.
router.post('/:id/duty', answer('admin_duty', async (req) => { const day = await duty.act(req.params.id, req.user.id, req.body || {}); return { duty: await duty.forDay(day) }; }));
router.post('/:id/cancel', answer('admin_cancel', async (req) => {
  await changes.cancelDay(req.params.id, req.user.id, { reason: req.body?.reason, byOperator: true });
  return admin.detail(req.params.id, req.user.id);
}));
router.patch('/:id/pilot', answer('admin_pilot', async (req) => ({ pilot: await admin.notePilot(req.params.id, req.body) })));

module.exports = router;
