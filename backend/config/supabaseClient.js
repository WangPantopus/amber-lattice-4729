const { createClient } = require('@supabase/supabase-js');
const WebSocket = require('ws');
const dbTiming = require('../utils/dbTiming');
const sharedReads = require('../utils/sharedReads');

function withNodeRealtimeTransport(options = {}) {
  const realtime = options.realtime || {};
  return {
    ...options,
    realtime: {
      ...realtime,
      transport: realtime.transport || WebSocket,
    },
  };
}

// A filter list too long for the gateway comes back as 414 (or 431), and a caller that ignores the error reads it
// as "no rows". Each one is named in the log by its table, never its values: at most one line a minute per table.
const tooLongWarnedAt = new Map();
function warnRequestTooLong(requestUrl, status) {
  const now = Date.now();
  if (now - (tooLongWarnedAt.get(requestUrl.pathname) || 0) < 60_000) return;
  tooLongWarnedAt.set(requestUrl.pathname, now);
  // Required here: the logger isn't needed to build a client.
  require('../utils/logger').warn('Database request refused as too long; split its id list', {
    path: requestUrl.pathname, status, url_chars: requestUrl.href.length,
  });
}

function createServerSupabaseClient(url, key, options = {}) {
  const fetchRequest = options.global?.fetch || globalThis.fetch;
  dbTiming.trackConnections(url);
  return createClient(url, key, withNodeRealtimeTransport({
    ...options,
    global: {
      ...options.global,
      // One request may have its reads shared and sent in turn (utils/sharedReads.js); any other call goes straight on.
      fetch: sharedReads.through(async (input, init) => {
        const requestUrl = new URL(input instanceof Request ? input.url : input);
        // Database/auth operations must finish before the apps' normal 20s
        // request timeout. Attachments can be up to 25 MB and get more time.
        // This signal stays active while the SDK consumes the response body.
        // Signing links is a small request, not a transfer: it keeps the database's deadline, so a slow Storage
        // costs a map or list answer its pictures (the apps then draw faces), never the whole answer.
        const transfers = requestUrl.pathname.includes('/storage/v1/') && !requestUrl.pathname.includes('/object/sign');
        const deadline = AbortSignal.timeout(transfers ? 60_000 : 10_000);
        const callerSignal = init.signal || (input instanceof Request ? input.signal : null);
        const signal = callerSignal ? AbortSignal.any([callerSignal, deadline]) : deadline;
        // Counted toward the request (or job) that made the call, for its log line (utils/dbTiming.js).
        const call = dbTiming.startCall(requestUrl, init.method || (input instanceof Request ? input.method : 'GET'),
          init.headers || (input instanceof Request ? input.headers : null));
        try {
          const response = await fetchRequest(input, { ...init, signal });
          dbTiming.endCall(call, response);
          if (response.status === 414 || response.status === 431) warnRequestTooLong(requestUrl, response.status);
          return response;
        } catch (error) {
          dbTiming.endCall(call, null);
          if (deadline.aborted && !callerSignal?.aborted) {
            // PostgREST retries network errors on reads. Mark deadline expiry
            // as cancellation so it cannot start another full timeout window.
            throw new DOMException('Supabase request timed out. Please try again.', 'AbortError');
          }
          throw error;
        }
      }),
    },
  }));
}

module.exports = {
  createServerSupabaseClient,
  withNodeRealtimeTransport,
};
