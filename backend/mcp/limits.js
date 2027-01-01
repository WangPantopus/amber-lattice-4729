'use strict';

/**
 * How much one caller may ask of the public MCP server (M-INV-6). Counted in this process, as every limiter in this
 * API is (production runs one API process; no Redis is configured anywhere in it), so a restart starts fresh.
 *
 *   anyone            30 a minute and 500 a day, per IP (an IPv6 /64 is one caller)
 *   a partner key     120 a minute, per partner (MCP_PARTNER_KEYS)
 *
 * One JSON-RPC message is one request, so a batch of five spends five.
 *
 * And a ceiling for everyone together, because the tools do real database work in the API's own process and many
 * addresses at 30 a minute each must not crowd out the app's own people:
 *
 *   everyone          600 requests a minute, and 8 tool calls at work at once
 *
 * Over either, the answer is 503 with Retry-After at once, and nothing is spent. A tool call counts as at work until
 * its reads have really finished, also after its caller was answered with a timeout. The eight places are for tool
 * calls alone: `initialize`, `tools/list` and `ping` read nothing and are answered while every place is taken.
 */

const { clientIpKey } = require('../utils/clientIpKey');
const { partnerOf } = require('./config');

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const ANON_PER_MINUTE = 30;
const ANON_PER_DAY = 500;
const PARTNER_PER_MINUTE = 120;
const EVERYONE_PER_MINUTE = 600;
const MAX_TOOLS_AT_WORK = 8;
const EVERYONE = 'everyone';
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
    /** Gives `cost` back to this key, while the window it was counted in is still open. */
    remove(key, cost = 1, now = Date.now()) {
      const entry = seen.get(key);
      if (entry && now - entry.since < windowMs) entry.used = Math.max(0, entry.used - cost);
    },
    clear() { seen.clear(); },
  };
}

const perMinute = windowCounter(MINUTE_MS);
const perDay = windowCounter(DAY_MS);
const everyonePerMinute = windowCounter(MINUTE_MS);
let atWork = 0;

/** Who a request counts as: a partner by its key, anyone else by where it comes from. */
function callerOf(req) {
  const partner = partnerOf(req);
  return partner ? { key: `partner:${partner}`, partner } : { key: `ip:${clientIpKey(req)}`, partner: null };
}

/**
 * Spend `cost` requests for this caller: { ok: true } or { ok: false, retryAfter, scope: 'server'|'minute'|'day' }.
 * A refused request spends nothing, in either window. (A batch is spent in two steps, its first message before its
 * body is read: the caller of a batch refused at the second step gives the first back with `refund`.)
 */
function spend(caller, cost = 1, now = Date.now()) {
  // The whole server first: a caller refused because everyone together is over the ceiling spends none of their own.
  const everyoneWait = everyonePerMinute.wait(EVERYONE, EVERYONE_PER_MINUTE, cost, now);
  if (everyoneWait) return { ok: false, retryAfter: everyoneWait, scope: 'server' };
  const minuteLimit = caller.partner ? PARTNER_PER_MINUTE : ANON_PER_MINUTE;
  const dayWait = caller.partner ? 0 : perDay.wait(caller.key, ANON_PER_DAY, cost, now);
  if (dayWait) return { ok: false, retryAfter: dayWait, scope: 'day' };
  const minuteWait = perMinute.wait(caller.key, minuteLimit, cost, now);
  if (minuteWait) return { ok: false, retryAfter: minuteWait, scope: 'minute' };
  perMinute.add(caller.key, cost, now);
  if (!caller.partner) perDay.add(caller.key, cost, now);
  everyonePerMinute.add(EVERYONE, cost, now);
  return { ok: true };
}

/** Gives back `cost` requests that `spend` counted for a request the limits then refused. */
function refund(caller, cost = 1, now = Date.now()) {
  perMinute.remove(caller.key, cost, now);
  if (!caller.partner) perDay.remove(caller.key, cost, now);
  everyonePerMinute.remove(EVERYONE, cost, now);
}

/** Whether as many tool calls are at work as the server allows: one more would be refused. */
const busy = () => atWork >= MAX_TOOLS_AT_WORK;

/**
 * A tool call starts work: false when as many as the server allows are at work already. Every true is followed by
 * exactly one `finishWork`, when the tool's own promise settles (not when its caller was answered).
 */
function startWork() {
  if (atWork >= MAX_TOOLS_AT_WORK) return false;
  atWork += 1;
  return true;
}

function finishWork() {
  atWork = Math.max(0, atWork - 1);
}

module.exports = {
  ANON_PER_MINUTE, ANON_PER_DAY, PARTNER_PER_MINUTE, EVERYONE_PER_MINUTE, MAX_TOOLS_AT_WORK,
  callerOf, spend, refund, busy, startWork, finishWork,
  _reset: () => { perMinute.clear(); perDay.clear(); everyonePerMinute.clear(); atWork = 0; },
  _atWork: () => atWork,
};
