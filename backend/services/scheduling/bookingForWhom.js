'use strict';

/**
 * Who a booking is for, when that isn't the person who books: a child, or a pet. A business's service asks it (EventType.asks_for); the
 * booker's answer is sealed as a whole into Booking.for_whom, and this file alone seals and opens it.
 *
 *  - Two people ever read it: who wrote it, until it is deleted; and the person who does the visit, while they are assigned to it and on the
 *    team, from the business's yes until the visit is over. Nobody else, the business's managers included. Each look checks all of it anew.
 *  - It is in no list, roster, search, notice, calendar entry, statement, export, log or model input: `withoutForWhom` takes even the sealed
 *    text out of every answer the server gives (middleware in app.js).
 *  - Only the age range, the kinds asked for and the yes decide anything. The note decides nothing and is quoted nowhere.
 *  - Without the key nobody can name somebody, and everybody can still book: the service says so before they type.
 *  - Off until BOOKING_FOR_WHOM=1. Deleted by the database: 30 days after the visit, at once when it is cancelled or the account goes
 *    (migration 20261231130760).
 */

const { isDeepStrictEqual } = require('node:util');
const Joi = require('joi');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { getActiveMembership } = require('../../utils/businessPermissions');
const { schedulingOn } = require('./schedulingShared');

const SEAL = require('../dispatch/sealing').forPurpose('booking_for_whom');
const OPEN = ['pending', 'confirmed'];
const COLUMNS = 'id, owner_type, owner_id, event_type_id, host_user_id, invitee_user_id, cohost_of_booking_id, status, start_at, end_at, for_whom';

const on = () => schedulingOn() && process.env.BOOKING_FOR_WHOM === '1';
const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });

// The wording a guardian says yes to. A new wording gets a new name, so that what was agreed to stays known.
const GUARDIAN = {
  version: 'guardian-1',
  agree: "I'm [name]'s parent or legal guardian. I say yes to [name] taking part, and to the person who runs this seeing [name]'s first name and age for it.",
  under: "Only the person who runs this visit sees it. Please don't write medical details. Pantopus deletes it 30 days after the visit. You can change or remove it until the visit begins.",
  photos: 'May photos be taken of [name] during the visit?',
};
const UNAVAILABLE = "You can book now, but we can't keep details about who it's for right now. Please tell the business yourself.";

// ---------- what a service asks ----------

const line = (max) => Joi.string().trim().min(1).max(max);
/** As the business sets it. `null` asks nothing. */
const asksSchema = Joi.alternatives().try(
  Joi.object({
    who: Joi.string().valid('child').required(),
    min_age: Joi.number().integer().min(0).max(17).required(),
    max_age: Joi.number().integer().min(Joi.ref('min_age')).max(17).required(),
    photos: Joi.boolean().default(false),
  }),
  Joi.object({
    who: Joi.string().valid('pet').required(),
    species: Joi.array().items(line(30)).max(10).unique().default([]),
    sizes: Joi.array().items(line(30)).max(6).unique().default([]),
    rabies: Joi.boolean().default(false),
  }),
).allow(null);

/** What a business may save for a service of its own. Throws when it isn't open yet. */
function assertMayAsk(ownerType, asks) {
  if (asks === undefined || asks === null) return;
  if (!on() || ownerType !== 'business') throw fail(409, 'NOT_AVAILABLE', "Asking who a booking is for isn't available yet.");
}

/** What the booking form asks, for anyone; null when it asks nothing. */
function asked(eventType) {
  const asks = eventType?.asks_for;
  if (!on() || eventType.owner_type !== 'business' || !asks) return null;
  const available = SEAL.configured();
  return { ...asks, required: available && asks.who === 'child', available, ...(available ? {} : { unavailable_text: UNAVAILABLE }),
    ...(asks.who === 'child' ? { words: GUARDIAN } : {}) };
}

// ---------- what the booker answers ----------

/** The shape alone; what fits the service is `checked`. Its values never come back in a refusal (routes: validate's `hide`). */
const answerSchema = Joi.object({
  who: Joi.string().valid('child', 'pet').required(),
  name: line(40).required(),
  age: Joi.number().integer().min(0).max(17),
  photos: Joi.boolean(),
  agreed: Joi.string().max(40),
  species: line(30),
  size: line(30),
  rabies: Joi.boolean(),
  note: Joi.string().trim().max(300).allow('', null),
});

