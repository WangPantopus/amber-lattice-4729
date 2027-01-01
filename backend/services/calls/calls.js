'use strict';

/**
 * Voice calls between two people.
 *
 * A call is one chat message the server writes and changes in place (supabase/migrations/…_voice_calls.sql): that row is
 * what is true, and the line in the chat. Its changes go to both people's open apps (call:incoming, call:state), from
 * whichever backend process each is connected to, and to closed phones as a push (callPush.js).
 *
 * The sound goes between the two devices through a relay (iceServers.js), never through here, so a restart of this server
 * isn't heard. What the devices say to each other to connect passes through as call:signal (signal.js), unkept. The one
 * who called describes their connection only once the other has answered.
 *
 * A device attaches to a call (call:attach) with an id it made up for that call, its endpoint. While one is attached
 * somewhere, the call has someone on it; sweep() ends calls nobody is on any more, after a crash or a restart.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const syncChanged = require('../syncChangedService');
const { loadChatPeople } = require('../chatPeople');
const { lookAs } = require('../../utils/shownNames');
const { incCounter } = require('../chatMetrics');
const { canCall, unavailable } = require('./callAccess');
const iceServers = require('./iceServers');
const signal = require('./signal');
const callPush = require('./callPush');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RING_SECONDS = 45;
const BEAT_MS = 10_000;
const SWEEP_MS = 15_000;
/** Without a sign of the caller for this long, a ringing call is given up; an answered one, without a sign of either. */
const CALLER_GONE_MS = 25_000;
const BOTH_GONE_MS = 45_000;
/** The caller's app closed: time for its connection to come back before the other person stops ringing. */
const CALLER_BACK_MS = 12_000;
const MAX_ENDPOINTS_PER_SOCKET = 3;
const SIGNALS_PER_MINUTE = 120;

const origin = crypto.randomUUID();
let io = null;
let connectedUsers = null;
let judgeFrom = Date.now();
let judgeEpoch = null;

// Devices on calls connected to this process: "<call>:<endpoint>" → { socket, callId, endpointId, side, peer, … }
const attached = new Map();
// When either side of a call was last known to be there, on any process: "<call>c" (caller) or "<call>e" (callee) → ms
const seen = new Map();
const ringTimers = new Map();
// Changes this process has told its own sockets, so the database's announcement of them isn't told again.
const told = new Map();

const fail = (status, code, message, extra = {}) => Object.assign(new Error(message), { status, code, ...extra });
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
const keyOf = (callId, endpointId) => `${callId}:${endpointId}`;

// ── Reading and showing a call ───────────────────────────────

async function rpc(name, args) {
  const { data, error } = await supabaseAdmin.rpc(name, args);
  if (error) throw Object.assign(new Error(error.message), { dbCode: error.code });
  return data;
}

async function read(callId) {
  const { data, error } = await supabaseAdmin.from('ChatMessage').select('id, room_id, user_id, created_at, metadata')
    .eq('id', callId).eq('type', 'system').eq('metadata->>kind', 'voice_call').maybeSingle();
  if (error) throw unavailable();
  return data;
}

function sideOf(row, userId) {
  if (same(row?.metadata.caller_id, userId)) return 'caller';
  if (same(row?.metadata.callee_id, userId)) return 'callee';
  return null;
}

/** A person as chats name them. */
function personOf(id, people) {
  const person = people.get(String(id));
  return { id, name: person?.displayName || 'Someone', photo_url: person?.avatarUrl || null };
}

/** A call as one of its two people sees it. */
function view(row, userId, people) {
  const call = row.metadata;
  const incoming = sideOf(row, userId) === 'callee';
  return {
    id: row.id,
    room_id: row.room_id,
    media: call.media,
    direction: incoming ? 'incoming' : 'outgoing',
    state: call.state,
    outcome: call.outcome || null,
    other: personOf(incoming ? call.caller_id : call.callee_id, people),
    caller_endpoint_id: call.caller_endpoint || null,
    callee_endpoint_id: call.callee_endpoint || null,
    started_at: call.started_at,
    answered_at: call.answered_at || null,
    ended_at: call.ended_at || null,
    seconds: call.seconds ?? null,
    ring_seconds_left: call.state === 'ringing'
      ? Math.max(0, Math.ceil(RING_SECONDS - (Date.now() - Date.parse(call.started_at)) / 1000)) : 0,
  };
}

