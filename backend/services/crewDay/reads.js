'use strict';

/**
 * What each side reads. The invitation: the offer and counts the crew chose to show, never a household. A household's own
 * page: its agreement, what happens next, its private thread. The crew's day: its homes by what they need. A neighbor
 * never reads another home, and the crew reads an address only near the visit, by the people on its route (or while it
 * prices that home).
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const blockService = require('../blockService');
const rules = require('./rules');
const store = require('./store');
const words = require('./words');
const cards = require('./cards');
const money = require('./money');
const messages = require('./messages');
const photos = require('./photos');
const bookings = require('./bookings');
const days = require('./days');
const dayOf = require('./dayOf');
const problems = require('./problems');

const { CrewDayError } = rules;
const isCommitted = (b) => rules.COMMITTED.includes(b.status);
const committedIn = (rows) => rows.filter(isCommitted).length;
const serviceLabel = (service) => (rules.SERVICES[service] || rules.SERVICES.other).label;
const factsOf = async (day) => (await store.crewFacts([day.business_user_id])).get(String(day.business_user_id));

const shareUrl = (day) => rules.webUrl(`/crew-day/${day.share_code}`);
const windowText = (start, end) => rules.formatWindow(start, end);

// ── The offer, the same for everyone ───────────────────────────

function priceFrom(day) {
  const prices = (day.price_options || []).filter((o) => !o.needs_look && o.price_cents);
  return prices.length ? prices.reduce((a, b) => (b.price_cents < a.price_cents ? b : a)) : null;
}

function offer(day) {
  const lowest = priceFrom(day);
  const option = (o) => ({ id: o.id, label: o.label, needs_look: Boolean(o.needs_look), price_cents: o.needs_look ? null : o.price_cents,
    ...(o.usual_price_cents ? { usual_price_cents: o.usual_price_cents, save_cents: o.usual_price_cents - o.price_cents } : {}) });
  return {
    id: day.id, code: day.share_code, title: day.title, service: day.service, service_label: serviceLabel(day.service), street_label: day.street_label, city: day.city,
    region: day.state, timezone: day.timezone, service_date: day.service_date, window_start: rules.hhmm(day.window_start), window_end: rules.hhmm(day.window_end),
    date_text: rules.formatDay(day.service_date, { long: true }), window_text: windowText(day.window_start, day.window_end),
    booking_closes_at: day.booking_closes_at, booking_closes_text: rules.formatDeadline(day.booking_closes_at, day.timezone),
    commitment: day.commitment, confirmed: Boolean(day.confirmed_at), min_homes: day.min_homes, decide_by: day.decide_by,
    decide_by_text: day.decide_by ? rules.formatDeadline(day.decide_by, day.timezone) : null,
    included: day.included || [], excluded: day.excluded || [], outside_only: day.outside_only, prep_note: day.prep_note, reply_hours: day.reply_hours,
    tax_included: day.tax_rate_bp > 0, price_from: lowest ? option(lowest) : null,
    price_options: (day.price_options || []).map(option), add_ons: (day.add_ons || []).map(option),
  };
}

function availability(day, taken) {
  if (day.status === 'cancelled') return day.cancel_reason === 'minimum_not_met' ? 'fell_through' : 'cancelled';
  if (day.status === 'done') return 'done';
  if (!bookings.isTaking(day)) return 'closed';
  return taken >= day.capacity ? 'full' : 'open';
}

/** What a neighbor is told about whether it goes ahead. The count only on a conditional day whose crew shows it. */
function commitmentCard(day, taken) {
  if (day.confirmed_at) return { tone: 'good', title: 'The crew is coming', body: 'Your booking is guaranteed, even if no one else joins.', progress: null };
  const more = Math.max(0, (day.min_homes || 0) - taken);
  const by = rules.formatDeadline(day.decide_by, day.timezone);
  if (!day.show_count) return { tone: 'info', title: 'Waiting for the minimum', body: `The day goes ahead with ${day.min_homes} homes by ${by}. If it falls short, you pay nothing.`, progress: null };
  return { tone: 'info', title: `${taken} of ${day.min_homes} homes committed`, body: `${words.count(more, 'more home')} needed by ${by}. If the day falls through, you pay nothing.`, progress: { committed: taken, needed: day.min_homes } };
}

