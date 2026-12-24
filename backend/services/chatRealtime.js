// Commit notifications share the existing Postgres LISTEN connection. Only row
// keys travel through NOTIFY; the handler reads current, authorized chat data.
const syncChanged = require('./syncChangedService');
const logger = require('../utils/logger');
const processId = require('crypto').randomUUID();
const typingPending = new Map();
const typingRunning = new Set();
let typingHandler;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pending = new Map();
const delivered = new Map();
const running = new Set();
// Messages this process is inserting right now: id → { held, timer }. Postgres announces a commit before the Data
// API's reply to the insert arrives (a network trip less), so without this the signal starts the path that reads the
// room, the message and its sender again, and the reply, which carries all of them, waits behind it.
const inserting = new Map();
const INSERT_HOLD_MS = 1500;
let io;
let handler;
let timer;
let subscribed = false;

function setHandler(value) { handler = value; }
function setTypingHandler(value) { typingHandler = value; }

function init(value) {
  io = value;
  if (subscribed) return;
  subscribed = true;
  syncChanged.onChange((change) => {
    if (change.t === 'ChatMessage' && change.m && change.op) {
      const own = change.op === 'INSERT' ? inserting.get(change.m) : null;
      if (own) own.held = change; else announce(change);
    }
    if (change.t === 'ChatRead' && change.u) announce(change);
    if (change.t === 'ChatTopicRead' && change.u && UUID.test(change.q || '')) announce(change);
    if (change.t === 'ChatTyping' && change.origin !== processId) queueTyping(change);
  });
}

/** Call before inserting a message with this id: its commit signal waits for announce(change, { message }). */
function expectInsert(messageId) {
  if (!UUID.test(messageId || '') || inserting.size >= 1000) return;
  const entry = { held: null, timer: setTimeout(() => releaseInsert(messageId), INSERT_HOLD_MS) };
  entry.timer.unref?.();
  inserting.set(messageId, entry);
}

/** The insert failed, or its reply never came: a commit that was announced meanwhile goes out from the database. */
function releaseInsert(messageId) {
  const entry = inserting.get(messageId);
  if (!entry) return;
  clearTimeout(entry.timer);
  inserting.delete(messageId);
  if (entry.held) announce(entry.held);
}

function invalidate(roomId) {
  io?.to(roomId).emit('sync:changed', { topics: [`chat:${roomId}`, 'chats'], at: new Date().toISOString() });
}

function announce(change, prepared) {
  if (prepared?.message && inserting.has(change.m)) {
    clearTimeout(inserting.get(change.m).timer);
    inserting.delete(change.m);
  }
  if (!io || !handler || !UUID.test(change.r || '') || !UUID.test(change.m || change.u || '')) return;
  if (change.t === 'ChatTopicRead' && !UUID.test(change.q || '')) return;
  const key = change.t === 'ChatTopicRead' ? `topic-read:${change.r}:${change.u}:${change.q}`
    : change.t === 'ChatRead' ? `read:${change.r}:${change.u}` : change.m;
  const previous = pending.get(key);
  if (pending.size >= 1000 && !previous) { invalidate(change.r); return; }
  const newer = !previous || Number(change.v || 0) >= Number(previous.change.v || 0);
  pending.set(key, {
    change: newer ? change : previous.change,
    inserted: change.op === 'INSERT' || previous?.inserted || false,
    prepared: newer ? prepared : previous.prepared,
  });
  // A message announced by its own insert goes out at once: the recipient is
  // waiting. Other changes wait 10 ms so rapid revisions of one row coalesce.
  // It carries what it needs, so it doesn't wait for one of the slots that bound database reads either.
  if (change.op === 'INSERT' && prepared?.message && !running.has(key)) start(key, pending.get(key));
  else if (!timer) timer = setTimeout(drain, 10);
}

function drain() {
  timer = null;
  for (const [key, item] of pending) {
    if (running.size >= 8) break;
    if (!running.has(key)) start(key, item);
  }
}

function start(key, item) {
  pending.delete(key);
  running.add(key);
  const seen = delivered.get(key);
  const version = Number(item.change.v || 0);
  const read = ['ChatRead', 'ChatTopicRead'].includes(item.change.t);
  const insert = item.inserted && !seen?.inserted;
  Promise.resolve().then(async () => {
    if (!read && !insert && seen && version <= seen.version) return;
    const prepared = seen && version < seen.version ? null : item.prepared;
    const appliedVersion = await handler(io, { ...item.change, insert }, prepared);
    delivered.delete(key);
    delivered.set(key, { version: Math.max(version, appliedVersion || 0, seen?.version || 0), inserted: insert || seen?.inserted });
    while (delivered.size > 5000) delivered.delete(delivered.keys().next().value);
  }).catch((error) => {
    logger.warn('chat_realtime_delivery_failed', { errorCode: error.code });
    invalidate(item.change.r);
  }).finally(() => {
    running.delete(key);
    if (pending.size && !timer) timer = setTimeout(drain, 0);
  });
}

function publishTyping(roomId, userId, typing) {
  if (!UUID.test(roomId || '') || !UUID.test(userId || '')) return;
  const change = { t: 'ChatTyping', r: roomId, u: userId, typing, at: Date.now(), origin: processId };
  queueTyping(change);
  syncChanged.publishChatTyping(change);
}

function queueTyping(change) {
  if (!io || !typingHandler || !UUID.test(change.r || '') || !UUID.test(change.u || '')
    || typeof change.typing !== 'boolean' || !Number.isFinite(change.at)
    || Math.abs(Date.now() - change.at) > 5000) return;
  const key = `${change.r}:${change.u}`;
  if (typingPending.size >= 128 && !typingPending.has(key)) return;
  if ((typingPending.get(key)?.at || 0) > change.at) return;
  typingPending.set(key, change);
  drainTyping();
}

function drainTyping() {
  for (const [key, change] of typingPending) {
    if (typingRunning.size >= 4) break;
    if (typingRunning.has(key)) continue;
    typingPending.delete(key);
    typingRunning.add(key);
    Promise.resolve().then(() => {
      if (Date.now() - change.at <= 5000) return typingHandler(io, change);
    }).catch((error) => {
      logger.warn('chat_typing_unavailable', { errorCode: error.code });
    }).finally(() => {
      typingRunning.delete(key);
      drainTyping();
    });
  }
}

module.exports = { init, setHandler, announce, expectInsert, releaseInsert, setTypingHandler, publishTyping };
