'use strict';

/**
 * Who hears what about a Crew Day, and how. An account gets a notice in the app (and a push when the moment matters), and
 * an email for what it should keep; a guest gets everything by email, each with its private link. Nothing here names one
 * neighbor to another, puts an address in a crew's push before the visit, or carries access instructions.
 *
 * A notice that fails is logged; it never undoes what it tells about.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const notificationService = require('../notificationService');
const emailService = require('../emailService');
const smsService = require('../smsService');
const adminAlerts = require('../adminAlerts');
const { getBusinessPrimaryOwnerId, getActiveMembership, getTeamMembersWithPermissions } = require('../../utils/businessPermissions');
const rules = require('./rules');
const store = require('./store');
const guests = require('./guests');
const words = require('./words');
const cards = require('./cards');

const m = rules.formatMoney;
const links = {
  crewDay: (day) => `/app/businesses/${day.business_user_id}/crew-days/d/${day.id}`,
  crewHome: (day, booking) => `/app/businesses/${day.business_user_id}/crew-days/d/${day.id}?home=${booking.id}`,
  crewList: (day) => `/app/businesses/${day.business_user_id}/dashboard?tab=crew-days`,
  admin: (day) => `/app/admin/crew-days/d/${day.id}`,
};

// Emails leave one at a time after the notice is stored, so whoever tapped never waits on the mail server.
let emailQueue = Promise.resolve();
function queueEmail(job) {
  emailQueue = emailQueue.then(job).catch((err) => logger.warn('crewDay.email_failed', { error: err.message }));
  return emailQueue;
}
/** Waits for the emails queued so far (scripts and checks). */
const settled = () => emailQueue;

async function crewName(day) {
  const facts = (await store.crewFacts([day.business_user_id])).get(String(day.business_user_id));
  return facts?.name || 'The crew';
}

async function notify(userIds, { type, title, body = null, link, metadata, push = true, key = null }) {
  const made = await Promise.all(userIds.map((userId) => notificationService.createNotification({
    userId, type, title, body, icon: '🧰', link, metadata, context: 'personal', sendPush: push, ...(key ? { idempotencyKey: `${key}:${userId}` } : {}),
  }).catch((err) => {
    logger.warn('crewDay.notice_failed', { type, error: err.message });
    return null;
  })));
  return userIds.filter((_, i) => made[i]);
}

/** Addresses of accounts that haven't turned email off. A setting that can't be read is not a yes. */
async function addressesOf(userIds) {
  if (!userIds.length) return [];
  const [users, prefs] = await Promise.all([
    supabaseAdmin.from('User').select('id, email').in('id', userIds),
    supabaseAdmin.from('MailPreferences').select('user_id, email_notifications').in('user_id', userIds),
  ]);
  if (users.error || prefs.error) {
    logger.warn('crewDay.email_recipients_unread', { error: (users.error || prefs.error).message });
    return [];
  }
  const off = new Set((prefs.data || []).filter((p) => p.email_notifications === false).map((p) => String(p.user_id)));
  return (users.data || []).filter((u) => u.email && !off.has(String(u.id))).map((u) => u.email);
}

async function email(to, { subject, lead, facts = [], rows = [], button, link, footer, settings = false }) {
  const sent = await emailService.sendCrewDayEmail({ toEmail: to, subject, lead, facts, rows, button, link: rules.webUrl(link), footer,
    settingsLink: settings ? rules.webUrl('/app/profile/settings') : null });
  if (!sent?.success) logger.warn('crewDay.email_not_sent', { error: sent?.error });
  return Boolean(sent?.success);
}

/** Optional urgent day-of SMS hook: uses smsService once a provider is configured; gracefully no-ops otherwise. */
async function trySms(booking, text) {
  if (!booking?.contact_phone || !smsService.isAvailable()) return false;
  const sent = await smsService.sendSms({ to: booking.contact_phone, body: String(text || '').slice(0, 300) }).catch(() => ({ success: false }));
  return Boolean(sent?.success);
}

