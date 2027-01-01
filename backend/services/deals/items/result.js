'use strict';

/**
 * What a result in a buyer's search shows first (docs/product/deal-agent/17-founder-review.md, 2.2): its pictures, what the seller asks, and by how much an
 * offered or settled total is under that. For its owner alone: whoever follows a search of the home gets pages of their own (../household.js).
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const { resolveStoredMediaUrl } = require('../../marketplace/marketplaceService');
const { smallOnes } = require('../../marketplace/listingPhotos');
const words = require('../words');
const offers = require('./offers');

const PICTURES = 3;
const centsOf = (listing) => Math.round(Number(listing.price || 0) * 100);

/** The small ones where there are any. A video without a picture of its own is left out: an app can't draw it here. */
function picturesIn({ id, media_urls: urls, media_types: types, media_thumbnails: small }) {
  // As the Marketplace reads them: a stored one may be only a key.
  // Each photo with its own small one: a video has none, so their places in the two lists differ.
  return (urls || []).map((url, i) => smallOnes([url], small)[0] || (types?.[i] === 'video' ? null : url)).map((url) => url && resolveStoredMediaUrl(url)).filter(Boolean)
    .slice(0, PICTURES).map((url, i) => ({ id: `${id}:${i}`, url }));
}
/** The pictures of these public listings: Map id → [{ id, url }], the fields of a private match's. Unread: none, and the page goes on without. */
async function picturesOf(ids) {
  const wanted = [...new Set(ids)];
  if (!wanted.length) return new Map();
  const { data, error } = await supabaseAdmin.from('Listing').select('id, media_urls, media_types, media_thumbnails').in('id', wanted);
  if (error) logger.warn('deals.pictures_unread', { error: error.message });
  return new Map((data || []).map((row) => [row.id, picturesIn(row)]));
}

/** The seller's own price as it stands, for the thing alone: { cents, text }, or null when none is named. */
function askingOf(listing) {
  if (offers.isFree(listing)) return { cents: 0, text: 'Free' };
  const cents = centsOf(listing);
  return cents ? { cents, text: words.dollars(cents) } : null;
}
/**
 * "$45 below asking", for a total somebody offered or settled (`packet`), against what this listing itself asks for the same way: with its own delivery, or
 * without any. A delivery the listing names no price for can't be compared. Never against a limit, and never called saved.
 */
function belowAsking(listing, packet) {
  const asked = !offers.isFree(listing) && centsOf(listing);
  const brought = packet.handoff === 'delivery' ? listing.handoff?.delivery?.price_cents : 0;
  if (!asked || brought == null) return null;
  const cents = asked + brought - packet.total_cents;
  return cents > 0 ? { cents, line: `${words.dollars(cents)} below asking` } : null;
}

module.exports = { picturesIn, picturesOf, askingOf, belowAsking };
