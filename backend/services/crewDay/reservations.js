'use strict';

/**
 * Reserving before a crew has said yes (docs/product/crew-day/README.md). Off, and never in the pilot.
 *
 *   CREW_DAY_RESERVE_FIRST=on   a home of a pooled street says once: this crew and day, this work, this total, this card
 *   CREW_DAY_MATCH_ME=on        with two to five alternatives, of which Pantopus may take one and no other
 *
 *  - RESERVED ISN'T FUNDED. The card is saved, nothing is held, and no page says more than that.
 *  - One home has one reservation for a kind of work, is in one trip at a time and gets one visit from it. The database keeps that,
 *    whoever comes second (supabase/migrations, "crew_day_reservations").
 *  - A home agrees to exact words for each alternative: crew, day, work, total, when its card is held and charged. An offer's terms never
 *    change, so a yes is always to exactly these. The visit that comes of it takes those words and their time over as they are.
 *  - When the crew's day opens, each reservation becomes a visit by the very steps a home's own tap takes (./bookings.js, place): room
 *    for money first, then the place. One that can't stays reserved with its other alternatives.
 *  - Switched off while homes wait: none of them gets a visit by itself. They can leave with their street, and the clock ends the rest.
 *  - When it ends its card is forgotten in the same step. Thirty days later the rest is deleted.
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const cards = require('./cards');
const fits = require('./fits');
const interest = require('./interest');
const pilot = require('./pilot');
const pool = require('./pool');
const publicly = require('./publicly');
const rules = require('./rules');
const store = require('./store');
const streetBlocks = require('./streetBlocks');
const switches = require('./switches');

const { CrewDayError } = rules;
const DAY_MS = 24 * 60 * 60 * 1000;
const MOST = 5;
const KEPT_DAYS = 60;
const SOON_DAYS = 53;
const GONE_DAYS = 30;
// An assignment whose day opened and that isn't a visit yet belongs to a run under way, or to one that died.
const TAKING_MS = 3 * 60 * 1000;
const WORDS_MOST = 600;
// What a home agrees to says that its card is held 24 hours before the visit, or from 36 on once enough homes are in: no visit comes of it later than that.
const LATEST_HOURS = 24;
const tooNear = (day) => rules.hoursUntil(day.service_date, day.window_start, day.timezone) < LATEST_HOURS;
/** A day that isn't open yet: it is being opened, or Pantopus looks at it first. */
const WAITING = ['draft', 'pending_review'];
const CHANGED = 'The crew changed this day, so your reservation for it ended. Nothing was charged.';
/** What a home reads whose last day went while its crew does come, to others. */
const lasts = (text) => `${text} Nothing was charged, and your card is forgotten. Your request stays open.`;
// A block lies between the two. Neither is told of it.
const GONE = lasts('The day you picked isn\'t possible for your home any more.');
const LATER = 'reservation_told_later';
// Another server, or a bank, is at it: whoever comes second leaves it, and the clock looks again.
const LEFT_TO_CLOCK = ['HOLD_UNSURE', 'CHANGED'];
// A change that was cut in half is given this long to be sent again.
const UNFINISHED_MS = 10 * 60 * 1000;
const LIVE = ['open', 'assigned', 'visit'];
const OVER = 'reservation_over';
const NO_TABLE = ['42P01', 'PGRST205'];

const nowIso = () => new Date().toISOString();
const bookings = () => require('./bookings');
const offers = () => require('./offers');
const notices = () => require('./notices');
const tripGroups = () => require('./tripGroups');
const tries = () => require('./tries');
const yesAhead = () => require('./yesAhead');
const refuse = (code, message, extra) => new CrewDayError(409, code, message, extra);
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, { field });
const notFound = () => new CrewDayError(404, 'NOT_FOUND', "We couldn't find that request.");
const failed = (error, where) => (/CREW_DAY_FULL/.test(error?.message) ? refuse('DAY_FULL', 'This day is full.') : /CREW_DAY_HOME_COUNTED/.test(error?.message) ? refuse('HAS_VISIT', 'This home has a visit for this work already.')
  : /CREW_DAY_(OFFER_OVER|ALREADY_ASSIGNED|NOT_ASSIGNED)/.test(error?.message) ? refuse('OFFER_ENDED', 'This offer has ended.') : store.unavailable(where, error));

const isOn = (request) => switches.on('reserve_first') && pool.isPooled(request);
const mayMatch = () => switches.on('match_me');
const FRAME = { this_crew: 'Reserve me with this crew on this day, and with no other.', match_me: 'Pantopus may put me with one of these crews and days, and with no other.' };
const PERMISSION = () => require('./steps').PERMISSION;
const CANCEL_TEXT = 'Leave free any time before the crew starts the work.';
const FREE = 'Nothing is held or charged now. I can leave free until the crew starts the work.';

// ── Reading ────────────────────────────────────────────────────

/** A home that asked for the work itself and joined a neighbor's request too is one home: it wants the months of both. */
function onceEach(homes) {
  const each = new Map();
  for (const home of homes) {
    const known = each.get(String(home.home_id));
    if (known) known.months = [...new Set([...(known.months || []), ...(home.months || [])])];
    else each.set(String(home.home_id), { ...home });
  }
  return [...each.values()];
}
/** Places left on each offer that is with its crew as a group. While a yes from beforehand opens it, as many as that yes named. */
async function placesOf(list) {
  const checking = list.filter((offer) => tripGroups().isGroup(offer));
  const taken = await Promise.all(checking.map(async (offer) => (await waitingFor(offer.id)).filter(({ reservation }) => reservation.status === 'assigned').length));
  return new Map(checking.map((offer, i) => [String(offer.id), (require('./yesAhead').pressingFor(offer) || offer.capacity) - taken[i]]));
}
/** This person's homes on the street, and every offer to it: { request, homes, list: [{ offer, asked }], facts, paid }. */
async function about(requestId, userId) {
  const request = await store.getDay(requestId, { kind: 'request' });
  if (!request || !switches.on('reserve_first')) throw notFound();
  const street = await pool.street(request);
  const homes = onceEach(await pool.homesOf(street, userId));
  if (!homes.length) throw notFound();
  const rows = await offers().rowsOf(street.map((one) => one.id));
  // A crew across a block isn't there for this home (./streetBlocks.js).
  const blocks = await streetBlocks.between([userId], [...rows.values()].flat().map((offer) => offer.business_user_id));
  const askedOf = new Map(street.map((one) => [String(one.id), one]));
  const list = [...rows].flatMap(([id, some]) => some.filter((offer) => !blocks.has(userId, offer.business_user_id)).map((offer) => ({ offer, asked: askedOf.get(String(id)) })));
  const [facts, paid, places] = await Promise.all([store.crewFacts(list.map(({ offer }) => offer.business_user_id)), require('./paidRoutes').view('household'), placesOf(list.map(({ offer }) => offer))]);
  const once = new Set();
  // What can't be read is no promise.
  for (const { offer, asked } of list) if (await yesAhead().atOnce(offer, asked).catch(() => false)) once.add(String(offer.id)); // eslint-disable-line no-await-in-loop -- the few that have such a yes
  return { request, homes, list, facts, paid, places, once };
}

/** The alternatives a home's newest yes is about. One of an older yes, left by a change that was cut in half, is none. */
const current = (reservation) => (reservation.options || []).filter((o) => Date.parse(o.consent_at) === Date.parse(reservation.consent_at));
/** The reservation of a home for a kind of work that isn't deleted yet, the live one before the ended, with its alternatives. By address: a home is one, whoever lives there. */
async function ofHomes(keys, service) {
  if (!keys.length) return new Map();
  const { data, error } = await supabaseAdmin.from('CrewDayReservation').select('*, options:CrewDayReservationOption!CrewDayReservationOption_reservation_id_fkey(*)').in('address_key', keys).eq('service', service).order('created_at');
  // A database from before the table has no reservation of anybody.
  if (error && NO_TABLE.includes(error.code) && !switches.on('reserve_first')) return new Map();
  if (error) throw store.unavailable('reservation_read', error);
  const map = new Map();
  for (const row of data) {
    const one = { ...row, options: current(row) };
    if (!map.has(one.address_key) || map.get(one.address_key).status === 'ended') map.set(one.address_key, one);
  }
  return map;
}
/** Whether this home has a visit for this work that isn't over. */
async function hasVisit(addressKey, service, exceptReservation = null) {
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').select('id, reservation_id, day:crew_day_id!inner(service)').eq('address_key', addressKey).eq('day.service', service).in('status', ['booked', 'new_dates', 'on_the_way', 'done', 'payment_failed']).limit(5);
  if (error) throw store.unavailable('reservation_visit', error);
  return data.some((b) => !exceptReservation || String(b.reservation_id) !== String(exceptReservation));
}

const priceable = (offer) => (offer.price_options || []).filter((one) => !one.needs_look && one.price_cents);
/** The prices this home's own answers don't speak against. */
const forHome = (offer, home, service) => priceable(offer).filter((option) => !fits.against(home.fit, option, service));
/** A date the crew may offer when it rains. The home chooses it then, or cancels free. */
function rainFor(offer) {
  const rain = offers().rainOf(offer);
  return { rain_date: rain, rain_text: rain ? `If it rains, the crew can offer ${rain.date_text}, ${rain.window_text}. You choose it then, or cancel free. Nothing moves by itself.` : null };
}
const quoteOf = (offer, optionId, addOnIds) => bookings().priceFor(offer, optionId, addOnIds);
const whenText = (offer) => `${rules.formatDay(offer.service_date, { long: true })}, ${rules.formatWindow(offer.window_start, offer.window_end)}`;
const nameOf = (facts, offer) => facts.get(String(offer.business_user_id))?.name || 'The crew';
const needsText = (offer) => (offer.commitment !== 'conditional' ? 'Comes for one home' : offer.min_homes ? `Goes ahead with ${offer.min_homes} homes` : 'Goes ahead once enough work is booked on this street.');

/** Why this home can't reserve this offer, or null. `kept`: offers it has agreed to whose day is open by now and still takes it. */
function whyNot({ offer, asked }, home, { facts, paid, places, kept = new Set() }) {
  if (kept.has(String(offer.id))) return null;
  // With its crew as a group: a home may still reserve a place that is left, and is on the day once the crew says yes.
  if (offers().standing(offer) === 'chosen') {
    if (!(places.get(String(offer.id)) > 0)) return 'This day has all the homes it can take for now.';
  } else if (offers().standing(offer) !== 'pending') return 'This offer has ended.';
  if (!pool.reaches(offer, asked, home)) return 'This offer doesn\'t reach your home, or isn\'t in a month you asked for.';
  if (!paid.open) return paid.text;
  const taken = pilot.within(paid, 'household', { ...offers().dayOf(offer, asked), status: 'draft' });
  if (!taken.open && !pilot.onlyDuty({ ...offers().dayOf(offer, asked), status: 'draft' })) return taken.text;
  if (!facts.get(String(offer.business_user_id))?.payouts_enabled) return pool.CLOSED_TEXT;
  if (!forHome(offer, home, asked.service).length) return 'The crew prices your home first.';
  if (!offers().fitsNow(offer, asked.timezone)) return 'It is too late for this day: homes and the crew need time to answer.';
  return null;
}