/** Tells one household. `mail` false: an account hears in the app alone (a guest always gets the email, its only way to hear). `sms`: also text urgent day-of alerts when configured. */
async function household(day, booking, { type, title, body, button = 'Open your visit', rows = [], mail = true, push = true, sms = false, key = null, facts = null, onGuestEmailResult = null }) {
  const link = guests.pagePath(booking);
  const card = facts || [day.title, words.visitText(booking)];
  let smsSent = false;
  if (sms) smsSent = await trySms(booking, `${title}: ${body} ${rules.webUrl(link)}`);
  if (!booking.household_user_id) {
    if (!booking.contact_email) {
      if (onGuestEmailResult) await onGuestEmailResult(smsSent);
      return;
    }
    queueEmail(async () => {
      const ok = await email(booking.contact_email, { subject: title, lead: body, facts: card, rows, button, link,
        footer: 'You got this because you asked about a Crew Day on Pantopus. This link is private to you: anyone with it can see and change your visit.' });
      if (onGuestEmailResult) await onGuestEmailResult(ok || smsSent);
    });
    return;
  }
  const told = await notify([booking.household_user_id], { type, title, body, link, push, key, metadata: { crew_day_id: day.id, booking_id: booking.id } });
  if (mail && told.length) {
    queueEmail(async () => {
      for (const to of await addressesOf(told)) await email(to, { subject: title, lead: body, facts: card, rows, button, link, settings: true, footer: 'You got this about your Crew Day on Pantopus.' }); // eslint-disable-line no-await-in-loop
    });
  }
}

/** The crew's people for a day: its owner, whoever set it up, and those on its route. */
async function crewPeople(day) {
  const ids = new Set();
  const owner = await getBusinessPrimaryOwnerId(day.business_user_id).catch(() => null);
  if (owner) ids.add(String(owner));
  for (const id of [day.created_by, ...(day.assigned_user_ids || [])].filter(Boolean).map(String)) {
    if (!ids.has(id) && await getActiveMembership(day.business_user_id, id).catch(() => null)) ids.add(id); // eslint-disable-line no-await-in-loop
  }
  return [...ids];
}

async function crew(day, { type, title, body = null, booking = null, mail = false, push = true, button = 'Open the Crew Day', link = null, key = null, to = null }) {
  const people = to || await crewPeople(day);
  const where = link || (booking ? links.crewHome(day, booking) : links.crewDay(day));
  const told = await notify(people, { type, title, body, link: where, push, key, metadata: { crew_day_id: day.id, business_id: day.business_user_id, ...(booking ? { booking_id: booking.id } : {}) } });
  if (mail && told.length) {
    queueEmail(async () => {
      const facts = day.service_date ? [day.title, `${rules.formatDay(day.service_date, { long: true })}, ${rules.formatWindow(day.window_start, day.window_end)}`] : [day.title];
      for (const address of await addressesOf(told)) await email(address, { subject: title, lead: body, facts, button, link: where, settings: true, footer: 'You got this about a Crew Day your business runs on Pantopus.' }); // eslint-disable-line no-await-in-loop
    });
  }
}

const totalRows = (booking) => [...(booking.line_items || []).map((item) => ({ label: item.label, value: rules.formatReceipt(item.price_cents) })),
  { label: booking.tax_cents ? 'Total, including tax' : 'Total', value: rules.formatReceipt(booking.price_cents), strong: true }];
const by = (iso, day) => rules.formatDeadline(iso, day.timezone);
const visit = (type) => `crew_day_${type}`;

// ── A household, before it reserves ────────────────────────────

/** A guest's question: the email that carries its private link. */
async function linkForGuest(day, booking) {
  if (booking.household_user_id) return;
  await household(day, booking, { type: visit('question'), title: `Your question about ${day.title}`, facts: [day.title],
    body: `${await crewName(day)} has your question. We'll email you when they answer. Keep this email: its link is how you get back to the conversation.`, button: 'Open the conversation' });
}
async function requested(day, booking, { spotOpened = false } = {}) {
  await household(day, booking, { type: visit('requested'), title: spotOpened ? `A spot opened on ${day.title}` : `Price requested for ${day.title}`, push: spotOpened,
    body: `${spotOpened ? 'We asked the crew for your price. ' : ''}${await crewName(day)} will answer by ${by(booking.reply_due_at, day)}. You haven't reserved a spot or added a card.`, button: 'See your request' });
}
async function priceReady(day, booking, { spotOpened = false, own = false } = {}) {
  // A listed price shown on the screen that asked for it needs no push of its own.
  await household(day, booking, { type: visit('price_offered'), title: spotOpened ? `A spot opened: your price is ${m(booking.price_cents)}` : `Your price is ${m(booking.price_cents)}`, push: spotOpened || own, mail: spotOpened || own,
    body: `${booking.quote_scope ? `${booking.quote_scope} ` : ''}Reserve by ${by(booking.quote_expires_at, day)} to take your spot. No payment today.`, rows: totalRows(booking), button: 'Review and reserve' });
}
async function waitlisted(day, booking) {
  await household(day, booking, { type: visit('waitlisted'), title: `You're on the waitlist for ${day.title}`, push: false,
    body: 'Every spot is taken right now. If one opens, we\'ll email you your price. No card needed.', button: 'See your place' });
}
async function replyLate(day, booking) {
  await household(day, booking, { type: visit('reply_late'), title: 'Your price is running late', body: `${await crewName(day)} hasn't answered in time. You can keep waiting, ask about another day, or close your request. No spot was reserved and no card was used.`, button: 'Choose what to do' });
  await crew(day, { type: visit('quote_late'), title: 'A home is still waiting for its price', body: `${day.title}: your time to answer has passed.`, booking, mail: true, button: 'Send the quote' });
}

