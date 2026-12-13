'use strict';

/**
 * The "Local Offers" shelf in the Home drawer (Wave E, E-PR2), and taking a piece off it.
 *
 * The shelf is the morning's business mail for the Homes a person may read mail for (and any free notes addressed to
 * them by a business they deal with). It is separate from the mail list: it is never a Mail row, never on the
 * Counter, never counted in the Mail badge, and never in the Personal drawer.
 *
 * There is no shelf at all (the key is left out of the response) when:
 *   - `business_mail_campaigns` is off for the person, or
 *   - the person turned ads off for themselves (MailPreferences.receive_ads), or
 *   - every Home being shown turned local offers off and no note is waiting.
 *
 * A row is shown once its deliver_at has come and until it expires, is dismissed or is suppressed.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');
const { isFeatureEnabled } = require('../featureFlagService');
const { getAccessibleHomeIds } = require('../../utils/homeMailAccess');
const creativeCache = require('./creativeCache');
const homePreferences = require('./homePreferences');
const C = require('./constants');

const DAY_MS = 24 * 60 * 60 * 1000;
const DELIVERY_COLUMNS = 'id, campaign_id, business_user_id, home_id, target_user_id, status, deliver_at, expires_at, '
  + 'opened_at, verified_read_at, clipped_at, redeemed_at, dismissed_at';

async function personalPrefs(userId) {
  const { data, error } = await supabaseAdmin.from('MailPreferences')
    .select('receive_ads, blocked_senders').eq('user_id', userId).maybeSingle();
  if (error) throw new Error(error.message);
  return { receiveAds: data ? data.receive_ads !== false : true, blocked: new Set((data?.blocked_senders || []).map(String)) };
}

async function homePoints(homeIds) {
  const out = new Map();
  if (homeIds.length === 0) return out;
  const { data, error } = await supabaseAdmin.from('Home').select('id, location, map_center_lat, map_center_lng').in('id', homeIds);
  if (error) return out; // the distance is a nicety; the shelf still shows
  for (const home of data || []) {
    const point = parsePostGISPoint(home.location);
    const lat = Number.isFinite(point?.latitude) ? point.latitude : Number(home.map_center_lat);
    const lng = Number.isFinite(point?.longitude) ? point.longitude : Number(home.map_center_lng);
    if (Number.isFinite(lat) && Number.isFinite(lng)) out.set(home.id, { lat, lng });
  }
  return out;
}

function miles(a, b) {
  if (!a || !b) return null;
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(3958.8 * 2 * Math.asin(Math.sqrt(h)) * 10) / 10;
}

/** What a resident sees of a delivery's state: a 'scheduled' row whose morning has come is delivered. */
function shownStatus(row) {
  return row.status === 'scheduled' ? 'delivered' : row.status;
}

function item(row, creative, homePoint, now) {
  const offer = creative.offer;
  return {
    delivery_id: row.id,
    campaign_id: row.campaign_id,
    // 'offer' for a neighborhood mailer to the Home; 'customer_note' for a free note addressed to this person.
    kind: row.home_id ? 'offer' : 'customer_note',
    home_id: row.home_id || null,
    format: creative.format,
    status: shownStatus(row),
    unread: !row.opened_at,
    delivered_at: row.deliver_at,
    expires_at: row.expires_at,
    days_left: Math.max(0, Math.ceil((new Date(row.expires_at).getTime() - now.getTime()) / DAY_MS)),
    business: {
      id: creative.business.id,
      name: creative.business.name,
      username: creative.business.username,
      logo_url: creative.business.logo_url,
      initials: creative.business.initials,
      verified: creative.business.verified,
    },
    headline: creative.headline,
    subline: creative.subline,
    hero_image_url: creative.hero_image_url,
    // "25% OFF"; null for a postcard or a note without an offer.
    offer_pill: offer?.pill || null,
    discount_type: offer?.discount_type || null,
    redemption_mode: offer?.redemption_mode || null,
    distance_miles: row.home_id ? miles(homePoint, creative.location) : null,
    clipped: Boolean(row.clipped_at),
  };
}

/**
 * The shelf for these Homes (the ones the drawer is showing, already checked as readable by this person), or null
 * when there is none to show. Never throws: a shelf that can't be read is left out, and the mail list still loads.
 */