/** What this home agreed to whose day opened meanwhile and still has a place for it: a change can keep it. */
async function keptBy(mine, userId) {
  if (!mine || mine.status !== 'open' || String(mine.user_id) !== String(userId)) return new Set();
  return new Set([...(await standOf(mine.options, [mine])).values()].filter((one) => one.state === 'possible' && one.offer.status === 'opened').map((one) => String(one.offer.id)));
}
/** What stands on the page of a street: { can, why, most, homes, offers, mine }. */
async function view(requestId, userId, homeId = null) {
  const found = await about(requestId, userId);
  const { homes, list, facts } = found;
  const theirs = await ofHomes(homes.map((one) => one.address_key), found.request.service);
  const has = (one) => String(theirs.get(one.address_key)?.user_id) === String(userId);
  // Nobody said which: the home that has a reservation, one that stands before one that ended.
  const home = homeId ? pickHome(homes, homeId) : homes.find((one) => has(one) && theirs.get(one.address_key).status !== 'ended') || homes.find(has) || homes[0];
  const mine = theirs.get(home.address_key) || null;
  const [visit, labels, yeses, kept] = await Promise.all([hasVisit(home.address_key, found.request.service), labelsOf(homes), pool.yesesTo(list.map(({ offer }) => offer.id)), keptBy(mine, userId)]);
  const own = mine && String(mine.user_id) === String(userId) ? mine : null;
  const shown = list.filter(({ offer }) => ['pending', 'chosen'].includes(offers().standing(offer)) || kept.has(String(offer.id))).map((one) => {
    const { offer, asked } = one;
    const why = whyNot(one, home, { ...found, kept });
    const suits = pool.priceFor(offer, home, asked.service)?.id;
    const yes = (yeses.get(String(offer.id)) || []).find((row) => row.address_key === home.address_key && String(row.user_id) === String(userId));
    return { offer_id: offer.id, crew: store.publicCrew(facts.get(String(offer.business_user_id))), service_date: offer.service_date, date_text: rules.formatDay(offer.service_date, { long: true }), window_text: rules.formatWindow(offer.window_start, offer.window_end), needs_text: needsText(offer), ...rainFor(offer),
      options: forHome(offer, home, asked.service).map((option) => ({ option_id: option.id, label: option.label, price_cents: option.price_cents, tax_cents: rules.taxInside(option.price_cents, offer.tax_rate_bp), suggested: option.id === suits })), add_ons: offer.add_ons || [],
      works: yes ? { yes: true, first: yes.first_choice } : null, can: { reserve: !why }, why, ...(!why && found.once.has(String(offer.id)) ? { at_once_text: yesAhead().HOME_TEXT } : {}) };
  });
  const could = shown.filter((one) => one.can.reserve).length;
  const taken = mine && mine.status !== 'ended';
  const why = taken && !own ? 'This home has a reservation for this work already.' : !taken && visit ? 'This home has a visit for this work already.' : could ? null : shown.find((one) => one.why)?.why || 'No crew has made an offer yet.';
  const may = !taken && !visit && could > 0;
  // While it changes what it has, it may still name several.
  const changes = own?.status === 'open';
  return { can: { reserve: may, match: (may || changes) && mayMatch() && could > 1 }, why: may ? null : why, most: MOST, home_id: home.home_id, homes: homes.map((one) => ({ home_id: one.home_id, label: labels.get(String(one.home_id)) || 'Your home' })), offers: shown, mine: own ? await mineView(own, found) : null,
    // The taps that take a number here, as a visit's page lists its own.
    tries: tries().offered() ? Object.keys(NUMBERED) : undefined };
}
function pickHome(homes, homeId) {
  const home = homeId ? homes.find((one) => String(one.home_id) === String(homeId)) : homes[0];
  if (!home) throw invalid('Pick one of your homes on this street.', 'home_id');
  return home;
}
async function labelsOf(homes) {
  const { data, error } = await supabaseAdmin.from('Home').select('id, address, address2').in('id', homes.map((one) => one.home_id));
  if (error) throw store.unavailable('reservation_homes', error);
  return new Map(data.map((one) => [String(one.id), one.address2 ? `${one.address}, ${one.address2}` : one.address]));
}

// ── The words, and the yes ─────────────────────────────────────

/** The words a home agrees to for one alternative. They stay with the visit, so they are never longer than it can keep. */
function wordsFor(offer, name, quote) {
  const total = rules.formatMoney(quote.price_cents);
  const pay = cards.holdText(quote.price_cents, offer.commitment);
  const [first, ...more] = quote.line_items.map((item) => item.label);
  const say = (work) => `${name}, ${whenText(offer)}. ${work}, ${total}${quote.tax_cents ? ' including tax' : ''}. ${pay}`;
  const whole = say([first, ...more].join(', '));
  return whole.length <= WORDS_MOST ? whole : say(`${first} and ${more.length} more`).slice(0, WORDS_MOST);
}

/** What a home picked, checked and priced: { mode, home, consent_text, alternatives, version }. */
function parse(found, body = {}, kept = new Set()) {
  const mode = body.mode;
  if (!Object.hasOwn(FRAME, String(mode))) throw invalid('Pick one crew, or let Pantopus match you.', 'mode');
  const picked = Array.isArray(body.options) ? body.options : [];
  if (mode === 'this_crew' && picked.length !== 1) throw invalid('Pick one crew and day.', 'options');
  if (mode === 'match_me' && !mayMatch()) throw invalid('Pick one crew and day.', 'mode');
  if (mode === 'match_me' && (picked.length < 2 || picked.length > MOST)) throw invalid(`Pick two to ${MOST} days that work for you.`, 'options');
  if (new Set(picked.map((one) => String(one?.offer_id))).size !== picked.length) throw invalid('Pick each day once.', 'options');
  if (picked.filter((one) => one?.first === true).length > 1) throw invalid('Only one can be your first choice.', 'options');
  const home = pickHome(found.homes, body.home_id);
  const alternatives = picked.map((one, i) => {
    const row = found.list.find(({ offer }) => String(offer.id) === String(one?.offer_id));
    if (!row) throw invalid('Pick one of the offers.', `options.${i}.offer_id`);
    const why = whyNot(row, home, { ...found, kept });
    if (why) throw refuse(['pending', 'chosen'].includes(offers().standing(row.offer)) ? found.paid.open ? 'NOT_POSSIBLE' : 'PAID_ROUTES_PAUSED' : 'OFFER_ENDED', why, { field: `options.${i}` });
    let quote;
    try { quote = quoteOf(row.offer, one.option_id, one.add_on_ids || []); } catch (err) { throw err.extra?.field ? invalid(err.message, `options.${i}.${err.extra.field}`) : err; }
    if (quote.needs_look || !quote.price_cents) throw invalid('The crew prices your home first.', `options.${i}.option_id`);
    if (fits.against(home.fit, row.offer.price_options.find((option) => option.id === quote.option_id), row.asked.service)) throw invalid('This price is for other homes than what you said about yours. Pick another one, or change your answers.', `options.${i}.option_id`);
    const name = nameOf(found.facts, row.offer);
    return { offer_id: row.offer.id, crew_name: name, date: row.offer.service_date, when_text: whenText(row.offer), ...rainFor(row.offer), option_id: quote.option_id, add_on_ids: quote.add_on_ids, line_items: quote.line_items, price_cents: quote.price_cents, tax_cents: quote.tax_cents, first: one.first === true, consent_text: wordsFor(row.offer, name, quote) };
  });
  // One yes stands for all of it, as when a home reserves an open day: the card, the frame, and that it may arrange this work there.
  const atOnce = mode === 'this_crew' && found.once.has(String(alternatives[0].offer_id));
  const consent = [PERMISSION(), FRAME[mode], ...(atOnce ? [yesAhead().HOME_TEXT] : []), FREE].join(' ');
  const version = crypto.createHash('sha256').update(JSON.stringify([mode, String(home.home_id), consent, alternatives.map((one) => [one.offer_id, one.option_id, one.add_on_ids, one.price_cents, one.first, one.consent_text, one.rain_text])])).digest('hex').slice(0, 16);
  return { mode, home, consent_text: consent, alternatives, version, at_once: atOnce };
}
const shownOf = ({ mode, consent_text: consent, alternatives, version, at_once: atOnce }) => ({ mode, version, consent_text: consent, permission_text: PERMISSION(), cancel_text: CANCEL_TEXT, alternatives, ...(atOnce ? { at_once_text: yesAhead().HOME_TEXT } : {}) });

/** POST /requests/:id/reservation/preview: the exact words and totals. Writes nothing. */
async function preview(requestId, userId, body = {}) {
  const found = await about(requestId, userId);
  const home = pickHome(found.homes, body.home_id);
  return shownOf(parse(found, body, await keptBy((await ofHomes([home.address_key], found.request.service)).get(home.address_key), userId)));
}

const cardAbout = (requestId, userId) => ({ crew_day_request_id: String(requestId), user_id: String(userId) });
/** POST /requests/:id/reservation/card-setup */
async function cardSetup(requestId, userId) {
  await about(requestId, userId);
  return require('./wallets').withoutVisit(await cards.openFor(userId, cardAbout(requestId, userId)));
}

const rowsFor = (reservationId, alternatives, at) => alternatives.map((one) => ({ reservation_id: reservationId, proposal_id: one.offer_id, option_id: one.option_id, add_on_ids: one.add_on_ids, line_items: one.line_items, price_cents: one.price_cents, tax_cents: one.tax_cents, first_choice: one.first, consent_text: one.consent_text, consent_at: at }));
/** Agreed to exactly what was shown, or the new words and a question again. */
function mustAgree(picked, body) {
  if (body.version !== picked.version) throw refuse('CHANGED', 'Something changed since you looked. Check it once more.', { preview: shownOf(picked) });
  if (body.consent !== true) throw invalid('Tick the box to agree.', 'consent');
}

/** Whether an offer of this street has the homes it needs by now. `tapped`: the reservation that is being made. What goes wrong here never undoes a home's yes: the clock looks again. */
const lookAgain = (request, tapped = null) => tripGroups().form(request, new Date(), tapped).catch((err) => logger.warn('crewDay.groups_later', { requestId: request.id, error: err.message }));
/** An assigned home left: its group goes on without it. */
const groupWithout = (offerId) => tripGroups().homeLeft(offerId).catch((err) => logger.warn('crewDay.group_later', { offerId, error: err.message }));
const groupOf = (reservation) => (reservation.status === 'assigned' ? reservation.options.find((o) => String(o.id) === String(reservation.assigned_option_id))?.proposal_id : null);