const CLOSED_WORDS = {
  full: ['This day is full', 'Join the waitlist and we\'ll email you if a spot opens. No card needed.'],
  closed: ['Booking has closed', 'Ask the crew about another day.'],
  cancelled: ['This day was called off', 'Nobody was charged.'],
  fell_through: ['This day isn\'t going ahead', 'Not enough homes joined in time. Nobody was charged.'],
  done: ['This day is finished', 'Ask the crew when they\'re coming back.'],
};

/** The last moment to book, with its verb: the group's own deadline while it is still forming. */
function bookBy(day) {
  if (!bookings.isTaking(day)) return null;
  const forming = !day.confirmed_at && day.decide_by && Date.parse(day.decide_by) < Date.parse(day.booking_closes_at);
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
  const taken = committedIn(rows);
  const status = availability(day, taken);
  let viewer = null;
  if (user?.id) {
    const crew = (await days.crewAccess(day.business_user_id, user.id)).hasAccess;
    const myLive = rows.filter((b) => String(b.household_user_id) === String(user.id) && rules.LIVE.includes(b.status));
    const mine = myLive[0] || null;
    viewer = { role: crew ? 'crew' : mine ? 'household' : 'none', booking_id: mine?.id || null, booking_ids: myLive.map((b) => b.id) };
  }
  const [title, body] = CLOSED_WORDS[status] || [];
  return {
    ...offer(day), origin_kind: day.origin_kind || 'crew', availability: status,
    card: status === 'open' ? commitmentCard(day, taken) : { tone: 'neutral', title, body, progress: null },
    spots_left: day.commitment === 'conditional' && day.show_count ? Math.max(0, day.capacity - taken) : null,
    book_by_line: status === 'full' ? null : bookBy(day), crew: store.publicCrew(facts), share_url: shareUrl(day), viewer,
  };
}

/** Counts one opening of an invitation, for the crew and the pilot. Nothing about who. Never fails the page. */
async function countOpening(code) {
  const day = rules.SHARE_CODE_PATTERN.test(String(code || '')) ? await store.getDayByCode(String(code)).catch(() => null) : null;
  if (day && rules.LIVE_DAY_STATUSES.includes(day.status)) await store.addEvent({ day, actorRole: 'system', kind: 'invitation_opened', visibleTo: 'operator' });
}

// ── One household's own page ───────────────────────────────────

async function threadOf(booking, day, side) {
  const events = await store.eventsFor(day.id, side, { bookingId: booking.id, limit: 300 });
  const last = events.filter((e) => e.kind === 'quote_sent').pop();
  return events.map((e) => {
    const base = { id: e.id, at: e.created_at, from: e.actor_role === side ? 'you' : e.actor_role === 'system' ? 'pantopus' : e.actor_role === 'operator' ? 'pantopus' : e.actor_role };
    if (e.kind === 'message') return { ...base, kind: 'message', text: e.data.text };
    if (e.kind === 'quote_sent') {
      const accepted = events.find((x) => x.kind === 'quote_accepted' && x.data.quote_no === e.data.quote_no);
      return { ...base, from: e.data.listed ? 'pantopus' : base.from, kind: 'quote', text: e.data.scope, quote: { no: e.data.quote_no, total_cents: e.data.total_cents, tax_cents: e.data.tax_cents, listed: Boolean(e.data.listed),
        accepted_at: accepted?.created_at || null, current: e === last && booking.quote_no === e.data.quote_no && booking.status === 'price_offered' } };
    }
    if (e.kind === 'extra_proposed') return { ...base, kind: 'extra', text: e.data.description, extra: { id: e.data.id, amount_cents: e.data.amount_cents, total_cents: e.data.total_cents, open: booking.extra?.id === e.data.id && booking.extra.status === 'open' } };
    const line = words.threadLine(e, day, side);
    return line ? { ...base, kind: 'update', text: line } : null;
  }).filter(Boolean);
}

/** The quote as it stands, and what accepting it means: shown together before a household reserves. */
function quoteView(booking, day) {
  if (booking.status !== 'price_offered') return null;
  const option = (day.price_options || []).find((o) => o.id === booking.option_id);
  const listed = booking.line_items.every((item) => item.kind !== 'quote');
  return { no: booking.quote_no, total_cents: booking.price_cents, tax_cents: booking.tax_cents, items: booking.line_items, scope: booking.quote_scope, expires_at: booking.quote_expires_at,
    expires_text: rules.formatDeadline(booking.quote_expires_at, day.timezone),
    ...(listed && !booking.add_on_ids.length && option?.usual_price_cents ? { usual_price_cents: option.usual_price_cents } : {}),
    consent_text: cards.consentText(day, booking.price_cents, day.timezone, booking), pay_text: cards.payText(day, booking), cancel_text: 'Cancel free any time before the crew starts the work.',
    if_short_text: day.confirmed_at ? null : `The day needs ${day.min_homes} homes by ${rules.formatDeadline(day.decide_by, day.timezone)}. If it falls short, your request closes and you pay nothing.` };
}

