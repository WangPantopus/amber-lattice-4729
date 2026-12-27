/**
 * listingPhotos.js — A listing's photos: their addresses, what each of them is, their small copies and their stored files, kept in step.
 *
 * `media_urls` is the listing's photos and videos in order, `media_types` says for each of them what it is, and `media_thumbnails` has
 * the small copy of each photo that has one. What a seller takes off is gone from all three, and its files leave the storage.
 */

const path = require('path');
const logger = require('../../utils/logger');
const s3 = require('../s3Service');
const { getImageVariantKeys } = require('./imageResizeService');

/** Where the small copy of the photo at `url` is, as imageResizeService names it. */
const smallAddress = (url) => {
  const ending = path.extname(String(url));
  return ending ? `${String(url).slice(0, -ending.length)}_thumb.jpg` : null;
};

/** The small copies that belong to the photos in `urls`, in their order. One of a photo that isn't on the listing any more is left out. */
function smallOnes(urls, stored) {
  const there = new Set(stored || []);
  return (urls || []).map(smallAddress).filter((url) => url && there.has(url));
}

/** What each of `urls` is, read from the listing as it was before. */
function typesOf(urls, before) {
  const was = new Map((before.media_urls || []).map((url, i) => [url, before.media_types?.[i]]));
  return (urls || []).map((url) => was.get(url) || (/\.(?:mp4|mov|avi|webm|m4v)$/i.test(url) ? 'video' : 'image'));
}

// The storage key of a listing photo, when `url` is in this deployment's public storage and the file is one
// uploadListingMedia wrote for this listing (listings/<listing id>/<uploader id>/<file>). Null for anything else.
function listingMediaKey(url, listingId) {
  if (typeof url !== 'string' || !s3.isPublicStorageUrl(url)) return null;
  let key;
  try {
    key = decodeURIComponent(new URL(url).pathname.slice(new URL(s3.getPublicUrl('')).pathname.length));
  } catch {
    return null;
  }
  const parts = key.split('/');
  const plain = (part) => /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(part) && !part.includes('..');
  return parts.length === 4 && parts[0] === 'listings' && parts[1] === String(listingId) && parts.slice(2).every(plain)
    ? key : null;
}

/** Takes these photos' files out of the storage, with every size of them: only files that were uploaded for this listing. Never throws. */
async function removeFiles(listingId, urls) {
  const keys = new Set();
  for (const url of urls || []) {
    const key = listingMediaKey(url, listingId);
    if (!key) continue;
    keys.add(key);
    if (typesOf([url], {})[0] === 'image') getImageVariantKeys(key).forEach((one) => keys.add(one));
  }
  try {
    const gone = await Promise.all([...keys].map((key) => s3.deleteFromS3(key)));
    if (gone.includes(false)) logger.warn('marketplace.photos_left_in_storage', { listingId });
  } catch (err) {
    logger.warn('marketplace.photos_left_in_storage', { listingId, error: err.message });
  }
}

module.exports = { smallOnes, typesOf, listingMediaKey, removeFiles };
