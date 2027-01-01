// A Moment's files (docs: ~/pantopus-moments CONTRACT "Routes"): the photo, or the video with its poster and the two
// frames the picture check reads, plus a small thumbnail for the chat quote. They live in private storage, the private
// Home documents bucket (or MOMENTS_BUCKET) under moments/, never at a public address: people allowed to watch get
// links that work for 15 minutes, and the cleanup job (jobs/momentsCleanup.js) deletes the files 7 days after the end.

const crypto = require('crypto');
const sharp = require('sharp');
const db = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');

const LINK_SECONDS = 15 * 60;
// A link is handed out again for its first 5 minutes, so one an app is given still works for at least 10. Signed anew
// for every answer, the same picture had a new address after every map move and every list read, and the apps (which
// keep pictures by address) downloaded it again each time. Who may be given a link is decided before this, as ever.
const LINK_REUSE_MS = 5 * 60 * 1000;
const MAX_KEPT_LINKS = 20000;
const keptLinks = new Map();

function keepLink(name, key, url, now) {
  const id = `${name}/${key}`;
  keptLinks.delete(id);
  keptLinks.set(id, { url, until: now + LINK_REUSE_MS });
  if (keptLinks.size > MAX_KEPT_LINKS) keptLinks.delete(keptLinks.keys().next().value);
}
const STORAGE_CONTRACT = 'moment_media_v1';
const PREFIX = 'moments/';
const MB = 1024 * 1024;
const MAX_PHOTO_BYTES = 10 * MB;
// Supabase Storage refuses a file over 50 MB on the Free plan; 30 s of 720p H.264 is 15–25 MB.
const MAX_VIDEO_BYTES = 50 * MB;
const MAX_STILL_BYTES = 10 * MB;
// One Moment's video; a longer one is posted as several, one after another (momentStore MAX_PARTS).
const MAX_VIDEO_MS = 60 * 1000;
// Exporters round the last frame up; a 30.0 s clip can read 30.04 s.
const VIDEO_MS_TOLERANCE = 500;
const PHOTO_TYPES = ['image/jpeg', 'image/heic', 'image/heif', 'image/png'];
const VIDEO_TYPES = ['video/mp4', 'video/quicktime'];
const THUMB_PX = 320;
const CHECK_PX = 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function failure(message, status = 503, code = 'MOMENT_STORAGE_UNAVAILABLE') {
  return Object.assign(new Error(message), { status, statusCode: status, code });
}

// A public bucket would serve every Moment to anyone with its address. The verified name is kept for a few minutes,
// with the largest file the bucket takes (null when it sets none).
let verifiedBucket = null;
let warnedSmallBucket = false;
async function privateBucket(expected) {
  const name = (process.env.MOMENTS_BUCKET || process.env.HOME_DOCUMENTS_BUCKET || '').trim();
  if (!/^[a-z0-9][a-z0-9-]{2,62}$/.test(name) || (expected !== undefined && expected !== name)) {
    throw failure('Moments storage is unavailable. Please try again.');
  }
  if (verifiedBucket?.name === name && verifiedBucket.until > Date.now()) return name;
  let result;
  try { result = await db.storage.getBucket(name); } catch (_) { result = null; }
  if (!result || result.error || result.data?.public !== false) throw failure('Moments storage is unavailable. Please try again.');
  const limit = Number(result.data.file_size_limit) > 0 ? Number(result.data.file_size_limit) : null;
  if (limit && limit < MAX_VIDEO_BYTES && !warnedSmallBucket) {
    // The apps are told a video may be MAX_VIDEO_BYTES; a bucket that takes less refuses some of them.
    warnedSmallBucket = true;
    logger.warn('moments.bucket_limit_below_video_limit', { bucket: name, bucket_limit: limit, video_limit: MAX_VIDEO_BYTES });
  }
  verifiedBucket = { name, limit, until: Date.now() + 5 * 60 * 1000 };
  return name;
}

