'use strict';

/**
 * The relay (TURN) a call's sound goes through, and its short-lived credentials. No provider is written into the code; the
 * environment names one, in either of two ways:
 *
 *   CALL_TURN_URLS     comma-separated turn:/turns: addresses, with
 *   CALL_TURN_SECRET   the shared secret of a TURN server's REST credentials (coturn's use-auth-secret; several hosts too)
 *
 *   CALL_ICE_URL       an HTTPS address that answers { iceServers: [...] } to a POST { ttl }, with
 *   CALL_ICE_TOKEN     its bearer token (Cloudflare Realtime TURN's generate-ice-servers answers this)
 *
 * Neither set: no calls (isConfigured), and the apps show no phone button.
 *
 * CALL_ICE_POLICY is 'relay' unless set to 'all'. A direct connection shows each person the other's internet address,
 * which gives away roughly where they are, so calls are relayed always. The apps do what this server says, so the choice
 * can change without a new version of them.
 */

const crypto = require('crypto');
const logger = require('../../utils/logger');
const { unavailable } = require('./callAccess');

/** The longest a call can go on, and how long its credentials work: a relay may refuse to renew with old ones. */
const MAX_CALL_MS = 4 * 60 * 60 * 1000;
const TTL_SECONDS = MAX_CALL_MS / 1000 + 600;
const REQUEST_TIMEOUT_MS = 4000;

const turnUrls = () => String(process.env.CALL_TURN_URLS || '').split(',').map((url) => url.trim()).filter(Boolean);

function isConfigured() {
  return Boolean((turnUrls().length && process.env.CALL_TURN_SECRET) || (process.env.CALL_ICE_URL && process.env.CALL_ICE_TOKEN));
}

function policy() {
  return process.env.CALL_ICE_POLICY === 'all' ? 'all' : 'relay';
}

/** Only addresses a browser may use, and only the relay's own while calls are relayed. */
function usable(servers) {
  const out = [];
  for (const server of servers) {
    const urls = [server?.urls ?? server?.url].flat().filter((url) => typeof url === 'string'
      && (policy() === 'relay' ? /^turns?:/i : /^(stun|turn)s?:/i).test(url) && !/:53(\?|$)/.test(url));
    if (!urls.length) continue;
    out.push({ urls, ...(server.username ? { username: String(server.username) } : {}),
      ...(server.credential ? { credential: String(server.credential) } : {}) });
  }
  return out;
}

async function fromAddress() {
  const response = await fetch(process.env.CALL_ICE_URL, {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.CALL_ICE_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ttl: TTL_SECONDS }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`status ${response.status}`);
  const answer = await response.json();
  return [answer.iceServers ?? answer.ice_servers ?? []].flat();
}

/** { ice_servers, ice_transport_policy } for one device on one call. Throws (503) when the relay can't be had. */
async function forCall() {
  if (!isConfigured()) throw Object.assign(new Error("Calls aren't available yet."), { status: 503, code: 'CALLS_UNAVAILABLE' });
  let servers;
  try {
    if (turnUrls().length && process.env.CALL_TURN_SECRET) {
      // Nothing about the person: the name says when it ends, and is new each time.
      const username = `${Math.floor(Date.now() / 1000) + TTL_SECONDS}:${crypto.randomBytes(6).toString('hex')}`;
      const credential = crypto.createHmac('sha1', process.env.CALL_TURN_SECRET).update(username).digest('base64');
      servers = usable([{ urls: turnUrls(), username, credential }]);
    } else {
      servers = usable(await fromAddress());
    }
  } catch (err) {
    logger.error('calls.relay_unavailable', { error: err.message });
    throw unavailable();
  }
  if (!servers.length) {
    logger.error('calls.relay_unavailable', { error: 'no usable address' });
    throw unavailable();
  }
  return { ice_servers: servers, ice_transport_policy: policy() };
}

module.exports = { isConfigured, policy, forCall, MAX_CALL_MS };