// The two are connected (callAccess.js), so each reads the other's whole name, also where a sweep or a signal tells the phones.
const peopleOf = (row) => {
  const both = [row.metadata.caller_id, row.metadata.callee_id];
  return lookAs(both, () => loadChatPeople(both));
};
async function viewFor(row, userId) {
  return view(row, userId, await peopleOf(row));
}

/** { rings, push }: what the person called chose about notices of this conversation. */
const choicesOf = (row) => rpc('voice_call_choices',
  { p_room: row.room_id, p_caller: row.metadata.caller_id, p_callee: row.metadata.callee_id });

// ── Telling the two people's open apps ───────────────────────

function socketsOf(userId) {
  return [...connectedUsers?.get(String(userId).toLowerCase()) || []].map((id) => io.sockets.sockets.get(id)).filter((s) => s?.connected);
}

/** A device on this call hears its peer from now on; once the call is over, nothing. */
function follow(row) {
  const { state, caller_endpoint: caller, callee_endpoint: callee } = row.metadata;
  for (const [key, device] of attached) {
    if (device.callId !== row.id) continue;
    const mine = device.side === 'caller' ? caller : callee;
    // Answered on another device of the same person: this one is no longer on it.
    if (state === 'ended' || (state === 'active' && mine !== device.endpointId)) attached.delete(key);
    else if (state === 'active') device.peer = device.side === 'caller' ? callee : caller;
  }
  if (state !== 'ringing') stopRingTimer(row.id);
}

function stopRingTimer(callId) {
  clearTimeout(ringTimers.get(callId));
  ringTimers.delete(callId);
}

async function tell(row, { rings = true, push = false } = {}) {
  const { state, caller_id: callerId, callee_id: calleeId } = row.metadata;
  follow(row);
  if (told.size > 2000) told.delete(told.keys().next().value);
  told.set(`${row.id}:${state}`, Date.now());
  const callers = socketsOf(callerId);
  const callees = state === 'ringing' && !rings ? [] : socketsOf(calleeId);
  if (!callers.length && !callees.length) return;
  const people = await peopleOf(row);
  for (const socket of callers) socket.emit('call:state', { call: view(row, callerId, people) });
  // `alert`: whether a browser may also say so outside the page (the person's own push choice).
  for (const socket of callees) {
    if (state === 'ringing') socket.emit('call:incoming', { call: view(row, calleeId, people), alert: push });
    else socket.emit('call:state', { call: view(row, calleeId, people) });
  }
}

/** The database announced a change, made by any process. */
async function heard(change) {
  if (!UUID.test(change.c || '')) return;
  // This process may have started the ringing for people who are connected to another one.
  if (change.s !== 'ringing') stopRingTimer(change.c);
  if (told.has(`${change.c}:${change.s}`)) return;
  const here = [...attached.values()].some((device) => device.callId === change.c);
  if (!here && !socketsOf(change.u).length && !socketsOf(change.q).length) return;
  const row = await read(change.c);
  if (!row) return;
  await tell(row, row.metadata.state === 'ringing' ? await choicesOf(row) : {});
}

// ── The call's steps ─────────────────────────────────────────

/** Ends a call for the server's own reasons (voice_call_finish), if it is still where the reason applies. */
async function giveUp(callId, reason, endedAt = null) {
  try {
    const done = await rpc('voice_call_finish', { p_call: callId, p_user: null, p_endpoint: null, p_reason: reason,
      p_ended_at: endedAt ? new Date(endedAt).toISOString() : null });
    if (done?.result === 'ended') await ended(done.call);
  } catch (err) {
    logger.warn('calls.not_ended', { callId, reason, error: err.message }); // the sweep tries again
  }
}

/** One of two people blocked the other, or took it back: a call between them ends if they may no longer call each other. */
async function blockChanged(one, other) {
  const here = new Set([...attached.values()].map((device) => device.callId));
  if (!here.size) return;
  const row = (await rpc('voice_calls_live', {})).find(({ id, metadata }) => here.has(id)
    && [one, other].includes(metadata.caller_id) && [one, other].includes(metadata.callee_id));
  if (row && !await canCall(one, other)) await giveUp(row.id, row.metadata.state === 'ringing' ? 'refused' : 'lost');
}

async function ended(row) {
  incCounter('calls.ended', { outcome: row.metadata.outcome });
  logger.info('calls.ended', { callId: row.id, outcome: row.metadata.outcome, seconds: row.metadata.seconds ?? null });
  await tell(row);
  if (!row.metadata.answered_at && row.metadata.outcome !== 'busy') {
    void callPush.over({ calleeId: row.metadata.callee_id, callId: row.id });
  }
}

