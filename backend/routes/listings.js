// ============================================================
// LISTING ROUTES — Marketplace (Buy / Sell / Free)
// ============================================================

const { randomUUID } = require('node:crypto');
const express = require('express');
const router = express.Router();
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const optionalAuth = require('../middleware/optionalAuth');
const validate = require('../middleware/validate');
const Joi = require('joi');
const logger = require('../utils/logger');
const { checkHomePermission } = require('../utils/homePermissions');
const { createNotification, notifyAddressRevealed } = require('../services/notificationService');
const blockService = require('../services/blockService');
const { setListingSaved } = require('../services/saved/listingSaves');
const savedSearchService = require('../services/marketplace/savedSearchService');
const { assertListingInteractionAllowed } = require('../services/marketplace/listingBlocks');
const listingOfferService = require('../services/marketplace/listingOfferService');
const listingPhotos = require('../services/marketplace/listingPhotos');
const { LISTING_LIST } = require('../utils/columns');
const { budgetOf, withBudget } = require('../utils/wantedBudget');
const { typedWords, holdingWords } = require('../utils/typedWords');
const { applyLocationPrecision } = require('../utils/locationPrivacy');
const { haversineMiles } = require('../utils/geo');
const { isIsoTime } = require('../utils/pagingValues');
const s3 = require('../services/s3Service');
const {
  hydrateListingCreatorIdentities,
  hydrateTaskPeople,
  serializeTaskPerson,
} = require('../utils/listingCreatorIdentity');
const { namingFor } = require('../utils/shownNames');
const { loadChatPeople, chatPersonRow } = require('../services/chatPeople');
const {
  AREA_SEARCH_CANDIDATE_LIMIT,
  applyMuteAndBlockFilters,
  browseListings,
  discoverListings,
  searchListings,
  autocompleteListings,
  findNearestListingPoint,
  pickListingsWithinRadius,
  showListingsInBounds,
} = require('../services/marketplace/marketplaceService');
const {
  applyLocationPrivacy,
  applyLocationPrivacyBatch,
  widenBounds,
  widenRadiusMeters,
} = require('../services/marketplace/locationPrivacy');
const { getReputation } = require('../services/marketplace/reputationService');
const dealItems = require('../services/deals/items/listing');
const { DealError } = require('../services/deals/switches');
// Lazily: who can see a thing is asked only where that changes (08-private-matches-contract.md, section 7).
const audience = () => require('../services/deals/items/private/audience');
const discoveryCacheService = require('../services/marketplace/discoveryCacheService');
const {
  SAFE_CREATOR_SELECT,
  serializeListingAuthorForViewer,
  serializeUserIdentityForViewer,
} = require('../serializers/identitySerializers');

// ============ CONSTANTS ============
// Imported from shared backend constants (canonical source).
// Keep in sync with frontend/packages/ui-utils/src/marketplace-contract.ts

const {
  LISTING_CATEGORIES,
  LISTING_CONDITIONS,
  LISTING_STATUSES,
  LOCATION_PRECISIONS,
  REVEAL_POLICIES,
  VISIBILITY_SCOPES,
  LISTING_LAYERS,
  LISTING_TYPES,
} = require('../constants/marketplace');

// P0.3: legacy creator-select constant replaced by SAFE_CREATOR_SELECT
// (imported above). Routes still need a Supabase nested select on the User
// table, but only audience-safe columns are pulled now; consumers project
// through serializeUserIdentityForViewer / serializeUserAsLocalIdentity
// before any row reaches the API response. See Audience Profile design
// v2 §16 item 2.
const LISTING_SEARCH_RPC_TIMEOUT_MS = 8000;
const METERS_PER_MILE = 1609.34;
const DEFAULT_LISTING_RADIUS_METERS = Math.round(100 * METERS_PER_MILE);
const MAX_LISTING_RADIUS_METERS = Math.round(25000 * METERS_PER_MILE);

function resolveListingRadiusMeters(rawRadius) {
  const parsed = parseInt(rawRadius, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_LISTING_RADIUS_METERS;
  return Math.min(parsed, MAX_LISTING_RADIUS_METERS);
}

function resolveListingRadiusMilesToMeters(rawRadiusMiles) {
  const parsed = parseFloat(rawRadiusMiles);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_LISTING_RADIUS_METERS;
  return Math.round(Math.min(parsed, 25000) * METERS_PER_MILE);
}

function resolveListingQueryRadiusMeters({ radius, radiusMiles }) {
  if (radius != null) return resolveListingRadiusMeters(radius);
  return resolveListingRadiusMilesToMeters(radiusMiles);
}

// Category → layer mapping (everything not listed defaults to 'goods')
const CATEGORY_LAYER_MAP = { vehicles: 'vehicles' };

// Default listing_type per layer
const LAYER_TYPE_DEFAULTS = {
  goods: 'sell_item',
  gigs: 'service_gig',
  rentals: 'rent_sublet',
  vehicles: 'vehicle_sale',
};

// Expiration rules per listing_type (hours). listing_comes_back() in the database has the same hours for a listing that
// goes back on sale, in whichever way (20261229053221_listing_comes_back.sql). They belong together: change both.
const EXPIRATION_RULES = {
  free_item: 48,          // 2 days
  sell_item: 720,         // 30 days
  wanted_request: 168,    // 7 days
  service_gig: 720,       // 30 days
  rent_sublet: 720,       // 30 days
  vehicle_sale: 720,      // 30 days
  vehicle_rent: 720,      // 30 days
  pre_order: 168,         // 7 days
  recurring: 2160,        // 90 days
  trade_swap: 720,        // 30 days
  flash_sale: 4,          // 4 hours
};

/** When a listing of this kind ends, counted from now: a new one, and a refreshed one. */
const endFor = (listingType) => new Date(Date.now() + (EXPIRATION_RULES[listingType] || 720) * 3600000).toISOString();

// Inventory caps per layer (per address)
const INVENTORY_CAPS = { goods: 10, vehicles: 3, rentals: 1, gigs: 20 };

// Refresh cooldown (days)
const REFRESH_COOLDOWN_DAYS = 5;

// ============ VALIDATION SCHEMAS ============

// What a seller confirms and how it changes hands (docs/product/deal-agent/07-items-contract.md). Read only behind `deal_items`, where each
// answer is checked against the list for its kind; without the switch they are left out, as any field this route doesn't know.
const dealItemFields = {
  item: Joi.object({ kind: Joi.string().max(40), facts: Joi.object().pattern(Joi.string().max(40), Joi.any()).max(20) }).allow(null),
  handoff: Joi.object().unknown(true).allow(null),
};

const createListingSchema = Joi.object({
  // Who can see it (17-founder-review.md, 1.1). Only public ones are written here: `private` is refused, never dropped and posted for everybody.
  audience: Joi.string().valid('public', 'private'),
  // The private match this takes the place of, as its owner reviewed what ends (docs/product/deal-agent/08-private-matches-contract.md, section 7).
  replaces: Joi.object({ id: Joi.string().uuid().required(), review_key: Joi.string().max(64).required() }),
  title: Joi.string().min(3).max(255).required(),
  description: Joi.string().max(5000).optional(),
  price: Joi.number().min(0).allow(null).optional(),
  isFree: Joi.boolean().default(false),
  category: Joi.string().valid(...LISTING_CATEGORIES).required(),
  subcategory: Joi.string().max(100).optional(),
  condition: Joi.string().valid(...LISTING_CONDITIONS).optional(),
  quantity: Joi.number().integer().min(1).default(1),
  // Media
  mediaUrls: Joi.array().items(Joi.string().uri()).max(10).optional(),
  mediaTypes: Joi.array().items(Joi.string().valid('image', 'video')).optional(),
  // Location
  latitude: Joi.number().min(-90).max(90).optional(),
  longitude: Joi.number().min(-180).max(180).optional(),
  locationName: Joi.string().max(255).optional(),
  locationAddress: Joi.string().max(500).optional(),
  locationPrecision: Joi.string().valid(...LOCATION_PRECISIONS).default('approx_area'),
  revealPolicy: Joi.string().valid(...REVEAL_POLICIES).default('after_interest'),
  // Visibility
  visibilityScope: Joi.string().valid(...VISIBILITY_SCOPES).default('city'),
  radiusMiles: Joi.number().min(1).max(25000).default(100),
  // Pickup / delivery
  meetupPreference: Joi.string().valid('porch_pickup', 'public_meetup', 'flexible').default('public_meetup'),
  deliveryAvailable: Joi.boolean().default(false),
  // Availability
  availableFrom: Joi.date().iso().optional(),
  availableUntil: Joi.date().iso().optional(),
  // Tags
  tags: Joi.array().items(Joi.string().max(50)).max(3).optional(),
  // Share to feed
  shareToFeed: Joi.boolean().default(false),
  // Marketplace redesign fields
  layer: Joi.string().valid(...LISTING_LAYERS).optional(),
  listingType: Joi.string().valid(...LISTING_TYPES).optional(),
  homeId: Joi.string().uuid().optional().allow(null),
  isAddressAttached: Joi.boolean().default(false),
  isWanted: Joi.boolean().default(false),
  budgetMax: Joi.number().min(0).optional().allow(null),
  isNegotiable: Joi.boolean().default(false),
  // Geocode provenance (optional, threaded from geo.resolve)
  geocodeProvider: Joi.string().max(50).allow('', null).optional(),
  geocodeAccuracy: Joi.string().max(50).allow('', null).optional(),
  geocodePlaceId: Joi.string().max(255).allow('', null).optional(),
  // Trade fields
  openToTrades: Joi.boolean().default(false),
  tradePreferences: Joi.string().max(500).allow('', null),
  // Food & homemade fields
  ingredients: Joi.array().items(Joi.string().max(200)).max(50).allow(null),
  allergens: Joi.array().items(Joi.string().max(100)).max(20).allow(null),
  preparationDate: Joi.date().iso().allow(null),
  bestByDate: Joi.date().iso().allow(null),
  foodHandlerCertified: Joi.boolean().default(false),
  // Recurring listing
  isRecurring: Joi.boolean().default(false),
  recurrenceSchedule: Joi.object().allow(null),
  // Pre-order
  isPreorder: Joi.boolean().default(false),
  preorderDeadline: Joi.date().iso().allow(null),
  preorderFulfillmentDate: Joi.date().iso().allow(null),
  ...dealItemFields,
}).custom((value, helpers) => {
  if ((value.latitude != null) !== (value.longitude != null)) {
    return helpers.error('any.custom', { message: 'latitude and longitude must both be provided together' });
  }
  // Food category validation: require ingredients and bestByDate of whoever offers food, not of someone looking for it
  const isWantedRequest = value.isWanted || value.listingType === 'wanted_request';
  if (value.category === 'food_baked_goods' && !isWantedRequest) {
    if (!value.ingredients || value.ingredients.length === 0) {
      return helpers.message('Food needs a list of its ingredients.');
    }
    if (!value.bestByDate) {
      return helpers.message('Food needs a best-by date.');
    }
  }
  // Auto-derive layer from category if not provided
  if (!value.layer) {
    value.layer = CATEGORY_LAYER_MAP[value.category] || 'goods';
  }
  // Auto-derive listing_type if not provided
  if (!value.listingType) {
    if (value.isWanted) {
      value.listingType = 'wanted_request';
    } else if (value.isFree) {
      value.listingType = 'free_item';
    } else {
      value.listingType = LAYER_TYPE_DEFAULTS[value.layer];
    }
  }
  // Trade/swap: no price, not free, not wanted
  if (value.listingType === 'trade_swap') {
    value.price = null;
    value.isFree = false;
    value.isWanted = false;
  }
  return value;
});

const updateListingSchema = Joi.object({
  audience: Joi.string().valid('public', 'private'),
  title: Joi.string().min(3).max(255),
  description: Joi.string().max(5000).allow(null, ''),
  price: Joi.number().min(0).allow(null),
  budgetMax: Joi.number().min(0).allow(null),
  isNegotiable: Joi.boolean(),
  isFree: Joi.boolean(),
  category: Joi.string().valid(...LISTING_CATEGORIES),
  subcategory: Joi.string().max(100).allow(null, ''),
  condition: Joi.string().valid(...LISTING_CONDITIONS),
  quantity: Joi.number().integer().min(1),
  mediaUrls: Joi.array().items(Joi.string().uri()).max(10),
  mediaTypes: Joi.array().items(Joi.string().valid('image', 'video')),
  latitude: Joi.number().min(-90).max(90).allow(null),
  longitude: Joi.number().min(-180).max(180).allow(null),
  locationName: Joi.string().max(255).allow(null, ''),
  locationAddress: Joi.string().max(500).allow(null, ''),
  locationPrecision: Joi.string().valid(...LOCATION_PRECISIONS),
  revealPolicy: Joi.string().valid(...REVEAL_POLICIES),
  visibilityScope: Joi.string().valid(...VISIBILITY_SCOPES),
  radiusMiles: Joi.number().min(1).max(25000),
  meetupPreference: Joi.string().valid('porch_pickup', 'public_meetup', 'flexible'),
  deliveryAvailable: Joi.boolean(),
  availableFrom: Joi.date().iso().allow(null),
  availableUntil: Joi.date().iso().allow(null),
  tags: Joi.array().items(Joi.string().max(50)).max(3),
  ingredients: Joi.array().items(Joi.string().max(200)).max(50).allow(null),
  openToTrades: Joi.boolean(),
  tradePreferences: Joi.string().max(500).allow('', null),
  bestByDate: Joi.date().iso().allow(null),
  ...dealItemFields,
}).min(1);

const reportListingSchema = Joi.object({
  reason: Joi.string().valid('scam', 'prohibited', 'counterfeit', 'harassment', 'spam', 'inappropriate', 'other').required(),
  details: Joi.string().max(1000).optional(),
});

const messageListingSchema = Joi.object({
  message: Joi.string().max(1000).optional(),
  offerAmount: Joi.number().min(0).optional(),
});

// ============ HELPERS ============

const FIELD_MAP = {
  title: 'title',
  description: 'description',
  price: 'price',
  isFree: 'is_free',
  category: 'category',
  subcategory: 'subcategory',
  condition: 'condition',
  quantity: 'quantity',
  mediaUrls: 'media_urls',
  mediaTypes: 'media_types',
  latitude: 'latitude',
  longitude: 'longitude',
  locationName: 'location_name',
  locationAddress: 'location_address',
  locationPrecision: 'location_precision',
  revealPolicy: 'reveal_policy',
  visibilityScope: 'visibility_scope',
  radiusMiles: 'radius_miles',
  meetupPreference: 'meetup_preference',
  deliveryAvailable: 'delivery_available',
  availableFrom: 'available_from',
  availableUntil: 'available_until',
  tags: 'tags',
  // Marketplace redesign
  layer: 'layer',
  listingType: 'listing_type',
  homeId: 'home_id',
  isAddressAttached: 'is_address_attached',
  isWanted: 'is_wanted',
  budgetMax: 'budget_max',
  isNegotiable: 'is_negotiable',
  geocodeProvider: 'geocode_provider',
  geocodeAccuracy: 'geocode_accuracy',
  geocodePlaceId: 'geocode_place_id',
  // Trade fields
  openToTrades: 'open_to_trades',
  tradePreferences: 'trade_preferences',
  // Food & homemade fields
  ingredients: 'ingredients',
  allergens: 'allergens',
  preparationDate: 'preparation_date',
  bestByDate: 'best_by_date',
  foodHandlerCertified: 'food_handler_certified',
  // Recurring listing
  isRecurring: 'is_recurring',
  recurrenceSchedule: 'recurrence_schedule',
  // Pre-order
  isPreorder: 'is_preorder',
  preorderDeadline: 'preorder_deadline',
  preorderFulfillmentDate: 'preorder_fulfillment_date',
};

// When it was sold, only while it is. The row keeps it after that (it says which offer's sale sold it), and an app that
// is given it shows the item as sold, without its button to make an offer or to put it back on sale.
const soldAtOf = (row) => (['sold', 'traded'].includes(row.status) ? row.sold_at : null);

// A seller whose account can't be read is a Pantopus member. The nearby search's own seller columns (username, user_name,
// user_profile_picture) are their account's and are never shown: a listing names its seller only as
// hydrateListingCreatorIdentities does.
function normalizeListing(row) {
  const creator = row.creator
    ? serializeUserIdentityForViewer(row.creator)
    : serializeListingAuthorForViewer({ identity_context_type: 'local', creator: { id: row.user_id } });

  return {
    id: row.id,
    user_id: row.user_id,
    title: row.title,
    description: row.description,
    price: row.price,
    is_free: row.is_free,
    category: row.category,
    subcategory: row.subcategory,
    condition: row.condition,
    quantity: row.quantity,
    status: row.status,
    media_urls: row.media_urls || [],
    media_types: row.media_types || [],
    latitude: row.latitude || null,
    longitude: row.longitude || null,
    location_name: row.location_name,
    location_precision: row.location_precision,
    visibility_scope: row.visibility_scope,
    tags: row.tags || [],
    view_count: row.view_count || 0,
    save_count: row.save_count || 0,
    message_count: row.message_count || 0,
    meetup_preference: row.meetup_preference,
    delivery_available: row.delivery_available,
    available_from: row.available_from,
    available_until: row.available_until,
    created_at: row.created_at,
    updated_at: row.updated_at,
    sold_at: soldAtOf(row),
    // An RPC's distance_meters is measured from the stored point; the radius
    // routes set it from the shown point (showPickedListings).
    distance_meters: null,
    creator,
    // Marketplace redesign fields
    layer: row.layer || 'goods',
    listing_type: row.listing_type || 'sell_item',
    home_id: row.home_id || null,
    is_address_attached: row.is_address_attached || false,
    quality_score: row.quality_score || 0,
    risk_score: row.risk_score || 0,
    context_tags: row.context_tags || [],
    is_wanted: row.is_wanted || false,
    budget_max: (row.is_wanted ? budgetOf(row) : row.budget_max) || null,
    // Only beside a price: something given away has none to talk about.
    is_negotiable: Boolean(row.is_negotiable && !row.is_free && !row.is_wanted),
    // Not in a row of the map's own search, which then says nothing about it.
    ...(row.open_to_trades === undefined ? {} : { open_to_trades: Boolean(row.open_to_trades), trade_preferences: row.trade_preferences || null }),
    expires_at: row.expires_at || null,
    carousel_score: row.carousel_score || null,
    // What a seller of food has to give, for buyers to read. A listing moved out of food keeps them stored, not shown.
    ingredients: (row.category === 'food_baked_goods' && row.ingredients) || null,
    best_by_date: (row.category === 'food_baked_goods' && row.best_by_date) || null,
  };
}

async function normalizeListingWithHydratedCreator(row) {
  await hydrateListingCreatorIdentities(row);
  return normalizeListing(row);
}

async function normalizeListingsWithHydratedCreators(rows) {
  await hydrateListingCreatorIdentities(rows || []);
  return (rows || []).map(normalizeListing);
}

// The people on a listing are named as the listing names its seller, and as tasks name theirs: a person by their Local
// Profile, a business as the business, with `id` the account id. That is the asker and the answerer (the seller) here
// (hydrateTaskPeople, before this).
function serializeListingQuestionForViewer(question) {
  if (!question) return null;
  const { asker, answerer, ...safe } = question;
  return {
    ...safe,
    asker: serializeTaskPerson(asker),
    answerer: serializeTaskPerson(answerer),
  };
}

// The buyer, named by their Local Profile as above (hydrateTaskPeople, before this).
function serializeListingMessageForViewer(message) {
  if (!message) return null;
  const { buyer, ...safe } = message;
  const buyerIdentity = serializeTaskPerson(buyer);
  return {
    ...safe,
    buyer: buyerIdentity,
    buyer_identity: buyerIdentity,
  };
}

/**
 * Enrich RPC results with latitude/longitude and the seller from the Listing
 * table. The find_listings_nearby RPC doesn't return lat/lng columns and the
 * in-bounds RPC doesn't return user_id (location privacy needs it to show
 * sellers their own exact points), so we fetch them separately and merge.
 */
async function enrichWithCoordinates(listings) {
  if (!listings || listings.length === 0) return listings;
  const ids = listings.map(l => l.id);
  // Area searches read hundreds of candidates; keep each id filter short enough for a URL.
  const chunks = [];
  for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100));
  const results = await Promise.all(chunks.map(chunk => supabaseAdmin
    .from('Listing')
    .select('id, user_id, latitude, longitude')
    .in('id', chunk)));
  const coords = results.flatMap(({ data }) => data || []);
  if (coords.length === 0) return listings;
  const coordMap = {};
  coords.forEach(c => { coordMap[c.id] = c; });
  return listings.map(l => {
    const c = coordMap[l.id];
    if (c) {
      l.user_id = c.user_id;
      l.latitude = c.latitude;
      l.longitude = c.longitude;
    }
    return l;
  });
}

