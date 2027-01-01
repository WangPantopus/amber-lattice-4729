'use strict';

/**
 * Undo for a thing taken off Saved: the rows the removal deleted, signed for the person they belong to and good for ten
 * minutes. Putting them back keeps when each was saved, so it returns to its own place in the list.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { releasedGig } = require('../gigSides');
const { setListingSaved } = require('./listingSaves');
const { directoryOnlyTaskSearch } = require('../../utils/clinicalDirectory');

const GOOD_FOR_MS = 10 * 60 * 1000;
// What makes each table's row the same row: a save made again meanwhile is left as it is.
const TABLES = {
  PostSave: 'post_id,user_id',
  GigSave: 'gig_id,user_id',
  ListingSave: null,
  BusinessCatalogItemSave: 'user_id,item_id',
  BusinessFollow: 'user_id,business_user_id',
  SavedPlace: 'user_id,latitude,longitude',
  PostAnswer: 'post_id,item,user_id',
  OfferRedemption: 'offer_id,user_id',
  GigSavedSearch: 'id',
  SavedSearch: 'id',
};

const sign = (payload) => crypto.createHmac('sha256', process.env.SUPABASE_SERVICE_ROLE_KEY || '')
  .update(`pantopus:saved-undo:v1:${payload}`).digest('base64url');

/** `rows`: [{ table, row }]. */
function undoToken(userId, rows) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !rows.length) return null;
  // A removed directory-only search must not travel back to the client in Undo.
  if (rows.some(({ table, row }) => table === 'GigSavedSearch' && directoryOnlyTaskSearch(row))) return null;
  const payload = Buffer.from(JSON.stringify({ u: String(userId), e: Date.now() + GOOD_FOR_MS, r: rows })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

/** The rows of a token this person was given, or null for one that isn't theirs, was changed or is too old. */
function readToken(token, userId) {
  if (typeof token !== 'string' || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const [payload, mac] = token.split('.');
  if (!payload || !mac) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  const body = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  if (body.u !== String(userId) || !(body.e > Date.now())) return null;
  return body.r;
}

/** Puts the rows back. A thing deleted in the meantime (23503) stays gone; nothing else is lost quietly. */
async function putBack(rows, userId) {
  let back = 0;
  for (const { table, row } of rows) {
    if (!(table in TABLES) || String(row.user_id) !== String(userId)) continue;
    // Check older Undo responses against today's rules before restoring an alert.
    if (table === 'GigSavedSearch') {
      if (directoryOnlyTaskSearch(row) || !require('../../utils/featureFlags').isLaunchFeatureEnabled('open_gigs')) continue;
      if (row.notify) {
        const refusal = await require('../gigEligibility').adultRefusal(userId, 'make an offer');
        if (refusal && refusal.body?.code !== 'ADULT_CONFIRM_NEEDED') continue;
      }
    }
    // A shop watch comes back only while there is a place for it: ten are the most.
    if (table === 'SavedSearch' && row.filters?.shops === true) {
      if (await require('../marketplace/watchPlaces').putBack(row)) back += 1;
      continue;
    }
    // A removed save can outlive a Task's release. Recheck before restoring it.
    if (table === 'GigSave') {
      const { data, error } = await releasedGig(row.gig_id, 'id');
      if (error) throw new Error('Could not check the saved task.');
      if (!data) continue;
    }
    let error;
    if (table === 'ListingSave') {
      try {
        await setListingSaved(row.listing_id, userId, true);
        ({ error } = await supabaseAdmin.from('ListingSave').update({ created_at: row.created_at })
          .eq('listing_id', row.listing_id).eq('user_id', userId));
      } catch (err) { error = err; }
    } else {
      ({ error } = await supabaseAdmin.from(table).upsert(row, { onConflict: TABLES[table], ignoreDuplicates: true }));
    }
    // The same search saved again meanwhile (23505) is there already.
    if (error && !['23503', '23505'].includes(error.code)) throw new Error(`Failed to put ${table} back: ${error.message}`);
    if (error?.code !== '23503') back += 1;
  }
  return back;
}

module.exports = { undoToken, readToken, putBack };
