'use strict';

// The Stripe Connect cross-check (plan §4, anti-hijacking): when a claimed business's connected account reports the
// legal entity name Stripe verified, a name that doesn't agree with BusinessPrivate.legal_name goes in front of a
// reviewer: a read-only note on the admin verification page (GET /api/admin/verification/stripe-name-checks, and on the
// business's queue items), an audit line `business_claim.kyb_mismatch` and a warning. It changes nothing for the
// business and can't be approved.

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

/** The reviewer's note for a business, from attributes.claim.kyb: { stripe_legal_name, legal_name, at } or null. */
function kybNote(attributes) {
  const kyb = attributes?.claim?.kyb;
  if (!kyb || !kyb.stripe_legal_name) return null;
  return { stripe_legal_name: kyb.stripe_legal_name, legal_name: kyb.legal_name || null, at: kyb.at || null };
}

/**
 * @param {object} account  the Stripe account from account.updated
 * @param {string|null} userId  its StripeAccount.user_id
 * A match writes nothing (and takes down a note an earlier mismatch left). A mismatch writes one note in
 * attributes.claim.kyb (a server key; never an evidence row, so nothing a reviewer could approve) and one audit line;
 * the same mismatch again writes nothing more.
 */
async function checkConnectLegalName(account, userId) {
  const stripeName = verifiedLegalName(account);
  if (!stripeName || !userId) return;
  const [{ data: profile }, { data: priv }] = await Promise.all([
    supabaseAdmin.from('BusinessProfile').select('attributes').eq('business_user_id', userId).maybeSingle(),
    supabaseAdmin.from('BusinessPrivate').select('legal_name').eq('business_user_id', userId).maybeSingle(),
  ]);
  if (!profile?.attributes?.claim) return; // only businesses that proved who they are
  const legalName = priv?.legal_name || null;
  const prior = profile.attributes.claim.kyb;
  const write = (claim) => supabaseAdmin.from('BusinessProfile')
    .update({ attributes: { ...profile.attributes, claim } }).eq('business_user_id', userId);
  if (legalName && namesAgree(stripeName, legalName)) {
    if (prior) {
      const { kyb: _gone, ...claim } = profile.attributes.claim;
      await write(claim);
    }
    return;
  }
  const ref = crypto.createHash('sha256').update(`${stripeName.toLowerCase()}|${String(legalName || '').toLowerCase()}`)
    .digest('hex').slice(0, 16);
  if (prior?.ref === ref) return;
  const at = new Date().toISOString();
  await write({ ...profile.attributes.claim, kyb: { ref, stripe_legal_name: stripeName, legal_name: legalName, at } });
  logger.warn('business_claim.kyb_mismatch', { businessUserId: userId, accountId: account.id, hasLegalName: Boolean(legalName) });
  await writeAuditLog(userId, null, 'business_claim.kyb_mismatch', 'StripeAccount', null, {
    account_id: account.id, stripe_legal_name: stripeName, legal_name: legalName,
  });
}

module.exports = { checkConnectLegalName, verifiedLegalName, kybNote };
