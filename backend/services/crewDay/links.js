'use strict';

/**
 * A guest's way back to a visit (docs/product/crew-day/README.md): the private link once more, and updates to another
 * email address.
 *
 *  - Asking for a link answers the same, and as fast, whether the address has a visit or not. What was found only shows in
 *    the mail that goes to that address.
 *  - The link it carries is a new one. The old one ends when the new one is opened, which takes the mailbox: nobody who only
 *    knows the address can cut a guest off.
 *  - A link ends some time after its visit is over (./linkEnd.js). A visit of any age gets a new one here.
 *  - Another address is proven with a code before it is used. From then on the old link is off, and the old address is told.
 *  - The code is bound to the address it went to. It lives in the columns the first proof used, which are free since then.
 *  - Whether a home is the crew's own customer keeps going by the address its visit began with (`firstAddress`): a change of
 *    address never changes what anybody pays.
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const rules = require('./rules');
const store = require('./store');
const guests = require('./guests');
const linkEnd = require('./linkEnd');

const { CrewDayError } = rules;
const nowIso = () => new Date().toISOString();
const DAY_MS = 24 * 60 * 60 * 1000;
const MAILS_AT_ONCE = 5;
const LINK_WAIT_MS = 10 * 60 * 1000;
const LINKS_A_DAY = 5;

const ANSWER = { title: 'Check your email', text: 'If a visit uses this email, its private link is on its way. It can take a few minutes.' };

// ── The private link once more ─────────────────────────────────

/** Whether this address may be written to now. Of two that ask at once, one is. */
async function mayMail(anchor, ids) {
  const { data: mine, error } = await supabaseAdmin.from('CrewDayEvent').insert({ crew_day_id: anchor.crew_day_id, booking_id: anchor.id, actor_role: 'household', kind: 'link_again', data: {}, visible_to: 'operator' })
    .select('id').single();
  if (error) throw store.unavailable('link_again', error);
  const { data, error: unread } = await supabaseAdmin.from('CrewDayEvent').select('id, created_at').in('booking_id', ids).eq('kind', 'link_again').gte('created_at', new Date(Date.now() - DAY_MS).toISOString())
    .order('created_at').order('id').limit(100);
  if (unread) throw store.unavailable('link_again', unread);
  // Those that sent nothing don't count: each is measured against the last one that did.
  let last = null;
  let sent = 0;
  let allowed = false;
  for (const one of data || []) {
    const goes = sent < LINKS_A_DAY && (last === null || Date.parse(one.created_at) - last >= LINK_WAIT_MS);
    if (goes) { last = Date.parse(one.created_at); sent += 1; }
    if (one.id === mine.id) allowed = goes;
  }
  if (!allowed) await supabaseAdmin.from('CrewDayEvent').delete().eq('id', mine.id);
  return allowed;
}

async function mailLinks(email) {
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').select('*').eq('contact_email', email).not('status', 'in', '(unverified,cancelled,declined)')
    .order('service_date', { ascending: false }).limit(50);
  if (error) throw store.unavailable('link_again', error);
  const today = new Date().toISOString().slice(0, 10);
  // What is still to come first, the soonest first; then what is over, the latest first.
  const visits = [...(data || []).filter((b) => b.service_date >= today).reverse(), ...(data || []).filter((b) => b.service_date < today)];
  if (!visits.length || !await mayMail(visits[0], visits.map((b) => b.id))) return;
  const days = await store.daysById(visits.map((b) => b.crew_day_id));
  for (const booking of visits.slice(0, MAILS_AT_ONCE)) {
    const day = days.get(String(booking.crew_day_id));
    if (day) await require('./notices').linkAgain(day, booking); // eslint-disable-line no-await-in-loop -- a few
  }
}

/** POST /link-again { email }. The lookup begins after the answer, so nothing about it shows in the time it takes. */
function again(body = {}) {
  const email = guests.emailFrom(body);
  setImmediate(() => mailLinks(email).catch((err) => logger.warn('crewDay.link_again_failed', { error: err.message })));
  return ANSWER;
}

/** POST /visits/:id/link-again: from the visit itself. */
async function againFor(booking, day) {
  if (booking.household_user_id) throw notAGuest();
  if (!await mayMail(booking, [booking.id])) throw new CrewDayError(429, 'CODE_JUST_SENT', 'We just sent it. Check your email, or try again in a few minutes.');
  await require('./notices').linkAgain(day, booking);
  return booking;
}