// ── Reserved ───────────────────────────────────────────────────

async function reserved(day, booking) {
  const waiting = !day.confirmed_at;
  await household(day, booking, { type: visit('booked'), title: waiting ? `Your spot is reserved for ${m(booking.price_cents)}` : `You're booked for ${m(booking.price_cents)}`, push: false,
    body: waiting ? `The day goes ahead with ${day.min_homes} homes by ${by(day.decide_by, day)}. We'll tell you either way, and if it falls short you pay nothing.`
      : `${await crewName(day)} is coming ${words.visitText(booking)}.${day.prep_note ? ` ${day.prep_note}` : ''} Cancel free any time before the work starts.`,
    rows: totalRows(booking), button: 'Manage your visit' });
}
async function dayConfirmed(day, booking) {
  await household(day, booking, { type: visit('confirmed'), title: `It's happening: ${day.title}`, body: `${await crewName(day)} confirmed the day at your ${m(booking.price_cents)} price. It stays the same if anyone else cancels.`, button: 'See your visit' });
}
async function holdFailed(day, booking) {
  await household(day, booking, { type: visit('card_problem'), title: 'Your card needs attention', sms: true, body: `We couldn't hold ${m(booking.price_cents)} on ${cards.label(booking)}. Update your card by ${by(booking.hold_fix_by, day)} to keep your spot. Nothing was charged.`, button: 'Update your card' });
}
async function reminder(day, booking) {
  const when = booking.service_date === rules.todayIn(day.timezone) ? 'today' : 'tomorrow';
  await household(day, booking, { type: visit('reminder'), title: `${rules.SERVICES[day.service].day} is ${when}`, key: `crew-day-reminder:${booking.id}:${booking.service_date}`,
    body: `${await crewName(day)} comes between ${rules.formatWindow(booking.window_start, booking.window_end)}.${day.prep_note ? ` ${day.prep_note}` : ''}${day.outside_only ? ' You don\'t need to be home.' : ''}`, button: 'Get ready' });
}
async function onTheWay(day, booking) {
  await household(day, booking, { type: visit('on_the_way'), title: `${await crewName(day)} is on the way`, sms: true, body: `Expected ${rules.formatInstantWindow(booking.eta_start, booking.eta_end, day.timezone)}. Tell them when the gate is ready.`, mail: false });
}
async function etaChanged(day, booking) {
  const when = booking.eta_start ? rules.formatInstantWindow(booking.eta_start, booking.eta_end, day.timezone) : rules.formatWindow(booking.window_start, booking.window_end);
  await household(day, booking, { type: visit('eta_changed'), title: 'New arrival time', sms: true, body: `${await crewName(day)} now expects ${when}.`, mail: false });
}
async function cantGetIn(day, booking, note) {
  await household(day, booking, { type: visit('cant_get_in'), title: `${await crewName(day)} can't get in`, sms: true, body: note, button: 'Answer the crew' });
}
async function extraProposed(day, booking) {
  const isScope = booking.extra?.kind === 'scope_adjustment';
  await household(day, booking, { type: visit('extra'), title: isScope ? `Price adjustment proposed: ${m(booking.extra.amount_cents)}` : `Extra work proposed: ${m(booking.extra.amount_cents)}`, sms: true,
    body: `${booking.extra.description}. Your original ${m(booking.price_cents)} agreement stands unless you approve the new total of ${m(booking.extra.total_cents)}.`, button: 'Approve or decline' });
}
async function newDates(day, booking) {
  const { proposal } = booking;
  const list = proposal.dates.map((d) => rules.formatDay(d.date));
  const title = { rain: 'Rain moved your visit', missed: 'A new time for your visit', blocked: 'Let\'s find another time' }[proposal.reason] || 'New dates for your visit';
  await household(day, booking, { type: visit('new_dates'), title, facts: [day.title, ...proposal.dates.map((d) => `${rules.formatDay(d.date, { long: true })}, ${rules.formatWindow(d.window_start, d.window_end)}`)],
    body: `${proposal.note ? `${proposal.note} ` : ''}${await crewName(day)} can come ${list.length > 1 ? `${list.slice(0, -1).join(', ')} or ${list[list.length - 1]}` : list[0]} at the same ${m(booking.price_cents)}. Answer by ${by(proposal.deadline_at, day)}, or your spot is released and you pay nothing.`, button: 'Pick a date' });
}
async function missed(day, booking) {
  await household(day, booking, { type: visit('missed'), title: booking.cant_get_in_at ? 'Your visit didn\'t happen' : 'The crew didn\'t make it today', body: `Nothing was charged. ${await crewName(day)} can offer you a new time, or you can cancel free.` });
  await crew(day, { type: visit('missed_home'), title: 'A home still needs its visit', body: `${day.title}: offer it a new time, or release it.`, booking, mail: true });
}

