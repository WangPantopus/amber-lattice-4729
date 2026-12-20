'use strict';

/**
 * The write-back to the home record when a requester confirms a dispatch done (Track A spec §1 and §4, Sub-Wave 2A
 * step 7; the Wave 2 contract addendum, "ta-ai" A; BRIEF ruling 4).
 *
 * The dispatch service's confirm calls writeBack after transition_dispatch has moved the row to `confirmed`, and
 * again on a repeated confirm while it is still `confirmed`; it then moves the row to `recorded`. writeBack never
 * moves `status`. It writes, at most once per dispatch:
 *   - one HomeMaintenanceLog row (the date, the business, the scope, the cost, and the proof photos as the home's own
 *     documents), with an id derived from the dispatch, so a repeat finds the same row and never makes a second;
 *   - Dispatch.home_log_id, pointing at that row.
 * It follows the gig receipt's rule for who may add to a home's shared ledger (confirm_gig_completion): the requester
 * must now be an adult member of that home with maintenance.edit, and the home must be shared.
 *
 * The customer record is not written here for a dispatch answered with a Wave C quote (`linked_quote_id`): Wave C's
 * accept (recordQuoteCustomer) and the final bill's payment already recorded that customer, and a second call would
 * only move the record's last dealing for a job already counted. A business paid on the `dispatch` rail (a Crew Day)
 * is recorded here (customerRecord).
 *
 * Never an address, an access note or anything the business sees only once booked goes into the log: the task and the
 * notes come from the scope's whitelisted facts.
 *
 * Resolves { home_log_id, skipped, customer, photos }; throws only when the database cannot be reached, so the
 * confirm's retry runs it again.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');

const WRITE_BACK_VERSION = 1;
const MAX_TASK = 200;
const MAX_NOTES = 4000;

// The log's own category (home_maintenance_log_category_check) is the trade table's (`trades.js`, each trade's `log`),
// the same one the ranker reads past jobs by, so a rebook finds this entry.
const LOG_CATEGORIES = new Set(['hvac', 'plumbing', 'electrical', 'roof', 'gutter', 'appliance', 'pest', 'landscape',
  'cleaning', 'painting', 'safety', 'chimney', 'generic']);

function logCategory(dispatch) {
  const log = require('./trades').tradeOf(dispatch.scope_packet?.category)?.log;
  return LOG_CATEGORIES.has(log) ? log : 'generic';
}

/** The log row's id for a dispatch: the home record's own retry-id form, so a repeat lands on the same row. */
function homeLogId(dispatchId) {
  const hex = crypto.createHash('sha256').update(`pantopus:dispatch-home-log:v1:${String(dispatchId).toLowerCase()}`).digest('hex').slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

const text = (value, max) => {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
};

async function checked(query, what) {
  const { data, error } = await query;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
}

/** May the requester add to this home's shared ledger now? The gig receipt's rule, read the same way. */
async function mayRecord(homeId, userId) {
  const [context, occupancy] = await Promise.all([
    checked(supabaseAdmin.rpc('home_record_context', { p_home_id: homeId, p_user_id: userId }), 'Home access read failed'),
    checked(supabaseAdmin.from('HomeOccupancy').select('age_band').eq('home_id', homeId).eq('user_id', userId).maybeSingle(), 'Occupancy read failed'),
  ]);
  const permissions = Array.isArray(context?.permissions) ? context.permissions : [];
  return context?.allowed === true && context?.private !== true && permissions.includes('maintenance.edit')
    && !['child', 'teen'].includes(occupancy?.age_band);
}

/**
 * The name the home record shows for whoever did the job. A business: its public name. A person who helped: a first
 * name and a last initial ("Dana L."), their Local Profile's where they have one, as everywhere else a person is
 * named to another: the home's record is read by everyone of the home, and never carries a helper's full name.
 */
async function vendorName(userId, fulfillerType = 'business') {
  if (!userId) return null;
  if (fulfillerType === 'person') {
    const names = await require('../businessMoney/shared').personNames([userId]);
    const name = names.get(String(userId));
    return text(name?.short || name?.first, 120) || 'Someone who helped';
  }
  const row = await checked(supabaseAdmin.from('User').select('name, username').eq('id', userId).maybeSingle(), 'Vendor read failed');
  return text(row?.name, 120) || text(row?.username, 120);
}

/** The scope's whitelisted words, for the log's notes; never an address or an access note. */
function notesFor(dispatch, photosLeftOut) {
  const scope = dispatch.scope_packet || {};
  const parts = [
    text(scope.summary || scope.description, 1500),
    photosLeftOut ? `${photosLeftOut} ${photosLeftOut === 1 ? 'photo is' : 'photos are'} on the job in Pantopus.` : null,
    'Booked through Pantopus.',
  ];
  return text(parts.filter(Boolean).join(' '), MAX_NOTES);
}

const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const MAX_PHOTOS = 6;
const VISIBILITY_STEPS = { sensitive: ['sensitive', 'managers'], managers: ['managers'] };

/** A stable id per dispatch and proof file, so a repeat finds the same document. */
function photoDocumentId(dispatchId, fileId) {
  const hex = crypto.createHash('sha256').update(`pantopus:dispatch-proof-photo:v1:${String(dispatchId).toLowerCase()}:${String(fileId).toLowerCase()}`).digest('hex').slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

async function readUpload(key) {
  const { body } = await require('../s3Service').getObjectStream(key);
  if (typeof body?.transformToByteArray === 'function') return Buffer.from(await body.transformToByteArray());
  const chunks = [];
  for await (const chunk of body) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

/** Who may have taken a proof photo: the business account or its team, or the person who helped. */
async function teamOf(fulfillerId, fulfillerType = 'business') {
  if (!fulfillerId) return new Set();
  const self = String(fulfillerId).toLowerCase();
  if (fulfillerType === 'person') return new Set([self]);
  const rows = await checked(supabaseAdmin.from('BusinessTeam').select('user_id')
    .eq('business_user_id', fulfillerId).eq('is_active', true).limit(200), 'Team read failed');
  return new Set([self, ...(rows || []).map((row) => String(row.user_id).toLowerCase())]);
}

/** The visibility a new document of this requester's gets: the home's default for new items, as the upload route picks it. */
async function photoVisibility(homeId, actorId) {
  const { checkHomePermission } = require('../../utils/homePermissions');
  const { homeDocumentVisibilities } = require('../../utils/homeDocumentAccess');
  const access = await checkHomePermission(homeId, actorId, 'docs.upload');
  if (access.readFailed) throw new Error('Home document access read failed');
  if (!access.hasAccess) return null;
  const visibility = await homeDocumentVisibilities(homeId, actorId, access);
  if (visibility.readFailed) throw new Error('Home document visibility read failed');
  const home = await checked(supabaseAdmin.from('Home').select('default_visibility').eq('id', homeId).maybeSingle(), 'Home read failed');
  const steps = VISIBILITY_STEPS[home?.default_visibility] || [];
  return steps.find((step) => visibility.allowed.includes(step)) || 'members';
}

/**
 * One proof photo as the home's own document: a private copy in the home documents store, a File row owned by the
 * requester (counted in their storage, as their own upload would be) and a HomeDocument (doc_type 'photo'). The same
 * steps the home's own upload route takes, keyed by a stable id so a repeat reuses what is there.
 * @returns {Promise<string|null>} the document id, or null when this photo stays on the job only
 */
async function copyPhoto({ dispatch, actorId, file, visibility, title }) {
  const storage = require('../homeDocumentStorage');
  const homeId = String(dispatch.home_id).toLowerCase();
  const documentId = photoDocumentId(dispatch.id, file.id);
  const existing = await checked(supabaseAdmin.from('HomeDocument').select('id').eq('id', documentId).maybeSingle(), 'Home document read failed');
  if (existing) return existing.id;
  if (!PHOTO_TYPES.has(file.mime_type) || !(Number(file.file_size) > 0) || Number(file.file_size) > MAX_PHOTO_BYTES) return null;
  const quota = await supabaseAdmin.rpc('can_upload_file', { p_user_id: actorId, p_file_size: Number(file.file_size) });
  if (quota.error || !quota.data?.canUpload) return null;

  const buffer = await readUpload(file.file_path);
  if (!buffer.length || buffer.length > MAX_PHOTO_BYTES) return null;
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const reference = await storage.prepare({ homeId, documentId, sha256 });
  const internal = { storage_contract: 'home_document_v1', upload_sha256: sha256, original_filename: text(file.original_filename, 200) || 'photo' };
  const filename = `${documentId}${{ 'image/png': '.png', 'image/webp': '.webp', 'image/heic': '.heic', 'image/heif': '.heif' }[file.mime_type] || '.jpg'}`;
  const reserved = await supabaseAdmin.from('File').upsert({
    id: documentId, user_id: actorId, home_id: homeId,
    filename, original_filename: internal.original_filename, file_path: reference.key,
    file_url: `/api/homes/${homeId}/documents/${documentId}/content`,
    file_size: buffer.length, mime_type: file.mime_type, file_extension: filename.slice(filename.lastIndexOf('.')),
    file_type: 'home_document', visibility: 'private', processing_status: 'uploading', is_deleted: false,
    metadata: { ...internal, storage_bucket: reference.bucket, source: 'dispatch', dispatch_id: dispatch.id },
  }, { onConflict: 'id', ignoreDuplicates: true });
  if (reserved.error) return null;
  const cleanup = () => supabaseAdmin.from('File').delete().eq('id', documentId).eq('processing_status', 'uploading').then(() => {}, () => {});
  let stored;
  try {
    stored = await storage.upload({ homeId, documentId, buffer, mimeType: file.mime_type });
  } catch (err) {
    await cleanup();
    throw err;
  }
  const inserted = await supabaseAdmin.from('HomeDocument').upsert({
    id: documentId, home_id: homeId, file_id: documentId, created_by: actorId,
    doc_type: 'photo', title, visibility,
    storage_bucket: stored.bucket, storage_path: stored.key, mime_type: file.mime_type, size_bytes: stored.size,
    details: { ...internal, source: 'dispatch', dispatch_id: dispatch.id },
  }, { onConflict: 'id', ignoreDuplicates: true });
  if (inserted.error) {
    await cleanup();
    return null;
  }
  const completed = await supabaseAdmin.from('File').update({ processing_status: 'completed' }).eq('id', documentId).eq('is_deleted', false);
  if (completed.error) {
    logger.warn('dispatch.write_back_photo_status_not_marked', { dispatchId: dispatch.id, documentId, error: completed.error.message });
  }
  return documentId;
}

/**
 * The proof photos (`completion_proof.media_file_ids`, File rows a team member of the accepted business uploaded)
 * as the home's own documents. A photo that can't be copied (no private documents store, the requester may not add
 * documents or is out of space, a file that isn't one of the business's images) stays on the job only, and the log's
 * notes say how many. Never throws for one photo: the log is written either way.
 * @returns {Promise<{ documentIds: string[], leftOut: number }>}
 */
async function proofPhotos(dispatch, actorId) {
  const ids = (Array.isArray(dispatch.completion_proof?.media_file_ids) ? dispatch.completion_proof.media_file_ids : [])
    .filter((id) => typeof id === 'string').slice(0, MAX_PHOTOS);
  if (!ids.length) return { documentIds: [], leftOut: 0 };
  try {
    const [visibility, team, files] = await Promise.all([
      photoVisibility(dispatch.home_id, actorId),
      teamOf(dispatch.accepted_fulfiller_id, dispatch.accepted_fulfiller_type),
      checked(supabaseAdmin.from('File').select('id, user_id, file_path, file_size, mime_type, original_filename, is_deleted').in('id', ids), 'Proof files read failed'),
    ]);
    if (!visibility) return { documentIds: [], leftOut: ids.length };
    const byId = new Map((files || []).map((file) => [String(file.id).toLowerCase(), file]));
    const title = text(`${dispatch.scope_packet?.category_label || 'Job'} proof photo`, 120);
    const documentIds = [];
    for (const id of ids) {
      const file = byId.get(String(id).toLowerCase());
      if (!file || file.is_deleted || !file.file_path || !team.has(String(file.user_id).toLowerCase())) continue;
      try {
        const documentId = await copyPhoto({ dispatch, actorId, file, visibility, title });
        if (documentId) documentIds.push(documentId);
      } catch (err) {
        logger.warn('dispatch.write_back_photo_left', { dispatchId: dispatch.id, code: err.code || null, error: err.message });
      }
    }
    return { documentIds, leftOut: ids.length - documentIds.length };
  } catch (err) {
    logger.warn('dispatch.write_back_photos_left', { dispatchId: dispatch.id, error: err.message });
    return { documentIds: [], leftOut: ids.length };
  }
}

/**
 * The customer record (BRIEF ruling 4): a job answered with a Wave C quote was recorded by Wave C's accept and its
 * final bill (`quote_rail`), never again. A business paid on the `dispatch` rail (a Crew Day, 2B) is recorded here, once
 * confirmed, as a business chosen for a job through Pantopus (the record's existing `task` feature, way in `dispatch`),
 * which recounts what the person paid from the captured payments: safe to repeat, never a second count. A person helper
 * is not a business: nothing is recorded.
 * @returns {Promise<'quote_rail'|'recorded'|'none'>}
 */
async function customerRecord(dispatch) {
  if (dispatch.linked_quote_id) return 'quote_rail';
  if (dispatch.accepted_fulfiller_type !== 'business' || !dispatch.accepted_fulfiller_id) return 'none';
  const row = await require('../businessCustomers').recordBusinessContact({
    businessUserId: dispatch.accepted_fulfiller_id, userId: dispatch.origin_user_id, feature: 'task', wayIn: 'dispatch',
    basis: 'pantopus', at: dispatch.confirmed_at || null,
  });
  return row ? 'recorded' : 'none';
}

/**
 * @param {{ dispatch: object, actorId: string }} input
 * @returns {Promise<{ home_log_id: string|null, skipped: string|null, customer: 'quote_rail'|'recorded'|'none', photos: number }>}
 */
async function writeBack({ dispatch: given, actorId }) {
  const dispatchId = given?.id;
  const answer = (fields) => ({ home_log_id: null, skipped: null, customer: 'none', photos: 0, ...fields });
  if (!dispatchId) return answer({ skipped: 'not_confirmed' });
  // Read again: the caller's copy may be from before a concurrent confirm finished.
  const dispatch = await checked(supabaseAdmin.from('Dispatch').select('*').eq('id', dispatchId).maybeSingle(), 'Dispatch read failed');
  if (!dispatch) return answer({ skipped: 'not_confirmed' });
  if (String(dispatch.origin_user_id).toLowerCase() !== String(actorId || '').toLowerCase()) return answer({ skipped: 'not_requester', customer: dispatch.linked_quote_id ? 'quote_rail' : 'none' });
  if (!['confirmed', 'recorded'].includes(dispatch.status)) return answer({ skipped: 'not_confirmed', customer: dispatch.linked_quote_id ? 'quote_rail' : 'none' });
  const customer = await customerRecord(dispatch);
  if (dispatch.home_log_id) return answer({ home_log_id: dispatch.home_log_id, customer });
  if (dispatch.dispatch_kind !== 'service') return answer({ skipped: 'not_home_service', customer });
  // Help that is not work on the home (a lent tool, a package, a pet, tutoring: the trade table's `log: null`) is not
  // written to the home's maintenance log.
  if (require('./trades').tradeOf(dispatch.scope_packet?.category)?.log === null) return answer({ skipped: 'not_home_work', customer });
  if (!dispatch.home_id) return answer({ skipped: 'no_home', customer });
  if (!(await mayRecord(dispatch.home_id, actorId))) return answer({ skipped: 'no_home_access', customer });

  const id = homeLogId(dispatch.id);
  const [vendor, photos] = await Promise.all([vendorName(dispatch.accepted_fulfiller_id, dispatch.accepted_fulfiller_type), proofPhotos(dispatch, actorId)]);
  const performedAt = dispatch.completion_proof?.reported_at || dispatch.confirmed_at || new Date().toISOString();
  const row = {
    id,
    home_id: dispatch.home_id,
    task: text(dispatch.scope_packet?.title, MAX_TASK) || text(dispatch.scope_packet?.category_label, MAX_TASK) || 'Completed job',
    performed_at: new Date(performedAt).toISOString(),
    performed_by: dispatch.accepted_fulfiller_id || null,
    vendor,
    cost: Number(dispatch.price_cents) > 0 ? Number(dispatch.price_cents) / 100 : null,
    category: logCategory(dispatch),
    notes: notesFor(dispatch, photos.leftOut),
    document_id: photos.documentIds[0] || null,
    status: 'completed',
    recurrence: 'one_time',
    created_by: actorId,
  };
  await checked(supabaseAdmin.from('HomeMaintenanceLog').upsert(row, { onConflict: 'id', ignoreDuplicates: true }).select('id'), 'Home log write failed');
  // Whichever confirm wrote it, the row is there now; point the dispatch at it (no status change).
  const linked = await checked(supabaseAdmin.from('Dispatch').update({ home_log_id: id })
    .eq('id', dispatch.id).or(`home_log_id.is.null,home_log_id.eq.${id}`).select('id, home_log_id'), 'Dispatch link failed');
  if (!linked?.length) {
    // Another write set a different log (never expected): keep what is there, and say so in the log.
    const now = await checked(supabaseAdmin.from('Dispatch').select('home_log_id').eq('id', dispatch.id).maybeSingle(), 'Dispatch read failed');
    logger.warn('dispatch.write_back_link_kept', { dispatchId: dispatch.id, kept: now?.home_log_id || null });
    return answer({ home_log_id: now?.home_log_id || null, customer, photos: photos.documentIds.length });
  }
  logger.info('dispatch.write_back', { dispatchId: dispatch.id, homeLogId: id, photos: photos.documentIds.length });
  return answer({ home_log_id: id, customer, photos: photos.documentIds.length });
}

module.exports = { writeBack, WRITE_BACK_VERSION, homeLogId };