/** { can_call, person? } for the phone button in a chat. */
async function availability(userId, otherUserId) {
  if (!iceServers.isConfigured() || !await canCall(userId, otherUserId)) return { can_call: false };
  return { can_call: true, person: personOf(otherUserId, await loadChatPeople([otherUserId])) };
}

/**
 * Calls someone. Answers { result, call, ice_servers?, ice_transport_policy? }: 'ringing'; 'busy' (they are on a call); or
 * 'theirs' (they are calling this person right now: answer that call instead).
 */
async function start({ userId, otherUserId, endpointId }) {
  const relay = await iceServers.forCall(); // first: a call that can't connect must not ring
  if (!await canCall(userId, otherUserId)) throw fail(403, 'CALL_NOT_ALLOWED', "You can't call this person.");
  const roomId = await rpc('get_or_create_direct_chat', { p_user_id_1: userId, p_user_id_2: otherUserId });
  const attempt = () => rpc('voice_call_start', { p_room: roomId, p_caller: userId, p_callee: otherUserId, p_endpoint: endpointId,
    p_ring_seconds: RING_SECONDS }).catch((err) => {
    if (err.dbCode === 'PT403') throw fail(403, 'CALL_NOT_ALLOWED', "You can't call this person.");
    throw err;
  });
  let started = await attempt();
  // On a call that this person's app has gone from (it crashed, and they opened it again): that one is over.
  if (started.result === 'self_busy' && gone(started.call, sideOf(started.call, userId), CALLER_BACK_MS)) {
    await giveUp(started.call.id, started.call.metadata.state === 'active' ? 'lost' : 'caller_gone');
    started = await attempt();
  }
  const { result, call: row } = started;
  if (result === 'too_many') {
    throw fail(429, 'CALLED_TOO_OFTEN', "They haven't answered your last calls. Try again in a few minutes, or send a message.");
  }
  if (result === 'self_busy') {
    throw fail(409, 'ALREADY_ON_CALL', "You're already on a call.", { call: await viewFor(row, userId) });
  }
  incCounter('calls.started', { result });
  if (result === 'theirs') return { result, call: await viewFor(row, userId) };
  if (result === 'busy') {
    await ended(row);
    return { result, call: await viewFor(row, userId) };
  }
  logger.info('calls.started', { callId: row.id });
  seen.set(`${row.id}c`, Date.now());
  const timer = setTimeout(() => { ringTimers.delete(row.id); void giveUp(row.id, 'timeout'); }, RING_SECONDS * 1000);
  timer.unref?.();
  ringTimers.set(row.id, timer);
  await tell(row, started);
  const call = await viewFor(row, userId);
  if (started.push) {
    const people = await peopleOf(row);
    void callPush.ring({ calleeId: otherUserId, callId: row.id, roomId, caller: view(row, otherUserId, people).other,
      secondsLeft: call.ring_seconds_left, still: () => ringTimers.has(row.id) });
  }
  return { result, call, ...relay };
}

/** One device takes the call. Answers { call, ice_servers, ice_transport_policy }. */
async function answer({ callId, userId, endpointId }) {
  const before = await read(callId);
  if (sideOf(before, userId) !== 'callee') throw fail(404, 'NOT_FOUND', 'Call not found.');
  const [allowed, relay] = await Promise.all([canCall(before.metadata.caller_id, userId), iceServers.forCall()]);
  if (!allowed) {
    await giveUp(callId, 'refused');
    throw fail(409, 'CALL_OVER', 'This call has ended.', { call: await viewFor(await read(callId), userId) });
  }
  const { result, call: row } = await rpc('voice_call_answer', { p_call: callId, p_user: userId, p_endpoint: endpointId });
  if (result !== 'answered') {
    throw fail(409, result === 'elsewhere' ? 'ANSWERED_ELSEWHERE' : 'CALL_OVER',
      result === 'elsewhere' ? 'Answered on another device.' : 'This call has ended.', { call: await viewFor(row, userId) });
  }
  incCounter('calls.answered');
  logger.info('calls.answered', { callId });
  seen.set(`${callId}e`, Date.now());
  await tell(row);
  void callPush.over({ calleeId: userId, callId, endpointId });
  return { call: await viewFor(row, userId), ...relay };
}