/**
 * Normalizes rows picked by pickListingsWithinRadius, applies location privacy
 * and sets distance_meters from the point each viewer is shown.
 */
async function showPickedListings(picked, viewerUserId) {
  // The nearby search answers a fixed set of columns, without the two about trades.
  const { data: trades } = picked.length ? await supabaseAdmin.from('Listing').select('id, open_to_trades, trade_preferences').in('id', picked.map(({ row }) => row.id)) : { data: [] };
  const tradesById = new Map((trades || []).map((one) => [one.id, one]));
  const normalized = await normalizeListingsWithHydratedCreators(picked.map(({ row }) => ({ ...row, ...tradesById.get(row.id) })));
  const shown = await applyLocationPrivacyBatch(normalized, viewerUserId);
  return shown.map((listing, i) => ({ ...listing, distance_meters: picked[i].distanceMeters }));
}

/**
 * The carousel's ranking (get_listing_carousel's): one listing per seller and
 * three per category, newest first, then the top `limit` by score. The score's
 * distance term is measured to the shown point, where the SQL function measures
 * to the stored one.
 */
function rankCarousel(picked, radiusMeters, limit) {
  const sellerRanks = new Map();
  const categoryRanks = new Map();
  const rankIn = (ranks, key) => { const rank = (ranks.get(key) || 0) + 1; ranks.set(key, rank); return rank; };
  const now = Date.now();
  return [...picked]
    .sort((a, b) => String(b.row.created_at).localeCompare(String(a.row.created_at)))
    .filter(({ row }) => {
      const sellerRank = rankIn(sellerRanks, String(row.user_id));
      const categoryRank = rankIn(categoryRanks, String(row.category));
      return sellerRank <= 1 && categoryRank <= 3;
    })
    .map(({ row, distanceMeters }) => {
      const ageSeconds = (now - new Date(row.created_at).getTime()) / 1000;
      const score = 0.30 * (distanceMeters == null ? 0.5 : Math.max(1 - distanceMeters / radiusMeters, 0))
        + 0.20 * (1 - Math.min(ageSeconds / 2592000, 1))
        + 0.20 * (row.is_address_attached ? 1 : 0)
        + 0.15 * (Number(row.quality_score) || 0) / 10
        + 0.15 * 0.5;
      return { row: { ...row, carousel_score: score }, distanceMeters };
    })
    .sort((a, b) => b.row.carousel_score - a.row.carousel_score)
    .slice(0, limit);
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)),
  ]);
}

// A listing's photos are files uploaded through the API. True when one of `urls` is outside this deployment's public
// storage and isn't already on the listing (`kept`).
const hasOutsideMedia = (urls, kept = []) => (urls || [])
  .some((url) => !kept.includes(url) && !s3.isPublicStorageUrl(url));
const OUTSIDE_MEDIA = { error: 'Listing photos must be uploaded through Pantopus.', code: 'LISTING_MEDIA_NOT_UPLOADED' };

// ============ ROUTES ============

/**
 * POST /api/listings
 * Create a new marketplace listing
 */
router.post('/', verifyToken, validate(createListingSchema), async (req, res) => {
  try {
    const userId = req.user.id;
    const {
      title, description, price, isFree, category, subcategory, condition, quantity,
      mediaUrls, mediaTypes,
      latitude, longitude, locationName, locationAddress, locationPrecision, revealPolicy,
      visibilityScope, radiusMiles,
      meetupPreference, deliveryAvailable,
      availableFrom, availableUntil,
      tags, shareToFeed,
      source_type, source_id,
      // Marketplace redesign fields
      layer, listingType, homeId, isAddressAttached, isWanted, budgetMax,
      // Trade fields
      openToTrades, tradePreferences,
      // Food & homemade fields
      ingredients, allergens, preparationDate, bestByDate, foodHandlerCertified,
      // Recurring & pre-order
      isRecurring, recurrenceSchedule, isPreorder, preorderDeadline, preorderFulfillmentDate,
    } = req.body;

    if (hasOutsideMedia(mediaUrls)) return res.status(400).json(OUTSIDE_MEDIA);
    if (req.body.audience === 'private') return res.status(409).json(await audience().neverPublic(req.user, { category, free: isFree }));
    // Only the same thing, for sale or given away, takes the place of a private match: anything else would end that for nothing.
    if (req.body.replaces && (isWanted || (layer && layer !== 'goods') || (listingType && !['sell_item', 'free_item'].includes(listingType)))) {
      return res.status(400).json({ error: 'Only something you sell or give away can take its place.', code: 'AUDIENCE_KIND' });
    }
    // Checked before anything is claimed or written.
    const leaving = req.body.replaces ? await audience().leavingPrivate(req.user, req.body.replaces) : null;
    const itemFields = await dealItems.fieldsFor(req.user, { item: req.body.item, handoff: req.body.handoff }, { row: { category, latitude, longitude, is_free: isFree, listing_type: listingType } });

    // Compute expiration from listing type
    const resolvedType = listingType || (isWanted ? 'wanted_request' : (isFree ? 'free_item' : LAYER_TYPE_DEFAULTS[layer || 'goods']));
    const expiresAt = endFor(resolvedType);

    // Reserve by listing id. The insert consumes this claim and checks actual occupancy
    // under the same Home/layer lock, even after a slow request outlives its claim.
    const resolvedLayer = layer || CATEGORY_LAYER_MAP[category] || 'goods';
    // A listing names a Home only when the lister can access that Home (as a
    // magic-post does), so nobody can fill another household's inventory cap
    // or mark a listing as attached to an address that isn't theirs.
    if (homeId && !(await checkHomePermission(homeId, userId, 'home.view')).hasAccess) {
      return res.status(403).json({ error: "You can't list from that Home." });
    }
    const claimId = homeId && isAddressAttached ? randomUUID() : null;
    if (claimId) {
      const maxCount = INVENTORY_CAPS[resolvedLayer] || 10;
      const { data: claimed, error: claimErr } = await supabaseAdmin.rpc(
        'claim_inventory_slot',
        { p_home_id: homeId, p_layer: resolvedLayer, p_max_count: maxCount, p_listing_id: claimId },
      );
      if (claimErr) {
        logger.error('marketplace.create.slot_claim_error', { error: claimErr.message });
        return res.status(500).json({ error: 'Failed to check inventory cap' });
      }
      if (!claimed) {
        return res.status(409).json({
          error: `Inventory cap reached: max ${maxCount} active ${resolvedLayer} listings per address`,
        });
      }
    }

    const listingData = {
      ...(claimId ? { id: claimId } : {}),
      user_id: userId,
      title,
      description: description || null,
      price: isFree ? 0 : (price || null),
      is_free: isFree || false,
      category,
      subcategory: subcategory || null,
      condition: condition || null,
      quantity: quantity || 1,
      status: 'active',
      media_urls: mediaUrls || [],
      media_types: mediaTypes || [],
      latitude: latitude || null,
      longitude: longitude || null,
      location_name: locationName || null,
      location_address: locationAddress || null,
      location_precision: locationPrecision || 'approx_area',
      reveal_policy: revealPolicy || 'after_interest',
      visibility_scope: visibilityScope || 'city',
      radius_miles: radiusMiles || 100,
      meetup_preference: meetupPreference || 'public_meetup',
      delivery_available: deliveryAvailable || false,
      available_from: availableFrom || null,
      available_until: availableUntil || null,
      tags: tags || [],
      source_type: source_type || null,
      source_id: source_id || null,
      // Marketplace redesign fields
      layer: resolvedLayer,
      listing_type: resolvedType,
      home_id: homeId || null,
      // "Address attached" needs the Home it is attached to.
      is_address_attached: Boolean(homeId && isAddressAttached),
      is_wanted: isWanted || false,
      budget_max: budgetMax || null,
      is_negotiable: Boolean(req.body.isNegotiable),
      expires_at: expiresAt,
      // Trade fields
      open_to_trades: openToTrades || false,
      trade_preferences: tradePreferences || null,
      // Food & homemade fields
      ingredients: ingredients || null,
      allergens: allergens || null,
      preparation_date: preparationDate || null,
      best_by_date: bestByDate || null,
      food_handler_certified: foodHandlerCertified || false,
      // Recurring & pre-order
      is_recurring: isRecurring || false,
      recurrence_schedule: recurrenceSchedule || null,
      is_preorder: isPreorder || false,
      preorder_deadline: preorderDeadline || null,
      preorder_fulfillment_date: preorderFulfillmentDate || null,
      ...itemFields,
    };

    // Geocode provenance (when coordinates are provided)
    if (latitude != null && longitude != null) {
      listingData.geocode_provider = req.body.geocodeProvider || 'mapbox';
      listingData.geocode_mode = 'temporary';
      listingData.geocode_accuracy = req.body.geocodeAccuracy || 'address';
      listingData.geocode_place_id = req.body.geocodePlaceId || null;
      listingData.geocode_source_flow = 'listing_create';
      listingData.geocode_created_at = new Date().toISOString();
    }

    // Build PostGIS geography point if coordinates provided
    if (latitude != null && longitude != null) {
      // We rely on Supabase trigger or computed column for the geography type.
      // For now, insert raw lat/lng and the DB column `location` is populated.
    }

    let listing;
    try {
      // The private match comes down first: the two never stand side by side.
      if (leaving) await leaving.end();
      const { data, error } = await supabaseAdmin
        .from('Listing')
        .insert(listingData)
        .select(`*, creator:user_id (${SAFE_CREATOR_SELECT})`)
        .single();

      if (error) throw error;
      listing = data;
    } catch (insertErr) {
      if (!(insertErr instanceof DealError)) logger.error('marketplace.create.error', { error: insertErr.message, userId });
      // Release the inventory slot if we claimed one before the failed insert
      if (claimId) {
        // Query builders are thenables without .catch: wrap the call so it is
        // sent, and log a refused or failed release instead of throwing here.
        const { error: relErr } = await Promise.resolve(supabaseAdmin.rpc('release_inventory_slot', {
          p_home_id: homeId,
          p_layer: resolvedLayer,
          p_listing_id: claimId,
        })).catch(err => ({ error: err }));
        if (relErr) logger.warn('marketplace.create.slot_release_error', { error: relErr.message });
      }
      if (insertErr instanceof DealError) throw insertErr;
      if (leaving) await leaving.undo();
      if (insertErr.code === 'PT409' && insertErr.message === 'INVENTORY_CAP') return inventoryFull(res);
      return res.status(500).json({ error: 'Failed to create listing' });
    }

    if (leaving) await leaving.into(listing.id);

    // Optionally create a feed reference post
    if (shareToFeed) {
      try {
        await supabaseAdmin.from('Post').insert({
          user_id: userId,
          content: `New listing: ${title}`,
          post_type: 'deal',
          visibility: 'neighborhood',
          visibility_scope: 'neighborhood',
          location_precision: 'neighborhood_only',
          ref_listing_id: listing.id,
          latitude: latitude || null,
          longitude: longitude || null,
          location_name: locationName || null,
          tags: tags || [],
        });
      } catch (feedErr) {
        logger.warn('marketplace.create.share_feed_error', { error: feedErr.message });
      }
    }

    // Broadcast to all connected clients so browse pages can show "new listings" banner
    const io = req.app.get('io');
    if (io) {
      // Every connected client gets this, so send the point a signed-out viewer is shown.
      const shownToAll = applyLocationPrivacy(normalizeListing(listing), null);
      io.emit('listing:new', {
        id: listing.id,
        title: listing.title,
        category: listing.category,
        layer: listing.layer,
        listing_type: listing.listing_type,
        latitude: shownToAll.latitude,
        longitude: shownToAll.longitude,
        is_free: listing.is_free,
        is_wanted: listing.is_wanted,
        created_at: listing.created_at,
      });
    }

    // Fire-and-forget: match against saved searches
    savedSearchService.matchNewListing(listing).catch(err => {
      logger.warn('Saved search matching failed (non-blocking)', { error: err.message });
    });

    logger.info('marketplace.create', {
      listingId: listing.id, userId, category,
      layer: resolvedLayer, listingType: resolvedType,
      hasCoordinates: !!(latitude && longitude),
    });
    const responseListing = { ...applyLocationPrivacy(await normalizeListingWithHydratedCreator(listing), userId), ...await dealItems.onPage(listing, req.user) };
    res.status(201).json({ message: 'Listing created successfully', listing: responseListing });
  } catch (err) {
    if (err instanceof DealError) return res.status(err.status).json({ error: err.message, code: err.code, ...err.more });
    logger.error('marketplace.create.error', { error: err.message, userId: req.user?.id });
    res.status(500).json({ error: 'Failed to create listing' });
  }
});


