// A letter's voice postscript and a parcel's condition photo (POST /api/files/upload, file_type voice_postscript or
// mailbox_unboxing) are kept in the private Home documents bucket under their own folders, keyed by their File id: never
// at a public address, and never by who sent them. The upload answers a signed link; the letter (its mail.json) or the
// parcel row (MailPackage.condition_photo_url) keeps `storage:<key>`, and every route that hands one out signs it again
// for LINK_SECONDS. Files uploaded before this (or while private storage isn't configured) keep their public address
// and are handed out as stored. The bucket's own recovery jobs select File rows by contract and never list these folders.
const crypto = require('crypto');
const path = require('path');
const db = require('../config/supabaseAdmin');
const logger = require('../utils/logger');

// Long enough for every way the apps keep an address: a mailbox list's copy is shown for up to a day (iOS), and a
// letter left open in the background may be played days later. Far short of the year-long public addresses before.
const LINK_SECONDS = 7 * 24 * 60 * 60;
const REF = 'storage:';
const CONTRACT = 'mail_private_media_v1';
const FOLDERS = { voice_postscript: 'voice-postscripts/', mailbox_unboxing: 'mail-condition-photos/' };
const KEY = /^(voice-postscripts|mail-condition-photos)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\.[a-z0-9]{1,10})?$/;

function failure(message, status = 503) { return Object.assign(new Error(message), { status, statusCode: status }); }

function bucketName() {
  const name = (process.env.HOME_DOCUMENTS_BUCKET || '').trim();
  return /^[a-z0-9][a-z0-9-]{2,62}$/.test(name) ? name : null;
}

// The private bucket to store in, or null when there is none (unset, or not private): the upload then stays on its
// public path as before, never in a public bucket under these folders. A bucket found private is remembered for
// BUCKET_CHECK_MS so uploads don't each wait on a storage check; a failed check, or a bucket that is missing or not
// private, is asked again on the next upload.
const BUCKET_CHECK_MS = 10 * 60 * 1000;
let bucketCheck = null; // { name, until, answer: Promise<name | null> }

async function checkBucket(name) {
  let result;
  try { result = await db.storage.getBucket(name); } catch (_) { throw failure('Private storage could not be checked. Please retry.'); }
  if (result?.error) throw failure('Private storage could not be checked. Please retry.');
  return result?.data?.public === false ? name : null;
}

async function privateBucket() {
  const name = bucketName();
  if (!name) return null;
  if (bucketCheck?.name === name && bucketCheck.until > Date.now()) return bucketCheck.answer;
  const entry = { name, until: Date.now() + BUCKET_CHECK_MS, answer: checkBucket(name) };
  bucketCheck = entry;
  const forget = () => { if (bucketCheck === entry) bucketCheck = null; };
  entry.answer.then((found) => { if (!found) forget(); }, forget);
  return entry.answer;
}

// The stored key a value names for `purpose`: `storage:<key>` in that purpose's folder, or null.
function keyOf(value, purpose) {
  if (typeof value !== 'string' || !value.startsWith(REF)) return null;
  const key = value.slice(REF.length);
  return KEY.test(key) && key.startsWith(FOLDERS[purpose]) ? key : null;
}

// Whether an upload of this purpose and type is kept here: a voice postscript's audio, a parcel's photo. Anything else
// sent with these purposes keeps its public address (a parcel row's unboxing_video_url isn't signed on read).
const KEPT_TYPES = { voice_postscript: 'audio/', mailbox_unboxing: 'image/' };
function keptPrivately(purpose, mimetype) {
  return Boolean(KEPT_TYPES[purpose]) && String(mimetype || '').startsWith(KEPT_TYPES[purpose]);
}

/**
 * Keep an upload privately when private storage is configured. Answers the File id, key, stored reference, a signed link
 * for the client and the File row's metadata; null when there is no private bucket (the caller then stores it as before).
 */
async function store({ buffer, originalname, mimetype }, purpose) {
  if (!keptPrivately(purpose, mimetype)) return null;
  const bucket = await privateBucket();
  if (!bucket) return null;
  const id = crypto.randomUUID();
  const ext = path.extname(originalname || '').toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 11);
  const key = `${FOLDERS[purpose]}${id}${/^\.[a-z0-9]{1,10}$/.test(ext) ? ext : ''}`;
  const objects = db.storage.from(bucket);
  let result;
  try { result = await objects.upload(key, buffer, { contentType: mimetype, cacheControl: '0', upsert: false }); } catch (_) { result = null; }
  if (!result || result.error) throw failure('Failed to upload file. Please retry.');
  let signed;
  try { signed = await objects.createSignedUrl(key, LINK_SECONDS); } catch (_) { signed = null; }
  if (!signed || signed.error || !signed.data?.signedUrl) {
    await remove(bucket, key);
    throw failure('Failed to upload file. Please retry.');
  }
  return { id, key, reference: REF + key, url: signed.data.signedUrl, metadata: { storage_contract: CONTRACT, storage_bucket: bucket } };
}