/** Cancel, decline, hang up, or `failed`: it never connected. Ending an ended call is fine. */
async function end({ callId, userId, endpointId, failed = false }) {
  const done = await rpc('voice_call_finish', { p_call: callId, p_user: userId, p_endpoint: endpointId, p_reason: failed ? 'failed' : 'end' });
  if (!done) throw fail(404, 'NOT_FOUND', 'Call not found.');
  if (done.result === 'ended') await ended(done.call);
  return { call: await viewFor(done.call, userId) };
}

async function get({ callId, userId }) {
  const row = await read(callId);
  if (!sideOf(row, userId)) throw fail(404, 'NOT_FOUND', 'Call not found.');
  return { call: await viewFor(row, userId) };
}

/** The call this person is on or that rings for them now, for an app that has just opened or come back. */
async function live(userId) {
  for (const row of await rpc('voice_calls_live', { p_user: userId })) {
    const call = await viewFor(row, userId);
    if (row.metadata.state === 'active') return { call, alert: false };
    if (call.ring_seconds_left <= 0) continue;
    if (call.direction === 'outgoing') return { call, alert: false };
    const { rings, push } = await choicesOf(row);
    if (rings) return { call, alert: push };
  }
  return { call: null, alert: false };
}

// ── Devices on a call ────────────────────────────────────────

const sideKey = (device) => `${device.callId}${device.side === 'caller' ? 'c' : 'e'}`;

/** True when that side of the call hasn't been there for `ms`, as far as this process could have known. */
function gone(row, side, ms) {
  const known = Math.max(seen.get(`${row.id}${side === 'caller' ? 'c' : 'e'}`) || 0, judgeFrom,
    Date.parse(row.metadata.answered_at || row.metadata.started_at));
  return syncChanged.isLive() && Date.now() - known > ms;
}

/** Tells every process which calls have a device here. */
function beat(devices = [...attached.values()]) {
  const keys = [...new Set(devices.map(sideKey))];
  for (const key of keys) seen.set(key, Date.now());
  for (let at = 0; at < keys.length; at += 150) {
    void syncChanged.publishChatSignal({ t: 'VoiceCallAlive', origin, k: keys.slice(at, at + 150) });
  }
}

/** Hands a message to one device on a call: here, or on whichever process it is connected to. False: not sent. */
async function deliver(callId, endpointId, data) {
  const device = attached.get(keyOf(callId, endpointId));
  if (device?.socket.connected) {
    device.socket.emit('call:signal', { call_id: callId, data });
    return true;
  }
  const sealed = signal.seal(data, keyOf(callId, endpointId));
  return Boolean(sealed) && syncChanged.publishChatSignal({ t: 'VoiceCallSignal', origin, c: callId, e: endpointId, d: sealed });
}

/** The socket events of a device on a call. Called once per connection (socket/chatSocketio.js). */
function registerSocketHandlers(socket, on, userId) {
  // Asked by an app that has just connected: does one ring, or go on, right now?
  on('call:live', async (_, ack) => {
    try { ack({ ok: true, ...await live(userId) }); } catch { ack({ ok: false, code: 'UNAVAILABLE' }); }
  });

  on('call:attach', async ({ callId, endpointId }, ack) => {
    if (typeof callId !== 'string' || !UUID.test(callId) || typeof endpointId !== 'string' || !UUID.test(endpointId)) {
      return ack({ ok: false, code: 'NOT_FOUND' });
    }
    const id = callId.toLowerCase();
    const endpoint = endpointId.toLowerCase();
    let row;
    try { row = await read(id); } catch { return ack({ ok: false, code: 'UNAVAILABLE' }); }
    const side = sideOf(row, userId);
    if (!side) return ack({ ok: false, code: 'NOT_FOUND' });
    const { state } = row.metadata;
    // Anyone called may wait for it; once answered, and for the caller always, only the device that is on it.
    const mine = state !== 'ended' && ((side === 'callee' && state === 'ringing') || same(row.metadata[`${side}_endpoint`], endpoint));
    if (mine && socket.connected) {
      const here = [...attached].filter(([, device]) => device.socket === socket);
      if (here.length >= MAX_ENDPOINTS_PER_SOCKET && !attached.has(keyOf(id, endpoint))) attached.delete(here[0][0]);
      const peer = state === 'active' ? row.metadata[side === 'caller' ? 'callee_endpoint' : 'caller_endpoint'] : null;
      const device = { socket, callId: id, endpointId: endpoint, side, peer, signals: 0, signalsFrom: Date.now() };
      attached.set(keyOf(id, endpoint), device);
      beat([device]);
      // The caller hears it ring only once a device of the other person really does.
      if (state === 'ringing' && (side === 'callee' || seen.has(`${id}e`))) void deliver(id, row.metadata.caller_endpoint, { kind: 'ringing' });
    }
    return ack({ ok: true, attached: mine, call: await viewFor(row, userId) });
  });

  on('call:signal', async ({ callId, endpointId, data }, ack) => {
    const device = attached.get(keyOf(String(callId).toLowerCase(), String(endpointId).toLowerCase()));
    if (!device || device.socket !== socket) return ack({ ok: false, code: 'NOT_ATTACHED' });
    if (Date.now() - device.signalsFrom > 60_000) Object.assign(device, { signals: 0, signalsFrom: Date.now() });
    device.signals += 1;
    if (device.signals > SIGNALS_PER_MINUTE) return ack({ ok: false, code: 'TOO_MANY' });
    if (!device.peer) return ack({ ok: false, code: 'NOT_ANSWERED' });
    const message = signal.clean(data);
    if (!message) return ack({ ok: false, code: 'INVALID' });
    return ack({ ok: await deliver(device.callId, device.peer, message) });
  });

  socket.on('disconnect', () => {
    for (const [key, device] of attached) {
      if (device.socket !== socket) continue;
      attached.delete(key);
      if (device.side !== 'caller' || device.peer) continue;
      const left = Date.now();
      setTimeout(() => {
        if ((seen.get(`${device.callId}c`) || 0) <= left && syncChanged.isLive()) void giveUp(device.callId, 'caller_gone');
      }, CALLER_BACK_MS).unref?.();
    }
  });
}

