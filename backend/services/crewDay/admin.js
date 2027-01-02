'use strict';

/**
 * Pantopus's side of Crew Days: days that wait for a look, days it sets up for a verified crew, problems it owns, requests
 * that name no crew, and the pilot's own numbers. It sees every address and household, for support; opening a day is
 * recorded on its timeline.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const rules = require('./rules');
const again = require('./again');
const store = require('./store');
const words = require('./words');
const debits = require('./debits');
const disputeDesk = require('../disputeDesk');
const statement = require('../businessStatement');
const money = require('./money');
const reads = require('./reads');
const photos = require('./photos');
const photoOut = require('./photoOut');
const problems = require('./problems');
const bookings = require('./bookings');
const cases = require('./cases');

const caseFile = require('./caseFile');
const proof = require('./proof');
const lostHolds = require('./lostHolds');

function pilotNotesForStaff({ explicit_rain_places: _internal, ...notes }) {
  return notes;
}

const { CrewDayError } = rules;
const TABS = ['waiting', 'problems', 'payments', 'open', 'requests', 'done'];

/** When the hold of an unpaid visit ends, for whoever answers its case: { at, text, ended, before_due }. After it the household has to approve its payment anew. */
function holdEnds(b, day, now = Date.now()) {
  const at = b.problem_status === 'open' ? again.endsAt(b) : null;
  if (!at) return null;
  const ended = Date.parse(at) <= now;
  return { at, ended, before_due: Boolean(b.problem_due_at) && Date.parse(at) < Date.parse(b.problem_due_at), text: ended ? `The hold ended ${rules.formatDeadline(at, day.timezone)}` : `The hold ends ${rules.formatDeadline(at, day.timezone)}` };
}
const isMissing = (p) => p.amount_total - (p.refunded_amount || 0);
/**
 * What was paid for extra work and had a dispute, beside what of it isn't back. `text`, for a visit that was called off: what staff do about it, for each payment by its name where there are several.
 * { missing_cents, text } or { unread }, null where there was none.
 */
