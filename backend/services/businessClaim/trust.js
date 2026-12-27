'use strict';

// The public page's trust lines (contract §5.5, board P1): licence, bond, insurance and the other official lines of
// records a proof linked to the business, from the public records module (trustLinesFor). Only with business_claim on
// for the viewer (everyone, or a signed-in viewer on the beta list); off, the keys are absent.

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isFeatureEnabled } = require('../featureFlagService');
const sources = require('./sources');
const { recordFromCatalog } = require('./proofs');

/**
 * Each official line's key, the same in the business file and on the public page, so an owner's answer stays with its
 * line however the records module orders them: '<kind>:<record id>' ('bond:3f2a…') when the line names its record,
 * else its kind ('licence'), and 'licence_2', 'licence_3' for a second line of the same kind.
 */
function lineKeys(lines) {
  const seen = {};
  return (lines || []).map((line) => {
    if (line.record_id) return `${line.kind}:${line.record_id}`;
    seen[line.kind] = (seen[line.kind] || 0) + 1;
    return seen[line.kind] > 1 ? `${line.kind}_${seen[line.kind]}` : line.kind;
  });
}

/** The owner's dated answer to an official line, as the public page shows it (never who wrote it). */
function publicResponse(override) {
  const response = override?.response;
  return response && response.text ? { text: response.text, at: response.at || null } : null;
}

/** Did the official record this business proved leave its registry? Unread counts as yes: then nothing is claimed for it. */
async function recordGone(businessUserId) {
  const { data, error } = await supabaseAdmin.from('PublicBusinessRecord').select('id')
    .eq('business_user_id', businessUserId).not('gone_at', 'is', null).limit(1);
  if (error) logger.warn('businessClaim.record_gone_unread', { businessUserId, error: error.message });
  return Boolean(error) || data.length > 0;
}

/**
 * @param {string} businessUserId
 * @param {object|null} viewer  req.user, or null for a signed-out viewer
 * @returns {Promise<{ trust_lines, trust_source, trust_checked_on } | null>} null (switch off): add no keys. With the
 *   switch on the keys are always there, an empty list when nothing is linked: a signed-out viewer can't read the
 *   switch, so the apps take the keys' presence as "on" (the page's verified mark, board P1).
 */
async function trustFor(businessUserId, viewer) {
  try {
    if (!await isFeatureEnabled('business_claim', viewer || null)) return null;
  } catch (err) {
    logger.warn('businessClaim.trust_flag_failed', { error: err.message });
    return null;
  }
  // No `today`: the records module takes the day in the record's own state, as YYYY-MM-DD (a Date never matched).
  let { value } = await sources.call('records', 'trustLinesFor', [businessUserId, {}], null);
  const { data: profile } = await supabaseAdmin.from('BusinessProfile').select('attributes')
    .eq('business_user_id', businessUserId).maybeSingle();
  if (!value || !Array.isArray(value.trust_lines) || !value.trust_lines.length) {
    const pantopusId = profile?.attributes?.catalog_ids?.pantopus_id;
    // A record that left its registry isn't shown from the month-old copy in the catalog as if it were still there.
    if (pantopusId && profile?.attributes?.claim && !await recordGone(businessUserId)) {
      const { value: place } = await sources.call('catalog', 'byId', [pantopusId], null);
      const reg = recordFromCatalog(place);
      if (reg) {
        const res = await sources.call('records', 'trustLinesForRecord', [reg, {}], null);
        if (res.value?.trust_lines?.length) value = res.value;
      }
    }
  }
  if (!value || !Array.isArray(value.trust_lines) || !value.trust_lines.length) {
    return { trust_lines: [], trust_source: null, trust_checked_on: null };
  }
  // Plan rule 3: the owner can answer an official line; the page shows the answer, dated, beside it.
  const overrides = profile?.attributes?.file_overrides || {};
  const keys = lineKeys(value.trust_lines);
  return {
    trust_lines: value.trust_lines.map((line, i) => {
      const response = publicResponse(overrides[keys[i]]);
      return {
        kind: line.kind, text: line.text, state: line.state, source_label: line.source_label || null,
        checked_on: line.checked_on || null, ...(response ? { response } : {}),
      };
    }),
    trust_source: value.trust_source || null,
    trust_checked_on: value.trust_checked_on || null,
  };
}

module.exports = { trustFor, lineKeys, publicResponse };
