'use strict';

/**
 * A business's mail campaign drafts (Wave E, E-PR2).
 *
 * A campaign is one AdCampaign row. Its creative is stored once, in creative_payload, and never copied per home.
 * A coupon campaign also has one EarnOffer row (offer_id): the coupon the redemption engine works on. That row
 * stays 'draft' so the old Earn lists, which read 'active' offers, never show it.
 *
 * A draft can be changed freely. Once it is funded (or, for a free note, sent) the creative is locked: every change
 * answers 409 CAMPAIGN_LOCKED.
 *
 * Funding, pausing, ending and metrics live elsewhere (the money work). This file writes only drafts.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { validTimezone, timezoneFromCoordinates } = require('../../utils/timezone');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');
const { MORNING_HOUR, FALLBACK_TIME_ZONE, nextRound } = require('../mailDelivery');
const reach = require('./reach');
const orderTargets = require('./orderTargets');
const { K_ANON_MIN } = require('../place/densityReader');
const C = require('./constants');
const { smallerDiscount } = require('../campaignMoney/resultsPage');

class CampaignError extends Error {
  constructor(statusCode, code, message, field = null) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.field = field;
  }
}
const invalid = (message, field) => new CampaignError(400, 'CAMPAIGN_INVALID', message, field);

/**
 * The centre of a ring: the location's point on a grid of about a quarter mile, so moving a location's pin a little
 * never moves the ring, and a count never follows the pin from one home to the next.
 */
const onGrid = (degrees) => Number((Math.round(degrees / C.CENTER_GRID_DEGREES) * C.CENTER_GRID_DEGREES).toFixed(6));
const ringCenter = (location) => ({ lat: onGrid(location.lat), lng: onGrid(location.lng) });

const CAMPAIGN_COLUMNS = 'id, business_user_id, name, status, format, audience_mode, audience_segment, '
  + 'business_location_id, offer_id, target_zipcodes, target_radius_meters, starts_at, ends_at, budget_total_cents, '
  + 'price_per_read_cents, creative_payload, creative_version, k_anon_reach_estimate, delivered_count, '
  + 'dispatch_completed_at, funded_at, created_at, updated_at';

// ---- the business's location and its time zone ----

async function loadLocation(businessUserId, locationId) {
  let query = supabaseAdmin.from('BusinessLocation')
    .select('id, business_user_id, label, city, state, zipcode, location, timezone, is_active, is_primary')
    .eq('business_user_id', businessUserId).eq('is_active', true);
  query = locationId ? query.eq('id', locationId) : query.order('is_primary', { ascending: false }).order('sort_order').limit(1);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const row = (data || [])[0] || null;
  if (!row) return null;
  const point = parsePostGISPoint(row.location);
  const lat = Number.isFinite(point?.latitude) ? point.latitude : null;
  const lng = Number.isFinite(point?.longitude) ? point.longitude : null;
  const timeZone = validTimezone(row.timezone)
    || (lat !== null ? timezoneFromCoordinates(lat, lng, FALLBACK_TIME_ZONE) : FALLBACK_TIME_ZONE);
  return { id: row.id, label: row.label, city: row.city, state: row.state, lat, lng, timeZone };
}

// ---- the creative ----

function offerPill(offer) {
  if (!offer) return null;
  if (offer.discount_type === 'percentage') return `${offer.discount_value}% OFF`;
  if (offer.discount_type === 'fixed') {
    const amount = offer.discount_value / 100;
    return `$${Number.isInteger(amount) ? amount : amount.toFixed(2)} OFF`;
  }
  if (offer.discount_type === 'free_item') return `FREE ${String(offer.item_label || 'ITEM').toUpperCase()}`;
  return 'BOGO';
}

function finePrint(creative, offer, endsAt, timeZone) {
  if (creative.fine_print) return creative.fine_print;
  const lines = [];
  if (offer) lines.push('One per household.');
  lines.push(`Valid through ${DateTime.fromJSDate(endsAt, { zone: timeZone }).toFormat('LLLL d, yyyy')}.`);
  if (offer?.min_purchase_cents > 0) lines.push(`Minimum purchase $${(offer.min_purchase_cents / 100).toFixed(2)}.`);
  if (offer) lines.push('Cannot be combined with other offers.');
  lines.push('From a business Pantopus has verified.');
  return lines.join(' ');
}

