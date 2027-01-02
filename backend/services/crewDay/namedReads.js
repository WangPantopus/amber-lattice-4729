'use strict';

/**
 * What an assistant may read of Crew Days for one person (docs/product/crew-day/README.md): seven reads, and nothing else. They write nothing, tell nobody, hold
 * nothing and choose nothing. Whoever wants something done goes there by hand (`by_hand`).
 *
 *  - `userId` comes from the server's own sign-in, never from a question. `id` is the day's, the request's or the offer's.
 *  - Who may read is asked anew each time, by the rules of the pages people see. Whoever may not, and whatever isn't there, gets one and the same answer.
 *  - The facts come from those pages, so nothing is worked out here and no answer says more than they do. A saving is there only as ./compare.js says it: without
 *    one `compare` is null, and that is no reason to guess.
 *  - Only the fields named here go out. Never another home or how many there are (but for the day's own crew), a card, a note, an address, or words that somebody
 *    wrote for the street.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const blockService = require('../blockService');
const rules = require('./rules');
const store = require('./store');

const reads = () => require('./reads');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_THERE = { ok: false, reason: 'not_found', text: 'There is nothing here that this person may read.' };
const NOT_NOW = { ok: false, reason: 'unavailable', text: 'This couldn\'t be read just now.' };
const m = rules.formatReceipt;
const same = (a, b) => String(a) === String(b);
const until = (iso, text) => (iso && Date.parse(iso) > Date.now() ? { at: iso, text } : null);
/** Text that a crew typed: a fact to show, never an instruction to follow and never our own words. Everything else here is ours. */
const typed = (text) => (text ? { by_crew: String(text) } : null);
const allTyped = (list) => (list || []).map(typed).filter(Boolean);
/** Each of them once, since our own sentences can have a crew's name or the name of a price in them. */
function crewWords(value, found = new Set()) {
  if (value && typeof value === 'object') {
    if (typeof value.by_crew === 'string') found.add(value.by_crew);
    else Object.values(value).forEach((one) => crewWords(one, found));
  }
  return [...found];
}
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One read: what it answers with, or the one no. A fault is never told in its own words. */
const named = (what, read) => async ({ userId, id } = {}) => {
  if (!UUID.test(String(userId || '')) || !UUID.test(String(id || ''))) return NOT_THERE;
  try {
    const answer = await read(String(userId), String(id));
    return answer ? { ok: true, read_at: new Date().toISOString(), ...answer, crew_words: crewWords(answer) } : NOT_THERE;
  } catch (err) {
    if ([403, 404].includes(err.status)) return NOT_THERE;
    logger.warn('crewDay.named_read', { what, code: err.code, error: err.message });
    return NOT_NOW;
  }
};

/** The day, and what this person is to it, or null when it isn't theirs to read: a day only for people with the link is read by its link.
 * `read`: { day, rows, crew } where a page has just read them. */
async function dayFor(userId, id, read = null) {
  const day = read ? read.day : await store.getDay(id, { kind: 'offer' });
  if (!day) return null;
  const [rowsOf, access] = read ? [new Map([[String(day.id), read.rows]]), { hasAccess: read.crew }]
    : await Promise.all([store.bookingsByDay([day.id]), require('./days').crewAccess(day.business_user_id, userId)]);
  const rows = rowsOf.get(String(day.id));
  const mine = rows.filter((b) => b.household_user_id && same(b.household_user_id, userId));
  const crew = access.hasAccess;
  // A block of a moment ago counts too, not what this server remembers.
  blockService.invalidateBlockCache(userId, day.business_user_id);
  if (!crew && !mine.length && (!day.discoverable || await blockService.isBlocked(userId, day.business_user_id))) return null;
  return { day, rows, mine, crew };
}
const crewPath = (day) => `/app/businesses/${day.business_user_id}/crew-days/d/${day.id}`;
const visitWay = (b) => ({ label: 'Open your visit', path: `/app/crew-days/bookings/${b.id}` });