// ── After a crash or a restart ───────────────────────────────

/** Ends calls that ring past their time and calls nobody is on. Every process looks; the first one ends it. */
async function sweep() {
  // Signs of life sent while this process couldn't listen were missed: start judging afresh.
  if (judgeEpoch !== syncChanged.currentEpoch()) {
    judgeEpoch = syncChanged.currentEpoch();
    judgeFrom = Date.now();
  }
  for (const [key, at] of seen) if (Date.now() - at > 5 * 60_000) seen.delete(key);
  for (const [key, at] of told) if (Date.now() - at > 5 * 60_000) told.delete(key);
  let rows;
  try { rows = await rpc('voice_calls_live', {}); } catch (err) {
    logger.warn('calls.sweep_failed', { error: err.message });
    return;
  }
  for (const row of rows) {
    const { state, started_at: startedAt, answered_at: answeredAt } = row.metadata;
    if (state === 'ringing') {
      if (Date.now() - Date.parse(startedAt) > (RING_SECONDS + 5) * 1000) await giveUp(row.id, 'timeout');
      else if (gone(row, 'caller', CALLER_GONE_MS)) await giveUp(row.id, 'caller_gone');
    } else if (Date.now() - Date.parse(answeredAt) > iceServers.MAX_CALL_MS) {
      await giveUp(row.id, 'lost');
    } else if (gone(row, 'caller', BOTH_GONE_MS) && gone(row, 'callee', BOTH_GONE_MS)) {
      const last = Math.max(seen.get(`${row.id}c`) || 0, seen.get(`${row.id}e`) || 0);
      await giveUp(row.id, 'lost', last || null);
    }
  }
}

function init(server, users) {
  const first = !io;
  io = server;
  connectedUsers = users;
  if (!first) return;
  syncChanged.onChange((change) => {
    if (change.t === 'VoiceCall') {
      heard(change).catch((err) => logger.warn('calls.change_not_told', { callId: change.c, error: err.message }));
    } else if (change.t === 'UserBlock') {
      blockChanged(change.u, change.b).catch((err) => logger.warn('calls.block_not_checked', { error: err.message }));
    } else if (change.t === 'VoiceCallAlive' && change.origin !== origin && Array.isArray(change.k)) {
      for (const key of change.k) if (typeof key === 'string' && key.length === 37) seen.set(key, Date.now());
    } else if (change.t === 'VoiceCallSignal' && change.origin !== origin) {
      const device = attached.get(keyOf(change.c, change.e));
      const data = device && signal.open(change.d, keyOf(change.c, change.e));
      if (data) device.socket.emit('call:signal', { call_id: change.c, data });
    }
  });
  if (process.env.NODE_ENV === 'test') return;
  setInterval(() => { if (attached.size) beat(); }, BEAT_MS).unref?.();
  setInterval(() => { void sweep(); }, SWEEP_MS).unref?.();
}

module.exports = { init, registerSocketHandlers, availability, start, answer, end, get, live };