async function receiptOf(booking) {
  if (!['paid', 'refunded'].includes(booking.status) || !booking.invoice_id) return null;
  // A visit booked as a guest and saved to an account since: its receipt goes there with it.
  if (!cards.paysAsGuest(booking) || await require('./guests').keepReceipt(booking)) return { path: `/app/invoice/${booking.invoice_id}`, invoice_id: booking.invoice_id };
  const { token } = await require('../guestCheckout').receiptTokenFor('invoice', booking.invoice_id, booking.id);
  // Opened as a PDF at /api/public/receipts with this token in a header, as every guest's receipt is.
  return { path: null, invoice_id: booking.invoice_id, token };
}

const datesView = (proposal, day) => (proposal ? { id: proposal.id, reason: proposal.reason, note: proposal.note, deadline_at: proposal.deadline_at,
  deadline_text: rules.formatDeadline(proposal.deadline_at, day.timezone),
  dates: proposal.dates.map((d) => ({ ...d, date_text: rules.formatDay(d.date, { long: true }), window_text: windowText(d.window_start, d.window_end) })) } : null);

/** The household's page: the current agreement, who acts next and by when. */
async function householdPage(booking, given = null) {
  const day = given || await store.getDay(booking.crew_day_id);
  const facts = await factsOf(day);
  const crewName = facts?.name || 'The crew';
  const [thread, requestPhotos, donePhotos, problemPhotos, extraPhotos, receipt, closed, rowsOf, reviewRes] = await Promise.all([
    threadOf(booking, day, 'household'), photos.signedUrls(booking.request_photo_paths), photos.signedUrls(booking.photo_paths), photos.signedUrls(booking.problem_photo_paths),
    photos.signedUrls(booking.extra?.photo_paths || []), receiptOf(booking),
    booking.problem_status === 'resolved' ? supabaseAdmin.from('CrewDayEvent').select('data').eq('booking_id', booking.id).eq('kind', 'problem_resolved').order('created_at', { ascending: false }).limit(1) : { data: [] },
    day.confirmed_at ? new Map() : store.bookingsByDay([day.id]),
    booking.status === 'paid' && booking.household_user_id && booking.invoice_id
      ? require('../businessReviews').eligible({ userId: booking.household_user_id, businessUserId: day.business_user_id }).catch(() => null)
      : null,
  ]);
  const taking = bookings.isTaking(day);
  const outcomeNote = booking.problem_status === 'resolved' ? closed.data?.[0]?.data?.note : null;
  const forming = isCommitted(booking) && day.status === 'open' && !day.confirmed_at;
  const near = dayOf.nearVisit(booking, day);
  const reserved = isCommitted(booking) || booking.status === 'refunded';
  const live = rules.LIVE.includes(booking.status);
  const reviewEligible = reviewRes?.status === 200
    ? {
      eligible: Boolean((reviewRes.body?.eligible || []).some((e) => e.post?.invoice_id === booking.invoice_id)),
      invoice_id: booking.invoice_id,
      business_user_id: day.business_user_id,
      my_review: reviewRes.body?.my_review || null,
    }
    : null;
  return {
    id: booking.id, status: booking.status, is_guest: !booking.household_user_id, contact: booking.household_user_id ? null : { name: booking.contact_name, email: booking.contact_email, phone: booking.contact_phone || null },
    day: { ...offer(day), status: day.status, crew: store.publicCrew(facts), share_url: shareUrl(day), can_share: ['open', 'in_progress'].includes(day.status) && taking,
      // Whether it goes ahead, as the invitation says it: what a home that reserved can still help with.
      card: forming ? commitmentCard(day, committedIn(rowsOf.get(String(day.id)) || [])) : null },
    state: words.household(booking, day, crewName, { closing: !taking }),
    actions: words.householdActions(booking, day, { near, taking, reportable: problems.reportable(booking, day) }),
    visit: { date: booking.service_date, window_start: rules.hhmm(booking.window_start), window_end: rules.hhmm(booking.window_end), text: words.visitText(booking),
      starts_at: rules.windowStartsAt(booking.service_date, booking.window_start, day.timezone), ends_at: rules.windowEndsAt(booking.service_date, booking.window_end, day.timezone),
      off: booking.status === 'new_dates' || Boolean(booking.missed_at),
      eta_text: booking.status === 'on_the_way' && booking.eta_start ? rules.formatInstantWindow(booking.eta_start, booking.eta_end, day.timezone) : null },
    address: booking.address_line ? { line: booking.address_line, city: booking.address_city, state: booking.address_state, zip: booking.address_zip,
      latitude: booking.latitude, longitude: booking.longitude } : null,
    share_address_for_quote: Boolean(booking.share_address_for_quote),
    request: booking.option_id ? { option_id: booking.option_id, add_on_ids: booking.add_on_ids, label: bookings.detailsLabel(booking), note: booking.request_note, photos: requestPhotos } : null,
    quote: quoteView(booking, day),
    agreement: reserved ? { total_cents: booking.price_cents, tax_cents: booking.tax_cents, items: booking.line_items, scope: booking.quote_scope, accepted_at: booking.quote_accepted_at,
      consent_text: booking.consent_text, card_text: cards.label(booking), card_status: ['paid', 'refunded'].includes(booking.status) ? 'Charged' : booking.hold_state === 'placed' ? `${rules.formatMoney(booking.price_cents)} on hold, not charged` : booking.hold_state === 'failed' ? 'Needs attention' : 'Saved, not charged', card_change_text: words.cardChange(booking) } : null,
    extra: booking.extra?.status === 'open' ? { ...booking.extra, photos: extraPhotos, hold_text: cards.extraConsent(day, booking, booking.extra) } : null,
    proposal: booking.status === 'new_dates' ? datesView(booking.proposal, day) : null,
    access: { note: booking.access_note, gate_ready_at: booking.gate_ready_at },
    work: booking.done_at ? { summary: booking.done_note, photos: donePhotos, done_at: booking.done_at, charge_due_at: booking.charge_due_at } : null,
    problem: booking.problem_kind ? { status: booking.problem_status, kind: booking.problem_kind, kind_label: problems.KINDS[booking.problem_kind], urgent: Boolean(booking.urgent_incident), note: booking.problem_note, photos: problemPhotos, due_at: booking.problem_due_at, resolution: booking.problem_resolution,
      outcome_text: words.outcomeText(booking, outcomeNote) } : null,
    problem_kinds: Object.entries(problems.KINDS).map(([key, label]) => ({ key, label })),
    receipt, refunded_cents: booking.refunded_cents, tip_cents: booking.tip_cents || 0,
    can_tip: booking.status === 'done' || (booking.status === 'paid' && !booking.tip_payment_id && Boolean(booking.payment_method_id)),
    home_log_id: booking.home_log_id || null,
    review: reviewEligible,
    remind_next_season: booking.remind_next_season,
    thread, unread: messages.unread(booking, 'household'), can_message: live || ['refunded', 'declined'].includes(booking.status) || booking.status === 'cancelled',
    calendar: reserved && !['new_dates', ...rules.WORK_DONE].includes(booking.status) ? { title: `${day.title} with ${crewName}`, location: [booking.address_line, booking.address_city, booking.address_state].filter(Boolean).join(', '),
      notes: [day.prep_note, `Total ${rules.formatMoney(booking.price_cents)}.`].filter(Boolean).join(' ') } : null,
    created_at: booking.created_at,
  };
}

