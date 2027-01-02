'use strict';

/**
 * A household without an account on a street day: known by an email address it proved with a code, and let in by a
 * private link.
 *
 *  - The link's token is made from the booking, its link number and the server's key, so every email can carry the same
 *    one and nothing secret is stored. Raising `link_version` closes every link sent before.
 *  - A link asked for again is made from the next number. Opening it raises the number, so the old link ends then and not when
 *    somebody who only knows the address asks. Whatever else raises the number passes over a link that is still on its way.
 *  - The code is six digits and lasts ten minutes. A request takes six tries in all, however many codes it was sent, and
 *    an email address is sent a dozen codes a day at most. Only a keyed hash of a code is kept.
 *  - No answer says whether an address or an email already has something on the day until the code has been typed.
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const rules = require('./rules');

const { CrewDayError } = rules;
const TOKEN = /^([0-9a-f]{32})([A-Za-z0-9_-]{43})$/;
const EMAIL = /^[^\s@<>"',;:()\\[\]]+@[^\s@<>"',;:()\\[\]]+\.[^\s@<>"',;:()\\[\]]{2,}$/;
const CODE_MINUTES = 10;
const CODE_TRIES = 6;
const RESEND_SECONDS = 30;
// New requests one email address can start in a day, on every street day together.
const STARTS_PER_EMAIL = 10;
// Codes one request can be sent, and one email address in a day.
const CODES_PER_REQUEST = 5;
const CODES_PER_EMAIL = 12;

function keys() {
  const all = [String(process.env.BOOKING_MANAGE_TOKEN_SECRET || '').trim(), process.env.SUPABASE_SERVICE_ROLE_KEY].filter(Boolean);
  if (!all.length) throw new Error('No key to make a private link with');
  return all;
}
const sign = (key, text) => crypto.createHmac('sha256', key).update(text).digest('base64url');
/** A link in an email that does one thing, `purpose`, and opens no visit. */
const purposeText = (purpose, id) => `pantopus:crew-day-${purpose}:v1:${id}`;
const STOPS = ['hear', 'season'];
const same = (a, b) => {
  const [x, y] = [Buffer.from(String(a)), Buffer.from(String(b))];
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
/** The marks by which a crew's ratings tell the same guest again (./guestRating.js), the one for new ones first. Nobody without the key can try addresses against one. */
const guestMarks = (businessId, who) => keys().map((key) => crypto.createHmac('sha256', key).update(`pantopus:crew-day-guest:v1:${businessId}:${String(who).toLowerCase()}`).digest('hex').slice(0, 24));
/** The signs by which a photo's name tells its sender again (./photos.js), the one for new photos first. */
const photoSigns = (id, sender) => keys().map((key) => crypto.createHmac('sha256', key).update(`pantopus:crew-day-photo:v1:${id}:${sender}`).digest('hex').slice(0, 24));
/** A visit's place for the money side, which never sees the address: the same while the address is the same, and nobody without the server's key can test an address against it. */
const placeMark = (b) => crypto.createHmac('sha256', keys()[0]).update(`pantopus:crew-day-place:v1:${b.id}:${JSON.stringify([b.home_id, b.address_key, b.address_line, b.address_city, b.address_state, b.address_zip, b.latitude, b.longitude])}`).digest('hex');
const linkText = (booking) => `pantopus:crew-day-link:v1:${booking.id}:${booking.link_version}`;

/** The private link's token: the booking's id, then its signature. */
function tokenFor(booking) {
  return `${String(booking.id).replace(/-/g, '')}${sign(keys()[0], linkText(booking))}`;
}

/** The household's own page: by the private link for a guest, in the app for an account. */
function pagePath(booking) {
  return booking.household_user_id ? `/app/crew-days/bookings/${booking.id}` : `/crew-day/visit/${tokenFor(booking)}`;
}
const withNext = (booking) => ({ ...booking, link_version: booking.link_version + 1 });
/** Past every link that exists, one still on its way included. */
const pastEveryLink = (booking) => booking.link_version + 2;

/** The booking id a token names (not yet proven), or null. */
function idIn(token) {
  const m = TOKEN.exec(String(token || ''));
  return m ? m[1].replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5') : null;
}

const tokenOf = (purpose, booking) => `${String(booking.id).replace(/-/g, '')}${sign(keys()[0], purposeText(purpose, booking.id))}`;
/** The booking such a token is for, proven, or null. */
function idFor(purpose, token) {
  const id = idIn(token);
  return id && keys().some((key) => same(String(token).slice(32), sign(key, purposeText(purpose, id)))) ? id : null;
}

/** The booking whose emails a token stops, whichever they are, or null. */
const stopsFor = (token) => STOPS.map((purpose) => idFor(purpose, token)).find(Boolean) || null;

/** Whether a token opens this booking now. */
function opens(booking, token) {
  const m = TOKEN.exec(String(token || ''));
  return Boolean(m && booking && idIn(token) === booking.id && keys().some((key) => same(m[2], sign(key, linkText(booking)))));
}

/** The link asked for again, opened for the first time: from now on it is the only one. Answers the booking as it is then, or null. */
async function startNext(booking, token) {
  if (!booking || booking.household_user_id || !opens(withNext(booking), token)) return null;
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').update({ link_version: booking.link_version + 1 }).eq('id', booking.id).eq('link_version', booking.link_version).is('household_user_id', null).select('*').maybeSingle();
  if (error) throw new CrewDayError(503, 'UNAVAILABLE', "We couldn't open your visit. Please try again in a moment.");
  if (data) return data;
  // Opened twice at once: the other one was first.
  const { data: now } = await supabaseAdmin.from('CrewDayBooking').select('*').eq('id', booking.id).maybeSingle();
  return opens(now, token) && !now.household_user_id ? now : null;
}

/** What a link that no longer opens its visit says to whoever really had it, or null: then nothing is said at all. */
function closed(booking, token) {
  const m = TOKEN.exec(String(token || ''));
  if (!m || !booking || idIn(token) !== booking.id) return null;
  for (let version = booking.link_version; version >= 1; version -= 1) {
    const was = { ...booking, link_version: version };
    if (keys().some((key) => same(m[2], sign(key, linkText(was))))) {
      return booking.household_user_id ? new CrewDayError(410, 'LINK_IN_ACCOUNT', 'This visit is in an account now. Sign in to open it.', { title: 'This visit is in an account now' })
        : new CrewDayError(410, 'LINK_OFF', 'This link no longer works. Ask for a new one.', { title: 'This link no longer works' });
    }
  }
  return null;
}

function emailFrom(body = {}, words = 'Enter an email address, like you@example.com.') {
  const email = String(body.email || '').trim().toLowerCase();
  if (email.length > 320 || !EMAIL.test(email)) throw new CrewDayError(422, 'VALIDATION', words, { field: 'email' });
  return email;
}

/** A new name and email address as a guest typed them. */
function contactFrom(body = {}) {
  const email = emailFrom(body, 'Enter the email address the crew can answer you at.');
  // eslint-disable-next-line no-control-regex
  const name = String(body.name || '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!name) throw new CrewDayError(422, 'VALIDATION', 'Enter your name.', { field: 'name' });
  return { email, name };
}

async function checkStarts(email) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count, error } = await supabaseAdmin.from('CrewDayBooking').select('id', { count: 'exact', head: true })
    .eq('contact_email', email).gt('created_at', since);
  if (error) throw new CrewDayError(503, 'UNAVAILABLE', "We couldn't start your request. Please try again in a moment.");
  if ((count || 0) >= STARTS_PER_EMAIL) {
    throw new CrewDayError(429, 'TOO_MANY_REQUESTS', 'That is a lot of requests for one day. Please try again tomorrow.');
  }
}

