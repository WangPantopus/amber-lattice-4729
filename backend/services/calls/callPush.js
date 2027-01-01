'use strict';

/**
 * Making a phone ring while the app is closed. An iPhone gets a PushKit push, which the app must report to CallKit every
 * time, so one goes out only when a call rings. An Android phone gets a high-priority data push, and another that takes
 * the ringing away once it is over. Only installations that said they can take calls hear either (PushToken.voice_calls).
 * A missed call's notice is the ordinary chat push (voice_call_queue_missed_push).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const apnsClient = require('../push/apnsClient');
const fcmClient = require('../push/fcmClient');

const VOIP = 'apns_voip';
const RETRY_AFTER_MS = 1500;

async function callTokens(userId, provider) {
  const { data, error } = await supabaseAdmin.from('PushToken').select('token')
    .eq('user_id', userId).eq('voice_calls', true).eq('provider', provider);
  if (error) throw new Error(error.message);
  return data.map((row) => row.token);
}

async function forget(tokens) {
  if (!tokens.length) return;
  const { error } = await supabaseAdmin.from('PushToken').delete().eq('voice_calls', true).in('token', tokens);
  if (error) logger.warn('calls.push_token_not_removed', { error: error.message });
}

/** Sends once, and once more to the ones that weren't taken, if `still()` says the call still rings. */
async function sendTwice(tokens, send, still) {
  if (!tokens.length) return;
  const first = await send(tokens);
  await forget(first.invalidTokens);
  const done = new Set([...first.acceptedTokens, ...first.invalidTokens]);
  const rest = tokens.filter((token) => !done.has(token));
  if (!rest.length) return;
  await new Promise((resolve) => { setTimeout(resolve, RETRY_AFTER_MS).unref?.(); });
  if (!still()) return;
  await forget((await send(rest)).invalidTokens);
}

/** Never throws: a phone that can't be reached is a call nobody answers. */
async function ring({ calleeId, callId, roomId, caller, secondsLeft, still }) {
  const data = {
    type: 'voice_call', call_id: callId, room_id: roomId, caller_id: caller.id, caller_name: caller.name,
    caller_photo_url: caller.photo_url, recipient_user_id: calleeId, sent_at: Date.now(), link: `/chat/${roomId}`,
  };
  const attempts = await Promise.allSettled([
    callTokens(calleeId, VOIP).then((tokens) => sendTwice(tokens, (list) => apnsClient.sendCall(list, data, secondsLeft), still)),
    callTokens(calleeId, 'fcm').then((tokens) => sendTwice(tokens,
      (list) => fcmClient.sendMany(list, { data, ttlSeconds: secondsLeft }), still)),
  ]);
  for (const attempt of attempts) {
    if (attempt.status === 'rejected') logger.warn('calls.push_failed', { callId, error: attempt.reason.message });
  }
}

/** The call was answered, declined or given up: Android phones that still ring stop. (An iPhone asks the server.) */
async function over({ calleeId, callId, endpointId }) {
  try {
    const tokens = await callTokens(calleeId, 'fcm');
    if (!tokens.length) return;
    await fcmClient.sendMany(tokens, { ttlSeconds: 60, data: {
      type: 'voice_call_over', call_id: callId, recipient_user_id: calleeId, answered_endpoint_id: endpointId || null,
    } });
  } catch (err) {
    logger.warn('calls.push_failed', { callId, error: err.message });
  }
}

/** This installation can take calls. `token`: the PushKit token of an iPhone, the FCM token of an Android phone. */
async function register({ userId, deviceId, platform, token }) {
  const { error } = await supabaseAdmin.from('PushToken').upsert({
    user_id: userId, token, platform, provider: platform === 'ios' ? VOIP : 'fcm', voice_calls: true,
    updated_at: new Date().toISOString(), ...(deviceId ? { device_id: deviceId } : {}),
  }, { onConflict: 'token' });
  if (error) throw new Error(error.message);
  // A new PushKit token replaces this phone's old one, or it would ring twice.
  if (platform === 'ios' && deviceId) {
    await supabaseAdmin.from('PushToken').delete().eq('user_id', userId).eq('device_id', deviceId).eq('provider', VOIP).neq('token', token);
  }
}

module.exports = { ring, over, register };
