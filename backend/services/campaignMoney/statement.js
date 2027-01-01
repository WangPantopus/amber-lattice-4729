'use strict';

/**
 * The statement of a closed mail campaign (Wave E, spec section 4A): an itemized letter in the owner's Mail, filed
 * under Receipts like any other receipt. What was paid, what it bought, what went back to the card, to the cent.
 *
 * The counts are the ones the business may see anywhere (campaignMoney/metrics): totals only, what fewer than ten homes
 * did kept private, and only the lines that kind of mail has. Written once per campaign; never fails the settlement.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const shared = require('./shared');

const { money } = shared;

async function receiptsFolder(userId) {
  const { ensureSystemFolders } = require('../mailVault');
  const { getAccessibleHomeIds } = require('../../utils/homeMailAccess');
  await ensureSystemFolders(userId, await getAccessibleHomeIds(userId));
  const { data } = await supabaseAdmin.from('VaultFolder').select('id').eq('user_id', userId)
    .eq('drawer', 'personal').eq('label', 'Receipts').eq('system', true).order('created_at').limit(1);
  return data?.[0]?.id || null;
}

async function fileStatement(campaign) {
  try {
    if (!require('../../utils/featureFlags').isLaunchFeatureEnabled('mailbox')) return null;
    const ownerId = await require('../../utils/businessPermissions').getBusinessPrimaryOwnerId(campaign.business_user_id);
    if (!ownerId) return null;
    const { budget, funnel, sales, privacy_note: privacyNote } = await require('./metrics').metricsFor(campaign);
    if (!budget) return null;
    const { data: business } = await supabaseAdmin.from('User').select('name, username').eq('id', campaign.business_user_id).maybeSingle();
    const seller = String(business?.name || business?.username || 'Your business').slice(0, 120);
    const zone = campaign.creative_payload?.time_zone || 'America/Los_Angeles';
    const day = (at) => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: zone });
    const refunded = budget.refunded_cents;
    const reads = `${budget.billed_reads} verified ${budget.billed_reads === 1 ? 'read' : 'reads'} at ${money(budget.price_per_read_cents)}`;
    const made = await require('../pantopusLetters').sendSafe(`mail-campaign-statement:${campaign.id}`, {
      recipient_user_id: ownerId,
      subject: `Statement for "${campaign.name}"`,
      content: [
        `${seller}'s mail campaign "${campaign.name}" closed on ${day(campaign.settled_at || Date.now())}.`, '',
        `Budget paid${campaign.funded_at ? ` on ${day(campaign.funded_at)}` : ''}: ${money(budget.funded_cents)}`,
        `${reads}: ${money(budget.spent_cents)}`,
        ...(budget.cancellation_fee_cents ? [`Kept, ended within an hour of funding: ${money(budget.cancellation_fee_cents)}`] : []),
        `Refunded to your card: ${money(refunded)}`, '',
        ...funnel.map((step) => `${step.label}: ${step.suppressed ? 'kept private' : step.count.toLocaleString('en-US')}${step.at_least ? '+' : ''}`),
        // What came after the mail, never what it caused.
        ...(sales.attributed_text ? [`Sales with this coupon: ${sales.uses_without_amount > 0 ? 'at least ' : ''}${sales.attributed_text}`] : []),
        ...(sales.note ? [sales.note] : []),
        ...(sales.attributed_cents > 0 ? ['Some customers may have bought without the coupon.'] : []), '',
        privacyNote, '',
        'Pantopus keeps this statement in your Vault, under Receipts.', '', 'Your Pantopus carrier',
      ].join('\n'),
      summary: `${money(budget.spent_cents)} spent of ${money(budget.funded_cents)}; ${money(refunded)} refunded to your card.`,
      key_facts: [{ label: 'Budget', value: money(budget.funded_cents) }, { label: 'Spent', value: money(budget.spent_cents) },
        { label: 'Refunded', value: money(refunded) }, { label: 'Business', value: seller }],
      category: 'receipt',
      filed_folder_id: await receiptsFolder(ownerId),
      immediate: true,
    });
    return made?.id || null;
  } catch (err) {
    logger.warn('campaignMoney.statement_not_filed', { campaignId: campaign?.id, error: err.message });
    return null;
  }
}

module.exports = { fileStatement };