/** `email`: a code that proves another address is worth nothing for any other. */
const hashCode = (booking, code, email = null) => crypto.createHmac('sha256', keys()[0]).update(`pantopus:crew-day-code:v1:${booking.id}:${code}${email ? `:${email}` : ''}`).digest('hex');

/** Emails a fresh code for a request that hasn't been proven. Throws when it can't go out. */
async function sendCode(booking, day) {
  const wait = booking.code_sent_at ? RESEND_SECONDS - (Date.now() - Date.parse(booking.code_sent_at)) / 1000 : 0;
  if (wait > 0) {
    throw new CrewDayError(429, 'CODE_JUST_SENT', 'We just sent a code. Check your email, or try again in half a minute.',
      { retry_after_seconds: Math.ceil(wait) });
  }
  if (booking.code_attempts >= CODE_TRIES || booking.code_sends >= CODES_PER_REQUEST) throw new CrewDayError(429, 'CODE_LOCKED', 'That was too many tries. Go back and send your request again.');
  const { data: today, error: unread } = await supabaseAdmin.from('CrewDayBooking').select('code_sends').eq('contact_email', booking.contact_email)
    .gt('created_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
  if (unread) throw new CrewDayError(503, 'UNAVAILABLE', "We couldn't send your code. Please try again in a moment.");
  if (today.reduce((sum, b) => sum + (b.code_sends || 0), 0) >= CODES_PER_EMAIL) throw new CrewDayError(429, 'TOO_MANY_REQUESTS', 'We sent this address a lot of codes today. Please try again tomorrow.');
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const now = Date.now();
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').update({
    code_hash: hashCode(booking, code), code_sent_at: new Date(now).toISOString(),
    code_expires_at: new Date(now + CODE_MINUTES * 60 * 1000).toISOString(), code_sends: (booking.code_sends || 0) + 1, updated_at: new Date(now).toISOString(),
  }).eq('id', booking.id).eq('status', 'unverified').eq('code_sends', booking.code_sends || 0).select('*').maybeSingle();
  if (error || !data) throw new CrewDayError(503, 'UNAVAILABLE', "We couldn't send your code. Please try again in a moment.");
  const sent = await require('../emailService').sendCrewDayCodeEmail({ toEmail: booking.contact_email, code, title: day.title, minutes: CODE_MINUTES });
  if (!sent?.success) {
    await supabaseAdmin.from('CrewDayBooking').update({ code_sent_at: null }).eq('id', booking.id);
    throw new CrewDayError(503, 'EMAIL_NOT_SENT', "We couldn't send your code. Check the email address and try again.", { field: 'email' });
  }
  return data;
}

