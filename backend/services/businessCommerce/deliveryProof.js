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
const { removePhotoMetadata, PhotoNotCleanedError } = require('../photoMetadata');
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

/** The place a phone sent with a photo, or null: { latitude, longitude, accuracy_m }. Anything odd counts as not shared. */
function placeFrom(body) {
  const [latitude, longitude, accuracy] = [body?.latitude, body?.longitude, body?.accuracy_m].map((v) => (v === undefined || v === null || v === '' ? NaN : Number(v)));
  if (!(Math.abs(latitude) <= 90) || !(Math.abs(longitude) <= 180) || (latitude === 0 && longitude === 0)) return null;
  return { latitude: Math.round(latitude * 1e6) / 1e6, longitude: Math.round(longitude * 1e6) / 1e6, accuracy_m: accuracy >= 0 && accuracy < 100000 ? Math.round(accuracy) : null };
}

/** Whether a photo was taken at the order's address: { at: true }, { miles } off, or null where either isn't known. */
async function nearOf(order, place) {
  if (!place) return null;
  try {
    const { address } = await require('./orderAddress').forBuyer(order.id, { mine: true });
    const door = address ? await require('./addressPoint').ofOwnHome(order.customer_user_id, address) : null;
    if (!door) return null;
    const metres = haversineMeters(door.latitude, door.longitude, place.latitude, place.longitude);
    // What the phone says it may be off by counts for it, but never more than a short block.
    if (metres <= AT_M + Math.min(place.accuracy_m || 0, 100)) return { at: true };
    return { miles: Math.max(0.1, Math.round((metres / MILE_M) * 10) / 10) };
  } catch (err) {
    logger.warn('deliveryProof.near_unknown', { orderId: order.id, code: err.code });
    return null;
  }
}

async function drop(path) {
  const { error } = await (await bucket()).remove([path]);
  if (error) throw new Error('deliveryProof: photo not deleted');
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
  if (isKept(order) && order.delivery_proof.request === request) return order;
  if (!S.isOut(order) || S.isCalledOff(order)) throw fail(409, 'DELIVERY_MOVED_ON', 'This order isn’t on its way any more. Look at it again.');
  if (Number(body?.seen) !== (order.delivery.rev || 0)) throw fail(409, 'DELIVERY_MOVED_ON', 'Somebody on your team was faster. Look at the order again.');
  if (!buffer?.length) throw fail(400, 'VALIDATION', 'Take a photo first.', { field: 'photo' });
  let clean;
  try {
    clean = await removePhotoMetadata(buffer);
  } catch (err) {
    if (err instanceof PhotoNotCleanedError) throw fail(err.status, err.code, err.message);
    throw err;
  }
  const ending = EXTENSIONS[clean.mimetype];
  if (!ending) throw fail(415, 'PHOTO_TYPE', 'Send a JPEG, PNG or HEIC photo.');
  const now = Date.now();
  const source = body.source === 'camera' ? 'camera' : 'upload';
  // From the camera of the app alone: a photo chosen from a computer says nothing about where it was taken.
  const place = source === 'camera' ? placeFrom(body) : null;
  const taken = source === 'camera' && body.taken_at ? Date.parse(String(body.taken_at)) : NaN;
  const secret = place ? sealed().seal(JSON.stringify(place), order.id) : null;
  if (place && !secret) throw unavailable();
  const near = await nearOf(order, place);
  const path = `orders/${order.id}/door-${crypto.randomUUID()}.${ending}`;
  const { error: notStored } = await (await bucket()).upload(path, clean.buffer, { contentType: clean.mimetype, cacheControl: '0', upsert: false });
  if (notStored) {
    logger.error('deliveryProof.not_stored', { orderId: order.id });
    throw unavailable();
  }
  const proof = { path, request, trip: order.delivery.trips || 0, at: new Date(now).toISOString(), source, ...(near ? { near } : {}), ...(secret ? { shared: true, place: secret } : {}),
    // Its own time only where it waited for a connection: over two minutes and under a day before it came.
    ...(taken < now - 2 * 60 * 1000 && taken > now - LATE_MS ? { taken_at: new Date(taken).toISOString() } : {}) };
  // Only over the order as it was read: another step in between, and the photo belongs to nothing.
  const { data, error } = await supabaseAdmin.from('BusinessOrder').update({ delivery_proof: proof }).eq('id', order.id)
    .in('status', S.OPEN).eq('delivery->>state', 'out').eq('delivery->>rev', String(order.delivery.rev || 0))
    .or(order.delivery_proof?.path ? `delivery_proof->>path.eq.${order.delivery_proof.path}` : 'delivery_proof.is.null').select('*').maybeSingle();
  if (!error && !data) {
    // Two copies of one request at once: the other one kept it.
    const now2 = await require('./orders').readOrder(order.id).catch(() => null);
    if (now2 && isKept(now2) && now2.delivery_proof.request === request) { await drop(path).catch(() => null); return now2; }
  }
  if (error || !data) {
    await drop(path).catch(() => logger.warn('deliveryProof.left_over', { orderId: order.id }));
    if (error) throw unavailable();
    throw fail(409, 'DELIVERY_MOVED_ON', 'Somebody on your team was faster. Look at the order again.');
  }
  const before = order.delivery_proof?.path;
  if (before && before !== path) await drop(before).catch(() => logger.warn('deliveryProof.left_over', { orderId: order.id }));
  return data;
}