/** Whether this home's live reservation is exactly what this yes asks for. */
async function isSaid(found, userId, body) {
  if (!Array.isArray(body.options) || !body.options.length || body.consent !== true) return false;
  const home = pickHome(found.homes, body.home_id);
  const mine = (await ofHomes([home.address_key], found.request.service)).get(home.address_key);
  if (!mine || mine.status === 'ended' || String(mine.user_id) !== String(userId) || mine.mode !== body.mode || mine.options.length !== body.options.length) return false;
  const extras = (ids) => (Array.isArray(ids) ? [...new Set(ids.map(String))].sort().join() : '');
  return body.options.every((one) => mine.options.some((o) => String(o.proposal_id) === String(one?.offer_id) && o.option_id === one.option_id && extras(o.add_on_ids) === extras(one.add_on_ids)));
}
// ── Written whole, or not at all ───────────────────────────────

const NO_TAP = { numbered: false, claim: async () => {}, keep: async () => {} };
/** Which card, without keeping the card itself: it is forgotten once a reservation has ended. */
const cardMark = (id) => crypto.createHash('sha256').update(`crew-day-card:${id}`).digest('hex').slice(0, 20);
/** What a yes is going to write, for its number's line (./tries.js). `from`: how the reservation stood that it changes. */
const meantBy = (id, at, picked, card, rows, from = null) => ({ reservation_id: id, at, mode: picked.mode, card: cardMark(card), rows, from });
const sameTime = (a, b) => Date.parse(a) === Date.parse(b);
const sameRow = (o, row) => String(o.proposal_id) === String(row.proposal_id) && o.option_id === row.option_id && [...o.add_on_ids].sort().join() === [...row.add_on_ids].sort().join()
  && o.price_cents === row.price_cents && o.consent_text === row.consent_text && o.first_choice === row.first_choice;
/** One reservation by its id, with the alternatives of its newest yes; or null. */
async function byId(id) {
  const { data, error } = await supabaseAdmin.from('CrewDayReservation').select('*, options:CrewDayReservationOption!CrewDayReservationOption_reservation_id_fkey(*)').eq('id', id).maybeSingle();
  if (error) throw store.unavailable('reservation_read', error);
  return data && { ...data, options: current(data) };
}
/** Whether what stands there is that very yes, whole: its time, its card, its frame and each alternative as it was agreed to. */
const isWhole = (now, meant) => sameTime(now.consent_at, meant.at) && now.mode === meant.mode && (now.status === 'ended' || cardMark(now.payment_method_id) === meant.card)
  && now.options.length === meant.rows.length && meant.rows.every((row) => now.options.some((o) => sameRow(o, row)));
const options = () => supabaseAdmin.from('CrewDayReservationOption');
/**
 * Writes the alternatives of one yes, all in one step, and answers the reservation once they stand there whole; null when a newer yes has taken its place, or it ended. It only ever takes
 * away what is older, so a server that was held up can't undo what came after it, and whoever settles its number may write the same once more.
 */
async function writeRows(meant) {
  const older = () => options().delete().eq('reservation_id', meant.reservation_id).lt('consent_at', meant.at);
  for (let left = 3; left > 0; left -= 1) {
    /* eslint-disable no-await-in-loop -- one after the other */
    const now = await byId(meant.reservation_id);
    if (!now || !sameTime(now.consent_at, meant.at)) return null;
    if (isWhole(now, meant)) {
      const { error } = await older();
      if (error) logger.warn('crewDay.reservation_older_left', { reservationId: now.id, error: error.message });
      return now;
    }
    if (now.status !== 'open') return null;
    const { error: kept } = await older().in('proposal_id', meant.rows.map((row) => row.proposal_id));
    if (kept) throw failed(kept, 'reservation_options_older');
    // One first choice at a time: the older one gives it up before the new one comes.
    const { error: first } = await options().update({ first_choice: false }).eq('reservation_id', meant.reservation_id).lt('consent_at', meant.at);
    if (first) throw failed(first, 'reservation_options_first');
    const { error } = await options().upsert(meant.rows, { onConflict: 'reservation_id,proposal_id', ignoreDuplicates: true });
    // 23505: somebody held up has just put its older first choice there. 23503: an offer is gone.
    if (error && error.code !== '23505') throw Object.assign(failed(error, 'reservation_options'), { gone: error.code === '23503' });
    /* eslint-enable no-await-in-loop */
  }
  const last = await byId(meant.reservation_id);
  if (last && isWhole(last, meant)) return last;
  throw store.unavailable('reservation_options_whole', { message: 'the alternatives could not be written whole' });
}
/**
 * What became of a yes whose server stopped ('done' or 'refused'), by what stands: only what is there whole is done. Where the reservation has that yes already and only its alternatives are
 * missing, they are written now, as they were agreed to. Where it hasn't, that yes is shut out first, so it can't come afterwards.
 */
async function becameOf(line, userId) {
  const { meant } = line;
  // It never said what it was going to write, so it wrote nothing.
  if (!meant) return 'refused';
  for (let left = 3; left > 0; left -= 1) {
    /* eslint-disable no-await-in-loop -- one after the other */
    const now = await byId(meant.reservation_id);
    if (!now || String(now.user_id) !== String(userId)) return 'refused';
    if (sameTime(now.consent_at, meant.at)) {
      let whole;
      try { whole = await writeRows(meant); } catch (err) {
        if (!err.gone) throw err;
        // One of its offers is gone. What stands of it already stands; before anything did, it can't be what was agreed to any more.
        if (now.options.length) return 'done';
        await finish(now, 'unfinished', ['open']);
        return 'refused';
      }
      if (whole) {
        if (whole.status === 'open' && await isAway(whole)) return 'refused';
        // What `make` writes last, for the history.
        if (meant.from === null) await noteMade(whole);
        return 'done';
      }
      // In a trip, a visit or ended by now: then it stood before that.
      if (now.status !== 'open') return now.options.length ? 'done' : 'refused';
    } else if (meant.from === null || now.status !== 'open' || now.updated_at !== meant.from) {
      return 'refused';
    } else {
      const { data, error } = await supabaseAdmin.from('CrewDayReservation').update({ updated_at: nowIso() }).eq('id', now.id).eq('status', 'open').eq('updated_at', meant.from).select('id').maybeSingle();
      if (error) throw failed(error, 'reservation_shut');
      if (data) return 'refused';
    }
    /* eslint-enable no-await-in-loop */
  }
  throw store.unavailable('reservation_became', { message: 'it kept changing' });
}
/** That it was made, once: also when the one that made it and whoever settled its number both say so. Like store.addEvent, a failed write is never a reason to undo it. */
async function noteMade(made, requestId = made.request_id) {
  const h = crypto.createHash('sha256').update(`reservation_made|${made.id}`).digest('hex');
  const { error } = await supabaseAdmin.from('CrewDayEvent').upsert({ id: `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`, crew_day_id: requestId, actor_user_id: made.user_id, actor_role: 'household', kind: 'reservation_made',
    data: { reservation_id: made.id, mode: made.mode, offers: made.options.map((one) => one.proposal_id) }, visible_to: 'operator' }, { onConflict: 'id', ignoreDuplicates: true });
  if (error) logger.error('crewDay.event.write_failed', { reservationId: made.id, kind: 'reservation_made', error: error.message });
}
/** It left the street while its yes was being saved (./pool.js, works): then leaving found nothing to end yet, and this ends it. */
async function isAway(made) {
  if (!made.request_id || (await pool.onStreet([made])).length) return false;
  await leftStreet(made.request_id, made.user_id, made.home_id);
  return true;
}

/** What was just saved goes again: it was closed meanwhile (./tries.js). A crew's group may have taken it in that moment. */
async function takeBack(made) {
  const { data, error } = await supabaseAdmin.from('CrewDayReservation').delete().eq('id', made.id).eq('status', 'open').select('id').maybeSingle();
  if (error) throw failed(error, 'reservation_take_back');
  if (data) return;
  const now = (await ofHomes([made.address_key], made.service)).get(made.address_key);
  if (now?.id === made.id && await finish(now, 'left', ['open', 'assigned']) && groupOf(now)) await groupWithout(groupOf(now));
}
/** POST /requests/:id/reservation. `tap`: its number, if it has one (./tries.js). */
async function make(requestId, userId, body = {}, tap = NO_TAP) {
  const found = await about(requestId, userId);
  // The same yes once more, its first answer lost: it stays the one reservation, also when a crew has said yes meanwhile.
  if (!tap.numbered && await isSaid(found, userId, body)) return view(requestId, userId, body.home_id || null);
  const picked = parse(found, body);
  const { home } = picked;
  const { service } = found.request;
  const same = (one) => one && String(one.user_id) === String(userId) && one.status === 'open' && one.mode === picked.mode && one.options.length === picked.alternatives.length && picked.alternatives.every((alt) => one.options.some((o) => String(o.proposal_id) === String(alt.offer_id) && o.consent_text === alt.consent_text));
  const before = (await ofHomes([home.address_key], service)).get(home.address_key);
  // The same tap twice. A number tells that by itself, and says "done" only for what it wrote.
  if (!tap.numbered && same(before)) return view(requestId, userId, home.home_id);
  if (before && before.status !== 'ended') throw refuse('ONE_RESERVATION', 'This home has a reservation for this work already.');
  if (await hasVisit(home.address_key, service)) throw refuse('HAS_VISIT', 'This home has a visit for this work already.');
  mustAgree(picked, body);
  await require('./paidRoutes').mustBeOpen('household', { about: { day: found.request } });
  const card = await cards.chosenFor(userId, cardAbout(requestId, userId), body);
  const at = nowIso();
  const id = crypto.randomUUID();
  const meant = meantBy(id, at, picked, card.payment_method_id, rowsFor(id, picked.alternatives, at));
  await tap.claim(meant);
  const { data: made, error } = await supabaseAdmin.from('CrewDayReservation').insert({ id, request_id: home.request_id, service, user_id: userId, home_id: home.home_id, address_key: home.address_key, mode: picked.mode, ...card, consent_at: at, consent_text: picked.consent_text }).select('*').single();
  if (error?.code === '23505') {
    // Two taps at once, or another resident: the first one stands.
    const there = (await ofHomes([home.address_key], service)).get(home.address_key);
    if (!tap.numbered && String(there?.user_id) === String(userId)) return view(requestId, userId, home.home_id);
    throw refuse('ONE_RESERVATION', 'This home has a reservation for this work already.');
  }
  if (error) throw failed(error, 'reservation_make');
  try {
    if (!await writeRows(meant)) throw refuse('CHANGED', 'This just changed. Refresh and look again.');
  } catch (err) {
    // With a number it stays as it is until somebody asks for it: that writes the rest (becameOf).
    if (!tap.numbered || err.gone) await supabaseAdmin.from('CrewDayReservation').delete().eq('id', made.id).eq('status', 'open');
    throw err;
  }
  if (await isAway(made)) throw notFound();
  // Before any crew hears of it.
  try { await tap.keep(); } catch (err) {
    await takeBack(made);
    throw err;
  }
  await noteMade({ ...made, options: meant.rows }, found.request.id);
  await lookAgain(found.request, made.id);
  return view(requestId, userId, home.home_id);
}