/** Checks a typed code. Each try is counted before it is compared, so guesses at once can't share one count. */
async function checkCode(booking, typed) {
  const code = String(typed || '').replace(/\D/g, '');
  const gone = () => new CrewDayError(410, 'CODE_EXPIRED', 'That code has expired. Send a new one.');
  if (!booking.code_hash || !booking.code_expires_at || Date.parse(booking.code_expires_at) <= Date.now()) throw gone();
  if (booking.code_attempts >= CODE_TRIES) throw new CrewDayError(429, 'CODE_LOCKED', 'Too many tries. Go back and send your request again.');
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').update({ code_attempts: booking.code_attempts + 1 })
    .eq('id', booking.id).eq('status', 'unverified').eq('code_attempts', booking.code_attempts).select('id').maybeSingle();
  if (error || !data) throw new CrewDayError(409, 'CHANGED', 'Please try that again.');
  if (code.length !== 6 || !same(booking.code_hash, hashCode(booking, code))) {
    throw new CrewDayError(422, 'CODE_WRONG', "That isn't the code we sent. Check the newest email.", { field: 'code' });
  }
}

/** The guest's email account id on Stripe, made once for a booking. */
async function customerFor(booking) {
  if (booking.card_customer_id) return booking.card_customer_id;
  const customerId = await require('../../stripe/stripeService')._guestCustomer({ ref: `crew-day-${booking.id}`,
    email: booking.contact_email, name: booking.contact_name });
  const { error } = await supabaseAdmin.from('CrewDayBooking').update({ card_customer_id: customerId }).eq('id', booking.id).is('card_customer_id', null);
  if (error) {
    logger.error('crewDay.guest_customer_not_saved', { bookingId: booking.id, error: error.message });
    throw new CrewDayError(503, 'UNAVAILABLE', "We couldn't open the card form. Please try again.");
  }
  return customerId;
}

