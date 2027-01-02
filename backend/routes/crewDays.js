/**
 * Crew Day (docs/product/crew-day/README.md), at /api/crew-days: one street invitation, each household's private booking,
 * and the crew's day. Mounted for anyone (the invitation and a guest's first steps), a household (its account, or its
 * private link's token) and the crew (its business team).
 */

const express = require('express');
const multer = require('multer');
const rateLimit = require('express-rate-limit');

const verifyToken = require('../middleware/verifyToken');
const optionalAuth = require('../middleware/optionalAuth');
const { previewLimiter } = require('../middleware/rateLimiter');
const { clientIpKey } = require('../utils/clientIpKey');
const { answer, asHousehold } = require('../services/crewDay/http');
const days = require('../services/crewDay/days');
const bookings = require('../services/crewDay/bookings');
const reads = require('../services/crewDay/reads');
const paymentYes = require('../services/crewDay/paymentYes');
const tries = require('../services/crewDay/tries');
const dayOf = require('../services/crewDay/dayOf');
const money = require('../services/crewDay/money');
const cards = require('../services/crewDay/cards');
const guests = require('../services/crewDay/guests');
const debits = require('../services/crewDay/debits');
const links = require('../services/crewDay/links');
const hearAgain = require('../services/crewDay/hearAgain');
const season = require('../services/crewDay/season');
const seasonPlan = require('../services/crewDay/seasonPlan');
const myStops = require('../services/crewDay/myStops');
const prices = require('../services/crewDay/prices');
const calendars = require('../services/crewDay/calendars');
const teams = require('../services/crewDay/teams');
const walkUp = require('../services/crewDay/walkUp');
const asks = require('../services/crewDay/asks');
const photoOut = require('../services/crewDay/photoOut');
const askDate = require('../services/crewDay/askDate');
const late = require('../services/crewDay/late');
const statement = require('../services/crewDay/statement');
const results = require('../services/crewDay/results');
const grow = require('../services/crewDay/grow');
const packages = require('../services/crewDay/packages');
const guestRating = require('../services/crewDay/guestRating');
const worthIt = require('../services/crewDay/worthIt');
const messages = require('../services/crewDay/messages');
const problems = require('../services/crewDay/problems');
const cases = require('../services/crewDay/cases');
const changes = require('../services/crewDay/changes');
const extras = require('../services/crewDay/extras');
const interest = require('../services/crewDay/interest');
const rules = require('../services/crewDay/rules');
const scopes = require('../services/crewDay/scopes');
const offers = require('../services/crewDay/offers');
const homeSave = require('../services/crewDay/homeSave');
const stops = require('../services/crewDay/stops');
const review = require('../services/crewDay/review');
const paidRoutes = require('../services/crewDay/paidRoutes');
const anotherDay = require('../services/crewDay/anotherDay');
const notices = require('../services/crewDay/notices');
const requests = require('../services/crewDay/requests');
const reservations = require('../services/crewDay/reservations');

const { samePress, forgetPresses } = require('../middleware/samePress');

/**
 * A note, a question or a report that arrives twice within a moment, because its answer was lost: the second gets the first one's answer (../middleware/samePress.js). Never on what takes money, which has
 * its own numbers, nor on a chat message, which somebody may mean twice (one to every home has its own number), and not for a guest's link: that middleware would know a guest by the network alone, and the answer is a private page.
 */
const onceHome = (req, res, next) => (req.user && !req.who?.token ? samePress(req, res, next) : next());

const router = express.Router();
router.use((req, res, next) => { require('../services/crewDay/pool').ready().then(() => next(), () => next()); });
router.use(require('../services/crewDay/photoGone').refuseGone);

const limiter = (name, windowMs, limit) => rateLimit({ windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator: (req) => `crew-day-${name}:${clientIpKey(req)}`,
  message: { error: 'Too many tries from here. Please wait a few minutes and try again.', code: 'TOO_MANY_REQUESTS' } });
const startLimiter = limiter('start', 10 * 60 * 1000, 20);
// Stopping an email goes by its own link: a mail provider's machines send many people's from one address, and none may be lost.
const stopLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `crew-day-stop:${guests.stopsFor(req.params.token || req.body?.token || req.headers['x-crew-day-token']) || clientIpKey(req)}`,
  message: { error: 'Too many tries from here. Please wait a few minutes and try again.', code: 'TOO_MANY_REQUESTS' } });
const codeLimiter = limiter('code', 10 * 60 * 1000, 40);
const privateLimiter = limiter('private', 60 * 1000, 120);
// Asking tells local businesses, so one person asks a few times a day, however often they take it back.
const askLimiter = rateLimit({ windowMs: 24 * 60 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator: (req) => `crew-day-ask:${req.user.id}`,
  message: { error: 'You have asked for a lot of days today. Please try again tomorrow.', code: 'TOO_MANY_REQUESTS' } });

// ── The invitation (no account) ────────────────────────────────

