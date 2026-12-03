'use strict';

// The Stripe Connect cross-check (plan §4, anti-hijacking): when a claimed business's connected account reports the
// legal entity name Stripe verified, a name that doesn't agree with BusinessPrivate.legal_name is put in front of a
// reviewer (the audit log line `business_claim.kyb_mismatch` and a warning the ops alerts read). It changes nothing for
// the business. Each Stripe name is checked once.

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { writeAuditLog } = require('../../utils/businessPermissions');
const { namesAgree } = require('../../utils/businessTieRule');

/** The verified company name on a Connect account, or null when Stripe hasn't verified one. */
function verifiedLegalName(account) {
  if (!account || account.business_type !== 'company') return null;
  const name = account.company?.name;
  if (!name || !account.details_submitted || !account.charges_enabled) return null;
  const due = [...(account.requirements?.currently_due || []), ...(account.requirements?.past_due || [])];
  if (due.some((field) => String(field).startsWith('company.'))) return null;
  return String(name).trim();
}

/** @param {object} account  the Stripe account from account.updated; @param {string|null} userId  its StripeAccount.user_id */
async function checkConnectLegalName(account, userId) {
  const stripeName = verifiedLegalName(account);
  if (!stripeName || !userId) return;
  const [{ data: profile }, { data: priv }] = await Promise.all([
    supabaseAdmin.from('BusinessProfile').select('attributes').eq('business_user_id', userId).maybeSingle(),
    supabaseAdmin.from('BusinessPrivate').select('legal_name').eq('business_user_id', userId).maybeSingle(),
  ]);
  if (!profile?.attributes?.claim) return; // only businesses that proved who they are
  const ref = crypto.createHash('sha256').update(stripeName.toLowerCase()).digest('hex').slice(0, 16);
  if (profile.attributes.claim.kyb?.ref === ref) return;
  const legalName = priv?.legal_name || null;
  const matched = Boolean(legalName) && namesAgree(stripeName, legalName);
  const attributes = { ...profile.attributes, claim: { ...profile.attributes.claim,
    kyb: { ref, matched, checked_at: new Date().toISOString() } } };
  await supabaseAdmin.from('BusinessProfile').update({ attributes }).eq('business_user_id', userId);
  if (!matched) {
    logger.warn('business_claim.kyb_mismatch', { businessUserId: userId, accountId: account.id, hasLegalName: Boolean(legalName) });
    await writeAuditLog(userId, null, 'business_claim.kyb_mismatch', 'StripeAccount', null, {
      account_id: account.id, stripe_legal_name: stripeName, legal_name: legalName,
    });
  }
}

module.exports = { checkConnectLegalName, verifiedLegalName };
