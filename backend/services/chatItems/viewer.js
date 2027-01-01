'use strict';

/**
 * Who a card is worked out for. What it takes to answer "may they see this" is read once each, and only when a kind
 * asks: their blocks, the Plans reader, who they are.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const blockService = require('../blockService');

function once(read) {
  let answer;
  return () => { answer ??= read(); return answer; };
}

function viewerFor(userId) {
  const id = String(userId);
  const user = once(async () => {
    const { data, error } = await supabaseAdmin.from('User').select('id, role, account_type').eq('id', id).maybeSingle();
    if (error) throw error;
    return { id, role: data?.role || 'user', accountType: data?.account_type || 'individual' };
  });
  return {
    id,
    user,
    /** Everyone with a block between them and this viewer, either way round. */
    blocked: once(async () => new Set([...await blockService.blockedUserIds(id)].map(String))),
    /** The Plans reader, for an app that draws every kind of plan. */
    plans: once(async () => require('../plans/planViewer').loadViewer({
      ...await user(), plansBiz: true, plansMore: true, plansGuests: true, plansExtras: true,
    })),
  };
}

/** Whether two people are connected: an accepted connection, either way round. Throws on a failed read. */
async function areConnected(a, b) {
  if (!a || !b || String(a) === String(b)) return false;
  const { data, error } = await supabaseAdmin.from('Relationship').select('id').eq('status', 'accepted')
    .or(`and(requester_id.eq.${a},addressee_id.eq.${b}),and(requester_id.eq.${b},addressee_id.eq.${a})`).limit(1);
  if (error) throw error;
  return (data || []).length > 0;
}

module.exports = { viewerFor, areConnected };