router.get('/public/:code', previewLimiter, optionalAuth, answer('invitation', (req) => reads.invitation(req.params.code, req.user)));
router.post('/public/:code/opened', previewLimiter, answer('opened', async (req) => { await reads.countOpening(req.params.code); return { ok: true }; }));
router.post('/public/:code/quote', previewLimiter, optionalAuth, answer('quote', (req) => bookings.quote(req.params.code, req.body, req.user)));
// The open days a crew chose to be found by, on its page.
router.get('/public/business/:businessId', previewLimiter, optionalAuth, answer('business_days', async (req, res) => { res.set('Cache-Control', 'no-store'); return { days: await reads.forBusiness(req.params.businessId, req.user?.id) }; }));

/** What a household gets back: its page; a guest's comes with its private link's token. */
async function page(booking, { withToken = false, who = null } = {}) {
  const body = await reads.householdPage(booking, null, who);
  return { booking: body, ...(withToken && !booking.household_user_id ? { token: guests.tokenFor(booking) } : {}) };
}

// A question, a price or a place in line. Signed in: the page. Without an account: a code goes to the email address.
router.post('/public/:code/start', startLimiter, optionalAuth, answer('start', async (req, res) => {
  if (!req.user && req.authUnavailable) return res.status(503).json({ error: "We couldn't check your sign-in. Please try again in a moment.", code: 'UNAVAILABLE' });
  const { booking, code_sent: codeSent } = await bookings.start(req.params.code, req.user, req.body || {});
  return codeSent ? { code_sent: codeSent } : page(booking, { who: { userId: req.user?.id } });
}));
router.post('/starts/:id/resend', startLimiter, answer('resend', (req) => bookings.resend(req.params.id)));
router.post('/starts/:id/verify', codeLimiter, answer('verify', async (req) => {
  const { booking, existing } = await bookings.verify(req.params.id, req.body?.code);
  return { ...await page(booking, { withToken: true }), existing };
}));

/** Seeing finished work is being told of it, also when no message got through: the 24 hours start. */
const seen = async (booking) => (review.waits(booking) ? review.start(booking.id, 'opened') : booking);

// ── A household ────────────────────────────────────────────────

// A guest who lost the link. The answer never says whether that address has a visit.
router.post('/link-again', startLimiter, answer('link_again', async (req) => links.again(req.body || {})));
// "Stop these emails": from the page the email leads to, and from a mail app's own button. Looking at a link stops nothing.
const wayOut = (token) => (season.owns(token) ? season : hearAgain);
router.get('/hear-again/stop', privateLimiter, answer('hear_again_read', (req) => wayOut(req.headers['x-crew-day-token']).stopView(req.headers['x-crew-day-token'])));
router.post('/hear-again/stop', stopLimiter, answer('hear_again_stop', (req) => { const token = req.body?.token || req.headers['x-crew-day-token']; return wayOut(token).stop(token); }));
router.post('/hear-again/stop/:token', stopLimiter, answer('hear_again_stop', (req) => wayOut(req.params.token).stop(req.params.token)));
// The private link's own page, by its token alone.
router.get('/private', privateLimiter, asHousehold, answer('private', async (req) => {
  const { booking } = await bookings.householdBooking(guests.idIn(req.who.token), req.who);
  await messages.markRead(booking, 'household');
  return page(await seen(booking), { who: req.who });
}));
router.get('/mine', verifyToken, answer('mine', (req) => reads.mine(req.user.id)));
router.get('/today', verifyToken, answer('today', (req) => reads.today(req.user.id)));

router.use('/visits/:id', privateLimiter, asHousehold);
const visit = (where, fn) => answer(`visit_${where}`, async (req) => {
  // A card that came too late: the refusal has the visit as it is now, with the card it has.
  const done = await fn(req.params.id, req.who, req.body || {}, req).catch(async (err) => {
    if (err.now) err.extra = { ...err.extra, ...await page(err.now, { who: req.who }).catch(() => ({})) };
    throw err;
  });
  const booking = done?.booking || done;
  return { ...await page(booking, { who: req.who }), ...(done?.approve !== undefined ? { approve: done.approve } : {}), ...(done?.try ? { try: done.try } : {}) };
});
/** The same for a tap that takes money: with a number of the app's own it is done once, however often it comes (../services/crewDay/tries.js). */
const tap = (way, where, fn) => router.post(`/visits/:id/${way}`, visit(where, (id, who, body) => tries.run(way, { bookingId: id, who, body }, (said) => fn(id, who, said))));
const own = async (id, who) => bookings.householdBooking(id, who);

