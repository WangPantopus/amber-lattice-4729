'use strict';

/**
 * What each side reads. The invitation: the offer and counts the crew chose to show, never a household. A household's own
 * page: its agreement, what happens next, its private thread. The crew's day: its homes by what they need. A neighbor
 * never reads another home, and the crew reads an address and the access instructions only when ./access.js says so.
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const blockService = require('../blockService');
const rules = require('./rules');
const teams = require('./teams');
const linkEnd = require('./linkEnd');
const walkUp = require('./walkUp');
const hearAgain = require('./hearAgain');
const season = require('./season');
const dayTime = require('./dayTime');
const again = require('./again');
const store = require('./store');
const words = require('./words');
const access = require('./access');
const cards = require('./cards');
const money = require('./money');
const messages = require('./messages');
const photos = require('./photos');
const bookings = require('./bookings');
const days = require('./days');
const dayOf = require('./dayOf');
const problems = require('./problems');
const steps = require('./steps');
const extras = require('./extras');
const stops = require('./stops');
const paidRoutes = require('./paidRoutes');
const logger = require('../../utils/logger');
const anotherDay = require('./anotherDay');
const pilot = require('./pilot');
const brought = require('./brought');
const lengths = require('./lengths');
const packages = require('./packages');
const publicly = require('./publicly');
const compare = require('./compare');
const people = require('./people');
const moved = require('./moved');
const late = require('./late');
const cases = require('./cases');
const links = require('./links');
const asks = require('./asks');
const askDate = require('./askDate');
const debits = require('./debits');

const { CrewDayError } = rules;
const isCommitted = (b) => rules.COMMITTED.includes(b.status);
/** The day's places that are taken. */
const committedIn = (rows, day) => rows.filter((b) => (isCommitted(b) || rules.doneFree(b)) && !moved.gone(b, day)).length;
const serviceLabel = (service) => (rules.SERVICES[service] || rules.SERVICES.other).label;
const factsOf = async (day) => (await store.crewFacts([day.business_user_id])).get(String(day.business_user_id));

const shareUrl = (day) => rules.webUrl(`/crew-day/${day.share_code}`);
const windowText = (start, end) => rules.formatWindow(start, end);

// ── The offer, the same for everyone ───────────────────────────

function priceFrom(day) {
  const prices = (day.price_options || []).filter((o) => !o.needs_look && o.price_cents);
  return prices.length ? prices.reduce((a, b) => (b.price_cents < a.price_cents ? b : a)) : null;
}

/** The backup date, as anyone reads it before booking: what happens if it rains, and that nothing moves by itself. */
function rainDate(day) {
  const rain = day.pilot?.rain_date;
  if (!rain) return null;
  const [dateText, hours] = [rules.formatDay(rain.date, { long: true }), rules.formatWindow(rain.window_start, rain.window_end)];
  return { ...rain, date_text: dateText, window_text: hours, text: `If it rains, the crew can offer ${dateText}, ${hours}. You choose it, or cancel free. Nothing moves by itself.` };
}

/** `seen`: what ./compare.js read for whoever looks, for each price. Without it nothing is said of a saving. */
function offer(day, seen = null) {
  const lowest = priceFrom(day);
  const option = (o) => ({ id: o.id, label: o.label, needs_look: Boolean(o.needs_look), price_cents: o.needs_look ? null : o.price_cents, ...(o.package ? { package: o.package } : {}),
    ...(seen ? seen(o) : {}) });
  const plain = (o) => ({ id: o.id, label: o.label, needs_look: Boolean(o.needs_look), price_cents: o.needs_look ? null : o.price_cents });
  return {
    id: day.id, code: day.share_code, title: day.title, service: day.service, service_label: serviceLabel(day.service), street_label: day.street_label, city: day.city,
    region: day.state, timezone: day.timezone, service_date: day.service_date, window_start: rules.hhmm(day.window_start), window_end: rules.hhmm(day.window_end),
    date_text: rules.formatDay(day.service_date, { long: true }), window_text: windowText(day.window_start, day.window_end),
    booking_closes_at: day.booking_closes_at, booking_closes_text: rules.formatDeadline(day.booking_closes_at, day.timezone),
    commitment: day.commitment, confirmed: Boolean(day.confirmed_at), min_homes: day.min_homes, decide_by: day.decide_by,
    decide_by_text: day.decide_by ? rules.formatDeadline(day.decide_by, day.timezone) : null, decided_by_cards: rules.byHeldCards(day),
    included: day.included || [], excluded: day.excluded || [], outside_only: day.outside_only, prep_note: day.prep_note, reply_hours: day.reply_hours,
    // Only what the crew said itself: false also stands for a crew that said nothing.
    tax_included: day.tax_rate_bp > 0, not_taxed: !(day.tax_rate_bp > 0) && day.pilot?.not_taxed === true, price_from: lowest ? option(lowest) : null,
    price_options: (day.price_options || []).map(option), add_ons: (day.add_ons || []).map(plain), rain_date: rainDate(day), hold_text: cards.heldWhen(day),
  };
}

/** For homes and the public: a day is full from the next of the fixed times on (./publicly.js). Whoever books before that gets the waitlist. */
function availability(day, rows) {
  if (day.status === 'cancelled') return day.cancel_reason === 'minimum_not_met' ? 'fell_through' : 'cancelled';
  if (day.status === 'done') return 'done';
  if (!bookings.isTaking(day)) return 'closed';
  return publicly.isFull(day, rows) ? 'full' : 'open';
}

/** What a neighbor is told about whether it goes ahead: a status, never a count. `progress` stays for apps that look for it, as on a day that shows none. */
function commitmentCard(day, rows) {
  const now = publicly.standing(day, rows);
  if (now.key === 'open') return { tone: 'good', title: 'The crew is coming', body: 'Your booking is guaranteed, even if no one else joins.', progress: null };
  const by = rules.formatDeadline(day.decide_by, day.timezone);
  return { tone: 'info', title: now.label, body: `The day goes ahead with ${day.min_homes} homes by ${by}. If it falls short, you pay nothing.`, progress: null };
}

const CLOSED_WORDS = {
  full: ['This day is full', 'Join the waitlist and we\'ll email you if a spot opens. No card needed.'],
  closed: ['Booking has closed', 'Ask the crew about another day.'],
  cancelled: ['This day was called off', 'Nobody was charged.'],
  fell_through: ['This day isn\'t going ahead', 'Not enough homes joined in time. Nobody was charged.'],
  done: ['This day is finished', 'Ask the crew when they\'re coming back.'],
};

/** [title, text] of a day that takes nobody. It says that nobody was charged only where no money of any of its homes was taken, went back or is still being asked about (./again.js, untouched). */
function closedWords(status, rows) {
  const [title, body] = CLOSED_WORDS[status] || [];
  return [title, ['cancelled', 'fell_through'].includes(status) && !rows.every(again.untouched) ? body.replace(/ ?Nobody was charged\.$/, '') || CLOSED_WORDS.closed[1] : body];
}

/** What whoever isn't on the day yet reads of it: on the invitation, and in the crew's preview of it. */
function standingForNew(day, rows) {
  const status = availability(day, rows);
  const [title, body] = closedWords(status, rows);
  return status === 'open' ? publicly.forNew(day, rows) : { key: status, label: title, text: body };
}
function cardForNew(day, rows) {
  const now = publicly.forNew(day, rows);
  return now.key === 'closed' ? { tone: 'neutral', title: now.label, body: now.text, progress: null } : commitmentCard(day, rows);
}

/** The last moment to book, with its verb: the group's own deadline while it is still forming. */
function bookBy(day, confirmed = Boolean(day.confirmed_at)) {
  if (!bookings.isTaking(day)) return null;
  const forming = !confirmed && day.decide_by && Date.parse(day.decide_by) < Date.parse(day.booking_closes_at);
  return `${forming ? 'Reserve' : 'Book'} by ${rules.formatDeadline(forming ? day.decide_by : day.booking_closes_at, day.timezone)}`;
}

