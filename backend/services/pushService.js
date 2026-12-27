/**
 * Push Service
 *
 * Delivers push notifications to iOS/Android devices via the platform
 * transports directly — APNs (HTTP/2, token-based .p8 auth) for iOS and
 * FCM (HTTP v1) for Android — with the legacy Expo path kept alive behind
 * `PUSH_EXPO_ENABLED` during the dual-write migration window.
 *
 * The public surface is unchanged from the Expo-only implementation
 * (saveToken / removeToken / removeAllTokens / sendToUser / sendToUsers /
 * checkReceipts) so every existing trigger point keeps the same
 * `{ title, body, data }` payload contract — only the transport changed.
 *
 * Provider selection lives in ./push/* (tokenRouting + per-provider
 * clients + dispatch); this file is the thin DB-bound orchestrator.
 *
 * See docs/push-native-migration.md.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { resolveRegistration } = require('./push/tokenRouting');
const { dispatchToTokens } = require('./push/dispatch');
const apnsClient = require('./push/apnsClient');
const fcmClient = require('./push/fcmClient');
const expoClient = require('./push/expoClient');

const senders = { apns: apnsClient, fcm: fcmClient, expo: expoClient };
const IN_CHUNK_SIZE = 100;

function chunkArray(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/**
 * Save or update a device push token, tagged with its platform + provider.
 * The token column is globally unique — upserting on it reassigns ownership
 * to the current user, preventing cross-account push leaks on shared
 * devices. `opts` carries the client-declared `{ platform, provider }`;
 * Expo tokens are auto-detected from their format.
 */
async function saveToken(userId, token, opts = {}) {
  if (!token || typeof token !== 'string' || token.trim() === '') {
    logger.warn('Empty push token rejected', { userId });
    return null;
  }

  const { platform, provider } = resolveRegistration({ token, ...opts });

  // Persistent-login (migration 160): link the token to the AuthDevice.device_id
  // that registered it so device revoke / logout can delete exactly its tokens.
  // Only written when the caller supplies it, so legacy callers keep the row's
  // existing linkage.
  const row = { user_id: userId, token, platform, provider, updated_at: new Date().toISOString() };
  if (typeof opts.deviceId === 'string' && opts.deviceId.trim()) {
    row.device_id = opts.deviceId.trim();
  }

  const { data, error } = await supabaseAdmin
    .from('PushToken')
    .upsert(row, { onConflict: 'token' })
    .select()
    .single();

  if (error) {
    logger.error('Failed to save push token', { error: error.message, userId });
    return null;
  }
  return data;
}

/** Remove a specific push token (e.g. on logout). */
async function removeToken(userId, token) {
  const { error } = await supabaseAdmin
    .from('PushToken')
    .delete()
    .eq('user_id', userId)
    .eq('token', token);

  if (error) {
    logger.error('Failed to remove push token', { error: error.message, userId });
  }
}

/** Remove all push tokens for a user (e.g. on account deletion). */
async function removeAllTokens(userId) {
  void require('./liveCards').signedOut(userId);
  const { error } = await supabaseAdmin
    .from('PushToken')
    .delete()
    .eq('user_id', userId);

  if (error) {
    logger.error('Failed to remove all push tokens', { error: error.message, userId });
  }
}

/**
 * Remove every push token registered by one device (persistent-login device
 * revoke / local logout with proof). `deviceId` is the client device UUID
 * (AuthDevice.device_id), not the AuthDevice row id.
 */
async function removeTokensForDevice(userId, deviceId) {
  if (!userId || !deviceId) return 0;
  // Whatever was on its Lock Screen about this person goes too (not waited for: signing out must not wait on Apple).
  void require('./liveCards').signedOut(userId, deviceId);
  const { data, error } = await supabaseAdmin
    .from('PushToken')
    .delete()
    .eq('user_id', userId)
    .eq('device_id', deviceId)
    .select('id');

  if (error) {
    logger.error('Failed to remove device push tokens', { error: error.message, userId, deviceId });
    return 0;
  }
  return Array.isArray(data) ? data.length : 0;
}

/** Dispatch one payload to a set of token rows and prune dead tokens. */
async function deliver(rows, message) {
  if (!rows || rows.length === 0) return;

  const { invalidTokens } = await dispatchToTokens(rows, senders, message);

  if (invalidTokens.length > 0) {
    for (const tokenChunk of chunkArray(invalidTokens, IN_CHUNK_SIZE)) {
      const { error } = await supabaseAdmin
        .from('PushToken')
        .delete()
        .in('token', tokenChunk);
      if (error) {
        logger.warn('Failed to prune invalid push tokens', { error: error.message, count: tokenChunk.length });
      }
    }
  }
}