router.get('/visits/:id', answer('visit', async (req) => {
  const { booking } = await own(req.params.id, req.who);
  await messages.markRead(booking, 'household');
  return page(await seen(booking), { who: req.who });
}));
router.post('/visits/:id/details', onceHome, visit('details', (id, who, body) => bookings.details(id, who, body)));
router.post('/visits/:id/share-address', visit('share_address', (id, who, body) => bookings.shareAddress(id, who, body)));
// What the crew asked while it works out the price: a photo, the address, or a plain no.
tap('ask-answer', 'ask_answer', async (id, who, body) => { const { booking, day } = await own(id, who); const by = !body.id ? asks.answer : late.askOf(booking)?.id === body.id ? late.answerHome : askDate.askOf(booking)?.id === body.id ? askDate.answerHome : asks.answer; return by(booking, day, who, body); });
// Another day, asked by a home that has reserved. Its visit stays until both said yes.
router.post('/visits/:id/ask-date', onceHome, forgetPresses, visit('ask_date', async (id, who, body) => { const { booking, day } = await own(id, who); return askDate.ask(booking, day, who, body); }));
router.post('/visits/:id/ask-end', onceHome, forgetPresses, visit('ask_end', async (id, who, body) => { const { booking, day } = await own(id, who); return askDate.takeBack(booking, day, who, body); }));
router.post('/visits/:id/messages', visit('message', async (id, who, body) => {
  const { booking, day } = await own(id, who);
  return messages.fromHousehold(day, booking, who, body.text);
}));
router.post('/visits/:id/link-again', onceHome, visit('link_again', async (id, who) => { const { booking, day } = await own(id, who); return links.againFor(booking, day); }));
// Updates to another address: a code goes there first, then the old link is off and the new one's token comes back.
router.post('/visits/:id/email', codeLimiter, visit('email', async (id, who, body) => { const { booking, day } = await own(id, who); return links.askEmail(booking, day, body); }));
router.post('/visits/:id/email-code', codeLimiter, answer('visit_email_code', async (req) => {
  const { booking, day } = await own(req.params.id, req.who);
  return page(await links.confirmEmail(booking, day, req.body || {}), { withToken: true });
}));
router.post('/visits/:id/card-setup', answer('visit_card_setup', async (req) => { const { booking, day } = await own(req.params.id, req.who); return require('../services/crewDay/wallets').setup(booking, day, req.body || {}); }));
// Paying from a bank account in place of the card that is held (../services/crewDay/debits.js). 404 until its switch is on.
router.post('/visits/:id/bank-setup', answer('visit_bank_setup', async (req) => { const { booking, day } = await own(req.params.id, req.who); return debits.setup(booking, day, req.who); }));
router.post('/visits/:id/bank', visit('bank', async (id, who, body) => { const { booking, day } = await own(id, who); return debits.choose(booking, day, who, body); }));
router.post('/visits/:id/bank-off', visit('bank_off', async (id, who, body) => { const { booking, day } = await own(id, who); return debits.off(booking, day, who, body); }));
router.post('/visits/:id/reserve', visit('reserve', (id, who, body) => bookings.reserve(id, who, body)));
tap('card', 'card', bookings.useCard);
tap('pay', 'pay', bookings.payAgain);
// After the household approved a hold with its bank: what Stripe says now.
tap('card-check', 'card_check', async (id, who, said) => {
  const { booking, day } = await own(id, who);
  const now = await paymentYes.mustBeSame(booking, day, said?.shown);
  return rules.asking(now) ? walkUp.checked(now, who) : money.checkCard(id, said?.shown === undefined ? null : now);
});
router.post('/visits/:id/leave', visit('leave', (id, who) => bookings.leave(id, who)));
router.put('/visits/:id/access', visit('access', (id, who, body) => bookings.access(id, who, body)));
router.post('/visits/:id/gate-ready', onceHome, visit('gate_ready', (id, who) => dayOf.gateReady(id, who)));
tap('new-date', 'new_date', changes.answerDate);
// Another open day of the same crew, with the home's own yes (services/crewDay/anotherDay.js). 409 while it is off.
tap('instead', 'instead', async (id, who, body) => {
  const { booking, day } = await own(id, who);
  const done = await anotherDay.move({ booking, day, to: body.code, yes: body.yes, who });
  if (done.moved) await notices.otherDay(day, done.day, done.booking).catch(() => {});
  return { booking: done.booking, approve: done.approve };
});
router.post('/visits/:id/instead-no', visit('instead_no', async (id, who, body) => { const { booking, day } = await own(id, who); await anotherDay.hide({ booking, day, code: body.code, who }); return booking; }));
tap('extra-answer', 'extra_answer', extras.answer);
tap('looks-good', 'looks_good', async (id, who, body) => {
  const { booking, day } = await own(id, who);
  return money.confirm(booking, day, who, body);
});
router.post('/visits/:id/problem', onceHome, forgetPresses, visit('problem', (id, who, body) => problems.report(id, who, body)));
tap('problem-answer', 'problem_answer', cases.answer);
// "Check again" after an answer that got lost: what became of that very tap. A number that never arrived is closed by it.
router.post('/visits/:id/tries/:tryId/settle', answer('visit_try', async (req) => { const { booking, try: became } = await tries.settle(req.params.id, req.who, req.params.tryId); return { ...await page(booking, { who: req.who }), try: became }; }));
router.post('/visits/:id/problem-withdraw', onceHome, forgetPresses, visit('problem_withdraw', (id, who) => cases.withdraw(id, who)));
router.post('/visits/:id/problem-appeal', onceHome, visit('problem_appeal', (id, who, body) => cases.appealByHousehold(id, who, body)));
router.put('/visits/:id/photos', visit('photos', (id, who, body) => bookings.requestPhotos(id, who, body.photo_paths, body.covered === true)));
// How a guest found a paid visit: its own word, for the crew alone.
const rating = (fn) => async (id, who, body) => { const { booking, day } = await own(id, who); return fn(booking, day, body); };
router.put('/visits/:id/rating', visit('rate', rating(guestRating.rate)));
router.delete('/visits/:id/rating', visit('rating_take_back', rating(guestRating.takeBack)));
router.post('/visits/:id/rating-later', visit('rating_later', rating(guestRating.later)));
router.post('/visits/:id/hear-again', visit('hear_again', async (id, who, body) => { const { booking, day } = await own(id, who); return hearAgain.set(booking, day, body); }));
router.post('/visits/:id/reminder', visit('reminder', async (id, who, body) => { const { booking, day } = await own(id, who); return season.set(booking, day, body); }));
router.patch('/visits/:id', visit('remind', async (id, who, body) => { const { booking, day } = await own(id, who); return season.set(booking, day, { on: Boolean(body.remind_next_season) }); }));