/** GET /public/:code: the invitation. */
async function invitation(code, user = null) {
  const notFound = new CrewDayError(404, 'NOT_FOUND', "This Crew Day isn't available.");
  if (!rules.SHARE_CODE_PATTERN.test(String(code || ''))) throw notFound;
  const day = await store.getDayByCode(String(code));
  if (!day) throw notFound;
  if (!rules.LIVE_DAY_STATUSES.includes(day.status)) {
    // One that was open and then called off still says so; one nobody could ever open says nothing.
    if (day.status !== 'cancelled') throw notFound;
    const { data } = await supabaseAdmin.from('CrewDayEvent').select('id').eq('crew_day_id', day.id).eq('kind', 'day_opened').limit(1);
    if (!data?.length) throw notFound;
  }
  const [rowsOf, facts] = await Promise.all([store.bookingsByDay([day.id]), factsOf(day)]);
  const rows = rowsOf.get(String(day.id));
  const status = availability(day, rows);
  let viewer = null;
  if (user?.id) {
    const crew = (await days.crewAccess(day.business_user_id, user.id)).hasAccess;
    const mine = rows.filter((b) => String(b.household_user_id) === String(user.id) && rules.LIVE.includes(b.status));
    // `reserved`: a visit of their own stands on this day. A question, a price and a place on the waitlist are bookings here too, and none of them is one.
    viewer = { role: crew ? 'crew' : mine.length ? 'household' : 'none', booking_id: mine[0]?.id || null, booking_ids: mine.map((b) => b.id), reserved: mine.some((b) => rules.COMMITTED.includes(b.status)) };
    // Ask Pantopus is offered only where it may read this day for this person. What can't be told now is left out, like a no.
    if (await require('./namedReads').mayExplain(user.id, { day, rows, crew }).catch(() => false)) viewer.may_ask = true;
  }
  const [title, body] = closedWords(status, rows);
  const both = await compare.forInvitation(day, { facts, viewer: { userId: user?.id, ofCrew: viewer?.role === 'crew' }, taking: status === 'open' && publicly.forNew(day, rows).key !== 'closed', lowest: priceFrom(day), rows });
  const priced = lengths.kept(day) ? (o) => ({ ...(both.seen ? both.seen(o) : {}), open: status === 'open' && publicly.isOpenFor(day, rows, o.id) }) : both.seen;
  return {
    // When a minimum was reached is a sign of the last home that came: said at the fixed times too.
    ...offer(day, priced), confirmed: publicly.goesAhead(day, publicly.lastTime(day.timezone)), availability: status, standing: standingForNew(day, rows),
    by_itself: both.by_itself,
    packages: await packages.forInvitation(day, user?.id),
    card: status === 'open' ? cardForNew(day, rows) : { tone: 'neutral', title, body, progress: null },
    spots_left: null, credit: status === 'open' ? await require('./funds').offerOn(day, { userId: user?.id || null }) : null,
    book_by_line: status === 'full' ? null : bookBy(day, publicly.goesAhead(day, publicly.lastTime(day.timezone))), today: await walkUp.invitationView(day, facts?.name || 'The crew'), crew: store.publicCrew(facts), share_url: brought.marked(shareUrl(day), 'neighbor'), viewer, paid_routes: pilot.within(await paidRoutes.view('household'), 'household', day),
  };
}

/** Counts one opening of an invitation, for the crew and the pilot. Nothing about who. Never fails the page. */
async function countOpening(code) {
  const day = rules.SHARE_CODE_PATTERN.test(String(code || '')) ? await store.getDayByCode(String(code)).catch(() => null) : null;
  if (day && rules.LIVE_DAY_STATUSES.includes(day.status)) await store.addEvent({ day, actorRole: 'system', kind: 'invitation_opened', visibleTo: 'operator' });
}

// ── One household's own page ───────────────────────────────────

const eventsOf = (booking, day, side) => store.eventsFor(day.id, side, { bookingId: booking.id, limit: 300 });
/** `money` false: someone on the route who may not see amounts reads what happened without them. */
function threadOf(events, booking, day, side, { money: showMoney = true } = {}) {
  const last = events.filter((e) => e.kind === 'quote_sent').pop();
  return events.map((e) => {
    const base = { id: e.id, at: e.created_at, from: e.actor_role === side ? 'you' : e.actor_role === 'system' ? 'pantopus' : e.actor_role === 'operator' ? 'pantopus' : e.actor_role };
    if (e.kind === 'message') return { ...base, kind: 'message', text: e.data.text };
    if (!showMoney && e.kind === 'quote_sent') return { ...base, from: e.data.listed ? 'pantopus' : base.from, kind: 'update', text: e.data.listed ? 'The household got its listed price.' : 'A price was sent.' };
    if (!showMoney && e.kind === 'extra_proposed') return { ...base, kind: 'update', text: `Extra work proposed: ${e.data.description}` };
    if (e.kind === 'quote_sent') {
      const accepted = events.find((x) => x.kind === 'quote_accepted' && x.data.quote_no === e.data.quote_no);
      return { ...base, from: e.data.listed ? 'pantopus' : base.from, kind: 'quote', text: e.data.scope, quote: { no: e.data.quote_no, total_cents: e.data.total_cents, tax_cents: e.data.tax_cents, listed: Boolean(e.data.listed),
        accepted_at: accepted?.created_at || null, current: e === last && booking.quote_no === e.data.quote_no && booking.status === 'price_offered' } };
    }
    if (e.kind === 'extra_proposed') return { ...base, kind: 'extra', text: e.data.description, extra: { id: e.data.id, amount_cents: e.data.amount_cents, total_cents: e.data.total_cents, open: booking.extra?.id === e.data.id && rules.extraOpen(booking) } };
    const line = words.threadLine(e, day, side, { money: showMoney });
    return line ? { ...base, kind: 'update', text: line } : null;
  }).filter(Boolean);
}

/** A home in line for a longer place than the one that is free: its page says so, at the fixed times (./lengths.js). */
async function inLine(booking, day, crewName) {
  if (booking.status !== 'waitlisted' || !lengths.kept(day)) return {};
  const rows = (await store.bookingsByDay([day.id])).get(String(day.id));
  const text = lengths.waitingText(day, publicly.thereAt(rows, publicly.lastTime(day.timezone), day), booking);
  return text ? { state: { ...words.household(booking, day, crewName), body: text } } : {};
}

/** The quote as it stands, and what accepting it means: shown together before a household reserves. */
function quoteView(booking, day, crewName, both) {
  if (booking.status !== 'price_offered') return null;
  return { ...packages.quoteFields(booking, day), no: booking.quote_no, total_cents: booking.price_cents, tax_cents: booking.tax_cents, items: lengths.forHome(booking.line_items), scope: booking.quote_scope, expires_at: booking.quote_expires_at,
    expires_text: rules.formatDeadline(booking.quote_expires_at, day.timezone),
    ...(both ? { compare: both.compare, ...(both.compare?.certain ? { usual_price_cents: both.compare.by_itself_cents } : {}) } : {}),
    consent_text: cards.consentText(day, booking.price_cents, day.timezone, booking), pay_text: cards.payText(day, booking), cancel_text: 'Cancel free any time before the crew starts the work.',
    if_short_text: day.confirmed_at ? null : `The day needs ${day.min_homes} homes by ${rules.formatDeadline(day.decide_by, day.timezone)}. If it falls short, your request closes and you pay nothing.`,
    card_steps: steps.card(booking, day), who_sees: steps.whoSees(booking, day, crewName), permission_text: steps.PERMISSION };
}

async function receiptOf(booking) {
  if (!['paid', 'refunded'].includes(booking.status) || !booking.invoice_id) return null;
  // A visit booked as a guest and saved to an account since: its receipt goes there with it.
  if (!cards.paysAsGuest(booking) || await require('./guests').keepReceipt(booking)) return { path: `/app/invoice/${booking.invoice_id}`, invoice_id: booking.invoice_id };
  const { token } = await require('../guestCheckout').receiptTokenFor('invoice', booking.invoice_id, booking.id);
  // Opened as a PDF at /api/public/receipts with this token in a header, as every guest's receipt is.
  return { path: null, invoice_id: booking.invoice_id, token };
}