/** Whether "left at the door" can be said now: a photo of this very trip. */
const isKept = (order) => Boolean(order?.delivery_proof?.path) && Number(order.delivery_proof.trip) === Number(order.delivery?.trips || 0);

/** What is said of the place, as a word for the apps and as text: at_address, away, not_compared (shared, but the address has no known point), not_shared, or none for a photo from a computer. */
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

async function linkOf(order) {
  const { data, error } = await (await bucket()).createSignedUrl(order.delivery_proof.path, SIGNED_SECONDS);
  if (error || !data?.signedUrl) throw fail(503, 'UNAVAILABLE', "The photo can't be shown right now. Please try again.");
  return data.signedUrl;
}

/** The shop's: the photo by a link that ends, when, and whether it was at the address. Never the place. */
async function forShop(order) {
  if (!isKept(order)) throw fail(404, 'NOT_FOUND', 'There is no photo.');
  return { ...outline(order), photo_url: await linkOf(order) };
}

/** The customer's own, once it is delivered: with the place. The route has proven that this is them. */
async function forBuyer(order) {
  if (!isKept(order) || order.status !== 'completed') throw fail(404, 'NOT_FOUND', 'There is no photo.');
  const secret = order.delivery_proof.place;
  const text = secret ? sealed().open(secret, order.id) : null;
  const place = text ? JSON.parse(text) : null;
  return { ...outline(order), photo_url: await linkOf(order), place: place ? { latitude: place.latitude, longitude: place.longitude } : null };
}

/** For the hourly worker, after the addresses: deletes the photos whose address is gone, then forgets where they were. Answers how many. */
async function sweep({ limit = 200 } = {}) {
  const { data, error } = await supabaseAdmin.from('BusinessOrder').select('id, delivery_proof').not('address_cleared_at', 'is', null)
    .not('delivery_proof->>path', 'is', null).order('address_cleared_at').limit(limit);
  if (error) throw new Error(error.message);
  let gone = 0;
  for (const { id, delivery_proof: { path, ...rest } } of data || []) {
    try {
      await drop(path); // eslint-disable-line no-await-in-loop -- one after another
      const { error: kept } = await supabaseAdmin.from('BusinessOrder').update({ delivery_proof: rest }).eq('id', id).eq('delivery_proof->>path', path); // eslint-disable-line no-await-in-loop
      if (kept) throw new Error(kept.message);
      gone += 1;
    } catch (err) {
      logger.warn('deliveryProof.not_swept', { orderId: id });
    }
  }
  return gone;
}

module.exports = { keep, isKept, outline, forShop, forBuyer, sweep };