// Into the home's shared record, only when asked: who reads it first, then the save.
router.get('/visits/:id/home-save', answer('visit_home_preview', (req) => homeSave.preview(req.params.id, req.who)));
router.post('/visits/:id/home-save', answer('visit_home_save', (req) => homeSave.save(req.params.id, req.who, req.body || {})));

// One photo a request, up to 10 MB (JPEG, PNG or HEIC; kept without its location or camera).
const photoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
const onePhoto = (req, res, next) => photoUpload.single('photo')(req, res, (err) => {
  if (!err) return next();
  const tooBig = err.code === 'LIMIT_FILE_SIZE';
  return res.status(tooBig ? 413 : 400).json({ error: tooBig ? 'This photo is over 10 MB. Try a smaller copy.' : 'Send one photo at a time.', code: tooBig ? 'PHOTO_TOO_LARGE' : 'VALIDATION' });
});
router.post('/visits/:id/uploads', onePhoto, answer('visit_upload', (req) => dayOf.upload(req.params.id, { who: req.who,
  purpose: req.body?.purpose === 'problem' ? 'problem' : 'request', buffer: req.file?.buffer }), 201));
router.post('/visits/:id/uploads/left-out', answer('visit_photo_left_out', (req) => dayOf.leaveOut(req.params.id, { who: req.who, path: req.body?.path })));
// A guest signs in with the same email address and keeps the visit in the account.
router.post('/claim', verifyToken, answer('claim', async (req) => {
  const token = String(req.headers['x-crew-day-token'] || '');
  const { booking } = await bookings.householdBooking(guests.idIn(token), { token });
  return { booking_id: (await guests.claim(booking, req.user)).id };
}));

router.get('/requests/crew/:businessId', verifyToken, answer('request_crew', async (req) => ({ nearby: await reads.forBusiness(req.params.businessId, req.user.id) })));
router.post('/requests', verifyToken, askLimiter, answer('request', async (req) => ({ id: (await requests.create(req.user.id, req.body || {})).id }), 201));
// ── A street's request: the homes that want it, and the crews' offers ──

const requestPage = async (id, userId) => ({ ...await requests.page(id, userId), paid_routes: await paidRoutes.view('household') });
const about = (where, fn) => answer(`request_${where}`, async (req) => { await fn(req.params.id, req.user.id, req.body || {}); return requestPage(req.params.id, req.user.id); });
// What a home is asked for each kind of work. The same for everybody.
router.get('/questions', verifyToken, answer('questions', async () => ({ services: rules.SERVICE_KEYS.map((service) => ({ service, questions: scopes.questions(service) })) })));
// What this work usually costs around a home of one's own. The home stands in the body, so that it is in no address and no log of one.
router.post('/prices', verifyToken, privateLimiter, answer('prices', (req) => prices.usual(req.user.id, req.body || {})));
router.get('/nearby-requests', verifyToken, answer('nearby_requests', async (req) => ({ requests: await interest.nearby(req.user.id) })));
router.get('/requests/:id', verifyToken, about('read', async () => {}));
router.post('/requests/:id/change', verifyToken, about('change', (id, userId, body) => requests.change(id, userId, body)));
router.post('/requests/:id/interest', verifyToken, about('join', (id, userId, body) => interest.join(id, userId, body)));
router.delete('/requests/:id/interest', verifyToken, answer('request_leave', (req) => interest.leave(req.params.id, req.user.id, req.query.home_id || null)));
router.post('/requests/:id/not-interested', verifyToken, answer('request_dismiss', (req) => interest.dismiss(req.params.id, req.user.id)));
router.post('/requests/:id/offers', verifyToken, answer('offer_send', async (req) => ({ offer: await offers.send(req.params.id, req.user.id, req.body || {}) }), 201));

