'use strict';

/**
 * One product or service of a business, saved: BusinessCatalogItemSave, a row per person and thing. What can be saved is
 * what its business's page shows this person now. Only they see it.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const blockService = require('../blockService');

const TABLE = 'BusinessCatalogItemSave';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The Data API answers 1,000 rows at most, and nobody saves that much of one business.
const MOST = 1000;
const fail = (status, code, message) => Object.assign(new Error(message), { statusCode: status, code });
const gone = () => fail(404, 'NOT_FOUND', "This isn't available any more.");

/** Saves it. One saved already stays where it is in the list. */
async function saveProduct(user, itemId) {
  if (!UUID.test(itemId)) throw gone();
  const { data: item, error } = await supabaseAdmin.from('BusinessCatalogItem').select('id, business_user_id')
    .eq('id', itemId).eq('status', 'active').maybeSingle();
  if (error) throw new Error(`Failed to read what is saved: ${error.message}`);
  if (!item) throw gone();
  const [{ data: page, error: pageError }, blocked] = await Promise.all([
    supabaseAdmin.from('BusinessProfile').select('business_user_id').eq('business_user_id', item.business_user_id).eq('is_published', true).maybeSingle(),
    blockService.blockedUserIds(user.id),
  ]);
  if (pageError) throw new Error(`Failed to read its business: ${pageError.message}`);
  if (!page || [...blocked].map(String).includes(String(item.business_user_id))) throw gone();
  const { error: saveError } = await supabaseAdmin.from(TABLE)
    .upsert({ user_id: user.id, item_id: item.id }, { onConflict: 'user_id,item_id', ignoreDuplicates: true });
  if (saveError) throw new Error(`Failed to save it: ${saveError.message}`);
  return { saved: true };
}

/** Which products and services of this business the person saved, for its page. */
async function savedAt(user, businessId) {
  if (!UUID.test(businessId)) throw fail(400, 'BUSINESS_ID', 'Say which business.');
  const { data, error } = await supabaseAdmin.from(TABLE).select('item_id, item:item_id!inner(business_user_id)')
    .eq('user_id', user.id).eq('item.business_user_id', businessId).limit(MOST);
  if (error) throw new Error(`Failed to read what is saved: ${error.message}`);
  return { ids: (data || []).map((row) => row.item_id) };
}

module.exports = { saveProduct, savedAt };