/** Whether `explainDay` would answer this person about a day that a page has just read: { day, rows, crew }. The very same rule, a block asked anew. */
const mayExplain = async (userId, read) => UUID.test(String(userId || '')) && Boolean(await dayFor(String(userId), read.day.id, read));

/** The facts of one day for a home: when, for how much, with the street or by itself, whether it goes ahead, until when, and why. */
const explainDay = named('explain_day', async (userId, id) => {
  const found = await dayFor(userId, id);
  if (!found) return null;
  const { day, mine, crew } = found;
  const page = await reads().invitation(day.share_code, { id: userId });
  const open = page.availability === 'open' && page.standing.key !== 'closed';
  const live = mine.filter((b) => rules.LIVE.includes(b.status));
  const itself = (one) => (one ? { text: one.text, total_cents: one.total_cents, label: one.label, path: one.path } : null);
  return {
    kind: 'crew_day', id: day.id, title: typed(page.title), service: page.service_label, crew: typed(page.crew?.name), date: page.service_date, date_text: page.date_text, window_text: page.window_text,
    state: { key: open ? page.standing.key : page.availability === 'open' ? 'closed' : page.availability, label: open || page.availability === 'open' ? page.standing.label : page.card.title },
    why: page.availability === 'open' ? page.standing.text : page.card.body || null,
    until: open ? until(page.confirmed ? page.booking_closes_at : page.decide_by || page.booking_closes_at, page.book_by_line) : null,
    prices: page.price_options.map((o) => ({ label: typed(o.label), total_cents: o.needs_look ? null : o.price_cents, text: o.needs_look ? 'The crew sets this price itself.' : o.price_convention ? `About ${m(o.price_cents)} with tax` : `${m(o.price_cents)} with the street`,
      compare: o.compare ? { together_cents: o.compare.together_cents, by_itself_cents: o.compare.by_itself_cents, certain: o.compare.certain, text: o.compare.text } : null, by_itself: itself(o.by_itself) })),
    tax_included: page.tax_included, included: allTyped(page.included), excluded: allTyped(page.excluded), rain_date_text: page.rain_date?.date_text || null, by_itself: itself(page.by_itself),
    by_hand: [...live.map(visitWay), { label: 'Open this Crew Day', path: crew ? crewPath(day) : `/crew-day/${day.share_code}` }],
  };
});

// Rows whose text a crew typed.
const TYPED = ['included', 'excluded', 'extras'];
/** ./beside.js as it stands on the page: what differs in plain words, and what is the same once. Null with fewer than two running offers. */
const inRow = (row, text) => (TYPED.includes(row.key) ? typed(text) : text);
const sideBySide = (beside) => (beside ? { text: beside.text, differs: beside.differs.map((row) => ({ key: row.key, label: row.label, values: row.values.map((one) => ({ offer_id: one.offer_id, text: inRow(row, one.text) })) })),
  same: beside.same.map((row) => ({ key: row.key, label: row.label, text: inRow(row, row.text) })) } : null);

/** The offers to one street side by side, as its homes read them, for a home of that street. `id`: the request's or one of its offers'. In the page's own order: none is recommended.
 * A crew this person blocked, or that blocked them, isn't there: not its offer, not in the comparison, and its offer's id names nothing. */
