// Test double for claim_persona_dm_thread_quota
// (supabase/migrations/20261202200100_persona_dm_thread_quota_claim.sql). The row lock that
// serializes claims is the real function's; this decides one claim the same way.
const crypto = require('crypto');

module.exports = (args, getTable) => {
  const m = getTable('PersonaMembership').find((row) => row.id === args.p_membership_id);
  if (!m || !['active', 'past_due'].includes(m.status)) return { data: { ok: false, code: 'no_membership' }, error: null };
  const tier = getTable('PersonaTier').find((row) => row.id === m.tier_id);
  const limit = tier?.msg_threads_per_period;
  if (limit == null || limit <= 0) return { data: { ok: false, code: 'tier_does_not_allow' }, error: null };
  const start = m.current_period_start || m.joined_at;
  const end = m.current_period_end || new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString();
  const usage = getTable('PersonaQuotaUsage');
  const used = usage.filter((u) => u.membership_id === m.id && u.capability === 'msg_thread' && u.reverted_at == null
    && new Date(u.used_at) >= new Date(start) && new Date(u.used_at) < new Date(end)).length;
  if (used >= limit) return { data: { ok: false, code: 'quota_exhausted', limit, used }, error: null };
  const row = {
    id: crypto.randomUUID(), membership_id: m.id, period_start: start, period_end: end, capability: 'msg_thread',
    related_entity_type: 'PersonaDmThread', used_at: new Date().toISOString(), reverted_at: null,
  };
  usage.push(row);
  return { data: { ok: true, usage_id: row.id, limit, used: used + 1 }, error: null };
};
