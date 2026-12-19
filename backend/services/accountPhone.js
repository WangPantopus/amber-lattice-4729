'use strict';

/**
 * The phone number on a person's account, proven by a code (Twilio Verify, services/fastCheck/phoneProvider.js).
 * A proven number is one of the two ways Pantopus vouches for a buyer at a counter; the other is a verified home.
 *
 *   start   a code by text or call to the number the person gives
 *   verify  the code they type; the number, the date and a keyed hash of it go on the account
 *
 * One proven number belongs to one account. Proving it again from another account moves it, at most three times in 30
 * days for a number, and a number somebody only typed into a profile gives way to the person who proves it. All of it
 * is one database function (claim_verified_phone), so two people proving one number at once can't both keep it. Any
 * other change of the account's number drops the proof in the same write (user_phone_change_clears_proof on "User").
 *
 * Without Twilio Verify's keys or a hash key the two steps answer PHONE_VERIFY_UNAVAILABLE. A number is never logged,
 * and never answered whole: only its last four digits.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const provider = require('./fastCheck/phoneProvider');

const CODE_LASTS_S = 600;
// Twilio Verify: the number is a landline, which takes no text.
const SMS_NOT_SUPPORTED = 60205;
// Twilio Verify won't send to this number: not a real one, or blocked (Fraud Guard, Geo Permissions).
const NUMBER_REFUSED = new Set([60200, 60238, 60410, 60412, 60605]);
// Twilio Verify: too many at once, for this number or for the whole service.
const BUSY = new Set([20429, 60207, 60212, 60626]);

const fail = (status, code, error, extra = {}) => Object.assign(new Error(error), { statusCode: status, code, ...extra });
const unavailable = () => fail(503, 'PHONE_VERIFY_UNAVAILABLE', "We can't check phone numbers right now. Please try again later.");
const invalidPhone = () => fail(400, 'VALIDATION', 'Enter a US phone number with its area code.', { field: 'phone' });
const wait = (seconds, error) => fail(429, 'RATE_LIMITED', error, { details: { retry_after_seconds: seconds } });

const env = (key) => String(process.env[key] || '').trim();
const hashKey = () => env('PHONE_HASH_KEY') || env('FAST_CHECK_PHONE_HASH_KEY');

/** Can this server prove a number: Twilio Verify's keys, and a key to hash the number with? */
const ready = () => provider.verifyConfigured() && hashKey() !== '';

/** The keyed hash that stands for a number: what is kept beside it, and what its moves are counted by. */
const hashOf = (e164) => crypto.createHmac('sha256', hashKey()).update(`account-phone:${e164}`).digest('hex');

/** "+1 (***) ***-0123", or null. A number from elsewhere (typed into a profile) shows its last four digits alone. */
function masked(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 7) return null;
  const last = digits.slice(-4);
  return digits.length === 11 && digits.startsWith('1') ? `+1 (***) ***-${last}` : `*** ***-${last}`;
}

/** What the signed-in person's own profile says of their number (GET and PATCH /api/users/profile). */
function ownFields(user) {
  return {
    phone_verify_available: ready(),
    phone_verified_at: (user?.phone_number && user.phone_verified_at) || null,
    masked_phone: masked(user?.phone_number),
  };
}

/** The number and channel asked for, checked before anything is counted or sent. */
function startRequest(body) {
  if (!ready()) throw unavailable();
  const e164 = provider.normalizeUsNumber(body?.phone);
  if (!e164) throw invalidPhone();
  const channel = body.channel ?? 'sms';
  if (!['sms', 'call'].includes(channel)) throw fail(400, 'VALIDATION', 'Choose a text or a call.', { field: 'channel' });
  return { e164, channel };
}

async function start({ e164, channel }) {
  try {
    await provider.startVerification(e164, { channel });
  } catch (err) {
    const code = Number(err.twilioCode) || null;
    if (code === SMS_NOT_SUPPORTED) {
      throw fail(400, 'SMS_UNSUPPORTED', "That number can't get texts. We can call it with the code instead.", { details: { suggested_channel: 'call' } });
    }
    if (provider.usedUp(err)) throw wait(CODE_LASTS_S, 'Too many codes for this number. Wait ten minutes, then try again.');
    if (BUSY.has(code)) throw wait(60, 'A lot of codes are going out right now. Wait a minute, then try again.');
    logger.warn('account_phone.send_failed', { status: err.status, twilio_code: code });
    if (NUMBER_REFUSED.has(code)) {
      throw fail(400, 'VALIDATION', "We can't send a code to that number. Check it, or use another one.", { field: 'phone' });
    }
    throw unavailable();
  }
  return { sent: true, masked_phone: masked(e164), expires_in_seconds: CODE_LASTS_S };
}

function verifyRequest(body) {
  if (!ready()) throw unavailable();
  const e164 = provider.normalizeUsNumber(body?.phone);
  if (!e164) throw invalidPhone();
  const code = String(body.code ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) throw fail(400, 'VALIDATION', 'Enter the six digits we sent you.', { field: 'code' });
  return { e164, code };
}

async function verify(userId, { e164, code }) {
  let checked;
  try {
    checked = await provider.checkVerification(e164, code);
  } catch (err) {
    // Twilio is busy: the code was not checked and may still be good, so nobody is told to get a new one.
    if (err.status === 429) throw wait(60, 'A lot of codes are being checked right now. Wait a minute, then try the same code again.');
    logger.warn('account_phone.check_failed', { status: err.status, twilio_code: err.twilioCode });
    throw unavailable();
  }
  if (checked === 'pending') throw fail(400, 'CODE_WRONG', "That code isn't right. Check it and try again.");
  if (checked === 'locked') {
    throw fail(400, 'CODE_STOPPED', 'Too many wrong codes. Wait ten minutes, then get a new one.', { details: { retry_after_seconds: CODE_LASTS_S } });
  }
  if (checked !== 'approved') throw fail(400, 'CODE_EXPIRED', 'That code has expired. Get a new one.');

  const { data, error } = await supabaseAdmin.rpc('claim_verified_phone', { p_user_id: userId, p_phone: e164, p_phone_hash: hashOf(e164) });
  if (error || !data?.result) {
    logger.error('account_phone.claim_failed', { userId, code: error?.code || null });
    throw fail(503, 'PHONE_VERIFY_UNAVAILABLE', "We couldn't save your number just now. Get a new code and try again.");
  }
  if (data.result === 'phone_in_use') {
    throw fail(429, 'PHONE_IN_USE', 'This number has moved between accounts too many times lately. Use another number, or try again in a few weeks.');
  }
  if (data.result !== 'verified') throw fail(404, 'NOT_FOUND', 'Not found');
  logger.info('account_phone.verified', { userId, moved: data.moved === true });
  return { verified: true, phone_verified_at: data.phone_verified_at, masked_phone: masked(e164) };
}

/** Has this person proven the number on their account? Throws when it can't be read. */
async function hasVerifiedPhone(userId) {
  const { data, error } = await supabaseAdmin.from('User').select('phone_number, phone_verified_at, phone_e164_hash').eq('id', userId).maybeSingle();
  if (error) throw new Error(error.message);
  return Boolean(data?.phone_number && data.phone_verified_at && data.phone_e164_hash);
}

module.exports = { ready, startRequest, start, verifyRequest, verify, hasVerifiedPhone, ownFields };