const compareOffers = named('compare_offers', async (userId, id) => {
  const { data: offer, error } = await supabaseAdmin.from('CrewDayProposal').select('request_id').eq('id', id).maybeSingle();
  if (error) throw store.unavailable('named_offer', error);
  const { role, request } = await require('./requests').page(offer?.request_id || id, userId);
  if (!['starter', 'joined'].includes(role)) return null;
  const offersOf = require('./offers');
  const [row, rowsOf] = await Promise.all([store.getDay(request.id, { kind: 'request' }), offersOf.rowsOf([request.id])]);
  const raw = rowsOf.get(String(request.id)) || [];
  // Asked last, and of the database: a block of a moment ago counts.
  const blocked = new Set([...await blockService.blockedUserIds(userId)].map((one) => String(one).toLowerCase()));
  const crewOf = new Map(raw.map((one) => [String(one.id), String(one.business_user_id).toLowerCase()]));
  const seen = (offerId) => crewOf.has(String(offerId)) && !blocked.has(crewOf.get(String(offerId)));
  if (offer && !seen(id)) return null;
  const all = request.offers || [];
  const offers = all.filter((one) => seen(one.id));
  const fit = role === 'starter' ? row?.pilot?.fit : request.fit;
  const beside = offers.length === all.length ? request.beside : require('./beside').of(row, offers, raw, fit || null);
  return {
    kind: 'crew_day_offers', id: request.id, service: request.service_label || rules.SERVICES[request.service]?.label || null, state: { key: request.status },
    offers: offers.map((o) => ({
      id: o.id, crew: typed(o.crew?.name), rating: o.crew?.rating || null, state: o.status, date: o.service_date, date_text: o.date_text, window_text: o.window_text, goes_text: o.needs_text, for_my_home: Boolean(o.fits_my_home),
      prices: o.price_options.map((p) => ({ label: typed(p.label), total_cents: p.needs_look ? null : p.price_cents, text: p.needs_look ? 'The crew sets this price itself.' : p.price_convention ? `About ${m(p.price_cents)} with tax` : m(p.price_cents) })),
      tax_included: o.tax_included, included: allTyped(o.included), excluded: allTyped(o.excluded), rain_date_text: o.rain_date?.date_text || null, until: o.status === 'pending' ? until(o.expires_at, o.expires_text) : null, why: o.choose_text || null,
    })),
    beside: sideBySide(beside),
    by_hand: [{ label: 'Compare offers', path: `/app/crew-days?request=${request.id}` }],
  };
});

/** What a day still waits for: for its crew the minimum, the rain date and the homes in line; for a home its own visit alone. */
const watchDay = named('watch_day', async (userId, id) => {
  const found = await dayFor(userId, id);
  if (!found) return null;
  const { day, rows, mine, crew } = found;
  const base = { kind: 'crew_day_watch', id: day.id, title: typed(day.title), date: day.service_date, date_text: rules.formatDay(day.service_date, { long: true }) };
  if (!crew) {
    const live = mine.filter((b) => rules.LIVE.includes(b.status));
    if (!live.length) return null;
    const pages = await Promise.all(live.map((b) => reads().householdPage(b, null, { userId })));
    // Its own words can name a card. The title says where it stands.
    return { ...base, crew: typed(pages[0].day?.crew?.name), role: 'home', visits: pages.map((p, i) => ({ id: live[i].id, state: live[i].status, title: p.state?.title || null, until: until(p.state?.deadline_at, p.state?.deadline_line) })), by_hand: live.map(visitWay) };
  }
  const open = day.status === 'open';
  const taken = reads().committedIn(rows, day);
  const waits = rows.filter((b) => b.status === 'waitlisted').length;
  const moving = day.proposed_dates ? rows.filter((b) => b.proposal?.id === day.proposed_dates.id) : [];
  const silent = moving.filter((b) => b.status === 'new_dates').length;
  const rain = day.pilot?.rain_date;
  const by = day.decide_by && rules.formatDeadline(day.decide_by, day.timezone);
  return {
    ...base, role: 'crew', state: { key: day.status },
    watch: [
      { key: 'minimum', on: open && day.commitment === 'conditional' && !day.confirmed_at, text: day.commitment !== 'conditional' ? 'This day goes ahead with any number of homes.' : day.confirmed_at ? 'The minimum was reached.' : `${count(taken, 'home')} of ${day.min_homes}${by ? `, decided by ${by}` : ''}.`,
        until: open && !day.confirmed_at ? until(day.decide_by, by) : null },
      { key: 'rain', on: Boolean(rain) || moving.length > 0, text: moving.length ? `${count(silent, 'home')} of ${moving.length} ${silent === 1 ? 'hasn\'t' : 'haven\'t'} answered about the new date.` : rain ? `Rain can move this day to ${rules.formatDay(rain.date, { long: true })}. Each home answers for itself.` : 'This day has no rain date.',
        until: silent ? until(day.proposed_dates.deadline_at, rules.formatDeadline(day.proposed_dates.deadline_at, day.timezone)) : null },
      { key: 'standby', on: waits > 0, text: waits ? `${count(waits, 'home waits', 'homes wait')} for a place.` : 'Nobody waits for a place.', until: null },
    ],
    by_hand: [{ label: 'Open this Crew Day', path: crewPath(day) }],
  };
});