// ============ MARKETPLACE BROWSE REDESIGN ENDPOINTS ============

/**
 * GET /api/listings/browse
 * Unified browse endpoint — single source of truth for map + grid.
 * Uses direct queries with keyset cursor pagination. No RPCs.
 */
router.get('/browse', optionalAuth, async (req, res) => {
  const start = Date.now();
  try {
    const {
      south, west, north, east,
      category, listing_type, is_free, is_wanted, condition,
      min_price, max_price, layer, trust_only,
      search, sort, cursor, limit,
      ref_lat, ref_lng,
      remote_only, include_remote,
      created_after,
    } = req.query;

    if (!south || !west || !north || !east) {
      return res.status(400).json({ error: 'Bounding box required: south, west, north, east' });
    }
    if (created_after != null && created_after !== '' && !isIsoTime(created_after)) {
      return res.status(400).json({ error: 'created_after must be an ISO time' });
    }

    // Extract user ID if authenticated (optional for browse)
    const userId = req.user?.id || null;

    const result = await browseListings({
      south: parseFloat(south),
      west: parseFloat(west),
      north: parseFloat(north),
      east: parseFloat(east),
      category: category || null,
      listingType: listing_type || null,
      isFree: is_free != null ? is_free : null,
      isWanted: is_wanted != null ? is_wanted : null,
      condition: condition || null,
      minPrice: min_price != null ? parseFloat(min_price) : null,
      maxPrice: max_price != null ? parseFloat(max_price) : null,
      layer: layer || null,
      trustOnly: trust_only || null,
      search: search || null,
      sort: sort || 'newest',
      cursor: cursor || null,
      limit: limit ? parseInt(limit) : 30,
      userId,
      refLat: ref_lat != null ? parseFloat(ref_lat) : null,
      refLng: ref_lng != null ? parseFloat(ref_lng) : null,
      remoteOnly: remote_only === 'true',
      includeRemote: include_remote !== 'false', // default true
      _createdAfter: created_after || null,
    });

    logger.info('marketplace.browse', {
      userId,
      sort: sort || 'newest',
      category: category || null,
      layer: layer || null,
      resultCount: result?.listings?.length || 0,
      hasMore: result?.pagination?.has_more || false,
      bounds: { south, west, north, east },
      latencyMs: Date.now() - start,
    });

    // When no listings found, find nearest activity center for snap-to prompts
    let nearest_activity_center = null;
    const items = result?.listings || [];
    if (items.length === 0) {
      nearest_activity_center = await findNearestListingPoint({
        latitude: (parseFloat(south) + parseFloat(north)) / 2,
        longitude: (parseFloat(west) + parseFloat(east)) / 2,
        viewerUserId: userId,
      });
    }

    res.json({ ...result, nearest_activity_center });
  } catch (err) {
    const errPayload = {
      error: err.message,
      latencyMs: Date.now() - start,
      stack: err.stack,
    };
    if (err.details) errPayload.details = err.details;
    if (err.hint) errPayload.hint = err.hint;
    if (err.code) errPayload.code = err.code;
    if (err.status === 400 && err.code === 'INVALID_CURSOR') {
      return res.status(400).json({ error: err.message, code: err.code });
    }
    logger.error('marketplace.browse.error', errPayload);
    res.status(500).json({ error: 'Failed to browse listings' });
  }
});

/**
 * GET /api/listings/discover
 * Curated sections for Discovery Mode landing experience.
 */
router.get('/discover', optionalAuth, async (req, res) => {
  const start = Date.now();
  try {
    const { lat, lng, radius } = req.query;

    if (!lat || !lng) {
      return res.status(400).json({ error: 'lat and lng are required' });
    }

    const userId = req.user?.id || null;

    const result = await discoveryCacheService.getCachedDiscovery({
      lat: parseFloat(lat),
      lng: parseFloat(lng),
      userId,
      radius: resolveListingRadiusMeters(radius),
    });

    logger.info('marketplace.discover', {
      userId,
      lat, lng,
      sectionCounts: {
        justListed: result?.justListed?.length || 0,
        trending: result?.trending?.length || 0,
        freeFinds: result?.freeFinds?.length || 0,
        nearbyDeals: result?.nearbyDeals?.length || 0,
      },
      latencyMs: Date.now() - start,
    });

    res.json(result);
  } catch (err) {
    logger.error('marketplace.discover.error', { error: err.message, latencyMs: Date.now() - start });
    res.status(500).json({ error: 'Failed to load discovery feed' });
  }
});

/**
 * GET /api/listings/autocomplete
 * Lightweight autocomplete for search dropdown.
 */
router.get('/autocomplete', optionalAuth, async (req, res) => {
  try {
    const { q, lat, lng, limit } = req.query;

    if (!q || q.trim().length < 1) {
      return res.json({ titles: [], categories: [] });
    }

    const result = await autocompleteListings({
      query: q.trim(),
      lat: lat != null ? parseFloat(lat) : null,
      lng: lng != null ? parseFloat(lng) : null,
      limit: limit ? parseInt(limit) : 5,
    });

    res.json(result);
  } catch (err) {
    logger.error('Autocomplete error', { error: err.message });
    res.status(500).json({ error: 'Failed to autocomplete' });
  }
});

// ============ LEGACY ENDPOINTS (kept for backward compatibility) ============

/**
 * GET /api/listings/nearby
 * Search listings near a location using the RPC function
 * @deprecated Use GET /api/listings/browse instead
 */
router.get('/nearby', optionalAuth, async (req, res) => {
  try {
    const {
      latitude, longitude, radius, radiusMiles, limit = 20, offset = 0,
      category, minPrice, maxPrice, isFree, condition, search, sort = 'newest',
      // Marketplace redesign filters
      layer, listingType, trustOnly, isWanted,
    } = req.query;

    if (!latitude || !longitude) {
      return res.status(400).json({ error: 'latitude and longitude are required' });
    }

    const radiusMeters = resolveListingQueryRadiusMeters({ radius, radiusMiles });
    const centerLat = parseFloat(latitude);
    const centerLng = parseFloat(longitude);
    const pageLimit = parseInt(limit);
    const pageOffset = parseInt(offset);

    // The RPC filters, measures and sorts by stored points. Read every listing
    // whose shown point could be in range, newest first for the distance sort,
    // then filter, measure, sort and page by shown points.
    const { data: listings, error } = await supabaseAdmin.rpc('find_listings_nearby_v2', {
      p_latitude: centerLat,
      p_longitude: centerLng,
      p_radius_meters: widenRadiusMeters(radiusMeters),
      p_limit: AREA_SEARCH_CANDIDATE_LIMIT,
      p_offset: 0,
      p_category: category || null,
      p_min_price: minPrice ? parseFloat(minPrice) : null,
      p_max_price: maxPrice ? parseFloat(maxPrice) : null,
      p_is_free: isFree === 'true' ? true : (isFree === 'false' ? false : null),
      p_condition: condition || null,
      p_search: search || null,
      p_sort: sort === 'distance' ? 'newest' : sort,
      // Marketplace redesign params
      p_layer: layer || null,
      p_listing_type: listingType || null,
      p_trust_only: trustOnly === 'true',
      p_is_wanted: isWanted === 'true' ? true : (isWanted === 'false' ? false : null),
    });

    if (error) {
      logger.error('Error finding nearby listings', { error: error.message });
      return res.status(500).json({ error: 'Failed to find nearby listings' });
    }

    // Enrich RPC results with lat/lng (RPC doesn't return these columns)
    const enriched = await enrichWithCoordinates(listings || []);

    // Apply location privacy with viewer context
    const viewerUserId = req.user?.id || null;
    const picked = await pickListingsWithinRadius(enriched, viewerUserId, {
      latitude: centerLat,
      longitude: centerLng,
      radiusMeters,
      sortByDistance: sort === 'distance',
    });

    res.json({
      listings: await showPickedListings(picked.slice(pageOffset, pageOffset + pageLimit), viewerUserId),
      pagination: {
        limit: pageLimit,
        offset: pageOffset,
        hasMore: picked.length > pageOffset + pageLimit,
      },
    });
  } catch (err) {
    logger.error('Nearby listings error', { error: err.message });
    res.status(500).json({ error: 'Failed to find nearby listings' });
  }
});


/**
 * GET /api/listings/in-bounds
 * Listings within a map bounding box
 */
