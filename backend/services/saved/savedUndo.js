'use strict';

/**
 * Undo for a thing taken off Saved: the rows the removal deleted, signed for the person they belong to and good for ten
 * minutes. Putting them back keeps when each was saved, so it returns to its own place in the list.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { setListingSaved } = require('./listingSaves');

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

/**
 * A shop watch, back only while its person has fewer than ten: another may have taken its place. Counted again once it is
 * there, as when a watch is started (marketplace/savedSearchService.js), for the one that starts at the same moment.
 */
async function putWatchBack(row, userId, watches, attempt = 1) {
  if (await watches.watchesAreFull(userId)) return false;
  const { data, error } = await supabaseAdmin.from('SavedSearch').upsert(row, { onConflict: 'id', ignoreDuplicates: true }).select('id');
  if (error && !['23503', '23505'].includes(error.code)) throw new Error(`Failed to put SavedSearch back: ${error.message}`);
  if (error?.code === '23503') return false;
  // It is there already, or the same words are watched for again.
  if (!data?.length || !await watches.overWatchLimit(userId)) return true;
  const { error: kept } = await supabaseAdmin.from('SavedSearch').delete().eq('id', row.id).eq('user_id', userId);
  if (kept) throw new Error(`Failed to keep ten watches: ${kept.message}`);
  return attempt < watches.MOST_TRIES && await watches.placeAfterAll(userId) ? putWatchBack(row, userId, watches, attempt + 1) : false;
}

/** Puts the rows back. A thing deleted in the meantime (23503) stays gone; nothing else is lost quietly. */
async function putBack(rows, userId) {
  let back = 0;
  for (const { table, row } of rows) {
    if (!(table in TABLES) || String(row.user_id) !== String(userId)) continue;
    const watch = table === 'SavedSearch' && row.filters?.shops === true ? require('../marketplace/savedSearchService') : null;
    if (watch) {
      if (await putWatchBack(row, userId, watch)) back += 1;
      continue;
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
