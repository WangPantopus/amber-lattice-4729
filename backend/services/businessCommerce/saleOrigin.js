'use strict';

/**
 * Whether Pantopus really showed a shop to the person who then bought from it. What the app says of it (`way_in`) comes from a link, and a link
 * anybody can write or pass on: by itself it is worth nothing. The fee asks here (`proven`, from pricing.js and giftCards.js), and each sale's
 * evidence is noted beside it.
 *
 *  - The mark: every answer that shows a shop hands one out with it: both searches, the business map, a business's Moment, its reply
 *    in Pulse. It is signed, names the shop, the place, the channel, the signed-in person and the moment, and is good for a week. A
 *    thing found names the place it was found at; a shop shown by its name all its places. It is kept with the bag on their device:
 *    never in an address, a payment, a log or a table.
 *  - A mail coupon: the server itself found it, for this person and this shop, and takes it off the sale.
 *  - Anything else, or anything unsure, is no evidence: the sale is on the business's own terms.
 *  - The note: one AnalyticsEvent for a sale, by an id made from the sale, so the same request again changes nothing. It says
 *    the channel, what the app said, the kind of sale and how the evidence stood; nobody can be told from it.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const guestCheckout = require('../guestCheckout');
const { readByIds } = require('../businessMoney/shared');

const EVENT = 'sale_source_observed_v1';
const PURPOSE = 'pantopus:sale-origin:v1:';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const MARK = /^[A-Za-z0-9_-]{20,1500}\.[A-Za-z0-9_-]{43}$/;
/** The channels a mark is handed out for: each where Pantopus itself shows a shop to somebody signed in. */
const CHANNELS = new Set(['search', 'global_search', 'elsewhere', 'business_map', 'business_moment', 'pulse_reply']);
const MOST_PLACES = 20;
const MOST_MARKS = 5;

const same = (one, other) => String(one || '').toLowerCase() === String(other || '').toLowerCase();
const mac = (key, text) => crypto.createHmac('sha256', key).update(`${PURPOSE}${text}`).digest('base64url');
/** The person in a mark: enough to tell them from another, and not their id. */
const personIn = (key, userId) => mac(key, `person:${String(userId).toLowerCase()}`).slice(0, 22);

/**
 * A mark for one shop at the place it was shown for (`locationId`; a list for a shop shown by its name: all its places), for one signed-in person. Null
 * where one of them isn't known, or there is no key: a search answers all the same.
 */
function markFor({ businessId, channel, userId, locationId = null, now = Date.now() }) {
  const places = [locationId].flat().filter(Boolean).slice(0, MOST_PLACES).map((id) => String(id).toLowerCase());
  if (!businessId || !userId || !places.length || !CHANNELS.has(channel)) return null;
  let key;
  try {
    [key] = guestCheckout.keys();
  } catch (err) {
    logger.warn('saleOrigin.no_mark', { error: err.message });
    return null;
  }
  const body = Buffer.from(JSON.stringify({ b: String(businessId).toLowerCase(), c: channel, u: personIn(key, userId), t: now,
    l: places.length > 1 ? places : places[0] })).toString('base64url');
  return `${body}.${mac(key, body)}`;
}

/** Items as a search answers them, each shop with its mark for this person. The answer is then theirs alone: never in a shared cache. */
function marked(items, { channel, userId }) {
  return items.map((item) => ({ ...item, business: { ...item.business,
    origin_mark: markFor({ businessId: item.business.id, channel, userId, locationId: item.business.place_id }) } }));
}

/** The shop's places, the main one first, kept for a minute: a search asks for the same few again and again. */
const places = new Map();
async function placesOf(businessIds) {
  const now = Date.now();
  const unread = businessIds.filter((id) => !(places.get(id)?.until > now));
  if (unread.length) {
    const rows = await readByIds(unread, (ids) => supabaseAdmin.from('BusinessLocation').select('id, business_user_id').in('business_user_id', ids).eq('is_active', true)
      .order('is_primary', { ascending: false }).order('id').limit(1000), 50);
    if (places.size > 5000) places.clear();
    for (const id of unread) places.set(id, { until: now + 60 * 1000, ids: rows.filter((row) => row.business_user_id === id).map((row) => row.id) });
  }
  return new Map(businessIds.map((id) => [id, places.get(id)?.ids || []]));
}

/**
 * The marks of shops that were shown by their name: business id → one mark for each of `channels`. Only of shops that take orders (`selling`, when the
 * caller reads that already): nobody can order from another. A mark is an extra: what can't be read has none, and the answer goes out without it.
 */
async function marksOf(businessIds, { channels, userId, selling = null }) {
  try {
    const ids = [...new Set(businessIds.map(String))];
    if (!userId || !ids.length) return new Map();
    const sells = await (selling || require('../storefrontItems').takingOrders(ids));
    const shops = sells ? ids.filter((id) => sells.has(id)) : [];
    const at = shops.length ? await placesOf(shops) : new Map();
    return new Map(shops.map((id) => [id, channels.map((channel) => markFor({ businessId: id, channel, userId, locationId: at.get(id) })).filter(Boolean)])
      .filter(([, marks]) => marks.length));
  } catch (err) {
    logger.warn('saleOrigin.no_marks', { error: err.message });
    return new Map();
  }
}