router.get('/in-bounds', optionalAuth, async (req, res) => {
  const startTime = process.hrtime.bigint();
  try {
    const { south, west, north, east, category, limit = 100, layer } = req.query;

    if (!south || !west || !north || !east) {
      return res.status(400).json({ error: 'Bounding box required: south, west, north, east' });
    }

    const s = parseFloat(south);
    const w = parseFloat(west);
    const n = parseFloat(north);
    const e = parseFloat(east);
    const boundsArea = Math.abs((n - s) * (e - w));
    const zoomLevel = req.query.zoom ? parseFloat(req.query.zoom) : null;
    logger.info('viewport_request', {
      endpoint: '/api/listings/in-bounds',
      bounds_area_sq_deg: Math.round(boundsArea * 10000) / 10000,
      zoom_level: zoomLevel,
    });

    // The RPC returns stored points. Read every listing whose shown point could
    // be in the box, then keep and count those whose shown point is.
    const bounds = { south: s, west: w, north: n, east: e };
    const searchBounds = widenBounds(bounds);
    const { data: listings, error } = await supabaseAdmin.rpc('find_listings_in_bounds_v2', {
      p_south: searchBounds.south,
      p_west: searchBounds.west,
      p_north: searchBounds.north,
      p_east: searchBounds.east,
      p_layer: layer || null,
      p_category: category || null,
      p_limit: AREA_SEARCH_CANDIDATE_LIMIT,
    });

    if (error) {
      const elapsed = Number(process.hrtime.bigint() - startTime) / 1e6;
      logger.error('Error finding listings in bounds', {
        error: error.message,
        response_time_ms: Math.round(elapsed * 100) / 100,
      });
      return res.status(500).json({ error: 'Failed to find listings in bounds' });
    }

    // Apply location privacy for map view with viewer context (enrichment adds
    // the seller, so sellers see their own exact points)
    const viewerUserId = req.user?.id || null;
    const results = (await showListingsInBounds(await enrichWithCoordinates(listings || []), viewerUserId, bounds))
      .slice(0, parseInt(limit) || 100);
    const elapsed = Number(process.hrtime.bigint() - startTime) / 1e6;
    logger.info('viewport_response', {
      endpoint: '/api/listings/in-bounds',
      status: 200,
      result_count: results.length,
      response_time_ms: Math.round(elapsed * 100) / 100,
      bounds_area_sq_deg: Math.round(boundsArea * 10000) / 10000,
      zoom_level: zoomLevel,
    });

    // When viewport is empty, find the nearest activity center
    let nearest_activity_center = null;
    if (results.length === 0) {
      nearest_activity_center = await findNearestListingPoint({
        latitude: (s + n) / 2,
        longitude: (w + e) / 2,
        viewerUserId,
      });
    }

    res.json({ listings: results, nearest_activity_center });
  } catch (err) {
    const elapsed = Number(process.hrtime.bigint() - startTime) / 1e6;
    logger.error('Listings in-bounds error', {
      error: err.message,
      response_time_ms: Math.round(elapsed * 100) / 100,
    });
    res.status(500).json({ error: 'Failed to find listings in bounds' });
  }
});


/**
 * GET /api/listings/search
 * Full-text search for listings
 */
router.get('/search', optionalAuth, async (req, res) => {
  const start = Date.now();
  try {
    const {
      q, latitude, longitude, radius, radiusMiles, limit = 20, offset = 0,
      category, sort = 'newest', layer, trustOnly, isWanted,
    } = req.query;

    if (!q || q.trim().length < 2) {
      return res.status(400).json({ error: 'Search query must be at least 2 characters' });
    }

    // If location provided, use the RPC with search param (read and decided on
    // shown points, as in /nearby)
    if (latitude && longitude) {
      try {
        const radiusMeters = resolveListingQueryRadiusMeters({ radius, radiusMiles });
        const centerLat = parseFloat(latitude);
        const centerLng = parseFloat(longitude);
        const { data: listings, error } = await withTimeout(
          supabaseAdmin.rpc('find_listings_nearby_v2', {
            p_latitude: centerLat,
            p_longitude: centerLng,
            p_radius_meters: widenRadiusMeters(radiusMeters),
            p_limit: AREA_SEARCH_CANDIDATE_LIMIT,
            p_offset: 0,
            p_category: category || null,
            p_search: q.trim(),
            p_sort: sort === 'distance' ? 'newest' : sort,
            p_layer: layer || null,
            p_listing_type: null,
            p_trust_only: trustOnly === 'true',
            p_is_wanted: isWanted === 'true' ? true : (isWanted === 'false' ? false : null),
          }),
          LISTING_SEARCH_RPC_TIMEOUT_MS,
          'find_listings_nearby_v2'
        );

        if (!error) {
          // Enrich RPC results with lat/lng (RPC doesn't return these columns)
          const enriched = await enrichWithCoordinates(listings || []);
          const viewerUserId = req.user?.id || null;
          const picked = await pickListingsWithinRadius(enriched, viewerUserId, {
            latitude: centerLat,
            longitude: centerLng,
            radiusMeters,
            sortByDistance: sort === 'distance',
          });
          const pageOffset = parseInt(offset);
          const pageLimit = parseInt(limit);
          const page = await showPickedListings(picked.slice(pageOffset, pageOffset + pageLimit), viewerUserId);
          logger.info('marketplace.search', {
            query: q.trim(), category: category || null, source: 'rpc',
            resultCount: page.length, latencyMs: Date.now() - start,
          });
          return res.json({
            listings: page,
            pagination: {
              limit: pageLimit,
              offset: pageOffset,
              hasMore: picked.length > pageOffset + pageLimit,
            },
          });
        }

        logger.warn('RPC listing search failed, using text-search fallback', {
          error: error.message,
          query: q.trim(),
          category: category || null,
        });
      } catch (rpcErr) {
        logger.warn('RPC listing search timed out, using text-search fallback', {
          error: rpcErr.message,
          timeoutMs: LISTING_SEARCH_RPC_TIMEOUT_MS,
          query: q.trim(),
        });
      }
    }

    // Fallback: no location OR location RPC failed/timed out
    let query = holdingWords(supabaseAdmin
      .from('Listing')
      .select(`*, creator:user_id (${SAFE_CREATOR_SELECT})`)
      .eq('status', 'active'), typedWords(q), ['title', 'description'])
      .order('created_at', { ascending: false })
      .range(parseInt(offset), parseInt(offset) + parseInt(limit) - 1);

    if (category) query = query.eq('category', category);

    const { data: listings, error } = await query;

    if (error) {
      logger.error('Error searching listings', { error: error.message });
      return res.status(500).json({ error: 'Failed to search listings' });
    }

    logger.info('marketplace.search', {
      query: q.trim(), category: category || null, source: 'fallback',
      resultCount: listings?.length || 0, latencyMs: Date.now() - start,
    });

    const viewerUserId = req.user?.id || null;
    const shown = await applyMuteAndBlockFilters(listings || [], viewerUserId);
    res.json({
      listings: await applyLocationPrivacyBatch(
        await normalizeListingsWithHydratedCreators(shown),
        viewerUserId
      ),
      pagination: { limit: parseInt(limit), offset: parseInt(offset), hasMore: listings && listings.length === parseInt(limit) },
    });
  } catch (err) {
    logger.error('marketplace.search.error', { error: err.message, latencyMs: Date.now() - start });
    res.status(500).json({ error: 'Failed to search listings' });
  }
});


/**
 * GET /api/listings/me
 * Current user's listings
 */
router.get('/me', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { status, limit = 50, offset = 0 } = req.query;

    let query = supabaseAdmin
      .from('Listing')
      // Include an exact count so clients can show accurate totals without
      // fetching all records (e.g. sidebar badges).
      .select(LISTING_LIST, { count: 'exact' })
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .range(parseInt(offset), parseInt(offset) + parseInt(limit) - 1);

    if (status) query = query.eq('status', status);

    const { data: listings, error, count } = await query;

    if (error) {
      logger.error('Error fetching user listings', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to fetch your listings' });
    }

    const limitNum = parseInt(limit);
    const offsetNum = parseInt(offset);
    const total = typeof count === 'number' ? count : null;
    const hasMore = typeof total === 'number' ? offsetNum + limitNum < total : false;

    res.json({
      listings: await applyLocationPrivacyBatch((listings || []).map(withBudget), userId),
      pagination: { limit: limitNum, offset: offsetNum, total, hasMore },
    });
  } catch (err) {
    logger.error('User listings fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch your listings' });
  }
});


/**
 * GET /api/listings/saved
 * Current user's saved/bookmarked listings
 */
router.get('/saved', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { limit = 50, offset = 0 } = req.query;

    const { data: saves, error } = await supabaseAdmin
      .from('ListingSave')
      .select(`
        id, created_at,
        listing:listing_id (
          id, title, price, is_free, category, condition, status,
          media_urls, media_types, location_name, location_precision,
          created_at,
          creator:user_id (${SAFE_CREATOR_SELECT})
        )
      `)
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .range(parseInt(offset), parseInt(offset) + parseInt(limit) - 1);

    if (error) {
      logger.error('Error fetching saved listings', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to fetch saved listings' });
    }

    // Filter out saves where listing was deleted
    const validSaves = (saves || []).filter(s => s.listing && s.listing.status !== 'draft');

    await hydrateListingCreatorIdentities(validSaves.map(s => s.listing));
    const savedListings = validSaves.map(s => ({ ...normalizeListing(s.listing), savedAt: s.created_at }));
    res.json({
      listings: await applyLocationPrivacyBatch(savedListings, userId),
      pagination: { limit: parseInt(limit), offset: parseInt(offset) },
    });
  } catch (err) {
    logger.error('Saved listings fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch saved listings' });
  }
});


/**
 * GET /api/listings/user/:userId
 * Get a specific user's active listings (public)
 */
router.get('/user/:userId', optionalAuth, async (req, res) => {
  try {
    const { userId } = req.params;
    const { limit = 50, offset = 0 } = req.query;

    // As their profile and every single listing: across a block, in either direction, there is nothing to see.
    if (req.user?.id && req.user.id !== userId && await blockService.isBlocked(userId, req.user.id)) return res.json({ listings: [] });

    const { data: listings, error } = await supabaseAdmin
      .from('Listing')
      .select(LISTING_LIST)
      .eq('user_id', userId)
      .eq('status', 'active')
      .or('expires_at.is.null,expires_at.gt.' + new Date().toISOString())
      .order('created_at', { ascending: false })
      .range(parseInt(offset), parseInt(offset) + parseInt(limit) - 1);

    if (error) {
      logger.error('Error fetching user listings', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to fetch user listings' });
    }

    res.json({ listings: await applyLocationPrivacyBatch((listings || []).map(withBudget), req.user?.id || null) });
  } catch (err) {
    logger.error('User listings fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch user listings' });
  }
});


/**
 * GET /api/listings/categories
 * Return available categories
 */
router.get('/categories', (req, res) => {
  res.json({ categories: LISTING_CATEGORIES, conditions: LISTING_CONDITIONS });
});


/**
 * GET /api/listings/carousel
 * Top-ranked listings for the carousel overlay on the map
 */
router.get('/carousel', optionalAuth, async (req, res) => {
  try {
    const { latitude, longitude, radius, layer } = req.query;

    if (!latitude || !longitude) {
      return res.status(400).json({ error: 'latitude and longitude are required' });
    }

    // get_listing_carousel filters, ranks and picks one listing per seller by
    // stored points. Read the nearby candidates instead and do that on shown
    // points (rankCarousel).
    const radiusMeters = resolveListingRadiusMeters(radius);
    const centerLat = parseFloat(latitude);
    const centerLng = parseFloat(longitude);
    const { data, error } = await supabaseAdmin.rpc('find_listings_nearby_v2', {
      p_latitude: centerLat,
      p_longitude: centerLng,
      p_radius_meters: widenRadiusMeters(radiusMeters),
      p_limit: AREA_SEARCH_CANDIDATE_LIMIT,
      p_offset: 0,
      p_layer: layer || null,
      p_sort: 'newest',
    });

    if (error) {
      logger.error('Error loading carousel', { error: error.message });
      return res.status(500).json({ error: 'Failed to load carousel' });
    }

    const viewerUserId = req.user?.id || null;
    const located = (await enrichWithCoordinates(data || []))
      .filter(l => l.latitude != null && l.longitude != null);
    const picked = await pickListingsWithinRadius(located, viewerUserId, {
      latitude: centerLat,
      longitude: centerLng,
      radiusMeters,
    });
    res.json({ listings: await showPickedListings(rankCarousel(picked, radiusMeters, 10), viewerUserId) });
  } catch (err) {
    logger.error('Carousel error', { error: err.message });
    res.status(500).json({ error: 'Failed to load carousel' });
  }
});


/**
 * POST /api/listings/:id/refresh
 * Refresh a listing (extend expiration, bump recency)
 */
router.post('/:id/refresh', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const listingId = req.params.id;

    // Fetch listing, verify ownership
    const { data: listing, error: fetchErr } = await supabaseAdmin
      .from('Listing')
      .select('id, user_id, listing_type, last_refreshed_at, refresh_count, status')
      .eq('id', listingId)
      .single();

    if (fetchErr || !listing) {
      return res.status(404).json({ error: 'Listing not found' });
    }

    if (listing.user_id !== userId) {
      return res.status(403).json({ error: 'You can only refresh your own listings' });
    }

    if (listing.status !== 'active') {
      return res.status(400).json({ error: 'Only active listings can be refreshed' });
    }

    // Check cooldown
    if (listing.last_refreshed_at) {
      const cooldownMs = REFRESH_COOLDOWN_DAYS * 24 * 3600000;
      const lastRefresh = new Date(listing.last_refreshed_at).getTime();
      if (Date.now() - lastRefresh < cooldownMs) {
        const nextRefresh = new Date(lastRefresh + cooldownMs);
        return res.status(429).json({
          error: `You can refresh a listing once every ${REFRESH_COOLDOWN_DAYS} days.`,
          next_refresh_at: nextRefresh.toISOString(),
        });
      }
    }

    // Extend expiration based on listing type
    const newExpiresAt = endFor(listing.listing_type);

    const { data: updated, error: updateErr } = await supabaseAdmin
      .from('Listing')
      .update({
        last_refreshed_at: new Date().toISOString(),
        refresh_count: (listing.refresh_count || 0) + 1,
        expires_at: newExpiresAt,
        updated_at: new Date().toISOString(),
      })
      .eq('id', listingId)
      .select(`*, creator:user_id (${SAFE_CREATOR_SELECT})`)
      .single();

    if (updateErr) {
      logger.error('Error refreshing listing', { error: updateErr.message, listingId });
      return res.status(500).json({ error: 'Failed to refresh listing' });
    }

    logger.info('Listing refreshed', { listingId, userId, refreshCount: updated.refresh_count });
    res.json({
      message: 'Listing refreshed successfully',
      listing: applyLocationPrivacy(await normalizeListingWithHydratedCreator(updated), userId),
    });
  } catch (err) {
    logger.error('Listing refresh error', { error: err.message });
    res.status(500).json({ error: 'Failed to refresh listing' });
  }
});


/**
 * GET /api/listings/:id/similar
 * Returns up to 8 similar listings in the same category with similar price.
 * Must be placed BEFORE /:id to avoid route param collision.
 */