// ── Another address ────────────────────────────────────────────

const notAGuest = () => new CrewDayError(409, 'NOT_A_GUEST', 'Updates go to the email of your account. You can change it in your settings.');
const codeIsOut = (booking) => Boolean(booking.code_hash) && booking.status !== 'unverified' && Date.parse(booking.code_expires_at) > Date.now();
const lastAsked = async (bookingId) => {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('data').eq('booking_id', bookingId).eq('kind', 'email_code').order('created_at', { ascending: false }).limit(1);
  if (error) throw store.unavailable('email_change', error);
  return data?.[0]?.data?.email || null;
};
/** "d•••@example.com" */
const masked = (email) => String(email || '').replace(/^(.)[^@]*@/, '$1•••@');

/** An address somebody typed is kept only while its code can still prove it: a day at most. */
async function forgetUnproven(which = (q) => q.lt('created_at', new Date(Date.now() - DAY_MS).toISOString())) {
  const { error } = await which(supabaseAdmin.from('CrewDayEvent').delete().eq('kind', 'email_code'));
  if (error) logger.warn('crewDay.unproven_address_kept', { error: error.message });
}

/** The change under way, for the household's own page: { email_text, expires_text, resend_seconds } or null. */
async function pending(booking, day) {
  if (booking.household_user_id || !codeIsOut(booking)) return null;
  const email = await lastAsked(booking.id);
  return email && { email_text: masked(email), expires_text: rules.formatDeadline(booking.code_expires_at, day.timezone),
    resend_seconds: Math.max(0, Math.ceil(guests.RESEND_SECONDS - (Date.now() - Date.parse(booking.code_sent_at)) / 1000)) };
}

/** POST /visits/:id/email { email }: a code goes there. The address in use stays until it is typed. */
async function askEmail(booking, day, body = {}) {
  if (booking.household_user_id) throw notAGuest();
  const email = guests.emailFrom(body);
  if (email === booking.contact_email) throw new CrewDayError(422, 'VALIDATION', 'Updates already go to this address.', { field: 'email' });
  const wait = booking.code_hash && booking.code_sent_at ? guests.RESEND_SECONDS - (Date.now() - Date.parse(booking.code_sent_at)) / 1000 : 0;
  if (wait > 0) throw new CrewDayError(429, 'CODE_JUST_SENT', 'We just sent a code. Check that email, or try again in half a minute.', { retry_after_seconds: Math.ceil(wait) });
  // A proof that was finished left no code; one that wasn't counts on for a day, whatever address comes next.
  const goesOn = Boolean(booking.code_hash) && Date.now() - Date.parse(booking.code_sent_at) < DAY_MS;
  if (goesOn && (booking.code_sends >= guests.CODES_PER_REQUEST || booking.code_attempts >= guests.CODE_TRIES)) throw new CrewDayError(429, 'CODE_LOCKED', 'That was too many tries. Please try again tomorrow.');
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const now = Date.now();
  let query = supabaseAdmin.from('CrewDayBooking').update({ code_hash: guests.hashCode(booking, code, email), code_sent_at: new Date(now).toISOString(), code_expires_at: new Date(now + guests.CODE_MINUTES * 60 * 1000).toISOString(),
    code_sends: goesOn ? booking.code_sends + 1 : 1, code_attempts: goesOn ? booking.code_attempts : 0, updated_at: new Date(now).toISOString() })
    .eq('id', booking.id).is('household_user_id', null).eq('link_version', booking.link_version);
  query = booking.code_hash ? query.eq('code_hash', booking.code_hash) : query.is('code_hash', null);
  const { data: asked, error } = await query.select('*').maybeSingle();
  if (error || !asked) throw new CrewDayError(error ? 503 : 409, error ? 'UNAVAILABLE' : 'CHANGED', error ? "We couldn't send the code. Please try again in a moment." : 'This visit just changed. Refresh and try again.');
  await forgetUnproven((q) => q.eq('booking_id', booking.id)).catch(() => {});
  const { error: unsaved } = await supabaseAdmin.from('CrewDayEvent').insert({ crew_day_id: day.id, booking_id: booking.id, actor_role: 'household', kind: 'email_code', data: { email }, visible_to: 'operator' });
  const sent = !unsaved && await require('./notices').emailCode(day, email, code, guests.CODE_MINUTES);
  if (!sent) {
    // No code is out: another try may follow at once, and it counts all the same.
    await supabaseAdmin.from('CrewDayBooking').update({ code_expires_at: nowIso(), code_sent_at: new Date(now - guests.RESEND_SECONDS * 1000).toISOString() }).eq('id', booking.id).eq('code_hash', asked.code_hash);
    throw new CrewDayError(503, 'EMAIL_NOT_SENT', "We couldn't send the code. Check the email address and try again.", { field: 'email' });
  }
  return asked;
}