// Reserving before a crew's yes: 404 while it is off (services/crewDay/reservations.js).
const reserving = (where, fn, status = 200) => answer(`reservation_${where}`, async (req) => ({ reservation: await fn(req.params.id, req.user.id, req.body || {}, req) }), status);
router.get('/requests/:id/reservation', verifyToken, reserving('read', (id, userId, _body, req) => reservations.view(id, userId, req.query.home_id || null)));
router.post('/requests/:id/reservation/preview', verifyToken, answer('reservation_preview', async (req) => ({ preview: await reservations.preview(req.params.id, req.user.id, req.body || {}) })));
router.post('/requests/:id/reservation/card-setup', verifyToken, answer('reservation_card', (req) => reservations.cardSetup(req.params.id, req.user.id)));
// With a number of the app's own (`try_id`), a yes is done once however often it comes, and its answer can be asked for (services/crewDay/tries.js).
router.post('/requests/:id/reservation', verifyToken, answer('reservation_make', (req) => reservations.numbered('make', req.params.id, req.user.id, req.body || {}), 201));
router.patch('/requests/:id/reservation', verifyToken, answer('reservation_change', (req) => reservations.numbered('change', req.params.id, req.user.id, req.body || {})));
router.post('/requests/:id/reservation/tries/:tryId/settle', verifyToken, answer('reservation_try', (req) => reservations.settle(req.params.id, req.user.id, (req.body || {}).home_id, req.params.tryId)));
router.delete('/requests/:id/reservation', verifyToken, reserving('leave', (id, userId, _body, req) => reservations.leave(id, userId, req.query.home_id || null)));

/** What a home does with an offer: the whole request comes back. */
const chooses = (where, fn) => answer(`offer_${where}`, async (req) => requestPage(await fn(req.params.id, req.user.id, req.body || {}), req.user.id));
router.post('/offers/:id/choose', verifyToken, chooses('choose', offers.choose));
router.post('/offers/:id/change-mind', verifyToken, chooses('change_mind', offers.changeMind));
router.post('/offers/:id/works', verifyToken, chooses('works', offers.works));
router.post('/offers/:id/recommend', verifyToken, chooses('recommend', offers.recommend));
router.post('/offers/:id/ask-again', verifyToken, chooses('ask_again', offers.askAgain));
// A yes given beforehand: 404 while it is off, and it can be taken back all the same (services/crewDay/yesAhead.js).
router.post('/offers/:id/yes-ahead', verifyToken, answer('offer_yes_ahead', async (req) => ({ offer: await require('../services/crewDay/yesAhead').say(req.params.id, req.user.id, req.body || {}) })));
router.post('/offers/:id/yes-ahead/take-back', verifyToken, answer('offer_yes_back', async (req) => ({ offer: await require('../services/crewDay/yesAhead').takeBack(req.params.id, req.user.id) })));
router.get('/offers/:id/calendar', verifyToken, answer('offer_calendar', (req) => offers.calendar(req.params.id, req.user.id)));
router.post('/offers/:id/withdraw', verifyToken, answer('offer_withdraw', async (req) => ({ offer: await offers.withdraw(req.params.id, req.user.id) })));
router.post('/offers/:id/decline', verifyToken, answer('offer_decline', async (req) => ({ offer: await offers.decline(req.params.id, req.user.id, req.body || {}) })));
router.post('/offers/:id/confirm', verifyToken, answer('offer_confirm', async (req) => ({ crew_day: await reads.crewDay(await offers.confirm(req.params.id, req.user.id, req.body || {}), req.user.id) })));

router.post('/requests/:id/withdraw', verifyToken, answer('request_withdraw', (req) => requests.withdraw(req.params.id, req.user.id)));
router.post('/requests/:id/decline', verifyToken, answer('request_decline', async (req) => { await requests.decline(req.params.id, req.user.id, req.body || {}); return { declined: true }; }));
router.post('/:id/dismiss', verifyToken, answer('dismiss', (req) => bookings.dismiss(req.params.id, req.user.id)));

// ── The crew ───────────────────────────────────────────────────