router.get('/:id/similar', optionalAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const viewerUserId = req.user?.id || null;

    // Fetch the source listing's category and price
    const { data: listing, error: fetchErr } = await supabaseAdmin
      .from('Listing')
      .select('id, user_id, status, category, condition, listing_type, price, latitude, longitude, location_precision, reveal_policy, visibility_scope')
      .eq('id', id)
      .single();

    if (fetchErr || !listing || (listing.status === 'draft' && listing.user_id !== viewerUserId)) {
      return res.status(404).json({ error: 'Listing not found' });
    }

    // Similar-nearby is centered on the public point, even for the owner.
    // Hidden locations cannot be used as an address probe through related items.
    const center = applyLocationPrivacy(listing, null);
    const radiusMiles = 10;
    if (center.latitude == null || center.longitude == null || listing.visibility_scope === 'neighborhood') {
      return res.json({ listings: [], radius_miles: radiusMiles });
    }
    const latitudeMargin = widenRadiusMeters(radiusMiles * METERS_PER_MILE) / 110000;

    // Same category/type/condition, active, public, and a local candidate band.
    let query = supabaseAdmin
      .from('Listing')
      .select(`*, creator:user_id (${SAFE_CREATOR_SELECT})`)
      .eq('category', listing.category)
      .eq('status', 'active')
      .neq('id', id)
      .is('archived_at', null)
      .in('visibility_scope', ['city', 'radius', 'global'])
      .in('location_precision', ['exact_place', 'approx_area'])
      .gte('latitude', Math.max(-90, center.latitude - latitudeMargin))
      .lte('latitude', Math.min(90, center.latitude + latitudeMargin))
      .or('expires_at.is.null,expires_at.gt.' + new Date().toISOString());
    if (listing.listing_type) query = query.eq('listing_type', listing.listing_type);
    if (listing.condition) query = query.eq('condition', listing.condition);

    // If price exists and > 0, filter within 50% range
    if (listing.price && listing.price > 0) {
      query = query
        .gte('price', listing.price * 0.5)
        .lte('price', listing.price * 1.5);
    }

    query = query
      .order('created_at', { ascending: false })
      .limit(AREA_SEARCH_CANDIDATE_LIMIT);

    const { data: candidates, error } = await query;

    if (error) {
      logger.error('Similar listings query error', { error: error.message, listingId: id });
      return res.status(500).json({ error: 'Failed to fetch similar listings' });
    }

    const results = (await applyMuteAndBlockFilters(candidates || [], viewerUserId)).filter((row) => {
      const point = applyLocationPrivacy(row, null);
      if (point.latitude == null || point.longitude == null) return false;
      const distance = haversineMiles(center.latitude, center.longitude, point.latitude, point.longitude);
      return distance <= radiusMiles && (row.visibility_scope !== 'radius' || distance <= Number(row.radius_miles));
    }).slice(0, 8);

    // Apply save status enrichment
    let savedIds = new Set();
    if (viewerUserId && results && results.length > 0) {
      const listingIds = results.map(r => r.id);
      const { data: saves } = await supabaseAdmin
        .from('ListingSave')
        .select('listing_id')
        .eq('user_id', viewerUserId)
        .in('listing_id', listingIds);
      savedIds = new Set((saves || []).map(s => s.listing_id));
    }

    // Normalize and apply location privacy
    await hydrateListingCreatorIdentities(results || []);
    const normalized = (results || []).map(row => {
      const n = normalizeListing(row);
      n.userHasSaved = savedIds.has(row.id);
      return n;
    });

    const listings = await applyLocationPrivacyBatch(normalized, viewerUserId);

    res.json({ listings, radius_miles: radiusMiles });
  } catch (err) {
    logger.error('Similar listings error', { error: err.message, listingId: req.params.id });
    res.status(500).json({ error: 'Failed to fetch similar listings' });
  }
});


/** Whether this person's offer on it was accepted, or their purchase is done. Unread counts as no. */
async function boughtBy(listingId, userId) {
  if (!userId) return false;
  const { data } = await supabaseAdmin.from('ListingOffer').select('id').eq('listing_id', listingId).eq('buyer_id', userId).in('status', ['accepted', 'completed']).limit(1);
  return Boolean(data?.length);
}

// Common bot user-agent patterns
// `(?<!ok)http`: the Android app's client is OkHttp ("okhttp/4.x"), a person, not a bot.
const BOT_UA_PATTERN = /bot|crawl|spider|slurp|facebookexternal|whatsapp|telegram|preview|fetch|(?<!ok)http|curl|wget|python|java\/|go-http|axios|node-fetch|postman/i;

/**
 * GET /api/listings/:id
 * Get a single listing with full detail
 */
router.get('/:id', optionalAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const viewerUserId = req.user?.id || null;

    const { data: listing, error } = await supabaseAdmin
      .from('Listing')
      .select(`*, creator:user_id (${SAFE_CREATOR_SELECT})`)
      .eq('id', id)
      .single();

    if (error || !listing) {
      return res.status(404).json({ error: 'Listing not found' });
    }

    const isOwner = viewerUserId && listing.user_id === viewerUserId;

    // A draft is its seller's alone, also one that was public before and is a private match now.
    if (listing.status === 'draft' && !isOwner) return res.status(404).json({ error: 'Listing not found' });

    // Taken down after a report: its seller sees that, and whoever bought it still finds their sale. Nobody else opens it.
    if (listing.taken_down_at && !isOwner && !(await boughtBy(id, viewerUserId))) return res.status(404).json({ error: 'Listing not found' });

    // Profile blocks (UserBlock) hide a listing in both directions, as browse does and as posts are hidden.
    if (viewerUserId && !isOwner && await blockService.isBlocked(listing.user_id, viewerUserId)) {
      return res.status(404).json({ error: 'Listing not found' });
    }

    // Check address grants for progressive disclosure
    let grantedUserIds = null;
    if (viewerUserId && !isOwner) {
      const { data: grant } = await supabaseAdmin
        .from('ListingAddressGrant')
        .select('grantee_user_id')
        .eq('listing_id', id)
        .eq('grantee_user_id', viewerUserId)
        .maybeSingle();
      // It was given for this sale: it ends with it.
      if (grant && await boughtBy(id, viewerUserId)) {
        grantedUserIds = new Set([String(viewerUserId)]);
      }
    }

    const visibleListing = applyLocationPrivacy(
      {
        ...await normalizeListingWithHydratedCreator(listing),
        location_address: listing.location_address,
      },
      viewerUserId,
      { grantedUserIds }
    );

    // Check if current user has saved this listing
    let userHasSaved = false;
    if (viewerUserId) {
      const { data: save } = await supabaseAdmin
        .from('ListingSave')
        .select('id')
        .eq('listing_id', id)
        .eq('user_id', viewerUserId)
        .maybeSingle();
      userHasSaved = !!save;
    }

    // ---- Record unique view (non-blocking) ----
    // Rules: logged-in users only, exclude seller, exclude bots, one view per user
    const userAgent = req.get('user-agent') || '';
    const isBot = BOT_UA_PATTERN.test(userAgent);
    if (viewerUserId && !isOwner && !isBot) {
      // Upsert into ListingView — unique constraint prevents duplicates
      supabaseAdmin
        .from('ListingView')
        .upsert(
          { listing_id: id, user_id: viewerUserId },
          { onConflict: 'listing_id,user_id', ignoreDuplicates: true }
        )
        .then(async ({ error: viewError }) => {
          if (viewError) {
            // Table might not exist yet — fall back to old increment
            if (/relation.*does not exist|ListingView/i.test(String(viewError.message || ''))) {
              logger.warn('ListingView table missing, falling back to simple increment');
              await supabaseAdmin.from('Listing').update({ view_count: (listing.view_count || 0) + 1 }).eq('id', id);
              return;
            }
            logger.warn('ListingView upsert error', { error: viewError.message });
            return;
          }
          // Recount unique views and sync to Listing.view_count
          const { count } = await supabaseAdmin
            .from('ListingView')
            .select('id', { count: 'exact', head: true })
            .eq('listing_id', id);
          if (count != null) {
            await supabaseAdmin.from('Listing').update({ view_count: count }).eq('id', id);
          }
        })
        .catch(err => logger.warn('marketplace.view_count.error', { error: err.message, listingId: id }));
    }

    // Fetch creator reputation (lightweight cache lookup)
    const reputation = await getReputation(listing.user_id);

    res.json({
      listing: {
        ...visibleListing,
        ...await dealItems.onPage(listing, req.user),
        ...(isOwner && listing.status === 'draft' ? await audience().movedOf(listing, req.user) : {}),
        ...(isOwner && listing.taken_down_at ? { taken_down_at: listing.taken_down_at } : {}),
        userHasSaved,
        creator: visibleListing.creator ? { ...visibleListing.creator, reputation } : null,
      },
    });
  } catch (err) {
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') {
      return res.status(503).json({ error: 'This listing could not be loaded. Please try again.' });
    }
    logger.error('Listing fetch error', { error: err.message, listingId: req.params.id });
    res.status(500).json({ error: 'Failed to fetch listing' });
  }
});

/**
 * PATCH /api/listings/:id
 * Update a listing (owner only)
 */
router.patch('/:id', verifyToken, validate(updateListingSchema), async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const { data: existing, error: fetchErr } = await supabaseAdmin.from('Listing').select('user_id, status, layer, price, media_urls, media_types, media_thumbnails, title, category, condition, is_free, is_wanted, listing_type, latitude, longitude, item_facts, handoff, facts_version, facts_changed').eq('id', id).maybeSingle();
    if (fetchErr) {
      logger.error('Error fetching listing for edit', { error: fetchErr.message, listingId: id });
      return res.status(500).json({ error: 'Failed to fetch listing' });
    }
    if (!existing) return res.status(404).json({ error: 'Listing not found' });
    if (existing.user_id !== userId) return res.status(403).json({ error: 'You can only edit your own listings' });
    if (req.body.audience === 'private') return res.status(409).json(await audience().neverPublic(req.user, { category: req.body.category ?? existing.category, free: req.body.isFree ?? existing.is_free, editing: true }));
    if (hasOutsideMedia(req.body.mediaUrls, existing.media_urls || [])) {
      return res.status(400).json(OUTSIDE_MEDIA);
    }

    const updates = { updated_at: new Date().toISOString() };
    for (const [camel, snake] of Object.entries(FIELD_MAP)) {
      if (req.body[camel] !== undefined) updates[snake] = req.body[camel];
    }
    // A photo that was taken off leaves the listing with its small copy, and what each of the others is stays beside it.
    const takenOff = updates.media_urls ? (existing.media_urls || []).filter((url) => !updates.media_urls.includes(url)) : [];
    if (updates.media_urls) {
      updates.media_types = updates.media_types?.length === updates.media_urls.length ? updates.media_types : listingPhotos.typesOf(updates.media_urls, existing);
      updates.media_thumbnails = listingPhotos.smallOnes(updates.media_urls, existing.media_thumbnails);
    } else delete updates.media_types;
    if (updates.is_free === true && !existing.is_wanted) updates.price = 0;
    // What is promised stays as it was promised: a thing somebody was given gets no price meanwhile, and one that somebody agreed to pay for
    // isn't given away beside that.
    if (!existing.is_wanted && updates.is_free !== undefined && updates.is_free !== Boolean(existing.is_free)) {
      const name = await listingOfferService.promisedTo(id);
      if (name) {
        return res.status(409).json({
          error: existing.is_free ? `You promised this to ${name} for free. End that first if you want to sell it.` : `${name} agreed on a price with you. End that first if you want to give it away.`,
          code: 'PROMISED',
        });
      }
    }
    // Given away or sold is also what kind of listing it is: by that buyers say "I'm interested" or name a price, and it ends after two
    // days or thirty. A thing that was free and is sold now is listed as sold from now on, and the other way around.
    if (!existing.is_wanted && updates.is_free === false && existing.listing_type === 'free_item') {
      updates.listing_type = LAYER_TYPE_DEFAULTS[existing.layer] || 'sell_item';
      if (existing.status === 'active') updates.expires_at = endFor(updates.listing_type);
      // It never had a price: none is said for it until its seller names one.
      if (updates.price === undefined && !(existing.price > 0)) updates.price = null;
    } else if (!existing.is_wanted && updates.is_free === true && existing.listing_type === 'sell_item') {
      updates.listing_type = 'free_item';
    }
    // As a new listing keeps it: 0 is no budget.
    if (updates.budget_max === 0) updates.budget_max = null;
    // Somebody looking for something has one amount, and what was said last counts. An older price would come back as the
    // budget that was just changed or emptied, and a form that only knows the price (the website's, and the phones' before
    // they asked for a budget) means the budget by it.
    if (existing.is_wanted) {
      if (updates.budget_max !== undefined) updates.price = updates.price ?? null;
      else if (updates.price > 0) updates.budget_max = updates.price;
    }

    // Set geocode provenance timestamps when coordinates change
    if (req.body.latitude !== undefined || req.body.longitude !== undefined) {
      updates.geocode_mode = 'temporary';
      updates.geocode_source_flow = 'listing_edit';
      updates.geocode_created_at = new Date().toISOString();
    }
    const itemFields = await dealItems.fieldsFor(req.user, { item: req.body.item, handoff: req.body.handoff }, { row: { ...existing, ...updates }, before: existing });

    let saving = supabaseAdmin
      .from('Listing')
      .update({ ...updates, ...itemFields })
      .eq('id', id);
    // The facts are one column: saved only over what was read, so that two devices can't undo each other.
    if (Object.keys(itemFields).length) saving = saving.eq('facts_version', existing.facts_version);
    const { data: listing, error } = await saving
      .select(`*, creator:user_id (${SAFE_CREATOR_SELECT})`)
      .maybeSingle();

    if (!error && !listing) return res.status(409).json({ error: 'This listing changed a moment ago. Reload it and try again.', code: 'LISTING_CHANGED' });
    if (error) {
      logger.error('Error updating listing', { error: error.message, listingId: id });
      return res.status(500).json({ error: 'Failed to update listing' });
    }

    const fieldsUpdated = Object.keys(updates).filter(k => k !== 'updated_at');
    logger.info('marketplace.edit', { listingId: id, userId, fieldsUpdated });
    if (takenOff.length) void listingPhotos.removeFiles(id, takenOff);
    // Whoever made an offer on what isn't so any more is told.
    await dealItems.changed(req.user, existing, listing);
    // A card that Pantopus held by itself was held for what the page said before.
    if (listing.facts_version !== existing.facts_version) require('../services/deals/spend/hold').afterCorrection(listing.id).catch((err) => logger.warn('deals.hold_correction_not_seen', { listingId: listing.id, error: err.message }));

    res.json({
      message: 'Listing updated successfully',
      listing: { ...applyLocationPrivacy(await normalizeListingWithHydratedCreator(listing), userId), ...await dealItems.onPage(listing, req.user) },
    });
  } catch (err) {
    if (err instanceof DealError) return res.status(err.status).json({ error: err.message, code: err.code, ...err.more });
    if (err.status) return res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    logger.error('marketplace.edit.error', { error: err.message, listingId: req.params.id });
    res.status(500).json({ error: 'Failed to update listing' });
  }
});


