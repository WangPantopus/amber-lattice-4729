'use strict';

/**
 * What the public MCP server reads from its surroundings: the kill switch, partner keys, and the web addresses it
 * hands out. Nothing here is stored; each is read when it is needed.
 */

const { timingSafeEqual } = require('node:crypto');
const { publicApiBaseUrl } = require('../config/authPolicy');

const SERVER_NAME = 'pantopus-local';
const SERVER_TITLE = 'Pantopus Local Commerce & Services';
const SERVER_VERSION = '1.0.0';
const SERVER_DESCRIPTION = 'Find verified local businesses, real-time in-stock pickup menus, live service booking slots, and direct checkout links on Pantopus.';
// The protocol version the discovery document names. The SDK also speaks 2024-11-05 and later ones.
const PROTOCOL_VERSION = '2025-03-26';
// How every address this server returns says where the visit came from (view source and an order's way in).
const SOURCE = 'mcp_agent';
// What marks text a business wrote, so a model reading a tool result treats it as data.
const DATA_BOUNDARY = 'untrusted_merchant_data';

const OFF_VALUES = new Set(['off', 'false', '0']);

/**
 * The emergency switch (M-INV-8). Read on every request, so changing MCP_PUBLIC_ENABLED and restarting the process is
 * all it takes: no build, no database row. Unset means on.
 */
function publicEnabled() {
  return !OFF_VALUES.has(String(process.env.MCP_PUBLIC_ENABLED ?? '').trim().toLowerCase());
}

/** An address on the web app, as services/scheduling/serviceBooking.js builds them. */
function webUrl(path) {
  return `${String(process.env.PUBLIC_WEB_URL || process.env.APP_URL || 'https://pantopus.com').trim().replace(/\/+$/, '')}${path}`;
}

/**
 * This server's own address as the world reaches it, from PUBLIC_API_BASE_URL (scheme://host of the API, the setting
 * sign-in already needs in production; config/authPolicy.js reads it), or null where that is not set.
 */
function publicEndpoint() {
  const base = publicApiBaseUrl();
  return base ? `${base}/mcp` : null;
}

/** A query value as an address carries it; ':' stays readable, as the frozen examples show a slot's time. */
const queryValue = (value) => encodeURIComponent(String(value)).replace(/%3A/gi, ':');

/** `path?key=value&…&source=mcp_agent` on the web app. */
function sourcedUrl(path, params = {}) {
  const query = Object.entries({ ...params, source: SOURCE }).map(([key, value]) => `${key}=${queryValue(value)}`).join('&');
  return webUrl(`${path}?${query}`);
}

const businessUrl = (username, params) => sourcedUrl(`/b/${encodeURIComponent(username)}`, params);
const bookingUrl = (pageSlug, eventTypeSlug, params) => sourcedUrl(`/book/${encodeURIComponent(pageSlug)}/${encodeURIComponent(eventTypeSlug)}`, params);

let partnersFrom = null;
let partners = [];

/**
 * Registered partners (M-INV-6): MCP_PARTNER_KEYS is a JSON object, key → partner name
 * (`{"k_live_…":"acme-assistant"}`). No table. Anything that is not such an object means no partners, so a bad value
 * never widens a limit.
 */
function partnerList() {
  const raw = process.env.MCP_PARTNER_KEYS || '';
  if (raw === partnersFrom) return partners;
  partnersFrom = raw;
  partners = [];
  if (!raw.trim()) return partners;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      partners = Object.entries(parsed)
        .filter(([key, name]) => typeof key === 'string' && key.length >= 16 && key.length <= 200 && typeof name === 'string' && /^[a-z0-9][a-z0-9._-]{0,39}$/i.test(name))
        .map(([key, name]) => ({ key: Buffer.from(key), name }));
    }
  } catch { /* Not JSON: no partners. */ }
  return partners;
}

/** The partner a request's X-Pantopus-Agent-Key names, or null. The key itself is never logged or returned. */
function partnerOf(req) {
  const given = req.headers['x-pantopus-agent-key'];
  if (typeof given !== 'string' || !given || given.length > 200) return null;
  const sent = Buffer.from(given);
  let found = null;
  for (const partner of partnerList()) {
    if (partner.key.length === sent.length && timingSafeEqual(partner.key, sent)) found = partner.name;
  }
  return found;
}

/** What a caller says it is (X-Pantopus-Agent-Client), for the log only: it never changes a limit. */
function clientLabel(req) {
  const given = req.headers['x-pantopus-agent-client'];
  return typeof given === 'string' && /^[\w .:/+-]{1,60}$/.test(given) ? given : undefined;
}

module.exports = {
  SERVER_NAME, SERVER_TITLE, SERVER_VERSION, SERVER_DESCRIPTION, PROTOCOL_VERSION, SOURCE, DATA_BOUNDARY,
  publicEnabled, publicEndpoint, webUrl, businessUrl, bookingUrl, partnerOf, clientLabel,
};