function checkOffer(offer) {
  if (!offer) throw invalid('A coupon needs its offer.', 'offer');
  const value = offer.discount_value;
  if (offer.discount_type === 'percentage' && !(Number.isInteger(value) && value >= 1 && value <= 100)) {
    throw invalid('A percentage is a whole number from 1 to 100.', 'offer.discount_value');
  }
  if (offer.discount_type === 'fixed' && !(Number.isInteger(value) && value >= 50)) {
    throw invalid('An amount off is in cents, 50 or more.', 'offer.discount_value');
  }
  if (C.IN_STORE_TYPES.includes(offer.discount_type) && !offer.item_label) {
    throw invalid('Say which item the offer is for.', 'offer.item_label');
  }
  if (C.IN_STORE_TYPES.includes(offer.discount_type) && offer.redemption_mode === 'online') {
    throw invalid('A free item or a two-for-one is used in store: a bill on Pantopus has no item to take off.', 'offer.redemption_mode');
  }
}

/** Where the coupon is used. A free item or a two-for-one only in store, whatever an older app sent. */
const modeOf = (offer) => (C.IN_STORE_TYPES.includes(offer.discount_type) ? 'instore' : offer.redemption_mode || 'both');

/**
 * A campaign's photo is one this business uploaded for its campaigns (POST /api/upload/mail-campaign-media/:id): a
 * picture kept anywhere else can't be looked at by the content gate when the campaign is funded.
 */
function checkHeroPhoto(businessUserId, url) {
  if (!url) return null;
  let path = '';
  try { path = decodeURIComponent(new URL(url).pathname); } catch (_) { /* refused below */ }
  // eslint-disable-next-line global-require
  if (!require('../s3Service').isPublicStorageUrl(url) || !path.includes(`/${C.CAMPAIGN_MEDIA_FOLDER}/${businessUserId}/${C.CAMPAIGN_MEDIA_PREFIX}`)) {
    throw invalid('Upload the photo again: a campaign uses a photo uploaded for it.', 'creative.hero_image_url');
  }
  return url;
}

/** The chosen "Order on Pantopus" target as it is stored ({ type, id }), checked against what the business has. */
async function checkOrderTarget(businessUserId, offer) {
  const chosen = offer.order_target;
  if (modeOf(offer) === 'instore') return null;
  if (!chosen || chosen.type === 'business_page') return chosen ? { type: 'business_page', id: null } : null;
  const found = await orderTargets.resolve({ id: businessUserId }, chosen);
  if (!found) {
    throw invalid("Choose what the coupon opens from this business's list: that one can't take a coupon online.", 'offer.order_target');
  }
  return { type: found.type, id: found.id };
}

/** The item this mail is there to sell: one a customer can order from the storefront. */
async function checkSellItem(businessUserId, input) {
  if (!input.sell_item_id || input.format === 'customer_note') return null;
  const found = await orderTargets.resolve({ id: businessUserId }, { type: 'catalog_item', id: input.sell_item_id });
  if (!found?.storefront) throw invalid("Choose an item from this business's storefront that can be ordered now.", 'sell_item_id');
  return found.id;
}

// ---- dates ----

function deliveryMorning(deliverOn, timeZone, now) {
  if (!deliverOn) return nextRound(timeZone, now);
  const morning = DateTime.fromISO(deliverOn, { zone: timeZone }).set({ hour: MORNING_HOUR, minute: 0, second: 0, millisecond: 0 });
  if (!morning.isValid) throw invalid('Choose a delivery date.', 'deliver_on');
  if (morning.toJSDate() <= now) throw invalid('Choose a delivery morning that has not passed.', 'deliver_on');
  if (morning.toJSDate() > new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000)) {
    throw invalid('Choose a delivery morning within 60 days.', 'deliver_on');
  }
  return morning.toJSDate();
}

function expiry(input, startsAt, timeZone) {
  const start = DateTime.fromJSDate(startsAt, { zone: timeZone });
  if (input.expires_on) {
    const end = DateTime.fromISO(input.expires_on, { zone: timeZone }).endOf('day');
    if (!end.isValid || end <= start) throw invalid('The offer must end after it is delivered.', 'expires_on');
    if (end > start.plus({ days: 90 })) throw invalid('The offer can run for up to 90 days.', 'expires_on');
    return end.toJSDate();
  }
  return start.plus({ days: input.expires_in_days || 14 }).endOf('day').toJSDate();
}

// ---- a draft's row from what the composer sent ----

/**
 * Check a whole draft and build the AdCampaign fields and the offer for it. `input` is the validated request body
 * (for a PATCH, the saved draft with the changes laid over it).
 */