// ── The work, the charge and problems ──────────────────────────

async function workDone(day, booking) {
  await household(day, booking, {
    type: visit('done'),
    title: `${await crewName(day)} reported your work done`,
    sms: true,
    body: `${booking.done_note} See the photos. Scheduled charge: ${m(booking.price_cents)} on ${by(booking.charge_due_at, day)}, unless you say it looks good sooner or report a problem.`,
    button: 'Review the work',
    onGuestEmailResult: async (delivered) => {
      if (delivered) return;
      // Hold automatic 24h capture if a guest never received their completion review notice.
      await supabaseAdmin.from('CrewDayBooking').update({ completion_notice_failed: true, updated_at: new Date().toISOString() }).eq('id', booking.id);
      await team('Crew Day completion notice failed', day, { type: visit('notice_failed'),
        body: `Guest completion notice failed for ${day.title}. Automatic 24-hour capture is paused for operator follow-up.` }).catch(() => {});
    },
  });
}
/** The itemized receipt goes from the payment rail's own email (receipts/receiptEmails); this is the notice in the app. */
async function charged(day, booking) {
  if (booking.household_user_id) await household(day, booking, { type: visit('charged'), title: `Paid ${rules.formatReceipt(booking.price_cents)} to ${await crewName(day)}`, body: 'Your receipt is ready.', mail: false, push: false });
}
async function chargeFailed(day, booking) {
  await household(day, booking, { type: visit('charge_failed'), title: 'Your card didn\'t go through', body: `The work is done and ${m(booking.price_cents)} is due to ${await crewName(day)}. Use another card to pay.`, button: 'Pay with another card' });
  await crew(day, { type: visit('charge_failed_crew'), title: 'A home\'s card was declined', body: `${day.title}: we asked the household for another card.`, booking, push: false });
}
async function problemUpdate(day, booking, body) {
  await household(day, booking, { type: visit('problem_update'), title: 'Update from Pantopus support', body });
}
const ENDED_TITLES = { minimum_not_met: 'Your Crew Day isn\'t going ahead', quote_expired: 'Your price expired', price_not_ready: 'Your request closed', no_spot: 'No spot opened this time', card_not_fixed: 'Your spot was released', crew_declined: 'The crew can\'t take your home this time' };
/** A home's visit or request ended, and not by its own household. */
async function ended(day, booking, reason) {
  const body = reason === 'crew_declined' ? `${booking.cancel_reason ? `${booking.cancel_reason} ` : ''}You owe nothing.` : `${words.endedText(booking)} You owe nothing.`;
  await household(day, booking, { type: visit('cancelled'), title: ENDED_TITLES[reason] || 'Your visit was cancelled', body, button: 'See what happened' });
}
async function householdMessage(day, booking, text) {
  await household(day, booking, { type: visit('message'), title: `${await crewName(day)} wrote to you`, body: text, button: 'Read and reply', facts: [day.title] });
}

