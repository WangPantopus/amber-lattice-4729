'use strict';

/**
 * The Wave D handoff of "What do you need?" (Real-World Dispatch, Stage 2): someone who wants to buy a thing a local
 * shop sells is sent to that shop's own page and bag. A dispatch never holds a cart or a checkout of its own.
 *
 * Reads the same public item search the storefronts and global search use (businessDiscovery/publicItemSearch), with a
 * short wait: slow or unread, there is simply no handoff and the request goes on as a request.
 */

const logger = require('../../utils/logger');
const storefrontItems = require('../storefrontItems');

const WAIT_MS = 1200;
const ITEMS_SHOWN = 4;
const SOURCE = 'dispatch';

// The words around the thing itself: "I want to buy a birthday cake for Saturday" is a search for "birthday cake".
const LEAD_IN = /^(hi|hey|hello|please)?[\s,]*(i|we)?\s*(would like|'d like|want|need|am looking|'m looking|are looking|'re looking)?\s*(to)?\s*(buy|purchase|order|get|find|pick up|shop for|looking for|where (can|do) i (get|buy|find))\s+/i;
const TRAILERS = /\s+(for (today|tonight|tomorrow|this (week|weekend)|next week|(mon|tues|wednes|thurs|fri|satur|sun)day|my|our|a|an|the)\b.*|under \$?\d+.*|near (me|here|by).*|nearby.*|around here.*|asap.*|please.*|today|tonight|tomorrow)$/i;

/** What to search the storefronts for, from what they typed; null when nothing usable is left. */
function itemText(prompt) {
  let text = String(prompt || '').replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '');
  text = text.replace(LEAD_IN, '').replace(/^(a|an|some|the|two|three|\d+)\s+/i, '').replace(TRAILERS, '').trim();
  return storefrontItems.searchText(text.split(' ').slice(0, 6).join(' '));
}

const pagePath = (username, itemId = null) => `/b/${encodeURIComponent(username)}?${itemId ? `item=${itemId}&` : ''}order=1&source=${SOURCE}`;

/**
 * The shop to hand this buyer to, or null: the business with the best-matching orderable items near the point, never
 * one the buyer blocked or that blocked them.
 * @returns {Promise<{ username, business, items, deep_link } | null>}
 */
async function handoffFor({ prompt, userId, lat, lon }) {
  const text = itemText(prompt);
  if (!text || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const search = require('../businessDiscovery/publicItemSearch');
  let timer;
  try {
    const found = await Promise.race([
      (async () => {
        const exclude = await search.viewerExclusions(userId);
        const look = (words) => search.searchItems({ lat, lon, text: words, orderableOnly: true, inStockOnly: true, pageSize: 20, exclude });
        const whole = await look(text);
        // "birthday cake" finds a shop's "Party Cake" by the thing itself: its last word.
        const last = storefrontItems.searchText(text.split(' ').pop());
        return whole.items.length || !last || last === text ? whole : look(last);
      })(),
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), WAIT_MS); }),
    ]);
    const items = found?.items || [];
    if (!items.length) return null;
    // The shop of the first (best) match, with what else of it matched.
    const shop = items[0].business;
    if (!shop?.username) return null;
    const own = items.filter((item) => item.business?.id === shop.id).slice(0, ITEMS_SHOWN);
    return {
      username: shop.username,
      business: { id: shop.id, name: shop.name || shop.username, username: shop.username, avatar_url: shop.logo_url || null },
      items: own.map((item) => ({
        id: item.id, name: item.name, price_cents: item.price_cents ?? null, price_text: item.price_text || null,
        image_url: item.image_url || null, deep_link: pagePath(shop.username, item.id),
      })),
      deep_link: pagePath(shop.username),
    };
  } catch (err) {
    logger.warn('dispatch.storefront_unread', { error: err.message });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { handoffFor, itemText };