// Best effort, for bytes whose File row was never saved.
async function remove(bucket, key) {
  try {
    if (KEY.test(key)) await db.storage.from(bucket).remove([key]);
  } catch (_) { /* private; nothing links to it */ }
}

/**
 * What a letter or parcel row stores for an address a client sent back (the upload's signed link, or a stored reference):
 * `storage:<key>` when it names a private file the caller uploaded for `purpose`; null when it names no private file
 * (an older public address, stored as before). Throws 400 when it names a private file that isn't the caller's own.
 */
async function referenceFor(value, userId, purpose) {
  if (typeof value !== 'string' || !FOLDERS[purpose]) return null;
  const bucket = bucketName();
  let key;
  if (value.startsWith(REF)) {
    key = value.slice(REF.length);
  } else {
    if (!bucket) return null;
    let pathname;
    try { pathname = decodeURIComponent(new URL(value).pathname); } catch (_) { return null; }
    const marker = `/object/sign/${bucket}/`;
    const at = pathname.indexOf(marker);
    if (at < 0) return null;
    key = pathname.slice(at + marker.length);
  }
  const refused = () => failure(purpose === 'voice_postscript'
    ? 'Record the voice postscript again.' : 'Take the photo again.', 400);
  const match = KEY.exec(key);
  if (!match || !key.startsWith(FOLDERS[purpose])) throw refused();
  const { data: file, error } = await db.from('File')
    .select('id, user_id, file_path, file_context, is_deleted, metadata').eq('id', match[2]).maybeSingle();
  if (error) throw failure('This could not be checked. Please retry.');
  if (!file || file.user_id !== userId || file.file_path !== key || file.is_deleted || file.file_context !== purpose
    || file.metadata?.storage_contract !== CONTRACT || file.metadata?.storage_bucket !== bucket) throw refused();
  return REF + key;
}

/** Whether a stored value is a private file's reference (not an address). */
function isReference(value) {
  return typeof value === 'string' && value.startsWith(REF);
}

// Signed links for the stored references among `values` of one purpose, in one storage call: a Map of each reference to
// its link. A reference that can't be signed (storage unreachable) is left out, and is handed out as it is stored.
async function signedLinks(values, purpose) {
  const links = new Map();
  const keys = [...new Set((values || []).map((value) => keyOf(value, purpose)).filter(Boolean))];
  const bucket = bucketName();
  if (!keys.length || !bucket) return links;
  try {
    const { data, error } = await db.storage.from(bucket).createSignedUrls(keys, LINK_SECONDS);
    if (error) throw error;
    (data || []).forEach((item, i) => {
      const key = item?.path || keys[i];
      if (item?.signedUrl && !item.error && keys.includes(key)) links.set(REF + key, item.signedUrl);
    });
  } catch (err) {
    logger.warn('Private mail media links not signed', { purpose, error: err?.message });
  }
  return links;
}

/** Each parcel row's private condition photo as a signed link, in place; one storage call for the rows given. */
async function signPackagePhotos(rows) {
  const list = (rows || []).filter((row) => row && isReference(row.condition_photo_url));
  if (!list.length) return rows;
  const links = await signedLinks(list.map((row) => row.condition_photo_url), 'mailbox_unboxing');
  for (const row of list) if (links.has(row.condition_photo_url)) row.condition_photo_url = links.get(row.condition_photo_url);
  return rows;
}

/** A letter's private voice postscript (its mail.json, body.payload.voicePostscriptUri) as a signed link, in place. */
async function signLetterVoice(payload) {
  const compose = payload?.body?.payload;
  if (!compose || !isReference(compose.voicePostscriptUri)) return payload;
  const links = await signedLinks([compose.voicePostscriptUri], 'voice_postscript');
  if (links.has(compose.voicePostscriptUri)) compose.voicePostscriptUri = links.get(compose.voicePostscriptUri);
  return payload;
}

module.exports = {
  LINK_SECONDS, CONTRACT, FOLDERS, keptPrivately, store, remove, referenceFor, isReference, signPackagePhotos, signLetterVoice,
};