/** Whether the PDF of this bill has credit memos in it, from the very document it is drawn from (../receipts/receiptData.js). Nothing of the visit's own says it: a refund that its bank sent back has one too. Left out where it can't be read now: the receipt opens all the same. */
async function memosIn(booking, invoiceId) {
  try {
    return { credit_memos: ((await require('../receipts/receiptData').documentFor('invoice', invoiceId))?.visit?.credits || []).length > 0 };
  } catch (err) {
    logger.warn('crewDay.credit_memos_unread', { bookingId: booking.id, error: err.message });
    return {};
  }
}

const SETTLED = ['paid', 'refunded'];
/** Every payment of a visit with its own receipt: the first agreement's, then each extra's. */
async function receiptsOf(booking) {
  const own = await receiptOf(booking);
  const list = own ? [{ label: 'Agreed visit', amount_cents: rules.basePart(booking).price_cents, ...own, ...await memosIn(booking, own.invoice_id) }] : [];
  for (const hold of rules.extraHolds(booking)) {
    const one = await receiptOf({ ...booking, invoice_id: hold.invoice_id }); // eslint-disable-line no-await-in-loop -- a few
    // A visit that only its extra work paid has no bill of its own (./money.js, paidByExtras).
    if (one) list.push({ label: hold.label, amount_cents: hold.amount_cents, ...one, ...await memosIn(booking, one.invoice_id) }); // eslint-disable-line no-await-in-loop -- a few
  }
  return list;
}

/** What each hold is for, where it stands and on which card: the first agreement's, untouched by any extra, then each extra's own. After a charge only the payment knows its card. A combined label cannot identify separate charges. */
function holdLines(booking, paidWith) {
  const extras = rules.extraHolds(booking);
  const card = SETTLED.includes(booking.status) ? (extras.length ? null : paidWith) : cards.label(booking);
  const state = (placed) => (SETTLED.includes(booking.status) ? 'Charged' : again.asksBank(booking) ? again.CARD_ASKED : placed ? 'On hold, not charged' : again.asking(booking) ? 'Being checked' : booking.hold_state === 'failed' ? 'Needs attention' : 'Saved, not charged');
  // Its time is over, or nobody can read when it is, and only the bank knows whether anything of it stands.
  const unsure = (end) => words.ranOut(end) && [...rules.ON_ROUTE, 'done'].includes(booking.status) && !again.asksBank(booking);
  const own = rules.basePart(booking).price_cents;
  // Extra work that stays paid can be all of a lower price, or more: no line with $0.00 or less.
  return [...(extras.length && own <= 0 ? [] : [{ label: 'Agreed visit', amount_cents: own, state_text: booking.hold_state === 'placed' && unsure(booking.hold_expires_at) ? 'Not certain' : state(again.held(booking)), card_text: card }]),
    ...extras.map((hold) => ({ label: hold.label, amount_cents: hold.amount_cents, state_text: hold.paid ? 'Charged' : unsure(hold.expires_at) ? 'Not certain' : state(!words.ranOut(hold.expires_at)),
      card_text: hold.paid || (booking.status !== 'done' && !rules.ON_ROUTE.includes(booking.status)) ? null : words.extraCardText(booking, hold) }))];
}

const datesView = (proposal, day) => (proposal ? { id: proposal.id, reason: proposal.reason, note: proposal.note, deadline_at: proposal.deadline_at,
  deadline_text: rules.formatDeadline(proposal.deadline_at, day.timezone),
  dates: proposal.dates.map((d) => ({ ...d, date_text: rules.formatDay(d.date, { long: true }), window_text: windowText(d.window_start, d.window_end) })) } : null);