/**
 * Stripe refused this guest's customer: the one to go on with, or null while that isn't certain (../../stripe/stripeService.js, replaceGoneGuestCustomer). Two at once get the same one. It takes the place of
 * the one that was refused only, and the card that was saved to that one goes in the same write: it is gone at Stripe too. While a hold stands, a bill is open or its bank is still asked about one, its card stays named, as what it was asked with.
 * Nothing changes while a card of this visit is being asked.
 */
async function customerAfter(booking) {
  const was = booking.card_customer_id;
  if (!was) return null;
  const next = await require('../../stripe/stripeService').replaceGoneGuestCustomer(was, { ref: `crew-day-${booking.id}`, email: booking.contact_email, name: booking.contact_name });
  if (!next) return null;
  const money = require('./money');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only when something else changed the visit */
    const now = await money.readBooking(booking.id);
    if (!now) return null;
    if (now.card_customer_id !== was) return now.card_customer_id;
    if (money.claimLive(now.hold_claimed_at) || money.claimLive(now.charge_claimed_at)) return null;
    const stands = Boolean(now.invoice_id) || now.hold_state === 'placed' || Boolean(now.proposal?.letting_go || now.proposal?.late_holds);
    const done = await money.patch(now.id, { card_customer_id: next, ...(stands ? {} : { payment_method_id: null, card_brand: null, card_last4: null }) }, (q) => money.asRead(now)(q.eq('card_customer_id', was)));
    if (done) return done.card_customer_id;
    /* eslint-enable no-await-in-loop */
  }
  return null;
}

/**
 * Someone who booked as a guest signs in with the same proven email address: their bookings move into their account.
 * The private link closes (the page is in the account now); the card stays the one they approved.
 */
async function claim(booking, user) {
  if (booking.household_user_id) {
    if (String(booking.household_user_id) === String(user.id)) return booking;
    throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that booking.");
  }
  const { data: account } = await supabaseAdmin.from('User').select('id, email').eq('id', user.id).maybeSingle();
  if (!account?.email || account.email.trim().toLowerCase() !== booking.contact_email) {
    throw new CrewDayError(409, 'OTHER_EMAIL', `Sign in with ${booking.contact_email} to keep this visit in your account.`);
  }
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').update({ household_user_id: user.id,
    link_version: pastEveryLink(booking), updated_at: new Date().toISOString() })
    .eq('id', booking.id).is('household_user_id', null).select('*').maybeSingle();
  if (error?.code === '23505') throw new CrewDayError(409, 'ALREADY_BOOKED', 'Your account already has a question open on this Crew Day.');
  if (error || !data) throw new CrewDayError(503, 'UNAVAILABLE', "We couldn't save this visit to your account. Please try again.");
  return data;
}

/** Whether the receipt of a visit that paid as a guest is in the household's account; it is put there once. */
async function keepReceipt(booking) {
  if (!booking.household_user_id) return false;
  const { data: invoice } = await supabaseAdmin.from('BusinessInvoice').select('recipient_user_id, guest_token_hash').eq('id', booking.invoice_id).maybeSingle();
  if (!invoice) return false;
  if (invoice.recipient_user_id) return String(invoice.recipient_user_id) === String(booking.household_user_id);
  const { data, error } = await supabaseAdmin.rpc('claim_guest_purchase', { p_kind: 'invoice', p_id: booking.invoice_id, p_user_id: booking.household_user_id, p_token_hash: invoice.guest_token_hash });
  return !error && data?.ok === true;
}

module.exports = { placeMark, guestMarks, photoSigns, tokenOf, idFor, stopsFor, tokenFor, pagePath, withNext, pastEveryLink, startNext, idIn, opens, closed, same, hashCode, emailFrom, contactFrom, checkStarts, sendCode, checkCode, customerFor, customerAfter, claim, keepReceipt, RESEND_SECONDS, CODE_TRIES, CODE_MINUTES, CODES_PER_REQUEST };