/** A visit in a list: Your Crew Days and Today. */
function visitCard(booking, day, facts) {
  const state = words.household(booking, day, facts?.name || 'The crew', {});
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
    if (dismissed.has(String(day.id)) || committedIn(rows) >= day.capacity) continue;
    if (userId && rows.some((b) => String(b.household_user_id) === String(userId) && rules.LIVE.includes(b.status))) continue;
    // eslint-disable-next-line no-await-in-loop -- a handful
    if (userId && (await blockService.isBlocked(userId, day.business_user_id) || (await days.crewAccess(day.business_user_id, userId)).hasAccess)) continue;
    const { price_options: _o, add_ons: _a, included: _i, excluded: _e, ...card } = offer(day);
    out.push({ ...card, crew: store.publicCrew(facts.get(String(day.business_user_id))) });
  }
  return out;
}

/** GET /mine: Your Crew Days. */
async function mine(userId) {
  const requests = require('./requests');
  const [visits, asked, homes, nearbyReqs] = await Promise.all([
    supabaseAdmin.from('CrewDayBooking').select('*').eq('household_user_id', userId).neq('status', 'unverified').order('service_date', { ascending: false }).limit(100),
    supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('created_by', userId).order('created_at', { ascending: false }).limit(30),
    store.myHomes(userId, { pricing: true }),
    requests.nearbyRequests(userId).catch(() => []),
  ]);
  if (visits.error || asked.error) throw store.unavailable('mine', visits.error || asked.error);
  const dayMap = await store.daysById([...visits.data.map((b) => b.crew_day_id), ...asked.data.map((r) => r.fulfilled_by)]);
  const stories = await requests.storiesOf(asked.data.filter((r) => r.status === 'requested').map((r) => r.id));
  const proposalBizIds = [...stories.values()].flatMap((s) => (s.proposals || []).map((p) => p.business_user_id));
  const facts = await store.crewFacts([...[...dayMap.values()].map((d) => d.business_user_id), ...asked.data.map((r) => r.business_user_id), ...proposalBizIds]);
  const cardsOf = visits.data.map((b) => { const day = dayMap.get(String(b.crew_day_id)); return visitCard(b, day, facts.get(String(day.business_user_id))); });
  const over = (c) => ['paid', ...rules.ENDED].includes(c.status);
  const isAsking = (c) => ['question', 'waitlisted', ...rules.ASKING].includes(c.status);
  const activeCards = cardsOf.filter((c) => !over(c)).reverse();
  const dayOfRequest = (r) => dayMap.get(String(r.fulfilled_by)) || null;
  const visiting = new Set(visits.data.map((b) => String(b.crew_day_id)));
  return {
    // Backward-compatible combined upcoming list plus explicit split into to_review vs booked.
    upcoming: activeCards,
    to_review: activeCards.filter(isAsking),
    booked: activeCards.filter((c) => !isAsking(c)),
    past: cardsOf.filter(over),
    requests: asked.data.filter((r) => requests.stillShown(r, dayOfRequest(r), visiting)).map((r) => requests.card(r, facts.get(String(r.business_user_id)) || null, dayOfRequest(r), stories.get(String(r.id)), facts)),
    nearby_requests: nearbyReqs,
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
  const visits = (data || []).map((b) => ({ b, day: dayMap.get(String(b.crew_day_id)) })).map(({ b, day }) => ({ b, day, card: visitCard(b, day, facts.get(String(day.business_user_id))) }))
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
  if (userId && await blockService.isBlocked(userId, businessUserId)) return [];
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*').eq('kind', 'offer').eq('status', 'open').eq('discoverable', true).eq('business_user_id', businessUserId)
    .gt('booking_closes_at', new Date().toISOString()).order('service_date').limit(50);
  if (error) throw store.unavailable('business_days', error);
  const facts = data.length ? await factsOf(data[0]) : null;
  if (!facts?.published) return [];
  return data.filter((day) => bookings.isTaking(day)).slice(0, 5).map((day) => { const o = offer(day); return { code: o.code, title: o.title, city: o.city, date_text: o.date_text, window_text: o.window_text, price_from: o.price_from }; });
}

// ── The crew ───────────────────────────────────────────────────

/** Who may read the addresses of a day's route: the people on it, or its owners and editors when nobody is named. */
function worksRoute(day, userId, canEdit) {
  return day.assigned_user_ids?.length ? day.assigned_user_ids.map(String).includes(String(userId)) : canEdit;
}

/** An address is open before booking ONLY if the household explicitly opted in for quoting, and from 5 PM the evening before the visit through the end of that day. */
function addressOpen(booking, day, { onRoute, canEdit }, now = new Date()) {
  if (!booking.address_line) return false;
  if (rules.ASKING.includes(booking.status)) return canEdit && Boolean(booking.share_address_for_quote);
  if (!onRoute || !isCommitted(booking) || booking.status === 'new_dates') return false;
  const date = DateTime.fromISO(booking.service_date, { zone: day.timezone });
  const at = DateTime.fromJSDate(now);
  return at >= date.minus({ days: 1 }).set({ hour: 17 }) && at <= date.endOf('day');
}

const letter = (n) => (n < 26 ? String.fromCharCode(65 + n) : `${letter(Math.floor(n / 26) - 1)}${String.fromCharCode(65 + (n % 26))}`);

async function homeSizesOf(rows) {
  const ids = [...new Set(rows.map((b) => b.home_id).filter(Boolean).map(String))];
  if (!ids.length) return new Map();
  const { data } = await supabaseAdmin.from('Home').select('id, sq_ft, lot_sq_ft, home_type').in('id', ids);
  return new Map((data || []).map((h) => [String(h.id), { sq_ft: h.sq_ft ?? null, lot_sq_ft: h.lot_sq_ft ?? null, home_type: h.home_type || null, hint: store.homeSizeHint(h) }]));
}

function crewHome(booking, index, day, access, sizeMap = new Map()) {
  const open = addressOpen(booking, day, access);
  const needsReply = messages.needsReply(booking) && !rules.ENDED.includes(booking.status);
  const today = rules.todayIn(day.timezone);
  const works = access.canEdit || access.onRoute;
  const inGrace = dayOf.inReportGrace(booking, day);
  return {
    id: booking.id, label: `Home ${letter(index)}`, status: booking.status, state: words.crewHome(booking, day, { needsReply }),
    actions: works ? words.crewActions(booking, day, { canEdit: access.canEdit, today: booking.service_date === today || Boolean(booking.started_at && booking.service_date < today), inGrace }) : [],
    details: booking.option_id ? bookings.detailsLabel(booking) : null, note: works ? booking.request_note : null, price_cents: booking.price_cents, scope: booking.quote_scope,
    fee_basis: booking.fee_basis || null, booking_source: booking.booking_source || null, tip_cents: booking.tip_cents || 0,
    share_address_for_quote: Boolean(booking.share_address_for_quote),
    home_size: booking.home_id ? sizeMap.get(String(booking.home_id)) || null : null,
    service_date: booking.service_date, visit_text: words.visitText(booking, false), needs_reply: needsReply, unread: messages.unread(booking, 'crew'),
    address: open ? { line: booking.address_line, city: booking.address_city, state: booking.address_state, zip: booking.address_zip, latitude: booking.latitude, longitude: booking.longitude } : null,
    access_note: open && isCommitted(booking) ? booking.access_note : null, has_access_note: Boolean(booking.access_note), gate_ready: Boolean(booking.gate_ready_at),
    extra: booking.extra?.status === 'open' ? booking.extra : null, proposal: booking.status === 'new_dates' ? datesView(booking.proposal, day) : null,
    new_date_choice: booking.new_date_choice?.date || null, route_position: booking.route_position,
    problem: booking.problem_kind ? { status: booking.problem_status, kind_label: problems.KINDS[booking.problem_kind], urgent: Boolean(booking.urgent_incident), note: works ? booking.problem_note : null } : null,
  };
}

const byRoute = (a, b) => (a.route_position ?? 1e6) - (b.route_position ?? 1e6) || String(a.created_at).localeCompare(String(b.created_at));

async function accessFor(day, userId) {
  const canEdit = (await days.crewAccess(day.business_user_id, userId, 'profile.edit')).hasAccess;
  return { canEdit, onRoute: worksRoute(day, userId, canEdit) };
}

const GROUPS = [['needs_reply', 'Needs a reply'], ['waiting', 'Waiting for resident'], ['ready', 'Ready for visit'], ['reserved', 'Reserved'], ['reported', 'Work reported'], ['waitlist', 'Waitlist'], ['ended', 'Closed']];

/** The route on one date: its stops in order, and the homes kept off it. */
function routeOn(date, rows, homeOf) {
  const here = rows.filter((b) => b.service_date === date && (rules.ON_ROUTE.includes(b.status) || rules.WORK_DONE.includes(b.status)) && !b.missed_at).sort(byRoute);
  const active = here.filter((b) => b.hold_state !== 'failed' || rules.WORK_DONE.includes(b.status));
  return { date, date_text: rules.formatDay(date, { long: true }), stops: active.map((b) => homeOf.get(b.id)), off_route: here.filter((b) => !active.includes(b)).map((b) => homeOf.get(b.id)),
    done: active.filter((b) => rules.WORK_DONE.includes(b.status)).length, total: active.length };
}

/** GET /:id/crew: the whole day for its crew. */
async function crewDay(dayId, userId) {
  const day = await store.getDay(dayId, { kind: 'offer' });
  await days.requireCrew(day, userId);
  const [rowsOf, facts, access] = await Promise.all([store.bookingsByDay([day.id]), factsOf(day), accessFor(day, userId)]);
  const rows = rowsOf.get(String(day.id));
  const sizeMap = await homeSizesOf(rows);
  const homes = rows.map((b, i) => crewHome(b, i, day, access, sizeMap));
  const homeOf = new Map(homes.map((h) => [h.id, h]));
  const dates = [...new Set([day.service_date, ...rows.filter((b) => isCommitted(b) && b.status !== 'new_dates').map((b) => b.service_date)])].sort();
  const seesMoney = access.canEdit || (await days.crewAccess(day.business_user_id, userId, 'finance.view')).hasAccess;
  const answers = day.proposed_dates ? rows.filter((b) => b.proposal?.id === day.proposed_dates.id) : [];
  const { count } = await supabaseAdmin.from('CrewDayEvent').select('id', { count: 'exact', head: true }).eq('crew_day_id', day.id).eq('kind', 'invitation_opened');
  const taken = committedIn(rows);
  return {
    ...offer(day), ...dayCard(day, rows), business_user_id: day.business_user_id, crew: store.publicCrew(facts), can_edit: access.canEdit, on_route: access.onRoute,
    editable_fields: access.canEdit ? days.editableFields(day) : [], center: { latitude: day.center_latitude, longitude: day.center_longitude }, radius_m: day.radius_m,
    show_count: day.show_count, discoverable: day.discoverable, minutes_per_home: day.minutes_per_home, busy: day.busy, tax_rate_bp: day.tax_rate_bp,
    assigned_user_ids: day.assigned_user_ids, price_options: day.price_options, add_ons: day.add_ons, repeat_of: day.repeat_of,
    money: seesMoney ? await money.summary(day, rows) : null,
    groups: GROUPS.map(([key, label]) => ({ key, label, homes: homes.filter((h) => h.state.group === key) })).filter((g) => g.homes.length),
    routes: dates.map((date) => routeOn(date, rows, homeOf)).filter((r, i) => r.total || r.off_route.length || (i === 0 && !answers.length)),
    rain: answers.length ? { ...datesView(day.proposed_dates, day), accepted: answers.filter((b) => b.new_date_choice && b.new_date_choice.date !== 'cancel').length, waiting: answers.filter((b) => b.status === 'new_dates').length,
      declined: answers.filter((b) => b.status === 'cancelled').length } : null,
    can: { confirm_early: access.canEdit && day.status === 'open' && !day.confirmed_at && taken > 0, open: access.canEdit && ['draft', 'declined', 'awaiting_crew'].includes(day.status),
      move: access.canEdit && Boolean(day.confirmed_at) && rows.some((b) => ['booked', 'new_dates', 'on_the_way'].includes(b.status) && !b.started_at), message_all: access.canEdit && rows.some((b) => ['booked', 'new_dates', 'on_the_way'].includes(b.status)),
      cancel: access.canEdit && Boolean(words.callOff(day, rows)), repeat: access.canEdit && ['done', 'cancelled', 'open', 'in_progress'].includes(day.status), share: ['open'].includes(day.status) },
    cancel_text: words.callOff(day, rows),
    past_customers: access.canEdit && bookings.isTaking(day) ? (await require('./changes').pastCustomers(day)).length : 0,
    invitations_opened: count || 0,
  };
}

/** A day in the crew's list. */
function dayCard(day, rows) {
  const taken = committedIn(rows);
  const asks = rows.filter((b) => words.crewHome(b, day, { needsReply: messages.needsReply(b) && !rules.ENDED.includes(b.status) }).group === 'needs_reply').length;
  return { id: day.id, title: day.title, street_label: day.street_label, city: day.city, service_date: day.service_date, date_text: rules.formatDay(day.service_date, { long: true }), window_text: windowText(day.window_start, day.window_end),
    status: day.status, state: words.crewDay(day, rows), capacity: day.capacity, min_homes: day.min_homes, committed: taken, needs_reply: asks, share_url: shareUrl(day), code: day.share_code };
}

/** GET /business/:id: a crew's days, what they need, and whether it can open one. */
async function crewList(businessUserId, userId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(businessUserId)) || !(await days.crewAccess(businessUserId, userId)).hasAccess) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that business.");
  const canEdit = (await days.crewAccess(businessUserId, userId, 'profile.edit')).hasAccess;
  const [list, ready] = await Promise.all([
    supabaseAdmin.from('CrewDay').select('*').eq('business_user_id', businessUserId).eq('kind', 'offer').order('service_date', { ascending: false }).limit(200),
    store.readiness(businessUserId)]);
  if (list.error) throw store.unavailable('crew_list', list.error);
  const rowsOf = await store.bookingsByDay(list.data.map((d) => d.id));
  const all = list.data.map((day) => ({ day, rows: rowsOf.get(String(day.id)) }));
  const cardsIn = (statuses) => all.filter(({ day }) => statuses.includes(day.status)).map(({ day, rows }) => dayCard(day, rows));
  const active = cardsIn(['open', 'in_progress', 'pending_review']).reverse();
  const asks = require('./requests');
  const feeSchedule = await money.feeScheduleFor(businessUserId);
  const [requests, prices, templates] = canEdit
    ? await Promise.all([asks.waitingFor(businessUserId), days.usualPrices(businessUserId), days.templatesOf(businessUserId)])
    : [[], [], []];
  return {
    can_edit: canEdit, can_draft: canEdit,
    readiness: { ready: ready.ready, missing: ready.missing, documents_verified: ready.documents_verified },
    fee_pct: feeSchedule.pantopus_pct, fee_schedule: feeSchedule,
    needs_you: [...cardsIn(['awaiting_crew', 'declined']), ...active.filter((d) => d.needs_reply > 0)], active: active.filter((d) => !d.needs_reply), drafts: cardsIn(['draft']), past: cardsIn(['done', 'cancelled']).slice(0, 50),
    requests, requests_note: canEdit && !requests.length ? await asks.noneWaitingText(businessUserId) : null, usual_prices: prices, templates,
    services: rules.SERVICE_KEYS.map((key) => ({
      key, label: rules.SERVICES[key].label, day_title: rules.SERVICES[key].day, included: rules.SERVICES[key].included,
      default_options: rules.SERVICES[key].default_options, default_capacity: rules.SERVICES[key].default_capacity, default_minutes: rules.SERVICES[key].default_minutes,
    })),
    limits: { capacity: rules.CAPACITY.max, radius_min: rules.RADIUS_M.min, radius_max: rules.RADIUS_M.max, horizon_days: rules.HORIZON_DAYS, decide_before_hours: rules.DECIDE_BEFORE_HOURS },
  };
}

