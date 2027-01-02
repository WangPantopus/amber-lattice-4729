'use strict';

/**
 * Proof that a delivery was left at the door (M18; the founder, December 30, 2026): one photo, when it was taken, and where.
 *
 *  - Taken while the order is on its way, by somebody who may run the shop's orders, and for this trip alone. "Left at the door" isn't said
 *    without one (the database's order_delivery_guard).
 *  - The photo is stored without any data of its own (photoMetadata.js), in the private bucket the other proofs use, and read by a link
 *    that ends after ten minutes, made anew each time for whoever may see the order at that moment. When it was taken is the server's time; a phone that had no connection says its own beside it.
 *  - The place is the customer's own door. It is sealed as the address is, shown to the customer alone, and goes with the address. The shop,
 *    which doesn't see the address any more once it is delivered, reads only whether the photo was taken there, or how far off.
 *  - Neither photo nor place is ever in a notice, an email, a log line, a chat or anything a model reads.
 *
 * It shows where and when a photo was taken, nothing more: not what was in the bag, and a phone can be made to lie about its place.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { removePhotoMetadata, MediaNotCleanedError } = require('../photoMetadata');
const { haversineMeters } = require('../../utils/geo');

const steps = () => require('./deliverySteps');
const sealed = () => require('../dispatch/sealing').forPurpose('order_address');
const fail = (status, code, message, extra = {}) => Object.assign(new Error(message), { statusCode: status, code, ...extra });
const unavailable = () => fail(503, 'UNAVAILABLE', "The photo couldn't be saved. Please try again.");
const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png' };
const SIGNED_SECONDS = 10 * 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MILE_M = 1609.344;
/** A phone's place is seldom better than this, and a house is as wide. */
const AT_M = 60;
/** A phone that may be off by more than a short block, or doesn't say by how much, says nothing about a door. */
const ROUGH_M = 100;
const LATE_MS = 24 * 60 * 60 * 1000;
let checkedBucket = null;

/** The private bucket of the other proofs, checked once to be private. */
async function bucket() {
  const name = (process.env.GIG_COMPLETION_BUCKET || '').trim();
  if (!/^[a-z0-9][a-z0-9-]{2,62}$/.test(name)) throw unavailable();
  if (checkedBucket !== name) {
    const { data, error } = await supabaseAdmin.storage.getBucket(name).catch((err) => ({ error: err }));
    if (error || data?.public !== false) {
      logger.error('deliveryProof.bucket_unavailable', { error: error?.message });
      throw unavailable();
    }
    checkedBucket = name;
  }
  return supabaseAdmin.storage.from(name);
}

/** A field of the form as a number, or NaN: only what is written as one. Empty, blank, sent twice or anything else is none. */
const numberOf = (value) => (/^[+-]?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '') ? Number(value) : NaN);

/** The place a phone sent with a photo, or null: { latitude, longitude, accuracy_m }. Anything odd counts as not shared. */
function placeFrom(body) {
  const [latitude, longitude, accuracy] = [body?.latitude, body?.longitude, body?.accuracy_m].map(numberOf);
  if (!(Math.abs(latitude) <= 90) || !(Math.abs(longitude) <= 180) || (latitude === 0 && longitude === 0)) return null;
  return { latitude: Math.round(latitude * 1e6) / 1e6, longitude: Math.round(longitude * 1e6) / 1e6, accuracy_m: accuracy >= 0 && accuracy < 100000 ? Math.ceil(accuracy) : null };
}

/** Whether a photo was taken at the order's address: { at: true }, { miles } off, or null where either isn't known well enough. */
async function nearOf(order, place) {
  if (!place || place.accuracy_m === null || place.accuracy_m > ROUGH_M) return null;
  try {
    const { address } = await require('./orderAddress').forBuyer(order.id, { mine: true });
    const door = address ? await require('./addressPoint').ofOwnHome(order.customer_user_id, address) : null;
    if (!door) return null;
    const metres = haversineMeters(door.latitude, door.longitude, place.latitude, place.longitude);
    // What the phone says it may be off by counts for whoever brought it.
    if (metres <= AT_M + place.accuracy_m) return { at: true };
    return { miles: Math.max(0.1, Math.round((metres / MILE_M) * 10) / 10) };
  } catch (err) {
    logger.warn('deliveryProof.near_unknown', { orderId: order.id, code: err.code });
    return null;
  }
}