// A worker's own stops for a phone without a signal, and one of them by itself before anything kept is sent. Reading either leaves no trace.
router.get('/my-stops/:id', verifyToken, answer('my_stop', (req) => myStops.one(req.params.id, req.user.id)));
router.get('/business/:businessId/my-stops', verifyToken, answer('my_stops', async (req) => ({ my_stops: await myStops.forCrew(req.params.businessId, req.user.id) })));
router.get('/business/:businessId', verifyToken, answer('crew_list', (req) => reads.crewList(req.params.businessId, req.user.id)));
router.get('/business/:businessId/grow', verifyToken, answer('crew_grow', (req) => grow.page(req.params.businessId, req.user.id)));
router.get('/business/:businessId/guest-ratings', verifyToken, answer('crew_guest_ratings', (req) => guestRating.forBusiness(req.params.businessId, req.user.id)));
router.get('/business/:businessId/packages/:service', verifyToken, answer('crew_packages', (req) => packages.setup(req.params.businessId, req.user.id, req.params.service)));
// Whether the discount is worth it to the crew: for the form as it stands, or a day that exists. Keeps nothing.
router.post('/business/:businessId/worth', verifyToken, answer('crew_worth_form', (req) => worthIt.ofForm(req.params.businessId, req.user.id, req.body || {})));
// What the crew keeps of a price while it types it: an estimate, before sales tax.
router.post('/business/:businessId/keeps', verifyToken, answer('crew_keeps', (req) => statement.keepsOf(req.params.businessId, req.user.id, req.body || {})));
router.get('/business/:businessId/results/seasons', verifyToken, answer('crew_seasons', (req) => results.seasons(req.params.businessId, req.user.id)));
router.get('/business/:businessId/results', verifyToken, answer('crew_results', (req) => results.list(req.params.businessId, req.user.id, req.query.before)));
// A crew's plan for the season (services/crewDay/seasonPlan.js). 404 until its switch is on.
router.get('/business/:businessId/season-plan', verifyToken, answer('season_plan', (req) => seasonPlan.page(req.params.businessId, req.user.id, Date.now(), req.query.day_id)));
router.post('/business/:businessId/season-plan/pause', verifyToken, answer('season_plan_pause', (req) => seasonPlan.act(req.params.businessId, req.user.id, 'pause', req.body || {})));
router.post('/business/:businessId/season-plan/resume', verifyToken, answer('season_plan_resume', (req) => seasonPlan.act(req.params.businessId, req.user.id, 'resume', req.body || {})));
router.put('/business/:businessId/season-plan/days/:dayId', verifyToken, answer('season_plan_day', (req) => seasonPlan.setDay(req.params.businessId, req.params.dayId, req.user.id, req.body || {})));
router.get('/business/:businessId/season-plan/cycles/:cycleId', verifyToken, answer('season_plan_cycle', async (req) => ({ statement: await seasonPlan.statement(req.params.businessId, req.params.cycleId, req.user.id) })));
router.get('/business/:businessId/season-plan/cycles/:cycleId/statement.csv', verifyToken, answer('season_plan_file', async (req, res) => {
  const file = require('../services/crewDay/seasonStatement').csvOf(await seasonPlan.statement(req.params.businessId, req.params.cycleId, req.user.id));
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.name}"`, 'Cache-Control': 'no-store' });
  res.send(file.text);
}));
router.get('/business/:businessId/jobs', verifyToken, answer('crew_jobs', (req) => days.jobsOn(req.params.businessId, req.user.id, req.query.date, req.query)));
// Google and Outlook calendars of a crew (services/crewDay/calendars.js): from when to when somebody is busy, and nothing else.
router.post('/calendars/finish', verifyToken, answer('calendar_finish', (req) => calendars.finish(req.user.id, req.body || {})));
router.get('/business/:businessId/calendars', verifyToken, answer('calendars', (req) => calendars.page(req.params.businessId, req.user.id)));
router.post('/business/:businessId/calendars', verifyToken, answer('calendar_begin', (req) => calendars.begin(req.params.businessId, req.user.id, req.body || {})));
router.post('/business/:businessId/calendars/:calendarId/refresh', verifyToken, answer('calendar_refresh', (req) => calendars.refresh(req.params.businessId, req.user.id, req.params.calendarId)));
router.delete('/business/:businessId/calendars/:calendarId', verifyToken, answer('calendar_disconnect', (req) => calendars.disconnect(req.params.businessId, req.user.id, req.params.calendarId)));
// Several teams of one crew (services/crewDay/teams.js): who and what each has, and its schedule. Each write answers the page.
router.get('/business/:businessId/teams', verifyToken, answer('teams', (req) => teams.page(req.params.businessId, req.user.id)));
router.get('/business/:businessId/schedule', verifyToken, answer('teams_schedule', (req) => teams.schedule(req.params.businessId, req.user.id, req.query)));
for (const what of ['teams', 'equipment', 'barriers']) {
  router.post(`/business/:businessId/${what}`, verifyToken, answer(`${what}_add`, (req) => teams.save(what, req.params.businessId, req.user.id, req.body || {}), 201));
  router.patch(`/business/:businessId/${what}/:thingId`, verifyToken, answer(`${what}_change`, (req) => teams.save(what, req.params.businessId, req.user.id, req.body || {}, req.params.thingId)));
  router.delete(`/business/:businessId/${what}/:thingId`, verifyToken, answer(`${what}_remove`, (req) => teams.remove(what, req.params.businessId, req.user.id, req.params.thingId)));
}
router.get('/business/:businessId/templates', verifyToken, answer('templates', async (req) => ({ templates: await days.templatesOf(req.params.businessId, req.user.id) })));
router.put('/business/:businessId/templates/:service', verifyToken, answer('template_save', async (req) => ({ template: await days.saveTemplate(req.params.businessId, req.user.id, req.params.service, req.body || {}) })));
router.delete('/business/:businessId/templates/:service', verifyToken, answer('template_remove', (req) => days.removeTemplate(req.params.businessId, req.user.id, req.params.service)));
router.post('/', verifyToken, answer('create', async (req) => reads.crewDay((await days.create(req.user.id, req.body || {})).id, req.user.id), 201));