/** The household's page: the current agreement, who acts next and by when. */
async function householdPage(booking, given = null, who = null) {
  const day = given || await store.getDay(booking.crew_day_id);
  const facts = await factsOf(day);
  const crewName = facts?.name || 'The crew';
  await debits.mark([booking], who);
  const hidden = booking.bank_debit?.hidden;
  const bankWait = debits.pausesCard(booking);
  const [events, requestPhotos, donePhotos, problemPhotos, receipts, extra, paidWith, closed, rowsOf, routes] = await Promise.all([
    eventsOf(booking, day, 'household'), photos.signedUrls(booking.request_photo_paths), photos.signedUrls(booking.photo_paths), photos.signedUrls(booking.problem_photo_paths), hidden ? [] : receiptsOf(booking), hidden ? null : extras.open(booking, day), !hidden && SETTLED.includes(booking.status) ? cards.paidWith(booking) : null,
    booking.problem_status === 'resolved' ? supabaseAdmin.from('CrewDayEvent').select('data').eq('booking_id', booking.id).eq('kind', 'problem_resolved').order('created_at', { ascending: false }).limit(1) : { data: [] },
    day.confirmed_at ? new Map() : store.bookingsByDay([day.id]), paidRoutes.view('household')]);
  const paid = pilot.within(routes, 'household', day, booking);
  const thread = threadOf(events, booking, day, 'household');
  const taking = bookings.isTaking(day);
  const outcomeNote = booking.problem_status === 'resolved' ? closed.data?.[0]?.data?.note : null;
  const forming = isCommitted(booking) && day.status === 'open' && !day.confirmed_at;
  const near = dayOf.nearVisit(booking, day);
  const walking = await walkUp.homeView(booking, day);
  const open = taking || walking?.state === 'price';
  // While a card is asked at the truck there is no visit, and nothing here says that there is.
  const reserved = !rules.asking(booking) && (isCommitted(booking) || booking.status === 'refunded' || rules.doneFree(booking));
  const live = rules.LIVE.includes(booking.status);
  const both = await compare.forVisit(booking, day, { facts, taking });
  // Two cards can hold one visit, and pay it: its own and an extra's. Both are named.
  const line = words.hasHolds(booking) ? words.cardLine(booking) : { card_text: paidWith || cards.label(booking) };
  const holdsOf = (visit) => holdLines(visit, paidWith);
  // What was let go is only said once the payment company says so.
  if (again.payOf(booking) && booking.status === 'payment_failed') booking.holds_gone = await money.holdsGone(booking.id).catch(() => false); // eslint-disable-line no-param-reassign
  const openNow = !hidden && booking.status === 'payment_failed' ? await money.openPayment(booking) : null;
  // Nothing to pay with is offered while nobody knows: an app that was signed out, or on a second phone, has no note of a tap whose answer got lost.
  if (booking.status === 'payment_failed' && !hidden && !bankWait && booking.problem_status !== 'open') [booking.payment_unknown, booking.payment_approved] = [openNow === null, openNow === 'approved']; // eslint-disable-line no-param-reassign
  // Paid in parts: which card paid what, as its button said it before.
  const parts = !hidden && booking.status === 'paid' && !booking.refunded_cents ? await cards.partsText(booking) : null;
  const state = words.household(booking, day, crewName, { closing: !open, paid });
  return {
    id: booking.id, status: booking.status, is_guest: !booking.household_user_id, contact: booking.household_user_id ? null : { name: booking.contact_name, email: booking.contact_email, email_text: links.masked(booking.contact_email),
      verified_text: booking.contact_verified_at ? `Verified ${rules.formatDay(DateTime.fromISO(booking.contact_verified_at, { zone: day.timezone }).toISODate())}` : null,
      can_change_email: !['cancelled', 'declined'].includes(booking.status), email_change: await links.pending(booking, day), link_text: await linkEnd.text(booking, day) },
    day: { ...offer(day), status: day.status, crew: store.publicCrew(facts), share_url: brought.marked(shareUrl(day), 'neighbor'), can_share: ['open'].includes(day.status) && taking && !pilot.takesNone(day),
      // Whether it goes ahead, as the invitation says it: what a home that reserved can still help with.
      card: forming ? commitmentCard(day, rowsOf.get(String(day.id)) || []) : null, standing: forming ? publicly.standing(day, rowsOf.get(String(day.id)) || []) : null },
    // Other open days of this crew it could take in place of this one: [] mostly, and always while that is off.
    instead: hidden ? [] : await anotherDay.offered({ booking, day }).catch((err) => { logger.warn('crewDay.other_days_unread', { bookingId: booking.id, error: err.message }); return []; }),
    state: parts && state.key === 'paid' ? { ...state, body: `${parts} ${state.body}` } : state,
    paid_routes: paid,
    ...await inLine(booking, day, crewName),
    actions: words.householdActions(booking, day, { near, taking: open, reserving: paid.open, reportable: problems.reportable(booking, day) }),
    visit: { date: booking.service_date, window_start: rules.hhmm(booking.window_start), window_end: rules.hhmm(booking.window_end), text: words.visitText(booking),
      starts_at: rules.windowStartsAt(booking.service_date, booking.window_start, day.timezone), ends_at: rules.windowEndsAt(booking.service_date, booking.window_end, day.timezone),
      off: booking.status === 'new_dates' || Boolean(booking.missed_at),
      eta_text: booking.status === 'on_the_way' && booking.eta_start ? rules.formatInstantWindow(booking.eta_start, booking.eta_end, day.timezone) : null },
    address: booking.address_line ? { line: booking.address_line, city: booking.address_city, state: booking.address_state, zip: booking.address_zip,
      latitude: booking.latitude, longitude: booking.longitude } : null,
    asks: [late.view(booking, day, 'household', { crewName }), askDate.view(booking, day, 'household', { crewName }), ...asks.view(booking, day, 'household', { crewName })].filter(Boolean), can_ask_date: await paidRoutes.mayMove() ? askDate.canAsk(booking, day) : null, address_shared: access.shared(booking), can_share_address: access.pricedByCrew(booking),
    request: booking.option_id ? { option_id: booking.option_id, add_on_ids: booking.add_on_ids, label: bookings.detailsLabel(booking), note: booking.request_note, photos: requestPhotos } : null,
    steps: hidden || rules.asking(booking) ? null : steps.visit(booking, day), who_sees: reserved && !rules.workDone(booking) ? steps.whoSees(booking, day, crewName) : null,
    quote: quoteView(booking, day, crewName, both), by_itself: both.by_itself, walk_up: walking,
    agreement: reserved && !hidden ? { total_cents: booking.price_cents, tax_cents: booking.tax_cents, items: lengths.forHome(booking.line_items), scope: booking.quote_scope, accepted_at: booking.quote_accepted_at,
      consent_text: booking.consent_text, card_text: line.card_text, card_status: ['paid', 'refunded'].includes(booking.status) ? 'Charged' : again.asksBank(booking) || rules.betweenCards(booking) ? again.CARD_ASKED : again.asking(booking) ? 'Being checked' : line.card_status ? line.card_status : booking.hold_state === 'failed' ? 'Needs attention' : 'Saved, not charged', card_change_text: words.cardChange(booking), holds: holdsOf(booking) } : null,
    extra: extra && { ...extra, hold_text: cards.extraConsent(booking, booking.extra) }, extra_last: extras.last(booking, 'household'),
    // Picking a date is also the yes to hold the card again for it.
    credit: await require('./funds').ofVisit(booking) || (booking.status === 'price_offered' && taking ? await require('./funds').offerOn(day, { booking }) : null),
    proposal: !hidden && booking.status === 'new_dates' ? { ...datesView(booking.proposal, day), card_text: `We'll hold ${rules.formatReceipt(booking.price_cents)} on ${cards.label(booking)} before the new date.${events.some((e) => e.kind === 'hold_placed') ? askDate.bothText(booking.price_cents, booking.price_cents) : ''}` } : null,
    access: { note: booking.access_note, gate_ready_at: booking.gate_ready_at },
    package: packages.view(booking, day),
    work: booking.done_at ? { ...packages.proofView(booking, day, events, donePhotos), summary: booking.done_note, photos: donePhotos, done_at: booking.done_at, charge_due_at: bankWait || (booking.status === 'done' && booking.charge_due_at && !again.chargesItself(booking)) ? null : booking.charge_due_at, received_text: require('./review').receivedText(booking, day) } : null,
    stop: stops.householdView(booking, day), existing_damage: await stops.damageView(booking),
    problem: booking.problem_kind && !stops.quiet(booking) ? { status: booking.problem_status, kind: booking.problem_kind, kind_label: problems.labelOf(booking), note: booking.problem_note, photos: problemPhotos, due_at: booking.problem_due_at, resolution: booking.problem_resolution,
      outcome_text: words.outcomeText(booking, outcomeNote), ...await cases.view(booking, day, 'household', events) } : null,
    // Beside a tap that pays when the card has to be asked anew: `with` pay, looks_good, or answer ("It's right now").
    pay: bankWait ? null : payView(booking), ...(!hidden && (again.firstPaid(booking) || booking.first_told) ? { first_payment: again.firstView(booking) } : {}), ...(['none', 'held'].includes(openNow) ? { no_payment_open: true } : openNow === 'approval' ? { payment_needs_approval: true } : openNow === 'approved' ? { payment_approved: true } : {}), bank: await debits.view(booking, day, booking.bank_debit, who),
    // For every tap that asks the card: what is shown beside it, and the code that comes back with it (./paymentYes.js).
    // While its card is asked no other one can be given.
    yes: bankWait || again.asking(booking) ? {} : await require('./paymentYes').page(booking, day),
    // The taps that take a number of the app's own (./tries.js).
    tries: require('./tries').offered(),
    problem_kinds: Object.entries(problems.KINDS).map(([key, label]) => ({ key, label })),
    receipt: receipts.length ? (({ label, amount_cents: _cents, ...first }) => first)(receipts[0]) : null, receipts, refunded_cents: booking.refunded_cents, remind_next_season: booking.remind_next_season, reminder: await season.view(booking, day), hear_again: await hearAgain.view(booking, day, crewName),
    thread, unread: messages.unread(booking, 'household'), can_message: live || ['refunded', 'declined'].includes(booking.status) || booking.status === 'cancelled',
    calendar: reserved && booking.status !== 'new_dates' && !rules.workDone(booking) ? { title: `${day.title} with ${crewName}`, location: [booking.address_line, booking.address_city, booking.address_state].filter(Boolean).join(', '),
      notes: [day.prep_note, `Total ${rules.formatMoney(booking.price_cents)}.`].filter(Boolean).join(' ') } : null,
    rating: await require('./guestRating').view(booking, day).catch(() => null),
    created_at: booking.created_at,
  };
}

function payView(booking) {
  const open = booking.problem_status === 'open';
  const returned = open && booking.proposal?.case?.return?.status === 'reported';
  if (open && !returned && !rules.lateReport(booking)) return null;
  const pay = again.words(booking);
  return pay && { ...pay, with: returned ? 'answer' : booking.status === 'payment_failed' ? 'pay' : 'looks_good' };
}

/** A visit in a list: Your Crew Days and Today. */
function visitCard(booking, day, facts, routes) {
  // A list asks no bank. What the record alone leaves open is enough to offer nothing to pay with here; the visit's own page asks.
  if (booking.status === 'payment_failed' && booking.problem_status !== 'open' && again.unfinished(booking) && !again.backFirst(booking)) booking.payment_unknown = true; // eslint-disable-line no-param-reassign
  const paid = pilot.within(routes, 'household', day, booking);
  const state = words.household(booking, day, facts?.name || 'The crew', { paid, closing: !bookings.isTaking(day) && !walkUp.applies(day) });
  return { id: booking.id, title: day.title, service: day.service, service_label: serviceLabel(day.service), crew_name: facts?.name || null, visit_text: words.visitText(booking, false),
    service_date: booking.service_date, status: booking.status, state, price_cents: booking.price_cents, unread: messages.unread(booking, 'household') };
}