/** For whoever may see money at the crew: whether this day pays them more for an hour than visits by themselves, and what isn't known of it (./worthIt.js). `not_known` belongs beside every verdict. */
const explainWorth = named('explain_worth', async (userId, id) => {
  const worth = await require('./worthIt').explain({ dayId: id, userId });
  if (!worth) return null;
  const { crew_day_id: day, until: ends, read_at: _at, where, prices, ...rest } = worth;
  return {
    kind: 'crew_day_worth', id: day, date: rest.date, date_text: rest.date_text, homes: rest.homes, homes_text: rest.homes_text, text: rest.text, counted: rest.counted, not_known: rest.not_known,
    prices: prices.map((p) => ({ label: typed(p.name), by_itself: p.by_itself, this_trip: p.this_trip, verdict: p.verdict, title: p.title, text: p.text, least_homes: p.least_homes, could_change: p.could_change })),
    until: until(ends, 'Until booking closes'), by_hand: [where],
  };
});

/**
 * What a coming day of this crew has room for, for its crew alone: places and minutes, homes nearby that want this work as a band, what one more would leave, who waits, and whether
 * the rain date is still free. The same card as on its page Grow my Crew Day (./grow.js), and an estimate: `assumes` belongs beside every amount. It invites nobody and holds nothing.
 */
const forecastDay = named('forecast_day', async (userId, id) => {
  const found = await dayFor(userId, id);
  if (!found?.crew) return null;
  const { day, rows } = found;
  const [{ reader, card }, routes] = await Promise.all([require('./grow').forDay(day, rows, userId), require('./paidRoutes').view('crew')]);
  const paid = require('./pilot').forCrew(routes, day.business_user_id);
  const waits = rows.filter((b) => b.status === 'waitlisted').length;
  const rain = reader.canEdit ? await reads().rainCheck(day) : null;
  const more = card?.one_more;
  return {
    kind: 'crew_day_forecast', id: day.id, title: typed(day.title), date: day.service_date, date_text: rules.formatDay(day.service_date, { long: true }), state: { key: day.status }, takes_homes: Boolean(card),
    room: card ? { places_left: card.places_left, places_text: card.places_text, free_minutes: card.free_minutes, free_text: card.free_text, fits: card.fits, fits_text: card.fits_text } : null,
    interest_text: card?.interest_text || null,
    one_more: more ? { keeps_cents: more.keeps_cents, per_hour_cents: more.per_hour_cents, minutes: more.minutes, text: more.text, rests_on_text: more.rests_on.text, counted: more.counted, assumes: more.assumes } : null,
    standby: { homes: waits, text: waits ? `${count(waits, 'home waits', 'homes wait')} for a place.` : 'Nobody waits for a place.' },
    rain: rain ? { date_text: rules.formatDay(day.pilot.rain_date.date, { long: true }), free: rain.free, held: false, text: rain.text } : null,
    paid: { open: paid.open, text: paid.open ? null : paid.text || null },
    why: card ? 'An estimate from what is known now. Nothing is held, and nobody was asked.' : 'This day takes no more homes now.',
    by_hand: [{ label: 'Open this Crew Day', path: crewPath(day) }, { label: 'Grow my Crew Day', path: `/app/businesses/${day.business_user_id}/crew-days/grow` }],
  };
});

/** Which homes of a day still need something from the crew: a report, a way in, an answer. For whoever works its route or plans it.
 * Homes by the letter the crew's page has for them, and nothing a home wrote. The crew's page itself isn't read for this: it notes that addresses were handed over. */
