'use strict';

/**
 * How much one caller may ask of the public MCP server (M-INV-6). Counted in this process, as every limiter in this
 * API is (production runs one API process; no Redis is configured anywhere in it), so a restart starts fresh.
 *
 *   anyone            30 a minute and 500 a day, per IP (an IPv6 /64 is one caller)
 *   a partner key     120 a minute, per partner (MCP_PARTNER_KEYS)
 *
 * One JSON-RPC message is one request, so a batch of five spends five.
 */

const { clientIpKey } = require('../utils/clientIpKey');
const { partnerOf } = require('./config');

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const ANON_PER_MINUTE = 30;
const ANON_PER_DAY = 500;
const PARTNER_PER_MINUTE = 120;
const MAX_KEYS = 50_000;

/** A fixed-window counter: key → how many in the window that started at `since`. */
function windowCounter(windowMs) {
  const seen = new Map();
  let lastSweep = 0;
  const sweep = (now) => {
    if (now - lastSweep < windowMs && seen.size < MAX_KEYS) return;
    lastSweep = now;
    for (const [key, entry] of seen) if (now - entry.since >= windowMs) seen.delete(key);
    // Still full of live keys (a flood from many addresses): the oldest go first.
    for (const key of seen.keys()) {
      if (seen.size < MAX_KEYS) break;
      seen.delete(key);
    }
  };
  return {
    /** The seconds to wait before `cost` more fit under `limit`, or 0 when they fit now. Counts nothing. */
    wait(key, limit, cost = 1, now = Date.now()) {
      const entry = seen.get(key);
      if (!entry || now - entry.since >= windowMs || entry.used + cost <= limit) return 0;
      return Math.max(1, Math.ceil((entry.since + windowMs - now) / 1000));
    },
    /** Counts `cost` for this key. */
    add(key, cost = 1, now = Date.now()) {
      sweep(now);
      const entry = seen.get(key);
      if (!entry || now - entry.since >= windowMs) seen.set(key, { since: now, used: cost });
      else entry.used += cost;
    },
    clear() { seen.clear(); },
  };
}

const perMinute = windowCounter(MINUTE_MS);
const perDay = windowCounter(DAY_MS);

/** Who a request counts as: a partner by its key, anyone else by where it comes from. */
function callerOf(req) {
  const partner = partnerOf(req);
  return partner ? { key: `partner:${partner}`, partner } : { key: `ip:${clientIpKey(req)}`, partner: null };
}

/**
 * Spend `cost` requests for this caller: { ok: true } or { ok: false, retryAfter, scope: 'minute'|'day' }.
 * A refused request spends nothing, in either window.
 */
function spend(caller, cost = 1, now = Date.now()) {
  const minuteLimit = caller.partner ? PARTNER_PER_MINUTE : ANON_PER_MINUTE;
  const dayWait = caller.partner ? 0 : perDay.wait(caller.key, ANON_PER_DAY, cost, now);
  if (dayWait) return { ok: false, retryAfter: dayWait, scope: 'day' };
  const minuteWait = perMinute.wait(caller.key, minuteLimit, cost, now);
  if (minuteWait) return { ok: false, retryAfter: minuteWait, scope: 'minute' };
  perMinute.add(caller.key, cost, now);
  if (!caller.partner) perDay.add(caller.key, cost, now);
  return { ok: true };
}

module.exports = { ANON_PER_MINUTE, ANON_PER_DAY, PARTNER_PER_MINUTE, callerOf, spend, _reset: () => { perMinute.clear(); perDay.clear(); } };