/** Open days near these points whose crews chose to be found, soonest first. */
async function nearby(points, userId, { limit = 10, service = null } = {}) {
  if (!points.length) return [];
  let query = supabaseAdmin.from('CrewDay').select('*').eq('kind', 'offer').eq('status', 'open').eq('discoverable', true).gt('booking_closes_at', new Date().toISOString())
    .order('service_date').limit(200);
  if (service) query = query.eq('service', service);
  const { data, error } = await query;
  if (error) throw store.unavailable('nearby', error);
  const near = (data || []).filter((day) => bookings.isTaking(day) && points.some((p) => rules.inArea(day, p)));
  if (!near.length) return [];
  const [rowsOf, facts] = await Promise.all([store.bookingsByDay(near.map((d) => d.id)), store.crewFacts(near.map((d) => d.business_user_id))]);
  const { data: hidden } = userId ? await supabaseAdmin.from('CrewDayEvent').select('crew_day_id').eq('kind', 'today_dismissed').eq('actor_user_id', userId).in('crew_day_id', near.map((d) => d.id)) : { data: [] };
  const dismissed = new Set((hidden || []).map((e) => String(e.crew_day_id)));
  const out = [];
  for (const day of near) {
    const rows = rowsOf.get(String(day.id));
    if (out.length >= limit) break;
    if (dismissed.has(String(day.id)) || publicly.isFull(day, rows)) continue;
    if (userId && rows.some((b) => String(b.household_user_id) === String(userId) && rules.LIVE.includes(b.status))) continue;
    // eslint-disable-next-line no-await-in-loop -- a handful
    if (userId && (await blockService.isBlocked(userId, day.business_user_id) || (await days.crewAccess(day.business_user_id, userId)).hasAccess)) continue;
    const { price_options: _o, add_ons: _a, included: _i, excluded: _e, ...card } = offer(day);
    out.push({ ...card, confirmed: publicly.goesAhead(day, publicly.lastTime(day.timezone)), standing: publicly.forNew(day, rows), crew: store.publicCrew(facts.get(String(day.business_user_id))) });
  }
  return out;
}

/** GET /mine: Your Crew Days. */
async function mine(userId) {
  const [visits, asked, homes] = await Promise.all([
    supabaseAdmin.from('CrewDayBooking').select('*').eq('household_user_id', userId).neq('status', 'unverified').order('service_date', { ascending: false }).limit(100),
    supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('created_by', userId).order('created_at', { ascending: false }).limit(30),
    store.myHomes(userId),
  ]);
  if (visits.error || asked.error) throw store.unavailable('mine', visits.error || asked.error);
  const joined = await require('./requests').joinedBy(userId);
  const dayMap = await store.daysById([...visits.data.map((b) => b.crew_day_id), ...asked.data.map((r) => r.fulfilled_by), ...joined.map((r) => r.fulfilled_by)]);
  const facts = await store.crewFacts([...[...dayMap.values()].map((d) => d.business_user_id), ...asked.data.map((r) => r.business_user_id)]);
  const paid = await paidRoutes.view('household');
  await debits.mark(visits.data);
  const cardsOf = visits.data.map((b) => { const day = dayMap.get(String(b.crew_day_id)); return visitCard(b, day, facts.get(String(day.business_user_id)), paid); });
  const over = (c) => ['paid', ...rules.ENDED].includes(c.status);
  const requests = require('./requests');
  const interest = require('./interest');
  const [pages, others, around] = await Promise.all([requests.pages(asked.data, userId), requests.pages(joined, userId), interest.nearby(userId)]);
  const dayOfRequest = (r) => dayMap.get(String(r.fulfilled_by)) || null;
  // Only while that visit stands: whoever left, or whose day was called off, finds the street here again. Work that was done stays done, for free too.
  const stands = (b) => rules.workDone(b) || (!['cancelled', 'declined'].includes(b.status) && dayMap.get(String(b.crew_day_id))?.status !== 'cancelled');
  const visiting = new Set(visits.data.filter(stands).map((b) => String(b.crew_day_id)));
  return {
    upcoming: cardsOf.filter((c) => !over(c)).reverse(), past: cardsOf.filter(over),
    requests: asked.data.filter((r) => requests.stillShown(r, dayOfRequest(r), visiting)).map((r) => pages.get(String(r.id))),
    // Requests of neighbors this person's homes joined, and ones they may join. Beside `requests`, which older apps show as their own.
    joined_requests: joined.filter((r) => requests.stillShown(r, dayOfRequest(r), visiting)).map((r) => others.get(String(r.id))), nearby_requests: around.filter((r) => !r.joined),
    nearby: await nearby(homes.map((h) => h.point).filter(Boolean), userId, { limit: 5 }),
    has_home: homes.length > 0,
  };
}

/** GET /today: what belongs on Today: a visit that needs this person or is close, else one day coming to their street. */
async function today(userId) {
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').select('*').eq('household_user_id', userId).in('status', rules.LIVE).order('service_date').limit(30);
  if (error) throw store.unavailable('today', error);
  const dayMap = await store.daysById((data || []).map((b) => b.crew_day_id));
  const facts = await store.crewFacts([...dayMap.values()].map((d) => d.business_user_id));
  const paid = await paidRoutes.view('household');
  await debits.mark(data || []);
  const visits = (data || []).map((b) => ({ b, day: dayMap.get(String(b.crew_day_id)) })).map(({ b, day }) => ({ b, day, card: visitCard(b, day, facts.get(String(day.business_user_id)), paid) }))
    .filter(({ b, day, card }) => {
      const away = DateTime.fromISO(b.service_date).diff(DateTime.fromISO(rules.todayIn(day.timezone)), 'days').days;
      return card.state.who === 'you' || card.unread || (isCommitted(b) && b.status !== 'paid' && away <= 7) || (b.status === 'paid' && away >= -2);
    }).map(({ card }) => card);
  const homes = visits.length ? [] : await store.myHomes(userId);
  return { visits, nearby: await nearby(homes.map((h) => h.point).filter(Boolean), userId, { limit: 1 }) };
}

/** Open days of one crew that it chose to be found by, for its page. */
async function forBusiness(businessUserId, userId = null) {
  if (!/^[0-9a-f-]{36}$/i.test(String(businessUserId))) return [];
  // Only what anybody outside may say of a day (./facts.js). Older apps put the city behind the title themselves and need both, and read the price in this shape.
  return (await require('./facts').approved({ businessId: businessUserId, viewerId: userId, limit: 5 })).map((fact) => ({ ...fact, title: fact.service_label, city: fact.city || fact.region || 'Nearby', price_from: fact.price_from && { id: 'from', needs_look: false, ...fact.price_from } }));
}

// ── The crew ───────────────────────────────────────────────────

const letter = (n) => (n < 26 ? String.fromCharCode(65 + n) : `${letter(Math.floor(n / 26) - 1)}${String.fromCharCode(65 + (n % 26))}`);

// Where an extra a home took stands, in words for its crew.
const EXTRA_STATES = { saved: 'Approved, not charged yet', charged: 'Charged', released: 'Not charged' };
/** The extra work a home approved, in the order it did: every one, also those paid or on a visit that ended. Whether a card holds it is the home's affair. No amounts without the right to see money. */
function extrasOf(booking, seesMoney) {
  const holds = new Map(rules.extraHolds(booking).map((hold) => [hold.id, hold]));
  const whole = SETTLED.includes(booking.status) ? 'charged' : rules.ENDED.includes(booking.status) || rules.doneFree(booking) ? 'released' : null;
  return (booking.line_items || []).filter((item) => item.kind === 'extra').map((item) => {
    const hold = holds.get(item.id);
    const state = hold?.paid ? 'charged' : whole || 'saved';
    return { id: item.id || null, label: (seesMoney ? item.label : rules.withoutAmounts(item.label)) || 'Extra work', state, state_text: EXTRA_STATES[state], amount_cents: seesMoney ? item.price_cents ?? null : null };
  });
}

/** What this home pays Pantopus and why, and what the crew keeps. Null without a price, and while stopped work has none. */
function feeOf(booking, share) {
  if (!share || (booking.started_at && booking.proposal?.case?.stopped && booking.problem_status === 'open')) return null;
  // Nobody can say it yet, or a bank still decides: no numbers, and `fee_note` says why.
  if (share.unknown || share.disputed) return null;
  const { basis, fee_pct: pct, fee_cents: fee, card_fee_cents: card, net_cents: net, text, taken } = share;
  return { basis, fee_pct: pct, fee_cents: fee, commission_cents: fee - card, card_fee_cents: card,
    // Pays now = fee + tax that Pantopus collects + what the crew gets. `tax_inside`: the last one still has sales tax in it that the crew reports and pays.
    tax_withheld_cents: share.tax_withheld_cents || 0, tax_inside: booking.tax_cents > 0 && net > 0 && share.tax_by !== 'pantopus', net_cents: net, text, final: taken };
}