/** Deletes a photo that is written down as due, and strikes it off. False when the store is away: the worker tries again. */
async function drop(orderId, path) {
  try {
    const { error } = await (await bucket()).remove([path]);
    if (error) throw new Error('not deleted');
    const { error: kept } = await supabaseAdmin.rpc('delivery_photo_gone', { p_order_id: orderId, p_path: path });
    if (kept) throw new Error('not struck off');
    return true;
  } catch (err) {
    logger.warn('deliveryProof.not_deleted_yet', { orderId });
    return false;
  }
}

/** A photo without any data of its own: { buffer, mimetype, ending }. */
async function cleaned(buffer) {
  if (!buffer?.length) throw fail(400, 'VALIDATION', 'Take a photo first.', { field: 'photo' });
  let clean;
  try {
    clean = await removePhotoMetadata(buffer);
  } catch (err) {
    if (err instanceof MediaNotCleanedError) throw fail(err.status, err.code, err.message);
    throw err;
  }
  const ending = EXTENSIONS[clean.mimetype];
  if (!ending) throw fail(415, 'PHOTO_TYPE', 'Send a JPEG, PNG or HEIC photo.');
  return { ...clean, ending };
}

/**
 * Stores a cleaned photo in the private bucket and answers its path: `folder` and a name that says nothing, as it stands in the link. It is
 * written down as due to be deleted first, so that whatever goes wrong from here it goes. Null when the order takes none any more.
 */
async function store(orderId, folder, clean, note = 'note_delivery_photo') {
  const path = `${folder}/${crypto.randomUUID()}.${clean.ending}`;
  const target = await bucket();
  const { data: noted, error: notNoted } = await supabaseAdmin.rpc(note, { p_order_id: orderId, p_path: path });
  if (notNoted) throw unavailable();
  if (!noted) return null;
  const { error: notStored } = await target.upload(path, clean.buffer, { contentType: clean.mimetype, cacheControl: '0', upsert: false });
  if (notStored) {
    logger.error('deliveryProof.not_stored', { orderId });
    await drop(orderId, path);
    throw unavailable();
  }
  return path;
}

/** After a photo was kept: whatever it replaced, also by somebody else in between, goes now; what can't goes with the worker. */
async function dropReplaced(order) {
  const replaced = Object.entries(order.delivery_photos_due || {}).filter(([, since]) => Date.parse(since) === 0).map(([one]) => one);
  for (const one of replaced) await drop(order.id, one); // eslint-disable-line no-await-in-loop -- seldom more than one
}

/**
 * Keeps the photo of this trip; one taken before on the same trip is replaced. `body`: { client_request_id, seen, latitude?, longitude?,
 * accuracy_m?, taken_at?, source: 'camera' | 'upload' }. The same request again (its answer was lost) keeps the photo it already kept. Answers the
 * order as it is then.
 */
async function keep(order, body, buffer) {
  const S = steps();
  if (!S.isBrought(order)) throw fail(409, 'NOT_A_DELIVERY', 'This order is picked up, not delivered.');
  const request = String(body?.client_request_id || '').toLowerCase();
  if (!UUID.test(request)) throw fail(400, 'VALIDATION', 'This photo could not be sent. Take it again.', { field: 'client_request_id' });
  if (isKept(order) && [order.delivery_proof.request, ...(order.delivery_proof.past || [])].includes(request)) return order;
  if (!S.isOut(order) || S.isCalledOff(order)) throw fail(409, 'DELIVERY_MOVED_ON', 'This order isn’t on its way any more. Look at it again.');
  if (Number(body?.seen) !== (order.delivery.rev || 0)) throw fail(409, 'DELIVERY_MOVED_ON', 'Somebody on your team was faster. Look at the order again.');
  const clean = await cleaned(buffer);
  const now = Date.now();
  const source = body.source === 'camera' ? 'camera' : 'upload';
  // From the camera of the app alone: a photo chosen from a computer says nothing about where it was taken.
  const place = source === 'camera' ? placeFrom(body) : null;
  const taken = source === 'camera' && body.taken_at ? Date.parse(String(body.taken_at)) : NaN;
  const secret = place ? sealed().seal(JSON.stringify(place), order.id) : null;
  if (place && !secret) throw unavailable();
  const near = await nearOf(order, place);
  const path = await store(order.id, 'door', clean);
  if (!path) throw fail(409, 'DELIVERY_MOVED_ON', 'This order isn’t on its way any more. Look at it again.');
  const proof = { path, request, at: new Date(now).toISOString(), source, ...(near ? { near } : {}), ...(secret ? { shared: true, place: secret } : {}),
    // Its own time only where it waited for a connection: over two minutes and under a day before it came.
    ...(taken < now - 2 * 60 * 1000 && taken > now - LATE_MS ? { taken_at: new Date(taken).toISOString() } : {}) };
  const { data, error } = await supabaseAdmin.rpc('keep_delivery_proof', { p_order_id: order.id, p_seen: Number(body.seen), p_proof: proof });
  // Not known whether it was kept: nothing is deleted here. If it wasn't, it is still written down as due.
  if (error || !data) throw unavailable();
  if (!data.ok || !data.changed) await drop(order.id, path);
  if (data.error === 'TOO_MANY_PHOTOS') throw fail(409, 'TOO_MANY_PHOTOS', 'That’s many photos of one delivery. Use the last one.');
  if (!data.ok) throw fail(409, 'DELIVERY_MOVED_ON', 'Somebody on your team was faster. Look at the order again.');
  await dropReplaced(data.order);
  return data.order;
}