async function extraDispute(b) {
  if (!again.owesBack(b) || again.dueNow(b).state === 'back' && b.status !== 'cancelled') return null;
  try {
    const bills = new Set(rules.extraHolds(b).filter((hold) => hold.paid).map((hold) => hold.invoice_id));
    const left = ((await money.paymentsOf([b])).get(String(b.id)) || []).filter((p) => bills.has(p.metadata?.invoice_id) && isMissing(p) > 0);
    if (!left.some((p) => p.dispute_id)) return null;
    const each = b.status === 'cancelled' ? await Promise.all(left.map((p) => calledOff(b, p))) : [];
    return { missing_cents: left.reduce((sum, p) => sum + isMissing(p), 0),
      text: left.length > 1 ? left.map((p, n) => `${rules.formatReceipt(isMissing(p))} on payment ${p.stripe_payment_intent_id}: ${each[n]}`).join(' ') : each[0] };
  } catch (err) {
    logger.warn('crewDay.extra_dispute_unread', { bookingId: b.id, error: err.message });
    return { unread: true };
  }
}
const AN_HOUR = 60 * 60 * 1000;
const NOT_THERE = 'Don\'t refund it at Stripe, or the home may get it twice.';
const AT_STRIPE = (p) => `Give ${rules.formatReceipt(isMissing(p))} back once at Stripe, on that payment, never as a new payment.`;
const IN_CASES = 'waits for somebody: open it in the money cases and do what it says there.';
/** What staff read about one payment for extra work of a visit that was called off. Won and lost are Stripe's words, for Pantopus: won, the money is still with us. */
async function calledOff(b, p) {
  if (require('../paymentRefundService').inDispute(p)) return p.dispute_status === 'lost' ? 'The bank gave the home its money. Refund nothing. If the amounts differ, ask for help.' : 'The home\'s bank has an open dispute about it. Wait until it is over, and refund nothing.';
  const { how, person, asks } = await money.howBack(p);
  const entries = disputeDesk.entriesOf(p.dispute);
  // Lost, and the bank took a part: the database refuses every refund of it, so what is left is for a person.
  if (p.dispute_status === 'lost') {
    const took = `The bank gave the home ${rules.formatReceipt(entries.reduce((sum, one) => sum + (one.status === 'lost' ? one.amount_cents : 0), 0))} after a dispute.`;
    return person ? `${took} The refund of the rest ${IN_CASES}` : `${took} The rest is still owed, and nothing goes out by itself. ${AT_STRIPE(p)}`;
  }
  const won = p.dispute_id ? 'We won the dispute' : 'There was no dispute about it';
  if (person) return `${won}. The refund ${IN_CASES}`;
  if (!how) return `${won}${p.dispute_id ? ', so' : ', and'} this money is still owed and nothing goes out by itself. ${AT_STRIPE(p)}`;
  // Asked for at the win, and then by the clock every ten minutes.
  const since = Math.max(Date.parse(b.cancelled_at) || 0, ...entries.map((one) => Date.parse(one.closed_at) || 0));
  if (asks && Date.now() - since > AN_HOUR) return `${won}. The refund hasn't gone out yet, and Pantopus tries it again every ten minutes. ${NOT_THERE} If this still stands tomorrow, ask for help.`;
  return `${won}. ${{ soon: 'The refund goes out by itself, usually within minutes.', daily: 'The refund didn\'t go through several times, so Pantopus tries it once a day by itself.',
    unknown: 'Stripe didn\'t say what became of an earlier try, so Pantopus looks there before it sends anything.' }[how]} ${NOT_THERE}`;
}
const DISPUTED = 'There was a dispute about it. Open the payment at Stripe. Only if the dispute says Won, and the payment doesn\'t show a refund yet, give back the amount that Pantopus shows, once. If it says Lost, the bank has already given the home its money: refund nothing, and ask for help if the amounts differ. If it is still open, wait. Refund that payment itself, never as a new payment to the home, or the visit never leaves this list.';
const disputeText = (dispute) => (!dispute ? '' : dispute.unread ? ' We can\'t see right now whether there was a dispute about it. Refresh before you refund anything.' : ` ${DISPUTED}`);
/** A payment that waits for its household: { text, since_text, unanswered }. `dispute`: extraDispute. */
function paymentWaits(b, day, dispute = null, now = Date.now()) {
  if (b.problem_status === 'open') return null;
  const state = again.dueNow(b);
  if (b.status === 'cancelled' && again.owesBack(b)) return { unanswered: false, since_text: null, text: `The visit was called off, and ${rules.formatReceipt(dispute?.missing_cents ?? rules.extraHolds(b).reduce((sum, hold) => sum + (hold.paid ? hold.amount_cents : 0), 0))} paid for extra work isn't back yet.${dispute?.text ? ` ${dispute.text}` : disputeText(dispute)}` };
  if (['done', 'payment_failed'].includes(b.status) && ['back', 'nothing'].includes(state.state)) {
    return { unanswered: Boolean(state.over_cents), since_text: null, text: state.over_cents ? `The household paid ${rules.formatReceipt(state.paid_cents)} for extra work, and ${rules.formatReceipt(b.price_cents)} is the price now. ${rules.formatReceipt(state.over_cents)} is too much and didn't go back. The crew's share waits.${disputeText(dispute)}` : again.line(b, 'operator') };
  }
  if (!again.waits(b)) return null;
  const { asked_at: asked } = again.payOf(b);
  const unanswered = now - Date.parse(asked) >= 24 * 60 * 60 * 1000;
  const due = `${rules.formatReceipt(again.dueFor(b, b.price_cents))} is due.`;
  return { unanswered, text: unanswered ? `${b.charge_failure === again.WHY.ended ? 'Hold ended, not' : 'Not'} paid for 24 hours. ${due}` : `The household was asked. ${due}`, since_text: `Asked ${rules.formatDeadline(asked, day.timezone)}` };
}