function inventoryFull(res) {
  return res.status(409).json({ error: 'This Home has no more space for listings of this kind.', code: 'INVENTORY_CAP' });
}

/** An address-attached listing counts toward its Home's inventory cap. */
function isAddressAttachedListing(listing) {
  return Boolean(listing?.home_id && listing.is_address_attached);
}

/**
 * Give an address-attached listing's inventory slot back to its Home. Query
 * builders are thenables without .catch, so the call is wrapped; a refused or
 * failed release is logged, never thrown.
 */
async function releaseListingSlot(listing, context, failedClaim = false) {
  const { error } = await Promise.resolve(supabaseAdmin.rpc('release_inventory_slot', {
    p_home_id: listing.home_id,
    p_layer: listing.layer,
    ...(failedClaim ? { p_listing_id: listing.id } : {}),
  })).catch(err => ({ error: err }));
  if (error) logger.warn('marketplace.slot_release_error', { error: error.message, listingId: listing.id, context });
}

/** Whether an item is on hold for an accepted offer or trade: then it still has its Home's slot. Unread counts as no: a slot is then claimed, as for any other. */
async function heldForSomeone(listing) {
  if (listing.status !== 'pending_pickup') return false;
  const reads = await Promise.all([
    supabaseAdmin.from('ListingOffer').select('id').eq('listing_id', listing.id).eq('status', 'accepted').limit(1),
    supabaseAdmin.from('ListingTrade').select('id').eq('status', 'accepted').or(`target_listing_id.eq.${listing.id},offered_listing_ids.cs.{${listing.id}}`).limit(1),
  ]);
  for (const { error } of reads) if (error) logger.warn('marketplace.status.held_read_error', { error: error.message, listingId: listing.id });
  return reads.some(({ data }) => data?.length);
}
/**
 * takeListingBack, answered as the update beside it is: { data: listing or null when it changed meanwhile, error }. An `error` with a `status` is a
 * refusal for the seller (a buyer's card is being charged for it): that is said, and nothing else happens.
 */
async function takeBack(existing, status) {
  try {
    const done = await listingOfferService.takeListingBack({ listingId: existing.id, sellerId: existing.user_id, from: existing.status, to: status });
    return { data: done?.listing || null, error: null };
  } catch (error) {
    return { data: null, error };
  }
}

/**
 * PATCH /api/listings/:id/status
 * Change listing status (mark sold, archive, reactivate, etc.)
 */
router.patch('/:id/status', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const { status } = req.body;
    // Marked sold while a buyer's card is held for it: whether the seller was paid another way (true: the card isn't
    // charged) or sells it to that buyer (false: the buyer is asked to confirm, 409 BUYER_CONFIRMS). Not said, the answer is
    // 409 BUYER_CARD_HELD and nothing changes.
    const paidAnotherWay = typeof req.body.paid_another_way === 'boolean' ? req.body.paid_another_way : undefined;

    if (!status || !LISTING_STATUSES.includes(status)) {
      return res.status(400).json({ error: `Invalid status. Must be one of: ${LISTING_STATUSES.join(', ')}` });
    }

    const { data: existing, error: fetchErr } = await supabaseAdmin.from('Listing')
      .select('id, user_id, status, sold_at, home_id, is_address_attached, layer, taken_down_at').eq('id', id).maybeSingle();
    if (fetchErr) {
      logger.error('Error fetching listing for status change', { error: fetchErr.message, listingId: id });
      return res.status(500).json({ error: 'Failed to fetch listing' });
    }
    if (!existing) return res.status(404).json({ error: 'Listing not found' });
    if (existing.user_id !== userId) return res.status(403).json({ error: 'You can only change status of your own listings' });

    if (existing.taken_down_at && !['sold', 'archived'].includes(status)) {
      return res.status(409).json({ error: 'Pantopus took this down after a report, so it can’t go back on sale. If you think that’s a mistake, contact support.', code: 'TAKEN_DOWN' });
    }

    // Sold, and its buyer's card payment may still be going through: that is settled before the listing is anything else
    // (409 PAYMENT_PENDING while it can't be). Marked sold again, the answer is how that sale stands.
    const alreadySold = existing.status === 'sold';
    // Sold while they were tapping "back on sale": that tap was about an item that still was theirs to sell.
    if (alreadySold && status !== 'sold' && Date.now() - Date.parse(existing.sold_at) < 60 * 1000 && await listingOfferService.soldByBuyer(id, existing.sold_at)) {
      return res.status(409).json({ error: 'This was sold a moment ago. Reload it to see where it stands.', code: 'LISTING_CHANGED' });
    }
    if (alreadySold) await listingOfferService.settleListingSale(id, { paidAnotherWay: status === 'sold' && paidAnotherWay });

    // It is a private match now: making it public again is a review of its own, with every switch on or off.
    // Whatever it is set to but a draft, its old page would open again.
    if (existing.status === 'draft' && status !== 'draft' && await audience().twinOf(existing)) {
      return res.status(409).json({ error: 'This is a private match now. Change who can see it there.', code: 'PRIVATE_NOW' });
    }

    // An address-attached listing holds one of its Home's inventory slots while
    // it is active: going back to active claims one (within the cap), and
    // leaving active gives it back, as the expiry job already does.
    // Held for an accepted offer or trade it never gave the slot back: there is none to claim, and it goes back once the item is put away or sold to
    // somebody else.
    const held = isAddressAttachedListing(existing) && await heldForSomeone(existing);
    const reclaimsSlot = status === 'active' && !['active', 'pending_pickup'].includes(existing.status) && isAddressAttachedListing(existing);
    if (reclaimsSlot) {
      const maxCount = INVENTORY_CAPS[existing.layer] || 10;
      const { data: claimed, error: claimErr } = await supabaseAdmin.rpc(
        'claim_inventory_slot',
        { p_home_id: existing.home_id, p_layer: existing.layer, p_max_count: maxCount, p_listing_id: existing.id },
      );
      if (claimErr) {
        logger.error('marketplace.status.slot_claim_error', { error: claimErr.message, listingId: id });
        return res.status(500).json({ error: 'Failed to check inventory cap' });
      }
      if (!claimed) {
        return res.status(409).json({
          error: `Inventory cap reached: max ${maxCount} active ${existing.layer} listings per address`,
        });
      }
    }

    // Sold to the buyer whose card is held for it: their offer completes with it, and it is sold already.
    const soldToBuyer = status === 'sold' && !alreadySold && await listingOfferService.sellToPayingBuyer(id, { paidAnotherWay });

    // On sale again, others find it: listing_comes_back() in the database sees to its end, and that it isn't put away any more.
    const updates = { status, updated_at: new Date().toISOString() };
    // When it was sold stays: it is also what says which offer's sale sold it.
    if (status === 'sold' && !alreadySold) updates.sold_at = new Date().toISOString();
    if (status === 'archived') updates.archived_at = new Date().toISOString();

    // Back on sale, put away or sold to someone else: an offer that was accepted for it ends with that, or what its buyer had begun to pay, in one step.
    const takenBack = status !== existing.status && !soldToBuyer && ['active', 'archived', 'draft', 'sold'].includes(status);
    const { data: listing, error } = takenBack ? await takeBack(existing, status) : await supabaseAdmin
      .from('Listing')
      .update(soldToBuyer ? { updated_at: updates.updated_at } : updates)
      .eq('id', id)
      // Sold or changed by someone else this moment: what they did stands.
      .eq('status', soldToBuyer ? 'sold' : existing.status)
      .select('id, status, sold_at, archived_at')
      .maybeSingle();

    if (error?.code === 'PT409' && error.message === 'INVENTORY_CAP') {
      if (reclaimsSlot) await releaseListingSlot(existing, 'status_full', true);
      return inventoryFull(res);
    }
    if (error?.status) {
      if (reclaimsSlot) await releaseListingSlot(existing, 'status_refused', true);
      throw error;
    }
    if (!error && !listing) {
      if (reclaimsSlot) await releaseListingSlot(existing, 'status_changed_meanwhile', true);
      return res.status(409).json({ error: 'This listing changed a moment ago. Reload it and try again.', code: 'LISTING_CHANGED' });
    }
    if (error) {
      logger.error('Error updating listing status', { error: error.message, listingId: id });
      if (reclaimsSlot) await releaseListingSlot(existing, 'status_update_failed', true);
      return res.status(500).json({ error: 'Failed to update listing status' });
    }
    // Sold to the buyer whose card was held: that sale gives it back (afterSale).
    if (!soldToBuyer && ((existing.status === 'active' && status !== 'active' && isAddressAttachedListing(existing)) || (held && !['active', 'pending_pickup'].includes(status)))) {
      await releaseListingSlot(existing, 'status_change');
    }
    if (status !== existing.status && status !== 'pending_pickup' && !soldToBuyer && !takenBack) await listingOfferService.releaseCheckouts(id);

    res.json({ message: `Listing marked as ${status}`, listing: { ...listing, sold_at: soldAtOf(listing) } });
  } catch (err) {
    logger.error('Listing status update error', { error: err.message });
    if (err.status) return res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}), ...(err.details || {}) });
    res.status(500).json({ error: 'Failed to update listing status' });
  }
});


/**
 * DELETE /api/listings/:id
 * Delete a listing (owner only)
 */
router.delete('/:id', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const { data: existing, error: fetchErr } = await supabaseAdmin.from('Listing')
      .select('id, user_id, status, home_id, is_address_attached, layer, media_urls').eq('id', id).maybeSingle();
    if (fetchErr) {
      logger.error('Error fetching listing for deletion', { error: fetchErr.message, listingId: id });
      return res.status(500).json({ error: 'Failed to fetch listing' });
    }
    if (!existing) return res.status(404).json({ error: 'Listing not found' });
    if (existing.user_id !== userId) return res.status(403).json({ error: 'You can only delete your own listings' });

    // Deleting it deletes its offers. A sale that is being paid is settled first, and every offer that was accepted for it ends before it is gone, with
    // what its buyer had begun to pay: it is put away in that step, so that nothing new begins meanwhile.
    const held = isAddressAttachedListing(existing) && await heldForSomeone(existing);
    await listingOfferService.keepSales(id);
    const closed = existing.status === 'sold' || await listingOfferService.takeListingBack({ listingId: id, sellerId: userId, from: existing.status, to: 'gone' });
    // It is put away now, whatever comes of the delete below: one that was on sale or held gives its Home's inventory slot back here, as a second try finds it archived.
    if (closed && (held || (existing.status === 'active' && isAddressAttachedListing(existing)))) {
      await releaseListingSlot(existing, 'delete');
    }
    const { data: deleted, error } = closed ? await supabaseAdmin.from('Listing').delete().eq('id', id).eq('status', existing.status === 'sold' ? 'sold' : 'archived').select('id') : { data: [], error: null };
    // Its buyer paid, or somebody reported it, in the same moment (keep_reported_sale): the reason is read again, and it stays.
    if (error?.message?.includes('ITEM_SALE_OPEN')) {
      await listingOfferService.keepSales(id);
      return res.status(409).json({ error: 'This listing changed a moment ago. Reload it and try again.', code: 'LISTING_CHANGED' });
    }
    if (error) {
      logger.error('Error deleting listing', { error: error.message, listingId: id });
      return res.status(500).json({ error: 'Failed to delete listing' });
    }
    if (!deleted?.length) {
      return res.status(409).json({ error: 'This listing changed a moment ago. Reload it and try again.', code: 'LISTING_CHANGED' });
    }

    // Its photos go with it, as a post's do.
    void listingPhotos.removeFiles(id, existing.media_urls);

    res.json({ message: 'Listing deleted successfully' });
  } catch (err) {
    logger.error('Listing delete error', { error: err.message });
    if (err.status) return res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    res.status(500).json({ error: 'Failed to delete listing' });
  }
});


/**
 * POST /api/listings/:id/save
 * { saved: true | false } sets it; with no body it toggles, as older apps send it.
 */
router.post('/:id/save', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    // The save state the client wants (a repeated request changes nothing), or the legacy toggle. The function is
    // SECURITY DEFINER and no longer executable by client roles; it takes the person from the verified token (userId),
    // never from the request body.
    let saved;
    let error;
    if (typeof req.body?.saved === 'boolean') {
      try { saved = await setListingSaved(id, userId, req.body.saved); } catch (err) { error = err; }
    } else {
      ({ data: saved, error } = await supabaseAdmin.rpc('toggle_listing_save', { p_listing_id: id, p_user_id: userId }));
    }

    if (error) {
      logger.error('Error toggling listing save', { error: error.message, listingId: id });
      return res.status(500).json({ error: 'Failed to toggle save' });
    }

    // Fetch current save_count so the client can reconcile
    const { data: listing, error: countErr } = await supabaseAdmin
      .from('Listing')
      .select('save_count')
      .eq('id', id)
      .single();

    const saveCount = countErr ? null : (listing?.save_count ?? 0);

    logger.info('marketplace.save', { listingId: id, userId, saved });

    res.json({ message: saved ? 'Listing saved' : 'Listing unsaved', saved, saveCount });
  } catch (err) {
    logger.error('marketplace.save.error', { error: err.message });
    res.status(500).json({ error: 'Failed to toggle save' });
  }
});


/**
 * POST /api/listings/:id/report
 * Report a listing
 */
