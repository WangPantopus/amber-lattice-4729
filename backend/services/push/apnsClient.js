/**
 * APNs sender — Apple Push Notification service over HTTP/2 with
 * token-based (.p8 / JWT) authentication.
 *
 * Implemented directly on Node's built-in `http2` plus `jsonwebtoken`
 * (already a backend dependency) rather than pulling in `apns2`, so the
 * migration adds zero new packages and stays trivially mockable. The wire
 * protocol is the same one `apns2` speaks: an ES256 provider JWT in the
 * `authorization` header, POSTed to `/3/device/<token>`.
 *
 * Credentials (see docs/push-native-migration.md / backend/.env.example):
 *   APNS_KEY_ID         — the 10-char Key ID for the .p8 key
 *   APNS_TEAM_ID        — your Apple Developer Team ID
 *   APNS_BUNDLE_ID      — the app bundle id, used as the APNs topic
 *   APNS_PRIVATE_KEY    — the .p8 PEM contents (literal `\n` accepted)
 *   APNS_PRIVATE_KEY_BASE64 — alternative: base64 of the .p8 file
 *   APNS_PRODUCTION     — "true" → api.push.apple.com, else sandbox
 *   APNS_HOST           — optional explicit host override
 */

const http2 = require('http2');
const jwt = require('jsonwebtoken');
const logger = require('../../utils/logger');
const { runLimited } = require('../../utils/runLimited');

const PROD_HOST = 'https://api.push.apple.com';
const SANDBOX_HOST = 'https://api.sandbox.push.apple.com';
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_CONCURRENCY = 50;
// Apple rejects provider tokens older than 1h and throttles minting; we
// refresh well inside that window and reuse the JWT across sends.
const TOKEN_TTL_MS = 45 * 60 * 1000;

let _session = null;
let _cachedToken = null; // { jwt, issuedAt }

/** Normalise a PEM that may arrive with escaped newlines or as base64. */
function readPrivateKey() {
  const b64 = process.env.APNS_PRIVATE_KEY_BASE64;
  if (b64) return Buffer.from(b64, 'base64').toString('utf8');
  const raw = process.env.APNS_PRIVATE_KEY;
  if (!raw) return null;
  return raw.includes('-----BEGIN') ? raw.replace(/\\n/g, '\n') : raw;
}

function getConfig() {
  return {
    keyId: process.env.APNS_KEY_ID || null,
    teamId: process.env.APNS_TEAM_ID || null,
    bundleId: process.env.APNS_BUNDLE_ID || null,
    privateKey: readPrivateKey(),
    host:
      process.env.APNS_HOST ||
      (String(process.env.APNS_PRODUCTION).toLowerCase() === 'true' ? PROD_HOST : SANDBOX_HOST),
  };
}

/** True when every credential needed to mint a provider token is present. */
function isConfigured() {
  const c = getConfig();
  return Boolean(c.keyId && c.teamId && c.bundleId && c.privateKey);
}

/** Mint (and cache) the ES256 provider JWT used as the bearer token. */
function getProviderToken() {
  const now = Date.now();
  if (_cachedToken && now - _cachedToken.issuedAt < TOKEN_TTL_MS) {
    return _cachedToken.jwt;
  }
  const c = getConfig();
  const token = jwt.sign({}, c.privateKey, {
    algorithm: 'ES256',
    issuer: c.teamId,
    keyid: c.keyId,
    expiresIn: '50m',
  });
  _cachedToken = { jwt: token, issuedAt: now };
  return token;
}

/**
 * Build the APNs JSON payload. Custom data fields ride at the top level of
 * the payload alongside `aps`, so the iOS client reads `userInfo["link"]`
 * etc. directly. Pure — exported for tests.
 */
function buildPayload({ title, body, data } = {}) {
  const payload = {
    aps: {
      alert: { title: title || '', body: body || '' },
      sound: 'default',
    },
  };
  // Only native pilot reminder categories, the Nearby Plans categories
  // (services/plans/planNotifications.js) and the assistant's nudge categories
  // (services/ai/nudges/engine.js, phase 3 §9.2) may opt into OS action buttons.
  if ([
    'PICKUP_REMINDER', 'TASK_REMINDER', 'TASK_REMINDER_DONE_ONLY',
    'PLAN_REQUEST', 'PLAN_REMINDER', 'PLAN_CHANGED', 'PLAN_INVITE',
    // A guest waiting for the host's yes: Let in / Not this time (Plans for the holidays, H1).
    'PLAN_GUEST_OK',
    'ASSISTANT_SUGGESTION', 'ASSISTANT_DONE', 'ASSISTANT_SOLVED', 'ASSISTANT_DONE_ONLY', 'ASSISTANT_SOLVED_ONLY',
  ].includes(data?.category)) {
    payload.aps.category = data.category;
  }
  // Chat and business-inbox messages stack by conversation, and their category gives iOS the placeholder
  // ("New message", AppDelegate) it shows instead of the sender and text while the phone hides previews.
  if (['chat_message', 'business_message'].includes(data?.type)) {
    payload.aps.category = 'CHAT_MESSAGE';
    if (typeof data.room_id === 'string' && data.room_id) payload.aps['thread-id'] = `chat:${data.room_id}`;
  }
  // iOS shows a push that names its recipient through PantopusNotificationService, which keeps the content off the
  // screen unless that account is the one signed in on the phone. A build without the extension ignores this.
  if (data?.recipient_user_id) payload.aps['mutable-content'] = 1;
  for (const [key, value] of Object.entries(data || {})) {
    if (value !== null && value !== undefined && key !== 'aps') {
      payload[key] = value;
    }
  }
  return payload;
}