/** Send a push notification to every device registered to one user. */
async function sendToUser(userId, { title, body, data }) {
  const { data: rows, error } = await supabaseAdmin
    .from('PushToken')
    .select('token, platform, provider')
    .eq('user_id', userId);

  if (error || !rows || rows.length === 0) return;
  await deliver(rows, { title, body, data });
}

/** Whether this person has any phone registered for pushes. A failed read throws: it is never "nobody to reach". */
async function hasRegistration(userId) {
  const { data, error } = await supabaseAdmin.from('PushToken').select('id').eq('user_id', userId).limit(1);
  if (error || !Array.isArray(data)) throw new Error('Push registration read unavailable');
  return data.length > 0;
}

/** Durable relay variant: no tokens is settled; DB/unknown provider results retry. */
async function sendToUserWithReceipt(userId, message, { settledRegistrationIds = null } = {}) {
  const { data: registrations, error } = await supabaseAdmin.from('PushToken')
    .select(settledRegistrationIds ? 'id, token, platform, provider' : 'token, platform, provider').eq('user_id', userId);
  if (error || !Array.isArray(registrations)) throw new Error('Push registration read unavailable');
  return sendToRegistrations(userId, registrations, message, { settledRegistrationIds });
}

/** sendToUserWithReceipt, for a caller that has read this person's registrations (id, token, platform, provider). */
async function sendToRegistrations(userId, registrations, message, { settledRegistrationIds = null } = {}) {
  const settled = new Set(settledRegistrationIds || []);
  const rows = registrations.filter((row) => !settled.has(row.id));
  if (rows.length === 0) return { acceptedCount: 0, unresolvedCount: 0, ...(settledRegistrationIds ? { acceptedRegistrationIds: [] } : {}) };
  const result = await dispatchToTokens(rows, senders, message, { receipt: true, registrationReceipts: !!settledRegistrationIds });
  if (result.invalidTokens.length > 0) {
    // Bind cleanup to the current recipient: a shared device can change owners
    // while the provider is processing this request.
    const { error: pruneError } = await supabaseAdmin.from('PushToken').delete()
      .eq('user_id', userId).in('token', result.invalidTokens);
    if (pruneError) logger.warn('Deferred invalid push token cleanup', { count: result.invalidTokens.length });
  }
  const accepted = new Set(result.acceptedTokens || []);
  return { acceptedCount: result.acceptedCount, unresolvedCount: result.unresolvedCount,
    ...(settledRegistrationIds ? { acceptedRegistrationIds: rows.filter((row) => accepted.has(row.token)).map((row) => row.id) } : {}) };
}

/**
 * Send to every device of a user EXCEPT one (security notices about a device
 * go to the user's other devices). `exceptDeviceId` = AuthDevice.device_id.
 */
async function sendToUserExcludingDevice(userId, exceptDeviceId, { title, body, data }) {
  const { data: rows, error } = await supabaseAdmin
    .from('PushToken')
    .select('token, platform, provider, device_id')
    .eq('user_id', userId);

  if (error || !rows || rows.length === 0) return;
  const targets = exceptDeviceId
    ? rows.filter((r) => r.device_id !== exceptDeviceId)
    : rows;
  await deliver(targets, { title, body, data });
}

/** Send only to the tokens of one device (e.g. silent `session_revoked`). */
async function sendToDevice(userId, deviceId, { title, body, data }) {
  if (!userId || !deviceId) return;
  const { data: rows, error } = await supabaseAdmin
    .from('PushToken')
    .select('token, platform, provider')
    .eq('user_id', userId)
    .eq('device_id', deviceId);

  if (error || !rows || rows.length === 0) return;
  await deliver(rows, { title, body, data });
}

/** Send a push notification to every device of many users at once. */
async function sendToUsers(userIds, { title, body, data }) {
  if (!userIds || userIds.length === 0) return;

  const uniqueIds = [...new Set(userIds)];
  const rows = [];
  for (const idChunk of chunkArray(uniqueIds, IN_CHUNK_SIZE)) {
    const { data: chunkRows, error } = await supabaseAdmin
      .from('PushToken')
      .select('token, platform, provider')
      .in('user_id', idChunk);

    if (error) {
      logger.warn('Failed to read push tokens for batch', { error: error.message, count: idChunk.length });
      continue;
    }
    if (chunkRows && chunkRows.length > 0) rows.push(...chunkRows);
  }

  if (rows.length === 0) return;
  await deliver(rows, { title, body, data });
}

/** Best-effort Expo receipt drain, retained for the dual-write window. */
function checkReceipts() {
  return expoClient.checkReceipts();
}

module.exports = {
  saveToken,
  removeToken,
  removeAllTokens,
  removeTokensForDevice,
  sendToUser,
  hasRegistration,
  sendToUserWithReceipt,
  sendToRegistrations,
  sendToUserExcludingDevice,
  sendToDevice,
  sendToUsers,
  checkReceipts, // exported for testing / scheduled drain
};