// ── The crew ───────────────────────────────────────────────────

async function crewMessage(day, booking, text) {
  await crew(day, { type: visit('question_new'), title: 'A household wrote to you', body: text.length > 140 ? `${text.slice(0, 139)}…` : text, booking, mail: true, button: 'Reply' });
}
async function quoteNeeded(day, booking) {
  await crew(day, { type: visit('price_needed'), title: 'A home needs your price', body: `${require('./bookings').detailsLabel(booking)}. Answer by ${by(booking.reply_due_at, day)}.`, booking, mail: true, button: 'Send a private quote' });
}
async function homeReserved(day, booking, committed) {
  await crew(day, { type: visit('new_booking'), title: `A home reserved for ${m(booking.price_cents)}`, body: `${day.title}: ${day.confirmed_at ? `${committed} of ${day.capacity} spots filled` : `${committed} of ${day.min_homes} homes committed`}.`, booking });
}
async function homeLeft(day, booking, wasReserved) {
  await crew(day, { type: visit('booking_cancelled'), title: wasReserved ? 'A home cancelled' : 'A home withdrew its request', body: `${day.title}.${wasReserved ? ' Every other price stays the same.' : ''}`, booking, push: wasReserved });
}
async function homeNeedsCard(day, booking) {
  await crew(day, { type: visit('home_card'), title: 'A home\'s card needs attention', body: `${day.title}: it's off the route until the household fixes it, by ${by(booking.hold_fix_by, day)}.`, booking, push: false });
}
async function homeReleasedForCard(day, booking) {
  await crew(day, { type: visit('home_released'), title: 'A spot opened', body: `${day.title}: a home's card wasn't fixed in time, so it was released.`, booking });
}
async function extraAnswered(day, booking) {
  const yes = booking.extra.status === 'approved';
  await crew(day, { type: visit('extra_answered'), title: yes ? `Extra work approved: new total ${m(booking.price_cents)}` : 'The household kept the original work', body: booking.extra.description, booking });
}
async function dateAnswered(day, booking) {
  await crew(day, { type: visit('dates_answered'), title: booking.status === 'booked' ? `A home picked ${rules.formatDay(booking.service_date)}` : 'A home can\'t make the new dates', body: day.title, booking, push: false });
}
async function gateReady(day, booking) {
  await crew(day, { type: visit('gate_ready'), title: 'A gate is ready', body: day.title, booking });
}
async function reportWork(day, booking) {
  await crew(day, { type: visit('report_work'), title: 'Report the work you started', body: `${day.title}: add photos and a summary so the household can review it.`, booking, key: `crew-day-report:${booking.id}:${rules.todayIn(day.timezone)}` });
}
async function problemReported(day, booking) {
  await crew(day, { type: visit('problem'), title: 'A household reported a problem', body: 'Pantopus support has it. Payment is paused for that home only.', booking, mail: true, button: 'See the report' });
}
async function dayConfirmedForCrew(day, homes) {
  await crew(day, { type: visit('day_confirmed'), title: `${day.title} is going ahead`, body: `${words.count(homes, 'home')} confirmed. The route stands even if someone cancels.`, mail: true, push: day.confirmed_by !== 'crew' });
}
async function dayFellThrough(day) {
  await crew(day, { type: visit('fell_through'), title: `${day.title} isn't going ahead`, body: 'The minimum wasn\'t reached. We told every home, and nobody was charged.', mail: true });
}
async function dayApproved(day) {
  await crew(day, { type: visit('approved'), title: 'Your Crew Day is open', body: 'Share the link or print the card.', mail: true, button: 'Share it' });
}
async function dayDeclined(day) {
  await crew(day, { type: visit('declined'), title: 'Pantopus asked for changes', body: day.review_note, mail: true });
}
/** Pantopus set a day up: the crew checks and approves it before anyone can open the link. */
async function dayPrepared(day) {
  const to = await getTeamMembersWithPermissions(day.business_user_id, ['profile.edit']).catch(() => null);
  await crew(day, { type: visit('prepared'), title: 'Pantopus set up a Crew Day for you', body: 'Check the date, homes, scope, price and fee. Nobody can open the link until you approve it.', mail: true, button: 'Check and approve', to: to?.length ? to : null });
}
async function dayCancelledForCrew(day) {
  await crew(day, { type: visit('day_cancelled'), title: `Pantopus called off ${day.title}`, body: `${day.cancel_reason} Nobody was charged.`, mail: true });
}
async function invite(day, userId) {
  const link = `/crew-day/${day.share_code}`;
  const title = `${await crewName(day)} is back near you`;
  const body = `${day.title}, ${rules.formatDay(day.service_date, { long: true })}. Check your price and book again if you like.`;
  const told = await notify([userId], { type: visit('invite'), title, body, link, metadata: { crew_day_id: day.id, code: day.share_code }, key: `crew-day-invite:${day.id}` });
  if (told.length) queueEmail(async () => { for (const to of await addressesOf(told)) await email(to, { subject: title, lead: body, facts: [day.title], button: 'Check my price', link, settings: true, footer: 'You got this because this crew worked at your home through Pantopus.' }); }); // eslint-disable-line no-await-in-loop
}