/** A late report that Pantopus let go on, with nothing said by the household: there is no case left for the crew to read. */
const lateAndFine = (b) => b.problem_status === 'resolved' && b.problem_resolution === 'released' && b.proposal?.case?.late === true && !b.problem_note && !b.problem_photo_paths?.length && !b.proposal.case.appeals;

async function crewHome(booking, index, day, reader, { withPhotos = false, alone = false, share = null } = {}) {
  const where = access.view(booking, day, reader);
  people.handedOver(day, booking, { userId: reader.userId, role: where.address_role, reason: access.reasonOf(booking, reader) }, { address: Boolean(where.address), access: Boolean(where.access_note) });
  const { seesMoney } = reader;
  const needsReply = messages.needsReply(booking) && !rules.ENDED.includes(booking.status);
  const today = rules.todayIn(day.timezone);
  const works = reader.canEdit || reader.onRoute;
  const by = works ? dayOf.reportBy(booking, day) : { at: null, text: null, late: false };
  return {
    id: booking.id, label: `Home ${letter(index)}`, status: booking.status === 'payment_failed' ? 'done' : booking.status, state: moved.named(words.crewHome(booking, day, { needsReply, money: seesMoney, canEdit: reader.canEdit }), booking, day), moved_text: moved.text(booking, day),
    actions: works ? words.crewActions(booking, day, { canEdit: reader.canEdit, today: booking.service_date === today || Boolean(booking.started_at && booking.service_date < today) }) : [],
    agreed_until: rules.hhmm(booking.window_end), agreed_until_text: `from ${rules.formatTime(rules.localInstant(booking.service_date, booking.window_start, day.timezone).toUTC().toISO(), day.timezone)} until ${rules.formatTime(rules.localInstant(booking.service_date, booking.window_end, day.timezone).toUTC().toISO(), day.timezone)}`,
    asks: works ? [late.view(booking, day, 'crew'), askDate.view(booking, day, 'crew'), ...asks.view(booking, day, 'crew', { canEdit: reader.canEdit })].filter(Boolean) : [],
    details: booking.option_id ? bookings.detailsLabel(booking) : null, note: works ? booking.request_note : null, price_cents: seesMoney ? booking.price_cents : null, pays_now_cents: seesMoney && booking.price_cents !== null ? booking.price_cents - (booking.refunded_cents || 0) : null, refunded_cents: seesMoney ? booking.refunded_cents || 0 : null, fee: seesMoney ? feeOf(booking, share) : null, ...(seesMoney && (share?.unknown || share?.disputed) ? { fee_note: money.WORKING[share.unknown || 'dispute'] } : {}), extras: works || seesMoney ? extrasOf(booking, seesMoney) : [], scope: seesMoney ? booking.quote_scope : rules.withoutAmounts(booking.quote_scope), sees_money: seesMoney,
    on_day: reader.onRoute ? stops.onDay(booking, day) : null, stop: await stops.crewView(booking, day, { works, canEdit: reader.canEdit }), existing_damage: works ? await stops.damageView(booking) : null, time_text: alone && works ? await extras.shortText(booking, day) : null, skipped: rules.skipped(booking), here_at: works ? booking.proposal?.route?.here_at || null : null, report_by_at: by.at, report_by_text: by.text, report_late: by.late, can_edit: reader.canEdit, started_at: works ? booking.started_at : null, started_text: works && booking.started_at && booking.started_at !== booking.done_at ? `Started at ${rules.formatTime(booking.started_at, day.timezone)}` : null,
    service_date: booking.service_date, visit_text: words.visitText(booking, false), needs_reply: needsReply, unread: messages.unread(booking, 'crew'),
    // On its own page a home that waits for an answer to its report is finished work.
    ...(alone && booking.done_at ? { state: require('./reported').asFinished(words.crewHome(booking, day, { needsReply, money: seesMoney, canEdit: reader.canEdit })) } : {}),
    ...where, gate_ready: Boolean(booking.gate_ready_at),
    package: works ? packages.forCrew(booking, day) : null, proof_needed: works ? packages.proofNeeded(booking, day) : [],
    extra: seesMoney ? await extras.open(booking, day, { withPhotos }) : null, extra_waiting: works && !seesMoney ? await extras.waiting(booking, day) : null, extra_last: extras.last(booking, 'crew', { seesMoney }), extra_note: works ? await extras.note(booking, { withPhotos }) : null, proposal: booking.status === 'new_dates' ? datesView(booking.proposal, day) : null,
    new_date_choice: booking.new_date_choice?.date || null, route_position: booking.route_position,
    problem: booking.problem_kind && !lateAndFine(booking) ? { status: booking.problem_status, kind_label: problems.labelOf(booking), note: works ? booking.problem_note : null } : null,
  };
}

/** Home A, Home B … as the crew's day calls them: Map of booking id → label. */
const labelsOf = async (day) => new Map((await store.bookingsByDay([day.id])).get(String(day.id)).filter((b) => !rules.asking(b)).map((b, index) => [String(b.id), `Home ${letter(index)}`]));
/** For the form of a crew that takes part, or null; a page never waits in vain for it. */
/** What the pilot's next route has to be, for the crew's form (./trials.js). Null: nothing is asked, or it can't be read, and opening decides. */
const nextRoute = async (businessUserId) => (pilot.takesPart(businessUserId) ? require('./trials').forCrew(businessUserId).catch(() => null) : null);
const weeksTaken = async (businessUserId, dayId = null) => (pilot.takesPart(businessUserId) ? require('./pilotWeek').takenWeeks(dayId).catch(() => null) : null);
const byRoute = (a, b) => (a.route_position ?? 1e6) - (b.route_position ?? 1e6) || String(a.created_at).localeCompare(String(b.created_at));

async function accessFor(day, userId) {
  const canEdit = (await days.crewAccess(day.business_user_id, userId, 'profile.edit')).hasAccess;
  const seesMoney = canEdit || (await days.crewAccess(day.business_user_id, userId, 'finance.view')).hasAccess;
  return { userId, canEdit, onRoute: access.worksRoute(day, userId, canEdit), seesMoney };
}

const GROUPS = [['needs_reply', 'Needs a reply'], ['waiting', 'Waiting for resident'], ['ready', 'Ready for visit'], ['reserved', 'Reserved'], ['moved', 'Moved to another day'], ['reported', 'Work reported'], ['waitlist', 'Waitlist'], ['ended', 'Closed']];

/** What nobody has booked of a day's own date, in minutes: { free, longest }. Zero when the crew never said how long a home takes. */
function freeOn(day, rows) {
  const route = rows.filter((b) => b.service_date === day.service_date && rules.ON_ROUTE.includes(b.status) && !b.missed_at && rules.stillServed(b)).sort(byRoute);
  const { time, longest } = dayTime.routeTime(day.service_date, route, day, { taking: true, places: 1 });
  return { free: time?.free_minutes || 0, longest: longest || 0 };
}
/**
 * The route on one date: the stops that stand, in order. Whoever plans the day also reads which homes aren't on it yet (`not_on_route`), and never why. `off_route` has the
 * same homes, as neutral. Apps from before 8751 and 8706 put their own words about a card over it; it stays filled all the same, so that no home vanishes there. How many cards hold is left out beside such a home, and from when work began or stopped somewhere: it would say what is missing.
 */
async function routeOn(date, rows, homeOf, day, { joining = null, canEdit = false } = {}) {
  const here = rows.filter((b) => b.service_date === date && (rules.ON_ROUTE.includes(b.status) || rules.workDone(b)) && !b.missed_at).sort(byRoute);
  const active = here.filter((b) => !rules.offRoute(b));
  const off = canEdit ? here.filter(rules.offRoute).map((b) => homeOf.get(b.id)) : [];
  // The next one still to do stands for the route: what is left of it is counted the same way on that stop.
  const next = active.find((b) => rules.ON_ROUTE.includes(b.status) && !rules.stopped(b));
  const { time, homes } = dayTime.routeTime(date, active, day, { joining, taking: bookings.isTaking(day), none: standingForNew(day, rows).key === 'closed', places: lengths.leftOn(day, rows) ?? require('./places').leftOf(day, committedIn(rows, day)), shortText: next ? await extras.shortText(next, day) : null, cardsOf: canEdit && here.length && !here.some((b) => rules.notHeld(b) || rules.offRoute(b) || b.started_at || rules.stopped(b)) ? here : null });
  return { date, date_text: rules.formatDay(date, { long: true }), time, stops: active.map((b) => ({ ...homeOf.get(b.id), minutes: null, about_text: null, ...homes.get(b.id) })), off_route: off, not_on_route: off, not_on_route_text: off.length ? 'Not on the route yet' : null,
    done: active.filter((b) => rules.workDone(b)).length, total: active.length };
}