/** Whether there is a photo of this very trip to say "left at the door" with, and to show. None once the address is gone, whatever the store still has. */
const isKept = (order) => Boolean(order?.delivery_proof?.path) && !order.address_cleared_at && Number(order.delivery_proof.trip) === Number(order.delivery?.trips || 0);

/** What is said of the place, as a word for the apps and as text: at_address, away, not_compared (shared, but too rough, or the address has no known point), not_shared, or none for a photo from a computer. */
function nearWords(proof) {
  if (proof.source !== 'camera') return { near: null, near_text: null };
  if (proof.near?.at) return { near: 'at_address', near_text: 'At the address' };
  if (proof.near?.miles) return { near: 'away', near_text: `About ${proof.near.miles} ${proof.near.miles === 1 ? 'mile' : 'miles'} from the address` };
  return proof.shared ? { near: 'not_compared', near_text: 'Place shared' } : { near: 'not_shared', near_text: 'Place not shared' };
}

/** What both sides may know without asking for the photo. No path, no link, no place. Null without a proof of this trip. */
function outline(order) {
  if (!isKept(order)) return null;
  const { at, taken_at: takenAt = null, source } = order.delivery_proof;
  return { at, taken_at: takenAt, source, ...nearWords(order.delivery_proof) };
}

async function linkOf(path) {
  const { data, error } = await (await bucket()).createSignedUrl(path, SIGNED_SECONDS);
  if (error || !data?.signedUrl) throw fail(503, 'UNAVAILABLE', "The photo can't be shown right now. Please try again.");
  return data.signedUrl;
}

/** The shop's: the photo by a link that ends, when, and whether it was at the address. Never the place. */
async function forShop(order) {
  if (!isKept(order)) throw fail(404, 'NOT_FOUND', 'There is no photo.');
  return { ...outline(order), photo_url: await linkOf(order.delivery_proof.path) };
}

/** The customer's own, once it is delivered: with the place. The route has proven that this is them. */
async function forBuyer(order) {
  if (!isKept(order) || order.status !== 'completed') throw fail(404, 'NOT_FOUND', 'There is no photo.');
  const secret = order.delivery_proof.place;
  const text = secret ? sealed().open(secret, order.id) : null;
  const place = text ? JSON.parse(text) : null;
  return { ...outline(order), photo_url: await linkOf(order.delivery_proof.path), place: place ? { latitude: place.latitude, longitude: place.longitude } : null };
}

/** A photo that is being sent at this moment is written down as due already: the worker leaves it this long. */
const SENDING_MS = 60 * 60 * 1000;

/** For the hourly worker, after the addresses: deletes every photo that is due, and answers how many. One the store can't delete now waits for the next round. */
async function sweep({ size = 200, nowMs = Date.now() } = {}) {
  let gone = 0;
  for (let last = null; ;) {
    let asked = supabaseAdmin.from('BusinessOrder').select('id, delivery_photos_due').not('delivery_photos_due', 'is', null);
    if (last) asked = asked.gt('id', last);
    const { data, error } = await asked.order('id').limit(size); // eslint-disable-line no-await-in-loop -- one page after another
    if (error) throw new Error(error.message);
    for (const { id, delivery_photos_due: due } of data || []) {
      for (const [path, since] of Object.entries(due)) {
        if (Date.parse(since) <= nowMs - SENDING_MS && await drop(id, path)) gone += 1; // eslint-disable-line no-await-in-loop
      }
    }
    if ((data || []).length < size) return gone;
    last = data[data.length - 1].id;
  }
}

module.exports = { keep, isKept, outline, forShop, forBuyer, sweep, cleaned, store, drop, dropReplaced, linkOf };