/** This person's own reservation there. */
async function mustOwn(requestId, userId, homeId) {
  const found = await about(requestId, userId);
  const all = await ofHomes(found.homes.map((one) => one.address_key), found.request.service);
  const mine = [...all.values()].filter((one) => String(one.user_id) === String(userId) && one.status !== 'ended' && (!homeId || String(one.home_id) === String(homeId)));
  if (!mine.length) throw refuse('NO_RESERVATION', 'You have no reservation here.');
  return { found, mine: mine[0] };
}

/** PATCH /requests/:id/reservation: other alternatives, each with its own yes. */
async function change(requestId, userId, body = {}, tap = NO_TAP) {
  const { found, mine } = await mustOwn(requestId, userId, body.home_id);
  if (mine.status !== 'open') throw refuse('BEING_CHECKED', mine.status === 'visit' ? 'Your visit is booked. Change it there.' : 'A crew is checking this day right now. You can still leave free.');
  const picked = parse(found, { ...body, home_id: mine.home_id }, await keptBy(mine, userId));
  mustAgree(picked, body);
  const card = body.setup_intent_id || body.payment_method_id ? await cards.chosenFor(userId, cardAbout(requestId, userId), body) : {};
  // Always later than the yes it takes the place of, whichever server's clock that had.
  const at = new Date(Math.max(Date.now(), Date.parse(mine.consent_at) + 1)).toISOString();
  const meant = meantBy(mine.id, at, picked, card.payment_method_id || mine.payment_method_id, rowsFor(mine.id, picked.alternatives, at), mine.updated_at);
  await tap.claim(meant);
  // Whoever takes this home into a trip meanwhile was first: then nothing here is written.
  const { data: taken, error } = await supabaseAdmin.from('CrewDayReservation').update({ mode: picked.mode, ...card, consent_at: at, consent_text: picked.consent_text, updated_at: at }).eq('id', mine.id).eq('status', 'open').eq('updated_at', mine.updated_at).select('id').maybeSingle();
  if (error) throw failed(error, 'reservation_change');
  if (!taken || !await writeRows(meant)) throw refuse('BEING_CHECKED', 'This just changed. Refresh and look again.');
  await tap.keep();
  await lookAgain(found.request, mine.id);
  return view(requestId, userId, mine.home_id);
}

// The same with a number of the app's own (./tries.js). It belongs to this street, this home and this person.
const NUMBERED = { make: ['reservation', make], change: ['reservation-change', change] };
/** Its home, for this person only: { place, home }. */
async function placeFor(requestId, userId, homeId) {
  const { homes, request } = await about(requestId, userId);
  if (!homeId) throw invalid('Pick one of your homes on this street.', 'home_id');
  const home = pickHome(homes, homeId);
  return { home, service: request.service, place: tries().placeOf(request.id, home.home_id, userId) };
}
/** One yes: { reservation, try }. Without a number as before, and without `try`. */
async function numbered(way, requestId, userId, body) {
  const [name, act] = NUMBERED[way];
  if (body.try_id === undefined || body.try_id === null) return { reservation: await act(requestId, userId, body) };
  const { place, home } = await placeFor(requestId, userId, body.home_id);
  const { result, try: became } = await tries().runAt(name, { place, who: { userId }, body }, (said, tap) => act(requestId, userId, said, tap), (line) => becameOf(line, userId));
  return { reservation: result || await view(requestId, userId, home.home_id), try: became };
}
/**
 * POST /requests/:id/reservation/tries/:tryId/settle { home_id }: { reservation, try }. After a server that stopped, the reservation itself says what became of that yes (becameOf).
 */
async function settle(requestId, userId, homeId, tryId) {
  const { place, home } = await placeFor(requestId, userId, homeId);
  const became = await tries().settleAt(place, { userId }, tryId, (line) => becameOf(line, userId));
  return { reservation: await view(requestId, userId, home.home_id), try: became };
}
/** For the clock: goes on with a yes whose server stopped in the middle, when nobody came back to it. Whether that one stands now. */
async function goOn(one) {
  const lines = await tries().halfDone(one.user_id, one.id);
  for (const line of lines) await tries().settleAt(tries().placeOf(line.request_id, one.home_id, one.user_id), { userId: one.user_id }, line.try_id, (now) => becameOf(now, one.user_id)); // eslint-disable-line no-await-in-loop -- one, as a rule
  return lines.length > 0 && Boolean((await byId(one.id))?.options.length);
}

/** It ends, and its card is forgotten in the same step. `from`: what it may be now. False when it changed meanwhile. */
async function finish(reservation, reason, from = ['open', 'assigned', 'visit']) {
  const { data, error } = await supabaseAdmin.from('CrewDayReservation').update({ status: 'ended', ended_at: nowIso(), ended_reason: reason, assigned_option_id: null, assigned_at: null, protected_until: null,
    payment_method_id: null, card_customer_id: null, card_brand: null, card_last4: null, updated_at: nowIso() }).eq('id', reservation.id).in('status', from).select('id').maybeSingle();
  if (error) throw failed(error, 'reservation_end');
  return Boolean(data);
}
/** DELETE /requests/:id/reservation: free, at any time before there is a visit. */
async function leave(requestId, userId, homeId = null) {
  const { found, mine } = await mustOwn(requestId, userId, homeId);
  if (mine.status === 'visit') throw refuse('BEING_CHECKED', 'Your visit is booked. You can cancel it free there, until the crew starts the work.');
  if (!await finish(mine, 'left', ['open', 'assigned'])) throw refuse('CHANGED', 'This just changed. Refresh and look again.');
  await store.addEvent({ day: found.request, actorUserId: userId, actorRole: 'household', kind: 'reservation_ended', data: { reservation_id: mine.id, reason: 'left' }, visibleTo: 'operator' });
  if (groupOf(mine)) await groupWithout(groupOf(mine));
  return view(requestId, userId, mine.home_id);
}

// ── What a home reads of its own ───────────────────────────────