/** What the marks an app sends are worth for this sale, one a place at most: { outcome, channel }, the best of them. `shown` is the only one that is evidence. */
function readMark(marks, sale) {
  const read = [marks].flat().slice(0, MOST_MARKS).map((mark) => readOne(mark, sale));
  return read.find((one) => one.outcome === 'shown') || read[0] || { outcome: 'missing' };
}

function readOne(mark, { businessId, userId, locationId = null, now = Date.now() }) {
  if (!mark) return { outcome: 'missing' };
  if (typeof mark !== 'string' || !MARK.test(mark)) return { outcome: 'invalid' };
  const [body, signature] = mark.split('.');
  const key = guestCheckout.keys().find((one) => crypto.timingSafeEqual(Buffer.from(mac(one, body)), Buffer.from(signature)));
  if (!key) return { outcome: 'invalid' };
  const said = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  const channel = CHANNELS.has(said.c) ? said.c : null;
  if (!channel || !Number.isFinite(said.t) || said.t > now + 60 * 1000) return { outcome: 'invalid' };
  if (!same(said.b, businessId)) return { outcome: 'other_shop', channel };
  if (now - said.t > WEEK_MS) return { outcome: 'expired', channel };
  // A guest buys with no account: whose mark it was can't be known.
  if (!userId) return { outcome: 'unbound', channel };
  if (said.u !== personIn(key, userId)) return { outcome: 'other_person', channel };
  // A mark that names no place is worth nothing, and one says nothing about a sale at a place it doesn't name, or about one whose place isn't known (a
  // gift card has none).
  if (!said.l || !locationId) return { outcome: 'place_unknown', channel };
  if (![said.l].flat().some((place) => same(place, locationId))) return { outcome: 'other_place', channel };
  return { outcome: 'shown', channel };
}

/** Whether this very person was shown this very shop, at this place, as the other one that has something. Anything unsure is no. */
function shownElsewhere(mark, sale) {
  try {
    const { outcome, channel } = readMark(mark, sale);
    return outcome === 'shown' && channel === 'elsewhere';
  } catch {
    return false;
  }
}

/**
 * How the evidence stands for a sale: { channel, outcome }. A mail coupon that the server takes off the sale proves mail, whatever the link said; else it
 * is the way the app says (`wayIn`), when that way says that Pantopus showed them the shop (`claimed`).
 */
function evidenceFor({ wayIn, claimed, mark, coupon, ...sale }) {
  if (coupon?.applied && coupon.redemption?.id && (coupon.deliveryId || coupon.redemption.delivery_id)) return { channel: 'mail_coupon', outcome: 'mail_redeemed' };
  if (!claimed) return { channel: wayIn, outcome: 'direct' };
  if (wayIn === 'mail_coupon') return { channel: wayIn, outcome: 'missing' };
  // Shown in search is no evidence for a sale that says the map: neither takes the other's place.
  const read = readMark(mark, sale);
  // The other shop beside something sold out is the item search's own answer.
  const fits = read.channel === wayIn || (read.channel === 'elsewhere' && wayIn === 'search');
  return { channel: wayIn, outcome: read.outcome === 'shown' && !fits ? 'other_channel' : read.outcome };
}

/**
 * Whether the server itself knows that Pantopus brought this buyer: a mail coupon it takes off the sale, or its own mark for this shop, this place,
 * this person and the way the app says. The same evidence as is noted. Never throws: what can't be read is no evidence. Whom the shop knows already,
 * feeBasisFor decides.
 */
function proven(sale) {
  try {
    return ['shown', 'mail_redeemed'].includes(evidenceFor(sale).outcome);
  } catch {
    return false;
  }
}

/** The same sale has the same id, whoever asks again. */
function eventId(kind, saleId) {
  const hex = crypto.createHash('sha256').update(`${EVENT}|${kind}|${String(saleId).toLowerCase()}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Notes how the evidence stood when a sale was placed: called by the request that made it, never by a repeat, whose evidence
 * may be another. A note that was lost stays lost. Nobody waits for it and it never throws: a sale is never held up, changed
 * or refused for a note.
 * @param {{ kind: 'order'|'gift_card', saleId: string, businessId: string, at?: string|null }} sale
 */
async function observe({ kind, saleId, at = null, ...sale }) {
  try {
    const { channel, outcome } = evidenceFor(sale);
    const { error } = await supabaseAdmin.from('AnalyticsEvent').upsert({
      id: eventId(kind, saleId), event: EVENT, user_id: sale.businessId, ...(at ? { created_at: at } : {}),
      // `channel`: what the evidence is of. `way_in`: what the app said.
      properties: { channel, way_in: sale.wayIn, type: kind, outcome, version: 2 },
    }, { onConflict: 'id', ignoreDuplicates: true });
    if (error) throw new Error(error.message);
  } catch (err) {
    logger.warn('saleOrigin.not_noted', { kind, error: err.message });
  }
}

module.exports = { EVENT, WEEK_MS, markFor, marked, marksOf, readMark, shownElsewhere, evidenceFor, proven, eventId, observe };