/** For the crew alone: whether the rain date is still free, read now. It is never held. */
async function rainCheck(day) {
  if (!day.pilot?.rain_date || ['done', 'cancelled'].includes(day.status)) return null;
  const [clash] = await days.rainClashes(day);
  return { free: !clash, held: false, text: clash ? `You're busy then, ${clash.time_text}. ${['open', 'in_progress'].includes(day.status) ? 'Free that time before you offer it, or offer each home another day.' : 'Pick another time.'}` : 'You\'re free then, but the time isn\'t held for you. We check again before you offer it.' };
}

/** A day's money without what is wrong at a home: what those pay that aren't on the route yet stands in a field of its own. The old one, which the apps call by a card, stays at nothing. */
const withoutWhy = ({ card_problem_cents: off, ...sums }) => ({ ...sums, card_problem_cents: 0, off_route_cents: off });

/** Who collects the sales tax of this day's homes, as in its result (./results.js); null where nothing is taxed. Only for who sees amounts. */
function taxNote(day, rows, known) {
  const by = rows.filter((b) => b.tax_cents > 0).map((b) => known.shares.get(String(b.id))).filter((share) => share?.pays_cents > 0).map((share) => share.tax_by);
  return by.length || day.tax_rate_bp > 0 ? require('./workTax').note(by) : null;
}

/** GET /:id/crew: the whole day for its crew, and without its homes for who opens none of them (./closedDay.js). */
async function crewDay(dayId, userId) {
  const day = await store.getDay(dayId, { kind: 'offer' });
  await days.requireCrew(day, userId);
  const [rowsOf, facts, reader] = await Promise.all([store.bookingsByDay([day.id]), factsOf(day), accessFor(day, userId)]);
  const rows = await debits.mark(rowsOf.get(String(day.id)).filter((b) => !rules.asking(b)));
  const known = reader.seesMoney ? await money.sharesOf(day, rows) : null;
  const off = pilot.calledOff(day);
  const homes = await Promise.all(rows.map((b, i) => crewHome(b, i, day, reader, { share: known?.shares.get(String(b.id)) })));
  const homeOf = new Map(homes.map((h) => [h.id, { ...h, state: require('./reported').asFinished(h.state) }]));
  const dates = [...new Set([day.service_date, ...rows.filter((b) => isCommitted(b) && b.status !== 'new_dates').map((b) => b.service_date)])].sort();
  const answers = day.proposed_dates ? rows.filter((b) => b.proposal?.id === day.proposed_dates.id) : [];
  const [managerPhone, { count }, routes] = await Promise.all([reader.onRoute ? store.managerPhone(day.business_user_id) : null, supabaseAdmin.from('CrewDayEvent').select('id', { count: 'exact', head: true }).eq('crew_day_id', day.id).eq('kind', 'invitation_opened'), paidRoutes.view('crew')]);
  const paid = pilot.within(routes, 'crew', day);
  const taken = committedIn(rows, day);
  const walk = await walkUp.look(day);
  // Whoever plans the day sees when somebody is busy outside Pantopus; whoever only works it doesn't.
  const planned = reader.canEdit ? await require('./places').withOutside(day) : day;
  const priced = await compare.forCrew(day, { seesMoney: reader.seesMoney, rows });
  const confirmWith = reader.canEdit && day.status === 'open' && !day.confirmed_at && Date.parse(day.decide_by) > Date.now() ? require('./sure').confirmWith(day, rows) : null;
  const opens = reader.canEdit || reader.onRoute;
  // Whoever only works the route sees the stops that stand.
  const waits = new Set(reader.canEdit ? [] : rows.filter(rules.offRoute).map((b) => b.id));
  const seen = homes.filter((h) => !waits.has(h.id));
  const whole = {
    ...offer(day), ...dayCard(day, rows, { ...reader, opens }), walk_ups: walkUp.crewView(day, reader.canEdit), business_user_id: day.business_user_id, crew: store.publicCrew(facts), can_edit: reader.canEdit, on_route: reader.onRoute, manager_phone: managerPhone,
    // Pantopus called this day off: there is nothing left to share, change or call off.
    editable_fields: reader.canEdit && !off ? days.editableFields(day) : [], ...(reader.canEdit ? { form_version: days.formVersion(day) } : {}), center: { latitude: day.center_latitude, longitude: day.center_longitude }, radius_m: day.radius_m,
    show_count: day.show_count, discoverable: day.discoverable, minutes_per_home: day.minutes_per_home, places: reader.canEdit ? await require('./places').view(day) : null, mix: reader.canEdit ? lengths.view(day, rows) : null, busy: day.busy, tax_rate_bp: day.tax_rate_bp, not_taxed: day.pilot?.not_taxed === true, tax_text: days.taxText(day),
    assigned_user_ids: day.assigned_user_ids, price_options: priced, add_ons: day.add_ons, repeat_of: day.repeat_of,
    money: known ? withoutWhy(await money.summary(day, rows, known)) : null, tax_note: known ? taxNote(day, rows, known) : null,
    // "Running late" and a message to every home are done once for each number the app gives a press (`client_request_id`): only where this stands may a page say "press again" after a lost answer.
    once_numbers: true,
    groups: GROUPS.map(([key, label]) => ({ key, label, homes: seen.filter((h) => (h.moved_text && h.state.label === h.moved_text ? 'moved' : h.state.group) === key) })).filter((g) => g.homes.length),
    routes: (await Promise.all(dates.map((date) => routeOn(date, rows, homeOf, planned, { joining: bookings.isTaking(day) ? null : walk && walk.open, canEdit: reader.canEdit })))).filter((r, i) => r.total || r.not_on_route.length || (i === 0 && !answers.length)),
    rain: answers.length ? { ...datesView(day.proposed_dates, day), accepted: answers.filter((b) => b.new_date_choice && b.new_date_choice.date !== 'cancel').length, waiting: answers.filter((b) => b.status === 'new_dates').length,
      declined: answers.filter((b) => b.status === 'cancelled').length } : null,
    // The homes that are sure, for going ahead early; `committed` counts the spots taken, also by one whose card was refused.
    confirm_with: confirmWith,
    can: { confirm_early: Boolean(confirmWith), open: reader.canEdit && !off && pilot.mayOpen(routes, day) && ['draft', 'declined', 'awaiting_crew'].includes(day.status),
      // In the pilot rain moves a day only to the rain date it has (./pilot.js); one home by itself can always be offered another day.
      move: reader.canEdit && Boolean(day.confirmed_at) && (!pilot.binds(day) || Boolean(day.pilot?.rain_date)) && rows.some((b) => ['booked', 'new_dates', 'on_the_way'].includes(b.status) && !b.started_at), message_all: reader.canEdit && rows.some((b) => ['booked', 'new_dates', 'on_the_way'].includes(b.status)),
      cancel: reader.canEdit && !off && Boolean(words.callOff(day, rows)), repeat: reader.canEdit && ['done', 'cancelled', 'open', 'in_progress'].includes(day.status), share: ['open'].includes(day.status) && !off },
    could_go: await anotherDay.couldGo({ day, rows }).catch((err) => { logger.warn('crewDay.other_days_unread', { crewDayId: day.id, error: err.message }); return null; }),
    cancel_text: words.callOff(day, rows), paid_routes: paid, pilot: { ...pilot.view(day.business_user_id, day), ...(reader.canEdit && !['done', 'cancelled'].includes(day.status) ? { weeks_taken: await weeksTaken(day.business_user_id, day.id), next_route: ['draft', 'declined'].includes(day.status) ? await nextRoute(day.business_user_id) : null } : {}) }, address_note_text: reader.canEdit || reader.onRoute ? people.NOTE : null, running_late: reader.canEdit || reader.onRoute ? late.preview(day, rows, { planner: reader.canEdit }) : null, rain_check: reader.canEdit ? await rainCheck(day) : null,
    ...(teams.on() ? { team: await teams.view(day, { canEdit: reader.canEdit }) } : {}),
    // What a home reads of it now, for the crew's preview.
    public_standing: day.status === 'open' ? standingForNew(day, rows) : null,
    past_customers: reader.canEdit && paid.open ? await hearAgain.count(day) : 0,
    invitations_opened: count || 0, credits: await require('./funds').ofDay(day, { money: reader.seesMoney }),
  };
  return opens ? whole : require('./closedDay').of(whole, { day, rows, homes, seesMoney: reader.seesMoney });
}