async function buildDraft(businessUserId, actorUserId, input, now = new Date()) {
  const isNote = input.format === 'customer_note';
  if (isNote !== (input.audience_mode === 'own_customers')) {
    throw invalid('A customer note goes to your own customers, and only a customer note does.', 'audience_mode');
  }
  const location = await loadLocation(businessUserId, input.business_location_id || null);
  if (input.business_location_id && !location) throw invalid("That location isn't one of this business's.", 'business_location_id');

  const fields = {
    business_user_id: businessUserId,
    created_by_user_id: actorUserId,
    format: input.format,
    audience_mode: input.audience_mode,
    audience_segment: isNote ? 'all' : (input.audience_segment || 'all'),
    business_location_id: location?.id || null,
    target_zipcodes: [],
    target_location: null,
    target_radius_meters: null,
    price_per_read_cents: isNote ? 0 : C.PRICE_PER_READ_CENTS,
    budget_total_cents: 0,
  };
  let target = null;
  if (input.audience_mode === 'radius') {
    if (!location || location.lat === null) {
      throw invalid('A neighborhood campaign needs a published location with an address.', 'business_location_id');
    }
    if (!C.RADIUS_MILES.includes(input.radius_miles)) throw invalid('Choose a ring of 0.5, 1, 2, 3 or 5 miles.', 'radius_miles');
    const center = ringCenter(location);
    fields.target_location = `SRID=4326;POINT(${center.lng} ${center.lat})`;
    fields.target_radius_meters = Math.round(input.radius_miles * C.METERS_PER_MILE);
    target = { audience_mode: 'radius', ...center, radius_meters: fields.target_radius_meters };
  } else if (input.audience_mode === 'zipcodes') {
    if (!location) throw invalid('A neighborhood campaign needs a published location.', 'business_location_id');
    const zips = [...new Set(input.zipcodes || [])];
    if (zips.length < 1 || zips.length > C.MAX_ZIPCODES) throw invalid(`Choose 1 to ${C.MAX_ZIPCODES} ZIP codes.`, 'zipcodes');
    fields.target_zipcodes = zips;
    target = { audience_mode: 'zipcodes', zipcodes: zips };
  }
  if (!isNote) {
    const budget = input.budget_total_cents;
    // What this very area needs at least is asked again when it is paid for (campaignMoney/funding).
    if (budget != null && budget !== 0 && (budget < C.BUDGET_FLOOR_CENTS || budget > C.BUDGET_MAX_CENTS)) {
      throw invalid('A budget is from $5 to $5,000.', 'budget_total_cents');
    }
    fields.budget_total_cents = budget || 0;
  }

  const timeZone = location?.timeZone || FALLBACK_TIME_ZONE;
  const startsAt = deliveryMorning(input.deliver_on || null, timeZone, now);
  const endsAt = expiry(input, startsAt, timeZone);
  fields.starts_at = startsAt.toISOString();
  fields.ends_at = endsAt.toISOString();

  const creativeIn = input.creative || {};
  if (!creativeIn.headline) throw invalid('Write a headline.', 'creative.headline');
  // A notice template's blanks (forecast.js): "We’re closed [day]" never goes out like that.
  const blank = ['headline', 'subline', 'body'].find((part) => /\[[^\]]+\]/.test(creativeIn[part] || ''));
  if (blank && input.format !== 'coupon') throw invalid('Fill in the words in [brackets] first.', `creative.${blank}`);
  let offer = null;
  if (input.format === 'coupon') {
    checkOffer(input.offer);
    offer = {
      discount_type: input.offer.discount_type,
      // A percentage (1 to 100), or cents for an amount off; null for a free item or a two-for-one.
      discount_value: ['percentage', 'fixed'].includes(input.offer.discount_type) ? input.offer.discount_value : null,
      item_label: input.offer.item_label || null,
      min_purchase_cents: input.offer.min_purchase_cents || 0,
      max_discount_cents: input.offer.max_discount_cents ?? null,
      redemption_mode: modeOf(input.offer),
      code_prefix: input.offer.code_prefix || null,
      order_target: await checkOrderTarget(businessUserId, input.offer),
    };
    offer.pill = offerPill(offer);
  }
  const sellItemId = await checkSellItem(businessUserId, input);
  fields.creative_payload = {
    v: 1,
    headline: creativeIn.headline,
    subline: creativeIn.subline || null,
    body: creativeIn.body || null,
    hero_image_url: checkHeroPhoto(businessUserId, creativeIn.hero_image_url || null),
    cta: creativeIn.cta || null,
    fine_print: finePrint(creativeIn, offer, endsAt, timeZone),
    fine_print_custom: Boolean(creativeIn.fine_print),
    offer,
    // What the business wants from it; it only chooses what the composer offers first.
    goal: input.goal || null,
    sell_item_id: sellItemId,
    pause_when_sold_out: Boolean(sellItemId) && input.pause_when_sold_out === true,
    item_headline: (sellItemId && input.item_headline) || null,
    // What the composer chose, kept so a later change starts from the same answers.
    deliver_on: input.deliver_on || null,
    expires_in_days: input.expires_on ? null : (input.expires_in_days || 14),
    expires_on: input.expires_on || null,
    radius_miles: input.audience_mode === 'radius' ? input.radius_miles : null,
    time_zone: timeZone,
  };
  fields.name = input.name || creativeIn.headline;
  if (target) {
    target.audience_segment = fields.audience_segment;
    target.business_user_id = businessUserId;
  }
  return { fields, offer, target, location };
}