// The hex form of a device token's bytes: 32 today, and Apple says not to rely
// on the length, so up to 100. It is the request path's last segment.
const DEVICE_TOKEN_RE = /^(?:[0-9a-fA-F]{2}){32,100}$/;

/** True for a well-formed APNs device token. Pure — exported for registration. */
function isDeviceToken(token) {
  return typeof token === 'string' && DEVICE_TOKEN_RE.test(token);
}

/** A live card's own token: hex like a device's, and longer (Apple says not to count on its length). */
function isCardToken(token) {
  return typeof token === 'string' && /^[0-9a-f]{64,2048}$/i.test(token);
}

/**
 * Map an APNs HTTP response to an action. Pure — exported for tests.
 * `invalid` → the device token is dead and should be pruned.
 */
function classifyApnsFailure(status, reason) {
  if (status === 200) return 'ok';
  if (status === 410) return 'invalid'; // Unregistered
  const deadTokenReasons = new Set(['BadDeviceToken', 'Unregistered', 'DeviceTokenNotForTopic']);
  if (deadTokenReasons.has(reason)) return 'invalid';
  return 'retry';
}

function getSession() {
  const { host } = getConfig();
  if (_session && !_session.closed && !_session.destroyed) return _session;
  const session = http2.connect(host);
  session.on('error', (err) => {
    logger.warn('APNs HTTP/2 session error', { error: err.message });
    if (_session === session) _session = null;
  });
  session.on('goaway', (errorCode, lastStreamID) => {
    logger.warn('APNs HTTP/2 session GOAWAY received — resetting session', { errorCode, lastStreamID });
    if (_session === session) _session = null;
  });
  session.on('close', () => {
    if (_session === session) _session = null;
  });
  _session = session;
  return _session;
}

/** `topic`, `pushType` and `priority` are an ordinary alert's unless the caller says otherwise (sendCard). */
function sendOne(session, token, payloadString, providerToken, { topic, pushType = 'alert', priority = '10', collapseId, expiration } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    // A malformed token never reaches Apple, where it would change the request
    // path; it is pruned like a dead one.
    if (!isDeviceToken(token)) {
      finish({ token, action: 'invalid', status: 0, reason: 'BadDeviceToken' });
      return;
    }

    let req;
    try {
      req = session.request({
        ':method': 'POST',
        ':path': `/3/device/${encodeURIComponent(token)}`,
        authorization: `bearer ${providerToken}`,
        'apns-topic': topic,
        'apns-push-type': pushType,
        'apns-priority': priority,
        ...(collapseId ? { 'apns-collapse-id': collapseId } : {}),
        ...(expiration === undefined ? {} : { 'apns-expiration': String(expiration) }),
        'content-type': 'application/json',
      });
    } catch (err) {
      logger.warn('APNs session.request failed — resetting session', { error: err.message });
      if (_session === session) _session = null;
      finish({ token, action: 'retry', status: 0 });
      return;
    }

    let status = 0;
    let raw = '';
    req.setEncoding('utf8');
    req.setTimeout(REQUEST_TIMEOUT_MS, () => {
      req.close(http2.constants.NGHTTP2_CANCEL);
      finish({ token, action: 'retry', status: 0 });
    });
    req.on('response', (headers) => {
      status = Number(headers[':status']) || 0;
    });
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      let reason = null;
      if (raw) {
        try {
          reason = JSON.parse(raw).reason;
        } catch {
          /* non-JSON body — leave reason null */
        }
      }
      finish({ token, action: classifyApnsFailure(status, reason), status, reason });
    });
    req.on('error', (err) => {
      logger.warn('APNs request error', { error: err.message });
      finish({ token, action: 'retry', status: 0 });
    });

    req.end(payloadString);
  });
}

