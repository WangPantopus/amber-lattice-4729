/**
 * Provider-agnostic push dispatch (pure orchestration).
 *
 * Groups a user's stored token rows by transport provider and hands each
 * group to its sender. Senders are injected so this stays free of network
 * and credential concerns and is unit-testable in isolation.
 *
 * Each sender implements:
 *   - `isConfigured(): boolean`
 *   - `sendMany(tokens: string[], message): Promise<{ invalidTokens: string[] }>`
 *
 * One provider failing (or being unconfigured) never blocks the others —
 * we collect the invalid tokens that each provider reported so the caller
 * can prune them in a single delete.
 *
 * See docs/push-native-migration.md.
 */

const { classifyProvider, takesNotices } = require('./tokenRouting');
const logger = require('../../utils/logger');

const SEND_ORDER = ['apns', 'fcm', 'expo'];

/**
 * @param {Array<{token:string,platform?:string,provider?:string}>} rows
 * @param {{apns:object,fcm:object,expo:object}} senders
 * @param {{title?:string,body?:string,data?:object}} message
 * @returns {Promise<{invalidTokens:string[], counts:Record<string,number>}>}
 */
async function dispatchToTokens(allRows, senders, message, { receipt = false, registrationReceipts = false } = {}) {
  // An iPhone's call token (PushKit) isn't one to try or to wait for here.
  const rows = (allRows || []).filter(takesNotices);
  const groups = { apns: [], fcm: [], expo: [] };
  for (const row of rows) {
    if (!row || !row.token) continue;
    const provider = classifyProvider(row);
    if (groups[provider]) groups[provider].push(row.token);
  }

  const invalidTokens = [];
  const acceptedTokens = [];
  const counts = { apns: 0, fcm: 0, expo: 0 };
  let acceptedCount = 0;
  let unresolvedCount = rows.filter((row) => row?.token && !groups[classifyProvider(row)]).length;

  for (const provider of SEND_ORDER) {
    const tokens = groups[provider];
    if (tokens.length === 0) continue;

    const sender = senders[provider];
    if (!sender || typeof sender.sendMany !== 'function') { unresolvedCount += tokens.length; continue; }

    if (!sender.isConfigured()) {
      unresolvedCount += tokens.length;
      logger.debug('Push provider not configured — skipping', {
        provider,
        skipped: tokens.length,
      });
      continue;
    }

    counts[provider] = tokens.length;
    try {
      const result = await sender.sendMany(tokens, message);
      const accepted = new Set(Array.isArray(result?.acceptedTokens) ? result.acceptedTokens : []);
      const invalid = new Set(Array.isArray(result?.invalidTokens) ? result.invalidTokens : []);
      acceptedCount += tokens.filter((token) => accepted.has(token)).length;
      if (registrationReceipts) acceptedTokens.push(...tokens.filter((token) => accepted.has(token)));
      unresolvedCount += tokens.filter((token) => !accepted.has(token) && !invalid.has(token)).length;
      // Correlate provider acceptance with a stored notification without
      // recording device tokens, message text, or private recipient identity.
      const notificationId = message?.data?.notificationId;
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(notificationId || '')) {
        logger.info('Push provider acceptance', {
          notificationId,
          provider,
          attemptedCount: tokens.length,
          acceptedCount: tokens.filter((token) => accepted.has(token)).length,
        });
      }
      if (result && Array.isArray(result.invalidTokens)) {
        invalidTokens.push(...result.invalidTokens);
      }
    } catch (err) {
      unresolvedCount += tokens.length;
      // A transport-level failure shouldn't drop the other providers.
      logger.error('Push provider send failed', {
        provider,
        error: err.message,
      });
    }
  }

  return { invalidTokens, counts, ...(receipt ? { acceptedCount, unresolvedCount } : {}), ...(registrationReceipts ? { acceptedTokens } : {}) };
}

module.exports = { dispatchToTokens, SEND_ORDER };
