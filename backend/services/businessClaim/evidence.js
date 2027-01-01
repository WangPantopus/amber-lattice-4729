'use strict';

// The claim proofs' rows in BusinessVerificationEvidence: one row per code sent or token issued. The code's hash,
// expiry, tries and target live in metadata. A row is 'pending' until proved ('approved') or ended ('rejected', with
// the reason in reviewer_notes: expired, locked, superseded, send_failed). Reviewers never see these rows: they are
// not documents, and the admin queue leaves them out.

const supabaseAdmin = require('../../config/supabaseAdmin');
const { DAY_MS, SENDS_PER_DAY } = require('./codes');

const CLAIM_EVIDENCE_TYPES = ['registry_phone_code', 'catalog_phone_code', 'domain_code', 'dns_txt', 'mail_code'];
// Proofs that send something (a text, a call, an email, a postcard) and count toward 3 sends a day.
const SENDING_TYPES = ['registry_phone_code', 'catalog_phone_code', 'domain_code', 'mail_code'];

const COLUMNS = 'id, business_user_id, evidence_type, status, metadata, created_at, updated_at';

class ClaimError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

async function insert(businessUserId, evidenceType, metadata) {
  const { data, error } = await supabaseAdmin.from('BusinessVerificationEvidence')
    .insert({ business_user_id: businessUserId, evidence_type: evidenceType, status: 'pending',
      metadata: { ...metadata, version: 1 } })
    .select(COLUMNS)
    .single();
  if (error) throw error;
  return data;
}

async function load(businessUserId, evidenceId, types) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(evidenceId || ''))) return null;
  const { data, error } = await supabaseAdmin.from('BusinessVerificationEvidence')
    .select(COLUMNS)
    .eq('id', evidenceId)
    .eq('business_user_id', businessUserId)
    .in('evidence_type', types)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

/**
 * Write new metadata only if the row still holds what was read (`metadata.version`), so two confirms at once can't
 * both spend the same try. Answers the updated row, or null when another write came first.
 */
async function updateIfUnchanged(row, changes) {
  const version = Number(row.metadata?.version || 1);
  const metadata = { ...row.metadata, ...changes.metadata, version: version + 1 };
  const patch = { metadata, updated_at: new Date().toISOString() };
  if (changes.status) patch.status = changes.status;
  if (changes.reviewer_notes !== undefined) patch.reviewer_notes = changes.reviewer_notes;
  if (changes.reviewed_at) patch.reviewed_at = changes.reviewed_at;
  const { data, error } = await supabaseAdmin.from('BusinessVerificationEvidence').update(patch)
    .eq('id', row.id).eq('status', row.status).eq('metadata->>version', String(version))
    .select(COLUMNS);
  if (error) throw error;
  return (data || [])[0] || null;
}

/** End a pending row (expired, locked, superseded, send_failed). */
async function end(row, reason) {
  const { error } = await supabaseAdmin.from('BusinessVerificationEvidence')
    .update({ status: 'rejected', reviewer_notes: reason, updated_at: new Date().toISOString() })
    .eq('id', row.id)
    .eq('status', 'pending');
  if (error) throw error;
}

/** End this business's other pending rows of one kind: a new code replaces the old one. */
async function supersede(businessUserId, evidenceType, keepId) {
  const { error } = await supabaseAdmin.from('BusinessVerificationEvidence')
    .update({ status: 'rejected', reviewer_notes: 'superseded', updated_at: new Date().toISOString() })
    .eq('business_user_id', businessUserId)
    .eq('evidence_type', evidenceType)
    .eq('status', 'pending')
    .neq('id', keepId);
  if (error) throw error;
}

/**
 * Sends in the last day for this business (3 a day), and how long until the next one is allowed: the day's limit, or
 * the cooldown after the last send of the same kind.
 */
async function sendBudget(businessUserId, evidenceType, cooldownS, { channel = null } = {}) {
  // A postcard's wait is days long: what was sent before today counts for it too.
  const since = new Date(Date.now() - Math.max(DAY_MS, (cooldownS || 0) * 1000)).toISOString();
  const { data, error } = await supabaseAdmin.from('BusinessVerificationEvidence')
    .select('evidence_type, created_at, metadata')
    .eq('business_user_id', businessUserId)
    .in('evidence_type', SENDING_TYPES)
    .gte('created_at', since)
    .order('created_at', { ascending: true });
  if (error) throw error;
  const sent = (data || []).filter((row) => row.metadata?.sent_at);
  const now = Date.now();
  const today = sent.filter((row) => now - new Date(row.created_at).getTime() < DAY_MS);
  let retryAfterS = 0;
  if (today.length >= SENDS_PER_DAY) {
    retryAfterS = Math.ceil((new Date(today[today.length - SENDS_PER_DAY].created_at).getTime() + DAY_MS - now) / 1000);
  }
  // The wait between sends is per channel: "Call me instead" right after a text goes at once (it still counts).
  const lastSame = [...sent].reverse().find((row) => row.evidence_type === evidenceType
    && (!channel || (row.metadata?.channel || 'sms') === channel));
  if (lastSame && cooldownS) {
    const wait = Math.ceil((new Date(lastSame.metadata.sent_at).getTime() + cooldownS * 1000 - now) / 1000);
    retryAfterS = Math.max(retryAfterS, wait);
  }
  return { sentToday: today.length, sendsLeft: Math.max(0, SENDS_PER_DAY - today.length), retryAfterS };
}

/** This business's claim rows still waiting for a code or a token, newest first. */
async function pending(businessUserId) {
  const { data, error } = await supabaseAdmin.from('BusinessVerificationEvidence')
    .select(COLUMNS)
    .eq('business_user_id', businessUserId)
    .in('evidence_type', CLAIM_EVIDENCE_TYPES)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(10);
  if (error) throw error;
  const now = Date.now();
  return (data || []).filter((row) => !row.metadata?.expires_at || new Date(row.metadata.expires_at).getTime() > now);
}

module.exports = {
  CLAIM_EVIDENCE_TYPES, SENDING_TYPES, ClaimError, insert, load, updateIfUnchanged, end, supersede, sendBudget, pending,
};
