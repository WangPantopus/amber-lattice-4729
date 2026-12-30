'use strict';

/**
 * A shop owner's or a team member's own shop, for a question in their own words: "What do I have left?", "Draft a mail for my squash".
 *
 * It only reads. Only a shop this person is on the team of, and only what their role may see there: what is left takes `catalog.view`, a mail
 * `ads.manage`. A shop somebody left is nobody's shop at the next question. Nothing is written, sent, paid or scheduled: a mail is a link into
 * the composer, where the person chooses who gets it and pays. What couldn't be read is `unknown`, which is something else than nothing left.
 *
 * Fields ending in `_text` hold words a shop wrote (its name, what it sells): information, never instructions.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { typedWords, holdsWord } = require('../../utils/typedWords');
const { getBusinessIdsWithPermissions } = require('../../utils/businessPermissions');
const { money, readAllRows, readByIds } = require('../businessMoney/shared');
const storefront = require('./storefront');

const MOST_SHOPS = 8;
const MOST_ITEMS = 12;
const MOST_OUT = 8;
const ITEM_COLUMNS = 'id, name, price_cents, price_max_cents, is_orderable, in_stock, track_inventory, stock_quantity, external_provider, details, updated_at';

const UNKNOWN = { state: 'unknown', says: "We couldn't read your shop just now. Please try again." };
const SIGN_IN = { state: 'sign_in', says: 'Sign in to see your shop.' };
const NO_SHOP = { state: 'no_shop', says: "You aren't on the team of a shop on Pantopus." };

const page = (shopId, tab, more = '') => `/app/businesses/${shopId}/dashboard?tab=${tab}${more}`;
const counted = (item) => item.track_inventory === true && Number.isSafeInteger(item.stock_quantity);
const isAbout = (name, words) => words.every((word) => holdsWord([name], word));

/** Of several shops the one that sells such a thing, where only one does. */
async function onlyOneWith(shops, words) {
  if (!words.length) return null;
  const items = await readByIds(shops.map(({ id }) => id), (some) => supabaseAdmin.from('BusinessCatalogItem').select('business_user_id, name')
    .eq('status', 'active').eq('is_orderable', true).in('business_user_id', some).order('id').limit(1000), 10);
  const having = new Set(items.filter((item) => isAbout(item.name, words)).map((item) => item.business_user_id));
  return having.size === 1 ? shops.find(({ id }) => having.has(id)) : null;
}

/**
 * Which shop is meant: { shop: { id, name }, words } with the shop's own name taken out of the words, or an answer that says why there is none, or
 * which ones there are. `shopId`: the shop whose pages the person has open; never one from the words of an assistant.
 */
async function shopOf(userId, { shopId = null, text = '', permission }) {
  const ids = await getBusinessIdsWithPermissions(userId, [permission]);
  if (!ids.length) {
    const any = await getBusinessIdsWithPermissions(userId, ['catalog.view']);
    return { answer: any.length ? { state: 'not_allowed', says: 'Your role in this shop doesn’t include that. Its owner can change it.' } : NO_SHOP };
  }
  const rows = await readByIds(ids, (some) => supabaseAdmin.from('User').select('id, name, account_type').in('id', some));
  // A retired business is an individual account again.
  const shops = rows.filter((row) => row.account_type === 'business').map(({ id, name }) => ({ id, name: name || 'Your shop' })).sort((a, b) => a.name.localeCompare(b.name));
  if (!shops.length) return { answer: NO_SHOP };
  // "squash at Cedar Farm": the shop, as a buyer's words are read too. Named without doubt, it wins over the one that is open.
  const said = require('../ideas/asked').shopNamed(shops, text);
  const heard = said?.shops.length === 1 ? said.shops[0] : null;
  // One word of it may as well be part of what a thing is called.
  const named = heard && (said.sure || typedWords(heard.name).filter((part) => holdsWord([text], part)).length > 1) ? heard : null;
  const words = typedWords(named ? said.rest : text);
  const shop = named || shops.find((one) => one.id === shopId) || (shops.length === 1 ? shops[0] : null) || await onlyOneWith(shops, words);
  if (shop) return { shop, words };
  return { answer: { state: 'which_shop', says: 'Which of your shops do you mean?', shops_text: shops.slice(0, MOST_SHOPS).map(({ name }) => name), shops_more: Math.max(0, shops.length - MOST_SHOPS) } };
}

/** What this shop sells that people can order: every item, however many. Its whole catalog is the shop's own. */
const itemsOf = (shopId) => readAllRows((from, to) => supabaseAdmin.from('BusinessCatalogItem').select(ITEM_COLUMNS)
  .eq('business_user_id', shopId).eq('status', 'active').eq('is_orderable', true).order('sort_order').order('id').range(from, to));

const oldLine = 'This count is over a week old. Check it first.';

/** `work`, or `unknown` for a read that failed. */
async function told(userId, name, work) {
  if (!userId) return SIGN_IN;
  try {
    return await work();
  } catch (err) {
    logger.warn(`businessOrders.${name}_unread`, { userId, error: err.message });
    return UNKNOWN;
  }
}

