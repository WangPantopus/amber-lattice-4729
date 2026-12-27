'use strict';

const supabaseAdmin = require('../../config/supabaseAdmin');

/**
 * Saves a Marketplace item for someone, or takes the save back, whatever it was before: a request sent twice changes
 * nothing. The database's own toggle is what moves the row and the item's count together, so it is the one writer.
 */
async function setListingSaved(listingId, userId, want) {
  for (let i = 0; i < 2; i += 1) {
    const { data: row, error } = await supabaseAdmin.from('ListingSave').select('id')
      .eq('listing_id', listingId).eq('user_id', userId).maybeSingle();
    if (error) throw new Error(`Failed to read the save: ${error.message}`);
    if (Boolean(row) === want) return want;
    const { data: saved, error: toggleError } = await supabaseAdmin.rpc('toggle_listing_save', { p_listing_id: listingId, p_user_id: userId });
    // Saved by another tap at the same moment.
    if (toggleError && toggleError.code !== '23505') throw Object.assign(new Error(toggleError.message), { code: toggleError.code });
    if (!toggleError && saved === want) return want;
  }
  return want;
}

module.exports = { setListingSaved };