const ENDED = {
  left: ['You left', 'Nothing was held or charged, and your card is forgotten.'],
  no_crew: ['No crew can come this time', 'None of the days you picked can take place. Nothing was charged, and your card is forgotten. Your request stays open.'],
  too_long: ['Your reservation ended after 60 days', 'No crew came in that time. Nothing was charged. You can reserve again.'],
  own_visit: ['You booked another visit', 'A home has one visit for this work at a time, so this reservation ended.'],
  unfinished: ['Your choice wasn\'t finished', 'Something went wrong while we saved it. Nothing was held or charged. Please pick your days again.'],
  card: ['Your card didn\'t work', 'It couldn\'t be used for your visit, so this reservation ended. Nothing was charged. You can reserve again with another card.'],
  moved: ['That day was called off', 'You had moved your visit there. Nothing was charged. Look at your street for the days that are open.'],
  done: ['Done', 'The visit has its own page.'],
};
/** Where one alternative stands for a home that waits: { state, text }. `day`: the one its offer opened, or null. */
function stateOf(offer, day, full, service, reworded = false) {
  const over = (text) => ({ state: 'over', state_text: text });
  const status = offers().standing(offer);
  if (status === 'pending' || status === 'chosen') return { state: 'possible', state_text: null };
  if (status !== 'opened') return over(['withdrawn', 'declined', 'closed'].includes(status) ? 'Can\'t come' : 'Ended');
  // Its crew has said yes and the day is being opened this very moment. Should that fail, the offer runs again (./offers.js).
  if (!day) return { state: 'possible', state_text: null };
  // A crew can change a day that waits for Pantopus. Nobody's yes was to that.
  if (offers().changedSince(offer, day, service, { words: reworded || WAITING.includes(day.status) })) return over('Changed');
  if (WAITING.includes(day.status)) return tooNear(day) ? over('Too late') : { state: 'possible', state_text: null };
  if (!bookings().isTaking(day)) return over(day.status === 'cancelled' || pilot.calledOff(day) ? 'Can\'t come' : 'Closed');
  if (tooNear(day)) return over('Too late');
  return full ? over('Full') : { state: 'possible', state_text: null };
}
/** For each option: its offer, its day and where it stands. */
/** `whose`: the reservations these belong to. An alternative of a crew that has a block with its home by now is over for it. */
async function standOf(options, whose = []) {
  const { data, error } = options.length ? await store.inParts(options.map((o) => o.proposal_id), 50, (some) => supabaseAdmin.from('CrewDayProposal').select('*').in('id', some)) : { data: [], error: null };
  if (error) throw store.unavailable('reservation_offers', error);
  const offerOf = new Map(data.map((o) => [String(o.id), o]));
  const dayIds = data.map((o) => o.crew_day_id).filter(Boolean);
  const homeOf = new Map(whose.map((one) => [String(one.id), one.user_id]));
  const [days, rows, asked, blocks] = await Promise.all([store.daysById(dayIds), store.bookingsByDay(dayIds), store.daysById(data.map((o) => o.request_id)), streetBlocks.between([...homeOf.values()], data.map((o) => o.business_user_id))]);
  const reworded = await offers().reworded(data.map((offer) => ({ offer, day: days.get(String(offer.crew_day_id)) || null })));
  return new Map(options.map((o) => {
    const offer = offerOf.get(String(o.proposal_id));
    const day = days.get(String(offer?.crew_day_id)) || null;
    const full = Boolean(day) && !require('./places').leftOf(day, (rows.get(String(day.id)) || []).filter((b) => require('./moved').holds(b, day)).length);
    const blocked = Boolean(offer) && blocks.has(homeOf.get(String(o.reservation_id)), offer.business_user_id);
    return [String(o.id), { offer, day, blocked, asked: asked.get(String(offer?.request_id)), ...(offer && !blocked ? stateOf(offer, day, full, asked.get(String(offer.request_id))?.service ?? day?.service, Boolean(day) && reworded.has(String(day.id))) : { state: 'over', state_text: 'Ended' }) }];
  }));
}
/** The newest thing that became of an alternative since the home last said yes: { text, ends }, or null. */
async function lastOver(reservation) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('data').eq('kind', OVER).eq('data->>reservation_id', reservation.id).gt('created_at', reservation.consent_at).order('created_at', { ascending: false }).limit(1);
  if (error) throw store.unavailable('reservation_last', error);
  return data[0]?.data || null;
}
/** `tone` beside the words, for the page's color and button: `good` only for a visit that is sure and whose card is right, `warn` where its card needs the home, else `info`. */
async function mineView(mine, { facts }) {
  const base = { id: mine.id, mode: mine.mode, status: mine.status, tone: 'info', home_id: mine.home_id, last_text: null, card: null, alternatives: [], assigned_offer_id: null, answer_by: null, answer_by_text: null, ends_text: null, booking_id: null, ended_reason: null, can: { change: false, leave: false, renew: false }, leave_text: null };
  if (mine.status === 'ended') {
    const last = mine.ended_reason === 'no_crew' ? await lastOver(mine) : null;
    const [title, said] = last?.ends ? ['Your reservation ended', last.text] : ENDED[mine.ended_reason] || ENDED.no_crew;
    // It had a visit, and what became of its money stands there: nothing else is said here.
    const text = require('./again').truly(await visitOf(mine), said);
    return { ...base, ...(mine.ended_reason === 'card' ? { tone: 'warn' } : {}), title, text, ended_reason: mine.ended_reason };
  }
  const [stand, last, visit] = await Promise.all([standOf(mine.options, [mine]), lastOver(mine), mine.status === 'visit' ? visitOf(mine) : null]);
  const more = await store.crewFacts([...stand.values()].filter((one) => one.offer && !facts.has(String(one.offer.business_user_id))).map((one) => one.offer.business_user_id));
  const name = (offer) => nameOf(facts.has(String(offer.business_user_id)) ? facts : more, offer);
  const assigned = mine.options.find((o) => String(o.id) === String(mine.assigned_option_id)) || null;
  // After a home moved its visit to another open day of this crew, that day is the one it has, and not the one it left.
  const on = visit && await store.getDay(visit.crew_day_id);
  const moved = visit && assigned && String(stand.get(String(assigned.id)).offer?.crew_day_id) !== String(visit.crew_day_id);
  const its = visit ? mine.options.find((o) => String(stand.get(String(o.id)).offer?.crew_day_id) === String(visit.crew_day_id)) || null : assigned;
  const theirs = assigned && stand.get(String(assigned.id)).offer;
  const visitCrew = on && nameOf(await store.crewFacts([on.business_user_id]), on);
  const label = cards.label(mine);
  const lineOf = (o, offer) => ({ offer_id: offer.id, crew_name: name(offer), date: offer.service_date, when_text: whenText(offer), ...rainFor(offer), option_id: o.option_id, add_on_ids: o.add_on_ids, line_items: o.line_items,
    work_text: o.line_items.map((item) => item.label).join(', '), price_cents: o.price_cents, tax_cents: o.tax_cents, first: o.first_choice, consent_text: o.consent_text });
  const alternatives = [...mine.options].sort((a, b) => Number(b.first_choice) - Number(a.first_choice) || stand.get(String(a.id)).offer.service_date.localeCompare(stand.get(String(b.id)).offer.service_date)).map((o) => {
    const { offer, state, state_text: text } = stand.get(String(o.id));
    const chosen = its && o.id === its.id;
    if (moved && o.id === assigned.id) return { ...lineOf(o, offer), state: 'over', state_text: 'You moved to another day' };
    return { ...lineOf(o, offer),
      ...(chosen ? { state: 'chosen', state_text: mine.status === 'visit' ? 'Booked' : 'Being checked' } : assigned && state === 'possible' ? { state: 'kept', state_text: `Kept for you in case ${name(theirs)} can't come` } : { state, state_text: text }) };
  });
  const whole = { ...base, alternatives, last_text: last?.text || null, card: { brand: mine.card_brand, last4: mine.card_last4, label }, assigned_offer_id: (visit ? its && stand.get(String(its.id)).offer.id : theirs?.id) || null };
  if (mine.status === 'visit') {
    const booked = visit || assigned || { price_cents: 0 };
    const { unsure } = require('./steps');
    const sure = !on || Boolean(on.confirmed_at);
    const tone = visit && rules.waitsForBank(visit) ? 'info' : visit?.hold_state === 'failed' ? 'warn' : visit && sure && !visit.proposal?.letting_go?.lost ? 'good' : 'info';
    return { ...whole, tone, last_text: null, title: !visit ? 'Your visit is booked' : `${visitCrew} ${sure ? 'comes on' : 'said yes to'} ${rules.formatDay(visit.service_date, { long: true })}`,
      text: `${sure ? '' : `${unsure(on)} `}${on ? cards.heldLine(on, { ...mine, ...visit, price_cents: booked.price_cents }) : `We hold ${rules.formatMoney(booked.price_cents)} on ${label} before the visit. You don't have to do anything.`}`, booking_id: visit?.id || null };
  }
  // A new yes to the same days starts its time anew: PATCH with what it has.
  const renew = mine.status === 'open' && Date.now() - Date.parse(mine.consent_at) >= SOON_DAYS * DAY_MS;
  const leaving = { can: { change: mine.status === 'open', leave: true, renew }, leave_text: 'Leaving is free. We forget your card at once.' };
  if (mine.status === 'assigned') {
    const { asked } = stand.get(String(assigned.id));
    // While Pantopus looks for somebody on duty the crew has no time to keep to.
    const waits = Boolean(asked) && offers().lacksDuty(theirs, asked);
    // The crew has answered: nothing is left for it to say, and no time to keep to.
    if (theirs.status === 'opened') {
      const checked = stand.get(String(assigned.id)).day?.status === 'pending_review';
      return { ...whole, ...leaving, last_text: null, title: `${name(theirs)} said yes to ${rules.formatDay(theirs.service_date, { long: true })}`, text: `The crew said yes. ${checked ? 'Pantopus is checking the day' : 'We\'re settling your visit'}, and you'll hear from us. Nothing is held yet.`, answer_by: null, answer_by_text: null };
    }
    const by = waits ? null : mine.protected_until;
    const zone = asked?.timezone || rules.DEFAULT_TIMEZONE;
    return { ...whole, ...leaving, last_text: null, title: `${name(theirs)} is checking its calendar`, text: `There are enough homes for ${rules.formatDay(theirs.service_date, { long: true })}. ${waits ? 'Pantopus still looks for somebody on duty that day, then the crew answers. ' : ''}Nothing is held yet.`, answer_by: by, answer_by_text: by ? `It answers by ${rules.formatDeadline(by, zone)}.` : null };
  }
  // Its yes is there and its days aren't: it is just being written, or its server stopped (becameOf). Nobody reads that as reserved.
  if (isSaving(mine)) return { ...whole, ...leaving, last_text: null, title: 'We\'re still saving your choice', text: 'Nothing is held or charged. Look again in a moment.' };
  const possible = alternatives.filter((one) => one.state === 'possible');
  // After its last day there is nothing left to wait for.
  const ends = rules.formatDay([new Date(Date.parse(mine.consent_at) + KEPT_DAYS * DAY_MS).toISOString().slice(0, 10), possible.map((one) => one.date).sort().pop()].filter(Boolean).sort()[0]);
  return { ...whole, ...leaving, ...(last ? { title: 'You\'re still reserved', text: `${possible.length === 1 ? `${possible[0].crew_name} on ${rules.formatDay(stand.get(String(mine.options.find((o) => String(o.proposal_id) === String(possible[0].offer_id)).id)).offer.service_date, { long: true })} is` : 'Your other days are'} still possible. Nothing is held or charged.` }
    : { title: 'You\'ve reserved. No crew has said yes yet.', text: 'Nothing is held or charged. We tell you as soon as there is a crew for you.' }), ends_text: `It ends by itself on ${ends} if no crew can come.` };
}
const isSaving = (mine) => mine.status === 'open' && !mine.options.length;
async function visitOf(reservation) {
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').select('*').eq('reservation_id', reservation.id).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw store.unavailable('reservation_booking', error);
  return data;
}
/** For the request page: { can: ids of the offers this home can reserve, mine: its reservation in a few words, or null }. */
async function forPage(request, homes, list, facts, paid, userId) {
  const mine = await brief(request, homes, userId);
  const free = mine === null || mine.status === 'ended';
  const places = await placesOf(list);
  return { mine, can: new Set(free && homes.length ? list.filter((offer) => !whyNot({ offer, asked: request }, homes[0], { facts, paid, places })).map((offer) => String(offer.id)) : []) };
}
async function brief(request, homes, userId) {
  if (!homes.length) return null;
  const all = [...(await ofHomes(homes.map((one) => one.address_key), request.service)).values()].filter((one) => String(one.user_id) === String(userId));
  const mine = all.find((one) => one.status !== 'ended') || all[0];
  if (!mine) return null;
  const { id, status, title, text, booking_id: booking, alternatives } = await mineView(mine, { facts: new Map() });
  // What stands in it still: a page doesn't list these once more under the street's other offers.
  return { id, status, title, text, saving: isSaving(mine), home_id: mine.home_id, booking_id: booking, offer_ids: alternatives.filter((one) => one.state !== 'over').map((one) => one.offer_id) };
}
/** A home that changes its answers: refused while what it reserved is for other homes than it says now. `fit`: the new answers. */
async function mustStillFit(service, addressKey, userId, fit) {
  if (!switches.on('reserve_first') || !addressKey) return;
  const mine = (await ofHomes([addressKey], service)).get(addressKey);
  if (!mine || !['open', 'assigned'].includes(mine.status) || String(mine.user_id) !== String(userId)) return;
  const stand = await standOf(mine.options, [mine]);
  const wrong = mine.options.find((o) => { const option = (stand.get(String(o.id)).offer?.price_options || []).find((one) => one.id === o.option_id); return option && fits.against(fit, option, service); });
  if (wrong) throw refuse('RESERVED', `You reserved "${wrong.line_items[0].label}", and that is for other homes. Change your reservation or leave it first.`);
}
/** For an offer's crew: how many homes reserved it, as a band. One home alone says nothing. Map of offer id → text or null. */
async function bandsFor(list, zoneOf) {
  if (!switches.on('reserve_first') || !list.length) return new Map();
  const { data, error } = await store.inParts(list.map((offer) => offer.id), 50, (some) => supabaseAdmin.from('CrewDayReservationOption').select('proposal_id, reservation:reservation_id!inner(address_key, status, user_id)').in('proposal_id', some).in('reservation.status', ['open', 'assigned']).limit(1000));
  if (error) throw store.unavailable('reservation_bands', error);
  // As with every number of a crew: a home with a block between them goes at the next fixed time.
  const blocks = await streetBlocks.between(data.map((o) => o.reservation.user_id), list.map((offer) => offer.business_user_id));
  return new Map(list.map((offer) => {
    const at = publicly.lastTime(zoneOf(offer));
    const counts = ({ user_id: person }) => { const since = blocks.since(person, offer.business_user_id); return !since || !publicly.before(since, at); };
    const text = interest.bandText(new Set(data.filter((o) => String(o.proposal_id) === String(offer.id) && counts(o.reservation)).map((o) => o.reservation.address_key)).size);
    return [String(offer.id), text ? `${text} have reserved` : null];
  }));
}

// ── Into a trip, and into a visit ──────────────────────────────

/** Its group has longer to be answered for. */
async function protect(reservation, until) {
  const { error } = await supabaseAdmin.from('CrewDayReservation').update({ protected_until: until, updated_at: nowIso() }).eq('id', reservation.id).eq('status', 'assigned');
  if (error) throw failed(error, 'reservation_protect');
}
/** Takes a home that waits into one trip. The database decides who was first. */
async function assign(reservation, option, until = null) {
  const { data, error } = await supabaseAdmin.from('CrewDayReservation').update({ status: 'assigned', assigned_option_id: option.id, assigned_at: nowIso(), protected_until: until, updated_at: nowIso() }).eq('id', reservation.id).eq('status', 'open').eq('consent_at', reservation.consent_at).select('*').maybeSingle();
  if (error) throw failed(error, 'reservation_assign');
  if (!data) throw refuse('CHANGED', 'This reservation just changed.');
  return data;
}
/** Waiting again, and nothing more. Null when it changed meanwhile. `since`: only as long as it is in the trip it was given to then. */
async function back(reservation, from, { since = null } = {}) {
  const { data, error } = await (since ? (q) => q.eq('assigned_at', since) : (q) => q)(supabaseAdmin.from('CrewDayReservation').update({ status: 'open', assigned_option_id: null, assigned_at: null, protected_until: null, updated_at: nowIso() }).eq('id', reservation.id).in('status', from)).select('*, options:CrewDayReservationOption!CrewDayReservationOption_reservation_id_fkey(*)').maybeSingle();
  if (error) throw failed(error, 'reservation_release');
  return data;
}
/** What is left of a visit that was begun for it and never came to be. One whose card a bank was asked about, that somebody is still placing (./claims.js), or that still remembers a hold to let go, stays for whoever settles that. */
async function clearHalf(reservation, only = (query) => query) {
  const { error } = await only(supabaseAdmin.from('CrewDayBooking').delete().eq('reservation_id', reservation.id).eq('status', 'price_offered').is('invoice_id', null).is('proposal->claim', null).is('proposal->letting_go', null).is('proposal->late_holds', null));
  if (error) throw store.unavailable('reservation_half', error);
}
/** Its own card failed. That is nobody else's doing, and no other day is asked with the same card: it ends, and says why. `tell`: nobody told it yet. */
async function cardFailed(reservation, from, { tell = true, later = false } = {}) {
  if (!await finish(reservation, 'card', from) || !tell) return;
  const request = reservation.request_id && await store.getDay(reservation.request_id, { kind: 'request' });
  if (request) await hears('ended', request, reservation, { title: ENDED.card[0], text: require('./again').truly(await visitOf(reservation).catch(() => null), ENDED.card[1]) }, { later });
}
/** What a home hears of its reservation: now, or `later`, when something at night caused it: then the clock tells it from 8 AM on (tellMorning). Its page shows it at once. */
async function hears(what, request, one, said, { later = false } = {}) {
  if (later) await store.addEvent({ day: request, actorRole: 'system', kind: LATER, data: { reservation_id: one.id, what, ...said }, visibleTo: 'operator' });
  else if (what === 'again') await notices().reservationAgain(request, one, said.text, said.mark).catch(() => {});
  else await notices().reservationEnded(request, one, said.title, said.text).catch(() => {});
}
/** Its other alternatives whose day is open already and has a place: the first that works, each tried once. True when it is settled, or left to the clock. */
async function elsewhere(reservation, stand, tried, { later = false } = {}) {
  if (!switches.on('reserve_first') || !mayMatch() || reservation.mode !== 'match_me') return false;
  const open = reservation.options.map((option) => ({ option, reservation, ...stand.get(String(option.id)) })).filter((one) => one.state === 'possible' && one.offer.status === 'opened' && !tried.includes(String(one.offer.id)));
  for (const { option, offer, day } of open.sort((a, b) => byTurn(a, b) || a.day.service_date.localeCompare(b.day.service_date))) {
    /* eslint-disable no-await-in-loop -- four at most, one after the other */
    try {
      const visit = await toVisit(await assign(reservation, option), option, offer, day, { tell: !later });
      if (visit && later) await hears('visit', day, reservation, { booking_id: visit.id }, { later });
      return true;
    } catch (err) {
      logger.warn('crewDay.reservation_no_visit', { reservationId: reservation.id, code: err.code, error: err.message });
      if (LEFT_TO_CLOCK.includes(err.code) || err.status >= 500) return true;
      if (err.code === 'CARD_DECLINED') {
        await cardFailed(reservation, ['assigned'], { later });
        return true;
      }
      await back(reservation, ['assigned']);
    }
    /* eslint-enable no-await-in-loop */
  }
  return false;
}
async function dropOption(reservation, optionId) {
  const { error } = await supabaseAdmin.from('CrewDayReservationOption').delete().eq('id', optionId).eq('reservation_id', reservation.id);
  if (error) throw failed(error, 'reservation_without');
}
/** `ends`: it was its last one, and this is what its page says of the end. */
const noted = (request, reservation, text, ends = false) => store.addEvent({ day: request, actorRole: 'system', kind: OVER, data: { reservation_id: reservation.id, text, ...(ends ? { ends } : {}) }, visibleTo: 'operator' });
/** A home that only waits, and one of its days isn't for it: with its last one the reservation ends. `tell`: it hears of it too while others are left. */
async function missed(reservation, option, text, { said = lasts(text), tell = false, later = false } = {}) {
  const request = reservation.request_id ? await store.getDay(reservation.request_id, { kind: 'request' }) : null;
  if (request) await noted(request, reservation, text);
  if (!await endIfNoneLeft(reservation, said, { later }) && tell && request) await hears('again', request, reservation, { text, mark: option.id }, { later });
}
/** A home that only waits, one of whose days its crew changed: that one goes, and with its last one the reservation. */
async function withoutChanged(reservation, option, more) {
  await dropOption(reservation, option.id);
  await missed(reservation, option, CHANGED, { ...more, said: CHANGED });
}
/** Waits again, or goes at once to another day it agreed to that is open, or ends when none is left. `text`: what became of the one it had, null says nothing. `said`: what it reads where that was its last, if the usual words wouldn't be true. `later`: it hears in the morning. `tried`: offers that just didn't work out. */
async function release(reservation, { text = null, tell = true, from = ['assigned', 'visit'], tried = [], without = null, said = text === CHANGED ? text : null, later = false } = {}) {
  // Its visit is there already, and only the note of it was missing: that is no reason to take it back.
  if (reservation.status !== 'visit' && await noteVisit(reservation)) return null;
  const data = await back(reservation, from);
  if (!data) return null;
  await clearHalf(data);
  data.options = current(data);
  if (without) {
    await dropOption(data, without);
    data.options = data.options.filter((o) => String(o.id) !== String(without));
  }
  const request = data.request_id ? await store.getDay(data.request_id, { kind: 'request' }) : null;
  if (text && request) await noted(request, data, text);
  const stand = await standOf(data.options, [data]);
  if (![...stand.values()].some((one) => one.state === 'possible')) return endAsUnable(data, request, said, { later });
  if (await elsewhere(data, stand, tried, { later })) return null;
  if (tell && text && request) await hears('again', request, data, { text }, { later });
  return data;
}
/** Answers whether it ended. */
async function endIfNoneLeft(reservation, said = null, more = {}) {
  const { data, error } = await supabaseAdmin.from('CrewDayReservationOption').select('*').eq('reservation_id', reservation.id);
  if (error) throw store.unavailable('reservation_left_over', error);
  if ([...(await standOf(current({ ...reservation, options: data }), [reservation])).values()].some((one) => one.state === 'possible')) return false;
  await endAsUnable(reservation, await store.getDay(reservation.request_id, { kind: 'request' }), said, more);
  return true;
}
/** `said`: what its person reads instead of the usual words, where these wouldn't say what happened. */
async function endAsUnable(reservation, request, said = null, { later = false } = {}) {
  if (!await finish(reservation, 'no_crew', ['open'])) return null;
  if (request && said) await noted(request, reservation, said, true);
  const [title, text] = said ? ['Your reservation ended', said] : ENDED.no_crew;
  if (request) await hears('ended', request, reservation, { title, text }, { later });
  return null;
}

/** Writes down that an assigned home has its visit, when it has. */
async function noteVisit(reservation) {
  if (!rules.COMMITTED.includes((await visitOf(reservation))?.status)) return false;
  const { data, error } = await supabaseAdmin.from('CrewDayReservation').update({ status: 'visit', protected_until: null, updated_at: nowIso() }).eq('id', reservation.id).eq('status', 'assigned').select('id').maybeSingle();
  if (error) throw failed(error, 'reservation_visit');
  return Boolean(data);
}
const workOf = (items) => JSON.stringify((items || []).map((item) => [item.id, item.label, item.price_cents]));
/** Whether its home said yes to this work at this price, with this tax. Not its sentence: a crew may have a new name, and ours may be worded anew. The day, the hours and what is in the work are the offer's own: these are looked at before anything opens (./offers.js, asSent). */
function agreedTo(offer, option) {
  try {
    const quote = quoteOf(offer, option.option_id, option.add_on_ids || []);
    return quote.price_cents === option.price_cents && (quote.tax_cents || 0) === (option.tax_cents || 0) && workOf(quote.line_items) === workOf(option.line_items);
  } catch (err) {
    if (err instanceof CrewDayError) return false;
    throw err;
  }
}
/** One home that is in the trip gets its visit on the open day. Answers it, or null when it couldn't be. `tell` false: it hears in the morning (./yesAhead.js). */
async function toVisit(reservation, option, offer, day, { tell = true } = {}) {
  const who = { userId: reservation.user_id };
  const begun = `reservation:${reservation.id}:${option.id}`;
  // One that was begun for another of its days and never came to be is no visit, and would stand in the way of this one.
  await clearHalf(reservation, (query) => query.neq('client_request_id', begun));
  let booking = await visitOf(reservation);
  if (booking?.status === 'price_offered' && booking.client_request_id !== begun) throw refuse('CHANGED', 'Another day is still being settled for this home.');
  if (!booking || !rules.LIVE.includes(booking.status)) {
    const details = await bookings().detailsFrom(day, { home_id: reservation.home_id, option_id: option.option_id, add_on_ids: option.add_on_ids }, reservation.user_id);
    const { data, error } = await supabaseAdmin.from('CrewDayBooking').insert({ crew_day_id: day.id, household_user_id: reservation.user_id, ...details, status: 'price_offered', price_cents: option.price_cents, tax_cents: option.tax_cents, line_items: option.line_items, quote_no: 1, quote_expires_at: new Date(Date.now() + DAY_MS).toISOString(),
      service_date: day.service_date, window_start: day.window_start, window_end: day.window_end, client_request_id: begun, reservation_id: reservation.id }).select('*').single();
    // Another server made it this very moment.
    if (error?.code === '23505') throw refuse('CHANGED', 'This visit is being made right now.');
    if (error) throw failed(error, 'reservation_booking');
    booking = data;
    require('./brought').came(day, booking, {});
  }
  if (booking.status === 'price_offered') {
    try {
      ({ booking } = await bookings().place(booking, day, { card: { payment_method_id: reservation.payment_method_id, card_brand: reservation.card_brand, card_last4: reservation.card_last4 }, who, arrange: true, agreed: { consent_text: option.consent_text, consent_at: option.consent_at } }));
    } catch (err) {
      // It never was a visit: nothing of it stays, also when an earlier try had begun it. One whose card a bank is being asked about is left to whoever
      // settles that, and one that another server is placing this very moment is that server's.
      if (!LEFT_TO_CLOCK.includes(err.code)) await clearHalf(reservation, (query) => query.eq('id', booking.id));
      throw err;
    }
  }
  // Its bank wants a word from the home, which hears of it in the morning: it has as long for that as if it had heard at once.
  if (!tell && booking.hold_state === 'failed' && booking.hold_fix_by) {
    const until = new Date(Date.parse(booking.hold_fix_by) + tripGroups().nextMorning(new Date(), day.timezone).toMillis() - Date.now()).toISOString();
    booking = await require('./money').patch(booking.id, { hold_fix_by: until }, (q) => q.eq('hold_state', 'failed').eq('hold_fix_by', booking.hold_fix_by)) || booking;
  }
  const { data: noted, error } = await supabaseAdmin.from('CrewDayReservation').update({ status: 'visit', protected_until: null, updated_at: nowIso() }).eq('id', reservation.id).eq('status', 'assigned').eq('assigned_option_id', option.id).select('id').maybeSingle();
  if (error) throw failed(error, 'reservation_visit');
  if (!noted) {
    const { data: now, error: unread } = await supabaseAdmin.from('CrewDayReservation').select('status').eq('id', reservation.id).maybeSingle();
    if (unread) throw store.unavailable('reservation_noted', unread);
    if (now?.status === 'visit') return booking;
    // The home left while its visit was made. It was told that nothing is held, and so it is.
    await bookings().end(await store.getDay(booking.crew_day_id), await visitOf(reservation), { by: 'household', reason: 'household', guard: (q) => q.is('started_at', null) });
    return null;
  }
  // As the day is now: with this home it may have become sure.
  if (tell) await notices().reservationVisit(await store.getDay(day.id).catch(() => null) || day, booking, reservation).catch(() => {});
  return booking;
}

const byTurn = (a, b) => Number(b.option.first_choice) - Number(a.option.first_choice) || String(a.reservation.created_at).localeCompare(String(b.reservation.created_at));
/** Everybody who reserved this offer and waits, or is in its trip: [{ reservation, option }], in the order they are taken. */
async function waitingFor(offerId) {
  const asked = () => supabaseAdmin.from('CrewDayReservationOption').select('*, reservation:CrewDayReservation!CrewDayReservationOption_reservation_id_fkey!inner(*)').eq('proposal_id', offerId).in('reservation.status', ['open', 'assigned']);
  // A database from before the table has nobody waiting.
  if (!switches.on('reserve_first') && NO_TABLE.includes((await asked().limit(1)).error?.code)) return [];
  const data = await require('./clock').everyRow(asked, 'reservation_waiting');
  // Nobody is taken into the trip of a crew it has a block with. One that is in its group already is given back by itself (./tripGroups.js).
  const crew = data.length ? (await offers().load(offerId))?.business_user_id : null;
  const blocks = await streetBlocks.between(data.map(({ reservation }) => reservation.user_id), [crew]);
  const list = data.filter(({ reservation }) => reservation.status !== 'open' || !blocks.has(reservation.user_id, crew)).map(({ reservation, ...option }) => ({ reservation, option })).filter(({ reservation, option }) => (reservation.status === 'open' ? Date.parse(option.consent_at) === Date.parse(reservation.consent_at) : String(reservation.assigned_option_id) === String(option.id)));
  return [...list.filter((one) => one.reservation.status === 'assigned').sort(byTurn), ...list.filter((one) => one.reservation.status === 'open').sort(byTurn)];
}
const WHY = { DAY_FULL: (name) => `${name}'s day filled up before it was your turn.`, PAID_ROUTES_PAUSED: (name, date) => `${name} on ${date} couldn't take another home.` };
/**
 * The crew's day is open: its homes become visits, those of its group first, then whoever else reserved it, while there are places. Answers how many.
 * It may be called again after a crash and goes on where it stopped. `opening`: the day opens this very moment, and may have been changed while it waited for Pantopus. `tapped`: the home that opened it in its own tap, which hears at once also at night.
 */
async function takeAll(offer, day, { opening = false, tapped = null } = {}) {
  if (!offer?.crew_day_id || !day) return 0;
  let taken = 0;
  const waits = yesAhead().waits(offer, day.timezone);
  const byItself = Boolean(offer.worth?.yes_ahead?.opened);
  const facts = await store.crewFacts([offer.business_user_id]);
  const [name, date] = [nameOf(facts, offer), rules.formatDay(offer.service_date, { long: true })];
  const reworded = (await offers().reworded([{ offer, day }])).has(String(day.id));
  for (const { reservation, option } of await waitingFor(offer.id)) {
    /* eslint-disable no-await-in-loop -- eight at most get a place, one after the other under the lock for room */
    let theirs = reservation;
    const later = waits && String(reservation.id) !== String(tapped);
    try {
      // Off: nobody gets a visit without a tap of their own any more. One that was already made is still noted.
      if (!switches.on('reserve_first') && !rules.COMMITTED.includes((await visitOf(reservation))?.status)) {
        if (reservation.status === 'assigned') await release(reservation, { from: ['assigned'], tell: false });
        continue; // eslint-disable-line no-continue -- it waits, ends by the clock, or leaves
      }
      // The list is some moments old by now: a block since then keeps this home out, and only a visit that is there already goes by its own rules.
      if (!rules.COMMITTED.includes((await visitOf(reservation))?.status) && await streetBlocks.across(reservation.user_id, offer.business_user_id)) {
        if (reservation.status === 'assigned') await release(reservation, { from: ['assigned'], tell: false, tried: [String(offer.id)], without: option.id, said: GONE, later });
        continue; // eslint-disable-line no-continue
      }
      // The day isn't what this home said yes to (./offers.js, changedSince). Its yes is for nothing else.
      // By a yes given beforehand it opened without its crew looking at these homes: then each one's own yes is compared too.
      if ((offers().changedSince(offer, day, reservation.service, { words: opening || reworded || reservation.status === 'assigned' }) || (byItself && !agreedTo(offer, option))) && !rules.COMMITTED.includes((await visitOf(reservation))?.status)) {
        if (reservation.status === 'assigned') await release(reservation, { from: ['assigned'], tried: [String(offer.id)], without: option.id, text: CHANGED, later });
        else await withoutChanged(reservation, option, { tell: byItself, later });
        continue; // eslint-disable-line no-continue
      }
      if (reservation.status === 'open') theirs = await assign(reservation, option);
      if (await toVisit(theirs, option, offer, day, { tell: !later })) taken += 1;
    } catch (err) {
      logger.warn('crewDay.reservation_no_visit', { reservationId: reservation.id, code: err.code, error: err.message });
      if (LEFT_TO_CLOCK.includes(err.code) || err.status >= 500) continue; // eslint-disable-line no-continue -- the clock tries again
      const why = (WHY[err.code] || ((n, d) => `${n} on ${d} didn't work out.`))(name, date);
      if (err.code === 'CARD_DECLINED') await cardFailed(theirs, ['assigned'], { later }).catch((again) => logger.warn('crewDay.reservation_not_ended', { reservationId: reservation.id, error: again.message }));
      else if (theirs.status === 'assigned') await release(theirs, { from: ['assigned'], tried: [String(offer.id)], text: why, said: lasts(why), later }).catch((again) => logger.warn('crewDay.reservation_not_released', { reservationId: reservation.id, error: again.message }));
      // It missed the last place: it waits for its other days, or hears that there is none. Of a day that opened by itself it hears in any case, once.
      else if (err.code === 'DAY_FULL') await (byItself && opening ? missed(reservation, option, why, { tell: true, later }) : endIfNoneLeft(reservation, lasts(why), { later })).catch((again) => logger.warn('crewDay.reservation_later', { reservationId: reservation.id, error: again.message }));
    }
    /* eslint-enable no-await-in-loop */
  }
  return taken;
}

/** A visit that came of a reservation ended (./bookings.js, end). The home's own choice ends both; else its other alternatives count again. */
async function visitEnded(booking, day) {
  const { data: reservation, error } = await supabaseAdmin.from('CrewDayReservation').select('*, option:CrewDayReservationOption!crew_day_reservation_assigned_fkey(offer:proposal_id(crew_day_id))').eq('id', booking.reservation_id).eq('status', 'visit').maybeSingle();
  if (error) throw store.unavailable('reservation_visit_ended', error);
  if (!reservation) return;
  if (booking.cancelled_by === 'household') {
    await finish(reservation, 'left', ['visit']);
    return;
  }
  // Its card wasn't mended in time, and it heard that already (./schedule.js).
  if (String(booking.cancel_reason || '').split('|')[0] === 'card_not_fixed') {
    await cardFailed(reservation, ['visit'], { tell: false });
    return;
  }
  // It had moved to another day by itself (./anotherDay.js): it isn't put back on the one it left. It heard that this day was called off, and picks anew.
  if (reservation.assigned_option_id && String(reservation.option?.offer?.crew_day_id) !== String(booking.crew_day_id)) {
    await finish(reservation, 'moved', ['visit']);
    return;
  }
  const facts = await store.crewFacts([day.business_user_id]);
  // The day itself goes on: this crew doesn't come to this home, and isn't given it once more.
  const goesOn = (await store.getDay(booking.crew_day_id))?.status !== 'cancelled';
  await release(reservation, { from: ['visit'], without: goesOn ? reservation.assigned_option_id : null, text: `${nameOf(facts, day)} can't come on ${rules.formatDay(booking.service_date, { long: true })}. You don't have to do anything.` });
  const request = reservation.request_id && await store.getDay(reservation.request_id, { kind: 'request' });
  if (request) await lookAgain(request);
}
/** A place got free on an open day: a home that agreed to this very offer takes it (CREW_DAY_REPLACEMENTS). */
async function fill(day) {
  if (!switches.on('replacements') || !switches.on('reserve_first') || day.status !== 'open') return 0;
  const { data: offer, error } = await supabaseAdmin.from('CrewDayProposal').select('*').eq('crew_day_id', day.id).eq('status', 'opened').limit(1).maybeSingle();
  if (error) throw store.unavailable('reservation_fill', error);
  const now = offer && await store.getDay(day.id);
  return now && bookings().isTaking(now) && !tooNear(now) ? takeAll(offer, now) : 0;
}

/** This home booked a visit for this work by itself: what it had reserved and wasn't taken yet ends. */
async function bookedElsewhere(booking, day) {
  if (!switches.on('reserve_first') || !booking.address_key) return;
  const mine = (await ofHomes([booking.address_key], day.service)).get(booking.address_key);
  if (mine?.status === 'open') await finish(mine, 'own_visit', ['open']);
}
/** What this person's own reservation at that address stands in the way with, `visit` or `assigned`, or null: only its own person is told why it can't get a second one. */
async function theirsIs(addressKey, service, userId) {
  if (!switches.on('reserve_first') || !addressKey || !userId) return null;
  const mine = (await ofHomes([addressKey], service)).get(addressKey);
  return ['assigned', 'visit'].includes(mine?.status) && String(mine.user_id) === String(userId) ? mine.status : null;
}
/** It left the street, or took its request back: with it goes what it had reserved there. */
async function leftStreet(requestId, userId, homeId = null) {
  const theirs = supabaseAdmin.from('CrewDayReservation').select('id, status, assigned_option_id, options:CrewDayReservationOption!CrewDayReservationOption_reservation_id_fkey(id, proposal_id)');
  // A reservation outlives the request it was made on.
  let query = (requestId ? theirs.eq('request_id', requestId) : theirs.is('request_id', null)).eq('user_id', userId).in('status', ['open', 'assigned']);
  if (homeId) query = query.eq('home_id', homeId);
  const { data, error } = await query;
  if (error && NO_TABLE.includes(error.code)) return;
  if (error) throw store.unavailable('reservation_left', error);
  for (const one of data) if (await finish(one, 'left', ['open', 'assigned']) && groupOf(one)) await groupWithout(groupOf(one)); // eslint-disable-line no-await-in-loop -- one or two homes
}

/** Its account is being deleted (./bookings.js, forgetHousehold): what waits or is in a group ends as if it had left, so that the crew of a group hears. */
async function forgetPerson(userId) {
  const { data, error } = await supabaseAdmin.from('CrewDayReservation').select('request_id').eq('user_id', userId).in('status', ['open', 'assigned']);
  if (error && NO_TABLE.includes(error.code)) return;
  if (error) throw store.unavailable('reservation_forget', error);
  for (const id of new Set(data.map((one) => one.request_id))) await leftStreet(id, userId); // eslint-disable-line no-await-in-loop -- a person's one or two streets
}

// ── The clock ──────────────────────────────────────────────────

/** Whether this reservation was once saved whole: `make` writes that down last. */
async function wasSaved(reservation) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('id').eq('kind', 'reservation_made').eq('data->>reservation_id', String(reservation.id)).limit(1);
  if (error) throw store.unavailable('reservation_saved', error);
  return data.length > 0;
}
/** Why none of a home's days is left, where the usual words wouldn't be true, or null. `stood`: where each of them stands (standOf). */
async function whyNone(stood) {
  if (stood.every((one) => one.state_text === 'Changed')) return CHANGED;
  const comes = stood.filter((one) => one.day?.status === 'open');
  const full = comes.find((one) => one.state_text === 'Full');
  if (full) return lasts(WHY.DAY_FULL(nameOf(await store.crewFacts([full.offer.business_user_id]), full.offer)));
  return comes.some((one) => one.blocked) ? GONE : null;
}
/** From 8 AM on: what homes didn't hear at night, if it is still so. Each is told once, by the notice's own key, and a visit as if it had been told then. */
async function tellMorning(now) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('id, crew_day_id, created_at, data').eq('kind', LATER).gte('created_at', new Date(now - DAY_MS).toISOString()).order('created_at').limit(1000);
  if (error) throw store.unavailable('reservation_morning', error);
  for (const { id, crew_day_id: dayId, created_at: at, data: said } of data) {
    /* eslint-disable no-await-in-loop -- one home after the other */
    try {
      const about = await store.getDay(dayId);
      const one = about && tripGroups().mayHear(new Date(now), about.timezone) ? await byId(said.reservation_id) : null;
      if (!one) continue; // eslint-disable-line no-continue
      if (said.what === 'visit') {
        const visit = await visitOf(one);
        if (String(visit?.id) === String(said.booking_id) && rules.COMMITTED.includes(visit.status)) await notices().reservationVisit(about, visit, one);
      } else if (said.what === 'ended') {
        // Not where this home has reserved anew since.
        if (one.status === 'ended' && (await ofHomes([one.address_key], one.service)).get(one.address_key)?.id === one.id) await notices().reservationEnded(about, one, said.title, said.text);
      } else if (one.status === 'open' && Date.parse(one.consent_at) <= Date.parse(at)) await notices().reservationAgain(about, one, said.text, id);
    } catch (err) {
      logger.warn('crewDay.reservation_later', { reservationId: said.reservation_id, error: err.message });
    }
    /* eslint-enable no-await-in-loop */
  }
}
/** Ends what lasted too long or can't take place any more, goes on where a server stopped, and deletes what ended thirty days ago. Runs also while it is off. */
async function run(now = Date.now()) {
  const at = (days) => new Date(now - days * DAY_MS).toISOString();
  const result = { reservations_ended: 0, reservations_told: 0, reservations_deleted: 0 };
  const { count, error } = await supabaseAdmin.from('CrewDayReservation').delete({ count: 'exact' }).eq('status', 'ended').lte('ended_at', at(GONE_DAYS));
  // A database from before the table has none of them.
  if (error && NO_TABLE.includes(error.code)) return result;
  if (error) throw store.unavailable('reservation_delete', error);
  result.reservations_deleted = count || 0;
  const data = await require('./clock').everyRow(() => supabaseAdmin.from('CrewDayReservation').select('*, options:CrewDayReservationOption!CrewDayReservationOption_reservation_id_fkey(*)').in('status', LIVE), 'reservation_run');
  const isFresh = (one) => now - Date.parse(one.updated_at) <= UNFINISHED_MS;
  for (const one of data) if (one.status === 'open') Object.assign(one, { had: one.options.length, options: current(one) });
  const stand = await standOf(data.flatMap((one) => one.options), data);
  for (const one of data) {
    /* eslint-disable no-await-in-loop -- one home after the other */
    try {
      const request = async () => (one.request_id ? store.getDay(one.request_id, { kind: 'request' }) : null);
      if (one.status === 'open' && one.consent_at <= at(KEPT_DAYS)) {
        if (await finish(one, 'too_long', ['open'])) { result.reservations_ended += 1; const asked = await request(); if (asked) await notices().reservationEnded(asked, one, ...ENDED.too_long).catch(() => {}); }
      } else if (one.status === 'open' && !one.options.length && (isFresh(one) || await goOn(one))) {
        // Its yes is just being written, or was cut in half and stands now.
        continue; // eslint-disable-line no-continue
      } else if (one.status === 'open' && !one.had && (!one.request_id || await wasSaved(one))) {
        // Its only days went away with somebody's request: nothing went wrong, and no crew can come.
        await endAsUnable(one, await request());
        result.reservations_ended += 1;
      } else if (one.status === 'open' && !one.options.length) {
        // Its yes, or a change of it, was cut in half and never sent again.
        if (await finish(one, 'unfinished', ['open'])) { result.reservations_ended += 1; const asked = await request(); if (asked) await notices().reservationEnded(asked, one, ...ENDED.unfinished).catch(() => {}); }
      } else if (one.status === 'open' && !one.options.some((o) => stand.get(String(o.id)).state === 'possible')) {
        // A day that opened by itself at night did that, its own or another one of that crew: it hears in the morning.
        const stood = one.options.map((o) => stand.get(String(o.id)));
        if (stood.some(({ offer, asked }) => offer && asked && (yesAhead().waits(offer, asked.timezone) || (offer.worth?.closed_night && !tripGroups().mayHear(new Date(), asked.timezone))))) continue; // eslint-disable-line no-continue
        await endAsUnable(one, await request(), await whyNone(stood));
        result.reservations_ended += 1;
      } else if (one.status === 'open' && one.consent_at <= at(SOON_DAYS)) {
        const asked = await request();
        if (asked && await notices().reservationEnding(asked, one, new Date(Date.parse(one.consent_at) + KEPT_DAYS * DAY_MS)).catch(() => false)) result.reservations_told += 1;
      } else if (one.status === 'visit') {
        const visit = await visitOf(one);
        if (!visit || visit.status === 'paid' || rules.doneFree(visit)) await finish(one, 'done', ['visit']);
        else if (rules.ENDED.includes(visit.status)) await visitEnded(visit, await store.getDay(visit.crew_day_id));
      } else if (one.status === 'assigned' && now - Date.parse(one.updated_at) > TAKING_MS) {
        const option = one.options.find((o) => String(o.id) === String(one.assigned_option_id));
        const { offer, day } = stand.get(String(option.id));
        // Its place is kept for it, so a full day is no reason: the database counts it in.
        if (await noteVisit(one)) continue; // eslint-disable-line no-continue
        if (offer?.status === 'opened' && day && bookings().isTaking(day)) await takeAll(offer, day);
        // Its crew has said yes and the day is being opened this very moment. Should that fail, the offer goes back to its crew (./offers.js, run).
        // One that Pantopus still looks at keeps its homes, unless its crew changed it or nobody answered in time.
        else if (offer?.status === 'opened' && (!day || (WAITING.includes(day.status) && !offers().changedSince(offer, day, one.service) && !tooNear(day)))) continue; // eslint-disable-line no-continue
        else if (offer?.status === 'opened' && day && offers().changedSince(offer, day, one.service)) await release(one, { from: ['assigned'], tried: [String(offer.id)], without: option.id, text: CHANGED });
        // A server stopped while it put a group back (./tripGroups.js, undo).
        else if (offer && offers().standing(offer) === 'pending') await back(one, ['assigned'], { since: one.assigned_at });
        else if (!offer || offers().standing(offer) !== 'chosen') await release(one, { from: ['assigned'], text: 'That day can\'t take place.' });
      }
    } catch (err) {
      logger.warn('crewDay.reservation_later', { reservationId: one.id, error: err.message });
    }
    /* eslint-enable no-await-in-loop */
  }
  await tellMorning(now);
  return result;
}

module.exports = { MOST, KEPT_DAYS, GONE_DAYS, isOn, view, preview, cardSetup, make, change, numbered, settle, leave, forPage, mustStillFit, bandsFor, waitingFor, agreedTo, GONE, assign, back, protect, fill, release, takeAll, visitEnded, bookedElsewhere, theirsIs, leftStreet, forgetPerson, run };