/** A day in the crew's list. `onRoute`: whether whoever reads it works that route (./access.js). `teamNames`: with teams (./teams.js). `opens` false: whoever reads
 * it opens none of its homes, and learns from no word or count that one of them waits for an answer; `seesMoney` counts only then. */
function dayCard(day, rows, { onRoute = false, teamNames = null, opens = true, canEdit = false, seesMoney = false, staff = false } = {}) {
  const taken = committedIn(rows, day);
  const asks = !opens ? 0 : rows.filter((b) => words.crewHome(b, day, { needsReply: messages.needsReply(b) && !rules.ENDED.includes(b.status) }).group === 'needs_reply').length;
  return { id: day.id, title: day.title, street_label: day.street_label, city: day.city, service_date: day.service_date, date_text: rules.formatDay(day.service_date, { long: true }), window_text: windowText(day.window_start, day.window_end),
    status: day.status, state: words.crewDay(day, rows, { onRoute, opens, canEdit, seesMoney, staff }), capacity: day.capacity, min_homes: day.min_homes, committed: taken, needs_reply: asks, share_url: brought.marked(shareUrl(day), 'crew'), code: day.share_code, ...(teamNames ? { team_name: teamNames.get(day.team_id) || null } : {}) };
}

/** GET /business/:id: a crew's days, what they need, and whether it can open one. */
async function crewList(businessUserId, userId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(businessUserId)) || !(await days.crewAccess(businessUserId, userId)).hasAccess) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that business.");
  const canEdit = (await days.crewAccess(businessUserId, userId, 'profile.edit')).hasAccess;
  const [list, ready] = await Promise.all([
    supabaseAdmin.from('CrewDay').select('*').eq('business_user_id', businessUserId).eq('kind', 'offer').order('service_date', { ascending: false }).limit(200),
    store.readiness(businessUserId)]);
  if (list.error) throw store.unavailable('crew_list', list.error);
  const [rowsOf, teamNames] = await Promise.all([store.bookingsByDay(list.data.map((d) => d.id)), teams.names(businessUserId)]);
  const all = list.data.map((day) => ({ day, rows: rowsOf.get(String(day.id)).filter((b) => !rules.asking(b)) }));
  await debits.mark(all.flatMap(({ rows }) => rows.filter(b => b.status === 'done')));
  const seesMoney = canEdit || (await days.crewAccess(businessUserId, userId, 'finance.view')).hasAccess;
  const cardsIn = (statuses) => all.filter(({ day }) => statuses.includes(day.status)).map(({ day, rows }) => {
    const onRoute = access.worksRoute(day, userId, canEdit);
    return dayCard(day, rows, { onRoute, teamNames, opens: canEdit || onRoute, canEdit, seesMoney });
  });
  const active = cardsIn(['open', 'in_progress', 'pending_review']).reverse();
  const asks = require('./requests');
  const fee = await money.shareOf({ business_user_id: businessUserId }, 10000);
  const [requests, prices, templates] = canEdit ? await Promise.all([asks.waitingFor(businessUserId), days.usualPrices(businessUserId), days.templatesOf(businessUserId, userId)]) : [[], [], []];
  // Null when it can't be read: a phone keeps what it has then.
  const myStops = await require('./myStops').forCrew(businessUserId, userId).catch(() => {
    require('../../utils/logger').warn('crewDay.my_stops_unread');
    return null;
  });
  return {
    my_stops: myStops, can_edit: canEdit, paid_routes: pilot.forCrew(await paidRoutes.view('crew'), businessUserId), pilot: { ...pilot.view(businessUserId), ...(canEdit ? { weeks_taken: await weeksTaken(businessUserId), next_route: await nextRoute(businessUserId) } : {}) }, readiness: { ready: ready.ready, missing: ready.missing, documents_verified: ready.documents_verified, can_offer: ready.can_offer, offer_missing: ready.offer_missing, offer_text: ready.offer_text }, fee_pct: fee.fee_pct,
    needs_you: [...cardsIn(['awaiting_crew', 'declined']), ...active.filter((d) => d.needs_reply > 0), ...cardsIn(['done']).filter(require('./reported').waits)], active: active.filter((d) => !d.needs_reply), drafts: cardsIn(['draft']), past: cardsIn(['done', 'cancelled']).filter((d) => !require('./reported').waits(d)).slice(0, 50),
    requests, requests_note: canEdit && !requests.length ? await asks.noneWaitingText(businessUserId) : null, usual_prices: prices, templates, hold_texts: canEdit ? cards.heldWhenTexts() : null, tax_note: canEdit ? require('./workTax').NOTES.open : null,
    services: rules.SERVICE_KEYS.map((key) => ({ key, ...packages.choice(key), day_title: rules.SERVICES[key].day, included: rules.SERVICES[key].included })),
    limits: { capacity: rules.CAPACITY.max, horizon_days: rules.HORIZON_DAYS, decide_before_hours: rules.DECIDE_BEFORE_HOURS, rain_days: await days.rainDays() },
  };
}

/** GET /bookings/:id/crew: one home and its private thread, for its crew. */
async function crewHomePage(bookingId, userId) {
  const { booking, day } = await bookings.crewBooking(bookingId, userId);
  const [rowsOf, reader, events] = await Promise.all([store.bookingsByDay([day.id]), accessFor(day, userId), eventsOf(booking, day, 'crew')]);
  const index = rowsOf.get(String(day.id)).filter((b) => !rules.asking(b)).findIndex((b) => b.id === booking.id);
  const [asked, done, problem] = await Promise.all([photos.signedUrls(booking.request_photo_paths), photos.signedUrls(booking.photo_paths), photos.signedUrls(booking.problem_photo_paths)]);
  await messages.markRead(booking, 'crew');
  await debits.mark([booking]);
  const share = reader.seesMoney ? (await money.sharesOf(day, [booking])).shares.get(String(booking.id)) : null;
  const [page, managerPhone] = await Promise.all([crewHome(booking, index, day, reader, { withPhotos: true, alone: true, share }), reader.onRoute ? store.managerPhone(day.business_user_id) : null]);
  Object.assign(page, packages.proofView(booking, day, events, done));
  if (reader.canEdit) {
    const minutes = lengths.saidFor(booking) ?? day.price_options?.find(option => option.id === booking.option_id)?.minutes;
    if (Number.isInteger(minutes)) page.minutes = minutes;
  }
  return { ...page, manager_phone: managerPhone, ...(page.problem ? { problem: { ...page.problem, ...await cases.view(booking, day, 'crew', events, reader) } } : {}), day: { id: day.id, title: day.title, timezone: day.timezone, window_start: rules.hhmm(day.window_start), window_end: rules.hhmm(day.window_end), tax_included: day.tax_rate_bp > 0 },
    thread: threadOf(events, booking, day, 'crew', { money: reader.seesMoney }), request_photos: asked, photos: done, photo_out: reader.canEdit || reader.onRoute ? require('./photoOut').view(booking) : null, summary: booking.done_note, problem_photos: problem, net_cents: reader.canEdit && !share?.disputed ? share?.net_cents ?? null : null, included: day.included || [], can_message: booking.status !== 'unverified' };
}

module.exports = { freeOn, rainCheck, bookBy, offer, invitation, countOpening, householdPage, nearby, mine, today, forBusiness, crewDay, crewList, crewHomePage, dayCard, committedIn, crewHome, labelsOf, accessFor };