/** What is kept of an answer. Throws what the booker reads when it doesn't fit what the service asks. */
function checked(asks, answer, userId) {
  if (answer.who !== asks.who) throw fail(409, 'FOR_WHOM_CHANGED', 'What this service asks has changed. Please look at it again.');
  const kept = { who: asks.who, name: answer.name, note: answer.note || null };
  if (asks.who === 'child') {
    if (answer.age === undefined) throw fail(422, 'FOR_WHOM_AGE', 'Say how old they will be that day.');
    if (answer.age < asks.min_age || answer.age > asks.max_age) {
      throw fail(422, 'FOR_WHOM_AGE', asks.min_age === asks.max_age ? `This is for age ${asks.min_age}.` : `This is for ages ${asks.min_age} to ${asks.max_age}.`);
    }
    if (!answer.agreed) throw fail(422, 'FOR_WHOM_YES', 'A parent or legal guardian has to say yes first.');
    if (answer.agreed !== GUARDIAN.version) throw fail(409, 'FOR_WHOM_CHANGED', 'The wording has changed. Please read it again.');
    if (asks.photos && answer.photos === undefined) throw fail(422, 'FOR_WHOM_PHOTOS', 'Say whether photos may be taken.');
    // Nobody asked about photos: then the answer is no.
    return { ...kept, age: answer.age, photos: asks.photos ? answer.photos : false, yes: { by: userId, at: new Date().toISOString(), words: GUARDIAN.version } };
  }
  const among = (list, value) => list.some((one) => one.toLowerCase() === String(value || '').toLowerCase());
  if (asks.species.length && !among(asks.species, answer.species)) throw fail(422, 'FOR_WHOM_PET', `This is for: ${asks.species.join(', ')}.`);
  if (asks.sizes.length && !among(asks.sizes, answer.size)) throw fail(422, 'FOR_WHOM_PET', `Say which size: ${asks.sizes.join(', ')}.`);
  if (asks.rabies && answer.rabies !== true) throw fail(422, 'FOR_WHOM_PET', 'A current rabies shot is needed for this.');
  return { ...kept, species: answer.species || null, size: answer.size || null, rabies: asks.rabies ? true : null };
}

const sealed = (kept, bookingId) => ({ sealed: SEAL.seal(JSON.stringify(kept), bookingId) });

/** What a booking says, or null: also for one that no key here opens. */
function opened(booking) {
  if (!booking?.for_whom?.sealed) return null;
  const text = SEAL.open(booking.for_whom.sealed, booking.id);
  if (text === null) logger.warn('bookingForWhom.unopened', { bookingId: booking.id });
  return text === null ? null : JSON.parse(text);
}

/**
 * For a booking about to be made: what to store on it, or null. Throws what the booker reads. A child is booked by somebody signed in, who
 * can take it back; without the key everybody books and nothing is kept.
 */
function forBooking(eventType, answer, { userId, bookingId }) {
  const asks = asked(eventType);
  if (!asks || !asks.available) return null;
  if (!answer && !asks.required) return null;
  if (!userId) throw fail(403, 'FOR_WHOM_SIGN_IN', asks.who === 'child' ? 'Sign in to book for a child.' : "Sign in to add who it's for, or book without it.");
  if (!answer) throw fail(422, 'FOR_WHOM_NEEDED', "Say who it's for.");
  return sealed(checked(asks, answer, userId), bookingId);
}

/** Whether a booking has to belong to the account that makes it: only somebody signed in can change or take back what they said. */
const needsAccount = (eventType, answer) => { const asks = asked(eventType); return Boolean(asks?.available && (asks.required || answer)); };

/** Back from the payment with other details: what to store instead, or null when nothing changed. */
function again(booking, eventType, answer) {
  const asks = answer && booking.invitee_user_id ? asked(eventType) : null;
  if (!asks?.available) return null;
  const was = opened(booking);
  const kept = checked(asks, answer, booking.invitee_user_id);
  return was && isDeepStrictEqual({ ...was, yes: null }, { ...kept, yes: null }) ? null : sealed(kept, booking.id);
}

/** For the answer to a booking: what was sent about somebody isn't always kept (no key, or the service asks nothing any more). Never silent. */
const notKept = (answer, booking) => (answer && on() && !booking.for_whom
  ? { for_whom_text: "You're booked, but we couldn't keep the details about who it's for. Please tell the business yourself." } : {});

/** A second child at the same time isn't the same booking sent twice: one account has one place at a time. */
function assertSamePerson(booking, answer) {
  const was = answer && on() ? opened(booking) : null;
  if (was && (was.who !== answer.who || was.name.toLowerCase() !== answer.name.toLowerCase())) {
    throw fail(409, 'FOR_WHOM_SECOND', `You already have a place at this time, for somebody else. To bring ${answer.who === 'child' ? 'another child' : 'another pet'}, ask the business.`);
  }
}

// ---------- reading and changing it ----------

const missing = () => fail(404, 'NOT_FOUND', "We couldn't find that booking.");
async function readBooking(id) {
  const { data, error } = await supabaseAdmin.from('Booking').select(COLUMNS).eq('id', id).maybeSingle();
  if (error) throw error;
  if (!on() || !data || data.owner_type !== 'business' || data.cohost_of_booking_id) throw missing();
  return data;
}