/**
 * What whoever closes the case of reported work has to know first, or they promise a payment that isn't there: that no card was holding, and that nobody tapped Start. For staff alone, in the card that their page
 * shows above the decision: { text, since_text, unanswered }. A hold that ended by its time has its own line (holdEnds), and a payment from a bank account needs none.
 */
function beforeClosing(b) {
  if (b.problem_status !== 'open' || !b.done_at || b.status === 'paid') return null;
  const facts = [debits.pausesCard(b) || (b.hold_state === 'placed' && !rules.lostMark(b)) ? null : 'No card was holding for this visit.', b.started_at ? null : 'The crew never tapped Start.'].filter(Boolean);
  return facts.length ? { unanswered: false, text: facts[0], since_text: facts[1] || null } : null;
}
async function households(rows) {
  const ids = [...new Set(rows.map((b) => b.household_user_id).filter(Boolean).map(String))];
  if (!ids.length) return new Map();
  const { data, error } = await supabaseAdmin.from('User').select('id, name, email').in('id', ids);
  if (error) throw store.unavailable('admin_households', error);
  return new Map((data || []).map((u) => [String(u.id), u]));
}

/** A visit as support sees it: everything but the access instructions, which are the crew's alone. */
function visit(b, day, person) {
  const bankWait = debits.pausesCard(b);
  return {
    id: b.id, crew_day_id: b.crew_day_id, day_title: day.title, who: person ? { name: person.name, email: person.email, account: true } : { name: b.contact_name, email: b.contact_email, account: false },
    address: [b.address_line, b.address_city, b.address_state, b.address_zip].filter(Boolean).join(', ') || null, status: b.status,
    state: words.crewHome(b, day, { staff: true }), details: b.option_id ? bookings.detailsLabel(b) : null, price_cents: b.price_cents, refunded_cents: b.refunded_cents,
    visit_text: words.visitText(b), hold_state: b.hold_state, charge_due_at: bankWait ? null : b.charge_due_at,
    charge_due_text: bankWait ? null : b.status === 'done' && b.charge_due_at && !again.chargesItself(b) ? 'Nothing is charged by itself. The household approves the payment.' : b.status === 'done' && Date.parse(b.charge_due_at) > Date.now() ? `Close and charge ${rules.formatDeadline(b.charge_due_at, day.timezone)}` : null, paid_at: b.paid_at, invoice_id: b.invoice_id, done_note: b.done_note, refund_text: require('./giveBack').text(b, 'operator'),
    problem: b.problem_kind || b.problem_resolution ? { status: b.problem_status, kind_label: problems.labelOf(b) || 'Support refund', note: b.problem_note, opened_at: b.problem_opened_at,
      due_at: b.problem_due_at, due_text: b.problem_due_at ? rules.formatDeadline(b.problem_due_at, day.timezone) : null, resolution: b.problem_resolution } : null,
    can_refund: (['done', 'payment_failed', 'paid'].includes(b.status) || (rules.stopped(b) && Boolean(b.started_at))) && b.price_cents > b.refunded_cents,
  };
}

/** Everything both sides said and offered about a report, for whoever at Pantopus decides it. */
const caseFor = async (b, day) => (b.problem_kind ? cases.view(b, day, 'operator', await store.eventsFor(day.id, 'operator', { bookingId: b.id, limit: 300 })) : null);

async function read(query, where) {
  const { data, error } = await query;
  if (error) throw store.unavailable(where, error);
  return data || [];
}
const offers = (statuses) => read(supabaseAdmin.from('CrewDay').select('*').eq('kind', 'offer').in('status', statuses).order('service_date').limit(300), 'admin_days');

async function dayCards(days) {
  const [rowsOf, facts] = await Promise.all([store.bookingsByDay(days.map((d) => d.id)), store.crewFacts(days.map((d) => d.business_user_id))]);
  await debits.mark([...rowsOf.values()].flat().filter(b => b.status === 'done'));
  return days.map((day) => ({ ...reads.dayCard(day, rowsOf.get(String(day.id)), { staff: true }), submitted_at: day.submitted_at, crew: facts.get(String(day.business_user_id)) || null, still_working: require('./pilot').stillWorking(day, rowsOf.get(String(day.id))) }));
}

