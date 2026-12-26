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
const ticket = require('./ticket');
const C = require('./constants');

const DAY_MS = 24 * 60 * 60 * 1000;
const DELIVERY_COLUMNS = 'id, campaign_id, business_user_id, home_id, target_user_id, status, deliver_at, expires_at, '
  + 'opened_at, verified_read_at, clipped_at, redeemed_at, dismissed_at';

async function personalPrefs(userId) {
  const [{ data, error }, { data: blocks, error: blockError }] = await Promise.all([
    supabaseAdmin.from('MailPreferences').select('receive_ads, blocked_senders').eq('user_id', userId).maybeSingle(),
    supabaseAdmin.from('UserBlock').select('blocker_user_id, blocked_user_id')
      .or(`blocker_user_id.eq.${userId},blocked_user_id.eq.${userId}`),
  ]);
  if (error) throw new Error(error.message);
  if (blockError) throw new Error(blockError.message);
  const blocked = new Set((data?.blocked_senders || []).map(String));
  for (const b of blocks || []) {
    if (String(b.blocker_user_id) === String(userId)) blocked.add(String(b.blocked_user_id));
    if (String(b.blocked_user_id) === String(userId)) blocked.add(String(b.blocker_user_id));
  }
  return { receiveAds: data ? data.receive_ads !== false : true, blocked };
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

/** Whether paid reads are open to this reader (the Earn work's gate); false when nothing on the shelf could pay. */
async function earnOpenFor(userId, anyEarn) {
  if (!anyEarn) return false;
  try {
    // eslint-disable-next-line global-require
    return (await require('../campaignMoney/earnGate').earnOpenForUser(userId)) === true;
  } catch (err) {
    logger.warn('mailCampaigns.earn_gate_unreadable', { error: err.message });
    return false;
  }
}

/** What a resident sees of a delivery's state: a 'scheduled' row whose morning has come is delivered. */
function shownStatus(row) {
  return row.status === 'scheduled' ? 'delivered' : row.status;
}

/** Whether a verified read of this piece can still pay this reader: { eligible, reward_cents }. */
function earnHint(row, creative, earnOpen) {
  const eligible = earnOpen && Boolean(row.home_id) && creative.earn?.enabled === true && creative.earn.reward_cents > 0
    && !row.verified_read_at;
  return { eligible, reward_cents: eligible ? creative.earn.reward_cents : 0 };
}

function item(row, creative, homePoint, now, { verification = null, earnOpen = false } = {}) {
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
      // What the verification is ("Verified business · State license on file"); null for an unverified business.
      verification,
      rating: creative.business.rating,
      review_count: creative.business.review_count,
    },
    // Where the business is, as its public page shows it (for Directions), and whether it is open now.
    place: ticket.placeOf(creative),
    hours: ticket.hoursOf(creative, now),
    headline: creative.headline,
    subline: creative.subline,
    hero_image_url: creative.hero_image_url,
    // "25% OFF"; null for a postcard or a note without an offer.
    offer_pill: offer?.pill || null,
    discount_type: offer?.discount_type || null,
    redemption_mode: offer?.redemption_mode || null,
    distance_miles: row.home_id ? ticket.distanceOf(creative, homePoint) : null,
    clipped: Boolean(row.clipped_at),
    // What "Order on Pantopus" opens; null for a piece with no coupon or one for the store only.
    order_target: creative.order_target || null,
    earn: earnHint(row, creative, earnOpen),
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
    const shown = rows.filter((row) => creatives.has(row.campaign_id)).slice(0, C.SHELF_MAX_ITEMS);
    const [verifications, earnOpen] = await Promise.all([
      ticket.verificationsOf(shown.map((row) => creatives.get(row.campaign_id).business), user),
      earnOpenFor(user.id, shown.some((row) => creatives.get(row.campaign_id).earn?.enabled)),
    ]);
    const items = shown.map((row) => {
      const creative = creatives.get(row.campaign_id);
      return item(row, creative, points.get(row.home_id), now, { verification: verifications.get(creative.business.id) || null, earnOpen });
    });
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
    // Counted apart from a piece simply taken off the shelf (never shown for a customer note).
    const { error: stopError } = await supabaseAdmin.from('CampaignDelivery').update({ stopped_business_at: now })
      .eq('id', delivery.id).is('stopped_business_at', null);
    if (stopError) logger.warn('mailCampaigns.stop_not_noted', { deliveryId: delivery.id, error: stopError.message });
    else await homePreferences.markDirty([delivery.campaign_id]);
    if (delivery.home_id) {
      removed = await homePreferences.blockBusiness(delivery.home_id, userId, businessId);
    } else {
      const { error: blockError } = await supabaseAdmin.rpc('block_personal_mail_sender', {
        p_user_id: userId,
        p_sender_id: String(businessId),
      });
      if (blockError) throw new Error(blockError.message);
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

module.exports = { shelfFor, dismiss, readableDelivery, shownStatus, homePoints, OfferError };
