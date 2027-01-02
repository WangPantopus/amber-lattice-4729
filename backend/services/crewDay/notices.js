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
const stopMail = require('./stopMail');
const adminAlerts = require('../adminAlerts');
const { getBusinessPrimaryOwnerId, getActiveMembership, getTeamMembersWithPermissions } = require('../../utils/businessPermissions');
const rules = require('./rules');
const store = require('./store');
const guests = require('./guests');
const linkEnd = require('./linkEnd');
const words = require('./words');
const cards = require('./cards');
const again = require('./again');

const m = rules.formatMoney;
const links = {
  crewDay: (day) => `/app/businesses/${day.business_user_id}/crew-days/d/${day.id}`,
  crewHome: (day, booking) => `/app/businesses/${day.business_user_id}/crew-days/d/${day.id}?home=${booking.id}`,
  crewList: (day) => `/app/businesses/${day.business_user_id}/dashboard?tab=crew-days`,
  admin: (day) => (day.id ? `/app/admin/crew-days/d/${day.id}` : '/app/admin/crew-days'),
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

const GUEST_FOOTER = 'You got this because you asked about a Crew Day on Pantopus. This link is private to you: anyone with it can see and change your visit.';
async function email(to, { subject, lead, facts = [], rows = [], button, link, footer, settings = false }) {
  const sent = await emailService.sendCrewDayEmail({ toEmail: to, subject, lead, facts, rows, button, link: rules.webUrl(link), footer,
    settingsLink: settings ? rules.webUrl('/app/profile/settings') : null });
  if (!sent?.success) logger.warn('crewDay.email_not_sent', { error: sent?.error });
  return Boolean(sent?.success);
}

/** The morning of the decision: a card that still can't. To this home alone. */
async function cardStill(day, booking) {
  const anew = require('./taxAdded').newTotalText(booking);
  if (anew) {
    await household(day, booking, { type: visit('card_problem'), title: 'Your new total still needs your yes', body: `${day.title} is decided ${by(booking.hold_fix_by, day)}. ${anew.body} Please agree before then to keep your spot.`, button: 'See the new total' });
    return;
  }
  await household(day, booking, { type: visit('card_problem'), title: 'Your card still needs attention', body: `${day.title} is decided ${by(booking.hold_fix_by, day)}. We couldn't hold ${m(rules.basePart(booking).price_cents)} on ${cards.label(booking)}. Update your card before then to keep your spot. Nothing was charged.`, button: 'Update your card' });
}

/** Tells one household. `mail` false: an account hears in the app alone (a guest always gets the email, its only way to hear). */
async function household(day, booking, { type, title, body: given, button = 'Open your visit', rows = [], mail = true, push = true, key = null, facts = null, link = guests.pagePath(booking) }) {
  const body = again.truly(booking, given, 'household', [day.title, ...(booking.proposal ? [await crewName(day).catch(() => null)] : [])]);
  const card = facts || [day.title, words.visitText(booking)];
  if (!booking.household_user_id) {
    if (!booking.contact_email) return null;
    // For whoever asks: { mailed }, a promise of whether the email was taken.
    return { mailed: queueEmail(() => email(booking.contact_email, { subject: title, lead: body, facts: card, rows, button, link,
      footer: GUEST_FOOTER })) };
  }
  const told = await notify([booking.household_user_id], { type, title, body, link, push, key, metadata: { crew_day_id: day.id, booking_id: booking.id } });
  if (mail && told.length) {
    queueEmail(async () => {
      for (const to of await addressesOf(told)) await email(to, { subject: title, lead: body, facts: card, rows, button, link, settings: true, footer: 'You got this about your Crew Day on Pantopus.' }); // eslint-disable-line no-await-in-loop
    });
  }
  return { mailed: told.length > 0 };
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

/**
 * Tells the crew. `plain`: the title for the people on the route who may not see amounts, when `title` has one.
 */
async function crew(day, { plain = null, ...notice }) {
  if (!plain) return tellCrew(day, notice);
  const people = notice.to || await crewPeople(day);
  // When the team can't be read, everyone gets the words without the amount.
  const see = new Set((await getTeamMembersWithPermissions(day.business_user_id, ['profile.edit', 'finance.view']).catch(() => [])).map(String));
  const [withMoney, without] = [people.filter((id) => see.has(id)), people.filter((id) => !see.has(id))];
  if (withMoney.length) await tellCrew(day, { ...notice, to: withMoney });
  if (without.length) await tellCrew(day, { ...notice, title: plain, to: without });
  return undefined;
}

/** Of these people the ones who open none of the day's homes, for example whoever set it up and may no longer edit it. Who can't be looked up counts as one of them. */
async function withoutHomes(day, people) {
  const inside = new Set([await getBusinessPrimaryOwnerId(day.business_user_id).catch(() => null), ...(day.assigned_user_ids || [])].filter(Boolean).map(String));
  const closed = [];
  for (const id of people.map(String)) {
    if (!inside.has(id) && !await require('./days').opensHomes(day, id).catch(() => false)) closed.push(id); // eslint-disable-line no-await-in-loop -- one person, seldom two
  }
  return closed;
}

/** What is about one home (`booking`) is told only to who may open it. The others hear that the day changed: once a day, and neither what nor which home. */
async function tellCrew(day, { type, title, body: said = null, booking = null, mail = false, push = true, button = 'Open the Crew Day', link = null, key = null, to = null }) {
  const body = again.truly(booking, said, 'crew', [day.title]);
  const all = to || await crewPeople(day);
  const closed = booking ? await withoutHomes(day, all) : [];
  if (closed.length) await notify(closed, { type: visit('changed'), title: `${day.title} changed`, body: 'Open it to see where it stands now.', link: links.crewDay(day), push: false, key: `crew-day-changed:${day.id}:${rules.todayIn(day.timezone)}`, metadata: { crew_day_id: day.id, business_id: day.business_user_id } });
  const people = closed.length ? all.filter((id) => !closed.includes(String(id))) : all;
  if (!people.length) return;
  const where = link || (booking ? links.crewHome(day, booking) : links.crewDay(day));
  const told = await notify(people, { type, title, body, link: where, push, key, metadata: { crew_day_id: day.id, business_id: day.business_user_id, ...(booking ? { booking_id: booking.id } : {}) } });
  if (mail && told.length) {
    queueEmail(async () => {
      const facts = day.service_date ? [day.title, `${rules.formatDay(day.service_date, { long: true })}, ${rules.formatWindow(day.window_start, day.window_end)}`] : [day.title];
      for (const address of await addressesOf(told)) await email(address, { subject: title, lead: body, facts, button, link: where, settings: true, footer: 'You got this about a Crew Day your business runs on Pantopus.' }); // eslint-disable-line no-await-in-loop
    });
  }
}

/**
 * That Pantopus keeps a note of who opened a home's address (./people.js): to everybody who may be given one, once each, whatever
 * app they have. `to`: only these people; else everybody on the route and whoever plans it.
 */
async function addressNote(day, to = null) {
  const planners = to ? [] : (await getTeamMembersWithPermissions(day.business_user_id, ['profile.edit']).catch(() => [])).map(String);
  await tellCrew(day, { type: visit('address_note'), to: [...new Set([...(to || await crewPeople(day)), ...planners])], key: 'crew-day-address-note', mail: true, push: false,
    title: 'Homes trust you with their address', body: require('./people').NOTE });
}

const totalRows = (booking) => [...(booking.line_items || []).map((item) => ({ label: item.label, value: rules.formatReceipt(item.price_cents) })),
  { label: booking.tax_cents ? 'Total, including tax' : 'Total', value: rules.formatReceipt(booking.price_cents), strong: true }];
const by = (iso, day) => rules.formatDeadline(iso, day.timezone);
/** "by Sat, 5:00 PM", or "right away" once that time is over. */
const before = (iso, day) => (Date.parse(iso) > Date.now() ? `by ${by(iso, day)}` : 'right away');
const visit = (type) => `crew_day_${type}`;

// ── A household, before it reserves ────────────────────────────

/** A guest's question: the email that carries its private link. */
async function linkForGuest(day, booking) {
  if (booking.household_user_id) return;
  await household(day, booking, { type: visit('question'), title: `Your question about ${day.title}`, facts: [day.title],
    body: `${await crewName(day)} has your question. We'll email you when they answer. Keep this email: its link is how you get back to the conversation.`, button: 'Open the conversation' });
}
/** The private link once more, to the address it belongs to. A visit that is in an account opens there. */
async function linkAgain(day, booking) {
  const inAccount = Boolean(booking.household_user_id);
  const next = booking.link_version + 1;
  if (!inAccount) await linkEnd.noteSent(booking, next);
  const lasts = inAccount ? null : await linkEnd.mailText(booking, day, next);
  return queueEmail(() => email(booking.contact_email, { subject: inAccount ? 'Your visit is in your account' : 'Your private link', facts: [day.title, words.visitText(booking)], link: guests.pagePath(inAccount ? booking : guests.withNext(booking)),
    lead: inAccount ? 'You asked for a new link. This visit moved into a Pantopus account, so sign in to open it.' : `${lasts || 'You asked for your link again. This is a new one.'} Once you open it, the link in your earlier emails no longer works.`, button: inAccount ? 'Sign in to open it' : 'Open your visit',
    footer: inAccount ? 'You got this because somebody asked for a link with this email address. If that wasn\'t you, you can ignore it.' : `${GUEST_FOOTER} If you didn't ask for it, you can ignore this email, and nothing changes.` }));
}
/** Pantopus support turned a guest's links off: the new one, to the address on the visit. Nobody asked for it. Answers whether it went out. */
async function linkRenewed(day, booking) {
  await linkEnd.noteSent(booking, booking.link_version).catch((err) => logger.warn('crewDay.link_sent_unsaved', { error: err.message }));
  return await queueEmail(() => email(booking.contact_email, { subject: 'Your new private link', facts: [day.title, words.visitText(booking)], link: guests.pagePath(booking), button: 'Open your visit',
    lead: 'Pantopus support turned off the earlier links to your visit to keep it safe. The link in your earlier emails doesn\'t work any more. Use this one from now on. Your visit itself stays as it is.', footer: GUEST_FOOTER })) === true;
}
/** A code to an address that isn't used yet. Answers whether it went out. */
async function emailCode(day, to, code, minutes) {
  const sent = await emailService.sendEmail({ to, subject: `${code} is your Pantopus code`, ...codeLetter(day, code, minutes) });
  if (!sent?.success) logger.warn('crewDay.email_not_sent', { error: sent?.error });
  return Boolean(sent?.success);
}
function codeLetter(day, code, minutes) {
  const lines = [`Your code to get updates about ${day.title} here is ${code}.`, `Type it on the page you came from within ${minutes} minutes.`, 'If you didn\'t ask for it, you can ignore this email. Nothing changes until the code is typed.'];
  return { text: lines.join('\n\n'), html: `<!doctype html><html><body style="margin:0;padding:24px;font-family:-apple-system,'Segoe UI',Roboto,sans-serif;">${lines.map((line) => `<p style="font-size:15px;color:#374151;margin:0 0 14px;">${line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`).join('')}</body></html>` };
}
/** Both addresses hear of the change. The old one reads no link and not where the updates go now. */
async function emailChanged(day, booking, old) {
  await household(day, booking, { type: visit('email_changed'), title: 'Updates now come here', body: 'This is your new private link. The one in your earlier emails no longer works.' });
  queueEmail(() => email(old, { subject: 'Your visit\'s updates go to another address now', facts: [day.title], lead: 'Somebody with your private link changed where updates go, and proved the new address with a code. Your earlier link no longer works. If that wasn\'t you, write to us.',
    button: 'Write to Pantopus', link: '/contact', footer: 'You got this because this address was used for a Crew Day on Pantopus.' }));
}
async function requested(day, booking, { spotOpened = false } = {}) {
  await household(day, booking, { type: visit('requested'), title: spotOpened ? `A spot opened on ${day.title}` : `Price requested for ${day.title}`, push: spotOpened,
    body: `${spotOpened ? 'We asked the crew for your price. ' : ''}${await crewName(day)} will answer by ${by(booking.reply_due_at, day)}. You haven't reserved a spot or added a card.`, button: 'See your request' });
}
async function priceReady(day, booking, { spotOpened = false, own = false } = {}) {
  const paid = require('./pilot').within(await require('./paidRoutes').view('household'), 'household', day, booking);
  // A listed price shown on the screen that asked for it needs no push of its own.
  await household(day, booking, { type: visit('price_offered'), title: spotOpened ? `A spot opened: your price is ${m(booking.price_cents)}` : `Your price is ${m(booking.price_cents)}`, push: spotOpened || own, mail: spotOpened || own,
    body: `${booking.quote_scope ? `${again.theirs(booking.quote_scope)} ` : ''}${paid.open ? `Reserve by ${by(booking.quote_expires_at, day)} to take your spot. No payment today.` : paid.text}`, rows: totalRows(booking), button: paid.open ? 'Review and reserve' : 'See your price' });
}
async function waitlisted(day, booking) {
  await household(day, booking, { type: visit('waitlisted'), title: `You're on the waitlist for ${day.title}`, push: false,
    body: 'Every spot is taken right now. If one opens, we\'ll email you your price. No card needed.', button: 'See your place' });
}
/** The crew's time changed outside Pantopus, and the spot this home was offered doesn't fit any more (./calendars.js). */
async function backInLine(day, booking) {
  await household(day, booking, { type: visit('waitlisted'), title: `Back on the waitlist for ${day.title}`,
    body: 'The crew\'s time changed. The spot we offered you isn\'t open right now. You are still in line, and nothing was charged. If a spot opens again, we\'ll email you your price.', button: 'See your place' });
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
      : `${await crewName(day)} is coming ${words.visitText(booking)}.${day.prep_note ? ` ${again.theirs(day.prep_note)}` : ''} Cancel free any time before the work starts.`,
    rows: totalRows(booking), button: 'Manage your visit' });
}
async function dayConfirmed(day, booking) {
  // Its bank was still silent about its change of cards when the day was decided: it wasn't counted, and hears what became of its place.
  if (again.bankTook(booking)) {
    await household(day, booking, { type: visit('confirmed'), title: `${day.title} goes ahead`, body: `${await crewName(day)} confirmed the day. ${again.tookText(booking)}`, button: 'See your visit' });
    return;
  }
  if (rules.waitsForBank(booking)) {
    await household(day, booking, { type: visit('confirmed'), title: `${day.title} goes ahead`, body: `${await crewName(day)} confirmed the day. Your bank hasn't answered about your change of cards yet, so we can't say that your visit is held. Your spot waits for your bank until ${by(rules.bankUntil(booking, day), day)}, and we go on asking.${rules.unknownCard(booking) ? ' Please don\'t try again yet.' : ' Nothing was charged.'}`, button: 'See your visit' });
    return;
  }
  // Its hold is lost, and its bank hasn't answered: it wasn't counted. No time runs out for it, and it is asked to confirm its card once the bank has (./money.js, letGoForSure).
  const late = day.confirmed_by === 'minimum';
  if (rules.holdLost(booking)) {
    await household(day, booking, { type: visit('confirmed'), title: `${day.title} goes ahead`, body: `${await crewName(day)} confirmed the day. ${late ? 'We couldn\'t confirm your card in time' : 'We couldn\'t confirm your card yet'}, so your visit isn't confirmed. Your bank may still show a hold, but it will never be charged. Once your bank has answered, we'll ask you to confirm your card again.`, button: 'See your visit' });
    return;
  }
  // Its bank has said that the lost hold is gone, and it hasn't confirmed its card again.
  if (late && rules.cardRefused(booking) && booking.hold_failure === again.LOST) {
    await household(day, booking, { type: visit('confirmed'), title: `${day.title} goes ahead`, body: `${await crewName(day)} confirmed the day. We couldn't confirm your card in time, and nothing was charged. You can still join: confirm your card${booking.hold_fix_by ? ` by ${by(booking.hold_fix_by, day)}` : ''}.`, button: 'See your visit' });
    return;
  }
  if (require('./taxAdded').hasNoTotal(booking)) {
    await household(day, booking, { type: visit('confirmed'), title: `${day.title} goes ahead`, body: `${await crewName(day)} confirmed the day. ${require('./taxAdded').NO_TOTAL.body}`, button: 'See your visit' });
    return;
  }
  const anew = require('./taxAdded').newTotalText(booking);
  if (anew) {
    await household(day, booking, { type: visit('confirmed'), title: `${day.title} goes ahead`, body: `${await crewName(day)} confirmed the day. ${anew.title}. ${anew.body} Please agree ${before(booking.hold_fix_by, day)} to keep your spot.`, button: 'See the new total' });
    return;
  }
  // It goes ahead, but not yet for a home whose card was refused.
  if (rules.cardRefused(booking)) {
    await household(day, booking, { type: visit('confirmed'), title: `${day.title} goes ahead`, body: `${await crewName(day)} confirmed the day, but the hold of ${m(rules.basePart(booking).price_cents)} on ${cards.label(booking)} isn't in place yet. Update or confirm your card${booking.hold_fix_by ? ` by ${by(booking.hold_fix_by, day)}` : ''} to keep your spot. Nothing was charged.`, button: 'See your visit' });
    return;
  }
  await household(day, booking, { type: visit('confirmed'), title: `It's happening: ${day.title}`, body: `${await crewName(day)} confirmed the day at your ${m(booking.price_cents)} price. It stays the same if anyone else cancels.`, button: 'See your visit' });
}
async function holdFailed(day, booking) {
  const { NO_TOTAL, hasNoTotal } = require('./taxAdded');
  if (hasNoTotal(booking)) {
    await household(day, booking, { type: visit('card_problem'), title: NO_TOTAL.title, body: NO_TOTAL.body, button: 'See your visit' });
    return;
  }
  const anew = require('./taxAdded').newTotalText(booking);
  if (anew) {
    await household(day, booking, { type: visit('card_problem'), title: anew.title, button: 'See the new total', body: `${anew.body} Please agree ${before(booking.hold_fix_by, day)} to keep your spot, or cancel free.` });
    return;
  }
  if (booking.hold_failure === again.CONFIRM) {
    await household(day, booking, { type: visit('card_problem'), title: 'Please confirm your new card', button: 'Confirm your card',
      body: `The earlier hold is gone, and nothing was charged. Confirm ${before(booking.hold_fix_by, day)} that we hold ${m(rules.basePart(booking).price_cents)} on ${cards.label(booking)} to keep your spot.` });
    return;
  }
  if (booking.hold_failure === again.LOST) {
    await household(day, booking, { type: visit('card_problem'), title: 'Please confirm your card again', button: 'Confirm your card',
      body: `We couldn't keep the hold of ${m(rules.basePart(booking).price_cents)} on ${cards.label(booking)}. Nothing was charged. Please confirm your card again by ${by(booking.hold_fix_by, day)} to keep your spot.` });
    return;
  }
  await household(day, booking, { type: visit('card_problem'), title: 'Your card needs attention', body: `We couldn't hold ${m(rules.basePart(booking).price_cents)} on ${cards.label(booking)}. Update your card ${before(booking.hold_fix_by, day)} to keep your spot. Nothing was charged.`, button: 'Update your card' });
}
async function reminder(day, booking) {
  const when = booking.service_date === rules.todayIn(day.timezone) ? 'today' : 'tomorrow';
  await household(day, booking, { type: visit('reminder'), title: `${rules.SERVICES[day.service].day} is ${when}`, key: `crew-day-reminder:${booking.id}:${booking.service_date}`,
    body: `${await crewName(day)} comes between ${rules.formatWindow(booking.window_start, booking.window_end)}.${day.prep_note ? ` ${again.theirs(day.prep_note)}` : ''}${day.outside_only ? ' You don\'t need to be home.' : ''}`, button: 'Get ready' });
}
async function onTheWay(day, booking) {
  await household(day, booking, { type: visit('on_the_way'), title: `${await crewName(day)} is on the way`, body: `Expected ${rules.formatInstantWindow(booking.eta_start, booking.eta_end, day.timezone)}. Tell them when the gate is ready.`, mail: false });
}
/** The crew is late and still comes within the hours this home agreed to. */
async function runningLate(day, booking, minutes) {
  await household(day, booking, { type: visit('eta_changed'), title: 'Your crew is running late', mail: false, body: `${await crewName(day)} is about ${minutes} minutes behind and still comes within ${rules.formatWindow(booking.window_start, booking.window_end)}.` });
}
/** It would be later than this home agreed to: it is asked (./late.js). */
async function lateAsked(day, booking) {
  const { offer, due_at: due } = booking.proposal.late_ask;
  const [later, agreed] = [rules.formatWindow(offer.window_start, offer.window_end), rules.formatWindow(booking.window_start, booking.window_end)];
  await household(day, booking, { type: visit('late_asked'), title: `Can your crew come ${later} today?`, button: 'Answer',
    body: `${await crewName(day)} ${offer.early ? 'could come earlier' : 'is running late'}. Nothing changes unless you say yes by ${rules.formatTime(due, day.timezone)}: without an answer your visit stays ${agreed}, as you agreed.` });
}
/** It can't come any more in the hours this home agreed to. */
async function lateCannot(day, booking) {
  const page = guests.pagePath(booking);
  await household(day, booking, { type: visit('late_cannot'), title: 'Your crew may not make it today', button: 'See your visit', link: `${page}${page.includes('?') ? '&' : '?'}step=leave`,
    body: `${await crewName(day)} is running late and can't come ${rules.formatWindow(booking.window_start, booking.window_end)} any more. They'll offer you another day, and your visit moves only if you say yes. You can also end it free on its page. Nothing is charged for a visit that wasn't made.` });
}
/** What a late crew has to know, to the person who said it. */
async function lateForCrew(day, userId, text) {
  await tellCrew(day, { type: visit('late_said'), to: [String(userId)], title: 'What the homes heard', body: text });
}
/** `yes`: true, false, or null when nobody answered. */
async function lateAnswered(day, booking, yes) {
  const { offer, from } = booking.proposal.late_ask;
  const [later, agreed] = [rules.formatWindow(offer.window_start, offer.window_end), rules.formatWindow(from.window_start, from.window_end)];
  await crew(day, { type: visit('late_answered'), booking, to: rules.offRoute(booking) ? await planners(day) : null, title: yes ? `A home says yes: ${later}` : 'A home keeps its hours', body: yes ? `${day.title}: come ${later} today.` : `${day.title}: ${yes === null ? 'no answer, so ' : ''}its visit stays ${agreed}. If you can't make it, offer another day.` });
  if (yes === null) await household(day, booking, { type: visit('late_answered'), title: 'Your visit stays as you agreed', body: `You didn't answer about coming ${offer.early ? 'earlier' : 'later'}, so it stays ${agreed}.`, mail: false });
}
async function etaChanged(day, booking) {
  const when = booking.eta_start ? rules.formatInstantWindow(booking.eta_start, booking.eta_end, day.timezone) : rules.formatWindow(booking.window_start, booking.window_end);
  await household(day, booking, { type: visit('eta_changed'), title: 'New arrival time', body: `${await crewName(day)} now expects ${when}.`, mail: false });
}
async function cantGetIn(day, booking, note) {
  await household(day, booking, { type: visit('cant_get_in'), title: `${await crewName(day)} can't get in`, body: again.theirs(note), button: 'Answer the crew' });
}
async function crewHere(day, booking) {
  await household(day, booking, { type: visit('here'), title: `${await crewName(day)} is outside`, body: 'They\'re at your home. If a gate is locked, open it or tell them how to get in.', mail: false });
}
async function skipped(day, booking) {
  await household(day, booking, { type: visit('skipped'), title: `${await crewName(day)} will try again today`, body: 'They went on to the next home for now. Tell them when the gate is ready, and they send a new arrival time. Nothing is charged.', button: 'Gate is ready' });
}
async function extraProposed(day, booking) {
  await household(day, booking, { type: visit('extra'), title: `Extra work proposed: ${m(booking.extra.amount_cents)}`, body: `${again.theirs(rules.inLine(booking.extra.description))}${booking.extra.minutes ? `, about ${booking.extra.minutes} more minutes` : ''}. Answer by ${rules.formatTime(booking.extra.expires_at, day.timezone)}. Your original ${m(booking.price_cents)} agreement stands unless you approve the new total of ${m(booking.extra.total_cents)}.`, button: 'Approve or decline' });
}
/**
 * The one reminder about extra work. `leaving` is asked in the moment it goes: false when the proposal is no longer open.
 * Answers what became of it: 'arrived', 'closed' or 'failed'. An account's notice carries a key, so a second try never tells
 * it twice; its email only goes with the first.
 */
async function extraReminder(day, booking, leaving, stillOpen) {
  const title = 'The crew is waiting for your answer';
  const body = `${rules.inLine(booking.extra.description)}, ${m(booking.extra.amount_cents)} more. Answer by ${rules.formatTime(booking.extra.expires_at, day.timezone)}. Without an answer nothing is added.`;
  const link = guests.pagePath(booking);
  const letter = { subject: title, lead: body, facts: [day.title, words.visitText(booking)], button: 'Approve or decline', link };
  if (!booking.household_user_id) {
    if (!booking.contact_email) return 'closed';
    return await queueEmail(async () => {
      if (!await leaving()) return 'closed';
      return await email(booking.contact_email, { ...letter, footer: GUEST_FOOTER }) ? 'arrived' : 'failed';
    }) || 'failed';
  }
  if (!await leaving()) return 'closed';
  try {
    const made = await notificationService.createNotification({ userId: booking.household_user_id, type: visit('extra'), title, body, icon: '🧰', link, context: 'personal', orThrow: true,
      metadata: { crew_day_id: day.id, booking_id: booking.id }, idempotencyKey: `crew-day-extra-reminder:${booking.extra.id}:${booking.household_user_id}` });
    if (made) {
      queueEmail(async () => {
        const [to] = await addressesOf([booking.household_user_id]);
        if (to && await stillOpen()) await email(to, { ...letter, settings: true, footer: 'You got this about your Crew Day on Pantopus.' });
      });
    }
    return 'arrived';
  } catch (err) {
    logger.warn('crewDay.reminder_not_sent', { bookingId: booking.id, error: err.message });
    return 'failed';
  }
}
/** A proposal ended without the household's answer: taken back, out of time, or no longer fitting the route. */
async function extraEnded(day, booking) {
  const { status, description, why } = booking.extra;
  await household(day, booking, { type: visit('extra'), title: 'Nothing was added', body: `${again.theirs(rules.inLine(description))}: ${status === 'withdrawn' ? 'the crew took it back' : why === 'no_time' ? 'there wasn\'t enough time left' : 'the time to answer passed'}. Your original ${m(booking.price_cents)} agreement stands.`, mail: false, push: false });
  if (status === 'expired') await crew(day, { type: visit('extra_answered'), title: 'No answer: go on with the original work', body: again.theirs(description), booking });
}
/** A worker found something: whoever may set a price hears, never the household. */
async function extraNoted(day, booking, byUserId) {
  const to = (await getTeamMembersWithPermissions(day.business_user_id, ['profile.edit']).catch(() => [])).map(String).filter((id) => id !== String(byUserId));
  if (to.length) await crew(day, { type: visit('extra_note'), title: 'Your crew found extra work', body: again.theirs(booking.extra.note.description), booking, to, button: 'Set a price' });
}
async function newDates(day, booking) {
  const { proposal } = booking;
  const off = `Your visit on ${rules.formatDay(booking.service_date, { long: true })} can't take place`;
  const took = again.bankTook(booking) ? `${again.tookText(booking)} ` : '';
  if (!proposal.dates.length) {
    await household(day, booking, { type: visit('new_dates'), title: off, body: `${took || 'Nobody pays anything. '}${await crewName(day)} can offer you another day at the same ${m(booking.price_cents)}, or you can end it free. Without a new day by ${by(proposal.deadline_at, day)} your spot is released${took ? '' : ', and you pay nothing'}.` });
    return;
  }
  const list = proposal.dates.map((d) => rules.formatDay(d.date));
  const title = { rain: 'Rain moved your visit', missed: 'A new time for your visit', blocked: 'Let\'s find another time', unsure: off }[proposal.reason] || 'New dates for your visit';
  await household(day, booking, { type: visit('new_dates'), title, facts: [day.title, ...proposal.dates.map((d) => `${rules.formatDay(d.date, { long: true })}, ${rules.formatWindow(d.window_start, d.window_end)}`)],
    body: `${proposal.note ? `${again.theirs(proposal.note)} ` : ''}${took}${await crewName(day)} can come ${list.length > 1 ? `${list.slice(0, -1).join(', ')} or ${list[list.length - 1]}` : list[0]} at the same ${m(booking.price_cents)}. Answer by ${by(proposal.deadline_at, day)}, or your spot is released${took ? '' : ' and you pay nothing'}.`, button: 'Pick a date' });
}
async function missed(day, booking) {
  await household(day, booking, { type: visit('missed'), title: booking.cant_get_in_at ? 'Your visit didn\'t happen' : 'The crew didn\'t make it today', body: `${again.nothing(booking)} ${await crewName(day)} can offer you a new time, or you can cancel free.` });
  await crew(day, { type: visit('missed_home'), title: 'A home still needs its visit', body: `${day.title}: offer it a new time, or release it.`, booking, mail: true });
}

// ── The work, the charge and problems ──────────────────────────

/**
 * The work is done. `due`: when the card is charged if nobody says anything, where its hold stands until then. Answers whether the household was reached: the
 * notice saved for an account (once, however often it is tried), or the email taken for a guest.
 */
async function workDone(day, booking, due) {
  const title = `${await crewName(day)} reported your work done`;
  const body = again.truly(booking, `${again.theirs(booking.done_note)} See the photos. ${booking.problem_status === 'open' ? 'Nothing is charged until your report is settled.' : again.asksBank(booking) ? again.household(booking, await crewName(day)).body : again.chargesItself({ ...booking, charge_due_at: due }) ? `We'll charge ${m(booking.price_cents)} ${by(due, day)}, unless you say it looks good sooner or report a problem.` : again.LOOK}`, 'household', [day.title, await crewName(day)]);
  const link = guests.pagePath(booking);
  const letter = { subject: title, lead: body, facts: [day.title, words.visitText(booking)], button: 'Review the work', link };
  if (!booking.household_user_id) return Boolean(booking.contact_email) && await queueEmail(() => email(booking.contact_email, { ...letter, footer: GUEST_FOOTER })) === true;
  try {
    const made = await notificationService.createNotification({ userId: booking.household_user_id, type: visit('done'), title, body, icon: '🧰', link, context: 'personal', orThrow: true,
      metadata: { crew_day_id: day.id, booking_id: booking.id }, idempotencyKey: `crew-day-done:${booking.id}:${booking.done_at}` });
    if (made) queueEmail(async () => { for (const to of await addressesOf([booking.household_user_id])) await email(to, { ...letter, settings: true, footer: 'You got this about your Crew Day on Pantopus.' }); }); // eslint-disable-line no-await-in-loop
    return true;
  } catch (err) {
    logger.warn('crewDay.done_not_told', { bookingId: booking.id, error: err.message });
    return false;
  }
}
/** The household couldn't be told twice: a person reaches it another way. Nothing is charged meanwhile. */
async function reviewStuck(day, booking) {
  await team('A household can\'t be told its work is done', day, { type: visit('problem_opened'), body: again.truly(booking, `${day.title}. We tried twice. Its 24 hours to look haven't started, and nothing is charged until it was told or opens its visit.`, 'crew', [day.title]) });
}
/** Reported after midnight with no start: its household looks, a person at Pantopus does too, and nothing is charged by itself. */
async function workLate(day, booking) {
  const name = await crewName(day);
  const told = await household(day, booking, { type: visit('done'), title: `${name} sent your work report late`, body: `${again.theirs(booking.done_note)} It came after midnight, so Pantopus is checking it. Nothing is charged unless you say it looks good, or we've checked it with you. If something's wrong, or nobody came, tell us.`, button: 'Review the work' });
  await team('Crew Day report that came late', day, { type: visit('problem_opened'), body: `${day.title}. No start time, and the report came after midnight. Payment waits for that home. Answer by ${by(booking.problem_due_at, day)}.` }).catch((err) => logger.warn('crewDay.late_team_not_told', { bookingId: booking.id, error: err.message }));
  return told;
}
/** The visit's hours are over and nobody tapped Start: maybe the work is done and only the report is missing. Once. */
async function reportDue(day, booking) {
  await crew(day, { type: visit('report_work'), title: 'Did you finish this home?', body: `${day.title}: send your photos and a summary by midnight, or tell the household what happened.`, booking, key: `crew-day-report-due:${booking.id}:${booking.service_date}` });
}
/** The itemized receipt goes from the payment rail's own email (receipts/receiptEmails); this is the notice in the app. */
async function charged(day, booking) {
  if (booking.household_user_id && booking.status === 'paid') await household(day, booking, { type: visit('charged'), title: `Paid ${rules.formatReceipt(booking.price_cents - (booking.refunded_cents || 0))} to ${await crewName(day)}`, body: [booking.refunded_cents ? await require('./cards').chargedText(booking) : await require('./cards').partsText(booking), 'Your receipt is ready.'].filter(Boolean).join(' '), mail: false, push: false });
}
/** All of a crew's new payments wait, or go on again (./payouts.js). To the people who see its money, without the reason Pantopus wrote down. */
async function payoutHold(day, { on, next_review: next, at }) {
  const to = (await getTeamMembersWithPermissions(day.business_user_id, ['profile.edit', 'finance.view'])).map(String);
  await tellCrew(day, { type: visit('payout_hold'), to, mail: true, link: links.crewDay(day), button: 'See your Crew Day', key: `crew-day-payout-hold:${day.business_user_id}:${at}`,
    title: on ? 'New Crew Day payments wait for now' : 'Your Crew Day payments go on',
    body: on ? `Pantopus is looking at your Crew Days. What homes pay from now on waits, and we look again on ${rules.formatDay(next)}. What they paid before goes out as planned, unless a case is open. Questions? Write to us.`
      : 'We\'re done looking. What waited goes out next, or once its usual wait is over.' });
}
/**
 * A payee's own bank refused a payout (../../stripe/stripeWebhooks.js, handlePayout), whatever it was paid for: once for each, to the person, or at a business only to who may see its money
 * (`finance.view`). A payout can hold money from any of its work, so this names no Crew Day, no sum and no balance: it is read on lock screens and in mailboxes. The rest is on the page behind it.
 * Throws where it can't be stored: then the bank's message is answered with an error and comes again.
 */
async function payoutRefused(payeeId, payoutId) {
  const isBusiness = await require('../businessMoney/shared').isBusinessAccount(payeeId);
  if (isBusiness === null) throw store.unavailable('payout_refused_payee', new Error('the payee could not be read'));
  const people = isBusiness ? [...new Set((await getTeamMembersWithPermissions(payeeId, ['finance.view'])).map(String))] : [String(payeeId)];
  if (!people.length) throw store.unavailable('payout_refused_people', new Error('nobody who may see its money could be read'));
  const title = 'Your bank didn\'t accept a payout';
  const body = 'Open Pantopus to see what to do.';
  const link = isBusiness ? `/app/businesses/${payeeId}/dashboard?tab=payments` : '/app/settings/payments';
  const about = isBusiness ? { business_id: payeeId } : {};
  // The plain email: the one for Crew Days has their name over it.
  const html = `<p>${title}. ${body}</p><p><a href="${rules.webUrl(link)}">Open Pantopus</a></p>`;
  const text = `${title}. ${body} ${rules.webUrl(link)}`;
  /* eslint-disable no-await-in-loop -- a few people */
  for (const userId of people) {
    const key = `payout-failed:${payoutId}:${userId}`;
    await notificationService.createNotification({ userId, type: 'payout_failed', title, body, icon: '❌', link, metadata: { ...about, letter: 'due' }, context: 'personal', idempotencyKey: key, orThrow: true });
    // The notice itself keeps whether its letter went, and one message alone can take it: so a message that comes again sends the letters still due, and none twice.
    const taken = await supabaseAdmin.from('Notification').update({ metadata: { ...about, letter: 'sent' } }).eq('user_id', userId).eq('idempotency_key', key).eq('metadata->>letter', 'due').select('id');
    if (taken.error) throw store.unavailable('payout_refused_letter', taken.error);
    if (taken.data.length) queueEmail(async () => { for (const to of await addressesOf([userId])) await emailService.sendEmail({ to, subject: title, html, text }); });
  }
  /* eslint-enable no-await-in-loop */
}
/** Nothing was charged: the household approves the payment anew, and the crew reads that it waits. */
async function paymentWaits(day, booking, gone) {
  const { title, body } = again.household(booking, await crewName(day), gone);
  await household(day, booking, { type: visit('charge_failed'), title, body, button: 'Review and pay' });
  await crew(day, { type: visit('charge_failed_crew'), title: again.CREW.title, body: `${day.title}: ${again.CREW.body.replace(/^W/, 'w')}`, booking, push: false });
}
/** The day after, once. */
async function paymentStillWaits(day, booking) {
  await household(day, booking, { type: visit('charge_failed'), title: 'Your payment still waits', body: `Your payment for ${day.title} still waits: ${m(rules.dueCents(booking))}.`, button: 'Review and pay' });
}
async function paymentUnanswered(day, booking) {
  await team('A Crew Day payment isn\'t answered', day, { type: visit('charge_stuck'), body: `Hold ended, not paid for 24 hours. ${rules.formatReceipt(rules.dueCents(booking))} is due for a home on ${day.title}.` });
}
/** An open case whose hold ends within a day: after that the household has to approve its payment anew. */
async function holdEnding(day, booking, endsAt) {
  await team('A Crew Day hold ends soon', day, { type: visit('problem_opened'), body: `The hold of ${rules.formatReceipt(booking.price_cents)} for an open case on ${day.title} ends ${by(endsAt, day)}. Answer before then, or the household has to approve the payment again.` });
}
async function chargeFailed(day, booking, gone = false) {
  const { title, body } = again.household(booking, await crewName(day), gone);
  await household(day, booking, { type: visit('charge_failed'), title, body, button: again.bankAsks(booking) ? 'Review and pay' : 'Pay with another card' });
  // The crew reads that the payment waits, never why.
  await crew(day, { type: visit('charge_failed_crew'), title: again.CREW.title, body: `${day.title}: ${again.CREW.body.replace(/^W/, 'w')}`, booking, push: false });
}
async function refundStuck(day, booking, line) {
  await team('A Crew Day refund keeps failing', day, { type: visit('problem_opened'), body: `${line} Look at the payment, and tell the household when it will be there.` });
}
/** Money that its bank took too early is back, and the bank says so: once for each payment, with the sum that went back (./money.js, finishLost). */
async function gaveBack(booking, { invoice_id: id, taken_cents: cents }) {
  await household(await store.getDay(booking.crew_day_id), booking, { type: visit('problem_update'), title: 'Your money is on its way back', body: `We gave back the ${rules.formatReceipt(cents)} for this visit. Your bank can take a few days to show it.`, key: `crew-day-gave-back:${id}` });
}
async function problemUpdate(day, booking, body) {
  await household(day, booking, { type: visit('problem_update'), title: 'Update from Pantopus support', body });
}
const ENDED_TITLES = { minimum_not_met: 'Your Crew Day isn\'t going ahead', quote_expired: 'Your price expired', price_not_ready: 'Your request closed', total_not_known: 'Your request closed', no_room: 'Your visit was canceled', no_spot: 'No spot opened this time', card_not_fixed: 'Your spot was released', crew_declined: 'The crew can\'t take your home this time' };
/** A home's visit or request ended, and not by its own household. */
async function ended(day, booking, reason) {
  const body = reason === 'crew_declined' ? `${booking.cancel_reason ? `${again.theirs(booking.cancel_reason)} ` : ''}${again.owes(booking)}` : `${words.endedText(booking, again.theirs)} ${again.owes(booking)}`;
  await household(day, booking, { type: visit('cancelled'), title: ENDED_TITLES[reason] || 'Your visit was cancelled', body, button: 'See what happened' });
}
async function householdMessage(day, booking, text) {
  await household(day, booking, { type: visit('message'), title: `${await crewName(day)} wrote to you`, body: again.theirs(text), button: 'Read and reply', facts: [day.title] });
}

// ── A report, being put right ──────────────────────────────────

async function caseAnswered(day, booking, title, body) {
  await household(day, booking, { type: visit('problem_update'), title, body, button: 'See your report' });
}
async function caseForCrew(day, booking, title, body, plain = null) {
  await crew(day, { type: visit('problem'), title, plain, body, booking, mail: true, button: 'See the report' });
}
async function caseNeedsSupport(day, booking, subject) {
  await team(subject, day, { type: visit('problem_opened'), body: `${day.title}. Payment waits for that home alone. Answer by ${by(booking.problem_due_at, day)}.` });
}

// ── The crew ───────────────────────────────────────────────────

async function crewMessage(day, booking, text) {
  await crew(day, { type: visit('question_new'), title: 'A household wrote to you', body: again.theirs(text.length > 140 ? `${text.slice(0, 139)}…` : text), booking, mail: true, button: 'Reply' });
}
/** The crew asks for a photo or the address while it works out a price. */
async function asked(day, booking, { kind, note }) {
  const name = await crewName(day);
  await household(day, booking, { type: visit('asked'), title: kind === 'photo' ? `${name} asks for one more photo` : `${name} asks to see your address`,
    body: `${note ? `${again.theirs(note)} ` : ''}${kind === 'photo' ? 'It helps with your price. You can also say no: they can quote without it.' : 'Only they see it, and only while they work out your price. You can also say no.'}`, button: 'Answer them' });
}
async function askAnswered(day, booking, { kind, yes }) {
  await crew(day, { type: visit('ask_answered'), title: kind === 'photo' ? (yes ? 'A home sent the photo' : 'No more photos from a home') : (yes ? 'A home shared its address' : 'A home keeps its address closed'),
    body: `${require('./bookings').detailsLabel(booking)}. ${yes ? '' : 'They ask you to quote without it. '}Answer by ${by(booking.reply_due_at, day)}.`, booking, button: 'Open the home' });
}
async function quoteNeeded(day, booking) {
  await crew(day, { type: visit('price_needed'), title: 'A home needs your price', body: `${require('./bookings').detailsLabel(booking)}. Answer by ${by(booking.reply_due_at, day)}.`, booking, mail: true, button: 'Send a private quote' });
}
async function homeReserved(day, booking, committed) {
  await crew(day, { type: visit('new_booking'), title: `A home reserved for ${m(booking.price_cents)}`, plain: 'A home reserved', body: `${day.title}: ${day.confirmed_at ? `${committed} of ${day.capacity} spots filled` : `${committed} of ${day.min_homes} homes committed`}.`, booking });
}
/** A home that joined at the truck, once its money is held. The page has its address; a notice never does. */
async function homeJoined(day, booking) {
  await crew(day, { type: 'crew_day_new_booking', title: `A home joined your route: ${m(booking.price_cents)} held`, plain: 'A home joined your route', body: `${day.title}. Its card is held. It's your last stop, with its address.`, booking, key: `crew-day-joined:${booking.id}` });
}
async function walkUpJoined(day, booking, title) {
  const { arrives_text: arrives } = booking.proposal.walk_up;
  await household(day, booking, { type: 'crew_day_booked', title: `${title}: ${m(booking.price_cents)} is held`, push: false, body: `${await crewName(day)} arrives ${arrives.replace('About', 'about')}. ${m(booking.price_cents)} is held, not charged. Cancel free any time before the work starts.`, rows: totalRows(booking), button: 'Open my visit', key: `crew-day-walk-up:${booking.id}` });
}
async function walkUpOver(day, booking) {
  await household(day, booking, { type: 'crew_day_ended', title: 'There\'s no visit today', push: false, body: 'Your card wasn\'t held in time, so you\'re not on the crew\'s route. Nothing was charged, and any hold is let go.', button: 'See the details' });
}
async function homeLeft(day, booking, wasReserved) {
  await crew(day, { type: visit('booking_cancelled'), title: wasReserved ? 'A home cancelled' : 'A home withdrew its request', body: `${day.title}.${wasReserved ? ' Every other price stays the same.' : ''}`, booking, push: wasReserved });
}
/** Of the people a day is told to, those who plan it. Nobody when the team can't be read: then it stands on the day's page alone. */
async function planners(day) {
  const may = new Set((await getTeamMembersWithPermissions(day.business_user_id, ['profile.edit']).catch(() => [])).map(String));
  const owner = String(await getBusinessPrimaryOwnerId(day.business_user_id).catch(() => null));
  return (await crewPeople(day)).filter((id) => may.has(id) || id === owner);
}
/** A home isn't on the route yet: what to do meanwhile, and never why (./sure.js). The people who only work the route hear nothing. */
async function homeNeedsCard(day, booking) {
  // Where work began, or stopped, its page says so, and nobody is told anything else.
  if (!booking || !rules.offRoute(booking)) return;
  await crew(day, { type: visit('home_not_yet'), title: 'A home isn\'t on the route yet', body: `${day.title}. ${require('./sure').keepsText(booking, day)}`, booking, push: false, to: await planners(day) });
}
async function homeReleasedForCard(day, booking) {
  await crew(day, { type: visit('home_released'), title: 'A spot opened', body: `${day.title}: a home that wasn't on the route yet didn't come back in time.`, booking, to: await planners(day) });
}
async function extraAnswered(day, booking) {
  const yes = booking.extra.status === 'approved';
  await crew(day, { type: visit('extra_answered'), title: yes ? `Extra work approved: new total ${m(booking.price_cents)}` : 'The household kept the original work', plain: yes ? 'Extra work approved' : null, body: again.theirs(booking.extra.description), booking });
}
// A home that asks for another day (./askDate.js).
async function dateAsked(day, booking, text) {
  const { note, due_at: due } = booking.proposal.date_ask;
  await crew(day, { type: visit('date_asked'), title: 'A home asks for another day', body: `${text}.${note ? ` ${again.theirs(note)}` : ''} Answer by ${by(due, day)}. Without an answer the visit stays.`, booking, mail: true, button: 'Answer them' });
}
/** The home took another open day of the same crew by itself (./anotherDay.js): `from` the day it left, `day` the one it is on. */
async function otherDay(from, day, booking) {
  await household(day, booking, { type: visit('visit_moved'), title: `Your visit is on ${rules.formatDay(booking.service_date, { long: true })} now`,
    body: `Same crew, same work, same ${m(booking.price_cents)}. ${booking.hold_state === 'placed' ? `${m(booking.price_cents)} is held on ${cards.label(booking)}, not charged.` : `We'll hold it on ${cards.label(booking)} before the new day.`}` });
  await crew(day, { type: visit('visit_moved'), title: `A home moved to ${rules.formatDay(booking.service_date)}`, body: `From your day on ${rules.formatDay(from.service_date)}. Same work, same price.`, booking });
}
/** Both agreed, and the visit moves once the home's bank has answered. */
async function dateWaits(day, booking, text) {
  await household(day, booking, { type: visit('date_waits'), title: `Your visit moves to ${text}`, body: `${await crewName(day)} agreed. Your bank hasn't confirmed yet that the first hold is gone, so your visit stays on ${rules.formatDay(booking.service_date)} until it does. We tell you when it has moved. You don't have to do anything.` });
}
async function visitMoved(day, booking) {
  const { NO_TOTAL, hasNoTotal, newTotalText } = require('./taxAdded');
  const anew = hasNoTotal(booking) ? NO_TOTAL : newTotalText(booking);
  // Another sales tax on that date: what it has to do is in the notice of its new total (holdFailed), and here only that it moved.
  if (anew) {
    await household(day, booking, { type: visit('visit_moved'), title: `Your visit moved to ${rules.formatDay(booking.service_date)}`, body: `${await crewName(day)} agreed. Same work. ${anew.body}`, button: 'See your visit' });
    return;
  }
  await household(day, booking, { type: visit('visit_moved'), title: `Your visit moved to ${rules.formatDay(booking.service_date)}`,
    body: `${await crewName(day)} agreed.${booking.proposal?.date_ask?.crew_note ? ` ${again.theirs(booking.proposal.date_ask.crew_note)}` : ''} Same work, same ${m(booking.price_cents)}. ${booking.hold_state === 'placed' ? `${m(booking.price_cents)} is held on ${cards.label(booking)}, not charged.` : booking.hold_state === 'failed' ? `${cards.label(booking)} couldn't be held. Give us another card to keep the visit.` : `We'll hold it on ${cards.label(booking)} before the new date.`}` });
}
async function dateOffered(day, booking, text) {
  await household(day, booking, { type: visit('date_offered'), title: `${await crewName(day)} can come ${text}`, body: `Say yes and your visit moves. Until then it stays as it is. Answer by ${by(booking.proposal.date_ask.due_at, day)}.`, button: 'See the new day' });
}
async function dateRefused(day, booking) {
  const note = booking.proposal.date_ask.crew_note;
  await household(day, booking, { type: visit('date_refused'), title: 'Your visit stays as it is', body: `${await crewName(day)} can't come another day.${note ? ` ${again.theirs(note)}` : ''} You can still cancel free.` });
}
async function dateKept(day, booking) {
  await crew(day, { type: visit('date_kept'), title: 'A home keeps its visit as it is', body: `${day.title}: ${words.visitText(booking)}.`, booking, push: false });
}
async function dateAskEnded(day, booking, waitedFor) {
  await household(day, booking, { type: visit('date_ask_ended'), title: 'Your visit stays as it is', body: waitedFor === 'bank' ? `We couldn't finish moving it in time. ${again.nothing(booking)}` : waitedFor === 'crew' ? `${await crewName(day)} didn't answer about another day in time.` : 'You didn\'t answer about the other day in time.' });
  await crew(day, { type: visit('date_ask_ended'), title: 'A visit stays as it is', body: waitedFor === 'bank' ? `${day.title}: we couldn't finish moving it in time.` : `${day.title}: the question about another day ended without an answer.`, booking, push: false });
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
/** Work stopped. The household hears it calmly, the people who set prices hear why, and support when it is urgent. */
async function stoppedLate(day, booking, { reason, secret, why, byUserId, waits, times }) {
  const said = [times ? `${times}.` : null, why].filter(Boolean).join(' ');
  // Support first: nothing before this may fail and keep it from hearing.
  await team(`Urgent: a crew stopped (${reason.crew.toLowerCase()})`, day, { type: visit('problem_opened'), body: `${day.title}. ${said} Answer the crew now.${waits ? ' The charge for that home waits.' : ''}` });
  const editors = (await getTeamMembersWithPermissions(day.business_user_id, ['profile.edit']).catch(() => [])).map(String).filter((id) => id !== String(byUserId));
  if (editors.length) await crew(day, { type: visit('stopped_crew'), title: 'A crew pressed Stop', body: `${secret ? 'For safety' : reason.crew}. ${said} Pantopus support was told.${waits ? ' Nothing is charged for that home until they answer.' : ''}`, booking, to: editors, mail: true, button: 'See what happened' });
  if (waits) await household(day, booking, { type: visit('stopped'), title: 'Pantopus is checking something with your crew', body: 'Nothing is charged until that is done. You don\'t need to do anything.' });
}
async function lateStopAnswered(day, booking, note, to) {
  await crew(day, { type: visit('stop_cleared'), title: 'Pantopus support answered', body: `${day.title}: ${again.theirs(note)}`, booking, to: [...new Set([...to, ...await crewPeople(day)].filter(Boolean).map(String))], mail: true });
}
async function workStopped(day, booking, { reason, quiet, byUserId, times = null }) {
  const editors = (await getTeamMembersWithPermissions(day.business_user_id, ['profile.edit']).catch(() => [])).map(String).filter((id) => id !== String(byUserId));
  const secret = booking.proposal.stop.reason === 'hurt';
  if (editors.length) await crew(day, { type: visit('stopped_crew'), title: 'A crew stopped work', body: `${secret ? 'For safety' : reason.crew}. ${booking.started_at ? 'Nothing is charged for that home until a price for what was done is agreed.' : 'Nothing had started there, and nothing is charged.'}${reason.urgent ? ' Pantopus support was told.' : ''}`, booking, to: editors, mail: true, button: 'See what happened' });
  if (reason.urgent) await team(`Urgent: a crew stopped (${reason.crew.toLowerCase()})`, day, { type: visit('problem_opened'), body: again.truly(booking, `${day.title}.${times ? ` ${times}.` : ''} Answer the crew now. Work there waits for your yes, and nothing is charged.`, 'crew', [day.title]) });
  if (!quiet) await household(day, booking, { type: visit('stopped'), title: booking.started_at ? 'The crew stopped before finishing' : 'The crew can\'t start yet', body: `${reason.home} ${booking.started_at ? 'Nothing is charged until you agree on what was done.' : 'Nothing is charged. They can start later, or offer you another time.'}` });
}
async function stopReported(day, booking, byUserId) {
  const editors = (await getTeamMembersWithPermissions(day.business_user_id, ['profile.edit']).catch(() => [])).map(String).filter((id) => id !== String(byUserId));
  const waits = require('./stops').uncleared(booking);
  if (editors.length) await crew(day, { type: visit('stop_report'), title: 'What was done before the stop', body: `${day.title}: ${waits ? 'look at it now. You can offer the household a price once Pantopus support has answered.' : 'look, and offer the household a price for it.'}`, booking, to: editors, button: waits ? 'See what was done' : 'Offer a price' });
}
async function workResumed(day, booking) {
  await household(day, booking, { type: visit('resumed'), title: `${await crewName(day)} is back at work`, body: 'They go on with what you agreed. You\'ll get photos when it\'s done.', mail: false });
}
async function stopCleared(day, booking, note) {
  await crew(day, { type: visit('stop_cleared'), title: 'You may go on', body: `${day.title}: ${again.theirs(note)}`, booking, mail: true });
}
async function problemWithdrawn(day, booking) {
  await crew(day, { type: visit('problem_withdrawn'), title: 'A household took its report back', body: `${day.title}: it was a mistake. Payment for that home goes on as before.`, booking, push: false });
}
async function dayConfirmedForCrew(day, homes) {
  await crew(day, { type: visit('day_confirmed'), title: `${day.title} is going ahead`, body: `${words.count(homes, 'home')} confirmed. The route stands even if someone cancels.`, mail: true, push: day.confirmed_by !== 'crew' });
}
/** 48 hours before a trip that needs a minimum: the reservations are counted, nothing is decided and no card is held yet. */
async function demandShort(day, homes) {
  await crew(day, { type: visit('demand_short'), title: `${homes} of ${day.min_homes} homes so far`, body: `${day.title}: nothing is held yet. It's decided ${by(day.decide_by, day)}, by cards that hold. Share your link, or go anyway.`, mail: true, key: `crew-day-demand:${day.id}` });
}
/** Whether a crew may read that nobody was charged: only where no money of any home was taken, went back or is still being asked about, and not while that can't be looked up. */
const nobodyCharged = async (day) => ((await store.bookingsByDay([day.id]).catch(() => null))?.get(String(day.id)) || [{ proposal: { letting_go: { taken_cents: 1 } } }]).every(again.untouched);
/** What became of the whole day. Whoever opens none of its homes reads nothing about money, whether some of it is stuck or not: also a sentence that is missing would tell them. */
async function dayOver(day, notice, body) {
  const all = await crewPeople(day);
  const closed = await withoutHomes(day, all);
  const open = all.filter((id) => !closed.includes(String(id)));
  if (open.length) await crew(day, { ...notice, body: body(await nobodyCharged(day)), to: open });
  if (closed.length) await crew(day, { ...notice, body: body(false), to: closed });
}
async function dayFellThrough(day) {
  await dayOver(day, { type: visit('fell_through'), title: `${day.title} isn't going ahead`, mail: true }, (nobody) => `The minimum wasn't reached. We told every home${nobody ? ', and nobody was charged' : ''}.`);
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
  await dayOver(day, { type: visit('day_cancelled'), title: `Pantopus called off ${day.title}`, mail: true }, (nobody) => `${day.cancel_reason}${nobody ? ' Nobody was charged.' : ''}`);
}
/** The reminder a home asked for (./season.js). Answers whether it went out. `day`: the crew's next one near that home, or null. */
async function season(booking, { crew: by, day, stopToken }) {
  const work = rules.SERVICES[booking.day.service] && booking.day.service !== 'other' ? rules.SERVICES[booking.day.service].label.toLowerCase() : 'the same work';
  const title = `Time for ${work} again?`;
  const name = by?.name || 'Your crew';
  const guest = !booking.household_user_id;
  const [body, button, link] = day ? [`${name} is back near you on ${rules.formatDay(day.service_date, { long: true })}. Check your price. Nothing is booked for you.`, 'Check my price', `/crew-day/${day.share_code}`]
    : [`${name} has no Crew Day near you with room for a new home right now. ${guest ? '' : 'You can ask for one. '}Nothing is booked for you.`, guest ? 'How a Crew Day works' : 'Ask for a Crew Day', guest ? '/crew-day' : '/app/crew-days/ask'];
  const letter = { subject: title, lead: body, fact: `${rules.SERVICES[booking.day.service]?.label || 'Crew Day'}, last done ${rules.formatDay(booking.service_date, { long: true })}`, button, link, why: 'You asked us to remind you.',
    stop: { label: 'Stop reminders', path: `/crew-day/visit/stop/${stopToken}`, post: `/api/crew-days/hear-again/stop/${stopToken}` } };
  // Only a clear yes counts: what the queue answers for a letter that failed is none.
  if (guest) return await queueEmail(() => stopMail.send(booking.contact_email, letter)) === true;
  const told = await notify([booking.household_user_id], { type: 'crew_day_season', title, body, link, metadata: { booking_id: booking.id }, key: `crew-day-season:${booking.id}` });
  // One of the two is enough: a notice that couldn't be made doesn't keep the email back.
  const mailed = await queueEmail(async () => { let sent = false; for (const to of await addressesOf([booking.household_user_id])) sent = await stopMail.send(to, letter) || sent; return sent; }); // eslint-disable-line no-await-in-loop
  return told.length > 0 || mailed === true;
}

/** To a past customer who asked to hear when this crew is back (./hearAgain.js), an account or a guest. */
async function invite(day, visit, stopToken) {
  const link = `/crew-day/${day.share_code}`;
  const name = await crewName(day);
  const title = `${name} is back near you`;
  const body = `${day.title}, ${rules.formatDay(day.service_date, { long: true })}. Check your price and book again if you like.`;
  const letter = { subject: title, lead: body, fact: day.title, button: 'Check my price', link, why: `You asked to hear when ${name} is back near you.`,
    // Under /crew-day/visit/, which the iPhone app leaves to the website: the rest of /crew-day/ opens in the app.
    stop: { label: 'Stop these emails', path: `/crew-day/visit/stop/${stopToken}`, post: `/api/crew-days/hear-again/stop/${stopToken}` } };
  if (!visit.household_user_id) return queueEmail(() => stopMail.send(visit.contact_email, letter));
  const told = await notify([visit.household_user_id], { type: 'crew_day_invite', title, body, link, metadata: { crew_day_id: day.id, code: day.share_code }, key: `crew-day-invite:${day.id}` });
  if (told.length) queueEmail(async () => { for (const to of await addressesOf(told)) await stopMail.send(to, letter); }); // eslint-disable-line no-await-in-loop
}

// ── Requests ───────────────────────────────────────────────────

const monthsText = (months) => (months || []).map((month) => (month === 'any' ? 'any time' : rules.formatMonth(month))).join(', ');
async function requestForCrew(request, { reminder = false } = {}) {
  const note = rules.withoutContact(request.request_note);
  await crew(request, { type: visit('request'), title: reminder ? `${request.street_label} is waiting for your answer` : `${request.street_label} asked for a Crew Day`, body: `${rules.SERVICES[request.service].label}, ${monthsText(request.request_months)}.${note ? ` "${note}"` : ''}`, link: links.crewList(request), mail: true, button: 'Set up a day' });
}
// A business hears of a few new streets a day at most; the rest wait in its Crew Days.
const NEARBY_A_DAY = 3;
/** What an asked business reads: { title, body }. The street, the work and the note without phone numbers and emails, never who asked. */
function requestNearWords(request, away, homes = 1) {
  const work = rules.SERVICES[request.service];
  const note = rules.withoutContact(request.request_note);
  return { title: homes > 1 && request.service !== 'other' ? `2+ homes near ${request.street_label} want ${work.label.toLowerCase()}` : request.service === 'other' ? 'A street near you is looking for a crew' : `${work.label} wanted on ${request.street_label}`,
    body: `${request.street_label}, ${request.city}, ${away} from you. ${monthsText(request.request_months).replace(/^a/, 'A')}.${note ? ` "${note}"` : ''} Send an offer, or open a day there and serve several homes on one trip.` };
}
/** An open request, to one local business that does this work. One home is quiet; `homes` 2 or more is the one alert a street gets. */
async function requestNearby(request, businessUserId, away, { homes = 1 } = {}) {
  // The household is never one of the crew's people, and its id never leaves here.
  const asked = { ...request, business_user_id: businessUserId, created_by: null, assigned_user_ids: [] };
  const people = [];
  for (const id of await crewPeople(asked)) {
    // eslint-disable-next-line no-await-in-loop -- an owner
    const { count } = await supabaseAdmin.from('Notification').select('id', { count: 'exact', head: true }).eq('user_id', id).eq('type', visit('request_near'))
      .gte('created_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
    if ((count || 0) < NEARBY_A_DAY) people.push(id);
  }
  if (!people.length) return;
  await crew(asked, { type: visit('request_near'), ...requestNearWords(request, away, homes),
    push: homes > 1,
    link: links.crewList(asked), mail: true, button: 'See the street', to: people, key: `crew-day-request:${request.id}:${homes > 1 ? 'two:' : ''}${businessUserId}` });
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

// ── Offers to a street ─────────────────────────────────────────

const requestLink = (request) => `/app/crew-days?request=${request.id}`;
/** The same words to people with an account: in the app, with a push when it is their move, and by email when it should be kept. */
async function people(ids, { type, title, body, link, button, metadata, push = true, mail = false, key = null, facts = [], why }) {
  const told = ids.length ? await notify(ids, { type, title, body, link, push, key, metadata }) : [];
  if (mail && told.length) queueEmail(async () => { for (const to of await addressesOf(told)) await email(to, { subject: title, lead: body, facts, button, link, settings: true, footer: why }); }); // eslint-disable-line no-await-in-loop
}
const ASKED = 'You got this because you asked for a Crew Day on Pantopus.';
const JOINED = 'You got this because you said you want this work too, on Pantopus.';

/** `what`: a new offer ('sent'), the chosen crew can't come ('cannot_come') or never answered ('no_answer'). Nobody is booked by any of it. */
async function offerForHomes(request, offer, what, { starter, others, crewName: name, note = null }) {
  const day = rules.formatDay(offer.service_date);
  const said = {
    sent: [`${name} offers ${day}`, `${rules.SERVICES[request.service].label} near ${request.street_label}. The offer ends ${by(offer.expires_at, request)}. Choosing it books nothing.`],
    pooled: [`${name} offers ${day}`, `${rules.SERVICES[request.service].label} near ${request.street_label}. Say whether it works for you, by ${by(offer.expires_at, request)}. That books nothing and holds nothing.`],
    cannot_come: [`${name} can't come ${day}`, `${note ? `${note} ` : ''}Nothing was reserved or charged. You can look at other offers.`],
    no_answer: [`${name} didn't confirm in time`, 'Nothing was reserved or charged. You can look at other offers.'],
    no_duty: [`${day} can't take place`, `Pantopus had nobody on duty that day, so ${name} couldn't come. Nothing was reserved or charged, and your request stays open.`],
  }[what];
  const shared = { type: visit('offer'), title: said[0], body: said[1], link: requestLink(request), button: 'Compare offers', metadata: { request_id: request.id, offer_id: offer.id }, facts: [request.title] };
  await people(starter, { ...shared, mail: true, why: ASKED });
  await people(others, { ...shared, push: false, why: JOINED });
}
async function offerReminder(request, offer) {
  if (request.created_by) await people([request.created_by], { type: visit('offer'), title: 'An offer is waiting for you', body: `It ends ${by(offer.expires_at, request)}. You choose first; after a while any interested home can.`, link: requestLink(request), metadata: { request_id: request.id, offer_id: offer.id }, key: `crew-day-offer-reminder:${offer.id}`, why: ASKED });
}
/** Staff tells every home of a street that nobody has offered a day yet. It changes nothing. */
/** `mail`: not again each week, when only the time went by. */
async function noCrewYet(request, others, { title, body, mail = true }) {
  const shared = { type: visit('request_question'), title, body, link: requestLink(request), button: 'Open your request', metadata: { request_id: request.id }, facts: [request.title] };
  if (request.created_by) await people([request.created_by], { ...shared, mail, why: ASKED });
  await people(others, { ...shared, push: false, why: JOINED });
}
/** The offer's own crew: whoever sets up its days. */
async function offerForCrew(request, offer, what) {
  const day = rules.formatDay(offer.service_date);
  const [title, body, mail] = {
    chosen: [`They chose you for ${day}`, `Check your calendar for ${request.street_label}, phone jobs too, and answer by ${by(offer.confirm_by, request)}. The day isn't open and nobody is booked.`, true],
    chosen_waits: [`They chose you for ${day}`, `Pantopus still looks for somebody on duty that day. Your time to answer for ${request.street_label} begins once somebody is there, and we tell you.`, true],
    ready: [`${day} can go ahead now`, `Somebody at Pantopus is on duty. Check your calendar for ${request.street_label}, and answer by ${by(offer.confirm_by, request)}.`, true],
    no_room: [`${day} couldn't open`, `New paid visits were paused at Pantopus, so your yes couldn't be taken. It doesn't count against you. The homes near ${request.street_label} still look, and you can offer another day.`, true],
    went_wrong: [`${day} couldn't open`, `Something went wrong at Pantopus, so your yes couldn't be taken. It doesn't count against you. The homes near ${request.street_label} still look, and you can offer another day.`, true],
    no_duty: [`${day} couldn't open`, `Pantopus had nobody on duty that day. It doesn't count against you. The homes near ${request.street_label} still look, and you can offer another day.`, true],
    unchosen: ['The homes changed their mind', `Your offer for ${day} near ${request.street_label} isn't chosen any more.`, false],
    asked_again: ['Are you still free?', `Your offer for ${day} near ${request.street_label} ended, and a home asks if you can still come. Send a fresh offer if you can.`, true],
    other_chosen: [`Another crew was chosen near ${request.street_label}`, `Your offer for ${day} stays in case that day is called off. You can take it back.`, false],
    other_opened: [`Another crew opened a day near ${request.street_label}`, `Your offer for ${day} stays in case that day is called off. You can take it back.`, false],
    ran_out: ['Time to confirm ran out', `The homes near ${request.street_label} can look at other offers now. You can offer another day.`, false],
  }[what];
  const to = await getTeamMembersWithPermissions(offer.business_user_id, ['profile.edit']).catch(() => []);
  if (to.length) await crew({ ...request, business_user_id: offer.business_user_id }, { type: visit('offer_crew'), title, body, to, mail, link: links.crewList(offer), button: 'Open your Crew Days', key: `crew-day-offer:${offer.id}:${what}:${offer.chosen_at || ''}` });
}
/** A day opened for a request this person's home joined. */
async function interestAnswered(request, day, userId) {
  await people([userId], { type: visit('interest_open'), title: `${day.title} is open`, body: `${rules.formatDay(day.service_date, { long: true })}. Check your own price, and reserve if it works for you. Nothing is booked for you.`, link: `/crew-day/${day.share_code}`, button: 'Check my price',
    metadata: { crew_day_id: day.id, code: day.share_code }, key: `crew-day-interest:${day.id}`, mail: true, facts: [day.title], why: JOINED });
}
/** A crew opened the day this home said works for it. Its yes booked nothing: it confirms now, if it still wants to. */
async function yesOpened(day, userId, name) {
  await people([userId], { type: visit('interest_open'), title: `${name} opened ${rules.formatDay(day.service_date)}`, body: 'You said that this day works. Nothing is booked for you yet: check the work and your total, and reserve if you still want it.', link: `/crew-day/${day.share_code}`, button: 'Check and reserve',
    metadata: { crew_day_id: day.id, code: day.share_code }, key: `crew-day-interest:${day.id}`, mail: true, facts: [day.title], why: JOINED });
}
/** A yes ends soon, and only its home can renew it. */
// ── A home that reserved before its crew's yes (./reservations.js) ──
const reservationOf = (one) => ({ metadata: { reservation_id: one.id, request_id: one.request_id } });
async function reservationVisit(day, booking, one) {
  await household(day, booking, { type: visit('reservation_visit'), title: `Your crew ${day.confirmed_at ? 'comes on' : 'said yes to'} ${rules.formatDay(booking.service_date, { long: true })}`,
    body: `${day.confirmed_at ? 'The crew said yes to the day you reserved.' : `It is the day you reserved. ${require('./steps').unsure(day)}`} ${require('./cards').heldLine(day, booking)}`, key: `crew-day-reservation-visit:${one.id}:${booking.id}` });
}
async function reservationAssigned(request, one, offer, name) {
  await people([String(one.user_id)], { type: visit('reservation_assigned'), title: `${name} is checking its calendar`, body: `There are enough homes for ${rules.formatDay(offer.service_date, { long: true })}. It answers by ${by(offer.confirm_by, request)}. Nothing is held yet, and you can still leave free.`, link: requestLink(request), ...reservationOf(one), key: `crew-day-reservation-assigned:${one.id}:${offer.id}:${offer.chosen_at}` });
}
/** The crew, about the homes that are ready for its offer: never whose they are. */
async function groupForCrew(request, offer, what, { homes = 0 } = {}) {
  const day = rules.formatDay(offer.service_date, { long: true });
  const many = homes === 1 ? '1 home is' : `${homes} homes are`;
  const [title, body, mail] = {
    ready: [`${many} ready for ${day}`, `They reserved your day near ${request.street_label}. Check your calendar, phone jobs too, and answer by ${by(offer.confirm_by, request)}.`, true],
    short: [`${many} still ready for ${day}`, `Homes left, so there are fewer than you said. You can come all the same, or let it go. Answer by ${by(offer.confirm_by, request)}.`, true],
    over: ['The group fell apart', `Too few homes were left for ${day}. Nobody was booked, and it doesn't count against you.`, false],
  }[what];
  const to = await getTeamMembersWithPermissions(offer.business_user_id, ['profile.edit']).catch(() => []);
  if (to.length) await crew({ ...request, business_user_id: offer.business_user_id }, { type: visit(`group_${what}`), title, body, to, mail, link: links.crewList(offer), button: 'See the homes', key: `crew-day-group:${offer.id}:${what}:${offer.chosen_at}:${what === 'short' ? homes : ''}` });
}
/** The crew's yes from before opened this day: it hears so at once, once. */
async function openedAhead(request, offer, dayId, { homes = null, said, most = null }) {
  const to = await getTeamMembersWithPermissions(offer.business_user_id, ['profile.edit']);
  if (!to.length) return;
  const many = homes === null ? 'Homes' : homes === 1 ? '1 home' : `${homes} homes`;
  await crew({ ...request, business_user_id: offer.business_user_id }, { type: visit('opened_ahead'), title: `Your day is open: ${rules.formatDay(offer.service_date, { long: true })}`, body: `${many} near ${request.street_label} reserved, and your calendar was free. The day opened by itself, after the yes your team gave on ${by(said, request)}.${most < offer.capacity ? ` It takes up to ${most} homes, as that yes said. You can change that on the day's page.` : ''} If you can't come, open it now and call it off.`, to, mail: true, link: links.crewDay({ id: dayId, business_user_id: offer.business_user_id }), key: `crew-day-opened-ahead:${offer.id}` });
}
async function reservationAgain(request, one, text) {
  await people([String(one.user_id)], { type: visit('reservation_open_again'), title: 'You\'re still reserved', body: `${text} Your other days are still possible, and nothing is held or charged.`, link: requestLink(request), button: 'See your reservation', ...reservationOf(one), key: `crew-day-reservation-again:${one.id}:${one.updated_at}`, mail: true, facts: [request.title], why: JOINED });
}
async function reservationEnded(request, one, title, text) {
  await people([String(one.user_id)], { type: visit('reservation_ended'), title, body: text, link: requestLink(request), button: 'See your street', ...reservationOf(one), key: `crew-day-reservation-ended:${one.id}`, mail: true, facts: [request.title], why: JOINED });
}
async function reservationEnding(request, one, ends) {
  const told = await notify([String(one.user_id)], { type: visit('reservation_ending'), title: 'Your reservation ends in a week', body: `No crew has said yes yet. It ends on ${rules.formatDay(ends.toISOString().slice(0, 10))}. To keep it, check your days and say yes again.`, link: requestLink(request), ...reservationOf(one), key: `crew-day-reservation-ending:${one.id}:${one.consent_at}` });
  return told.length > 0;
}
async function yesEnding(request, row, ends) {
  const told = await notify([String(row.user_id)], { type: visit('yes_ending'), title: `Does ${rules.formatDay(row.proposal.service_date)} still work for you?`, body: `You said so a while ago. Say it again by ${by(ends.toISOString(), request)}, or we delete it.`, link: requestLink(request), metadata: { request_id: request.id, offer_id: row.proposal.id }, key: `crew-day-yes:${row.id}:${row.updated_at}` });
  return told.length > 0;
}
/** Something only the home that asked can decide about its request. */
async function requestQuestion(request, what) {
  if (!request.created_by) return;
  const [title, body] = {
    ask_others: ['Your crew hasn\'t answered', 'They had 48 hours. You can ask other local crews too, or keep waiting.'],
    still_right: ['Your month is close. Still right?', `You asked for ${rules.SERVICES[request.service].label.toLowerCase()} in ${monthsText(request.request_months)}. Check it, and we ask the crews.`],
    renew: ['Your request is about to end', 'It has been open 60 days. Keep it open, or let it end.'],
  }[what];
  await people([request.created_by], { type: visit('request_question'), title, body, link: requestLink(request), button: 'Open your request', metadata: { request_id: request.id }, mail: true, facts: [request.title], why: ASKED });
}

// ── Pantopus ───────────────────────────────────────────────────

/** The team hears in the app and by email: the city, ids and a link, never a household's name, address or words. */
/** An alarm that wasn't sent, or that nobody has taken (./alarms.js): the kind and the case number, to everybody on staff, and nothing else about it. */
async function alarm({ title, body, link, id, reason }) {
  const { data, error } = await supabaseAdmin.from('User').select('id').eq('role', 'admin');
  if (error) logger.error('crewDay.alarm_staff_unread', { error: error.message });
  const ids = (data || []).map((u) => String(u.id));
  const key = `crew-day-alarm:${id}:${reason}`;
  await notify(ids, { type: visit('alarm'), title, body, link, metadata: { alarm_id: id }, push: true, key });
  queueEmail(async () => {
    const to = [...new Set([...(await adminAlerts.recipients() || []), ...await addressesOf(ids)].map((address) => address.toLowerCase()))];
    for (const address of to) await email(address, { subject: `[Pantopus] ${title}`, lead: body, facts: [], button: 'Open the case', link, footer: 'You got this because you run Crew Days at Pantopus.' }); // eslint-disable-line no-await-in-loop -- one at a time
  });
}
/** Whether it reached one of them. */
async function staffEmail(subject, day, body, ids) {
  let sent = false;
  await queueEmail(async () => {
    const to = [...new Set([...(await adminAlerts.recipients() || []), ...await addressesOf(ids)].map((address) => address.toLowerCase()))];
    const where = [day.city, day.state].filter(Boolean).join(', ');
    for (const address of to) sent = (await email(address, { subject: `[Pantopus] ${subject}${where ? `, ${where}` : ''}`, lead: body, facts: [day.title, ...(day.id ? [`Crew Day ${day.id}`] : [])], button: 'Open it', link: links.admin(day), footer: 'You got this because you run Crew Days at Pantopus.' })) || sent; // eslint-disable-line no-await-in-loop
  });
  return sent;
}
async function team(subject, day, { type, body }) {
  const { data } = await supabaseAdmin.from('User').select('id').eq('role', 'admin');
  const ids = (data || []).map((u) => String(u.id));
  await notify(ids, { type, title: subject, body, link: links.admin(day), metadata: { crew_day_id: day.id }, push: false });
  staffEmail(subject, day, body, ids);
}
/** Staff: the sales tax of a visit that is booked is another one by now (./money.js, newTotal). */
async function totalChanged(day, booking) {
  await team('A home has to agree to a new total', day, { type: visit('problem_opened'), body: `${day.title}. The sales tax of one home changed: its total was ${m(booking.line_items[0].again.was_cents)} and is now ${m(booking.price_cents)}. Its card isn't asked until it agrees, ${before(booking.hold_fix_by, day)}. Then its spot is released.` });
}
/** Its higher total fell back to what it agreed to, after it had heard that we look at it. */
async function totalStands(day, booking) {
  await household(day, booking, { type: visit('confirmed'), title: 'Your total stays the same', body: `Your total is still ${m(booking.price_cents)}, as you agreed. Nothing was charged. You don't have to do anything.`, button: 'See your visit' });
}
/** Staff: a booked visit's total rose, and there is no room to offer it. It stands on their list until it ends (./money.js, withoutRoom). */
async function noRoomForTotal(day, booking) {
  await team('A higher total has no room', day, { type: visit('problem_opened'), body: `${day.title}, ${words.visitText(booking)}. The sales tax of this home changed, and its new total is ${m(booking.line_items[0].again.total_cents)}. There is no room to offer it now. It stands under Payments with what is missing. Without room its visit ends ${by(booking.hold_fix_by, day)}, and nothing is charged.` });
}
async function endedWithoutRoom(day, booking) {
  await team('A visit ended for want of room', day, { type: visit('problem_opened'), body: `${day.title}, ${words.visitText(booking)}. There was no room for its new total in time. Nothing was charged, and the home was told.` });
}
/** Staff: the lookup took back what it had said of a visit that is booked (./money.js, taxUnsure). */
async function taxUnsure(day, booking, code) {
  await team('The sales tax of a booked visit isn\'t sure any more', day, { type: visit('problem_opened'), body: `${day.title}, ${words.visitText(booking)}. The lookup answers ${code}. No card is asked for this home until that is settled, and the home wasn't told. Nothing was charged. Settle it before the visit, or write to the home.` });
}
/** Who is on duty on the pilot's days (./duty.js). */
const onDate = (date) => rules.formatDay(date, { long: true });
async function dutyWanted(day, date, until) {
  await team('A crew wants a day', day, { type: visit('duty'), body: `${day.title}, ${onDate(date)}. It needs somebody on duty until ${by(until, day)}, and a backup. Name both.` });
}
/** Both had accepted, and the day now needs them for longer. */
async function dutyShort(day, date, until) {
  await team('A day needs its people for longer', day, { type: visit('duty'), body: `${day.title}, ${onDate(date)}. Both accepted, but not for long enough. Name both again until ${by(until, day)}.` });
}
/** To the person who was named, alone. */
async function dutyAsked(day, date, duty) {
  await notify([String(duty.user_id)], { type: visit('duty'), title: `Can you be ${duty.role === 'backup' ? 'the backup' : 'on duty'} on ${onDate(date)}?`, body: `${day.title}. From that day until ${by(duty.until, day)}. It counts only once you accept it.`, link: links.admin(day), metadata: { crew_day_id: day.id } });
}
async function dutyStands(day, date) {
  await crew(day, { type: visit('duty_ready'), title: `${onDate(date)} works now`, body: `${day.title}: somebody at Pantopus is on duty. ${['open', 'in_progress'].includes(day.status) ? 'You can offer that day.' : 'You can open the day.'}` });
}
/** What can't take place, to the crew, once. Why is for staff alone. */
async function dutyOff(day, date, { homes, returns, offered }) {
  const them = homes === 1 ? '1 home' : `${homes} homes`;
  await crew(day, { type: visit('day_off'), title: `${onDate(date)} can't take place`, mail: true, body: [`${day.title}. Pantopus had nobody for that day. Nobody pays.`, homes ? (offered ? `We offered ${them} your rain date.` : `Offer ${them} another day.`) : null, returns ? `${returns === 1 ? 'A return visit' : `${returns} return visits`} can't be made that day either: offer another one.` : null, date === day.service_date ? 'You can open another day, also in the same week if it\'s free.' : null].filter(Boolean).join(' ') });
}
async function dutyCalledOff(day, date, { homes, returns, note }) {
  await team('A day was called off', day, { type: visit('duty'), body: `${day.title}, ${onDate(date)}. ${note ? `Decided by hand: ${note}` : `Not both had accepted by ${require('./pilot').noonBefore(date)}.`} ${homes || returns ? `${homes} ${homes === 1 ? 'home' : 'homes'} and ${returns} ${returns === 1 ? 'return visit' : 'return visits'} were told.` : 'No home was on it.'}` });
}
/** One of the two is gone, or both. `left`: who still stands. `decided`: noon of the day before is over, and the day goes on. */
async function dutyGone(day, date, reserved, { left = null, decided = false } = {}) {
  const homes = reserved ? `${reserved} ${reserved === 1 ? 'home is' : 'homes are'} reserved. ` : '';
  const next = decided ? (left ? `The day goes on with ${left}. Name somebody else now.` : 'No visit that hasn\'t begun may begin. Name somebody now, or call the rest off.')
    : `${left ? `${left} is still there. ` : ''}${reserved ? `Both have to have accepted by ${require('./pilot').noonBefore(date)}, or the day doesn't take place.` : 'Name somebody else.'}`;
  await team(left ? 'A day has only one person on duty' : 'Nobody is on duty on a day', day, { type: visit('duty'), body: `${day.title}, ${onDate(date)}. Nothing new is taken. ${homes}${next}` });
}
async function reviewNeeded(day, { businessName }) {
  await team('Crew Day to approve', day, { type: visit('review_needed'), body: `${businessName || 'A crew'} sent ${day.title}. Its documents aren't verified yet, so the link works once you approve it.` });
}
async function requestNew(request, told) {
  await team(told ? 'A street asked for a Crew Day' : 'A street needs a crew', request, { type: visit('request_new'), body: `${request.title}, ${monthsText(request.request_months)}. ${told ? `${told} local ${told === 1 ? 'crew was' : 'crews were'} told.` : 'No local crew on Pantopus does this yet, so nobody was told. It needs one found.'}` });
}
/** A hold that was lost, whose bank says that it took the money (`taken` cents), or says nothing. For whoever runs Crew Days: the home reads it on its page. */
async function holdUnknown(day, booking, taken, key, { first = false } = {}) {
  const where = `The visit on ${onDate(booking.service_date)}, ${day.title}, for ${rules.formatReceipt(booking.price_cents)} (visit ${booking.id})`;
  const subject = taken ? 'A Crew Day card was charged, and our record says it wasn\'t' : 'A bank doesn\'t answer about a Crew Day hold';
  const body = taken ? `${where}: the bank has taken ${rules.formatReceipt(taken)}. Our own record says that the hold ended. Nothing goes back by itself, and no other card is asked. Look at the payment and decide. ${require('./lostHolds').PROMISED}${again.offItsDay(booking) ? ` ${require('./lostHolds').GIVES_BACK}` : ''}`
    : `${where}: its hold is lost, and for half an hour the bank hasn't said whether anything of it stands. No crew sets off to it. It is asked again every ten minutes.`;
  const { data, error } = await supabaseAdmin.from('User').select('id').eq('role', 'admin');
  if (error) throw error;
  const ids = data.map((u) => String(u.id));
  const mail = () => staffEmail(subject, day, body, ids);
  // Nobody on staff has an account. An email goes once, as an extra; it proves nothing, so nobody counts as told.
  if (!ids.length) {
    if (first) mail();
    throw Object.assign(new Error('nobody on staff has an account'), { nobody: true });
  }
  await notify(ids, { type: visit('charge_stuck'), title: subject, body, link: links.admin(day), metadata: { crew_day_id: day.id }, push: false, key });
  const { data: arrived, error: unread } = await store.inParts(ids.map((id) => `${key}:${id}`), 25, (some) => supabaseAdmin.from('Notification').select('id').in('idempotency_key', some));
  if (unread || !arrived.length) throw unread || new Error('nobody on staff was told');
  return () => { mail(); };
}
async function chargeStuck(day, booking, why) {
  await team('Crew Day charge stuck', day, { type: visit('charge_stuck'), body: `A finished home on ${day.title} couldn't be charged after three tries, and not because of its card (${String(why).slice(0, 160)}). It is tried again every half hour.` });
}
/** What was paid for extra work is more than the visit costs by now, and its bank didn't take it back; or a few cents less, which no card can be asked for. */
async function paidByExtra(day, paid, price, short) {
  await team(short ? 'A few cents of a Crew Day weren\'t charged' : 'A Crew Day home paid too much', day, { type: visit('charge_stuck'), body: short ? `A home on ${day.title} paid ${rules.formatReceipt(paid)} for extra work, and the price went down to ${rules.formatReceipt(price)}. The rest is less than a card can be charged, so it was taken off.`
    : `A home on ${day.title} paid ${rules.formatReceipt(paid)} for extra work, and the price is ${rules.formatReceipt(price)} now. Its bank didn't take the money back. The crew's share waits until somebody gives back what is too much.` });
}
async function problemOpened(day, booking) {
  await team('Crew Day problem to answer', day, { type: visit('problem_opened'), body: `${require('./problems').KINDS[booking.problem_kind]} on ${day.title}. Payment is paused for that home. Answer by ${by(booking.problem_due_at, day)}.` });
}

module.exports = { totalStands, noRoomForTotal, endedWithoutRoom, totalChanged, taxUnsure,
  reservationAssigned, groupForCrew, otherDay, reservationVisit, reservationAgain, reservationEnded, reservationEnding,
  yesOpened, yesEnding, holdUnknown, dateWaits, settled, addressNote, linkForGuest, linkAgain, linkRenewed, emailCode, emailChanged, requested, priceReady, waitlisted, replyLate, reserved, dayConfirmed, holdFailed, reminder, onTheWay, etaChanged, cantGetIn,
  extraProposed, extraReminder, extraEnded, extraNoted, alarm, dutyWanted, dutyShort, dutyAsked, dutyStands, dutyOff, dutyCalledOff, dutyGone, runningLate, lateAsked, lateCannot, lateForCrew, lateAnswered, homeJoined, walkUpJoined,
  walkUpOver, noCrewYet, requestNearWords, newDates, missed, crewHere, skipped, workDone, reviewStuck, workLate, reportDue, charged, payoutHold, payoutRefused, chargeFailed, paymentWaits, paymentStillWaits, paymentUnanswered, holdEnding,
  paidByExtra, backInLine, refundStuck, gaveBack, problemUpdate, caseAnswered, caseForCrew, caseNeedsSupport, ended, householdMessage, crewMessage, quoteNeeded, asked, askAnswered, homeReserved, homeLeft, homeNeedsCard, homeReleasedForCard, extraAnswered,
  dateAnswered, dateAsked, visitMoved, dateOffered, dateRefused, dateKept, dateAskEnded, gateReady, reportWork, workStopped, stoppedLate, lateStopAnswered, stopReported, workResumed, stopCleared, problemReported, problemWithdrawn,
  dayConfirmedForCrew, dayFellThrough, dayApproved, dayDeclined, dayPrepared, dayCancelledForCrew, invite, season, requestForCrew, requestNearby, requestWithdrawn, requestAnswered, reviewNeeded, requestNew, chargeStuck,
  problemOpened, offerForHomes, openedAhead, offerReminder, offerForCrew, interestAnswered, requestQuestion, demandShort, cardStill,
};

/** Staff: a home's bank money came after its crew, and so its visit, was deleted (./debits.js). */
const bankWithoutVisit = (debit) => team('Bank money for a visit that is gone', { id: null, title: 'A deleted Crew Day' }, { type: visit('problem_opened'), body: `${rules.formatReceipt(debit.cents)} arrived from a home's bank account, and its crew was deleted before. No payment holds it. Look for debit ${debit.id} at the bank and send the money where it belongs.` });
/** Staff: a home's bank took its money back before the visit was paid. Nothing goes on until they decide (./debits.js, decide). */
const bankTookBack = (day, debit) => team('A bank took a Crew Day payment back', day, { type: visit('problem_opened'), body: `${rules.formatReceipt(debit.cents)} for a home on ${day.title}. The visit isn't paid and nothing is charged. Decide whether the card pays or nobody does.` });
/** Staff, and the home where it can go on with its card: a bank payment that doesn't go on by itself (./debits.js, tell). Once. */
async function bankWaits(day, booking, debit, { canSwitch }) {
  const sum = rules.formatReceipt(debit.cents);
  await team('A Crew Day bank payment doesn\'t go on', day, { type: visit('problem_opened'), body: canSwitch ? `${sum} for a home on ${day.title} can't be asked from its bank account as the visit is now. Nothing is charged until the home goes back to its card. Its hold ends by itself, so look at it today.`
    : debit.reason === 'other_payer' ? `${sum} for a home on ${day.title} was to come from the bank account of somebody who no longer has this visit. No card is charged. Look at debit ${debit.id}, and settle the visit with the home.`
    : `${debit.state === 'settled' ? `${sum} arrived from the bank account of a home on ${day.title}, but the visit couldn't be marked paid.` : `The bank hasn't said what became of ${sum} for a home on ${day.title}.`} Nothing else is charged meanwhile. Look for debit ${debit.id} at the bank.` });
  if (canSwitch) await household(day, booking, { type: visit('card_problem'), title: 'Your bank account can\'t pay this visit', body: `Nothing was charged. Go back to your card on your visit's page, and it pays the ${sum} for ${day.title}.`, button: 'Go back to your card', key: `bank-waits:${debit.id}` })
    .catch((err) => logger.warn('crewDay.bank_waits_home', { bookingId: booking.id, error: err.message }));
}
/** To whoever connected a calendar, once: it isn't counted any more. Answers whether that stands now, written here or before. */
async function calendarOver(businessUserId, userId, { id, mark, label }) {
  await people([userId], { type: visit('problem'), title: `Your ${label} calendar isn't connected any more`, link: links.crewList({ business_user_id: businessUserId }), button: 'Open your Crew Days', mail: true,
    body: `${label} doesn't let Pantopus read it now. We deleted its busy times, so new visits can land on them. Open Calendars under your Crew Days to connect it again.`,
    key: `crew-day-calendar-over:${id}:${mark}`, why: 'You got this because you connected a calendar to Pantopus.' });
  const { count, error } = await supabaseAdmin.from('Notification').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('idempotency_key', `crew-day-calendar-over:${id}:${mark}:${userId}`);
  if (error) throw new Error(error.message);
  return count > 0;
}
/** To staff, once a day: a calendar can't be read because of something of ours. */
async function calendarKeys(provider, label) {
  const { data } = await supabaseAdmin.from('User').select('id').eq('role', 'admin');
  await notify((data || []).map((u) => String(u.id)), { type: visit('problem_opened'), title: `${label} calendars can't be read`, link: '/app/admin/crew-days', key: `crew-day-calendar-keys:${provider}:${new Date().toISOString().slice(0, 10)}`,
    body: `The reason is on our side: the client id, its secret, or the key that seals people's access. Nobody has to connect again and nothing was deleted. Look at docs/product/crew-day/calendars-setup.md.` });
}
Object.assign(module.exports, { calendarOver, calendarKeys, bankWithoutVisit, bankTookBack, bankWaits });
/** Staff: a credit that stays kept. Its home's bank didn't take it, and then takes no later one either (./creditBank.js), or no payment has enough left for it. */
const creditNotTaken = (day, credit, { noRoom = false } = {}) => team('A Crew Day credit couldn\'t go back', day, { type: visit('problem_opened'), body: `${noRoom ? `Money of a visit on ${day.title} went back already, so no payment has enough left for its ${rules.formatReceipt(credit.home_cents)} credit. It stays kept.` : `The bank of a home on ${day.title} didn't take ${rules.formatReceipt(credit.home_cents)} back, and it isn't sent again.`} Ask the home how it wants the money.` });
Object.assign(module.exports, { creditNotTaken });