async function caseWhole(b, day, userId, staff) {
  const [both, own, returning] = await Promise.all([caseFor(b, day), caseFile.forStaff(b, day, userId, staff), require('./insured').returnLine(b, day)]);
  return { ...both, ...own, return_insurance: returning, can: { ...both.can, ...own.can } };
}

/** A visit with its stop and its case: the same in the queue, on the day's page and in the answer to a decision. */
async function whole(b, day, person, { userId, staff }) {
  const stops = require('./stops');
  await debits.mark([b]);
  const late = (await stops.lateOpen(b.id)).get(String(b.id));
  require('./people').handedOver(day, b, { userId, role: 'staff', reason: 'staff' }, { address: Boolean(b.address_line) });
  // Once nothing is on its way any more: what the household's bank sent back to us still hasn't reached it, and isn't given back here a second time.
  const shown = visit(b, day, person);
  const owed = !shown.refund_text && b.refunded_cents > 0 ? await require('./giveBack').notArrived(b).catch((err) => { logger.warn('crewDay.returned_unread', { bookingId: b.id, error: err.message }); return null; }) : 0;
  const returned = owed === null ? 'We can\'t see right now whether the refund reached the household. Refresh before you decide anything.' : owed ? `The household's bank sent ${rules.formatReceipt(owed)} of the refund back to us, so it hasn't reached them. Don't refund it here again. Make that refund again in Stripe.` : null;
  return { ...shown, refund_text: shown.refund_text || returned, refund_returned_cents: owed, urgent: stops.urgent(b) || Boolean(late), hold_ends: holdEnds(b, day), payment_waits: paymentWaits(b, day, await extraDispute(b)) ?? beforeClosing(b), stop: await stops.crewView(b, day, { operator: true }), late_stops: await stops.lateViews(late, day), case_no: caseFile.numberOf(b), case: b.problem_kind ? await caseWhole(b, day, userId, staff) : null, bank: await debits.forStaff(b, b.bank_debit) };
}