const crewDay = (where, fn) => answer(`crew_${where}`, async (req) => {
  const extra = await fn(req.params.id, req.user.id, req.body || {});
  return { ...(extra?.sent !== undefined || extra?.invited !== undefined || extra?.moved !== undefined ? { result: extra } : {}), crew_day: await reads.crewDay(req.params.id, req.user.id) };
});
router.put('/:id/walk-ups', verifyToken, crewDay('walk_ups', async (id, userId, body) => { await walkUp.setSwitch(id, userId, body); }));
router.get('/:id/past-customers', verifyToken, answer('past_customers', (req) => hearAgain.list(req.params.id, req.user.id)));
router.get('/:id/crew', verifyToken, answer('crew_day', (req) => reads.crewDay(req.params.id, req.user.id)));
// Every dollar of the day by home, for whoever may see money there, and the same as a file.
// How a day went, with what it cost the crew: its own word, for the crew alone.
router.get('/:id/worth', verifyToken, answer('crew_worth', (req) => worthIt.ofDay(req.params.id, req.user.id)));
router.get('/:id/result', verifyToken, answer('crew_result', (req) => results.ofDay(req.params.id, req.user.id)));
router.put('/:id/own-costs', verifyToken, answer('own_costs', async (req) => results.ofDay(await results.setCosts(req.params.id, req.user.id, req.body || {}), req.user.id)));
router.get('/:id/statement', verifyToken, answer('crew_statement', async (req) => ({ statement: (await statement.read(req.params.id, req.user.id)).statement })));
router.get('/:id/statement.csv', verifyToken, answer('crew_statement_file', async (req, res) => {
  const file = statement.csvOf(await statement.read(req.params.id, req.user.id));
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.name}"`, 'Cache-Control': 'no-store' });
  res.send(file.text);
}));
router.patch('/:id', verifyToken, crewDay('edit', (id, userId, body) => days.edit(id, userId, body)));
router.post('/:id/open', verifyToken, crewDay('open', (id, userId, body) => days.openDay(id, userId, body)));
router.post('/:id/confirm', verifyToken, crewDay('confirm', (id, userId, body) => days.confirmEarly(id, userId, body)));
router.post('/:id/cancel', verifyToken, crewDay('cancel', (id, userId, body) => changes.cancelDay(id, userId, { reason: body.reason, byOperator: false })));
router.post('/:id/propose-dates', verifyToken, samePress, crewDay('propose_dates', (id, userId, body) => changes.proposeDates(id, userId, body)));
router.post('/:id/message-all', verifyToken, crewDay('message_all', (id, userId, body) => messages.toEveryone(id, userId, body)));
router.post('/:id/invite-chosen', verifyToken, crewDay('invite_chosen', (id, userId, body) => hearAgain.inviteChosen(id, userId, body)));
router.post('/:id/invite-past', verifyToken, crewDay('invite_past', (id, userId) => hearAgain.invite(id, userId)));
router.post('/:id/route/order', verifyToken, crewDay('route_order', (id, userId, body) => dayOf.order(id, userId, body)));
router.post('/:id/running-late', verifyToken, samePress, crewDay('running_late', (id, userId, body) => dayOf.runningLate(id, userId, body)));

