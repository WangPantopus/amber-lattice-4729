// ============================================================
// ALERTING SERVICE
// Sends operational alerts to Slack and/or PagerDuty.
// Used by payment jobs and ops endpoints for critical events.
//
// Configuration (env vars):
//   SLACK_ALERTS_WEBHOOK_URL   — Slack incoming webhook URL
//   PAGERDUTY_ROUTING_KEY      — PagerDuty Events API v2 routing key
//   ALERTS_ENABLED             — "true" to enable (default: enabled in production)
// ============================================================

const logger = require('../utils/logger');

const SLACK_WEBHOOK_URL = process.env.SLACK_ALERTS_WEBHOOK_URL;
const PAGERDUTY_ROUTING_KEY = process.env.PAGERDUTY_ROUTING_KEY;
const ALERTS_ENABLED = process.env.ALERTS_ENABLED !== 'false' &&
  (process.env.NODE_ENV === 'production' || process.env.ALERTS_ENABLED === 'true');

// Severity levels: critical (pages), warning (Slack only), info (Slack only)
const SEVERITY = {
  CRITICAL: 'critical',
  WARNING: 'warning',
  INFO: 'info',
};

/**
 * Send an alert to configured channels.
 * @param {object} opts
 * @param {string} opts.severity - 'critical' | 'warning' | 'info'
 * @param {string} opts.title - Short alert title
 * @param {string} opts.message - Detailed alert message
 * @param {object} [opts.metadata] - Additional context (paymentId, count, etc.)
 * @param {string} [opts.dedup_key] - Deduplication key for PagerDuty
 * @param {string} [opts.routing_key] - Server-selected paging destination for this incident.
 * @param {boolean} [opts.report] - Return { slack, pagerDuty } instead of undefined.
 * Each result is disabled, skipped, accepted, failed or unknown. Acceptance is only a
 * provider receipt. It cannot confirm delivery, acknowledgment or incident resolution.
 */
async function sendAlert(opts) {
  const { severity, title, message, metadata = {}, dedup_key, report = false } = opts;
  if (!ALERTS_ENABLED) {
    logger.info('[alerting] Alert suppressed (ALERTS_ENABLED=false)', { severity, title });
    return report ? { slack: 'disabled', pagerDuty: 'disabled' } : undefined;
  }

  logger.warn('[alerting] Sending alert', { severity, title, metadata });

  // Keep channel failures independent. Existing callers still receive no result.
  const [slack, pagerDuty] = await Promise.allSettled([
    SLACK_WEBHOOK_URL ? sendSlackAlert({ severity, title, message, metadata }) : 'disabled',
    severity === SEVERITY.CRITICAL ? sendPagerDutyAlert({ title, message, metadata, dedup_key }, routeFor(opts)) : 'skipped',
  ]);
  if (report) return { slack: outcome(slack), pagerDuty: outcome(pagerDuty) };
}

const outcome = (result) => result.status === 'fulfilled' ? result.value : 'unknown';
const refusal = (status) => status >= 400 && status < 500 && status !== 408 ? 'failed' : 'unknown';

async function sendSlackAlert({ severity, title, message, metadata }) {
  const emoji = severity === SEVERITY.CRITICAL ? ':rotating_light:'
    : severity === SEVERITY.WARNING ? ':warning:'
    : ':information_source:';

  const metaLines = Object.entries(metadata)
    .map(([k, v]) => `*${k}:* ${v}`)
    .join('\n');

  const payload = {
    text: `${emoji} *[${severity.toUpperCase()}] ${title}*`,
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `${emoji} *[${severity.toUpperCase()}] ${title}*\n${message}`,
        },
      },
      ...(metaLines ? [{
        type: 'section',
        text: { type: 'mrkdwn', text: metaLines },
      }] : []),
      {
        type: 'context',
        elements: [{
          type: 'mrkdwn',
          text: `_${new Date().toISOString()} · pantopus-backend_`,
        }],
      },
    ],
  };

  try {
    const res = await fetch(SLACK_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      logger.error('[alerting] Slack webhook failed', { status: res.status });
      return refusal(res.status);
    }
    return res.status === 200 && (await res.text()).trim() === 'ok' ? 'accepted' : 'unknown';
  } catch {
    logger.error('[alerting] Slack webhook outcome unknown');
    return 'unknown';
  }
}

// Only callers that omit the destination use the general alert channel.
// A missing dedicated route must never send or resolve a page elsewhere.
function routeFor(opts) {
  const route = Object.hasOwn(opts, 'routing_key') ? opts.routing_key : PAGERDUTY_ROUTING_KEY;
  return typeof route === 'string' ? route.trim() : '';
}

async function sendPagerDutyAlert({ title, message, metadata, dedup_key }, route) {
  if (!route) return 'disabled';
  return pagerDutyEvent(route, 'trigger', dedup_key || `pantopus-${title.replace(/\s+/g, '-').toLowerCase()}-${Date.now()}`, {
    summary: `[Pantopus] ${title}: ${message}`,
    severity: 'critical',
    source: 'pantopus-backend',
    custom_details: metadata,
  });
}

/** Resolve only the original alert. Never derive a new key or send a second trigger. */
async function resolvePagerDutyAlert(opts = {}) {
  const { dedup_key } = opts;
  const route = routeFor(opts);
  if (!ALERTS_ENABLED || !route) return 'disabled';
  if (typeof dedup_key !== 'string' || !dedup_key.trim()) return 'failed';
  return pagerDutyEvent(route, 'resolve', dedup_key);
}

async function pagerDutyEvent(route, action, key, details) {
  const payload = {
    routing_key: route,
    event_action: action,
    dedup_key: key,
    ...(details ? { payload: details } : {}),
  };
  try {
    const res = await fetch('https://events.pagerduty.com/v2/enqueue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      logger.error('[alerting] PagerDuty request failed', { action, status: res.status });
      return refusal(res.status);
    }
    const receipt = await res.json();
    return res.status === 202 && receipt?.status === 'success' && receipt.dedup_key === key ? 'accepted' : 'unknown';
  } catch {
    logger.error('[alerting] PagerDuty outcome unknown', { action });
    return 'unknown';
  }
}

module.exports = {
  sendAlert,
  resolvePagerDutyAlert,
  takesRoutingKey: true,
  SEVERITY,
};