/** GET /bookings/:id/crew: one home and its private thread, for its crew. */
async function crewHomePage(bookingId, userId) {
  const { booking, day } = await bookings.crewBooking(bookingId, userId);
  const [rowsOf, access, thread, sizeMap] = await Promise.all([store.bookingsByDay([day.id]), accessFor(day, userId), threadOf(booking, day, 'crew'), homeSizesOf([booking])]);
  const index = rowsOf.get(String(day.id)).findIndex((b) => b.id === booking.id);
  const [asked, done, problem, extraPhotos] = await Promise.all([
    photos.signedUrls(booking.request_photo_paths), photos.signedUrls(booking.photo_paths),
    photos.signedUrls(booking.problem_photo_paths), photos.signedUrls(booking.extra?.photo_paths || []),
  ]);
  await messages.markRead(booking, 'crew');
  const basis = await money.basisFor(day, booking);
  const share = booking.price_cents && access.canEdit && !rules.ENDED.includes(booking.status) ? await money.shareOf(day, booking.price_cents, booking.tax_cents, basis) : null;
  const home = crewHome(booking, index, day, access, sizeMap);
  return {
    ...home,
    extra: home.extra ? { ...home.extra, photos: extraPhotos } : null,
    day: { id: day.id, title: day.title, timezone: day.timezone, window_start: rules.hhmm(day.window_start), window_end: rules.hhmm(day.window_end), tax_included: day.tax_rate_bp > 0 },
    thread, request_photos: asked, photos: done, summary: booking.done_note, problem_photos: problem,
    net_cents: share?.net_cents ?? null, fee_basis: basis, fee_pct: share?.fee_pct ?? null,
    included: day.included || [], can_message: booking.status !== 'unverified',
  };
}

module.exports = { offer, invitation, countOpening, householdPage, nearby, mine, today, forBusiness, crewDay, crewList, crewHomePage, dayCard, committedIn, addressOpen, crewHome };