const home = (where, fn) => answer(`home_${where}`, async (req) => {
  await fn(req.params.id, req.user.id, req.body || {});
  return { home: await reads.crewHomePage(req.params.id, req.user.id) };
});
router.get('/homes/:id', verifyToken, home('read', async () => {}));
router.post('/homes/:id/messages', verifyToken, home('message', async (id, userId, body) => {
  const { booking, day } = await bookings.crewBooking(id, userId);
  return messages.fromCrew(day, booking, userId, body.text);
}));
router.post('/homes/:id/quote', verifyToken, home('quote', (id, userId, body) => bookings.sendQuote(id, userId, body)));
router.post('/homes/:id/ask', verifyToken, samePress, forgetPresses, home('ask', async (id, userId, body) => { const { booking, day } = await bookings.crewBooking(id, userId, 'profile.edit'); return asks.ask(booking, day, userId, body); }));
router.post('/homes/:id/ask-end', verifyToken, samePress, forgetPresses, home('ask_end', async (id, userId, body) => { const { booking } = await bookings.crewBooking(id, userId, 'profile.edit'); return asks.takeBack(booking, body); }));
router.post('/homes/:id/ask-date-answer', verifyToken, samePress, home('ask_date_answer', async (id, userId, body) => { const { booking, day } = await bookings.crewBooking(id, userId); return askDate.answerCrew(booking, day, userId, body); }));
router.post('/homes/:id/decline', verifyToken, home('decline', (id, userId, body) => bookings.declineHome(id, userId, body)));
router.post('/homes/:id/release', verifyToken, home('release', (id, userId, body) => bookings.release(id, userId, body)));
router.post('/homes/:id/extra', verifyToken, samePress, forgetPresses, home('extra', (id, userId, body) => extras.propose(id, userId, body)));
router.post('/homes/:id/extra/price', verifyToken, answer('extra_price', (req) => extras.priceOf(req.params.id, req.user.id, req.body || {})));
router.post('/homes/:id/extra-note', verifyToken, samePress, home('extra_note', (id, userId, body) => extras.tell(id, userId, body)));
router.delete('/homes/:id/extra', verifyToken, forgetPresses, home('extra_withdraw', (id, userId) => extras.withdraw(id, userId)));
router.post('/homes/:id/propose-dates', verifyToken, samePress, home('propose_dates', (id, userId, body) => changes.proposeForHome(id, userId, body)));
router.post('/homes/:id/on-the-way', verifyToken, home('on_the_way', (id, userId, body) => dayOf.onTheWay(id, userId, body)));
router.post('/homes/:id/here', verifyToken, home('here', (id, userId) => dayOf.here(id, userId)));
router.post('/homes/:id/skip', verifyToken, home('skip', (id, userId) => dayOf.skip(id, userId)));
router.post('/homes/:id/access-restored', verifyToken, home('access_restored', (id, userId) => dayOf.accessRestored(id, userId)));
router.post('/homes/:id/start', verifyToken, home('start', (id, userId) => dayOf.startWork(id, userId)));
router.post('/homes/:id/cant-get-in', verifyToken, home('cant_get_in', (id, userId, body) => dayOf.cantGetIn(id, userId, body)));
router.post('/homes/:id/stop', verifyToken, samePress, forgetPresses, answer('home_stop', async (req) => {
  const { booking, sent } = await stops.stop(req.params.id, req.user.id, req.body || {});
  // A stop never waits for its photos. Without some of them it says so, in the words both phones show.
  if (req.photosLeftOut && sent.taken !== 'again') sent.text = `${sent.text} ${require('../services/crewDay/photoGone').leftOutText(req.photosLeftOut, Boolean(booking?.started_at))}`;
  // Whoever is off the route by now reads the answer to the stop, not the home.
  return { home: booking ? await reads.crewHomePage(req.params.id, req.user.id) : null, stop_sent: sent };
}));
router.post('/homes/:id/stop-report', verifyToken, samePress, home('stop_report', (id, userId, body) => stops.report(id, userId, body)));
router.post('/homes/:id/resume', verifyToken, samePress, forgetPresses, home('resume', (id, userId) => stops.resume(id, userId)));
router.post('/homes/:id/existing-damage', verifyToken, samePress, home('existing_damage', (id, userId, body) => stops.existingDamage(id, userId, body)));
// Writes nothing: what the crew found, set against the package that was agreed.
router.post('/homes/:id/scope', verifyToken, answer('home_scope', (req) => packages.found(req.params.id, req.user.id, req.body || {})));
router.post('/homes/:id/done', verifyToken, home('done', (id, userId, body) => dayOf.markDone(id, userId, body)));
router.post('/homes/:id/problem-answer', verifyToken, samePress, home('problem_answer', (id, userId, body) => cases.propose(id, userId, body)));
router.post('/homes/:id/problem-done', verifyToken, samePress, home('problem_done', (id, userId, body) => cases.returned(id, userId, body)));
router.post('/homes/:id/problem-appeal', verifyToken, samePress, home('problem_appeal', (id, userId, body) => cases.appealByCrew(id, userId, body)));
// A face seen too late: one photo of a report that was sent. The same for staff in ./adminCrewDays.js.
router.post('/homes/:id/photos/take-out', verifyToken, home('photo_out', async (id, userId, body) => { const { booking, day } = await bookings.crewBooking(id, userId); return photoOut.takeOut(day, booking, { userId, side: 'crew' }, body); }));
router.post('/homes/:id/uploads/left-out', verifyToken, answer('home_photo_left_out', (req) => dayOf.leaveOut(req.params.id, { crewUserId: req.user.id, path: req.body?.path })));
router.post('/homes/:id/uploads', verifyToken, onePhoto, answer('home_upload', (req) => dayOf.upload(req.params.id, { crewUserId: req.user.id, purpose: ['extra', 'answer'].includes(req.body?.purpose) ? req.body.purpose : 'done', buffer: req.file?.buffer }), 201));

module.exports = router;