async function typeOf(booking) {
  const { data, error } = await supabaseAdmin.from('EventType').select('owner_type, asks_for').eq('id', booking.event_type_id).maybeSingle();
  if (error) throw error;
  return data;
}

/** Whether this person does the visit: assigned to it now, alone or with others, and on the team now. */
async function doesIt(booking, userId) {
  if (booking.status !== 'confirmed' || Date.parse(booking.end_at) <= Date.now()) return false;
  if (booking.host_user_id !== userId) {
    const { data, error } = await supabaseAdmin.from('Booking').select('id').eq('cohost_of_booking_id', booking.id)
      .eq('host_user_id', userId).eq('status', 'confirmed').limit(1);
    if (error) throw error;
    if (!data.length) return false;
  }
  return Boolean(await getActiveMembership(booking.owner_id, userId, { throwOnError: true }));
}

const canChange = (booking) => OPEN.includes(booking.status) && Date.parse(booking.start_at) > Date.now();

/** For who wrote it, and for who does the visit: then the answer about photos comes first. Everyone else gets what a missing booking gets. */
async function read(id, userId) {
  const booking = await readBooking(id);
  if (booking.invitee_user_id === userId) {
    return { role: 'booker', for_whom: opened(booking), asks: asked(await typeOf(booking)), can_change: canChange(booking) && SEAL.configured() };
  }
  if (!(await doesIt(booking, userId))) throw missing();
  const said = opened(booking);
  if (!said) return { role: 'host', for_whom: null, text: 'Not given.' };
  const { yes, ...about } = said;
  return {
    role: 'host',
    ...(said.who === 'child' ? { photos_text: said.photos ? `Photos of ${said.name}: yes.` : `No photos of ${said.name}.` } : {}),
    for_whom: { ...about, ...(yes ? { guardian_agreed_at: yes.at } : {}) },
  };
}

/** Only its booker, and only until it begins: the write says so itself, whatever happened since it was read. */
async function write(booking, userId, value) {
  const { data, error } = await supabaseAdmin.from('Booking').update({ for_whom: value }).eq('id', booking.id).eq('invitee_user_id', userId)
    .in('status', OPEN).gt('start_at', new Date().toISOString()).select('id').maybeSingle();
  if (error) throw error;
  if (!data) throw fail(409, 'FOR_WHOM_CLOSED', "This can't be changed any more.");
}

async function ofBooker(id, userId) {
  const booking = await readBooking(id);
  if (booking.invitee_user_id !== userId) throw missing();
  if (!canChange(booking)) throw fail(409, 'FOR_WHOM_CLOSED', "This can't be changed any more.");
  return booking;
}

async function change(id, userId, answer) {
  const booking = await ofBooker(id, userId);
  const asks = asked(await typeOf(booking));
  if (!asks) throw fail(409, 'FOR_WHOM_CHANGED', "This service doesn't ask who it's for any more.");
  if (!asks.available) throw fail(409, 'FOR_WHOM_UNAVAILABLE', "We can't keep this right now. Please tell the business yourself.");
  await write(booking, userId, sealed(checked(asks, answer, userId), booking.id));
  return read(id, userId);
}

/** Taking it back never cancels anything: the booking stays, and the answer says what the service still needs. */
async function remove(id, userId) {
  const booking = await ofBooker(id, userId);
  await write(booking, userId, null);
  const now = await read(id, userId);
  return { ...now, ...(now.asks?.required ? { text: "Removed. Your booking stays, but this service needs to know who it's for. Add it again, or cancel the booking." } : { text: 'Removed. Your booking stays.' }) };
}

/** The ones whose 30 days are over. Never throws: a day later they still go. */
async function clearOld() {
  const { data, error } = await supabaseAdmin.rpc('clear_bookings_for_whom', { p_most: 5000 });
  if (error) logger.error('bookingForWhom.not_cleared', { error: error.message });
  else if (data) logger.info('bookingForWhom.cleared', { count: data });
}

/**
 * Takes the column out of whatever answer a booking's row ended up in, at any depth. The only filter there is. An empty one goes too, or
 * its absence would say that something was written. What `read` answers names a role, and keeps its own.
 */
const withoutForWhom = (text) => JSON.stringify(JSON.parse(text), function rowsOnly(key, value) {
  if (key !== 'for_whom') return value;
  return typeof value?.sealed === 'string' || (value === null && !['booker', 'host'].includes(this.role)) ? undefined : value;
});
const HOLDS_ONE = /"for_whom":(?:null|\{"sealed")/;
/** Every JSON answer goes through res.send as text, also one that middleware kept and gives again. */
function hideForWhom(req, res, next) {
  const send = res.send.bind(res);
  res.send = (body) => send(typeof body === 'string' && HOLDS_ONE.test(body) ? withoutForWhom(body) : body);
  next();
}

module.exports = { asksSchema, assertMayAsk, asked, answerSchema, forBooking, needsAccount, again, notKept, assertSamePerson, read, change, remove, clearOld, hideForWhom };
