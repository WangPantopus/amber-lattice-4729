'use strict';

// Wave 4 sole-proprietor owner prompts (docs/product/business-catalog-v2/04-build-plan-and-step-specs.md Step 6b;
// docs/product/business-graph/08-coverage-survey-waves-2-4.md):
//   - Zero new tables: reads existing BusinessTeam, BusinessInvoice (Pay-a-person), and Gig counts.
//   - Never prompts someone who already owns or manages an active Pantopus BusinessProfile.
//   - show_gig_prompt:    true when !has_business (post-Gig 60-second page card for workers).
//   - show_wallet_prompt: true when !has_business && received_person_payments >= 2 (Pay-a-person upgrade card).

const supabaseAdmin = require('../../config/supabaseAdmin');

const WALLET_PROMPT_MIN_PAYMENTS = 2;

async function getOwnerPromptState(userId) {
  const [teamRes, paidInvRes, gigsRes] = await Promise.all([
    supabaseAdmin
      .from('BusinessTeam')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('is_active', true),
    supabaseAdmin
      .from('BusinessInvoice')
      .select('id', { count: 'exact', head: true })
      .eq('business_user_id', userId)
      .in('way_in', ['person_request', 'person_pay'])
      .eq('status', 'paid'),
    supabaseAdmin
      .from('Gig')
      .select('id', { count: 'exact', head: true })
      .eq('accepted_by', userId)
      .eq('status', 'completed'),
  ]);

  if (teamRes.error) throw teamRes.error;
  if (paidInvRes.error) throw paidInvRes.error;
  if (gigsRes.error) throw gigsRes.error;

  const hasBusiness = Number(teamRes.count || 0) > 0;
  const receivedPersonPayments = Number(paidInvRes.count || 0);
  const completedGigsAsWorker = Number(gigsRes.count || 0);

  return {
    has_business: hasBusiness,
    received_person_payments: receivedPersonPayments,
    completed_gigs_as_worker: completedGigsAsWorker,
    show_gig_prompt: !hasBusiness,
    show_wallet_prompt: !hasBusiness && receivedPersonPayments >= WALLET_PROMPT_MIN_PAYMENTS,
  };
}

module.exports = { getOwnerPromptState, WALLET_PROMPT_MIN_PAYMENTS };