/** POST /visits/:id/email-code { code }: the address is theirs. Every link sent before is off, and both addresses are told. */
async function confirmEmail(booking, day, body = {}) {
  if (booking.household_user_id) throw notAGuest();
  if (!codeIsOut(booking)) throw new CrewDayError(410, 'CODE_EXPIRED', 'That code has expired. Send a new one.');
  if (booking.code_attempts >= guests.CODE_TRIES) throw new CrewDayError(429, 'CODE_LOCKED', 'That was too many tries. Please try again tomorrow.');
  const code = String(body.code || '').replace(/\D/g, '');
  // Counted before it is compared, so guesses at once can't share one count.
  const { data: counted, error } = await supabaseAdmin.from('CrewDayBooking').update({ code_attempts: booking.code_attempts + 1 }).eq('id', booking.id).eq('code_hash', booking.code_hash)
    .eq('code_attempts', booking.code_attempts).select('*').maybeSingle();
  if (error || !counted) throw new CrewDayError(409, 'CHANGED', 'Please try that again.');
  const email = await lastAsked(booking.id);
  if (!email || code.length !== 6 || !guests.same(booking.code_hash, guests.hashCode(booking, code, email))) throw new CrewDayError(422, 'CODE_WRONG', "That isn't the code we sent. Check the newest email.", { field: 'code' });
  // On record before it counts: what the crew pays goes on by the first address.
  const { data: noted, error: unsaved } = await supabaseAdmin.from('CrewDayEvent').insert({ crew_day_id: day.id, booking_id: booking.id, actor_role: 'household', kind: 'email_changed', data: { from: booking.contact_email, to: email }, visible_to: 'operator' })
    .select('id').single();
  if (unsaved) throw store.unavailable('email_change', unsaved);
  const { data: moved, error: refused } = await supabaseAdmin.from('CrewDayBooking').update({ contact_email: email, contact_verified_at: nowIso(), link_version: guests.pastEveryLink(booking), code_hash: null, code_expires_at: null, updated_at: nowIso() })
    .eq('id', booking.id).is('household_user_id', null).eq('link_version', booking.link_version).eq('code_hash', booking.code_hash).select('*').maybeSingle();
  if (refused || !moved) {
    await supabaseAdmin.from('CrewDayEvent').delete().eq('id', noted.id);
    if (refused?.code === '23505') throw new CrewDayError(409, 'ALREADY_BOOKED', 'That address already has a question open on this Crew Day. Use another one, or go on from its own email.', { field: 'email' });
    throw refused ? store.unavailable('email_change', refused) : new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
  }
  await forgetUnproven((q) => q.eq('booking_id', booking.id)).catch(() => {});
  await linkEnd.noteSent(moved, moved.link_version).catch((err) => logger.warn('crewDay.link_sent_unsaved', { error: err.message }));
  await require('./notices').emailChanged(day, moved, booking.contact_email).catch(() => {});
  return moved;
}

/** The address a guest's visit began with: what the crew pays goes by it, whatever address updates go to now. */
async function firstAddress(booking) {
  // Nothing was ever changed on the first link.
  if (booking.link_version <= 1) return booking.contact_email;
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('data').eq('booking_id', booking.id).eq('kind', 'email_changed').order('created_at').limit(1);
  if (error) throw store.unavailable('first_address', error);
  return data?.[0]?.data?.from || booking.contact_email;
}

module.exports = { again, againFor, askEmail, confirmEmail, pending, masked, firstAddress, forgetUnproven };
