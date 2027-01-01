'use strict';

/**
 * Connection requests waiting on a person: the read behind GET /api/relationships/requests/pending,
 * shared with the assistant's "Needs you" (services/ai/needsYou.js). Requests from people on either
 * side of a block are left out.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const blockService = require('./blockService');
const logger = require('../utils/logger');

const REQUESTER_SELECT = 'id, username, name, first_name, last_name, profile_picture_url, city, state';

/**
 * Pending requests addressed to `userId`, newest first. Throws on a failed read; a block check that
 * can't be made throws with code BLOCK_CHECK_UNAVAILABLE (blockService).
 */
async function pendingReceived(userId) {
  const blockedIds = [...await blockService.blockedUserIds(userId)];
  let query = supabaseAdmin
    .from('Relationship')
    .select(`
        id, status, created_at,
        requester:requester_id (${REQUESTER_SELECT})
      `)
    .eq('addressee_id', userId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false });
  if (blockedIds.length) query = query.not('requester_id', 'in', `(${blockedIds.join(',')})`);
  const { data, error } = await query;
  if (error) throw Object.assign(new Error(error.message), { code: 'PENDING_READ_FAILED' });
  return data || [];
}

/**
 * What people wrote with their requests: a Map from the request's id to its note. The words stand in the notice the
 * request made (routes/relationships.js), nowhere else. A read that fails leaves the requests without them.
 */
async function notesOf(userId, requestIds) {
  const notes = new Map();
  if (!requestIds.length) return notes;
  const { data, error } = await supabaseAdmin
    .from('Notification')
    .select('body, metadata, created_at')
    .eq('user_id', userId)
    .eq('type', 'connection_request')
    .in('metadata->>relationship_id', requestIds)
    .order('created_at', { ascending: true });
  if (error) {
    logger.warn('connection_requests.notes_not_read', { error: error.message });
    return notes;
  }
  for (const { body, metadata } of data || []) {
    const note = typeof body === 'string' ? body.trim() : '';
    if (note) notes.set(metadata.relationship_id, note);
    else notes.delete(metadata.relationship_id);
  }
  return notes;
}

module.exports = { pendingReceived, notesOf, REQUESTER_SELECT };
