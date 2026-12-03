'use strict';

// The public page's trust lines (contract §5.5, board P1): licence, bond, insurance and the other official lines of
// records a proof linked to the business, from the public records module (trustLinesFor). Only with business_claim on
// for the viewer (everyone, or a signed-in viewer on the beta list); off, the keys are absent.

const logger = require('../../utils/logger');
const { isFeatureEnabled } = require('../featureFlagService');
const sources = require('./sources');

/**
 * @param {string} businessUserId
 * @param {object|null} viewer  req.user, or null for a signed-out viewer
 * @returns {Promise<{ trust_lines, trust_source, trust_checked_on } | null>} null: add no keys
 */
async function trustFor(businessUserId, viewer) {
  try {
    if (!await isFeatureEnabled('business_claim', viewer || null)) return null;
  } catch (err) {
    logger.warn('businessClaim.trust_flag_failed', { error: err.message });
    return null;
  }
  const { value } = await sources.call('records', 'trustLinesFor', [businessUserId, { today: new Date() }], null);
  if (!value || !Array.isArray(value.trust_lines) || !value.trust_lines.length) return null;
  return {
    trust_lines: value.trust_lines.map((line) => ({
      kind: line.kind, text: line.text, state: line.state, source_label: line.source_label || null,
      checked_on: line.checked_on || null,
    })),
    trust_source: value.trust_source || null,
    trust_checked_on: value.trust_checked_on || null,
  };
}

module.exports = { trustFor };