async function shelfFor(user, homeIds, { now = new Date() } = {}) {
  try {
    if (!user?.id || !await isFeatureEnabled(C.FLAG, user)) return null;
    const [personal, prefs] = await Promise.all([personalPrefs(user.id), homePreferences.forHomes(homeIds || [])]);
    if (!personal.receiveAds) return null;
    const openHomes = (homeIds || []).filter((id) => prefs.get(id)?.allow_local_offers !== false);

    const nowIso = now.toISOString();
    const scope = [`target_user_id.eq.${user.id}`];
    if (openHomes.length > 0) scope.push(`home_id.in.(${openHomes.join(',')})`);
    const { data, error } = await supabaseAdmin.from('CampaignDelivery').select(DELIVERY_COLUMNS)
      .or(scope.join(','))
      .lte('deliver_at', nowIso).gt('expires_at', nowIso)
      .in('status', C.SHELF_STATUSES).is('dismissed_at', null)
      .order('deliver_at', { ascending: false }).order('id', { ascending: false })
      .limit(C.SHELF_MAX_ITEMS * 2);
    if (error) throw new Error(error.message);

    const rows = (data || []).filter((row) => !personal.blocked.has(String(row.business_user_id))
      && !(row.home_id && (prefs.get(row.home_id)?.blocked_business_ids || []).includes(row.business_user_id)));
    // Every Home shown has offers off and nothing is addressed to the person: no shelf.
    if (openHomes.length === 0 && rows.length === 0) return null;

    const [creatives, points] = await Promise.all([
      creativeCache.getCreatives(rows.map((row) => row.campaign_id)),
      homePoints([...new Set(rows.map((row) => row.home_id).filter(Boolean))]),
    ]);
    const items = rows.filter((row) => creatives.has(row.campaign_id)).slice(0, C.SHELF_MAX_ITEMS)
      .map((row) => item(row, creatives.get(row.campaign_id), points.get(row.home_id), now));
    return {
      count: items.length,
      unread_count: items.filter((it) => it.unread).length,
      items,
      // The Homes whose offers are shown, with the week's limit each household chose (the sheet's "5 / week").
      homes: openHomes.map((id) => ({ home_id: id, max_offers_per_week: prefs.get(id).max_offers_per_week })),
    };
  } catch (err) {
    logger.warn('mailCampaigns.shelf_unavailable', { error: err.message });
    return null;
  }
}

class OfferError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

/** A delivery this person may act on: one for a Home whose mail they read, or one addressed to them. Else null. */
async function readableDelivery(deliveryId, userId) {
  const { data, error } = await supabaseAdmin.from('CampaignDelivery').select(DELIVERY_COLUMNS).eq('id', deliveryId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  if (data.target_user_id) return data.target_user_id === userId ? data : null;
  const homeIds = await getAccessibleHomeIds(userId);
  return homeIds.includes(data.home_id) ? data : null;
}

/**
 * Take a piece off the shelf. With `stopBusiness`, also stop the business: for the whole household when the piece
 * came to a Home, for the person alone when it was a note addressed to them. The business's other unopened pieces
 * leave at once.
 */
async function dismiss(deliveryId, userId, { stopBusiness = false } = {}) {
  const delivery = await readableDelivery(deliveryId, userId);
  if (!delivery || delivery.status === 'suppressed') {
    throw new OfferError(404, 'OFFER_NOT_FOUND', "This offer isn't in your mailbox.");
  }
  const now = new Date().toISOString();
  if (!delivery.dismissed_at) {
    // A clipped or redeemed coupon keeps its state (it lives on in the Vault); it only leaves the shelf.
    const keepsState = ['clipped', 'redeemed'].includes(delivery.status);
    const { error } = await supabaseAdmin.from('CampaignDelivery')
      .update(keepsState ? { dismissed_at: now } : { dismissed_at: now, status: 'dismissed' })
      .eq('id', delivery.id).is('dismissed_at', null);
    if (error) throw new Error(error.message);
    await homePreferences.markDirty([delivery.campaign_id]);
  }
  let stopped = null;
  if (stopBusiness) {
    const businessId = delivery.business_user_id;
    let removed = 0;
    if (delivery.home_id) {
      removed = await homePreferences.blockBusiness(delivery.home_id, userId, businessId);
    } else {
      const { data: prefs, error: readError } = await supabaseAdmin.from('MailPreferences')
        .select('blocked_senders').eq('user_id', userId).maybeSingle();
      if (readError) throw new Error(readError.message);
      const blocked = new Set((prefs?.blocked_senders || []).map(String));
      if (!blocked.has(String(businessId))) {
        const { error } = await supabaseAdmin.from('MailPreferences')
          .upsert({ user_id: userId, blocked_senders: [...blocked, businessId], updated_at: now }, { onConflict: 'user_id' });
        if (error) throw new Error(error.message);
      }
      const { data: gone, error } = await supabaseAdmin.from('CampaignDelivery')
        .update({ status: 'suppressed', dismissed_at: now })
        .eq('target_user_id', userId).eq('business_user_id', businessId)
        .in('status', C.UNOPENED_STATUSES).is('opened_at', null).is('dismissed_at', null).select('id');
      if (error) throw new Error(error.message);
      removed = (gone || []).length;
    }
    stopped = { business_id: businessId, scope: delivery.home_id ? 'household' : 'personal', removed_unopened: removed };
  }
  return { dismissed: true, delivery_id: delivery.id, stopped_business: stopped };
}

module.exports = { shelfFor, dismiss, readableDelivery, shownStatus, OfferError };