/**
 * Send one payload to many APNs device tokens over a shared HTTP/2 session.
 * Returns explicit provider acceptance and permanently invalid tokens.
 * Acceptance does not confirm display or delivery on the device.
 */
async function sendMany(tokens, message) {
  if (!isConfigured() || !tokens || tokens.length === 0) {
    return { invalidTokens: [], acceptedTokens: [] };
  }
  const { bundleId } = getConfig();
  const providerToken = getProviderToken();
  const payloadString = JSON.stringify(buildPayload(message));
  // One durable chat delivery retains one OS notification across uncertain retries.
  // Different messages have different IDs and are never collapsed together.
  const id = message?.data?.notificationId;
  const collapseId = ['chat_message', 'business_message'].includes(message?.data?.type)
    && /^[0-9a-f-]{36}$/i.test(id || '') ? id : undefined;

  // At most MAX_CONCURRENCY in flight; each send takes the current session, so the ones after Apple closes a
  // connection go out on the new one, and a send that times out holds back its own slot only.
  const results = await runLimited(tokens, MAX_CONCURRENCY,
    (token) => sendOne(getSession(), token, payloadString, providerToken, { topic: bundleId, collapseId }));

  const invalidTokens = results.filter((r) => r.action === 'invalid').map((r) => r.token);
  const acceptedTokens = results.filter((r) => r.action === 'ok').map((r) => r.token);
  return { invalidTokens, acceptedTokens };
}

/**
 * The JSON of one step of a live card (an iPhone's Live Activity). `state` is the card's ContentState, key for key; the
 * times are epoch seconds, which is what ActivityKit reads. Apple keeps the update with the latest `timestamp`.
 * With an end, `dismissAt` is when the finished card leaves the Lock Screen. An end needs a `state` too: iOS throws away one without.
 * Of several cards an iPhone puts the one with the highest score on top: one that is going on, before one that is over.
 */
function buildCardPayload({ state, timestamp, staleAt = null, over = false, dismissAt = null }, event = over ? 'end' : 'update') {
  return {
    aps: {
      timestamp,
      event,
      'relevance-score': over ? 0 : 1,
      'content-state': state,
      ...(staleAt ? { 'stale-date': staleAt } : {}),
      ...(event === 'end' && dismissAt ? { 'dismissal-date': dismissAt } : {}),
    },
  };
}

/**
 * One step to one live card. Its token is the card's own, never the phone's, so it can't go through sendMany.
 * Answers 'ok', 'invalid' (the card is gone from that phone) or 'retry'.
 */
async function sendCard(token, card) {
  if (!isConfigured()) return 'retry';
  const { bundleId } = getConfig();
  const push = (event) => sendOne(getSession(), token, JSON.stringify(buildCardPayload(card, event)), getProviderToken(),
    { topic: `${bundleId}.push-type.liveactivity`, pushType: 'liveactivity' });
  // An end keeps the score of the last update, so a finished card that stays a while hears that it is over before it ends.
  if (card.over && card.dismissAt > card.timestamp) await push('update');
  const { action, status, reason } = await push(card.over ? 'end' : 'update');
  if (action === 'retry') logger.warn('APNs live card send failed', { status, reason: reason || null });
  return action;
}

/**
 * A voice call to iPhones (PushKit). `tokens` are PushKit's own, which take nothing else. iOS starts the app for it, and
 * stops delivering them to an app that doesn't report a call each time: send one only when a call rings. Apple drops it
 * once the ringing is over. Same answer as sendMany.
 */
async function sendCall(tokens, data, secondsLeft) {
  if (!isConfigured() || !tokens.length) return { invalidTokens: [], acceptedTokens: [] };
  const { bundleId } = getConfig();
  const payload = JSON.stringify({ aps: {}, ...data });
  const results = await runLimited(tokens, MAX_CONCURRENCY, (token) => sendOne(getSession(), token, payload, getProviderToken(),
    { topic: `${bundleId}.voip`, pushType: 'voip', expiration: Math.floor(Date.now() / 1000) + secondsLeft }));
  for (const { action, status, reason } of results) {
    if (action !== 'ok') logger.warn('APNs call send failed', { status, reason: reason || null });
  }
  return {
    invalidTokens: results.filter((r) => r.action === 'invalid').map((r) => r.token),
    acceptedTokens: results.filter((r) => r.action === 'ok').map((r) => r.token),
  };
}

/** Close the shared HTTP/2 session (used on graceful shutdown / tests). */
function close() {
  if (_session && !_session.destroyed) _session.close();
  _session = null;
  _cachedToken = null;
}

module.exports = {
  isConfigured,
  isDeviceToken,
  isCardToken,
  buildPayload,
  classifyApnsFailure,
  getProviderToken,
  buildCardPayload,
  sendCard,
  sendCall,
  sendMany,
  close,
};