// ── Requests ───────────────────────────────────────────────────

const monthsText = (months) => (months || []).map((month) => (month === 'any' ? 'any time' : rules.formatMonth(month))).join(', ');
async function requestForCrew(request, { reminder = false } = {}) {
  const safeNote = rules.scrubContactInfo(request.request_note);
  await crew(request, { type: visit('request'), title: reminder ? `${request.street_label} is waiting for your answer` : `${request.street_label} asked for a Crew Day`, body: `${rules.SERVICES[request.service].label}, ${monthsText(request.request_months)}.${safeNote ? ` "${safeNote}"` : ''}`, link: links.crewList(request), mail: true, button: 'Set up a day' });
}
async function requestNamedSlow(request) {
  if (!request.created_by) return;
  const title = 'Want to open your request to other local crews?';
  const body = `The crew you asked for ${request.street_label} hasn't replied after 48 hours. You can keep waiting or open your request to top local crews in one tap.`;
  const link = '/app/crew-days';
  await notify([request.created_by], { type: visit('request_expand'), title, body, link, metadata: { request_id: request.id }, key: `crew-day-expand:${request.id}` });
}
// A business hears of a few new streets a day at most; the rest wait in its Crew Days.
const NEARBY_A_DAY = 3;
/** An open request, to one local business that does this work. Answers { delivered: boolean }. */
async function requestNearby(request, businessUserId, away, { priority = false, homes = 1 } = {}) {
  // The household is never one of the crew's people, and its id never leaves here.
  const asked = { ...request, business_user_id: businessUserId, created_by: null, assigned_user_ids: [] };
  const people = [];
  for (const id of await crewPeople(asked)) {
    // eslint-disable-next-line no-await-in-loop -- an owner
    const { count } = await supabaseAdmin.from('Notification').select('id', { count: 'exact', head: true }).eq('user_id', id).eq('type', visit('request_near'))
      .gte('created_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
    if (priority || (count || 0) < NEARBY_A_DAY) people.push(id);
  }
  if (!people.length) return { delivered: false };
  const work = rules.SERVICES[request.service];
  const safeNote = rules.scrubContactInfo(request.request_note);
  const title = homes > 1
    ? `${homes} homes on ${request.street_label} want ${work.label.toLowerCase()}`
    : (request.service === 'other' ? 'A street near you is looking for a crew' : `${work.label} wanted on ${request.street_label}`);
  await crew(asked, { type: visit('request_near'), title,
    body: `${request.street_label}, ${request.city}, ${away} from you. ${monthsText(request.request_months).replace(/^a/, 'A')}.${safeNote ? ` "${safeNote}"` : ''} Submit a quick proposal or open a day there.`,
    link: links.crewList(asked), mail: true, button: 'See the street', to: people, key: priority ? `crew-day-pool:${request.id}:${homes}:${businessUserId}` : `crew-day-request:${request.id}:${businessUserId}` });
  return { delivered: true };
}
async function proposalReceived(request, proposal, crewFacts) {
  if (!request.created_by) return;
  const name = crewFacts?.name || 'A local crew';
  const lowest = (proposal.price_options || []).filter((o) => !o.needs_look && o.price_cents).sort((a, b) => a.price_cents - b.price_cents)[0];
  const fromText = lowest ? ` starting at ${m(lowest.price_cents)}` : '';
  const title = `${name} proposed ${rules.formatDay(proposal.service_date)}`;
  const body = `${rules.SERVICES[request.service].label} on ${request.street_label}${fromText}. Pick this crew to open the Crew Day for your street — every neighbor chooses their own booking.`;
  const link = '/app/crew-days';
  const told = await notify([request.created_by], { type: visit('proposal'), title, body, link, metadata: { request_id: request.id, proposal_id: proposal.id }, key: `crew-day-proposal:${proposal.id}` });
  if (told.length) queueEmail(async () => { for (const to of await addressesOf(told)) await email(to, { subject: title, lead: body, facts: [request.title, rules.formatDay(proposal.service_date, { long: true })], button: 'Review proposal', link, settings: true, footer: 'You got this because you asked for a Crew Day on Pantopus.' }); }); // eslint-disable-line no-await-in-loop
}
async function proposalReminder(request, pendingCount) {
  if (!request.created_by) return;
  const title = `${words.count(pendingCount, 'crew proposal')} waiting for ${request.street_label}`;
  const body = 'Pick a crew to open your Crew Day before their date hold expires, or an interested neighbor on your street can open it too.';
  const link = '/app/crew-days';
  await notify([request.created_by], { type: visit('proposal_reminder'), title, body, link, metadata: { request_id: request.id }, key: `crew-day-prop-rem:${request.id}` });
}
async function proposalOutcome(request, proposal, day, chosen) {
  const asked = { ...request, business_user_id: proposal.business_user_id, created_by: null, assigned_user_ids: [] };
  if (chosen && day) {
    await crew(asked, { type: visit('proposal_chosen'), title: `${request.street_label} picked your proposal`, body: `${day.title} is now open for ${rules.formatDay(day.service_date, { long: true })}. Neighbors are reviewing their prices now.`, link: links.crewDay(day), mail: true, button: 'Open the Crew Day' });
  } else {
    await crew(asked, { type: visit('proposal_declined'), title: `${request.street_label} went with another crew`, body: `Your proposed date for ${rules.SERVICES[request.service].label} on ${request.street_label} is free again.`, link: links.crewList(asked), push: false });
  }
}
async function neighborInvited(userId, request, day) {
  if (!userId || !day) return;
  const title = `${day.title} is open`;
  const body = `You expressed interest in ${rules.SERVICES[day.service].label} near ${request.street_label}. Review your price for ${rules.formatDay(day.service_date, { long: true })} and book if it works for you.`;
  const link = `/crew-day/${day.share_code}`;
  const told = await notify([userId], { type: visit('interest_open'), title, body, link, metadata: { crew_day_id: day.id, code: day.share_code }, key: `crew-day-interest-open:${day.id}:${userId}` });
  if (told.length) queueEmail(async () => { for (const to of await addressesOf(told)) await email(to, { subject: title, lead: body, facts: [day.title], button: 'Check my price', link, settings: true, footer: 'You got this because you tapped "Count me in" on Pantopus.' }); }); // eslint-disable-line no-await-in-loop
}
async function seasonReminder(day, booking, crewFacts) {
  const service = rules.SERVICES[day.service] || rules.SERVICES.other;
  if (booking.household_user_id) {
    const title = `Time for ${service.label.toLowerCase()} again?`;
    const body = `${crewFacts?.name || 'Your crew'} served ${day.street_label} last season. Ask for another Crew Day on your street anytime.`;
    await notify([booking.household_user_id], { type: visit('season_remind'), title, body, link: '/app/crew-days', metadata: { crew_day_id: day.id, booking_id: booking.id }, key: `crew-day-season:${booking.id}` });
  }
  await crew(day, { type: visit('season_repeat'), title: `Repeat ${day.title}?`, body: `It's been a season since ${day.title}. Repeat the route in one tap and invite past customers nearby.`, link: links.crewDay(day), push: false, key: `crew-day-season-crew:${day.id}` });
}
async function urgentIncident(day, booking) {
  await team(`URGENT Crew Day incident: ${require('./problems').KINDS[booking.problem_kind] || booking.problem_kind}`, day, {
    type: visit('urgent_incident'),
    body: `Urgent incident (${booking.problem_kind}) reported on ${day.title}. Access instructions were wiped and payment/payout is paused immediately. Answer by ${by(booking.problem_due_at, day)}.`,
  });
}
async function requestWithdrawn(request, day) {
  await crew(day, { type: visit('request_withdrawn'), title: `${request.street_label} took its request back`, body: `You can still open ${day.title}, or leave it as it is.`, push: false });
}
async function requestAnswered(request, day) {
  if (!request.created_by) return;
  const title = day ? 'Your Crew Day is open' : `No crew for ${request.street_label} this time`;
  const body = day ? `${day.title}, ${rules.formatDay(day.service_date, { long: true })}. Check your price, then share the invitation if you like. You don't have to chase replies or collect money.` : request.review_note || 'The crew can\'t come this time.';
  const link = day ? `/crew-day/${day.share_code}` : '/app/crew-days';
  const told = await notify([request.created_by], { type: visit('request_answered'), title, body, link, metadata: { crew_day_id: day?.id || request.id, ...(day ? { code: day.share_code } : {}) } });
  if (told.length) queueEmail(async () => { for (const to of await addressesOf(told)) await email(to, { subject: title, lead: body, facts: [(day || request).title], button: day ? 'Open the invitation' : 'See your Crew Days', link, settings: true, footer: 'You got this because you asked for a Crew Day on Pantopus.' }); }); // eslint-disable-line no-await-in-loop
}

// ── Pantopus ───────────────────────────────────────────────────

/** The team hears in the app and by email: the city, ids and a link, never a household's name, address or words. */
async function team(subject, day, { type, body }) {
  const { data } = await supabaseAdmin.from('User').select('id').eq('role', 'admin');
  const ids = (data || []).map((u) => String(u.id));
  await notify(ids, { type, title: subject, body, link: links.admin(day), metadata: { crew_day_id: day.id }, push: false });
  queueEmail(async () => {
    const to = [...new Set([...(await adminAlerts.recipients() || []), ...await addressesOf(ids)].map((address) => address.toLowerCase()))];
    const where = [day.city, day.state].filter(Boolean).join(', ');
    for (const address of to) await email(address, { subject: `[Pantopus] ${subject}${where ? `, ${where}` : ''}`, lead: body, facts: [day.title, `Crew Day ${day.id}`], button: 'Open it', link: links.admin(day), footer: 'You got this because you run Crew Days at Pantopus.' }); // eslint-disable-line no-await-in-loop
  });
}
async function reviewNeeded(day, { businessName }) {
  await team('Crew Day to approve', day, { type: visit('review_needed'), body: `${businessName || 'A crew'} sent ${day.title}. Its documents aren't verified yet, so the link works once you approve it.` });
}
async function requestNew(request, told) {
  await team(told ? 'A street asked for a Crew Day' : 'A street needs a crew', request, { type: visit('request_new'), body: `${request.title}, ${monthsText(request.request_months)}. ${told ? `${told} local ${told === 1 ? 'crew was' : 'crews were'} told.` : 'No local crew on Pantopus does this yet, so nobody was told. It needs one found.'}` });
}
async function chargeStuck(day, booking, why) {
  await team('Crew Day charge stuck', day, { type: visit('charge_stuck'), body: `A finished home on ${day.title} couldn't be charged after three tries, and not because of its card (${String(why).slice(0, 160)}). It is tried again every six hours.` });
}
async function problemOpened(day, booking) {
  await team('Crew Day problem to answer', day, { type: visit('problem_opened'), body: `${require('./problems').KINDS[booking.problem_kind]} on ${day.title}. Payment is paused for that home. Answer by ${by(booking.problem_due_at, day)}.` });
}

module.exports = { settled, linkForGuest, requested, priceReady, waitlisted, replyLate, reserved, dayConfirmed, holdFailed, reminder, onTheWay, etaChanged, cantGetIn, extraProposed,
  newDates, missed, workDone, charged, chargeFailed, problemUpdate, ended, householdMessage, crewMessage, quoteNeeded, homeReserved, homeLeft, homeNeedsCard, homeReleasedForCard,
  extraAnswered, dateAnswered, gateReady, reportWork, problemReported, dayConfirmedForCrew, dayFellThrough, dayApproved, dayDeclined, dayPrepared, dayCancelledForCrew, invite,
  requestForCrew, requestNamedSlow, requestNearby, requestWithdrawn, requestAnswered, proposalReceived, proposalReminder, proposalOutcome, neighborInvited, seasonReminder,
  reviewNeeded, requestNew, chargeStuck, problemOpened, urgentIncident };