router.post('/:id/report', verifyToken, validate(reportListingSchema), async (req, res) => {
  try {
    const { id: listingId } = req.params;
    const { reason, details } = req.body;
    const userId = req.user.id;

    const { data: listing, error: fetchErr } = await supabaseAdmin.from('Listing').select('id').eq('id', listingId).maybeSingle();
    if (fetchErr) {
      logger.error('Error fetching listing for report', { error: fetchErr.message, listingId });
      return res.status(500).json({ error: 'Failed to fetch listing' });
    }
    if (!listing) return res.status(404).json({ error: 'Listing not found' });

    // One open report for each person and item, as a task's.
    const { data: open, error: openErr } = await supabaseAdmin.from('ListingReport').select('id').eq('listing_id', listingId).eq('reported_by', userId)
      .in('status', ['pending', 'reviewed']).limit(1);
    if (openErr) {
      logger.error('Error reading reports of a listing', { error: openErr.message, listingId });
      return res.status(500).json({ error: 'Failed to report listing' });
    }
    if (open.length) return res.json({ message: 'You reported this already. We will review it shortly.', already_reported: true });

    const { data: filed, error } = await supabaseAdmin.from('ListingReport').insert({
      listing_id: listingId,
      reported_by: userId,
      reason,
      details: details || null,
    }).select('id').maybeSingle();

    if (error) {
      logger.error('Error reporting listing', { error: error.message, listingId, userId });
      return res.status(500).json({ error: 'Failed to report listing' });
    }

    require('../services/adminAlerts').notifyReportToReview({ kind: 'listing', reason, reportId: filed?.id }).catch(() => {});

    res.json({ message: 'Listing reported successfully. We will review it shortly.' });
  } catch (err) {
    logger.error('Listing report error', { error: err.message });
    res.status(500).json({ error: 'Failed to report listing' });
  }
});


/**
 * POST /api/listings/:id/message
 * Express interest / make offer on a listing
 */
router.post('/:id/message', verifyToken, validate(messageListingSchema), async (req, res) => {
  try {
    const { id: listingId } = req.params;
    const { message, offerAmount } = req.body;
    const buyerId = req.user.id;

    const { data: listing } = await supabaseAdmin
      .from('Listing')
      .select('id, user_id, title, status')
      .eq('id', listingId)
      .single();

    if (!listing) return res.status(404).json({ error: 'Listing not found' });
    if (listing.status !== 'active') return res.status(400).json({ error: 'Listing is no longer active' });
    if (listing.user_id === buyerId) return res.status(400).json({ error: 'You cannot message your own listing' });
    await assertListingInteractionAllowed(listing.user_id, buyerId);

    // Check for existing pending message from this buyer
    const { data: existing } = await supabaseAdmin
      .from('ListingMessage')
      .select('id')
      .eq('listing_id', listingId)
      .eq('buyer_id', buyerId)
      .eq('status', 'pending')
      .maybeSingle();

    if (existing) {
      return res.status(400).json({ error: 'You already have a pending inquiry on this listing' });
    }

    const { data: msg, error } = await supabaseAdmin
      .from('ListingMessage')
      .insert({
        listing_id: listingId,
        buyer_id: buyerId,
        seller_id: listing.user_id,
        offer_amount: offerAmount || null,
        message: message || null,
        status: 'pending',
      })
      .select()
      .single();

    if (error) {
      logger.error('Error creating listing message', { error: error.message });
      return res.status(500).json({ error: 'Failed to send message' });
    }

    // Atomically sync message_count from actual ListingMessage rows
    const { count } = await supabaseAdmin
      .from('ListingMessage')
      .select('id', { count: 'exact', head: true })
      .eq('listing_id', listingId);
    if (count != null) {
      await supabaseAdmin
        .from('Listing')
        .update({ message_count: count })
        .eq('id', listingId);
    }

    logger.info('marketplace.message', {
      listingId, buyerId, hasOffer: offerAmount != null,
    });

    res.status(201).json({ message: 'Interest sent successfully', inquiry: msg });
  } catch (err) {
    if (err.listingBlockRefusal) return res.status(err.status).json({ error: err.message });
    logger.error('marketplace.message.error', { error: err.message });
    res.status(500).json({ error: 'Failed to send message' });
  }
});


/**
 * GET /api/listings/:id/messages
 * Get messages/offers on a listing (seller only)
 */
router.get('/:id/messages', verifyToken, async (req, res) => {
  try {
    const { id: listingId } = req.params;
    const userId = req.user.id;

    // Verify ownership
    const { data: listing } = await supabaseAdmin.from('Listing').select('user_id').eq('id', listingId).single();
    if (!listing) return res.status(404).json({ error: 'Listing not found' });
    if (listing.user_id !== userId) return res.status(403).json({ error: 'Only the seller can view messages' });

    const { data: messages, error } = await supabaseAdmin
      .from('ListingMessage')
      .select(`*, buyer:buyer_id (${SAFE_CREATOR_SELECT})`)
      .eq('listing_id', listingId)
      .order('created_at', { ascending: false });

    if (error) {
      logger.error('Error fetching listing messages', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch messages' });
    }

    await hydrateTaskPeople(messages, ['buyer']);
    res.json({ messages: (messages || []).map(serializeListingMessageForViewer) });
  } catch (err) {
    logger.error('Listing messages fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch messages' });
  }
});


/**
 * POST /api/listings/:id/share-to-feed
 * Create a feed reference post for this listing
 */
router.post('/:id/share-to-feed', verifyToken, async (req, res) => {
  try {
    const { id: listingId } = req.params;
    const userId = req.user.id;

    const { data: listing } = await supabaseAdmin
      .from('Listing')
      .select('id, user_id, title, latitude, longitude, location_name, location_address, location_precision, reveal_policy, tags, status')
      .eq('id', listingId)
      .single();

    if (!listing) return res.status(404).json({ error: 'Listing not found' });
    if (listing.user_id !== userId) return res.status(403).json({ error: 'Only the seller can share their listing to feed' });
    if (listing.status !== 'active') return res.status(400).json({ error: 'Can only share active listings' });

    // Check if already shared
    const { data: existingPost } = await supabaseAdmin
      .from('Post')
      .select('id')
      .eq('ref_listing_id', listingId)
      .eq('user_id', userId)
      .maybeSingle();

    if (existingPost) {
      return res.status(400).json({ error: 'This listing has already been shared to feed' });
    }

    const { data: post, error } = await supabaseAdmin
      .from('Post')
      .insert({
        user_id: userId,
        content: `Check out my listing: ${listing.title}`,
        post_type: 'deal',
        visibility: 'neighborhood',
        visibility_scope: 'neighborhood',
        location_precision: 'neighborhood_only',
        ref_listing_id: listingId,
        latitude: listing.latitude || null,
        longitude: listing.longitude || null,
        // As everyone reads it on the listing: never its street.
        location_name: applyLocationPrivacy(listing, null).location_name || null,
        tags: listing.tags || [],
      })
      .select('id')
      .single();

    if (error) {
      logger.error('Error sharing listing to feed', { error: error.message });
      return res.status(500).json({ error: 'Failed to share to feed' });
    }

    res.status(201).json({ message: 'Listing shared to feed', postId: post.id });
  } catch (err) {
    logger.error('Share to feed error', { error: err.message });
    res.status(500).json({ error: 'Failed to share to feed' });
  }
});


// ================================
// STRUCTURED Q&A FOR LISTINGS
// ================================

/**
 * GET /api/listings/:listingId/questions
 * List all questions for a listing (public).
 * Pinned first, then by upvote_count desc, then newest.
 */
router.get('/:listingId/questions', optionalAuth, async (req, res) => {
  try {
    const { listingId } = req.params;
    const { data: listing } = await supabaseAdmin
      .from('Listing')
      .select(`
        id,
        user_id,
        status,
        taken_down_at,
        owner:user_id (
          id,
          username,
          name,
          first_name,
          last_name,
          account_type
        )
      `)
      .eq('id', listingId)
      .maybeSingle();
    // As the listing's own page: a draft is its seller's alone.
    if ((listing?.status === 'draft' || listing?.taken_down_at) && listing.user_id !== req.user?.id) return res.status(404).json({ error: 'Listing not found' });

    const { data: questions, error } = await supabaseAdmin
      .from('ListingQuestion')
      .select(`
        id, listing_id, question, answer, question_attachments, answer_attachments, answered_at, is_pinned, upvote_count, status, created_at, updated_at,
        asker:asked_by ( id, username, first_name, last_name, name, profile_picture_url ),
        answerer:answered_by ( id, username, name )
      `)
      .eq('listing_id', listingId)
      // A question about a fact is between the seller and whoever wants to know (services/deals/items/questions.js).
      .is('fact_key', null)
      .order('is_pinned', { ascending: false })
      .order('upvote_count', { ascending: false })
      .order('created_at', { ascending: true });

    if (error) {
      logger.error('Error fetching listing questions', { error: error.message, listingId });
      return res.status(500).json({ error: 'Failed to fetch questions' });
    }

    const owner = listing?.owner || null;
    const ownerIsBusiness = owner?.account_type === 'business';
    const ownerDisplayName =
      owner?.name ||
      [owner?.first_name, owner?.last_name].filter(Boolean).join(' ') ||
      owner?.username ||
      'Seller';
    await hydrateTaskPeople(questions, ['asker', 'answerer']);

    const normalized = (questions || []).map((q) => ({
      ...serializeListingQuestionForViewer(q),
      question_attachments: q.question_attachments || [],
      answer_attachments: q.answer_attachments || [],
      answerer_display_name: ownerIsBusiness && q.answer ? ownerDisplayName : null,
      answerer_display_id: ownerIsBusiness && q.answer ? owner?.id : null,
      answerer_display_username: ownerIsBusiness && q.answer ? owner?.username || null : null,
    }));

    res.json({ questions: normalized });
  } catch (err) {
    logger.error('Listing questions fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch questions' });
  }
});

/**
 * POST /api/listings/:listingId/questions
 * Ask a question on a listing.
 * Body: { question: string }
 */
router.post('/:listingId/questions', verifyToken, async (req, res) => {
  try {
    const { listingId } = req.params;
    const userId = req.user.id;
    const { question, attachments } = req.body;

    if (!question || typeof question !== 'string' || question.trim().length < 5) {
      return res.status(400).json({ error: 'Question must be at least 5 characters' });
    }
    if (question.length > 1000) {
      return res.status(400).json({ error: 'Question must be under 1000 characters' });
    }
    const normalizedAttachments = Array.isArray(attachments)
      ? attachments.filter((url) => typeof url === 'string' && url.trim()).slice(0, 10)
      : [];

    // Verify listing exists
    const { data: listing, error: listingErr } = await supabaseAdmin
      .from('Listing')
      .select('id, user_id, title, status')
      .eq('id', listingId)
      .single();

    if (listingErr || !listing || (listing.status === 'draft' && listing.user_id !== userId)) return res.status(404).json({ error: 'Listing not found' });
    await assertListingInteractionAllowed(listing.user_id, userId);

    // Rate limit: max 5 questions per user per listing
    const { count } = await supabaseAdmin
      .from('ListingQuestion')
      .select('id', { count: 'exact', head: true })
      .eq('listing_id', listingId)
      .eq('asked_by', userId);

    if ((count || 0) >= 5) {
      return res.status(429).json({ error: 'You can ask up to 5 questions per listing' });
    }

    const { data: q, error: insertErr } = await supabaseAdmin
      .from('ListingQuestion')
      .insert({
        listing_id: listingId,
        asked_by: userId,
        question: question.trim(),
        question_attachments: normalizedAttachments,
      })
      .select(`
        id, listing_id, question, answer, question_attachments, answer_attachments, answered_at, is_pinned, upvote_count, status, created_at, updated_at,
        asker:asked_by ( id, username, first_name, last_name, name, profile_picture_url )
      `)
      .single();

    if (insertErr) {
      logger.error('Error creating listing question', { error: insertErr.message });
      return res.status(500).json({ error: 'Failed to post question' });
    }

    // Notify listing seller, naming the asker as the question does
    await hydrateTaskPeople([q], ['asker']);
    if (String(listing.user_id) !== String(userId)) {
      const askerName = await namingFor(listing.user_id, userId, () => serializeTaskPerson(q.asker)?.displayName || 'Someone');

      createNotification({
        userId: listing.user_id,
        type: 'listing_question',
        title: `New question on "${listing.title || 'your listing'}"`,
        body: `${askerName} asked: "${question.trim().slice(0, 80)}${question.length > 80 ? '…' : ''}"`,
        icon: '❓',
        link: `/listings/${listingId}`,
        metadata: { listing_id: listingId, question_id: q?.id },
      });
    }

    res.status(201).json({ question: serializeListingQuestionForViewer(q) });
  } catch (err) {
    if (err.listingBlockRefusal) return res.status(err.status).json({ error: err.message });
    logger.error('Listing question create error', { error: err.message });
    res.status(500).json({ error: 'Failed to post question' });
  }
});

/**
 * POST /api/listings/:listingId/questions/:questionId/answer
 * Answer a question (seller only).
 * Body: { answer: string }
 */
router.post('/:listingId/questions/:questionId/answer', verifyToken, async (req, res) => {
  try {
    const { listingId, questionId } = req.params;
    const userId = req.user.id;
    const { answer, attachments } = req.body;

    if (!answer || typeof answer !== 'string' || answer.trim().length < 1) {
      return res.status(400).json({ error: 'Answer is required' });
    }
    if (answer.length > 2000) {
      return res.status(400).json({ error: 'Answer must be under 2000 characters' });
    }
    const normalizedAttachments = Array.isArray(attachments)
      ? attachments.filter((url) => typeof url === 'string' && url.trim()).slice(0, 10)
      : [];

    // Verify seller
    const { data: listing } = await supabaseAdmin
      .from('Listing')
      .select('id, user_id, title, owner:user_id(id, username, name, first_name, last_name, account_type)')
      .eq('id', listingId)
      .single();

    if (!listing) return res.status(404).json({ error: 'Listing not found' });
    if (String(listing.user_id) !== String(userId)) {
      return res.status(403).json({ error: 'Only the seller can answer questions' });
    }

    // The asker is notified of the answer.
    const { data: asked, error: askedErr } = await supabaseAdmin
      .from('ListingQuestion')
      .select('asked_by')
      .eq('id', questionId)
      .eq('listing_id', listingId)
      .is('fact_key', null)
      .maybeSingle();
    if (askedErr) {
      logger.error('Error reading listing question', { error: askedErr.message });
      return res.status(500).json({ error: 'Failed to answer question' });
    }
    if (!asked) return res.status(404).json({ error: 'Question not found' });
    await assertListingInteractionAllowed(userId, asked.asked_by);

    const nowIso = new Date().toISOString();
    const { data: updated, error } = await supabaseAdmin
      .from('ListingQuestion')
      .update({
        answer: answer.trim(),
        answered_by: userId,
        answer_attachments: normalizedAttachments,
        answered_at: nowIso,
        status: 'answered',
        updated_at: nowIso,
      })
      .eq('id', questionId)
      .eq('listing_id', listingId)
      .select(`
        id, listing_id, question, answer, question_attachments, answer_attachments, answered_at, is_pinned, upvote_count, status, created_at, updated_at,
        asker:asked_by ( id, username, name ),
        answerer:answered_by ( id, username, name )
      `)
      .single();

    if (error) {
      logger.error('Error answering listing question', { error: error.message });
      return res.status(500).json({ error: 'Failed to answer question' });
    }

    // Notify the asker
    if (updated?.asker && String(updated.asker.id) !== String(userId)) {
      createNotification({
        userId: updated.asker.id,
        type: 'listing_question_answered',
        title: `Your question was answered`,
        body: `The seller answered your question on "${listing.title || 'a listing'}": "${answer.trim().slice(0, 80)}${answer.length > 80 ? '…' : ''}"`,
        icon: '✅',
        link: `/listings/${listingId}`,
        metadata: { listing_id: listingId, question_id: questionId },
      });
    }

    const owner = listing.owner || null;
    const ownerIsBusiness = owner?.account_type === 'business';
    const ownerDisplayName =
      owner?.name ||
      [owner?.first_name, owner?.last_name].filter(Boolean).join(' ') ||
      owner?.username ||
      'Seller';
    await hydrateTaskPeople([updated], ['asker', 'answerer']);

    res.json({
      question: {
        ...serializeListingQuestionForViewer(updated),
        answerer_display_name: ownerIsBusiness ? ownerDisplayName : null,
        answerer_display_id: ownerIsBusiness ? owner?.id : null,
        answerer_display_username: ownerIsBusiness ? owner?.username || null : null,
      }
    });
  } catch (err) {
    if (err.listingBlockRefusal) return res.status(err.status).json({ error: err.message });
    logger.error('Answer listing question error', { error: err.message });
    res.status(500).json({ error: 'Failed to answer question' });
  }
});