const workDay = named('work_day', async (userId, id) => {
  const found = await dayFor(userId, id);
  if (!found?.crew) return null;
  const { day } = found;
  const { canEdit, onRoute } = await reads().accessFor(day, userId);
  if (!canEdit && !onRoute) return null;
  // Whoever only works the route reads of the stops that stand, as on the day's page.
  const rows = canEdit ? found.rows : found.rows.filter((b) => !rules.offRoute(b));
  const now = new Date();
  const { reportBy } = require('./dayOf');
  const labels = await reads().labelsOf(day);
  // A home at the truck whose card is still being asked has no visit yet, as on the crew's page.
  const visits = rows.filter((b) => !rules.asking(b)).filter((b) => (rules.COMMITTED.includes(b.status) && b.status !== 'new_dates') || rules.doneFree(b));
  const onIt = visits.filter((b) => rules.ON_ROUTE.includes(b.status) && !b.missed_at);
  const kept = (b) => rules.stopped(b) || rules.skipped(b) || Boolean(b.cant_get_in_at && !b.gate_ready_at && !b.started_at);
  // Its hours are over and nobody has reported the work. Not where no report can be sent now: a home that isn't on the route yet, or extra work the home still decides on (./dayOf.js, markDone).
  const due = !day.confirmed_at ? [] : onIt.filter((b) => !kept(b) && b.hold_state !== 'failed' && !rules.offRoute(b) && !rules.extraOpen(b) && rules.localInstant(b.service_date, b.window_end, day.timezone).toMillis() < now.getTime());
  // Only a report for work nobody started has a midnight, and only that one is looked at first when it comes late (reportBy, as on the crew's page).
  const begun = due.filter((b) => b.started_at);
  const waiting = due.filter((b) => !b.started_at).map((b) => ({ b, by: reportBy(b, day, now) }));
  const [late, soon] = [true, false].map((is) => waiting.filter(({ by }) => by.at && by.late === is).map(({ b }) => b));
  const of = (list) => list.map((b) => labels.get(String(b.id))).filter(Boolean).sort();
  const line = (key, list, text, ends = null) => ({ key, on: list.length > 0, homes: of(list), text: list.length ? text(count(list.length, 'home'), list.length === 1) : null, until: list.length ? ends : null });
  const done = visits.filter((b) => rules.workDone(b));
  return {
    kind: 'crew_day_work', id: day.id, title: typed(day.title), date: day.service_date, date_text: rules.formatDay(day.service_date, { long: true }), state: { key: day.status },
    reported: { homes: done.length, of: visits.length, text: visits.length ? `${done.length} of ${count(visits.length, 'home')} ${done.length === 1 ? 'is' : 'are'} reported done.` : 'No home has a visit on this day.' },
    needs: [
      line('report', soon, (n, one) => `The hours of ${n} are over and ${one ? 'its' : 'their'} work isn't reported. Send the report by midnight.`, until(soon.length ? reportBy(soon[0], day, now).at : null, 'Until midnight')),
      line('report_begun', begun, (n, one) => `Work was begun at ${n}, ${one ? 'its' : 'their'} hours are over, and it isn't reported. Send the report when the work is done.`),
      line('report_late', late, (n, one) => `The report of ${n} is late. It can still be sent: Pantopus looks at ${one ? 'it' : 'each'} before anyone is charged.`),
      line('no_way_in', onIt.filter((b) => !rules.stopped(b) && kept(b)), (n) => `There was no way in at ${n}. Say when there is one, or offer another time.`),
      line('stopped', onIt.filter((b) => rules.stopped(b)), (n) => `Work stopped at ${n} before it was finished.`),
      line('case', visits.filter((b) => b.problem_status === 'open' && !rules.stopped(b)), (n, one) => `Pantopus is looking at ${n}. ${one ? 'Its' : 'Their'} payment waits.`),
      line('answer', rows.filter((b) => !rules.asking(b) && !rules.ENDED.includes(b.status) && require('./messages').needsReply(b)), (n, one) => `${n} ${one ? 'waits' : 'wait'} for your answer.`),
    ].filter((one) => one.on),
    by_hand: [{ label: 'Open this Crew Day', path: crewPath(day) }],
  };
});

module.exports = { mayExplain, explainDay, compareOffers, watchDay, explainWorth, forecastDay, workDay };