/** GET /?tab=, and `find`: the visit with this number, with its case or none, a closed one too. */
async function list(tab, { userId, find = null } = {}) {
  const [waiting, open, done, troubled, unpaid, asked, risky, lost, paidMore] = await Promise.all([
    offers(['pending_review', 'awaiting_crew']), offers(['open', 'in_progress']), offers(['done', 'cancelled']),
    read(supabaseAdmin.from('CrewDayBooking').select('*').eq('problem_status', 'open').order('problem_due_at').limit(200), 'admin_problems'),
    read(supabaseAdmin.from('CrewDayBooking').select('*').eq('status', 'payment_failed').in('charge_failure', Object.values(again.WHY)).or('problem_status.is.null,problem_status.neq.open').order('proposal->pay->>asked_at').limit(200), 'admin_payments'),
    read(supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').is('business_user_id', null).order('created_at', { ascending: false }).limit(200), 'admin_requests'),
    proof.queue(), lostHolds.unsettled(),
    // Paid more for extra work than the visit costs by now, or called off with that money not back yet: it waits for somebody here, whatever became of its card.
    read(supabaseAdmin.from('CrewDayBooking').select('*').or('and(status.in.(done,payment_failed),proposal->pay->>over_told.not.is.null),and(status.eq.cancelled,extra->holds->0->>id.not.is.null)').or('problem_status.is.null,problem_status.neq.open').order('updated_at').limit(200), 'admin_paid_more'),
  ]);
  // Won back after a dispute, and only a person can give it to its home: its visit was paid without it.
  lost.push(...await money.wonForStaff());
  const over = paidMore.filter((b) => (b.status === 'cancelled' ? again.owesBack(b) : again.dueNow(b).over_cents > 0));
  unpaid.unshift(...over.filter((b) => !unpaid.some((one) => one.id === b.id)));
  // Urgent stops that arrived when their visit couldn't be stopped any more wait here too, whatever became of the visit.
  const lateStops = await require('./stops').lateOpen();
  const missing = [...lateStops.keys()].filter((id) => !troubled.some((b) => String(b.id) === id));
  for (let i = 0; i < missing.length; i += 100) troubled.push(...await read(supabaseAdmin.from('CrewDayBooking').select('*').in('id', missing.slice(i, i + 100)), 'admin_late_stops')); // eslint-disable-line no-await-in-loop
  const chosen = TABS.includes(tab) ? tab : 'waiting';
  const reader = { userId, staff: ['problems', 'payments'].includes(chosen) ? await caseFile.staff() : [] };
  const found = find !== null && chosen === 'problems' ? await caseFile.find(find) : null;
  const items = {
    waiting: () => dayCards(waiting), open: async () => (await dayCards(open)).sort((a, b) => Number(Boolean(b.still_working)) - Number(Boolean(a.still_working))), done: () => dayCards(done.reverse().slice(0, 100)),
    problems: async () => {
      const cases = found || troubled;
      const [dayOf, people] = await Promise.all([store.daysById(cases.map((b) => b.crew_day_id)), households(cases)]);
      const stops = require('./stops');
      // The urgent ones before all others, then by what comes first: the end of a hold, or the time support answers by.
      const next = (b) => Math.min(...[b.problem_due_at, again.endsAt(b)].map((at) => Date.parse(at) || Infinity));
      const now = (b) => Number(stops.urgent(b) || lateStops.has(String(b.id)));
      const queue = [...cases].sort((a, b) => now(b) - now(a) || next(a) - next(b));
      return Promise.all(queue.map(async (b) => { const day = dayOf.get(String(b.crew_day_id)); return whole(b, day, people.get(String(b.household_user_id)), reader); }));
    },
    // First what can still be saved: work whose home wasn't told and holds with little to spare, the least time first (./proof.js).
    payments: async () => {
      const [dayOf, people] = await Promise.all([store.daysById([...unpaid, ...lost.map((one) => one.booking)].map((b) => b.crew_day_id)), households([...risky.map((one) => one.booking), ...unpaid, ...lost.map((one) => one.booking)])]);
      const item = async (b, day, sum) => ({ ...await whole(b, day, people.get(String(b.household_user_id)), reader), proof: sum });
      // Money the bank took, or doesn't speak about, before all the rest; each visit once.
      const first = new Set(lost.map((one) => String(one.booking.id)));
      const rest = (b) => !first.has(String(b.id));
      return Promise.all([...lost.map(async (one) => { const day = dayOf.get(String(one.booking.crew_day_id)); return { ...await item(one.booking, day, null), payment_waits: one.owed ? { unanswered: true, since_text: null, text: one.owed.map((owed) => disputeDesk.owedWords(owed)).join(' ') } : lostHolds.line(one, day) }; }),
        ...risky.filter((one) => rest(one.booking)).map((one) => item(one.booking, one.day, one.proof)), ...unpaid.filter(rest).map((b) => item(b, dayOf.get(String(b.crew_day_id)), null))]);
    },
    requests: async () => {
      const stories = await require('./requests').storiesOf(asked.map((r) => r.id));
      const next = await require('./matching').nextUpdates(asked.filter((r) => r.status === 'requested'), stories);
      const [told, passed, started] = ['told', 'passed', 'started'].map((key) => (r) => stories.get(String(r.id))[key].size);
      return asked.map((r) => ({ crews_told: told(r), crews_passed: passed(r), crews_started: started(r), id: r.id, title: r.title, city: r.city, state: r.state, months: r.request_months, note: r.request_note, status: r.status, created_at: r.created_at, next_update: next.get(String(r.id)) || null }));
    },
  };
  // Season reminders nobody can say arrived (./season.js). They hold nothing else on this page back.
  const seasons = await require('./season').notKnown().catch((err) => {
    logger.warn('crewDay.seasons_unread', { error: err.message });
    return { count: null, text: 'Season reminders that may not have arrived can\'t be read right now.', visits: [] };
  });
  // Stored photos that nothing names (./photoList.js). To be read, nothing more.
  const unnamed = await require('./photoList').page().catch((err) => {
    logger.warn('crewDay.photo_list_unread', { error: err.message });
    return { count: null, text: 'The list of unused photos can\'t be read right now.', checked_at: null, photos: [] };
  });
  return { duty: await require('./duty').list(), seasons_not_known: seasons, photos_not_named: unnamed, tab: chosen, counts: { waiting: waiting.length, problems: troubled.length, payments: new Set([...risky.map((one) => one.booking), ...unpaid, ...lost.map((one) => one.booking)].map((b) => String(b.id))).size, open: open.length, requests: asked.filter((r) => r.status === 'requested').length, done: done.length }, items: await items[chosen](), staff: reader.staff, summary: await pilot() };
}

/** What the pilot is judged by, over every day so far. */
async function pilot() {
  const days = await read(supabaseAdmin.from('CrewDay').select('id, status, pilot').eq('kind', 'offer').limit(1000), 'pilot_days');
  const count = async (query) => {
    const { count: n, error } = await query;
    if (error) throw store.unavailable('pilot_count', error);
    return n || 0;
  };
  const events = (kind) => count(supabaseAdmin.from('CrewDayEvent').select('id', { count: 'exact', head: true }).eq('kind', kind));
  const homes = (statuses) => count(supabaseAdmin.from('CrewDayBooking').select('id', { count: 'exact', head: true }).in('status', statuses));
  const [opened, quotes, reserved, finished, problemsSeen, payments] = await Promise.all([
    events('invitation_opened'), events('quote_sent'), events('quote_accepted'), homes(rules.WORK_DONE), count(supabaseAdmin.from('CrewDayBooking').select('id', { count: 'exact', head: true }).not('problem_kind', 'is', null)),
    read(supabaseAdmin.from('Payment').select(statement.PAYMENT_COLUMNS).not('metadata->>crew_day_booking_id', 'is', null).not('captured_at', 'is', null).limit(1000), 'pilot_payments')]);
  const sum = (key) => days.reduce((total, d) => total + (Number(d.pilot?.[key]) || 0), 0);
  const kept = payments.filter((p) => p.payment_status !== 'refunded_full');
  return { days_held: days.filter((d) => d.status === 'done').length, invitations_opened: opened, quotes_sent: quotes, reserved, jobs_done: finished, problems: problemsSeen,
    collected_cents: payments.reduce((t, p) => t + p.amount_total - (p.refunded_amount || 0), 0), fee_cents: kept.reduce((t, p) => t + statement.lineOf(p).fee, 0),
    card_fees_cents: kept.reduce((t, p) => t + (p.amount_processing_fee || 0), 0),
    travel_minutes_saved: sum('travel_minutes_saved'), support_minutes: sum('support_minutes'), outreach_minutes: sum('outreach_minutes') };
}

/** GET /:id: everything about one day. The access is recorded, once in ten minutes. */
async function detail(dayId, operatorId) {
  const day = await store.getDay(dayId, { kind: 'offer' });
  if (!day) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that Crew Day.");
  const recent = await read(supabaseAdmin.from('CrewDayEvent').select('id').eq('crew_day_id', day.id).eq('kind', 'operator_viewed').eq('actor_user_id', operatorId)
    .gte('created_at', new Date(Date.now() - 10 * 60 * 1000).toISOString()).limit(1), 'admin_viewed');
  if (!recent.length) await store.addEvent({ day, actorUserId: operatorId, actorRole: 'operator', kind: 'operator_viewed', visibleTo: 'operator' });
  const rows = (await store.bookingsByDay([day.id])).get(String(day.id));
  const [facts, people, totals, staff] = await Promise.all([store.crewFacts([day.business_user_id]), households(rows), money.summary(day, rows), caseFile.staff()]);
  const broughtBy = await require('./brought').of(rows);
  const rated = await require('./guestRating').forStaff(rows).catch(() => new Map());
  const out = await photoOut.forStaff(rows).catch((err) => { logger.warn('crewDay.photos_out_unread', { crewDayId: day.id, error: err.message }); return null; });
  const visits = await Promise.all(rows.map(async (b) => ({ photo_out: photoOut.view(b), photos_out: out && (out.get(String(b.id)) || []), guest_rating: rated.get(String(b.id)) || null, brought_by: broughtBy.get(String(b.id)) || null, ...await whole(b, day, people.get(String(b.household_user_id)), { userId: operatorId, staff }), photos: await photos.signedUrls(b.photo_paths), problem_photos: await photos.signedUrls(b.problem_photo_paths) })));
  const gates = ['draft', 'pending_review', 'open', 'in_progress'].includes(day.status) ? await require('./paidRoutes').gatesFor(day).catch(() => null) : [];
  // Null when it can't be read: the rest of the day's page comes all the same.
  const line = await require('./line').forStaff(day).catch((err) => { logger.warn('crewDay.line_unread', { crewDayId: day.id, error: err.message }); return null; });
  const card = reads.dayCard(day, rows, { staff: true });
  const short = day.status === 'cancelled' && day.cancel_reason === 'minimum_not_met' ? (await store.eventsFor(day.id, 'operator', { limit: 300 })).find((e) => e.kind === 'short_by_lost_hold') : null;
  if (short) card.state = { ...card.state, body: `${card.state.body} It fell short only because we couldn't confirm the card of ${short.data.homes === 1 ? 'one home' : `${short.data.homes} homes`} in time: a hold was lost, and a new one didn't stand before the decision.` };
  return { duty: await require('./duty').forDay(day), gates, line, day: { ...reads.offer(day), ...card, crew: facts.get(String(day.business_user_id)) || null, review_note: day.review_note, pilot: pilotNotesForStaff(day.pilot) }, money: totals, visits, staff };
}

/** PATCH /:id/pilot: the minutes a person has to write down. */
async function notePilot(dayId, body = {}) {
  const day = await store.getDay(dayId, { kind: 'offer' });
  if (!day) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that Crew Day.");
  const pilotNotes = { ...day.pilot };
  for (const key of ['travel_minutes_saved', 'support_minutes', 'outreach_minutes']) {
    if (body[key] === undefined) continue;
    const n = Number(body[key] || 0);
    if (!Number.isInteger(n) || n < 0 || n > 100000) throw new CrewDayError(422, 'VALIDATION', 'Enter whole minutes.', { field: key });
    pilotNotes[key] = n;
  }
  if (body.note !== undefined) pilotNotes.note = bookings.text(body.note, 1000);
  await require('./days').update(day, { pilot: pilotNotes });
  return pilotNotesForStaff(pilotNotes);
}

/** POST / { crew, …the form }: a day set up for a crew by its business username. The crew approves it before it opens. */
async function prepare(operatorId, body = {}) {
  const username = String(body.crew || '').trim().replace(/^@/, '');
  const { data: crew } = username ? await supabaseAdmin.from('User').select('id').eq('account_type', 'business').ilike('username', username.replace(/[\\%_]/g, '\\$&')).maybeSingle() : { data: null };
  if (!crew) throw new CrewDayError(422, 'VALIDATION', "We couldn't find a business with that username.", { field: 'crew' });
  const ready = await store.readiness(crew.id);
  if (!ready.documents_verified) throw new CrewDayError(409, 'CREW_NOT_VERIFIED', "Verify this crew's documents before setting up a day for it.");
  if (!ready.ready) throw new CrewDayError(409, 'BUSINESS_NOT_READY', 'This crew still has to publish its page and set up payouts.', { missing: ready.missing });
  // For a street that asked: what the work is and where come from its request, and the day answers it once the crew opens it.
  const place = body.request_id ? await require('./matching').forDay(body.request_id, String(crew.id), body) : {};
  return require('./days').create(operatorId, { ...body, ...place, business_id: crew.id }, { operatorId });
}

module.exports = { list, detail, whole, households, notePilot, prepare };