/** The EarnOffer fields for a coupon campaign's offer. */
function offerRow(business, offer, creative, endsAt) {
  const name = business.name || 'Business';
  return {
    advertiser_id: business.id,
    merchant_id: business.id,
    merchant_on_pantopus: true,
    business_name: name,
    business_init: name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || null,
    offer_title: offer.pill,
    offer_subtitle: creative.subline || creative.headline,
    offer_code: offer.code_prefix,
    // No read reward is promised here: Earn is its own switch and its own work.
    payout_amount: 0,
    discount_type: offer.discount_type,
    // EarnOffer.discount_value is dollars or a percentage; the cents are in the campaign's creative_payload.offer.
    discount_value: offer.discount_type === 'fixed' ? offer.discount_value / 100 : offer.discount_value,
    expires_at: endsAt,
    status: 'draft',
    updated_at: new Date().toISOString(),
  };
}

// ---- what the business reads ----

/** Whether it is out: it is got ready up to half a day before the morning it arrives. */
const hasArrived = (row) => Boolean(row.dispatch_completed_at) && Date.parse(row.starts_at) <= Date.now();

/**
 * How many it was delivered to, as the business may see it: 0 until it arrives, withheld under the floor. A customer
 * note says how many it was sent to, before their own opt-outs: beside its reach, the exact number would count those.
 */
function deliveredShown(row) {
  if (!hasArrived(row)) return { delivered_count: 0 };
  const count = Number(row.audience_mode === 'own_customers' ? row.creative_payload?.sent_to : row.delivered_count) || 0;
  return count >= K_ANON_MIN ? { delivered_count: count } : { delivered_count_hidden: true };
}