/**
 * POST /api/listings/:listingId/questions/:questionId/pin
 * Toggle pin on a question (seller only).
 */
router.post('/:listingId/questions/:questionId/pin', verifyToken, async (req, res) => {
  try {
    const { listingId, questionId } = req.params;
    const userId = req.user.id;

    const { data: listing } = await supabaseAdmin
      .from('Listing')
      .select('id, user_id')
      .eq('id', listingId)
      .single();

    if (!listing) return res.status(404).json({ error: 'Listing not found' });
    if (String(listing.user_id) !== String(userId)) {
      return res.status(403).json({ error: 'Only the seller can pin questions' });
    }

    const { data: q } = await supabaseAdmin
      .from('ListingQuestion')
      .select('id, is_pinned')
      .eq('id', questionId)
      .eq('listing_id', listingId)
      .is('fact_key', null)
      .single();

    if (!q) return res.status(404).json({ error: 'Question not found' });

    const { data: updated, error } = await supabaseAdmin
      .from('ListingQuestion')
      .update({ is_pinned: !q.is_pinned, updated_at: new Date().toISOString() })
      .eq('id', questionId)
      .select()
      .single();

    if (error) {
      return res.status(500).json({ error: 'Failed to toggle pin' });
    }

    res.json({ question: updated });
  } catch (err) {
    logger.error('Pin listing question error', { error: err.message });
    res.status(500).json({ error: 'Failed to toggle pin' });
  }
});

/**
 * POST /api/listings/:listingId/questions/:questionId/upvote
 * Toggle upvote on a question.
 */
router.post('/:listingId/questions/:questionId/upvote', verifyToken, async (req, res) => {
  try {
    const { listingId, questionId } = req.params;
    const userId = req.user.id;

    // Check if already upvoted
    const { data: existing } = await supabaseAdmin
      .from('ListingQuestionUpvote')
      .select('id')
      .eq('question_id', questionId)
      .eq('user_id', userId)
      .maybeSingle();

    if (existing) {
      // Remove upvote
      await supabaseAdmin
        .from('ListingQuestionUpvote')
        .delete()
        .eq('id', existing.id);

      // Recount actual upvotes (race-safe: always reflects true state)
      const { count: upvoteCount } = await supabaseAdmin
        .from('ListingQuestionUpvote')
        .select('id', { count: 'exact', head: true })
        .eq('question_id', questionId);

      await supabaseAdmin
        .from('ListingQuestion')
        .update({ upvote_count: upvoteCount || 0 })
        .eq('id', questionId);

      return res.json({ upvoted: false });
    } else {
      // Add upvote
      const { error: insertErr } = await supabaseAdmin
        .from('ListingQuestionUpvote')
        .insert({ question_id: questionId, user_id: userId });

      if (insertErr) {
        logger.error('Listing upvote insert error', { error: insertErr.message });
        return res.status(500).json({ error: 'Failed to upvote' });
      }

      // Recount actual upvotes (race-safe: always reflects true state)
      const { count: upvoteCount } = await supabaseAdmin
        .from('ListingQuestionUpvote')
        .select('id', { count: 'exact', head: true })
        .eq('question_id', questionId);

      await supabaseAdmin
        .from('ListingQuestion')
        .update({ upvote_count: upvoteCount || 0 })
        .eq('id', questionId);

      return res.json({ upvoted: true });
    }
  } catch (err) {
    logger.error('Listing upvote toggle error', { error: err.message });
    res.status(500).json({ error: 'Failed to toggle upvote' });
  }
});

/**
 * DELETE /api/listings/:listingId/questions/:questionId
 * Delete own question (or seller can delete any).
 */
router.delete('/:listingId/questions/:questionId', verifyToken, async (req, res) => {
  try {
    const { listingId, questionId } = req.params;
    const userId = req.user.id;

    const { data: q } = await supabaseAdmin
      .from('ListingQuestion')
      .select('id, asked_by')
      .eq('id', questionId)
      .eq('listing_id', listingId)
      .single();

    if (!q) return res.status(404).json({ error: 'Question not found' });

    const { data: listing } = await supabaseAdmin
      .from('Listing')
      .select('user_id')
      .eq('id', listingId)
      .single();

    const isAsker = String(q.asked_by) === String(userId);
    const isSeller = listing && String(listing.user_id) === String(userId);

    if (!isAsker && !isSeller) {
      return res.status(403).json({ error: 'Only the question author or seller can delete' });
    }

    await supabaseAdmin
      .from('ListingQuestion')
      .delete()
      .eq('id', questionId);

    res.json({ deleted: true });
  } catch (err) {
    logger.error('Delete listing question error', { error: err.message });
    res.status(500).json({ error: 'Failed to delete question' });
  }
});


// ============================================================
//  ADDRESS REVEAL (Progressive Location Disclosure)
// ============================================================

/**
 * POST /api/listings/:id/reveal-address
 * Listing author reveals the exact address to the buyer of an agreed sale.
 * Body: { userId: string }
 */
router.post('/:id/reveal-address', verifyToken, async (req, res) => {
  try {
    const listingId = req.params.id;
    const authorId = req.user.id;
    const { userId: granteeUserId } = req.body;

    if (!granteeUserId) {
      return res.status(400).json({ error: 'userId is required' });
    }

    if (String(granteeUserId) === String(authorId)) {
      return res.status(400).json({ error: 'Cannot reveal address to yourself' });
    }

    // Verify listing exists and requester is the author
    const { data: listing, error: listingErr } = await supabaseAdmin
      .from('Listing')
      .select('id, user_id, title, location_address, location_name, location_precision')
      .eq('id', listingId)
      .single();

    if (listingErr || !listing) {
      return res.status(404).json({ error: 'Listing not found' });
    }

    if (String(listing.user_id) !== String(authorId)) {
      return res.status(403).json({ error: 'Only the listing author can reveal the address' });
    }
    // One posted without an address has none to share: nobody is told that they have it.
    if (!listing.location_address) {
      return res.status(409).json({ error: 'This listing has no address. Add it under Edit, or write it here in the chat.', code: 'NO_ADDRESS' });
    }

    // Only to whom they agreed to sell it: where somebody lives is nothing to hand out to whoever writes.
    if (!(await boughtBy(listingId, granteeUserId))) {
      return res.status(409).json({ error: 'You can share the address once you’ve accepted their offer.', code: 'NOT_AGREED' });
    }

    const { data: existingGrant, error: existingGrantErr } = await supabaseAdmin
      .from('ListingAddressGrant')
      .select('id')
      .eq('listing_id', listingId)
      .eq('grantee_user_id', granteeUserId)
      .maybeSingle();

    if (existingGrantErr) {
      logger.error('Error checking existing address grant', {
        error: existingGrantErr.message,
        listingId,
        granteeUserId,
      });
      return res.status(500).json({ error: 'Failed to reveal address' });
    }

    // A reveal posts in the buyer's chat with the seller and notifies the buyer. (After the grant read,
    // which refuses an id that isn't a UUID.)
    await assertListingInteractionAllowed(authorId, granteeUserId);

    let grantCreated = false;
    if (!existingGrant) {
      const { error: grantErr } = await supabaseAdmin
        .from('ListingAddressGrant')
        .insert({
          listing_id: listingId,
          grantee_user_id: granteeUserId,
          granted_by: authorId,
        });

      if (grantErr) {
        const isDuplicateGrant =
          grantErr.code === '23505' ||
          /duplicate key|unique constraint/i.test(String(grantErr.message || ''));

        if (!isDuplicateGrant) {
          logger.error('Error creating address grant', { error: grantErr.message, listingId, granteeUserId });
          return res.status(500).json({ error: 'Failed to reveal address' });
        }
      } else {
        grantCreated = true;
      }
    }

    if (grantCreated) {
      // Send system message in the seller and buyer's direct chat (the one only the two of them are in, opened
      // as a first message would open it), on the listing's topic when there is one.
      try {
        const address = listing.location_address;
        const u1 = authorId < granteeUserId ? authorId : granteeUserId;
        const u2 = authorId < granteeUserId ? granteeUserId : authorId;

        // Prefer the listing topic so the message appears in the right thread
        const [{ data: topic }, { data: directRoomId, error: roomErr }] = await Promise.all([
          supabaseAdmin
            .from('ConversationTopic')
            .select('id')
            .eq('conversation_user_id_1', u1)
            .eq('conversation_user_id_2', u2)
            .eq('topic_type', 'listing')
            .eq('topic_ref_id', listingId)
            .eq('status', 'active')
            .maybeSingle(),
          supabaseAdmin.rpc('get_or_create_direct_chat', {
            p_user_id_1: authorId,
            p_user_id_2: granteeUserId,
          }),
        ]);
        if (roomErr) throw roomErr;

        if (directRoomId) {
          await supabaseAdmin.from('ChatMessage').insert({
            room_id: directRoomId,
            user_id: authorId,
            type: 'system',
            message: `Seller shared their pickup address: ${address}`,
            topic_id: topic?.id || null,
          });
        }
      } catch (chatErr) {
        // Non-blocking — address is still revealed even if chat message fails
        logger.warn('Failed to post address reveal chat message', { error: chatErr.message });
      }

      notifyAddressRevealed({
        granteeUserId,
        listingId,
        listingTitle: listing.title,
      }).catch(err => logger.warn('Address reveal notification failed', { error: err.message }));
    }

    logger.info('Address revealed', { listingId, authorId, granteeUserId, grantCreated });
    res.json({
      success: true,
      message: grantCreated ? 'Address revealed to buyer' : 'Address was already available to buyer',
    });
  } catch (err) {
    if (err.listingBlockRefusal) return res.status(err.status).json({ error: err.message });
    logger.error('Reveal address error', { error: err.message });
    res.status(500).json({ error: 'Failed to reveal address' });
  }
});


/**
 * GET /api/listings/:id/address-grants
 * Listing author fetches list of buyers they've revealed address to.
 */
router.get('/:id/address-grants', verifyToken, async (req, res) => {
  try {
    const listingId = req.params.id;
    const userId = req.user.id;

    // Verify listing ownership
    const { data: listing, error: listingErr } = await supabaseAdmin
      .from('Listing')
      .select('id, user_id')
      .eq('id', listingId)
      .single();

    if (listingErr || !listing) {
      return res.status(404).json({ error: 'Listing not found' });
    }

    if (String(listing.user_id) !== String(userId)) {
      return res.status(403).json({ error: 'Only the listing author can view address grants' });
    }

    const { data: grants, error: grantsErr } = await supabaseAdmin
      .from('ListingAddressGrant')
      .select('id, grantee_user_id, granted_at')
      .eq('listing_id', listingId)
      .order('granted_at', { ascending: false });

    if (grantsErr) {
      logger.error('Error fetching address grants', { error: grantsErr.message, listingId });
      return res.status(500).json({ error: 'Failed to fetch address grants' });
    }

    // (Its key is to auth.users, so the person is read here and not joined.)
    const people = await loadChatPeople((grants || []).map((grant) => grant.grantee_user_id));
    res.json({ grants: (grants || []).map((grant) => ({ ...grant, grantee: chatPersonRow({ id: grant.grantee_user_id, username: null, name: null, profile_picture_url: null }, people) })) });
  } catch (err) {
    logger.error('Fetch address grants error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch address grants' });
  }
});


/**
 * DELETE /api/listings/:id/address-grants/:userId
 * Listing author revokes address access for a specific buyer.
 */
router.delete('/:id/address-grants/:userId', verifyToken, async (req, res) => {
  try {
    const listingId = req.params.id;
    const granteeUserId = req.params.userId;
    const authorId = req.user.id;

    // Verify listing ownership
    const { data: listing, error: listingErr } = await supabaseAdmin
      .from('Listing')
      .select('id, user_id')
      .eq('id', listingId)
      .single();

    if (listingErr || !listing) {
      return res.status(404).json({ error: 'Listing not found' });
    }

    if (String(listing.user_id) !== String(authorId)) {
      return res.status(403).json({ error: 'Only the listing author can revoke address grants' });
    }

    const { error: deleteErr } = await supabaseAdmin
      .from('ListingAddressGrant')
      .delete()
      .eq('listing_id', listingId)
      .eq('grantee_user_id', granteeUserId);

    if (deleteErr) {
      logger.error('Error revoking address grant', { error: deleteErr.message, listingId, granteeUserId });
      return res.status(500).json({ error: 'Failed to revoke address access' });
    }

    logger.info('Address grant revoked', { listingId, authorId, granteeUserId });
    res.json({ success: true, message: 'Address access revoked' });
  } catch (err) {
    logger.error('Revoke address grant error', { error: err.message });
    res.status(500).json({ error: 'Failed to revoke address access' });
  }
});


module.exports = router;