/** The largest video file an upload may be: ours, or less when the bucket takes less. The apps size their videos to it. */
async function maxVideoBytes() {
  try { await privateBucket(); } catch (_) { return MAX_VIDEO_BYTES; }
  return Math.min(MAX_VIDEO_BYTES, verifiedBucket?.limit || MAX_VIDEO_BYTES);
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function keyFor(authorId, momentId, role, digest, ext) {
  if (![authorId, momentId].every((id) => UUID.test(String(id))) || !/^[a-f0-9]{64}$/.test(digest)) {
    throw failure('Invalid Moment file.', 400, 'MOMENT_MEDIA_INVALID');
  }
  return `${PREFIX}${String(authorId).toLowerCase()}/${String(momentId).toLowerCase()}/${role}-${digest}.${ext}`;
}

/**
 * Whose folder a Moment's files sit in: its account's, or, for a Moment under a made-up name (services/penName), the
 * made-up name's. Never the system account such a row is stored under, and never its writer's.
 */
function folderOwner(row) {
  return row?.identity_context_type === 'pen_name' && row.identity_context_id ? row.identity_context_id : row.user_id;
}

function isMomentKey(key) {
  return typeof key === 'string' && key.startsWith(PREFIX) && !key.includes('..');
}

// A plan's photos afterwards (Plans for the holidays, the extras: services/plans/planPhotos.js) live in the same private
// bucket under plan-photos/, signed and removed by the same calls; nothing else here touches them.
const PLAN_PHOTO_PREFIX = 'plan-photos/';
function isPlanPhotoKey(key) {
  return typeof key === 'string' && key.startsWith(PLAN_PHOTO_PREFIX) && !key.includes('..');
}
const isStoredKey = (key) => isMomentKey(key) || isPlanPhotoKey(key);

function tooLarge(bytes, limit) {
  logger.warn('moments.file_over_storage_limit', { bytes, bucket_limit: limit || null });
  return failure('This file is too large to post.', 413, 'MEDIA_TOO_LARGE');
}

// Stores bytes under a key named by their own hash, so a retry writes the same object and an existing one is kept.
// A file storage won't take for its size is MEDIA_TOO_LARGE, not "try again": sending the same file again can't work,
// and an app that took it for a busy server kept sending it (November 14).
async function put(bucket, key, buffer, contentType) {
  const limit = verifiedBucket?.name === bucket ? verifiedBucket.limit : null;
  if (limit && buffer.length > limit) throw tooLarge(buffer.length, limit);
  let result;
  let thrown = null;
  try {
    result = await db.storage.from(bucket).upload(key, buffer, { contentType, cacheControl: String(LINK_SECONDS), upsert: false });
  } catch (error) { result = null; thrown = error; }
  if (result && !result.error) return;
  const refusal = result?.error || {};
  const message = String(refusal.message || refusal.error || thrown?.message || '');
  const status = Number(refusal.statusCode) || Number(refusal.status) || null;
  if (/exists|duplicate/i.test(message) || status === 409) return;
  if (status === 413 || /maximum allowed size|too large|EntityTooLarge/i.test(`${message} ${refusal.error || ''}`)) {
    throw tooLarge(buffer.length, limit);
  }
  logger.warn('moments.storage_put_failed', { status, error: message.slice(0, 200), bytes: buffer.length, content_type: contentType });
  throw failure('The file could not be saved. Please try again.');
}

/** Short-lived links for these keys, by key; a key that can't be signed gets none. */
async function signedLinks(bucket, keys) {
  const wanted = [...new Set((keys || []).filter(isStoredKey))];
  const links = new Map();
  if (!wanted.length) return links;
  let name;
  try { name = await privateBucket(bucket); } catch (error) {
    logger.warn('moments.links_unavailable', { error: error.message });
    return links;
  }
  const now = Date.now();
  const unsigned = [];
  for (const key of wanted) {
    const kept = keptLinks.get(`${name}/${key}`);
    if (kept && kept.until > now) links.set(key, kept.url);
    else unsigned.push(key);
  }
  if (!unsigned.length) return links;
  try {
    const { data, error } = await db.storage.from(name).createSignedUrls(unsigned, LINK_SECONDS);
    if (error) throw error;
    for (const row of data || []) {
      if (!row?.signedUrl || row.error) continue;
      links.set(row.path, row.signedUrl);
      keepLink(name, row.path, row.signedUrl, now);
    }
  } catch (error) {
    logger.warn('moments.links_failed', { error: error.message });
  }
  return links;
}

/** Deletes the keys (already-gone keys are fine). Returns true when storage confirmed it. */
async function removeKeys(bucket, keys) {
  const doomed = [...new Set((keys || []).filter(isStoredKey))];
  if (!doomed.length) return true;
  const name = await privateBucket(bucket);
  for (const key of doomed) keptLinks.delete(`${name}/${key}`);
  const { error } = await db.storage.from(name).remove(doomed);
  if (error) {
    logger.warn('moments.remove_failed', { error: error.message, count: doomed.length });
    return false;
  }
  return true;
}

/** Every key a Moment's stored media names. */
function mediaKeys(media) {
  if (!media) return [];
  return [media.key, media.poster_key, media.thumb_key, ...(Array.isArray(media.frame_keys) ? media.frame_keys : [])]
    .filter(isMomentKey);
}

/**
 * Every key in a Moment's folder, including bytes an upload stored without recording them (it stopped between
 * storing and saving, or lost a race to another upload of the same Moment). Throws when storage can't list it.
 */
const FOLDER_PAGE = 100;
const FOLDER_PAGES = 10;

async function folderKeys(bucket, authorId, momentId) {
  const folder = `${PREFIX}${String(authorId).toLowerCase()}/${String(momentId).toLowerCase()}`;
  if (!isMomentKey(`${folder}/`) || ![authorId, momentId].every((id) => UUID.test(String(id)))) return [];
  const name = await privateBucket(bucket);
  // A page at a time: a Moment's folder can hold its picture, sounds, motion and up to 200 pins' files, and one read
  // of 100 left the rest in storage for good.
  const keys = [];
  for (let offset = 0; offset < FOLDER_PAGE * FOLDER_PAGES; offset += FOLDER_PAGE) {
    const { data, error } = await db.storage.from(name).list(folder, { limit: FOLDER_PAGE, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) throw failure('Moments storage could not be listed.');
    keys.push(...(data || []).filter((entry) => entry?.name && entry.id).map((entry) => `${folder}/${entry.name}`));
    if ((data || []).length < FOLDER_PAGE) break;
  }
  return keys;
}

/**
 * Deletes every Moment file of an account that was just deleted (DELETE /api/users/account): its Moments went with
 * the account, so nothing else would find their files again. Answers how many files it removed; throws when storage
 * can't be read.
 */
async function removeAccountFiles(authorId) {
  if (!UUID.test(String(authorId))) return 0;
  const folder = `${PREFIX}${String(authorId).toLowerCase()}`;
  const name = await privateBucket();
  let removed = 0;
  // A page of the account's Moment folders at a time: an emptied folder leaves the listing, so each round reads the
  // first page again, and stops when a round removes nothing.
  for (let round = 0; round < 50; round += 1) {
    const { data, error } = await db.storage.from(name).list(folder, { limit: 100 });
    if (error) throw failure('Moments storage could not be listed.');
    const momentIds = (data || []).map((entry) => entry?.name).filter((entry) => UUID.test(String(entry)));
    if (!momentIds.length) break;
    const keys = (await Promise.all(momentIds.map((momentId) => folderKeys(name, authorId, momentId)))).flat();
    if (!keys.length || !(await removeKeys(name, keys))) break;
    removed += keys.length;
  }
  return removed;
}

// ─── Reading a video ─────────────────────────────────────────────────────────

function unreadableVideo(detail) {
  return Object.assign(failure("We couldn't read this video, so we didn't save it. Try saving it as an MP4 and upload it again.",
    415, 'VIDEO_UNREADABLE'), { detail });
}

/** The boxes between `start` and `end` of an MP4/MOV, each { type, body, end }. Stops at a damaged box. */
function boxes(buffer, start, end) {
  const found = [];
  let at = start;
  while (at + 8 <= end) {
    let size = buffer.readUInt32BE(at);
    const type = buffer.toString('latin1', at + 4, at + 8);
    let body = at + 8;
    if (size === 1) {
      if (at + 16 > end) break;
      const large = buffer.readBigUInt64BE(at + 8);
      if (large > BigInt(Number.MAX_SAFE_INTEGER)) break;
      size = Number(large);
      body = at + 16;
    } else if (size === 0) {
      size = end - at;
    }
    if (size < body - at || at + size > end) break;
    found.push({ type, body, end: at + size });
    at += size;
  }
  return found;
}

const child = (buffer, parent, type) => boxes(buffer, parent.body, parent.end).find((box) => box.type === type) || null;

/**
 * The length and picture size of an MP4 or QuickTime video: { durationMs, width, height } (width and height as shown,
 * after a phone's rotation; null when there's no video track). Throws VIDEO_UNREADABLE for anything else.
 */
function videoFacts(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) throw unreadableVideo('too short');
  const top = boxes(buffer, 0, buffer.length);
  if (!top.length || !['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(top[0].type)) throw unreadableVideo('not an MP4');
  const moov = top.find((box) => box.type === 'moov');
  const mvhd = moov && child(buffer, moov, 'mvhd');
  if (!mvhd || mvhd.end - mvhd.body < 20) throw unreadableVideo('no movie header');
  const version = buffer[mvhd.body];
  if (version === 1 && mvhd.end - mvhd.body < 32) throw unreadableVideo('short movie header');
  const timescale = version === 1 ? buffer.readUInt32BE(mvhd.body + 20) : buffer.readUInt32BE(mvhd.body + 12);
  const duration = version === 1 ? Number(buffer.readBigUInt64BE(mvhd.body + 24)) : buffer.readUInt32BE(mvhd.body + 16);
  if (!timescale || !Number.isFinite(duration)) throw unreadableVideo('no duration');
  const durationMs = Math.round((duration / timescale) * 1000);

  let width = null;
  let height = null;
  for (const trak of boxes(buffer, moov.body, moov.end).filter((box) => box.type === 'trak')) {
    const mdia = child(buffer, trak, 'mdia');
    const hdlr = mdia && child(buffer, mdia, 'hdlr');
    if (!hdlr || hdlr.end - hdlr.body < 12 || buffer.toString('latin1', hdlr.body + 8, hdlr.body + 12) !== 'vide') continue;
    const tkhd = child(buffer, trak, 'tkhd');
    if (!tkhd) continue;
    const v1 = buffer[tkhd.body] === 1;
    const matrixAt = tkhd.body + (v1 ? 52 : 40);
    if (matrixAt + 44 > tkhd.end) continue;
    const a = buffer.readInt32BE(matrixAt);
    const d = buffer.readInt32BE(matrixAt + 16);
    const w = Math.round(buffer.readUInt32BE(matrixAt + 36) / 65536);
    const h = Math.round(buffer.readUInt32BE(matrixAt + 40) / 65536);
    if (!w || !h) continue;
    const quarterTurn = a === 0 && d === 0;
    width = quarterTurn ? h : w;
    height = quarterTurn ? w : h;
    break;
  }
  return { durationMs, width, height };
}

// ─── Stills ─────────────────────────────────────────────────────────────────

/** A JPEG still (a poster or frame): its size, or PHOTO_UNREADABLE. */
async function jpegFacts(buffer) {
  try {
    const info = await sharp(buffer).metadata();
    if (info.format !== 'jpeg' || !info.width || !info.height) throw new Error(`not a JPEG: ${info.format}`);
    return { width: info.width, height: info.height };
  } catch (error) {
    throw Object.assign(failure("We couldn't read this picture. Try again.", 415, 'PHOTO_UNREADABLE'), { detail: error.message });
  }
}

async function photoFacts(buffer) {
  const info = await sharp(buffer).metadata();
  return { width: info.width || null, height: info.height || null };
}

/** A small JPEG of a picture, for the chat quote. Null when it can't be made. */
async function thumbnail(buffer) {
  try {
    return await sharp(buffer).rotate().resize(THUMB_PX, THUMB_PX, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 72 }).toBuffer();
  } catch (_) {
    return null;
  }
}

/** A picture as the check reads it: a JPEG no wider or taller than CHECK_PX, base64. Null when it can't be read. */
async function checkImage(buffer) {
  try {
    const jpeg = await sharp(buffer).rotate().resize(CHECK_PX, CHECK_PX, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 80 }).toBuffer();
    return jpeg.toString('base64');
  } catch (_) {
    return null;
  }
}

/** Reads a stored file's bytes (the check reads them again when it runs later). */
async function download(bucket, key) {
  if (!isMomentKey(key)) throw failure('Invalid Moment file.', 400, 'MOMENT_MEDIA_INVALID');
  const name = await privateBucket(bucket);
  const { data, error } = await db.storage.from(name).download(key);
  if (error || !data) throw failure('The file could not be read.');
  return Buffer.from(await data.arrayBuffer());
}

module.exports = {
  LINK_SECONDS, STORAGE_CONTRACT, MAX_PHOTO_BYTES, MAX_VIDEO_BYTES, MAX_STILL_BYTES, MAX_VIDEO_MS, VIDEO_MS_TOLERANCE,
  PHOTO_TYPES, VIDEO_TYPES,
  failure, privateBucket, maxVideoBytes, sha256, keyFor, isMomentKey, isPlanPhotoKey, put, signedLinks, removeKeys, mediaKeys, folderKeys,
  removeAccountFiles, download, folderOwner,
  videoFacts, jpegFacts, photoFacts, thumbnail, checkImage,
};