function view(row) {
  const creative = row.creative_payload || {};
  const price = row.price_per_read_cents || 0;
  const budget = Number(row.budget_total_cents) || 0;
  const neighborhood = row.audience_mode !== 'own_customers';
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    editable: row.status === 'draft',
    format: row.format,
    audience_mode: row.audience_mode,
    audience_segment: row.audience_segment,
    business_location_id: row.business_location_id,
    radius_miles: creative.radius_miles ?? null,
    zipcodes: row.target_zipcodes || [],
    deliver_at: row.starts_at,
    expires_at: row.ends_at,
    budget_total_cents: budget,
    price_per_read_cents: price,
    max_reads: price > 0 ? Math.floor(budget / price) : 0,
    // Rounded to the nearest ten; null while the area is under the 25-home floor (the campaign can't launch).
    reach_estimate: row.k_anon_reach_estimate ?? null,
    can_launch: neighborhood ? row.k_anon_reach_estimate != null : true,
    creative: {
      headline: creative.headline || null,
      subline: creative.subline || null,
      body: creative.body || null,
      hero_image_url: creative.hero_image_url || null,
      cta: creative.cta || null,
      fine_print: creative.fine_print || null,
      offer: creative.offer || null,
      deliver_on: creative.deliver_on || null,
      expires_in_days: creative.expires_in_days ?? null,
      expires_on: creative.expires_on || null,
    },
    // Everything the composer needs to open this campaign again: the body it would send to save it as it is
    // (POST or PATCH), with null where nothing was chosen.
    composer: composerOf(row),
    offer_id: row.offer_id || null,
    // Left out while it is small, as on the results page (older apps read a missing one as 0, and can't read null).
    ...deliveredShown(row),
    dispatch_completed_at: hasArrived(row) ? row.dispatch_completed_at : null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// ---- reads and writes ----

async function loadCampaign(businessUserId, campaignId) {
  const { data, error } = await supabaseAdmin.from('AdCampaign').select(CAMPAIGN_COLUMNS)
    .eq('id', campaignId).eq('business_user_id', businessUserId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new CampaignError(404, 'CAMPAIGN_NOT_FOUND', "That campaign isn't one of this business's.");
  return data;
}

async function reachEstimate(target) {
  if (!target) return null;
  const card = await reach.estimateNeighborhoodReach(target);
  return card.below_floor ? null : card.reach;
}

/**
 * One campaign, for its page and for opening the composer on it again. `order_target` is the chosen checkout as it
 * stands now (its name, its link and whether it can take a coupon); null for a campaign with no online coupon.
 */
async function getCampaign(business, campaignId) {
  const row = await loadCampaign(business.id, campaignId);
  const offer = row.creative_payload?.offer;
  let orderTarget = null;
  if (offer && offer.redemption_mode !== 'instore') {
    const found = await orderTargets.resolve(business, offer.order_target);
    orderTarget = found || { type: offer.order_target.type, id: offer.order_target.id || null, label: null, detail: null,
      price_cents: null, available: false, url: null, username: null, booking: null };
  }
  return { ...view(row), order_target: orderTarget };
}

async function createDraft(business, actorUserId, input) {
  const { fields, offer, target } = await buildDraft(business.id, actorUserId, input);
  fields.k_anon_reach_estimate = await reachEstimate(target);
  fields.status = 'draft';
  if (offer) {
    const { data: made, error: offerError } = await supabaseAdmin.from('EarnOffer')
      .insert(offerRow(business, offer, fields.creative_payload, fields.ends_at)).select('id').single();
    if (offerError) throw new Error(offerError.message);
    fields.offer_id = made.id;
  }
  const { data, error } = await supabaseAdmin.from('AdCampaign').insert(fields).select(CAMPAIGN_COLUMNS).single();
  if (error) {
    if (fields.offer_id) await supabaseAdmin.from('EarnOffer').delete().eq('id', fields.offer_id);
    throw new Error(error.message);
  }
  return view(data);
}

/** The composer's answers for a saved campaign, every key present (null where nothing was chosen). */
function composerOf(row) {
  const creative = row.creative_payload || {};
  const offer = creative.offer || null;
  return {
    name: row.name || null,
    goal: creative.goal || null,
    sell_item_id: creative.sell_item_id || null,
    item_headline: creative.item_headline || null,
    pause_when_sold_out: creative.pause_when_sold_out === true,
    format: row.format,
    audience_mode: row.audience_mode,
    audience_segment: row.audience_segment || 'all',
    business_location_id: row.business_location_id || null,
    radius_miles: creative.radius_miles ?? null,
    zipcodes: row.target_zipcodes || [],
    budget_total_cents: Number(row.budget_total_cents) || 0,
    // The morning chosen ('YYYY-MM-DD' in the location's time zone); null for "the next round".
    deliver_on: creative.deliver_on || null,
    // One of the two: a number of days after delivery (7, 14 or 30), or a custom last day.
    expires_in_days: creative.expires_on ? null : (creative.expires_in_days || 14),
    expires_on: creative.expires_on || null,
    time_zone: creative.time_zone || null,
    creative: {
      headline: creative.headline || null,
      subline: creative.subline || null,
      body: creative.body || null,
      hero_image_url: creative.hero_image_url || null,
      // A postcard's call to action: { label, url }.
      cta: creative.cta || null,
      // The business's own fine print; null while the server writes it (creative.fine_print holds what residents read).
      fine_print: creative.fine_print_custom ? creative.fine_print : null,
    },
    offer: offer ? {
      discount_type: offer.discount_type,
      discount_value: offer.discount_value ?? null,
      item_label: offer.item_label || null,
      min_purchase_cents: offer.min_purchase_cents || 0,
      max_discount_cents: offer.max_discount_cents ?? null,
      redemption_mode: offer.redemption_mode || 'both',
      code_prefix: offer.code_prefix || null,
      order_target: offer.order_target || null,
    } : null,
  };
}

/** The composer's fields as a saved draft holds them, for laying a PATCH over. */
function inputOf(row) {
  const creative = row.creative_payload || {};
  const offer = creative.offer || null;
  return {
    name: row.name,
    goal: creative.goal || undefined,
    sell_item_id: creative.sell_item_id || undefined,
    item_headline: creative.item_headline || undefined,
    pause_when_sold_out: creative.pause_when_sold_out === true,
    format: row.format,
    audience_mode: row.audience_mode,
    audience_segment: row.audience_segment,
    business_location_id: row.business_location_id,
    radius_miles: creative.radius_miles ?? undefined,
    zipcodes: row.target_zipcodes || [],
    budget_total_cents: Number(row.budget_total_cents) || 0,
    deliver_on: creative.deliver_on || undefined,
    expires_in_days: creative.expires_in_days || undefined,
    expires_on: creative.expires_on || undefined,
    creative: {
      headline: creative.headline, subline: creative.subline, body: creative.body,
      hero_image_url: creative.hero_image_url, cta: creative.cta,
      fine_print: creative.fine_print_custom ? creative.fine_print : undefined,
    },
    offer: offer ? {
      discount_type: offer.discount_type, discount_value: offer.discount_value ?? undefined,
      item_label: offer.item_label, min_purchase_cents: offer.min_purchase_cents,
      max_discount_cents: offer.max_discount_cents, redemption_mode: offer.redemption_mode,
      code_prefix: offer.code_prefix, order_target: offer.order_target,
    } : undefined,
  };
}

async function updateDraft(business, actorUserId, campaignId, changes) {
  const saved = await loadCampaign(business.id, campaignId);
  if (saved.status !== 'draft') {
    throw new CampaignError(409, 'CAMPAIGN_LOCKED',
      "This campaign is locked: once it's funded, residents get exactly what was approved.");
  }
  const before = inputOf(saved);
  const merged = { ...before, ...changes,
    creative: { ...before.creative, ...(changes.creative || {}) },
    offer: changes.offer === undefined ? before.offer : { ...(before.offer || {}), ...changes.offer } };
  // Choosing one way to end the offer replaces the other. A null last day is no choice: the composer sends it beside the
  // number of days.
  if (changes.expires_on != null) merged.expires_in_days = undefined;
  else if (changes.expires_in_days !== undefined) merged.expires_on = undefined;
  // A delivery morning that has passed since the draft was saved moves to the next one.
  if (changes.deliver_on === undefined && merged.deliver_on
    && new Date(saved.starts_at) <= new Date()) merged.deliver_on = undefined;
  if (merged.format !== 'coupon') merged.offer = undefined;
  // Made into another kind of piece: what only the old kind had isn't carried over.
  if (merged.format !== saved.format) {
    merged.creative.cta = changes.creative?.cta;
    merged.creative.fine_print = changes.creative?.fine_print;
  }

  const { fields, offer, target } = await buildDraft(business.id, actorUserId, merged);
  delete fields.created_by_user_id;
  fields.k_anon_reach_estimate = await reachEstimate(target);
  fields.updated_at = new Date().toISOString();

  let offerId = saved.offer_id;
  if (offer) {
    const row = offerRow(business, offer, fields.creative_payload, fields.ends_at);
    if (offerId) {
      const { error } = await supabaseAdmin.from('EarnOffer').update(row).eq('id', offerId);
      if (error) throw new Error(error.message);
    } else {
      const { data: made, error } = await supabaseAdmin.from('EarnOffer').insert(row).select('id').single();
      if (error) throw new Error(error.message);
      offerId = made.id;
    }
  }
  fields.offer_id = offer ? offerId : null;
  // The status guard makes the lock hold against a funding that lands while this request is in flight.
  const { data, error } = await supabaseAdmin.from('AdCampaign').update(fields)
    .eq('id', campaignId).eq('business_user_id', business.id).eq('status', 'draft').select(CAMPAIGN_COLUMNS).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) {
    throw new CampaignError(409, 'CAMPAIGN_LOCKED',
      "This campaign is locked: once it's funded, residents get exactly what was approved.");
  }
  if (!offer && saved.offer_id) await supabaseAdmin.from('EarnOffer').delete().eq('id', saved.offer_id).eq('status', 'draft');
  return view(data);
}

// What "Draft it wider", "Draft with 30 days" and the rest on a results page change, and the composer's step to open on.
const ring = (miles) => `${miles} ${miles === 1 ? 'mile' : 'miles'}`;

/** The next ring out with enough homes to judge an offer by, and more than the first one reached: in a small town, one step may add nobody. */
async function widerRing(businessUserId, input, reached) {
  const rings = C.RADIUS_MILES.filter((miles) => miles > (input.radius_miles || 0));
  if (input.audience_mode !== 'radius' || rings.length === 0) return {};
  const nearest = await targetFor(businessUserId, { ...input, radius_miles: rings[0] });
  const targets = rings.map((miles) => ({ ...nearest, radius_meters: Math.round(miles * C.METERS_PER_MILE) }));
  return { radius_miles: rings[await reach.firstWith(targets, Math.max(C.ENOUGH_TO_JUDGE, reached + C.REACH_ROUND))] };
}

const AGAIN = {
  wider: { step: 'audience', change: async (input, from) => ({ ...input, budget_total_cents: 0,
    ...await widerRing(from.business_user_id, input, Number(from.delivered_count) || 0) }),
    said: ({ before, after, homes }) => (before.radius_miles && after.radius_miles > before.radius_miles
      ? `The ring was ${ring(before.radius_miles)}. Now it’s ${ring(after.radius_miles)}${homes ? `, about ${homes.toLocaleString('en-US')} homes` : ''}.`
      : 'Choose who gets it this time.') },
  '30_days': { step: 'offer', change: (input) => ({ ...input, expires_in_days: 30 }), said: () => 'A copy that runs for 30 days.' },
  smaller_discount: { step: 'offer', change: (input) => ({ ...input, offer: { ...input.offer, discount_value: smallerDiscount(input.offer) || input.offer?.discount_value } }),
    said: ({ from, after }) => (after.offer?.discount_type === 'percentage' ? `A copy of “${from.name}” with ${after.offer.discount_value}% off.`
      : `A copy of “${from.name}” with $${(after.offer.discount_value / 100).toFixed(2).replace(/\.00$/, '')} off.`) },
  words: { step: 'offer', change: (input) => input, said: ({ from }) => `A copy of “${from.name}”. Give it a new headline or photo.` },
  offer: { step: 'offer', change: (input) => input, said: ({ from }) => `A copy of “${from.name}”. Make the offer simpler, or its minimum lower.` },
};

/**
 * A new draft from a campaign that went out, with one thing changed: it is opened in the composer and never sent by
 * itself. Asked for twice, the draft that is already there (and not touched since) is answered again.
 * Answers { campaign, step, said }: `said` is what is different from the first one, or what there is to change.
 */
async function draftAgain(business, actorUserId, campaignId, change) {
  const from = await loadCampaign(business.id, campaignId);
  if (from.status === 'draft') throw invalid('This one is still a draft: open it to change it.', 'campaign_id');
  const { step, change: apply, said } = AGAIN[change];
  // The same answers, delivered on the next round, ending the usual number of days after it.
  const input = { ...inputOf(from), deliver_on: undefined, expires_on: undefined };
  // An item that can't be ordered any more isn't carried into a new one.
  if (input.sell_item_id && !(await orderTargets.resolve({ id: business.id }, { type: 'catalog_item', id: input.sell_item_id }))?.storefront) input.sell_item_id = undefined;
  const tag = `${from.id}:${change}`;
  const { data: there, error } = await supabaseAdmin.from('AdCampaign').select(CAMPAIGN_COLUMNS)
    .eq('business_user_id', business.id).eq('status', 'draft').eq('creative_payload->>again_of', tag).limit(1);
  if (error) throw new Error(error.message);
  const words = (row) => said({ from, before: input, after: inputOf(row), homes: Number(row.k_anon_reach_estimate) || 0 });
  if (there?.length) return { campaign: view(there[0]), step, said: words(there[0]) };
  const made = await createDraft(business, actorUserId, await apply(input, from));
  const { data: row, error: unread } = await supabaseAdmin.from('AdCampaign').select(CAMPAIGN_COLUMNS).eq('id', made.id).single();
  if (unread) throw new Error(unread.message);
  await supabaseAdmin.from('AdCampaign').update({ creative_payload: { ...(row.creative_payload || {}), again_of: tag } }).eq('id', made.id).eq('status', 'draft');
  return { campaign: made, step, said: words(row) };
}

const REMIND_DAYS = 21;

/** "Remind me in 3 weeks", on "Don't send again yet": kept on the campaign, and told once, to who asked, by the hourly sweep (remindDue). */
async function remindLater(businessUserId, campaignId, userId) {
  const row = await loadCampaign(businessUserId, campaignId);
  const at = row.creative_payload?.remind_at || new Date(Date.now() + REMIND_DAYS * 24 * 60 * 60 * 1000).toISOString();
  if (!row.creative_payload?.remind_at) {
    const { error } = await supabaseAdmin.from('AdCampaign').update({ creative_payload: { ...(row.creative_payload || {}), remind_at: at, remind_user_id: userId } }).eq('id', row.id);
    if (error) throw new Error(error.message);
  }
  const zone = row.creative_payload?.time_zone || FALLBACK_TIME_ZONE;
  return { remind_at: at, text: `We’ll remind you on ${DateTime.fromISO(at, { zone: 'utc' }).setZone(zone).toFormat('cccc, LLLL d')}.` };
}

/** Tells whoever asked that their reminder has come, once; nobody when the business has sent something since, or they left it. */
async function remindDue(now = new Date()) {
  const { data, error } = await supabaseAdmin.from('AdCampaign').select('id, name, business_user_id, creative_payload')
    .lte('creative_payload->>remind_at', now.toISOString()).is('creative_payload->>reminded_at', null).limit(100);
  if (error) throw new Error(error.message);
  let told = 0;
  for (const row of data || []) {
    const askedAt = new Date(new Date(row.creative_payload.remind_at).getTime() - REMIND_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const { data: since, error: unread } = await supabaseAdmin.from('AdCampaign').select('id').eq('business_user_id', row.business_user_id)
      .neq('audience_mode', 'own_customers').not('status', 'in', '(draft,funding_pending,cancelled)').gte('starts_at', askedAt).limit(1);
    // Read again in an hour.
    if (unread) continue;
    const { data: mine } = await supabaseAdmin.from('AdCampaign').update({ creative_payload: { ...row.creative_payload, reminded_at: now.toISOString() } })
      .eq('id', row.id).is('creative_payload->>reminded_at', null).select('id').maybeSingle();
    const userId = row.creative_payload.remind_user_id;
    if (!mine || since.length || !userId || !(await require('../../utils/businessPermissions').hasPermission(row.business_user_id, userId, 'ads.manage'))) continue;
    await require('../notificationService').createNotification({
      userId, type: 'business_mail_campaign', title: 'Time for your next mailing?',
      body: `You asked us to remind you after “${row.name}”. You haven’t sent an offer since.`,
      link: `/app/businesses/${row.business_user_id}/dashboard?tab=mail`, metadata: { campaign_id: row.id, business_id: row.business_user_id },
    });
    told += 1;
  }
  return told;
}

async function listCampaigns(businessUserId, { limit = 50, offset = 0 } = {}) {
  const { data, error, count } = await supabaseAdmin.from('AdCampaign').select(CAMPAIGN_COLUMNS, { count: 'exact' })
    .eq('business_user_id', businessUserId).order('created_at', { ascending: false }).order('id', { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw new Error(error.message);
  return { campaigns: (data || []).map(view), total: count || 0 };
}

/** The target audience.js reads, for a reach estimate the composer asks for before there is a draft. */
async function targetFor(businessUserId, input) {
  if (input.audience_mode === 'own_customers') return null;
  const location = await loadLocation(businessUserId, input.business_location_id || null);
  if (input.business_location_id && !location) throw invalid("That location isn't one of this business's.", 'business_location_id');
  const shared = { audience_segment: input.audience_segment || 'all', business_user_id: businessUserId };
  if (input.audience_mode === 'zipcodes') {
    const zips = [...new Set(input.zipcodes || [])];
    if (zips.length < 1 || zips.length > C.MAX_ZIPCODES) throw invalid(`Choose 1 to ${C.MAX_ZIPCODES} ZIP codes.`, 'zipcodes');
    return { audience_mode: 'zipcodes', zipcodes: zips, ...shared };
  }
  if (!location || location.lat === null) {
    throw invalid('A neighborhood campaign needs a published location with an address.', 'business_location_id');
  }
  if (!C.RADIUS_MILES.includes(input.radius_miles)) throw invalid('Choose a ring of 0.5, 1, 2, 3 or 5 miles.', 'radius_miles');
  return { audience_mode: 'radius', ...ringCenter(location),
    radius_meters: Math.round(input.radius_miles * C.METERS_PER_MILE), ...shared };
}

module.exports = { CampaignError, CAMPAIGN_COLUMNS, AGAIN: Object.keys(AGAIN), getCampaign, createDraft, updateDraft, draftAgain, remindLater, remindDue, listCampaigns, loadCampaign, loadLocation,
  targetFor, view, offerPill };
