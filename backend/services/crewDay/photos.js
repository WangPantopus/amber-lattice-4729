'use strict';

/**
 * Crew Day photos: completion photos, what it found and its answer to a report from the crew, and the household's own (for a price or a problem),
 * stored without their metadata (services/photoMetadata.js: no location, camera or time; HEIC becomes JPEG) in the
 * existing private completion bucket (GIG_COMPLETION_BUCKET) under crew-day/<crew_day_id>/<booking_id>/, where the day is the one it was sent on, and read
 * only through short-lived signed URLs by that household, the crew and the operator. One that is left out is deleted (./photoGone.js).
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { removePhotoMetadata, MediaNotCleanedError } = require('../photoMetadata');
const { CrewDayError } = require('./rules');

const SIGNED_URL_SECONDS = 60 * 60;
const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png' };
const PURPOSES = ['done', 'problem', 'request', 'extra', 'answer'];
let checkedBucket = null;

function unavailable() {
  return new CrewDayError(503, 'UNAVAILABLE', "Photos can't be saved right now. Please try again in a minute.");
}

/** Whether photos are kept here at all. */
const stores = () => Boolean((process.env.GIG_COMPLETION_BUCKET || '').trim());
/** The private bucket, checked once per process to be private. */
async function bucket() {
  const name = (process.env.GIG_COMPLETION_BUCKET || '').trim();
  if (!/^[a-z0-9][a-z0-9-]{2,62}$/.test(name)) throw unavailable();
  if (checkedBucket !== name) {
    const result = await supabaseAdmin.storage.getBucket(name).catch(() => null);
    if (!result || result.error || result.data?.public !== false) {
      logger.error('crewDay.photos.bucket_unavailable', { bucket: name, error: result?.error?.message });
      throw unavailable();
    }
    checkedBucket = name;
  }
  return supabaseAdmin.storage.from(name);
}

function prefixFor(booking, purpose) {
  return `crew-day/${booking.crew_day_id}/${booking.id}/${purpose}-`;
}
/**
 * The file's own name, from its purpose on, or null for a path that isn't this visit's. The visit in it decides, not the day: a visit that moved to another day of its crew
 * (./anotherDay.js) keeps the photos it sent before, in the folder of the day it left.
 */
function nameIn(booking, path) {
  const [, visit, name] = (typeof path === 'string' && /^crew-day\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/([0-9a-f-]{36})\/([\w.-]+)$/.exec(path)) || [];
  return visit && visit === String(booking.id) ? name : null;
}

/** The sign in a photo's name of who sent it. Nobody can read a person from it, and only the same person's identity gives it again. */
const signsOf = (id, sender) => require('./guests').photoSigns(id, sender);
/** Whether this path is one of this booking's, for one of these purposes, and was sent by `sender`. By its name alone. */
function sentBy(booking, purposes, path, sender) {
  const [, id, sign, extension] = (typeof path === 'string' && /-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_([0-9a-f]{24})\.(jpg|png)$/.exec(path)) || [];
  return Boolean(id) && purposes.some((purpose) => nameIn(booking, path) === `${purpose}-${id}_${sign}.${extension}`) && signsOf(id, sender).some((one) => crypto.timingSafeEqual(Buffer.from(sign), Buffer.from(one)));
}
/** Takes one photo out of the storage. One that isn't there is as good as deleted. */
async function remove(path) {
  const { error } = await (await bucket()).remove([path]);
  if (error) throw new Error(error.message);
}

/** Check the file itself, not just its name or a signed link. Only the first bytes of a private upload are needed. */
async function readableReportPhoto(booking, path) {
  if (!/^(done|answer)-[\w-]+\.(jpg|png)$/.test(nameIn(booking, path) || '')) return false;
  const target = await bucket();
  const { data, error } = await target.download(path, undefined, { headers: { Range: 'bytes=0-7' } });
  if (Number(error?.statusCode) === 404) return false;
  if (error || !data) throw unavailable();
  return data.size >= 8 && Object.hasOwn(EXTENSIONS, data.type);
}

/** Whether a file is there. Throws when nobody can say. */
async function isThere(target, path) {
  const { data, error } = await target.createSignedUrl(path, 60);
  if (data?.signedUrl) return true;
  if (/not.?found/i.test(`${error?.message} ${error?.error}`) || [404, '404'].includes(error?.statusCode)) return false;
  throw new CrewDayError(503, 'UNAVAILABLE', error?.message || 'No answer');
}
/** Gives a file another name, so that every link to it ends. Again, or without a file, changes nothing. */
async function setAside(path, to) {
  const target = await bucket();
  const { error } = await target.move(path, to);
  if (error && !await isThere(target, to) && await isThere(target, path)) throw new CrewDayError(503, 'UNAVAILABLE', error.message);
}

/** Everything right in this folder of the storage: { name, id, created_at }, a folder without an id. Whole, or it throws. */
async function inFolder(folder) {
  const target = await bucket();
  const all = [];
  for (let offset = 0; ; offset = all.length) {
    const { data, error } = await target.list(folder, { limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }); // eslint-disable-line no-await-in-loop -- one page after the other
    if (error) throw new CrewDayError(503, 'UNAVAILABLE', error.message);
    if (!data?.length) return all;
    all.push(...data);
  }
}

/** Stores one photo for a booking and answers its path. `sender`: who sends it (./photoGone.js). */
async function store({ booking, purpose, buffer, sender = null }) {
  if (!PURPOSES.includes(purpose)) throw new CrewDayError(422, 'VALIDATION', 'Say what the photo is for.', { field: 'purpose' });
  let cleaned;
  try {
    cleaned = await removePhotoMetadata(buffer);
  } catch (error) {
    if (error instanceof MediaNotCleanedError) throw new CrewDayError(error.status, error.code, error.message);
    throw error;
  }
  const extension = EXTENSIONS[cleaned.mimetype];
  if (!extension) throw new CrewDayError(415, 'PHOTO_TYPE', 'Send a JPEG, PNG or HEIC photo.');
  const id = crypto.randomUUID();
  const path = `${prefixFor(booking, purpose)}${id}${sender ? `_${signsOf(id, sender)[0]}` : ''}.${extension}`;
  const target = await bucket();
  const { error } = await target.upload(path, cleaned.buffer, { contentType: cleaned.mimetype, cacheControl: '0', upsert: false });
  if (error) {
    logger.error('crewDay.photos.upload_failed', { bookingId: booking.id, error: error.message });
    throw unavailable();
  }
  return path;
}

/** Paths a booking may list for a purpose: its own, uploaded for that purpose. */
function validPaths(booking, purpose, paths, { min = 0, max }) {
  if (!Array.isArray(paths)) return null;
  const unique = [...new Set(paths.map(String))];
  if (unique.length < min || unique.length > max) return null;
  return unique.every((p) => nameIn(booking, p)?.startsWith(`${purpose}-`)) ? unique : null;
}

/** Signed URLs for stored paths (an hour), in order; a path that can't be signed is left out. */
async function signedUrls(paths = []) {
  if (!paths.length) return [];
  try {
    const target = await bucket();
    const { data, error } = await target.createSignedUrls(paths, SIGNED_URL_SECONDS);
    if (error) throw error;
    return (data || []).filter((d) => d.signedUrl).map((d) => ({ path: d.path, url: d.signedUrl }));
  } catch (error) {
    logger.warn('crewDay.photos.sign_failed', { error: error.message });
    return [];
  }
}

module.exports = { stores, store, sentBy, remove, inFolder, setAside, validPaths, readableReportPhoto, signedUrls, PURPOSES };