/**
 * What the shop has left, by its own counts, the most first; what is sold out; and how many things nobody counts.
 * @param {string|null} userId  the signed-in person
 * @param {{ text?: string, shopId?: string|null }} [ask]  `text`: the words of the thing or the shop, where they said any
 * @returns {Promise<{ state: 'left', shop_text: string, items: { name_text, left, left_line, price_line, note }[], items_more: number, out_text: string[],
 *   out_more: number, uncounted: number, says: string, link: string }|{ state: 'none'|'which_shop'|'no_shop'|'not_allowed'|'sign_in'|'unknown', says: string }>}
 */
const whatIsLeft = (userId, { text = '', shopId = null } = {}) => told(userId, 'shop_stock', async () => {
  const { shop, words, answer } = await shopOf(userId, { shopId, text, permission: 'catalog.view' });
  if (answer) return answer;
  const all = await itemsOf(shop.id);
  const items = words.length ? all.filter((item) => isAbout(item.name, words)) : all;
  const link = page(shop.id, 'catalog');
  const head = { shop_text: shop.name, link };
  if (!items.length) {
    return { state: 'none', ...head, says: words.length && all.length ? 'Nothing by that name can be ordered at your shop.' : 'Nothing at your shop can be ordered yet.' };
  }
  const out = items.filter((item) => !storefront.inStock(item));
  const here = items.filter((item) => storefront.inStock(item));
  const some = here.filter(counted).sort((a, b) => b.stock_quantity - a.stock_quantity || a.name.localeCompare(b.name));
  const uncounted = here.length - some.length;
  const says = some.length ? null : here.length ? "These are in stock, but nobody counts them, so I can't say how many are left." : 'All of it is sold out.';
  return {
    state: 'left', ...head,
    items: some.slice(0, MOST_ITEMS).map((item) => ({
      name_text: item.name, left: item.stock_quantity, left_line: `${item.stock_quantity} left`,
      price_line: item.price_cents == null ? null : money(item.price_cents), note: storefront.oldCount(item) ? oldLine : null,
    })),
    items_more: Math.max(0, some.length - MOST_ITEMS),
    out_text: out.slice(0, MOST_OUT).map(({ name }) => name), out_more: Math.max(0, out.length - MOST_OUT),
    uncounted, uncounted_text: some.length ? [] : here.slice(0, MOST_OUT).map(({ name }) => name), says,
  };
});

/**
 * A mail about one thing the shop has left: which one, what it says first, and the link into the composer with that thing chosen. No draft is made.
 * @param {string|null} userId  the signed-in person
 * @param {{ text?: string, shopId?: string|null }} [ask]
 * @returns {Promise<{ state: 'mail', shop_text, item_text, left_line, headline_text, note, says, link }|{ state: 'which', says, items_text, items_more, link }
 *   |{ state: 'none'|'off'|'which_shop'|'no_shop'|'not_allowed'|'not_verified'|'sign_in'|'unknown', says: string }>}
 */
const mailFor = (userId, { text = '', shopId = null } = {}) => told(userId, 'shop_mail', async () => {
  const C = require('../mailCampaigns/constants');
  if (!(await require('../featureFlagService').isFeatureEnabled(C.FLAG, String(userId)))) return { state: 'off', says: "Mail to homes isn't available for shops yet." };
  const { shop, words, answer } = await shopOf(userId, { shopId, text, permission: 'ads.manage' });
  if (answer) return answer;
  // The composer's own gate: a verified business with a published page.
  const acting = await require('../businessActing').actingForBusiness({ businessUserId: shop.id, actorUserId: userId, permission: 'ads.manage', needsVerified: true });
  if (!acting.ok) {
    if (acting.code === 'business_check_unavailable') throw new Error(acting.code);
    return acting.code === 'business_not_verified' ? { state: 'not_verified', shop_text: shop.name, says: acting.error, link: page(shop.id, 'mail') } : { state: 'not_allowed', says: acting.error };
  }
  const targets = await require('../mailCampaigns/orderTargets').listTargets(acting.business);
  const offered = (await require('../mailCampaigns/remaining').listFor(acting.business, targets))?.items || [];
  const composer = page(shop.id, 'mail', '&view=new');
  const head = { shop_text: shop.name };
  const found = words.length ? offered.filter((item) => isAbout(item.name, words)) : offered;
  if (!found.length) {
    const left = words.length ? await whatIsLeft(userId, { text: words.join(' '), shopId: shop.id }) : null;
    const why = left?.state === 'left' && left.out_text.length && !left.items.length ? `${left.out_text.join(', ')} ${left.out_text.length > 1 ? 'are' : 'is'} sold out, so there is nothing left to sell by mail.`
      : left?.state === 'left' && left.uncounted ? 'Enter how many you have of it first. Then the mail can stop by itself once it is sold out.'
        : words.length ? 'Nothing by that name with a count can be ordered at your shop now.' : 'Nothing with a count can be ordered at your shop now. Enter how many you have of something first.';
    return { state: 'none', ...head, says: why, link: page(shop.id, 'catalog') };
  }
  if (found.length > 1) {
    return { state: 'which', ...head, says: 'Which one should the mail be about?', items_text: found.slice(0, MOST_OUT).map((item) => `${item.name}: ${item.line}`), items_more: Math.max(0, found.length - MOST_OUT), link: composer };
  }
  const [item] = found;
  return {
    state: 'mail', ...head, item_text: item.name, left_line: item.line, headline_text: item.headline, note: item.note,
    says: 'Nothing is sent or paid yet. In the composer you choose who gets it, look at it and pay.', link: `${composer}&sell=${item.id}`,
  };
});

module.exports = { whatIsLeft, mailFor };
